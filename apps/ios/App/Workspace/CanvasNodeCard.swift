import RuimtePulsar
import RuimteShared
import UIKit

/// What a node's card shows under its head, read from what the app holds for the node, as the desktop's node shows
/// its chat, its screen, its paper or its page.
struct CanvasNodeFace: Equatable {
    enum Mark: Equatable {
        case waiting, working, done, error, failed, paused
    }

    struct Line: Equatable {
        enum Tone: Equatable {
            case muted, running, positive, error, faint
        }

        var text: String
        var tone: Tone = .muted
    }

    enum Body: Equatable {
        case lines([Line])
        /// What a chat waits on, with the command it wants to run in a code line.
        case request(label: String, code: String?)
        case terminal([String])
        case note(String)
        /// A page's address, above where its page stands.
        case page(String)
    }

    var icon: String
    /// The CLI of a chat or terminal, whose mark is its icon.
    var provider: String?
    var mark: Mark?
    /// The status of the task another agent opened it with.
    var task: Line?
    var body: Body
}

/// What the faces are made of, gathered from the stores of the workspace once per change.
struct CanvasFaceSources {
    var statuses: [String: AgentStatus] = [:]
    var needingYou = Set<String>()
    var unseen = Set<String>()
    var stops: [String: NodeStop] = [:]
    var waits: [String: ChatWait] = [:]
    var activity: [String: ChatActivity] = [:]
    var providers: [String: String] = [:]
    var tasks: [String: AgentTask] = [:]
    var screens: [String: [String]] = [:]
}

@MainActor enum CanvasNodeFaces {
    /// A face for every node but a group, which draws as a frame.
    static func make(_ canvas: JSONValue, sources: CanvasFaceSources) -> [String: CanvasNodeFace] {
        let links = CanvasNodeSections.Links(canvas)
        var faces: [String: CanvasNodeFace] = [:]
        for node in canvas.list("nodes") where node.text("kind") != "group" {
            faces[node.stableID] = face(node, links: links, sources: sources)
        }
        return faces
    }

    /// Puts new screens on the cards of these terminals and leaves every other face as it was. Answers the terminals
    /// whose face changed.
    static func update(
        _ faces: inout [String: CanvasNodeFace], screens: [String: [String]], of ids: Set<String>,
        commands: [String: String]
    ) -> [String] {
        var changed: [String] = []
        for id in ids {
            guard let command = commands[id], var face = faces[id] else { continue }
            let body = terminalBody(command: command, screen: screens[id] ?? [])
            guard face.body != body else { continue }
            face.body = body
            faces[id] = face
            changed.append(id)
        }
        return changed
    }

    private static func terminalBody(command: String, screen: [String]) -> CanvasNodeFace.Body {
        .terminal(screen.isEmpty && !command.isEmpty ? ["$ \(command)"] : screen)
    }

    private static func face(
        _ node: JSONValue, links: CanvasNodeSections.Links, sources: CanvasFaceSources
    ) -> CanvasNodeFace {
        let id = node.stableID
        let kind = node.text("kind")
        let provider = node["provider"]?.stringValue ?? sources.providers[id]
        var face = CanvasNodeFace(
            icon: WorkspaceViewIcon.name(for: node),
            provider: kind == "chat" || kind == "terminal" ? provider : nil,
            mark: mark(id, sources: sources), body: .lines([]))
        if let task = sources.tasks[id] {
            face.task = CanvasNodeFace.Line(
                text: String(localized: "Task: \(TaskMark.word(task.status))", comment: "%@ is the status of the task"),
                tone: tone(AgentWorkLook(taskStatus: task.status)))
        }
        switch kind {
        case "chat", "design":
            face.body = chatBody(node, links: links, sources: sources, mark: face.mark)
        case "terminal":
            face.body = terminalBody(
                command: node["command"]?.stringValue ?? "", screen: sources.screens[id] ?? [])
        case "note":
            face.body = .note(node["body"]?.stringValue ?? "")
        case "browser":
            face.body = .page(address(node["url"]?.stringValue ?? ""))
        case "file":
            let path = node["path"]?.stringValue ?? ""
            face.body = .lines(path.isEmpty ? [] : [CanvasNodeFace.Line(text: path)])
        case "device":
            let device = node["device"]
            let name = [device?["name"]?.stringValue, device?["runtime"]?.stringValue].compactMap { $0 }
            face.body = .lines(name.isEmpty ? [] : [CanvasNodeFace.Line(text: name.joined(separator: " · "))])
        default:
            face.body = .lines([CanvasNodeFace.Line(text: ProjectKinds.label(kind), tone: .faint)])
        }
        return face
    }

