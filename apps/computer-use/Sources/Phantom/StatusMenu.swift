import AppKit
import ComputerUseCore

/// The menu bar item while an agent works (1a of the session design): a template arrow and the time, or a pulsing
/// amber dot and what the agent waits for. Its menu holds a head with the title, the step and the time, then pause,
/// take over and stop. With several agents the arrow counts them, and the menu has a row for each with the same three
/// behind it.
@MainActor
public final class StatusMenu: NSObject, NSMenuDelegate {
    public struct Content: Equatable {
        /// Whose session this is, handed back with a press.
        public var id: String
        public var tag: AgentTag
        /// The app the agent works in, for its row among others.
        public var app: String?
        /// Names the app while the agent works in the background.
        public var title: String
        public var state: PhantomState
        public var mode: SessionMode
        public var time: String
        public var step: String

        public init(id: String, tag: AgentTag, app: String?, title: String, state: PhantomState, mode: SessionMode, time: String, step: String) {
            self.id = id
            self.tag = tag
            self.app = app
            self.title = title
            self.state = state
            self.mode = mode
            self.time = time
            self.step = step
        }
    }

    /// False when another app holds the key, so the menu offers no shortcut for it.
    public struct Keys: Equatable {
        public var pause: Bool
        public var stop: Bool

        public init(pause: Bool, stop: Bool) {
            self.pause = pause
            self.stop = stop
        }
    }

    /// Without an id the press is about every agent.
    public var onTogglePause: ((String?) -> Void)?
    public var onTakeOver: ((String) -> Void)?
    public var onStop: ((String?) -> Void)?
    private var item: NSStatusItem?
    private var contents: [Content] = []
    private var keys = Keys(pause: false, stop: false)
    private var config = OverlayConfig()
    private var rows: [String: NSMenuItem] = [:]
    private let head = MenuHeadView()
    private let dot = PulsingDot()

    override public init() {
        super.init()
    }

    public func show(_ contents: [Content], keys: Keys, config: OverlayConfig) {
        self.config = config
        self.keys = keys
        if item == nil {
            let item = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
            let menu = NSMenu()
            menu.delegate = self
            menu.autoenablesItems = false
            item.menu = menu
            item.button?.imagePosition = .imageLeading
            item.button?.addSubview(dot)
            self.item = item
        }
        update(contents)
    }

    public func hide() {
        if let item {
            NSStatusBar.system.removeStatusItem(item)
        }
        dot.removeFromSuperview()
        item = nil
        contents = []
        rows = [:]
    }

    private func update(_ contents: [Content]) {
        guard let button = item?.button, contents != self.contents, let first = contents.first else {
            return
        }
        self.contents = contents
        let waiting = contents.first { $0.state.waitsOnPerson }
        let font = NSFont.monospacedDigitSystemFont(ofSize: NSFont.systemFontSize, weight: .regular)
        if let waiting {
            let dark = button.effectiveAppearance.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua
            let text = "\(config.step(for: waiting.state, target: nil)) · \(waiting.time)"
            button.image = MenuBarLook.placeholder
            button.attributedTitle = NSAttributedString(string: text, attributes: [.font: font, .foregroundColor: MenuBarLook.needsText(dark: dark)])
        } else {
            button.image = MenuBarLook.arrow
            button.attributedTitle = NSAttributedString(string: contents.count == 1 ? first.time : "\(contents.count)", attributes: [.font: font])
        }
        button.layoutSubtreeIfNeeded()
        dot.isHidden = waiting == nil
        if waiting != nil, let cell = button.cell as? NSButtonCell {
            let rect = cell.imageRect(forBounds: button.bounds)
            let size = MenuBarLook.dot
            dot.frame = CGRect(x: rect.minX + MenuBarLook.dotLead, y: rect.midY - size / 2, width: size, height: size)
            dot.pulse(!NSWorkspace.shared.accessibilityDisplayShouldReduceMotion)
        }
        head.update(title: first.title, line: "\(first.step) · \(first.time)")
        // An open menu keeps its rows, so what they say follows while it is up.
        for content in contents {
            rows[content.id]?.subtitle = Self.line(of: content)
        }
    }

