#if !WORK_NATIVE_PROBE
#error("This smoke test requires a probe build")
#endif
import AppKit
import CoreVideo
import IOSurface

final class Frames {
    private let lock = NSLock()
    private var sequence = 0
    private var size = CGSize.zero

    func accept(_ image: IOSurface) {
        precondition(IOSurfaceGetPixelFormat(image) == kCVPixelFormatType_32BGRA)
        lock.lock(); defer { lock.unlock() }
        sequence += 1
        size = CGSize(width: IOSurfaceGetWidth(image), height: IOSurfaceGetHeight(image))
    }

    var snapshot: (count: Int, size: CGSize) {
        lock.lock(); defer { lock.unlock() }
        return (sequence, size)
    }
}

let frames = Frames()
let app = NSApplication.shared
app.setActivationPolicy(.prohibited)
app.finishLaunching()
var caret = CGRect.zero
var ended = false
let terminal = try TerminalSurface(directory: FileManager.default.currentDirectoryPath,
                                 width: 720, height: 360, scale: 1,
                                 frame: { image, _ in frames.accept(image) }, caret: { caret = $0 }, closed: { ended = true })

func check(_ label: String, _ valid: () -> Bool) {
    let deadline = Date().addingTimeInterval(8)
    while !ended && !valid() && Date() < deadline {
        RunLoop.main.run(until: Date().addingTimeInterval(0.025))
    }
    guard !ended, valid() else {
        FileHandle.standardError.write(Data("FAILED: \(label), frames=\(frames.snapshot)\n".utf8))
        terminal.close()
        exit(1)
    }
    print("passed: \(label)")
}

func press(_ code: UInt16, _ value: String) {
    for down in [true, false] {
        terminal.key(code: code, flags: 0, text: value, unmodified: value, down: down, repeatKey: false)
    }
}

check("real Metal frame and live shell") {
    frames.snapshot.size == CGSize(width: 720, height: 360) && !terminal.visibleText().isEmpty && caret.height > 0
}
// The expected contiguous output cannot appear in the shell's echoed command.
press(35, "p")
terminal.text("rintf '[%s]-%s\\n' '")
let start = frames.snapshot.count
terminal.preedit("zhongwen")
check("IME preedit at the caret") { frames.snapshot.count > start && caret.width > 0 }
terminal.text("中文")
terminal.text("' 'ok'")
press(36, "\r")
check("physical key, Chinese text commit and Return via PTY") { terminal.visibleText().contains("[中文]-ok") }
terminal.focus(false)
terminal.visible(false)
RunLoop.main.run(until: Date().addingTimeInterval(0.1))
let hidden = frames.snapshot.count
terminal.resize(width: 620, height: 290, scale: 2)
RunLoop.main.run(until: Date().addingTimeInterval(0.2))
check("no submissions while hidden") { frames.snapshot.count == hidden }
terminal.visible(true)
terminal.focus(true)
check("resume with Retina dimensions and preserved shell") {
    frames.snapshot.size == CGSize(width: 1240, height: 580) && terminal.visibleText().contains("[中文]-ok")
}
terminal.close()
RunLoop.main.run(until: Date().addingTimeInterval(0.1))
check("no separate window") { !app.windows.contains { $0.isVisible } }
