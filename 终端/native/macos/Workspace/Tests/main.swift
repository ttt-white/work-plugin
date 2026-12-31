#if !WORK_NATIVE_PROBE
#error("Workspace smoke tests require WORK_NATIVE_PROBE")
#endif
import AppKit
import IOSurface

// Runs the real Ghostty renderer, shell, command bindings and Mach transport
// without opening any window or accessing the user's shell configuration.
let fm = FileManager.default
let root = fm.currentDirectoryPath
let scratch = fm.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
try fm.createDirectory(at: scratch, withIntermediateDirectories: true)
defer { fm.changeCurrentDirectoryPath(root); try? fm.removeItem(at: scratch) }
fm.changeCurrentDirectoryPath(scratch.path)
setenv("HOME", scratch.path, 1)
setenv("HISTFILE", "/dev/null", 1)
setenv("GHOSTTY_RESOURCES_DIR", root + "/.cache/prefix/share/ghostty", 1)
unsetenv("XDG_CONFIG_HOME")
let app = NSApplication.shared
app.setActivationPolicy(.prohibited)
app.finishLaunching()
let config = scratch.appendingPathComponent("config.ghostty")
let shader = scratch.appendingPathComponent("sample.glsl")
try "void mainImage(out vec4 color, in vec2 pixel) { color = vec4(0.0, 1.0, 0.0, 1.0); }"
    .write(to: shader, atomically: true, encoding: .utf8)
func configure(_ value: String) throws {
    var text = "scrollback-limit-bytes = 300000000\nkeybind = super+u=text:\(value)\n"
    if value == "before" { text += "custom-shader = \(shader.path)\ncustom-shader-animation = false\n" }
    try text.write(to: config, atomically: true, encoding: .utf8)
}
try configure("before")
TerminalEngine.probeConfig = config.path
let board = TerminalClipboard.pasteboard
defer { board.releaseGlobally() }
let name = "com.ttjl.work.terminal.smoke." + UUID().uuidString
let listener = nv_listen(name)
precondition(listener != 0)
defer { nv_close_listener(listener) }
let pool = FramePool(name)!
pool.failure = { fatalError($0) }
var stopped = false
var caret = CGRect.zero
var notification = ""
var frames = 0
var sample: (UInt8, UInt8, UInt8) = (0, 0, 0)
var sampleEnabled = true
pool.resize(1, 960, 540)
let workspace = try Workspace(pool: pool, pixels: CGSize(width: 960, height: 540), scale: 1,
    dark: true, display: CGMainDisplayID(), send: {
        if case .caret(let rect) = $0 { caret = rect }
        if case let .notification(title, body) = $0 { notification = title + body }
    },
    ended: { stopped = true })
workspace.show(true); workspace.focus(true)

