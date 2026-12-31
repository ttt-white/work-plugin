import AppKit

// The core owns the permission policy. Snapshot only requested representations;
// completing an approved read never fetches a newer, unreviewed pasteboard value.
enum TerminalClipboard {
    #if WORK_NATIVE_PROBE
    static let pasteboard = NSPasteboard.withUniqueName()
    #else
    static var pasteboard: NSPasteboard { NSPasteboard.general }
    #endif

    private static let types: [String: NSPasteboard.PasteboardType] = [
        "text/plain": .string, "text/html": .html, "text/rtf": .rtf, "image/png": .png, "image/tiff": .tiff,
    ]
    private struct Item {
        let type: String
        let bytes: Data
    }

    private static func snapshot(_ ptr: UnsafePointer<ghostty_clipboard_content_s>?, _ count: Int) -> [Item] {
        guard let ptr else { return [] }
        return (0..<count).compactMap { index in
            let item = ptr[index]
            guard let mime = item.mime, let data = item.data else { return nil }
            return Item(type: String(cString: mime), bytes: Data(bytes: data, count: item.len))
        }
    }

    private static func complete(_ surface: ghostty_surface_t, _ state: UnsafeMutableRawPointer,
                                 _ items: [Item], _ types: [String], approved: Bool) {
        let names = (items.map(\.type) + types).map { strdup($0) }
        defer { names.forEach { free($0) } }
        let buffers = items.map { $0.bytes as NSData }
        withExtendedLifetime(buffers) {
            let contents = buffers.enumerated().map { index, data in
                ghostty_clipboard_content_s(mime: names[index], data: data.bytes.assumingMemoryBound(to: CChar.self), len: data.length)
            }
            let available = names.dropFirst(items.count).map { UnsafePointer<CChar>($0) }
            contents.withUnsafeBufferPointer { values in
                available.withUnsafeBufferPointer { list in
                    var request = ghostty_clipboard_complete_s(contents: values.baseAddress, contents_len: values.count,
                        available: list.baseAddress, available_len: list.count, confirmed: approved, remember: false)
                    ghostty_surface_complete_clipboard_request(surface, &request, state)
                }
            }
        }
    }

    static let read: ghostty_runtime_read_clipboard_cb = { raw, location, state, mimes, count, list in
        guard let surface = TerminalSurface.owner(raw)?.handle, let state, location == GHOSTTY_CLIPBOARD_STANDARD else {
            return GHOSTTY_CLIPBOARD_READ_UNSUPPORTED
        }
        let board = pasteboard
        var requested = Set<String>()
        let values: [Item] = (0..<count).compactMap { index in
            guard let name = mimes?[index] else { return nil }
            let mime = String(cString: name)
            guard requested.insert(mime).inserted, let type = types[mime] else { return nil }
            let data = type == .string ? board.string(forType: type)?.data(using: .utf8) : board.data(forType: type)
            return data.map { Item(type: mime, bytes: $0) }
        }
        guard !values.isEmpty || list else { return GHOSTTY_CLIPBOARD_READ_UNAVAILABLE }
        let available = list ? types.compactMap { board.types?.contains($1) == true ? $0 : nil } : []
        complete(surface, state, values, available, approved: false)
        return GHOSTTY_CLIPBOARD_READ_STARTED
    }

    static let confirm: ghostty_runtime_confirm_read_clipboard_cb = { raw, ptr, state, kind in
        guard let terminal = TerminalSurface.owner(raw), let surface = terminal.handle, let state else { return }
        guard let data = ptr?.pointee, let prompt = terminal.engine.confirm else {
            ghostty_surface_deny_clipboard_request(surface, state)
            return
        }
        let items = snapshot(data.contents, data.contents_len)
        let types = (0..<data.available_len).compactMap { data.available?[$0].map(String.init(cString:)) }
        let message: String
        switch kind {
        case GHOSTTY_CLIPBOARD_REQUEST_PASTE:
            let bytes = items.first(where: { $0.type == "text/plain" })?.bytes ?? Data()
            let lines = bytes.reduce(1) { $0 + ($1 == 10 ? 1 : 0) }
            message = "粘贴内容可能执行命令（\(lines) 行，\(bytes.count) 字节）"
        case GHOSTTY_CLIPBOARD_REQUEST_KITTY_WRITE, GHOSTTY_CLIPBOARD_REQUEST_OSC_52_WRITE:
            message = "允许终端程序改写系统剪贴板？"
        default: message = "允许终端程序读取系统剪贴板？"
        }
        prompt(terminal, message) { [weak terminal] allowed in
            guard let surface = terminal?.handle else { return }
            if allowed { complete(surface, state, items, types, approved: true) }
            else { ghostty_surface_deny_clipboard_request(surface, state) }
        }
    }

    static let write: ghostty_runtime_write_clipboard_cb = { raw, location, contents, count, requiresConfirmation in
        guard let terminal = TerminalSurface.owner(raw), location == GHOSTTY_CLIPBOARD_STANDARD else { return }
        let items = snapshot(contents, count).filter { types[$0.type] != nil }
        guard !items.isEmpty else { return }
        let finish: (Bool) -> Void = { allow in
            guard allow else { return }
            let board = pasteboard
            board.declareTypes(items.compactMap { types[$0.type] }, owner: nil)
            for item in items {
                guard let type = types[item.type] else { continue }
                board.setData(item.bytes, forType: type)
            }
        }
        if requiresConfirmation { terminal.engine.confirm?(terminal, "允许终端程序改写系统剪贴板？", finish) }
        else { finish(true) }
    }
}
