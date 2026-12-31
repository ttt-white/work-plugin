import Foundation
import CoreGraphics

// Protocol 0: length-prefixed binary property lists on the child's stdio.
// Only control events use this pipe. Pixel data uses Mach rights exclusively.
public enum Control: Codable {
    case size(UInt64, Double, Double, Double)
    case visible(Bool), focus(Bool), release(UInt64), close
    case key(UInt16, UInt, String, String, Bool, Bool)
    case text(String), preedit(String), mouse(Double, Double, UInt)
    case button(Int, Bool, UInt), scroll(Double, Double, Bool), drop([String])
    case appearance(Bool, UInt32), requestAccessibility
    case notification(String, String), accessibility(String)
    case caret(CGRect), failure(String), ended
}

public enum WireError: Error { case invalidRecord, disconnected }
private let maxRecord = 1 << 20

public final class ControlWriter {
    private let handle: FileHandle
    private let queue = DispatchQueue(label: "nativeview.write", qos: .userInteractive)
    private let pending = DispatchSemaphore(value: 256)
    private var failed = false
    private let onFailure: () -> Void

    public init(_ handle: FileHandle, onFailure: @escaping () -> Void) {
        self.handle = handle
        self.onFailure = onFailure
        _ = fcntl(handle.fileDescriptor, F_SETNOSIGPIPE, 1)
    }

    public func send(_ event: Control) {
        guard pending.wait(timeout: .now()) == .success else { onFailure(); return }
        queue.async { [self] in
            defer { pending.signal() }
            guard !failed else { return }
            do {
                let encoder = PropertyListEncoder()
                encoder.outputFormat = .binary
                let data = try encoder.encode(event)
                guard data.count <= maxRecord else { throw WireError.invalidRecord }
                var count = UInt32(data.count).bigEndian
                var packet = withUnsafeBytes(of: &count) { Data($0) }
                packet.append(data)
                try handle.write(contentsOf: packet)
            } catch {
                failed = true
                DispatchQueue.main.async(execute: onFailure)
            }
        }
    }
    public func finish() {
        queue.async { [self] in failed = true; try? handle.close() }
    }
}

public func readControls(_ input: FileHandle, handler: @escaping (Control) -> Void, ended: @escaping () -> Void) {
    DispatchQueue.global(qos: .userInteractive).async {
        defer { DispatchQueue.main.async(execute: ended) }
        func read(_ count: Int) throws -> Data {
            var result = Data()
            while result.count < count {
                guard let next = try input.read(upToCount: count - result.count), !next.isEmpty else { throw WireError.disconnected }
                result.append(next)
            }
            return result
        }
        let decoder = PropertyListDecoder()
        do {
            while true {
                let size = try read(4).reduce(0) { ($0 << 8) | Int($1) }
                guard (1...maxRecord).contains(size) else { break }
                let message = try decoder.decode(Control.self, from: read(size))
                // Bound incoming events even when the window is stalled in a modal loop.
                DispatchQueue.main.sync { handler(message) }
            }
        } catch { return }
    }
}
