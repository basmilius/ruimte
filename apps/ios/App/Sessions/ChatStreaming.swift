import SwiftUI

enum ChatStreamingMode: String, CaseIterable {
    case words, blocks, whole
    /// The desktop's words under Settings, Chats, Show replies.
    var label: String {
        switch self {
        case .words: String(localized: "Word by word")
        case .blocks: String(localized: "Paragraph by paragraph")
        case .whole: String(localized: "When complete")
        }
    }
}

/// Writes out an answer at an even pace while it comes in, however unevenly the machine sends it. It runs only while
/// something is left to write.
@MainActor @Observable
final class ChatPacer {
    /// What comes in this soon after a return was missed, in seconds.
    nonisolated static let missedWindow = 1.5

    private(set) var shown: String
    /// Whether part of what arrived is still to be written.
    private(set) var isBehind = false
    /// Whether the last words of `shown` were written, and not put there whole.
    private(set) var arriving: Bool
    /// The blocks that were there when the answer came on screen, which never fade in.
    @ObservationIgnored private(set) lazy var firstBlocks = isFresh ? 0 : MarkdownSegments.settled(text).count
    /// Whether the answer began on screen, so its first words are written too.
    @ObservationIgnored let isFresh: Bool
    @ObservationIgnored private var text: String
    @ObservationIgnored private var live: Bool
    @ObservationIgnored private var paused = true
    /// Nothing was missed of an answer that began on screen, until it is paused.
    @ObservationIgnored private var wasAway: Bool
    @ObservationIgnored private var resumedAt = -Double.infinity
    @ObservationIgnored private lazy var characters = Array(text)
    @ObservationIgnored private lazy var shownCount = shown.count
    @ObservationIgnored private lazy var reveal = ChatReveal(position: shown.count)

    init(text: String, live: Bool) {
        self.text = text
        self.live = live
        // An answer this short began just now. One that is reopened later stands there whole.
        isFresh = live && text.utf8.count <= 40
        arriving = isFresh
        wasAway = !isFresh
        shown = isFresh ? "" : text
        isBehind = shown != text
    }

    func pause() {
        paused = true
        wasAway = true
        showAll()
    }

    func resume(now: Double) {
        guard paused else { return }
        paused = false
        if wasAway { resumedAt = now }
    }

    func receive(_ next: String, live: Bool, now: Double) {
        let added = next.utf8.count - text.utf8.count
        let grows = next.hasPrefix(text)
        self.live = live
        if next != text {
            text = next
            characters = Array(next)
        }
        // What was missed while the app or the chat was away is no writing.
        let missed = added > 200 && now - resumedAt < Self.missedWindow
        if paused || !grows || missed {
            showAll()
        } else if shownCount < characters.count {
            isBehind = true
        }
    }

    func write(now: Double) {
        guard isBehind else { return }
        guard characters.count - reveal.position <= ChatReveal.burst else { return showAll() }
        reveal.advance(to: characters.count, now: now, finished: !live)
        let next = ChatReveal.boundaryCount(characters, position: reveal.position, finished: !live)
        if next > shownCount {
            arriving = true
            shown += String(characters[shownCount..<next])
            shownCount = next
        }
        // The last word of a live answer may still grow, and waits for what comes after it.
        isBehind = reveal.position < characters.count || (!live && shownCount < characters.count)
    }

    private func showAll() {
        if shown != text {
            arriving = false
            shown = text
        }
        shownCount = characters.count
        reveal.jump(to: shownCount)
        isBehind = false
    }
}