func pump() {
    RunLoop.main.run(until: Date().addingTimeInterval(0.012))
    var id: UInt64 = 0, epoch: UInt64 = 0
    while let image = nv_receive(listener, getpid(), &id, &epoch, 0) {
        precondition(epoch == 1 && IOSurfaceGetWidth(image) == 960 && IOSurfaceGetHeight(image) == 540)
        // Probe-only single-pixel inspection, before returning the lease.
        if sampleEnabled && IOSurfaceLock(image, .readOnly, nil) == 0 {
            let pixel = IOSurfaceGetBaseAddress(image).advanced(by: 84 * IOSurfaceGetBytesPerRow(image) + 4 * 48)
                .assumingMemoryBound(to: UInt8.self)
            sample = (pixel[2], pixel[1], pixel[0])
            IOSurfaceUnlock(image, .readOnly, nil)
        }
        pool.release(id); frames += 1
    }
}
func check(_ label: String, timeout: TimeInterval = 8, _ predicate: () -> Bool) {
    let deadline = Date().addingTimeInterval(timeout)
    while !predicate() && !stopped && Date() < deadline { pump() }
    guard predicate() else {
        fputs("FAILED: \(label), frames=\(frames), caret=\(caret), text=\(workspace.active?.visibleText() ?? "none")\n", stderr)
        workspace.close(); exit(1)
    }
    print("passed:", label)
}
func press(_ code: UInt16, _ base: String, _ flags: NSEvent.ModifierFlags = .command) {
    for down in [true, false] {
        workspace.input(.key(code, flags.rawValue, "", base, down, false))
    }
    pump()
}
func command(_ text: String) { workspace.input(.text(text)); press(36, "\r", []) }
func click(_ x: Double, _ y: Double, dragTo: Double? = nil) {
    workspace.input(.mouse(x, y, 0)); workspace.input(.button(0, true, 0))
    if let dragTo { workspace.input(.mouse(dragTo, y, 0)) }
    workspace.input(.button(0, false, 0)); pump()
}
check("first GPU composite + PTY") { frames > 0 && caret.minY >= 36 && !workspace.active!.visibleText().isEmpty }
let first = workspace.active!
check("custom shader affects the shared Metal texture") { sample.0 < 48 && sample.1 > 220 && sample.2 < 48 }
command("printf 'one:%s\\n' 中文")
check("shell output") { first.visibleText().contains("one:中文") }
check("accessibility mirrors viewport") { workspace.accessibility().contains("one:中文") }
func boundOutput(_ tag: String) {
    workspace.input(.text("printf '\(tag):%s\\n' "))
    press(32, "u")
    press(36, "\r", [])
}
boundOutput("initial")
check("configured terminal key binding") { first.visibleText().contains("initial:before") }
try configure("after")
press(43, ",", [.command, .shift])
boundOutput("reloaded")
check("Command-Shift-comma reloads modified config") { first.visibleText().contains("reloaded:after") }
check("reloading removes the shader") { sample.1 < 220 }
press(0, "a"); press(8, "c")
check("selection to private pasteboard") { board.string(forType: .string)?.contains("one:中文") == true }
board.clearContents(); board.setString("printf 'paste:%s\\n' 文本", forType: .string)
press(9, "v"); press(36, "\r", [])
check("pasteboard to shell") { first.visibleText().contains("paste:文本") }
board.clearContents(); board.setString("printf 'cancelled:%s\\n' paste\n", forType: .string)
press(9, "v")
check("multiline paste asks for confirmation") { workspace.accessibility().contains("可能执行命令") }
press(53, "", [])
workspace.input(.text("printf 'drag:%s\\n' "))
workspace.input(.drop(["a b'c"]))
press(36, "\r", [])
check("paste denied and quoted file path inserted") {
    first.visibleText().contains("drag:a b'c") && !first.visibleText().contains("cancelled:paste")
}
command("printf '\\033]9;work-hello\\007'")
check("OSC 9 reaches the host notification channel") { notification.contains("work-hello") }
try "VIM-ready".write(to: scratch.appendingPathComponent("document"), atomically: true, encoding: .utf8)
command("/usr/bin/vim -Nu NONE -n -i NONE --noplugin document && printf 'vim:%s\\n' done")
check("Vim opens in alternate screen") { first.visibleText().contains("VIM-ready") }
command(":q!")
check("Vim restores shell") { first.visibleText().contains("vim:done") }
if ProcessInfo.processInfo.environment["WORK_TERMINAL_TOOLS"] == "1" {
    // All test clients run in the same real PTY. Never contact the user's tmux
    // server, SSH hosts, clipboard, or editor configuration.
    command("nvim --clean -n -i NONE document && printf 'neovim:%s\\n' done")
    check("Neovim opens in alternate screen") { first.visibleText().contains("VIM-ready") }
    command(":q!")
    check("Neovim restores shell") { first.visibleText().contains("neovim:done") }
    try "set -g destroy-unattached on\n".write(to: scratch.appendingPathComponent("tmux.conf"), atomically: true, encoding: .utf8)
    command("tmux -u -S \"$PWD/test.sock\" -f \"$PWD/tmux.conf\" new-session -s work /bin/bash --noprofile --norc -i && printf 'mux:%s\\n' done")
    check("tmux session starts") { first.visibleText().contains("[work]") }
    command("test -t 0 && printf 'tmux:%s\\n' 输入")
    check("tmux PTY accepts input") { first.visibleText().contains("tmux:输入") }
    command("exit")
    check("tmux releases the terminal") { first.visibleText().contains("mux:done") }
    try fm.copyItem(at: URL(fileURLWithPath: root + "/tests/ssh-loopback.py"), to: scratch.appendingPathComponent("ssh-loopback.py"))
    command("python3 ssh-loopback.py && printf 'ssh:%s\\n' done")
    check("OpenSSH client and server allocate an interactive PTY") { first.visibleText().contains("SSH:ready") }
    command("hello-终端")
    check("OpenSSH round trip and disconnect") {
        first.visibleText().contains("SSH:hello-终端") && first.visibleText().contains("ssh:done")
    }
}
let protocols = #"""
stty -echo -icanon
trap 'printf "\033[<u"; stty sane' EXIT
printf '\033[2J\033[H\033_Ga=T,t=d,f=24,s=1,v=1,i=42,c=16,r=6;/wD/\033\\'
IFS= read -r -d '\' -t 3 response
case "$response" in *i=42*OK*) printf 'Graphics-OK\r\n' ;; *) exit 1 ;; esac
printf '\033[>1u\033[?u'
IFS= read -r -d 'u' -t 3 flags
[[ "$flags" = $'\033[?1' ]] || exit 2
printf 'Keys-Ready\r\n'
IFS= read -r -d 'u' -t 3 key
[[ "$key" = $'\033[97;5' ]] && printf 'Keyboard-OK\r\n'
"""#
try protocols.write(to: scratch.appendingPathComponent("protocols"), atomically: true, encoding: .utf8)
command("/bin/bash protocols")
check("Kitty Graphics Protocol acknowledgement") { first.visibleText().contains("Graphics-OK") }
check("Kitty image rendered in the shared texture") { sample.0 > 180 && sample.1 < 90 && sample.2 > 180 }
sampleEnabled = false
check("Kitty Keyboard negotiation") { first.visibleText().contains("Keys-Ready") }
press(0, "a", .control)
check("Kitty Keyboard Ctrl-A CSI-u encoding") { first.visibleText().contains("Keyboard-OK") }
command("printf 'one:%s\\n' 中文")
check("return to shell") { first.visibleText().contains("one:中文") }
press(2, "d")
check("Command-D: independent right pane") { workspace.active !== first && caret.minX > 480 }
let right = workspace.active!
command("printf 'two:%s\\n' 独立")
check("independent shells") { right.visibleText().contains("two:独立") && !first.visibleText().contains("two:独立") }
click(480, 220, dragTo: 330)
check("divider drag") { caret.minX < 480 && caret.minX > 330 }
press(2, "d", [.command, .shift])
check("Command-Shift-D: lower pane") { workspace.active !== right && caret.minY >= 288 }
let bottom = workspace.active!
press(36, "\r", [.command, .shift])
check("zoom") { caret.minX < 330 && caret.minY < 288 }
press(36, "\r", [.command, .shift])
check("restore") { caret.minX > 330 && caret.minY >= 288 }
press(17, "t")
check("Command-T: new tab") { workspace.active !== bottom && caret.minX < 330 }
press(18, "1")
check("Command-1: return to previous tab") { workspace.active === bottom }
click(110, 210)
check("focus by click and preserve shell history") { workspace.active === first && first.visibleText().contains("one:中文") }
press(3, "f")
check("Command-F: find bar") { first.searching && caret.minY < 36 }
workspace.input(.preedit("zhongwen")); workspace.input(.text("中文"))
check("Terminal search results exposed to accessibility") {
    workspace.accessibility().contains("中文") && workspace.accessibility().contains(" / ")
}
press(36, "\r", [])
press(53, "", [])
check("Escape restores terminal focus") { !first.searching && caret.minY >= 36 }
press(13, "w")
if first.handle != nil { click(925, 18) }
check("Command-W closes just one pane") { first.handle == nil && right.handle != nil && bottom.handle != nil }
workspace.show(false)
for _ in 0..<10 { pump() }
let paused = frames
for _ in 0..<20 { pump() }
check("no frames while hidden") { frames == paused }
workspace.show(true); workspace.focus(true)
check("resume with remaining panes") { frames > paused && right.visibleText().contains("two:独立") }
// Byte-for-byte comparison against Ghostty's entire scrollback, not the
// command exit code. Every 8192-byte row has its own sequence number.
var payload = Data()
let row = String(repeating: "0123456789abcdefghij", count: 409)
for n in 0..<1280 { payload.append(contentsOf: (String(format: "%011d", n) + row + "\n").utf8) }
precondition(payload.count == 10 * 1024 * 1024)
try payload.write(to: scratch.appendingPathComponent("payload"))
func throughput(_ targets: [TerminalSurface]) {
    check("all \(targets.count) PTYs are ready") { targets.allSatisfy { !$0.visibleText().isEmpty } }
    let start = ProcessInfo.processInfo.systemUptime
    for (i, pane) in targets.enumerated() {
        pane.text("printf 'BEGIN:%s\\n' \(i); /bin/cat payload; printf 'DONE:%s\\n' \(i)")
        for down in [true, false] { pane.key(code: 36, flags: 0, text: "", unmodified: "\r", down: down, repeatKey: false) }
    }
    check("\(targets.count) × 10 MiB completion", timeout: 45) {
        targets.enumerated().allSatisfy { i, pane in pane.visibleText().contains("DONE:\(i)") }
    }
    print("time to last marker:", ProcessInfo.processInfo.systemUptime - start, "s")
    for (i, pane) in targets.enumerated() {
        let history = Data(pane.visibleText(GHOSTTY_POINT_SCREEN).utf8)
        guard let start = history.range(of: Data("BEGIN:\(i)\n".utf8)),
              let end = history.range(of: Data("DONE:\(i)".utf8)), start.upperBound < end.lowerBound,
              history[start.upperBound..<end.lowerBound].elementsEqual(payload) else {
            fputs("FAIL: PTY \(i) history mismatch (\(history.count) bytes)\n", stderr)
            workspace.close(); exit(1)
        }
        print("passed: PTY \(i) retained all \(payload.count) bytes")
    }
}
press(17, "t")
let single = workspace.active!
throughput([single])
press(13, "w")
if single.handle != nil { click(925, 18) }
check("release single load session") { single.handle == nil }
press(17, "t")
let topLeft = workspace.active!
press(2, "d")
let topRight = workspace.active!
press(2, "d", [.command, .shift])
let bottomRight = workspace.active!
click(120, 150)
press(2, "d", [.command, .shift])
let four = [topLeft, topRight, bottomRight, workspace.active!]
precondition(Set(four.map(ObjectIdentifier.init)).count == 4)
throughput(four)
let rest = (four + [right, bottom]).compactMap { $0.handle.map(ghostty_surface_foreground_pid) }.filter { $0 > 0 }
workspace.close()
check("PTY children exit") { !rest.isEmpty && rest.allSatisfy { kill(pid_t($0), 0) != 0 && errno == ESRCH } }
check("free every surface without standalone windows") { right.handle == nil && bottom.handle == nil && !app.windows.contains { $0.isVisible } }
