import AppKit

final class Workspace {
    private struct Tab {
        var tree: SplitTree
        var active: Int
        var zoom = false
    }
    private struct Search {
        var query = "", marked = ""
        var selected = -1, total = -1
        var selectAll = false
        var count: String { total < 0 ? "" : "\(max(0, selected + 1)) / \(total)" }
    }
    private struct Prompt {
        let owner: Int
        let message: String
        let resolve: (Bool) -> Void
    }
    private let pool: FramePool
    private let engine: TerminalEngine
    private let send: (Control) -> Void
    private let ended: () -> Void
    private var tabs = [Tab]()
    private var index = 0, nextID = 0
    private var panes = [Int: TerminalSurface]()
    private var activeID: Int { tabs.isEmpty ? -1 : tabs[index].active }
    var active: TerminalSurface? { panes[activeID] }
    private var pixels: CGSize
    private var scale: Double
    private var visible = false, focused = false
    private var dark: Bool, display: UInt32
    private var frames = [Int: CGRect]()
    private var dividers = [SplitTree.Divider]()
    private var toolbar: Toolbar?
    private var search: Search?
    private var prompt: Prompt?
    private var notice: String?
    private var mouse = CGPoint.zero
    private var dragging: SplitTree.Divider?
    private var capture: Int?
    private var headerHeight: Int { pixels.height >= 80 * scale ? Int((36 * scale).rounded()) : 0 }
    private var scheme: ghostty_color_scheme_e { dark ? GHOSTTY_COLOR_SCHEME_DARK : GHOSTTY_COLOR_SCHEME_LIGHT }

    init(pool: FramePool, pixels: CGSize, scale: Double, dark: Bool, display: UInt32,
         send: @escaping (Control) -> Void, ended: @escaping () -> Void) throws {
        self.pool = pool
        self.pixels = pixels; self.scale = scale
        self.dark = dark; self.display = display
        self.send = send; self.ended = ended
        engine = try TerminalEngine()
        engine.dispatch = { [weak self] terminal, action in self?.perform(action, target: terminal) }
        engine.confirm = { [weak self] terminal, message, reply in
            guard let self, self.active === terminal, self.focused && self.visible else { reply(false); return }
            self.ask(message, reply: reply)
        }
        engine.appearance(scheme)
        try newPane()
    }

    func accessibility() -> String {
        if let prompt { return prompt.message + "，取消，确认" }
        if let search { return "搜索：\(search.query + search.marked)，\(search.count)" }
        let title = active?.title ?? "Shell"
        return "\(title)，标签 \(index + 1) / \(tabs.count)\n" + (active?.visibleText() ?? "")
    }

    func close() {
        engine.dispatch = nil; engine.confirm = nil
        prompt?.resolve(false); prompt = nil
        for terminal in panes.values { terminal.close() }
        tabs.removeAll(); panes.removeAll()
    }

    private func newPane(split: ghostty_action_split_direction_e? = nil) throws {
        let id = nextID
        nextID += 1
        let pane = try TerminalSurface(engine: engine, parent: active,
            context: tabs.isEmpty ? GHOSTTY_SURFACE_CONTEXT_WINDOW : split == nil ? GHOSTTY_SURFACE_CONTEXT_TAB : GHOSTTY_SURFACE_CONTEXT_SPLIT,
            directory: FileManager.default.currentDirectoryPath, width: pixels.width / scale,
            height: (pixels.height - CGFloat(headerHeight)) / scale, scale: scale,
            frame: { [pool] in pool.submit($0, pane: id, on: $1) },
            caret: { [weak self] rect in self?.updateCaret(id, rect) }, closed: { })
        cancelSearch()
        pane.appearance(scheme, display: display)
        panes[id] = pane
        if let split {
            tabs[index].tree.insert(id, nextTo: activeID, direction: split)
            tabs[index].active = id; tabs[index].zoom = false
        } else {
            tabs.append(Tab(tree: SplitTree(id), active: id))
            index = tabs.count - 1
        }
        layout()
    }

    private func close(_ ids: [Int], check: Bool = true) {
        guard !ids.isEmpty else { return }
        if check && ids.contains(where: { panes[$0]?.needsConfirmation == true }) {
            ask("结束 \(ids.count) 个终端及其中正在运行的任务？") { [weak self] allowed in
                if allowed { self?.close(ids, check: false) }
            }
            return
        }
        if ids.contains(activeID) { cancelSearch() }
        if let pending = prompt, ids.contains(pending.owner) { prompt = nil; pending.resolve(false) }
        for id in ids {
            guard let tab = tabs.firstIndex(where: { $0.tree.ids.contains(id) }) else { continue }
            if let remaining = tabs[tab].tree.removing(id) {
                tabs[tab].tree = remaining
                tabs[tab].zoom = false
                if tabs[tab].active == id { tabs[tab].active = remaining.ids[0] }
            } else {
                tabs.remove(at: tab)
                if tab < index || index >= tabs.count { index = max(0, index - 1) }
            }
            panes.removeValue(forKey: id)?.close()
            if capture == id { capture = nil }
        }
        dragging = nil
        if panes.isEmpty { ended() } else { layout() }
    }