struct ChatStreamingMessage: View {
    let text: String
    let streaming: Bool
    @AppStorage(Settings.chatStreaming) private var mode
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.accessibilityVoiceOverEnabled) private var voiceOver
    @Environment(\.scenePhase) private var scenePhase
    @State private var pacer: ChatPacer
    @State private var sawWriting: Bool

    init(text: String, streaming: Bool) {
        self.text = text
        self.streaming = streaming
        _pacer = State(initialValue: ChatPacer(text: text, live: streaming))
        _sawWriting = State(initialValue: streaming)
    }

    private var paces: Bool { scenePhase == .active && !reduceMotion && !voiceOver && mode == .words }

    var body: some View {
        Group {
            if mode == .whole {
                if streaming {
                    ChatLiveLabel(text: String(localized: "Writing…"))
                } else {
                    MarkdownMessage(text: text).modifier(ChatBlockArrival(enabled: sawWriting))
                }
            } else if mode == .blocks {
                let chunks = streaming ? MarkdownSegments.settled(text) : MarkdownSegments.split(text)
                VStack(alignment: .leading, spacing: 14) {
                    ForEach(Array(chunks.enumerated()), id: \.offset) { index, chunk in
                        MarkdownMessage(text: chunk).modifier(
                            ChatBlockArrival(enabled: sawWriting && index >= pacer.firstBlocks))
                    }
                    if streaming { ChatLiveLabel(text: String(localized: "Writing…")) }
                }
            } else if pacer.shown.isEmpty && streaming {
                ChatLiveLabel(text: String(localized: "Writing…")).font(.body)
            } else {
                MarkdownMessage(
                    text: pacer.shown, streaming: streaming || pacer.isBehind, arriving: pacer.arriving,
                    isFresh: pacer.isFresh)
            }
        }
        .onChange(of: paces, initial: true) { _, paces in
            if paces { pacer.resume(now: CACurrentMediaTime()) } else { pacer.pause() }
        }
        .onChange(of: streaming) { _, live in
            pacer.receive(text, live: live, now: CACurrentMediaTime())
            if live { sawWriting = true }
        }
        .onChange(of: text) { _, text in pacer.receive(text, live: streaming, now: CACurrentMediaTime()) }
        .task(id: paces && pacer.isBehind) {
            while paces, pacer.isBehind, !Task.isCancelled {
                pacer.write(now: CACurrentMediaTime())
                do { try await Task.sleep(for: .seconds(ChatReveal.step)) } catch { return }
            }
        }
    }
}

private struct ChatWordMark: TextAttribute {
    let word: Int
}

private struct ChatPillMark: TextAttribute {
    let pill: ChatPill
}

/// Draws the ground of each pill behind its text.
private struct ChatPillRenderer: TextRenderer {
    func draw(layout: Text.Layout, in context: inout GraphicsContext) {
        for line in layout {
            var pill: (pill: ChatPill, rect: CGRect)?
            for run in line {
                let mark = run[ChatPillMark.self]?.pill
                if let current = pill, current.pill != mark {
                    fill(current.pill, current.rect, in: context)
                    pill = nil
                }
                if let mark {
                    let rect = run.typographicBounds.rect
                    pill = (mark, pill?.rect.union(rect) ?? rect)
                }
            }
            if let pill { fill(pill.pill, pill.rect, in: context) }
            for run in line {
                if run[ChatPillMark.self]?.pill.isReference == true {
                    // A link takes the tint whatever color it carries, so a reference draws as a mask in the text's.
                    var context = context
                    context.clipToLayer { layer in layer.draw(run) }
                    context.fill(
                        Path(run.typographicBounds.rect.insetBy(dx: -4, dy: -4)), with: .color(MobileStyle.text))
                } else {
                    context.draw(run)
                }
            }
        }
    }

    private func fill(_ pill: ChatPill, _ rect: CGRect, in context: GraphicsContext) {
        if pill.kind == .code {
            let shape = RoundedRectangle(cornerRadius: 4).path(in: rect.insetBy(dx: 0, dy: -1))
            context.fill(shape, with: .color(MobileStyle.inset))
        } else if pill.isReference {
            let shape = RoundedRectangle(cornerRadius: 6).path(in: rect.insetBy(dx: 0, dy: -2))
            context.fill(shape, with: .color(MobileStyle.text.opacity(0.08)))
            context.stroke(shape, with: .color(MobileStyle.text.opacity(0.16)), lineWidth: 1)
        } else {
            let shape = RoundedRectangle(cornerRadius: 6).path(in: rect.insetBy(dx: 0, dy: -2))
            context.fill(shape, with: .color(pill.tint.opacity(0.12)))
            context.stroke(shape, with: .color(pill.tint.opacity(0.25)), lineWidth: 1)
        }
    }
}