    /// What waits on a person first, then what runs, then why it stands still, then what ended while nobody looked.
    static func mark(_ id: String, sources: CanvasFaceSources) -> CanvasNodeFace.Mark? {
        if sources.needingYou.contains(id) { return .waiting }
        switch sources.statuses[id] {
        case .running: return .working
        case .error: return .error
        default: break
        }
        switch sources.stops[id] {
        case .failed: return .failed
        case .paused: return .paused
        case nil: return sources.unseen.contains(id) ? .done : nil
        }
    }

    /// The request it waits on; otherwise what runs beside its turn and the nodes it reads and works on.
    private static func chatBody(
        _ node: JSONValue, links: CanvasNodeSections.Links, sources: CanvasFaceSources, mark: CanvasNodeFace.Mark?
    ) -> CanvasNodeFace.Body {
        let id = node.stableID
        if let request = sources.waits[id]?.requests.lazy.compactMap(NowRequest.init).first {
            if let command = request.approval?.command {
                return .request(label: String(localized: "Wants to run"), code: command)
            }
            return .request(label: request.inlineQuestion?.text ?? request.wants, code: nil)
        }
        var lines: [CanvasNodeFace.Line] = []
        let activity = sources.activity[id]
        for background in (activity?.background ?? []).prefix(2) {
            lines.append(
                CanvasNodeFace.Line(
                    text: String(
                        localized: "Running \(background.name)…", comment: "%@ is what a chat runs in the background")))
        }
        if let queued = activity?.queued, queued > 0 {
            lines.append(CanvasNodeFace.Line(text: String(localized: "\(queued) queued")))
        }
        if lines.isEmpty, mark == .working {
            lines.append(CanvasNodeFace.Line(text: String(localized: "Working…"), tone: .running))
        }
        if let read = links.of(id) {
            lines.append(CanvasNodeFace.Line(text: read, tone: .faint))
        }
        return .lines(lines)
    }

    /// The host, port and path a page is on, without the scheme.
    static func address(_ url: String) -> String {
        guard let parsed = URL(string: url), let address = parsed.hostAndPort else { return url }
        return parsed.path() == "/" ? address : address + parsed.path()
    }

    private static func tone(_ look: AgentWorkLook) -> CanvasNodeFace.Line.Tone {
        switch look {
        case .running: .running
        case .done: .positive
        case .failed: .error
        case .stopped: .faint
        }
    }
}

/// Draws a node as a card in canvas coordinates: its head with the view's icon, its title and its state at the end,
/// a hairline, and what its face says under it. The sizes are canvas units, so a card reads as the desktop's at the
/// same zoom.
@MainActor enum CanvasNodeCard {
    static let radius: CGFloat = 16
    static let head: CGFloat = 42
    private static let inset: CGFloat = 14
    private static let iconSize: CGFloat = 18
    private static let titleFont = UIFont.systemFont(ofSize: 17, weight: .semibold)
    private static let bodyFont = UIFont.systemFont(ofSize: 15)
    private static let codeFont = UIFont.monospacedSystemFont(ofSize: 14, weight: .regular)

    static func draw(_ node: StoredNode, frame: CGRect, face: CanvasNodeFace?) {
        let note = node.kind == .note
        let accent = note ? nil : MobileStyle.nodeAccentColor(node.accent ?? "")
        let shape = UIBezierPath(roundedRect: frame, cornerRadius: radius)
        let paper = note ? MobileStyle.notePaperColor(accent: node.accent ?? "", color: node.color ?? "") : nil
        (paper ?? MobileStyle.panelColor).setFill()
        shape.fill()

        guard let context = UIGraphicsGetCurrentContext() else { return }
        context.saveGState()
        shape.addClip()
        let headRect = CGRect(x: frame.minX, y: frame.minY, width: frame.width, height: min(head, frame.height))
        drawHead(node, rect: headRect, face: face)
        hairline.setFill()
        UIRectFill(CGRect(x: frame.minX, y: headRect.maxY - 1, width: frame.width, height: 1))
        var body = CGRect(x: frame.minX, y: headRect.maxY, width: frame.width, height: frame.maxY - headRect.maxY)
        if node.kind == .terminal {
            MobileStyle.insetColor.setFill()
            UIRectFill(body)
        }
        body = body.insetBy(dx: inset, dy: 10)
        if let task = face?.task {
            body.origin.y += drawText(task.text, in: body, font: bodyFont, color: color(task.tone), lines: 1) + 4
        }
        if let face { drawBody(face.body, in: body) }
        context.restoreGState()

        // A note wears its color as paper; any other node on its edge, as the desktop draws it.
        (accent?.withAlphaComponent(0.6) ?? MobileStyle.borderColor).setStroke()
        shape.lineWidth = accent == nil ? 1 : 1.5
        shape.stroke()
    }