    public func menuNeedsUpdate(_ menu: NSMenu) {
        menu.removeAllItems()
        rows = [:]
        guard let first = contents.first else {
            return
        }
        guard contents.count > 1 else {
            let headItem = NSMenuItem()
            headItem.view = head
            menu.addItem(headItem)
            addControls(of: first, to: menu, keys: keys)
            return
        }
        for (content, name) in zip(contents, AgentTag.names(of: contents.map(\.tag), unnamed: config.agent)) {
            let row = NSMenuItem(title: name, action: nil, keyEquivalent: "")
            row.subtitle = Self.line(of: content)
            row.image = MenuBarLook.projectDot(content.tag.color)
            let actions = NSMenu()
            actions.autoenablesItems = false
            addControls(of: content, to: actions, keys: Keys(pause: false, stop: false))
            row.submenu = actions
            rows[content.id] = row
            menu.addItem(row)
        }
        menu.addItem(.separator())
        let working = contents.contains { $0.mode == .running }
        menu.addItem(pauseItem(working ? config.pauseAll : config.resumeAll, id: nil, key: keys.pause))
        menu.addItem(stopItem(config.stopAll, id: nil, key: keys.stop))
    }

    /// Pause, take over and stop of one agent.
    private func addControls(of content: Content, to menu: NSMenu, keys: Keys) {
        menu.addItem(pauseItem(content.mode == .running ? config.pause : config.resume, id: content.id, key: keys.pause))
        let takeOver = NSMenuItem(title: config.takeOver, action: #selector(takeOver), keyEquivalent: "")
        takeOver.target = self
        takeOver.representedObject = content.id
        takeOver.isEnabled = content.mode != .takenOver
        menu.addItem(takeOver)
        menu.addItem(.separator())
        menu.addItem(stopItem(config.stop, id: content.id, key: keys.stop))
    }

    private func pauseItem(_ title: String, id: String?, key: Bool) -> NSMenuItem {
        let item = NSMenuItem(title: title, action: #selector(togglePause), keyEquivalent: key ? " " : "")
        item.keyEquivalentModifierMask = .option
        item.target = self
        item.representedObject = id
        return item
    }

    private func stopItem(_ title: String, id: String?, key: Bool) -> NSMenuItem {
        let item = NSMenuItem(title: title, action: #selector(stop), keyEquivalent: key ? "\u{1b}" : "")
        item.keyEquivalentModifierMask = .option
        item.attributedTitle = NSAttributedString(string: title, attributes: [
            .foregroundColor: NSColor.systemRed,
            .font: NSFont.menuFont(ofSize: 0),
        ])
        item.target = self
        item.representedObject = id
        return item
    }

    private static func line(of content: Content) -> String {
        [content.app, content.step].compactMap { $0 }.joined(separator: " · ")
    }

    @objc private func togglePause(_ sender: NSMenuItem) {
        onTogglePause?(sender.representedObject as? String)
    }

    @objc private func takeOver(_ sender: NSMenuItem) {
        if let id = sender.representedObject as? String {
            onTakeOver?(id)
        }
    }

    @objc private func stop(_ sender: NSMenuItem) {
        onStop?(sender.representedObject as? String)
    }
}

/// The sizes and images of the menu bar item and its head.
@MainActor
enum MenuBarLook {
    static let mark: CGFloat = 14
    static let dot: CGFloat = 7
    static let pulse: Double = 2.4
    static let tile: CGFloat = 28
    static let tileRadius: CGFloat = 8
    static let tileMark: CGFloat = 16
    /// The button pads its image already: the arrow starts at its tip, and the dot keeps a little more from the words.
    static let markTrail: CGFloat = 1
    static let dotLead: CGFloat = 0
    static let dotTrail: CGFloat = 3
    static let projectDot: CGFloat = 10

    /// The arrow as a template image, so it takes the color of the menu bar, cut to start at its tip so the
    /// highlight has as much room on the left as on the right.
    static let arrow: NSImage = {
        let scale = mark / OverlayStyle.Cursor.box
        let tip = OverlayStyle.Cursor.hotspot.x
        let image = form(.arrow, size: mark, color: .black, lead: -tip * scale, trail: markTrail - (OverlayStyle.Cursor.box - 20.5) * scale)
        image.isTemplate = true
        return image
    }()

    /// Holds the dot's place in the button; the dot itself is a view that pulses.
    static let placeholder = NSImage(size: NSSize(width: dotLead + dot + dotTrail, height: dot), flipped: false) { _ in true }

    static func projectDot(_ color: ProjectColor) -> NSImage {
        NSImage(size: NSSize(width: projectDot, height: projectDot), flipped: false) { rect in
            NSColor(cgColor: .hex(color.rgb))?.setFill()
            NSBezierPath(ovalIn: rect).fill()
            return true
        }
    }

    /// A darker amber on a light menu bar, as the design has it, so the words stay legible.
    static func needsText(dark: Bool) -> NSColor {
        NSColor(cgColor: dark ? OverlayStyle.color(.needs) : .hex(0xB45309)) ?? .systemOrange
    }

    /// A form of the cursor filled with one color, in a square of `size` points as its 24-point box, with room
    /// beside it.
    static func form(_ form: PhantomForm, size: CGFloat, color: NSColor, lead: CGFloat = 0, trail: CGFloat = 0) -> NSImage {
        NSImage(size: NSSize(width: lead + size + trail, height: size), flipped: true) { _ in
            guard let context = NSGraphicsContext.current?.cgContext else {
                return false
            }
            context.translateBy(x: lead, y: 0)
            context.scaleBy(x: size / OverlayStyle.Cursor.box, y: size / OverlayStyle.Cursor.box)
            context.addPath(form.path)
            context.setFillColor(color.cgColor)
            context.fillPath()
            return true
        }
    }
}

/// The head of the menu, which nothing chooses: a graphite tile with the cursor in white, the title and the step with the time.
@MainActor
final class MenuHeadView: NSView {
    private let tile = NSImageView()
    private let title = NSTextField(labelWithString: "")
    private let line = NSTextField(labelWithString: "")
    private static let padding = NSEdgeInsets(top: 8, left: 9, bottom: 10, right: 9)
    private static let gap: CGFloat = 10
    private static let minimumWidth: CGFloat = 260

    init() {
        super.init(frame: .zero)
        let size = NSFont.menuFont(ofSize: 0).pointSize
        title.font = .systemFont(ofSize: size, weight: .semibold)
        line.font = .monospacedDigitSystemFont(ofSize: size, weight: .regular)
        line.textColor = .secondaryLabelColor
        tile.wantsLayer = true
        tile.layer?.backgroundColor = OverlayStyle.Ink.fill
        tile.layer?.cornerRadius = MenuBarLook.tileRadius
        tile.imageScaling = .scaleNone
        tile.image = MenuBarLook.form(.arrow, size: MenuBarLook.tileMark, color: .white)
        for view in [tile, title, line] {
            addSubview(view)
        }
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) is not used")
    }

    func update(title text: String, line lineText: String) {
        title.stringValue = text
        line.stringValue = lineText
        layoutContent()
    }

    private func layoutContent() {
        let padding = Self.padding
        let tileSize = MenuBarLook.tile
        title.sizeToFit()
        line.sizeToFit()
        let textLeft = padding.left + tileSize + Self.gap
        let width = max(Self.minimumWidth, textLeft + max(title.frame.width, line.frame.width) + padding.right)
        let textHeight = title.frame.height + line.frame.height
        let height = padding.top + max(tileSize, textHeight) + padding.bottom
        setFrameSize(NSSize(width: width, height: height))
        // AppKit's y runs up: the first line sits at the top.
        let top = height - padding.top
        tile.frame = CGRect(x: padding.left, y: top - tileSize, width: tileSize, height: tileSize)
        title.frame.origin = CGPoint(x: textLeft, y: top - title.frame.height)
        line.frame.origin = CGPoint(x: textLeft, y: top - title.frame.height - line.frame.height)
    }
}

/// The amber dot that stands in for the arrow while the agent waits for the person.
@MainActor
final class PulsingDot: NSView {
    init() {
        super.init(frame: .zero)
        wantsLayer = true
        layer?.backgroundColor = OverlayStyle.color(.needs)
        layer?.cornerRadius = MenuBarLook.dot / 2
        isHidden = true
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) is not used")
    }

    func pulse(_ moves: Bool) {
        guard let layer else {
            return
        }
        guard moves else {
            layer.removeAnimation(forKey: "pulse")
            return
        }
        guard layer.animation(forKey: "pulse") == nil else {
            return
        }
        let animation = CABasicAnimation(keyPath: "opacity")
        animation.fromValue = 1
        animation.toValue = 0.35
        animation.duration = MenuBarLook.pulse / 2
        animation.autoreverses = true
        animation.repeatCount = .infinity
        animation.timingFunction = CAMediaTimingFunction(name: .easeInEaseOut)
        layer.add(animation, forKey: "pulse")
    }
}