extension EnvironmentValues {
    /// Whether what appears in a text now is being written, and fades in.
    @Entry var chatArriving = false
    /// What a text stands on, which covers a word until it fades in.
    @Entry var chatGround = MobileStyle.surface
}

/// What a view works out on its first draw and keeps, without a second draw to store it.
@MainActor private final class ChatKept<Value> {
    var value: Value

    init(_ value: Value) { self.value = value }
}

struct ChatFadingText: View {
    let text: AttributedString
    @Environment(\.chatArriving) private var arriving
    @Environment(\.chatGround) private var ground
    @State private var arrivals = ChatKept(ChatWordArrivals())

    var body: some View {
        let plain = String(text.characters)
        arrivals.value.read(plain, arriving: arriving, now: CACurrentMediaTime())
        let begins = arrivals.value.begins
        return rendered(plain, begins: begins)
            .overlayPreferenceValue(Text.LayoutKey.self) { layouts in
                if !begins.isEmpty {
                    GeometryReader { geometry in
                        ChatVeil(
                            covers: covers(begins) { layouts.map { (geometry[$0.origin], $0.layout) } }, ground: ground)
                    }
                    .allowsHitTesting(false).accessibilityHidden(true)
                }
            }
    }

    @ViewBuilder private func rendered(_ plain: String, begins: [Int: Double]) -> some View {
        let output = words(plain, from: begins.keys.min())
        if text.runs[ChatPillAttribute.self].contains(where: { $0.0 != nil }) {
            output.textRenderer(ChatPillRenderer())
        } else {
            output
        }
    }

    /// The text, with every word from `first` on marked by its place, so the layout says where it stands.
    private func words(_ plain: String, from first: Int?) -> Text {
        let runs = text.runs[ChatPillAttribute.self]
        guard first != nil || runs.contains(where: { $0.0 != nil }) else { return Text(text) }
        let ends = first == nil ? [] : ChatWordArrivals.wordEnds(plain)
        var word = first ?? 0
        var wordEnd = ends.indices.contains(word) ? ends[word] : .max
        var offset = 0
        let settled = first.map { $0 == 0 ? 0 : ends[$0 - 1] } ?? .max
        var output = Text(verbatim: "")
        for (pill, range) in runs {
            let sigil = pill?.hasMark == true ? text.characters.index(after: range.lowerBound) : nil
            var start = range.lowerBound
            let length = text.characters.distance(from: start, to: range.upperBound)
            let runEnd = offset + length
            while offset < runEnd {
                // A pill is one word however many it reads as, so its ground comes in with it.
                let marked = offset >= settled
                let end = pill != nil ? runEnd : min(runEnd, marked ? wordEnd : settled)
                let next = text.characters.index(start, offsetBy: end - offset)
                output = Text("\(output)\(piece(start..<next, pill: pill, sigil: sigil, word: marked ? word : nil))")
                start = next
                offset = end
                while offset >= wordEnd {
                    word += 1
                    wordEnd = ends.indices.contains(word) ? ends[word] : .max
                }
            }
        }
        return output
    }

    /// A part of the text, with the mark of a picked file or skill in place of its sigil.
    private func piece(
        _ range: Range<AttributedString.Index>, pill: ChatPill?, sigil: AttributedString.Index?, word: Int?
    ) -> Text {
        var part: Text
        if let pill, pill.hasMark, let sigil, range.contains(sigil) {
            let next = text.characters.index(after: sigil)
            // A pill that reads as words has no sigil, so its mark goes before the first of them.
            let after = pill.word == nil ? next : sigil
            let gap = AttributedString(
                String(ChatInlineMarks.padding), attributes: text[sigil..<next].runs.first?.attributes ?? .init())
            let before = Text(AttributedString(text[range.lowerBound..<sigil]))
            let image = pill.icon.map { Image(lucide: $0, size: 12) } ?? RuimteSkillNames.mark(size: 12)
            let mark = Text(image).foregroundStyle(pill.tint).baselineOffset(-1.5)
            let name = Text(AttributedString(text[after..<range.upperBound]))
            part = Text("\(before)\(mark)\(Text(gap))\(name)")
        } else {
            part = Text(AttributedString(text[range]))
        }
        if let pill { part = part.customAttribute(ChatPillMark(pill: pill)) }
        if let word { part = part.customAttribute(ChatWordMark(word: word)) }
        return part
    }