    private static var hairline: UIColor { UIColor.label.withAlphaComponent(0.08) }

    private static func drawHead(_ node: StoredNode, rect: CGRect, face: CanvasNodeFace?) {
        var x = rect.minX + inset
        let icon = CGRect(x: x, y: rect.midY - iconSize / 2, width: iconSize, height: iconSize)
        if let provider = face?.provider, face?.icon == ProjectKinds.row(node.kind.rawValue)?.icon,
            let mark = ProviderMark.assets[provider].flatMap({ UIImage(named: $0) })
        {
            mark.withTintColor(MobileStyle.mutedColor, renderingMode: .alwaysOriginal).draw(in: icon)
        } else {
            drawIcon(face?.icon ?? WorkspaceViewIcon.name(for: node), in: icon, color: MobileStyle.mutedColor)
        }
        x = icon.maxX + 8
        let markWidth: CGFloat = face?.mark == nil ? 0 : 22
        let title = CGRect(
            x: x, y: rect.midY - titleFont.lineHeight / 2, width: max(0, rect.maxX - inset - markWidth - x),
            height: titleFont.lineHeight)
        drawText(node.title, in: title, font: titleFont, color: MobileStyle.textColor, lines: 1)
        if let mark = face?.mark {
            drawMark(mark, at: CGPoint(x: rect.maxX - inset - 7, y: rect.midY))
        }
    }

    private static func drawBody(_ body: CanvasNodeFace.Body, in rect: CGRect) {
        switch body {
        case .lines(let lines):
            var y = rect.minY
            for line in lines where y < rect.maxY {
                let area = CGRect(x: rect.minX, y: y, width: rect.width, height: rect.maxY - y)
                y += drawText(line.text, in: area, font: bodyFont, color: color(line.tone), lines: 3) + 4
            }
        case .request(let label, let code):
            let used = drawText(label, in: rect, font: bodyFont, color: MobileStyle.mutedColor, lines: 3)
            guard let code else { return }
            let lineHeight = codeFont.lineHeight
            let box = CGRect(x: rect.minX, y: rect.minY + used + 8, width: rect.width, height: lineHeight + 12)
            guard box.maxY <= rect.maxY + 10 else { return }
            MobileStyle.insetColor.setFill()
            UIBezierPath(roundedRect: box, cornerRadius: 8).fill()
            drawText(code, in: box.insetBy(dx: 8, dy: 6), font: codeFont, color: MobileStyle.textColor, lines: 1)
        case .terminal(let lines):
            let lineHeight = codeFont.lineHeight + 3
            let fits = max(0, Int(rect.height / lineHeight))
            for (index, line) in lines.suffix(fits).enumerated() {
                let row = CGRect(
                    x: rect.minX, y: rect.minY + CGFloat(index) * lineHeight, width: rect.width, height: lineHeight)
                drawText(
                    line, in: row, font: codeFont, color: MobileStyle.textColor.withAlphaComponent(0.85), lines: 1)
            }
        case .note(let text):
            drawText(text, in: rect, font: bodyFont, color: .label.withAlphaComponent(0.8), lines: 0)
        case .page(let address):
            let bar = CGRect(x: rect.minX, y: rect.minY, width: rect.width, height: bodyFont.lineHeight + 10)
            UIColor.label.withAlphaComponent(0.06).setFill()
            UIBezierPath(roundedRect: bar, cornerRadius: 8).fill()
            drawText(
                address, in: bar.insetBy(dx: 8, dy: 5), font: bodyFont, color: MobileStyle.mutedColor, lines: 1)
            let page = CGRect(x: rect.minX, y: bar.maxY + 8, width: rect.width, height: rect.maxY - bar.maxY - 8)
            guard page.height > 24 else { return }
            UIColor.label.withAlphaComponent(0.04).setFill()
            UIBezierPath(roundedRect: page, cornerRadius: 8).fill()
            let glyph = min(28, page.height / 3)
            drawIcon(
                "globe", in: CGRect(x: page.midX - glyph / 2, y: page.midY - glyph / 2, width: glyph, height: glyph),
                color: MobileStyle.faintColor)
        }
    }

