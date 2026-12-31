import AppKit
import Foundation

// This process owns the AppKit run loop and PTY. No NSWindow is ever created.
final class Runtime {
    private var workspace: Workspace?
    private var dark = false
    private var display = CGMainDisplayID()
    private var ending = false
    private let pool: FramePool
    private lazy var output = ControlWriter(.standardOutput) { [weak self] in self?.stop(1) }

    init(_ pool: FramePool) {
        self.pool = pool
        pool.failure = { [weak self] reason in
            DispatchQueue.main.async {
                guard let self, !self.ending else { return }
                self.output.send(.failure(reason)); self.stop(1)
            }
        }
    }

    func start() {
        #if WORK_NATIVE_PROBE
        let proof = URL(fileURLWithPath: FileManager.default.currentDirectoryPath).appendingPathComponent(".work-frame-proof")
        Timer.scheduledTimer(withTimeInterval: 0.1, repeats: true) { [weak self] timer in
            guard self?.workspace?.active?.visibleText().contains("p0:terminal") == true else { return }
            try? Data("p0:terminal".utf8).write(to: proof, options: .withoutOverwriting)
            timer.invalidate()
        }
        #endif
        readControls(.standardInput, handler: { [weak self] in self?.receive($0) }, ended: { [weak self] in self?.stop(0) })
    }

    func stop(_ status: Int32) {
        guard !ending else { return }
        ending = true
        pool.show(false)
        workspace?.close()
        workspace = nil
        if status == 0 { output.send(.ended) }
        output.finish()
        DispatchQueue.main.asyncAfter(deadline: .now() + .milliseconds(50)) { exit(status) }
    }

    private func receive(_ control: Control) {
        guard !ending else { return }
        switch control {
        case let .size(id, width, height, scale):
            guard (0.5...4).contains(scale), (1...16384).contains(width * scale),
                  (1...16384).contains(height * scale) else { stop(1); return }
            let pixels = CGSize(width: (width * scale).rounded(), height: (height * scale).rounded())
            pool.resize(id, Int(pixels.width), Int(pixels.height))
            if let workspace { workspace.resize(pixels: pixels, scale: scale); return }
            do {
                workspace = try Workspace(pool: pool, pixels: pixels, scale: scale, dark: dark, display: display,
                    send: { [weak self] in self?.output.send($0) }, ended: { [weak self] in self?.stop(0) })
            } catch { output.send(.failure("终端初始化失败：" + String(describing: error))); stop(1) }
        case .visible(let visible): workspace?.show(visible)
        case .focus(let active): workspace?.focus(active)
        case .release(let id): pool.release(id)
        case .close: stop(0)
        case let .appearance(dark, display):
            self.dark = dark; self.display = display
            workspace?.appearance(dark: dark, display: display)
        case .requestAccessibility:
            let text = workspace?.accessibility() ?? ""
            output.send(.accessibility(String(text.unicodeScalars.prefix(200_000))))
        case .key, .text, .preedit, .mouse, .button, .scroll, .drop: workspace?.input(control)
        default: stop(1)
        }
    }
}

guard CommandLine.arguments.count == 3, CommandLine.arguments[1] == "--work-native-v0",
      let pool = FramePool(CommandLine.arguments[2]) else { exit(2) }
let root = URL(fileURLWithPath: CommandLine.arguments[0]).deletingLastPathComponent()
    .deletingLastPathComponent().deletingLastPathComponent()
#if WORK_NATIVE_PROBE
setenv("HOME", FileManager.default.currentDirectoryPath, 1)
setenv("HISTFILE", "/dev/null", 1)
unsetenv("XDG_CONFIG_HOME")
#endif
setenv("GHOSTTY_RESOURCES_DIR", root.appendingPathComponent("resources/ghostty").path, 1)
let app = NSApplication.shared
app.setActivationPolicy(.prohibited)
let runtime = Runtime(pool)
runtime.start()
app.run()
