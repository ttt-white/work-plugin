import AppKit
import Metal

// Only redraw the short toolbar on a UI change. No terminal pixels enter the
// CPU bitmap, and the compositor reuses its texture across all terminal frames.
struct Toolbar {
    enum Item {
        case tab(Int), close(Int), new, right, down, zoom, search, previous, next, cancel, allow, deny
    }
    enum Mode {
        case tabs([String], Int, Bool, Bool)
        case search(String, String, Bool)
        case confirm(String)
        case notice(String)
    }
    private(set) var buttons: [(CGRect, Item)] = []
    private(set) var caret = CGRect.zero
    private(set) var texture: MTLTexture?

    init(device: MTLDevice, width: Int, height: Int, scale: Double, dark: Bool, mode: Mode) {
        guard height > 0, let context = CGContext(data: nil, width: width, height: height,
            bitsPerComponent: 8, bytesPerRow: width * 4, space: CGColorSpaceCreateDeviceRGB(),
            bitmapInfo: CGBitmapInfo.byteOrder32Little.rawValue | CGImageAlphaInfo.premultipliedFirst.rawValue),
            let pixels = context.data else { return }
        let w = Double(width) / scale, h = Double(height) / scale
        context.scaleBy(x: scale, y: scale)
        NSGraphicsContext.saveGraphicsState()
        defer { NSGraphicsContext.restoreGraphicsState() }
        NSGraphicsContext.current = NSGraphicsContext(cgContext: context, flipped: false)
        let base = NSColor(white: dark ? 0.12 : 0.93, alpha: 1)
        let ink = NSColor(white: dark ? 0.95 : 0.10, alpha: 1)
        let muted = NSColor(white: dark ? 0.7 : 0.35, alpha: 1)
        let selected = NSColor(white: dark ? 0.24 : 1, alpha: 1)
        let accent = NSColor(srgbRed: 0.15, green: 0.44, blue: 0.9, alpha: 1)
        base.setFill(); NSRect(x: 0, y: 0, width: w, height: h).fill()
        func pill(_ x: Double, _ length: Double, _ color: NSColor) {
            guard length > 0 else { return }
            color.setFill()
            NSBezierPath(roundedRect: NSRect(x: x, y: 4, width: length, height: h - 8), xRadius: 6, yRadius: 6).fill()
        }
        @discardableResult func label(_ text: String, _ x: Double, _ length: Double, _ color: NSColor,
                                      center: Bool = false, bold: Bool = false) -> Double {
            guard length > 0 else { return 0 }
            let p = NSMutableParagraphStyle()
            p.lineBreakMode = .byTruncatingTail
            p.alignment = center ? .center : .left
            let font = NSFont.systemFont(ofSize: 12.5, weight: bold ? .medium : .regular)
            let attrs: [NSAttributedString.Key: Any] = [.font: font, .foregroundColor: color, .paragraphStyle: p]
            let str = text.replacingOccurrences(of: "\n", with: " ") as NSString
            let size = str.size(withAttributes: attrs)
            str.draw(in: NSRect(x: x, y: round((h - size.height) / 2), width: length, height: size.height), withAttributes: attrs)
            return min(length, size.width)
        }
        func button(_ x: Double, _ length: Double, _ item: Item) {
            buttons.append((CGRect(x: x, y: 0, width: length, height: h), item))
        }
        func icon(_ name: String, _ x: Double, _ length: Double, _ item: Item) {
            button(x, length, item)
            let config = NSImage.SymbolConfiguration(pointSize: 13, weight: .medium).applying(.init(paletteColors: [muted]))
            guard let image = NSImage(systemSymbolName: name, accessibilityDescription: nil)?.withSymbolConfiguration(config) else { return }
            image.draw(at: NSPoint(x: round(x + (length - image.size.width) / 2), y: round((h - image.size.height) / 2)),
                       from: .zero, operation: .sourceOver, fraction: 1)
        }
        switch mode {
        case let .tabs(titles, index, split, zoom):
            var tail = w - 4
            func tool(_ symbol: String, _ item: Item) {
                guard tail > 115 else { return }
                tail -= 31; icon(symbol, tail, 31, item)
            }
            tool("plus", .new)
            tool("magnifyingglass", .search)
            tool("rectangle.split.2x1", .right)
            tool("rectangle.split.1x2", .down)
            if split { tool(zoom ? "arrow.down.right.and.arrow.up.left" : "arrow.up.left.and.arrow.down.right", .zoom) }
            let capacity = max(1, Int((tail - 8) / 98))
            let start = max(0, min(index - capacity / 2, titles.count - capacity))
            let end = min(titles.count, start + capacity)
            let tabWidth = min(212, max(1, (tail - 8) / Double(max(1, end - start))))
            for i in start..<end {
                let x = 5 + Double(i - start) * tabWidth
                if i == index { pill(x, tabWidth - 3, selected) }
                label("\(i + 1)   " + titles[i], x + 10, tabWidth - 39, i == index ? ink : muted, bold: i == index)
                button(x, max(1, tabWidth - 28), .tab(i))
                if tabWidth > 65 { icon("xmark", x + tabWidth - 28, 24, .close(i)) }
            }
        case let .search(query, matches, selectAll):
            let field = max(1, w - 187)
            pill(6, field, selected)
            if selectAll { pill(12, field - 12, accent) }
            let textWidth = label(query.isEmpty ? "搜索终端" : query, 16, field - 20,
                                  query.isEmpty ? muted : selectAll ? .white : ink)
            let x = 17 + (query.isEmpty ? 0 : textWidth)
            caret = CGRect(x: x, y: 8, width: 1, height: h - 16)
            if !selectAll { accent.setFill(); caret.fill() }
            label(matches, w - 178, 80, muted, center: true)
            icon("chevron.up", w - 96, 30, .previous)
            icon("chevron.down", w - 66, 30, .next)
            icon("xmark", w - 36, 30, .cancel)
        case let .confirm(message):
            label(message, 12, w - 148, ink, bold: true)
            label("取消", w - 128, 57, ink, center: true)
            button(w - 128, 57, .deny)
            pill(w - 65, 57, accent)
            label("确认", w - 65, 57, .white, center: true, bold: true)
            button(w - 65, 57, .allow)
        case let .notice(message):
            label(message, 12, w - 52, ink)
            icon("xmark", w - 36, 30, .cancel)
        }
        let desc = MTLTextureDescriptor.texture2DDescriptor(pixelFormat: .bgra8Unorm,
            width: width, height: height, mipmapped: false)
        desc.storageMode = .shared
        texture = device.makeTexture(descriptor: desc)
        texture?.replace(region: MTLRegionMake2D(0, 0, width, height), mipmapLevel: 0,
                         withBytes: pixels, bytesPerRow: width * 4)
    }
}
