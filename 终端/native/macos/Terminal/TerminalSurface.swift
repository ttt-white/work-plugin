import AppKit
import IOSurface
import Metal
import QuartzCore

// The Zig renderer asks us to append the export pass before commit. The
// queue is shared across panes, including redraws of the native toolbar.
@objc(WorkTerminalFrame)
final class FrameSink: NSObject {
    @objc static let sharedCommandQueue = MTLCreateSystemDefaultDevice()?.makeCommandQueue()
    private static let key = UnsafeRawPointer(Unmanaged.passUnretained(FrameSink.self as AnyObject).toOpaque())
    private let consume: (IOSurface, MTLCommandBuffer) -> Void

    init(_ consume: @escaping (IOSurface, MTLCommandBuffer) -> Void) {
        self.consume = consume
    }

    static func attach(_ sink: FrameSink?, to layer: CALayer) {
        objc_setAssociatedObject(layer, key, sink, .OBJC_ASSOCIATION_RETAIN)
    }

    @objc(encodeOnLayer:surface:commandBuffer:)
    static func encode(on layer: CALayer, surface: IOSurface, commandBuffer: MTLCommandBuffer) {
        autoreleasepool {
            let sink = objc_getAssociatedObject(layer, key) as? FrameSink
            sink?.consume(surface, commandBuffer)
        }
    }
}

/// The offscreen NSView is never attached to a window. All C handles are
/// accessed from the AppKit main loop; the frame sink only touches Metal.
final class TerminalSurface {
    enum Failure: Error { case invalidSize, runtime, configuration, application, surface, metalLayer }

    let engine: TerminalEngine
    var title = "Shell"
    var searching = false
    var handle: ghostty_surface_t? { surface }
    var needsConfirmation: Bool { surface.map(ghostty_surface_needs_confirm_quit) ?? false }
    private let view: NSView
    private let caret: (CGRect) -> Void
    private let closed: () -> Void
    private(set) var lastCaret: CGRect?
    private var surface: ghostty_surface_t?
    private var sink: FrameSink?
    private var showing = true
    private var composing = false

    static func owner(_ raw: UnsafeMutableRawPointer?) -> TerminalSurface? {
        raw.map { Unmanaged<TerminalSurface>.fromOpaque($0).takeUnretainedValue() }
    }

    init(engine: TerminalEngine? = nil, parent: TerminalSurface? = nil,
         context: ghostty_surface_context_e = GHOSTTY_SURFACE_CONTEXT_WINDOW,
         directory: String, width: Double, height: Double, scale: Double,
         frame: @escaping (IOSurface, MTLCommandBuffer) -> Void, caret: @escaping (CGRect) -> Void,
         closed: @escaping () -> Void) throws {
        precondition(Thread.isMainThread)
        guard Self.valid(width, height, scale) else { throw Failure.invalidSize }
        self.engine = try engine ?? TerminalEngine()
        guard let app = self.engine.app else { throw Failure.application }
        view = NSView(frame: CGRect(x: 0, y: 0, width: width, height: height))
        self.caret = caret
        self.closed = closed
        var options = parent?.handle.map { ghostty_surface_inherited_config($0, context) } ?? ghostty_surface_config_new()
        options.platform_tag = GHOSTTY_PLATFORM_MACOS
        options.platform.macos.nsview = Unmanaged.passUnretained(view).toOpaque()
        options.userdata = Unmanaged.passUnretained(self).toOpaque()
        options.scale_factor = scale
        surface = directory.withCString { path in
            if options.working_directory == nil { options.working_directory = path }
            #if WORK_NATIVE_PROBE
            return "/bin/bash --noprofile --norc -i".withCString { command in
                options.command = command
                return ghostty_surface_new(app, &options)
            }
            #else
            return ghostty_surface_new(app, &options)
            #endif
        }
        guard let surface else { close(); throw Failure.surface }
        guard let layer = view.layer else { close(); throw Failure.metalLayer }
        sink = FrameSink { [weak self] image, commandBuffer in
            frame(image, commandBuffer)
            DispatchQueue.main.async { [weak self] in self?.reportCaret() }
        }
        FrameSink.attach(sink, to: layer)
        ghostty_surface_set_display_id(surface, CGMainDisplayID())
        resize(width: width, height: height, scale: scale)
        focus(true)
        ghostty_surface_set_occlusion(surface, true)
        refresh()
    }

