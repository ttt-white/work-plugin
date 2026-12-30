// Disposable, local AppKit window for the built-in five-step example.
// No network, accessibility permission, automation or persistent storage.
import AppKit

final class Grid: NSView {
    override func draw(_ dirtyRect: NSRect) {
        NSColor.textBackgroundColor.setFill()
        dirtyRect.fill()
        let style: [NSAttributedString.Key: Any] = [
            .font: NSFont.monospacedDigitSystemFont(ofSize: 12, weight: .medium),
            .foregroundColor: NSColor.secondaryLabelColor,
        ]
        for row in 0..<24 {
            for col in 0..<12 {
                let rect = NSRect(x: 100 * col + 5, y: 1150 - 50 * row + 4, width: 90, height: 42)
                if !dirtyRect.intersects(rect) { continue }
                NSColor.controlAccentColor.withAlphaComponent(0.055).setFill()
                NSBezierPath(roundedRect: rect, xRadius: 7, yRadius: 7).fill()
                let coordinate = String(format: "%02d · %02d", row + 1, col + 1) as NSString
                coordinate.draw(at: NSPoint(x: rect.minX + 20, y: rect.minY + 13), withAttributes: style)
            }
        }
    }
}

final class Demo: NSObject, NSApplicationDelegate, NSWindowDelegate {
    let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 432, height: 464),
                          styleMask: [.titled, .closable, .miniaturizable], backing: .buffered, defer: false)
    let other = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 400, height: 175),
                         styleMask: [.titled, .closable], backing: .buffered, defer: false)
    let input = NSTextField(frame: NSRect(x: 24, y: 334, width: 384, height: 28))
    let result = NSTextField(labelWithString: "等待提交")
    let scroll = NSScrollView(frame: NSRect(x: 24, y: 123, width: 384, height: 169))

    func label(_ text: String, y: CGFloat, width: CGFloat = 384, prominent: Bool = false) -> NSTextField {
        let field = NSTextField(labelWithString: text)
        field.frame = NSRect(x: 24, y: y, width: width, height: prominent ? 28 : 20)
        field.font = prominent ? .systemFont(ofSize: 19, weight: .semibold) : .systemFont(ofSize: 13)
        field.textColor = prominent ? .labelColor : .secondaryLabelColor
        return field
    }
    func button(_ title: String, x: CGFloat, action: Selector) -> NSButton {
        let button = NSButton(title: title, target: self, action: action)
        button.frame = NSRect(x: x, y: 20, width: 106, height: 32)
        button.bezelStyle = .rounded
        return button
    }
    func applicationDidFinishLaunching(_ notification: Notification) {
        let menu = NSMenu()
        let item = menu.addItem(withTitle: "本机测试示例", action: nil, keyEquivalent: "")
        let appMenu = NSMenu()
        appMenu.addItem(withTitle: "退出本机测试示例", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        item.submenu = appMenu
        NSApp.mainMenu = menu
        window.title = "工作台专用测试窗口"
        other.title = "新窗口"
        for w in [window, other] {
            w.delegate = self
            w.isReleasedWhenClosed = false
            w.setAccessibilityElement(true)
            w.setAccessibilityRole(.window)
            w.setAccessibilityTitle(w.title)
            w.center()
        }
        let pane = window.contentView!
        pane.addSubview(label("本机测试示例", y: 410, prominent: true))
        pane.addSubview(label("在 Work 中插入示例，选择本应用并读取窗口。", y: 381))
        input.placeholderString = "测试名称"
        input.setAccessibilityLabel("测试名称")
        input.font = .systemFont(ofSize: 14)
        pane.addSubview(input)
        pane.addSubview(label("滚动区域 · 依次向下、向右移动", y: 300))
        scroll.scrollerStyle = .legacy
        scroll.hasVerticalScroller = true
        scroll.hasHorizontalScroller = true
        scroll.autohidesScrollers = false
        scroll.documentView = Grid(frame: NSRect(x: 0, y: 0, width: 1200, height: 1200))
        pane.addSubview(scroll)
        result.frame = NSRect(x: 24, y: 78, width: 384, height: 21)
        result.font = .systemFont(ofSize: 14, weight: .medium)
        pane.addSubview(result)
        pane.addSubview(button("切换窗口", x: 17, action: #selector(switchWindow)))
        pane.addSubview(button("重置示例", x: 188, action: #selector(reset)))
        let submit = button("提交测试", x: 303, action: #selector(submit))
        submit.keyEquivalent = "\r"
        pane.addSubview(submit)
        other.contentView?.addSubview(label("已切换窗口", y: 119, width: 340, prominent: true))
        other.contentView?.addSubview(label("原窗口的计划应当停止。返回后需重新选择窗口。", y: 82, width: 345))
        other.contentView?.addSubview(button("返回示例", x: 270, action: #selector(restart)))
        restart()
        FileHandle.standardOutput.write(Data("ready\n".utf8))
    }
    @objc func reset() {
        input.stringValue = ""
        scroll.contentView.scroll(to: NSPoint(x: 0, y: 900))
        scroll.reflectScrolledClipView(scroll.contentView)
        result.stringValue = "等待提交"
        result.textColor = .secondaryLabelColor
    }
    @objc func submit() {
        let pos = scroll.contentView.bounds.origin
        let passed = input.stringValue == "样例" && pos.y < 895 && pos.x > 0
        result.stringValue = passed ? "操作通过" : "请检查测试名称和两个滚动方向"
        result.textColor = passed ? .systemGreen : .systemOrange
    }
    @objc func switchWindow() {
        other.makeKeyAndOrderFront(nil)
        window.orderOut(nil)
    }
    @objc func restart() {
        window.makeKeyAndOrderFront(nil)
        other.orderOut(nil)
        reset()
    }
    func windowWillClose(_ notification: Notification) { NSApp.terminate(nil) }
}
let application = NSApplication.shared
application.setActivationPolicy(.regular)
let delegate = Demo()
application.delegate = delegate
application.run()