    func resize(pixels: CGSize, scale: Double) {
        self.pixels = pixels; self.scale = scale
        dragging = nil
        layout(force: true)
    }

    func appearance(dark: Bool, display: UInt32) {
        guard self.dark != dark || self.display != display else { return }
        self.dark = dark; self.display = display
        engine.appearance(scheme)
        for pane in panes.values { pane.appearance(scheme, display: display) }
        redraw()
    }

    func show(_ value: Bool) {
        visible = value
        pool.show(value)
        if value { layout(force: true) }
        else {
            focus(false); dragging = nil; capture = nil
            for pane in panes.values { pane.visible(false) }
        }
    }

    func focus(_ value: Bool) {
        focused = value && visible
        engine.focus(focused)
        for (id, pane) in panes {
            pane.focus(focused && id == activeID && prompt == nil && search == nil)
        }
    }

    private func layout(force: Bool = false) {
        guard !tabs.isEmpty else { return }
        let old = frames
        frames.removeAll(); dividers.removeAll()
        let area = CGRect(x: 0, y: CGFloat(headerHeight), width: pixels.width, height: pixels.height - CGFloat(headerHeight))
        if !tabs[index].zoom { tabs[index].tree.layout(area, scale: scale, frames: &frames, dividers: &dividers) }
        if frames.count != tabs[index].tree.ids.count {
            frames = [activeID: area]; dividers.removeAll()
        }
        redraw()
        for (id, pane) in panes {
            pane.visible(visible && frames[id] != nil)
            if let frame = frames[id], force || old[id]?.size != frame.size {
                pane.resize(width: frame.width / scale, height: frame.height / scale, scale: scale)
            }
        }
        focus(focused)
    }

    private func redraw() {
        guard !tabs.isEmpty else { return }
        let mode: Toolbar.Mode
        if let prompt { mode = .confirm(prompt.message) }
        else if let search { mode = .search(search.query + search.marked, search.count, search.selectAll) }
        else if let notice { mode = .notice(notice) }
        else {
            let titles = tabs.map { panes[$0.active]?.title ?? "Shell" }
            mode = .tabs(titles, index, tabs[index].tree.ids.count > 1, tabs[index].zoom)
        }
        toolbar = Toolbar(device: pool.device, width: Int(pixels.width), height: headerHeight,
                          scale: scale, dark: dark, mode: mode)
        pool.layout(frames, toolbar: toolbar?.texture)
        if search != nil { send(.caret(toolbar?.caret ?? .zero)) }
        else if let rect = active?.lastCaret { updateCaret(activeID, rect) }
    }

    private func updateCaret(_ id: Int, _ rect: CGRect) {
        guard visible, id == activeID, let frame = frames[id], search == nil else { return }
        send(.caret(rect.offsetBy(dx: frame.minX / scale, dy: frame.minY / scale)))
    }

    private func ask(_ message: String, reply: @escaping (Bool) -> Void) {
        guard prompt == nil, headerHeight > 0 else { reply(false); return }
        prompt = Prompt(owner: activeID, message: message, resolve: reply)
        focus(focused); redraw()
    }

    private func resolve(_ allowed: Bool) {
        let pending = prompt
        prompt = nil
        pending?.resolve(allowed)
        focus(focused); redraw()
    }

    private func status(_ message: String) {
        notice = message; redraw()
        DispatchQueue.main.asyncAfter(deadline: .now() + 3) { [weak self] in
            guard let self, self.notice == message else { return }
            self.notice = nil; self.redraw()
        }
    }