    private func covers(_ begins: [Int: Double], in layouts: () -> [(CGPoint, Text.Layout)]) -> [ChatVeil.Cover] {
        var rects: [Int: [CGRect]] = [:]
        for (origin, layout) in layouts() {
            for line in layout {
                for run in line {
                    guard let word = run[ChatWordMark.self]?.word else { continue }
                    // The ground of a pill reaches past its letters.
                    let reach: CGFloat = run[ChatPillMark.self] == nil ? 0 : 3
                    rects[word, default: []].append(
                        run.typographicBounds.rect.offsetBy(dx: origin.x, dy: origin.y).insetBy(dx: -reach, dy: -reach))
                }
            }
        }
        return rects.compactMap { word, rects in begins[word].map { ChatVeil.Cover(id: word, begin: $0, rects: rects) }
        }
    }
}

/// Covers what just appeared in the color it stands on and fades the covers out. Core Animation runs the fade, so it
/// costs the main thread nothing between two texts and goes on through a busy frame.
private struct ChatVeil: UIViewRepresentable {
    struct Cover {
        let id: Int
        let begin: Double
        let rects: [CGRect]
    }

    let covers: [Cover]
    let ground: Color

    func makeUIView(context: Context) -> ChatVeilView { ChatVeilView() }

    func updateUIView(_ view: ChatVeilView, context: Context) { view.show(covers, ground: UIColor(ground)) }
}

private final class ChatVeilView: UIView {
    private var layers: [Int: [CALayer]] = [:]

    override init(frame: CGRect) {
        super.init(frame: frame)
        isUserInteractionEnabled = false
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) is unavailable") }

    func show(_ covers: [ChatVeil.Cover], ground: UIColor) {
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        let ids = Set(covers.map(\.id))
        for (id, gone) in layers where !ids.contains(id) {
            for layer in gone { layer.removeFromSuperlayer() }
            layers[id] = nil
        }
        let color = ground.resolvedColor(with: traitCollection).cgColor
        for cover in covers {
            var existing = layers[cover.id] ?? []
            while existing.count > cover.rects.count { existing.removeLast().removeFromSuperlayer() }
            while existing.count < cover.rects.count { existing.append(add(begin: cover.begin)) }
            for (layer, rect) in zip(existing, cover.rects) {
                layer.frame = rect
                layer.backgroundColor = color
            }
            layers[cover.id] = existing
        }
        CATransaction.commit()
    }

    /// Clear by itself, so an app that comes back from the background, where animations end, shows the text.
    private func add(begin: Double) -> CALayer {
        let cover = CALayer()
        cover.opacity = 0
        layer.addSublayer(cover)
        let fade = CABasicAnimation(keyPath: "opacity")
        fade.fromValue = 1
        fade.toValue = 0
        fade.duration = ChatWordArrivals.fade
        fade.beginTime = layer.convertTime(begin, from: nil)
        fade.fillMode = .backwards
        fade.timingFunction = CAMediaTimingFunction(name: .easeInEaseOut)
        cover.add(fade, forKey: "fade")
        return cover
    }
}

/// Fades a block in that appears whole while an answer is written.
struct ChatBlockArrival: ViewModifier {
    let enabled: Bool
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.chatGround) private var ground
    /// Decided on the first draw, so a block that was there does not fade when more is written.
    @State private var begin = ChatKept<Double?>(nil)

    func body(content: Content) -> some View {
        content.overlay {
            if let begin = started {
                GeometryReader { geometry in
                    // One point more, for a border on the edge.
                    let bounds = CGRect(origin: .zero, size: geometry.size).insetBy(dx: -1, dy: -1)
                    ChatVeil(covers: [.init(id: 0, begin: begin, rects: [bounds])], ground: ground)
                }
                .allowsHitTesting(false).accessibilityHidden(true)
            }
        }
    }

    private var started: Double? {
        let now = CACurrentMediaTime()
        let decided = begin.value ?? (enabled && !reduceMotion ? now : -.infinity)
        begin.value = decided
        return now < decided + ChatWordArrivals.fade ? decided : nil
    }
}
