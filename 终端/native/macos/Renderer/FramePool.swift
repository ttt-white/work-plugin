import CoreVideo
import Foundation
import IOSurface
import Metal

// A single Metal command queue orders all pane updates and final composites.
// The intermediate texture per visible pane is GPU-private. It lets an idle
// shell stay idle while its neighbour scrolls or the toolbar changes.
final class FramePool {
    private let port: UInt32
    let device: MTLDevice
    private let queue: MTLCommandQueue
    private let lock = NSLock()
    private let delivery = DispatchQueue(label: "work.terminal.present", qos: .userInteractive)
    // Only accessed on delivery. A closed host is also detected by control EOF.
    private var consecutiveFailures = 0
    private var generation: UInt64 = 0
    private var counter: UInt64 = 0
    private var width = 0, height = 0
    private var active = false, missed = false
    private var free: [IOSurface] = []
    private var busy: [UInt64: IOSurface] = [:]
    private var frames: [Int: CGRect] = [:]
    private var textures: [Int: MTLTexture] = [:]
    private var toolbar: MTLTexture?
    var failure: ((String) -> Void)?

    init?(_ name: String) {
        guard let commands = FrameSink.sharedCommandQueue else { return nil }
        device = commands.device
        queue = commands
        port = nv_connect(name)
        if port == 0 { return nil }
    }
    deinit { nv_close_sender(port) }

    func resize(_ id: UInt64, _ w: Int, _ h: Int) {
        lock.lock(); defer { lock.unlock() }
        generation = id
        width = w; height = h
        frames.removeAll(); textures.removeAll(); toolbar = nil
        free.removeAll()
        missed = false
    }

    func show(_ visible: Bool) {
        lock.lock(); defer { lock.unlock() }
        active = visible
        if !visible { free.removeAll(); textures.removeAll(); missed = false }
    }

    func release(_ id: UInt64) {
        lock.lock(); defer { lock.unlock() }
        guard let surface = busy.removeValue(forKey: id), active else { return }
        if IOSurfaceGetWidth(surface) == width && IOSurfaceGetHeight(surface) == height { free.append(surface) }
        if missed { compose() }
    }

    func layout(_ frames: [Int: CGRect], toolbar: MTLTexture?) {
        lock.lock(); defer { lock.unlock() }
        self.frames = frames
        self.toolbar = toolbar
        textures = textures.filter { id, texture in
            guard let frame = frames[id] else { return false }
            return Int(frame.width) == texture.width && Int(frame.height) == texture.height
        }
        if !textures.isEmpty { compose() }
    }

    private func descriptor(_ w: Int, _ h: Int, _ storage: MTLStorageMode) -> MTLTextureDescriptor {
        let desc = MTLTextureDescriptor.texture2DDescriptor(pixelFormat: .bgra8Unorm, width: w, height: h, mipmapped: false)
        desc.storageMode = storage
        return desc
    }

    // The renderer owns commit and releases the source only after GPU
    // completion. Enqueue under the same lock as layout/release so a later
    // composite cannot sample this pane until the snapshot blit has run.
    func submit(_ source: IOSurface, pane: Int, on cmd: MTLCommandBuffer) {
        lock.lock(); defer { lock.unlock() }
        let w = IOSurfaceGetWidth(source), h = IOSurfaceGetHeight(source)
        guard active, let frame = frames[pane], Int(frame.width) == w, Int(frame.height) == h else { return }
        guard let input = device.makeTexture(descriptor: descriptor(w, h, .shared), iosurface: source, plane: 0),
              let backing = textures[pane] ?? device.makeTexture(descriptor: descriptor(w, h, .private)),
              let blit = cmd.makeBlitCommandEncoder() else { failure?("无法创建分屏纹理"); return }
        textures[pane] = backing
        blit.copy(from: input, to: backing)
        blit.endEncoding()
        cmd.enqueue()
        compose(on: cmd)
    }

    // The renderer commits an existing command buffer. Only standalone
    // redraws (UI changes or a newly freed slot) need a separate submission.
    private func compose(on rendering: MTLCommandBuffer? = nil) {
        guard active, !textures.isEmpty else { return }
        guard busy.count < 3 else { missed = true; return }
        missed = false
        guard let dest = free.popLast() ?? IOSurfaceCreate([
            kIOSurfaceWidth: width, kIOSurfaceHeight: height, kIOSurfaceBytesPerElement: 4,
            kIOSurfacePixelFormat: kCVPixelFormatType_32BGRA,
        ] as CFDictionary) else { failure?("无法分配共享画面"); return }
        let desc = descriptor(width, height, .shared)
        desc.usage = .renderTarget
        guard let output = device.makeTexture(descriptor: desc, iosurface: dest, plane: 0),
              let cmd = rendering ?? queue.makeCommandBuffer() else { failure?("无法创建画面纹理"); return }
        if frames.count > 1 || textures.count != frames.count {
            let pass = MTLRenderPassDescriptor()
            pass.colorAttachments[0].texture = output
            pass.colorAttachments[0].loadAction = .clear
            pass.colorAttachments[0].storeAction = .store
            pass.colorAttachments[0].clearColor = MTLClearColorMake(0.28, 0.32, 0.38, 1)
            guard let clear = cmd.makeRenderCommandEncoder(descriptor: pass) else { failure?("无法创建分屏渲染编码器"); return }
            clear.endEncoding()
        }
        guard let blit = cmd.makeBlitCommandEncoder() else { failure?("无法创建合成编码器"); return }
        func draw(_ texture: MTLTexture, x: Int, y: Int) {
            guard x >= 0, y >= 0, x + texture.width <= width, y + texture.height <= height else { return }
            blit.copy(from: texture, sourceSlice: 0, sourceLevel: 0, sourceOrigin: MTLOrigin(x: 0, y: 0, z: 0),
                      sourceSize: MTLSize(width: texture.width, height: texture.height, depth: 1),
                      to: output, destinationSlice: 0, destinationLevel: 0, destinationOrigin: MTLOrigin(x: x, y: y, z: 0))
        }
        if let toolbar { draw(toolbar, x: 0, y: 0) }
        for (id, texture) in textures {
            if let rect = frames[id] { draw(texture, x: Int(rect.minX), y: Int(rect.minY)) }
        }
        blit.endEncoding()
        counter &+= 1
        let id = counter, epoch = generation
        busy[id] = dest
        cmd.addCompletedHandler { [weak self] buffer in
            guard let self else { return }
            guard buffer.status == .completed else {
                self.failure?(buffer.error?.localizedDescription ?? "Metal 合成失败"); return
            }
            self.delivery.async { self.present(dest, id, epoch) }
        }
        if rendering == nil { cmd.commit() }
    }

    // A full Mach mailbox is transient backpressure, not a terminal crash. Never
    // block Metal completion callbacks on IPC. Three unacknowledged slots bound
    // both this queue and the pool; on timeout recompose the newest pane state.
    private func present(_ surface: IOSurface, _ id: UInt64, _ epoch: UInt64) {
        lock.lock()
        let valid = active && generation == epoch
        lock.unlock()
        guard valid else { release(id); return }
        if nv_send(port, surface, id, epoch, 100) {
            consecutiveFailures = 0
            return
        }
        consecutiveFailures += 1
        guard consecutiveFailures < 6 else { failure?("无法提交共享画面"); return }
        lock.lock()
        if active && generation == epoch { missed = true }
        lock.unlock()
        release(id)
    }
}