    private func perform(_ action: TerminalAction, target: TerminalSurface?) {
        guard !tabs.isEmpty else { return }
        let pane = target ?? active
        do {
            switch action {
            case .close(let running):
                if let id = panes.first(where: { $0.value === pane })?.key { close([id], check: running) }
            case .title(let value):
                let title = String(value.prefix(128))
                if pane?.title != title { pane?.title = title.isEmpty ? "Shell" : title; redraw() }
            case .notification(let title, let body):
                send(.notification(String(title.prefix(256)), String(body.prefix(4096))))
            case .bell: if visible && focused { NSSound.beep() }
            case .reload(let soft):
                if let diagnostic = try engine.reload(soft: soft, target: target) { status(diagnostic) }
                else if !soft { status("已重新加载终端配置") }
            case .config:
                let path = ghostty_config_open_path()
                defer { ghostty_string_free(path) }
                if let ptr = path.ptr {
                    let value = String(decoding: UnsafeRawBufferPointer(start: ptr, count: Int(path.len)), as: UTF8.self)
                    NSWorkspace.shared.open(URL(fileURLWithPath: value))
                }
            case .url(let value):
                guard active === pane, visible, focused, let url = URL(string: value),
                      let scheme = url.scheme?.lowercased(), ["http", "https", "mailto", "file"].contains(scheme) else { return }
                ask("打开链接：" + value) { allowed in
                    guard allowed else { return }
                    if url.isFileURL { NSWorkspace.shared.activateFileViewerSelecting([url]) }
                    else { NSWorkspace.shared.open(url) }
                }
            case .total(let total):
                if pane === active && search != nil { search?.total = total; redraw() }
            case .selected(let selected):
                if pane === active && search != nil { search?.selected = selected; redraw() }
            default:
                guard pane === active, prompt == nil else { return }
                try workspaceAction(action)
            }
        } catch { status("操作失败：\(error)") }
    }

    private func workspaceAction(_ action: TerminalAction) throws {
        let tree = tabs[index].tree
        switch action {
        case .tab: try newPane()
        case .split(let direction): try newPane(split: direction)
        case .closeTab(let mode):
            let indices = tabs.indices.filter {
                mode == GHOSTTY_ACTION_CLOSE_TAB_MODE_OTHER ? $0 != index :
                mode == GHOSTTY_ACTION_CLOSE_TAB_MODE_RIGHT ? $0 > index : $0 == index
            }
            close(indices.flatMap { tabs[$0].tree.ids })
        case .quit: close(Array(panes.keys))
        case .gotoTab(let offset):
            switch offset {
            case -1: switchTab((index + tabs.count - 1) % tabs.count)
            case -2: switchTab((index + 1) % tabs.count)
            case -3: switchTab(tabs.count - 1)
            default: switchTab(offset - 1)
            }
        case .moveTab(let delta):
            let previous = tabs.remove(at: index)
            index = (index + delta % (tabs.count + 1) + tabs.count + 1) % (tabs.count + 1)
            tabs.insert(previous, at: index); redraw()
        case .gotoSplit(let direction):
            if let id = tree.adjacent(to: activeID, direction: direction, frames: frames) { select(id) }
        case .zoom:
            guard tree.ids.count > 1 else { return }
            tabs[index].zoom.toggle(); layout()
        case .equalize: tree.equalize(); layout()
        case .resize(let resize):
            let vertical = resize.direction == GHOSTTY_RESIZE_SPLIT_LEFT || resize.direction == GHOSTTY_RESIZE_SPLIT_RIGHT
            let negative = resize.direction == GHOSTTY_RESIZE_SPLIT_LEFT || resize.direction == GHOSTTY_RESIZE_SPLIT_UP
            guard let frame = frames[activeID], let divider = dividers.last(where: {
                $0.vertical == vertical && $0.bounds.contains(frame)
            }) else { return }
            let delta = Double(resize.amount) * scale * (negative ? -1 : 1)
            divider.move(to: CGPoint(x: divider.bar.midX + delta, y: divider.bar.midY + delta))
            layout()
        case .search(let text):
            active?.searching = true
            search = Search(query: String(text.prefix(4096)), selectAll: !text.isEmpty)
            applyQuery(); focus(focused)
        case .endSearch: cancelSearch(); focus(focused); redraw()
        default: break
        }
    }

    private func select(_ id: Int) {
        guard id != activeID else { return }
        cancelSearch(); tabs[index].active = id; layout()
    }

    private func switchTab(_ i: Int) {
        guard tabs.indices.contains(i), i != index else { return }
        cancelSearch(); index = i; capture = nil; layout()
    }

    private func cancelSearch() {
        guard search != nil else { return }
        search = nil; active?.searching = false
        active?.bind("end_search")
    }

    private func applyQuery() {
        guard let text = search?.query else { return }
        search?.total = -1; search?.selected = -1
        active?.bind("search:" + text)
        redraw()
    }

    private func searchText(_ text: String) {
        guard var state = search else { return }
        state.marked = ""
        if state.selectAll { state.query = ""; state.selectAll = false }
        state.query = String((state.query + text).prefix(4096))
        search = state; applyQuery()
    }