    /// The state at the end of the head: a dot for what waits, ended or failed, a ring while it works.
    private static func drawMark(_ mark: CanvasNodeFace.Mark, at center: CGPoint) {
        switch mark {
        case .working:
            let ring = UIBezierPath(arcCenter: center, radius: 6, startAngle: 0, endAngle: .pi * 2, clockwise: true)
            ring.lineWidth = 2
            MobileStyle.statusRunningColor.withAlphaComponent(0.25).setStroke()
            ring.stroke()
            let arc = UIBezierPath(
                arcCenter: center, radius: 6, startAngle: -.pi / 2, endAngle: 0, clockwise: true)
            arc.lineWidth = 2
            arc.lineCapStyle = .round
            MobileStyle.statusRunningColor.setStroke()
            arc.stroke()
        case .failed, .paused:
            let tone = mark == .failed ? MobileTone.failed : .paused
            drawIcon(
                tone.symbol, in: CGRect(x: center.x - 7, y: center.y - 7, width: 14, height: 14),
                color: mark == .failed ? MobileStyle.statusErrorColor : MobileStyle.mutedColor)
        case .waiting, .done, .error:
            let color =
                mark == .waiting
                ? MobileStyle.statusNeedsYouColor
                : mark == .done ? MobileStyle.accentColor : MobileStyle.statusErrorColor
            color.setFill()
            UIBezierPath(ovalIn: CGRect(x: center.x - 4, y: center.y - 4, width: 8, height: 8)).fill()
        }
    }

    static func drawIcon(_ name: String, in rect: CGRect, color: UIColor) {
        guard let icon = LucideNames.icon(named: name) else { return }
        let path = UIBezierPath(cgPath: icon.shape.path(in: rect).cgPath)
        path.lineWidth = rect.width / 12
        path.lineCapStyle = .round
        path.lineJoinStyle = .round
        color.setStroke()
        path.stroke()
    }

    /// Draws up to `lines` lines, none for as many as fit, and says how tall they came out.
    @discardableResult static func drawText(
        _ text: String, in rect: CGRect, font: UIFont, color: UIColor, lines: Int
    ) -> CGFloat {
        guard rect.width > 0, rect.height > 0, !text.isEmpty else { return 0 }
        let paragraph = NSMutableParagraphStyle()
        paragraph.lineBreakMode = lines == 1 ? .byTruncatingTail : .byWordWrapping
        paragraph.lineHeightMultiple = lines == 1 ? 1 : 1.1
        let attributes: [NSAttributedString.Key: Any] = [
            .font: font, .foregroundColor: color, .paragraphStyle: paragraph,
        ]
        let lineHeight = font.lineHeight * paragraph.lineHeightMultiple
        let allowed = lines == 0 ? rect.height : min(rect.height, lineHeight * CGFloat(lines) + 1)
        let area = CGRect(x: rect.minX, y: rect.minY, width: rect.width, height: allowed)
        let options: NSStringDrawingOptions = [.usesLineFragmentOrigin, .truncatesLastVisibleLine]
        (text as NSString).draw(with: area, options: options, attributes: attributes, context: nil)
        let measured = (text as NSString).boundingRect(
            with: CGSize(width: area.width, height: .greatestFiniteMagnitude), options: options,
            attributes: attributes, context: nil)
        return min(ceil(measured.height), allowed)
    }

    private static func color(_ tone: CanvasNodeFace.Line.Tone) -> UIColor {
        switch tone {
        case .muted: MobileStyle.mutedColor
        case .running: MobileStyle.statusRunningColor
        case .positive: MobileStyle.statusIdleColor
        case .error: MobileStyle.statusErrorColor
        case .faint: MobileStyle.faintColor
        }
    }
}