    deinit { close() }

    func close() {
        if let layer = view.layer { FrameSink.attach(nil, to: layer) }
        sink = nil
        if let surface {
            self.surface = nil
            ghostty_surface_free(surface)
        }

    }

    private static func valid(_ width: Double, _ height: Double, _ scale: Double) -> Bool {
        (0.5...4).contains(scale) && (1...16384).contains(width * scale) && (1...16384).contains(height * scale)
    }

    func resize(width: Double, height: Double, scale: Double) {
        guard let surface, let layer = view.layer, Self.valid(width, height, scale) else { return }
        let w = (width * scale).rounded(), h = (height * scale).rounded()
        let size = CGSize(width: w / scale, height: h / scale)
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        view.setFrameSize(size)
        layer.frame = CGRect(origin: .zero, size: size)
        layer.contentsScale = scale
        CATransaction.commit()
        ghostty_surface_set_content_scale(surface, scale, scale)
        ghostty_surface_set_size(surface, UInt32(w), UInt32(h))
        refresh()
    }

    func visible(_ value: Bool) {
        guard let surface, showing != value else { return }
        showing = value
        if let layer = view.layer { FrameSink.attach(value ? sink : nil, to: layer) }
        ghostty_surface_set_occlusion(surface, value)
        if value { refresh() }
    }

    func focus(_ value: Bool) {
        guard let surface else { return }
        if !value && composing { preedit("") }
        ghostty_surface_set_focus(surface, value)
    }

    func refresh() {
        guard let surface, showing else { return }
        ghostty_surface_refresh(surface)
    }

    private func reportCaret() {
        guard let surface, showing else { return }
        var x = 0.0, y = 0.0, width = 0.0, height = 0.0
        ghostty_surface_ime_point(surface, &x, &y, &width, &height)
        // Ghostty reports the bottom of the cell. Work expects a top-left rect.
        let rect = CGRect(x: x, y: y - height, width: width, height: height)
        if lastCaret != rect {
            lastCaret = rect
            caret(rect)
        }
    }

    private static func modifiers(_ bits: UInt) -> ghostty_input_mods_e {
        let flags = NSEvent.ModifierFlags(rawValue: bits)
        var result = GHOSTTY_MODS_NONE.rawValue
        if flags.contains(.command) { result |= GHOSTTY_MODS_SUPER.rawValue }
        if flags.contains(.option) { result |= GHOSTTY_MODS_ALT.rawValue }
        if flags.contains(.shift) { result |= GHOSTTY_MODS_SHIFT.rawValue }
        if flags.contains(.control) { result |= GHOSTTY_MODS_CTRL.rawValue }
        if flags.contains(.capsLock) { result |= GHOSTTY_MODS_CAPS.rawValue }
        if bits & UInt(NX_DEVICERCMDKEYMASK) != 0 { result |= GHOSTTY_MODS_SUPER_RIGHT.rawValue }
        if bits & UInt(NX_DEVICERALTKEYMASK) != 0 { result |= GHOSTTY_MODS_ALT_RIGHT.rawValue }
        if bits & UInt(NX_DEVICERSHIFTKEYMASK) != 0 { result |= GHOSTTY_MODS_SHIFT_RIGHT.rawValue }
        if bits & UInt(NX_DEVICERCTLKEYMASK) != 0 { result |= GHOSTTY_MODS_CTRL_RIGHT.rawValue }
        return ghostty_input_mods_e(result)
    }

