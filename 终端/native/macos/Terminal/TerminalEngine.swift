import AppKit

// No borrowed pointers escape a libghostty callback. Structural changes (especially
// freeing a surface) happen only after returning to the AppKit event loop.
enum TerminalAction {
    case tab, split(ghostty_action_split_direction_e), close(Bool), closeTab(ghostty_action_close_tab_mode_e), quit
    case gotoTab(Int), moveTab(Int), gotoSplit(ghostty_action_goto_split_e), resize(ghostty_action_resize_split_s)
    case zoom, equalize, title(String), search(String), endSearch, total(Int), selected(Int)
    case reload(Bool), config, notification(String, String), url(String), bell

    init?(_ event: ghostty_action_s, target: TerminalSurface?) {
        let value = event.action
        switch event.tag {
        case GHOSTTY_ACTION_NEW_WINDOW, GHOSTTY_ACTION_NEW_TAB: self = .tab
        case GHOSTTY_ACTION_NEW_SPLIT: self = .split(value.new_split)
        case GHOSTTY_ACTION_CLOSE_WINDOW: self = .closeTab(GHOSTTY_ACTION_CLOSE_TAB_MODE_THIS)
        case GHOSTTY_ACTION_CLOSE_TAB: self = .closeTab(value.close_tab_mode)
        case GHOSTTY_ACTION_QUIT, GHOSTTY_ACTION_CLOSE_ALL_WINDOWS: self = .quit
        case GHOSTTY_ACTION_GOTO_TAB: self = .gotoTab(Int(value.goto_tab.rawValue))
        case GHOSTTY_ACTION_MOVE_TAB: self = .moveTab(value.move_tab.amount)
        case GHOSTTY_ACTION_GOTO_SPLIT: self = .gotoSplit(value.goto_split)
        case GHOSTTY_ACTION_RESIZE_SPLIT: self = .resize(value.resize_split)
        case GHOSTTY_ACTION_TOGGLE_SPLIT_ZOOM, GHOSTTY_ACTION_TOGGLE_MAXIMIZE, GHOSTTY_ACTION_TOGGLE_FULLSCREEN: self = .zoom
        case GHOSTTY_ACTION_EQUALIZE_SPLITS: self = .equalize
        case GHOSTTY_ACTION_SET_TITLE, GHOSTTY_ACTION_SET_TAB_TITLE:
            self = .title(value.set_title.title.map(String.init(cString:)) ?? "")
        case GHOSTTY_ACTION_START_SEARCH:
            self = .search(value.start_search.needle.map(String.init(cString:)) ?? "")
        case GHOSTTY_ACTION_END_SEARCH:
            // A performable Escape must reach vim when the search bar is closed.
            guard target?.searching == true else { return nil }
            self = .endSearch
        case GHOSTTY_ACTION_SEARCH_TOTAL: self = .total(value.search_total.total)
        case GHOSTTY_ACTION_SEARCH_SELECTED: self = .selected(value.search_selected.selected)
        case GHOSTTY_ACTION_RELOAD_CONFIG: self = .reload(value.reload_config.soft)
        case GHOSTTY_ACTION_OPEN_CONFIG: self = .config
        case GHOSTTY_ACTION_DESKTOP_NOTIFICATION:
            let note = value.desktop_notification
            self = .notification(note.title.map(String.init(cString:)) ?? "", note.body.map(String.init(cString:)) ?? "")
        case GHOSTTY_ACTION_OPEN_URL:
            let link = value.open_url
            guard let data = link.url, link.len <= 8192,
                  let url = String(bytes: UnsafeRawBufferPointer(start: data, count: Int(link.len)), encoding: .utf8) else { return nil }
            self = .url(url)
        case GHOSTTY_ACTION_RING_BELL: self = .bell
        default: return nil
        }
    }
}

// A single app owns config, keybindings and the tick loop for every PTY in this plugin.
final class TerminalEngine {
    private static let initialized = ghostty_init(UInt(CommandLine.argc), CommandLine.unsafeArgv) == GHOSTTY_SUCCESS
    private(set) var app: ghostty_app_t?
    private var config: ghostty_config_t
    var dispatch: ((TerminalSurface?, TerminalAction) -> Void)?
    var confirm: ((TerminalSurface, String, @escaping (Bool) -> Void) -> Void)?

    #if WORK_NATIVE_PROBE
    static var probeConfig: String?
    #endif

    private static func load() throws -> ghostty_config_t {
        guard let config = ghostty_config_new() else { throw TerminalSurface.Failure.configuration }
        #if WORK_NATIVE_PROBE
        if let path = probeConfig { path.withCString { ghostty_config_load_file(config, $0) } }
        #else
        ghostty_config_load_default_files(config)
        #endif
        ghostty_config_load_recursive_files(config)
        ghostty_config_finalize(config)
        return config
    }

    init() throws {
        guard Self.initialized else { throw TerminalSurface.Failure.runtime }
        config = try Self.load()
        var runtime = ghostty_runtime_config_s(
            userdata: Unmanaged.passUnretained(self).toOpaque(), supports_selection_clipboard: false,
            wakeup_cb: { raw in
                guard let raw else { return }
                let engine = Unmanaged<TerminalEngine>.fromOpaque(raw).takeUnretainedValue()
                DispatchQueue.main.async { [weak engine] in if let app = engine?.app { ghostty_app_tick(app) } }
            },
            action_cb: { app, target, event in
                guard let app, let raw = ghostty_app_userdata(app) else { return false }
                let engine = Unmanaged<TerminalEngine>.fromOpaque(raw).takeUnretainedValue()
                let surface = target.tag == GHOSTTY_TARGET_SURFACE ? target.target.surface : nil
                let terminal = TerminalSurface.owner(surface.flatMap(ghostty_surface_userdata))
                guard let action = TerminalAction(event, target: terminal) else { return false }
                let targeted = surface != nil
                DispatchQueue.main.async { [weak engine, weak terminal] in
                    if targeted && terminal?.handle == nil { return }
                    engine?.dispatch?(terminal, action)
                }
                return true
            },
            read_clipboard_cb: TerminalClipboard.read,
            confirm_read_clipboard_cb: TerminalClipboard.confirm,
            write_clipboard_cb: TerminalClipboard.write,
            close_surface_cb: { raw, running in
                let terminal = TerminalSurface.owner(raw)
                DispatchQueue.main.async { [weak terminal] in terminal?.requestClose(running) }
            })
        app = ghostty_app_new(&runtime, config)
        guard app != nil else { throw TerminalSurface.Failure.application }
    }

    deinit {
        if let app { ghostty_app_free(app) }
        ghostty_config_free(config)
    }

    func reload(soft: Bool, target: TerminalSurface?) throws -> String? {
        guard let app else { return nil }
        let updated = soft ? config : try Self.load()
        if let handle = target?.handle {
            ghostty_surface_update_config(handle, updated)
        } else {
            ghostty_app_update_config(app, updated)
        }
        if !soft && target == nil {
            ghostty_config_free(config)
            config = updated
        }
        defer { if !soft && target != nil { ghostty_config_free(updated) } }
        guard ghostty_config_diagnostics_count(updated) > 0 else { return nil }
        return ghostty_config_get_diagnostic(updated, 0).message.map(String.init(cString:))
    }

    func focus(_ value: Bool) { if let app { ghostty_app_set_focus(app, value) } }
    func appearance(_ scheme: ghostty_color_scheme_e) { if let app { ghostty_app_set_color_scheme(app, scheme) } }
}