    private func searchKey(code: UInt16, flags: UInt, text: String, base: String) {
        let modifiers = NSEvent.ModifierFlags(rawValue: flags)
        if modifiers.contains(.command) {
            switch base.lowercased() {
            case "a", "f": search?.selectAll = true; redraw()
            case "v": searchText(TerminalClipboard.pasteboard.string(forType: .string) ?? "")
            case "g": active?.bind(modifiers.contains(.shift) ? "navigate_search:previous" : "navigate_search:next")
            case "c":
                if let state = search, state.selectAll {
                    TerminalClipboard.pasteboard.clearContents()
                    TerminalClipboard.pasteboard.setString(state.query, forType: .string)
                }
            default: active?.key(code: code, flags: flags, text: text, unmodified: base, down: true, repeatKey: false)
            }
            return
        }
        switch code {
        case 53: cancelSearch(); focus(focused); redraw()
        case 36, 76: active?.bind(modifiers.contains(.shift) ? "navigate_search:previous" : "navigate_search:next")
        case 51, 117:
            if search?.selectAll == true { searchText("") }
            else if search?.query.isEmpty == false { search?.query.removeLast(); applyQuery() }
        default: if !text.isEmpty { searchText(text) }
        }
    }

    private func toolbarClick(_ item: Toolbar.Item) {
        switch item {
        case .tab(let i): switchTab(i)
        case .close(let i): close(tabs[i].tree.ids)
        case .new: perform(.tab, target: active)
        case .right: perform(.split(GHOSTTY_SPLIT_DIRECTION_RIGHT), target: active)
        case .down: perform(.split(GHOSTTY_SPLIT_DIRECTION_DOWN), target: active)
        case .zoom: perform(.zoom, target: active)
        case .search: perform(.search(""), target: active)
        case .previous: active?.bind("navigate_search:previous")
        case .next: active?.bind("navigate_search:next")
        case .cancel: cancelSearch(); notice = nil; focus(focused); redraw()
        case .allow: resolve(true)
        case .deny: resolve(false)
        }
    }

    private var hovered: Int? { frames.first(where: { $0.value.contains(mouse) })?.key }
    private func motion(_ flags: UInt) {
        if let dragging { dragging.move(to: mouse); layout(); return }
        guard let id = capture ?? hovered, let rect = frames[id] else { return }
        panes[id]?.mouse(x: (mouse.x - rect.minX) / scale, y: (mouse.y - rect.minY) / scale, flags: flags)
    }

    private func button(_ number: Int, down: Bool, flags: UInt) {
        if !down {
            dragging = nil
            if let capture { panes[capture]?.button(number, down: false, flags: flags) }
            capture = nil; return
        }
        if mouse.y < CGFloat(headerHeight) {
            let point = CGPoint(x: mouse.x / scale, y: mouse.y / scale)
            if number == 0, let hit = toolbar?.buttons.first(where: { $0.0.contains(point) }) { toolbarClick(hit.1) }
            return
        }
        guard prompt == nil else { return }
        if number == 0, let bar = dividers.last(where: { $0.bar.insetBy(dx: -3 * scale, dy: -3 * scale).contains(mouse) }) {
            dragging = bar; return
        }
        guard let id = hovered else { return }
        if search != nil { cancelSearch(); focus(focused); redraw() }
        select(id); capture = id
        motion(flags)
        panes[id]?.button(number, down: true, flags: flags)
    }

    func input(_ event: Control) {
        guard visible else { return }
        switch event {
        case let .key(code, flags, text, base, down, repeating):
            if prompt != nil {
                if down && code == 53 { resolve(false) }
            } else if search != nil {
                if down { searchKey(code: code, flags: flags, text: text, base: base) }
            } else {
                active?.key(code: code, flags: flags, text: text, unmodified: base, down: down, repeatKey: repeating)
            }
        case .text(let text):
            guard prompt == nil else { return }
            if search != nil { searchText(text) } else { active?.text(text) }
        case .preedit(let text):
            guard prompt == nil else { return }
            if search != nil { search?.marked = text; redraw() } else { active?.preedit(text) }
        case let .mouse(x, y, flags):
            guard x.isFinite, y.isFinite else { return }
            mouse = CGPoint(x: x * scale, y: y * scale)
            if prompt == nil { motion(flags) }
        case let .button(number, down, flags): button(number, down: down, flags: flags)
        case let .scroll(x, y, precise):
            guard prompt == nil else { return }
            if mouse.y < CGFloat(headerHeight), tabs.count > 1 {
                switchTab(index + ((abs(x) > abs(y) ? x : y) > 0 ? -1 : 1))
            } else if let id = hovered { panes[id]?.scroll(x: x, y: y, precise: precise) }
        case .drop(let paths):
            guard prompt == nil && search == nil else { return }
            if let id = hovered { select(id) }
            let quoted = paths.map { "'" + $0.replacingOccurrences(of: "'", with: "'\\''") + "'" }
            active?.text(quoted.joined(separator: " "))
        default: break
        }
    }
}