    func key(code: UInt16, flags: UInt, text: String, unmodified: String, down: Bool, repeatKey: Bool) {
        guard let surface else { return }
        var event = ghostty_input_key_s()
        event.action = down ? (repeatKey ? GHOSTTY_ACTION_REPEAT : GHOSTTY_ACTION_PRESS) : GHOSTTY_ACTION_RELEASE
        event.keycode = UInt32(code)
        event.mods = Self.modifiers(flags)
        event.composing = composing
        event.unshifted_codepoint = unmodified.unicodeScalars.first?.value ?? 0
        let translated = ghostty_surface_key_translation_mods(surface, event.mods)
        let notText = GHOSTTY_MODS_CTRL.rawValue | GHOSTTY_MODS_SUPER.rawValue |
            GHOSTTY_MODS_CTRL_RIGHT.rawValue | GHOSTTY_MODS_SUPER_RIGHT.rawValue
        event.consumed_mods = ghostty_input_mods_e(translated.rawValue & ~notText)

        // Ghostty encodes control sequences and function keys from their
        // physical key codes; never inject AppKit's private-use characters.
        let optionAsAlt = event.mods.rawValue & GHOSTTY_MODS_ALT.rawValue != 0 &&
            translated.rawValue & GHOSTTY_MODS_ALT.rawValue == 0
        var characters = optionAsAlt ? unmodified : text
        if let first = characters.unicodeScalars.first, first.value < 32,
           event.mods.rawValue & GHOSTTY_MODS_CTRL.rawValue != 0 {
            characters = unmodified
        }
        if down, let first = characters.unicodeScalars.first, first.value >= 32, first.value != 127,
           !(0xF700...0xF8FF).contains(first.value) {
            characters.withCString { value in
                event.text = value
                _ = ghostty_surface_key(surface, event)
            }
        } else {
            _ = ghostty_surface_key(surface, event)
        }
    }

    func preedit(_ text: String) {
        guard let surface else { return }
        composing = !text.isEmpty
        text.withCString { ghostty_surface_preedit(surface, $0, UInt(text.utf8.count)) }
    }

    func text(_ text: String) {
        guard let surface else { return }
        if composing { preedit("") }
        guard !text.isEmpty else { return }
        // IME commits are key input, not clipboard pastes. In particular,
        // a full-screen terminal must not receive bracketed paste markers.
        text.withCString { value in
            var event = ghostty_input_key_s()
            event.action = GHOSTTY_ACTION_PRESS
            event.text = value
            _ = ghostty_surface_key(surface, event)
        }
    }

    func mouse(x: Double, y: Double, flags: UInt) {
        guard let surface, x.isFinite, y.isFinite else { return }
        ghostty_surface_mouse_pos(surface, x, y, Self.modifiers(flags))
    }

    func button(_ number: Int, down: Bool, flags: UInt) {
        guard let surface, (0...10).contains(number) else { return }
        let button = ghostty_input_mouse_button_e(UInt32(number + 1))
        _ = ghostty_surface_mouse_button(surface, down ? GHOSTTY_MOUSE_PRESS : GHOSTTY_MOUSE_RELEASE,
                                        button, Self.modifiers(flags))
    }

    func scroll(x: Double, y: Double, precise: Bool) {
        guard let surface, x.isFinite, y.isFinite else { return }
        ghostty_surface_mouse_scroll(surface, x, y, precise ? 1 : 0)
    }

    func requestClose(_ running: Bool) {
        guard handle != nil else { return }
        if let dispatch = engine.dispatch { dispatch(self, .close(running)) }
        else { closed() }
    }

    func appearance(_ scheme: ghostty_color_scheme_e, display: UInt32) {
        guard let surface else { return }
        ghostty_surface_set_display_id(surface, display)
        ghostty_surface_set_color_scheme(surface, scheme)
    }

    @discardableResult func bind(_ action: String) -> Bool {
        guard let surface else { return false }
        return action.withCString { ghostty_surface_binding_action(surface, $0, UInt(action.utf8.count)) }
    }

    func visibleText(_ region: ghostty_point_tag_e = GHOSTTY_POINT_VIEWPORT) -> String {
        guard let surface else { return "" }
        let selection = ghostty_selection_s(
            top_left: .init(tag: region, coord: GHOSTTY_POINT_COORD_TOP_LEFT, x: 0, y: 0),
            bottom_right: .init(tag: region, coord: GHOSTTY_POINT_COORD_BOTTOM_RIGHT, x: 0, y: 0),
            rectangle: false
        )
        var content = ghostty_text_s()
        guard ghostty_surface_read_text(surface, selection, &content) else { return "" }
        defer { ghostty_surface_free_text(surface, &content) }
        return content.text.map { String(cString: $0) } ?? ""
    }
}
