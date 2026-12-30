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

extension View {
    /// `task(id:)` that never misses the last value. SwiftUI leaves out a third change of an `id` within one frame and
    /// does not make up for it, so what streams in during a long frame would keep the state of a value before the last.
    func task<Value: Equatable>(latest value: Value, _ work: @escaping @MainActor () async -> Void) -> some View {
        modifier(ChatLatestTask(value: value, work: work))
    }
}

private struct ChatLatestTask<Value: Equatable>: ViewModifier {
    let value: Value
    let work: @MainActor () async -> Void
    @State private var runner = ChatLatestRunner<Value>()

    func body(content: Content) -> some View {
        runner.read(value, work)
        return content.onAppear { runner.appear() }.onDisappear { runner.disappear() }
    }
}

@MainActor private final class ChatLatestRunner<Value: Equatable> {
    private var value: Value?
    private var work: @MainActor () async -> Void = {}
    private var task: Task<Void, Never>?
    private var isShown = false

    func read(_ next: Value, _ work: @escaping @MainActor () async -> Void) {
        self.work = work
        guard next != value else { return }
        value = next
        if isShown { start() }
    }

    func appear() {
        isShown = true
        start()
    }

    func disappear() {
        isShown = false
        task?.cancel()
    }

    private func start() {
        task?.cancel()
        task = Task { [work] in await work() }
    }
}

/// Writes out an answer at an even pace while it comes in, however unevenly the machine sends it. The record of the
/// answer keeps it, so a row that is built again does not write again.
@MainActor @Observable
final class ChatPacer {
    /// What comes in this soon after a return was missed, in seconds. An answer nobody looked at for as long is too.
    nonisolated static let missedWindow = 1.5

    private(set) var shown: String
    /// Whether part of what arrived is still to be written.
    private(set) var isBehind: Bool
    /// Whether the last words of `shown` were written, and not put there whole.
    private(set) var arriving: Bool
    /// Whether its row is off the screen after it stood there.
    private(set) var isAway = false
    /// Whether the answer began on this screen and has not left it.
    @ObservationIgnored private(set) var isFresh: Bool
    /// When it began, until a row shows it.
    @ObservationIgnored private var began: Double?
    @ObservationIgnored private var text: String
    @ObservationIgnored private var live: Bool
    @ObservationIgnored private var paused = true
    /// Nothing was missed of an answer that began on screen, until it is paused.
    @ObservationIgnored private var wasAway: Bool
    @ObservationIgnored private var resumedAt = -Double.infinity
    @ObservationIgnored private lazy var characters = Array(text)
    @ObservationIgnored private lazy var shownCount = shown.count
    @ObservationIgnored private lazy var reveal = ChatReveal(position: shown.count)
    /// Runs as long as there is something to write. The pacer has it itself, so no view has to notice that text came in.
    @ObservationIgnored private var writer: Task<Void, Never>?

    /// `began` for an answer that came in just now, which is written from its first word. Any other stands there whole.
    init(text: String, live: Bool, began: Double? = nil) {
        self.text = text
        self.live = live
        self.began = began
        isFresh = began != nil
        arriving = began != nil
        wasAway = began == nil
        shown = began == nil ? text : ""
        isBehind = began != nil && !text.isEmpty
        keepWriting()
    }

    func pause() {
        paused = true
        wasAway = true
        began = nil
        showAll()
        if arriving { arriving = false }
    }

    /// Its row left the screen, and has nothing to write of what is here once it is back.
    func leave() {
        leaveWhole()
        isAway = true
    }

    private func leaveWhole() {
        pause()
        isFresh = false
    }

    func enter() { if isAway { isAway = false } }

    func resume(now: Double) {
        guard paused else { return }
        if let began, now - began > Self.missedWindow { leaveWhole() }
        began = nil
        paused = false
        if wasAway { resumedAt = now }
        write(now: now)
        keepWriting()
    }

    /// `missed` for what a reattach brings. `isCut` for an answer with blocks, whose source leaves the text once the
    /// machine knows it for one.
    func receive(_ next: String, live: Bool, now: Double, missed: Bool = false, isCut: Bool = false) {
        let added = next.utf8.count - text.utf8.count
        let grows = next.hasPrefix(text)
        self.live = live
        if next != text {
            text = next
            characters = Array(next)
        }
        // What was missed while the app or the chat was away is no writing.
        if missed || (added > 200 && now - resumedAt < Self.missedWindow) || (paused && began == nil) {
            began = nil
            return showAll()
        }
        if !grows {
            if !next.hasPrefix(shown) {
                guard isCut else { return showAll() }
                shown = shown.commonPrefix(with: next, options: .literal)
                shownCount = shown.count
            }
            reveal.move(to: shownCount)
        }
        isBehind = shownCount < characters.count
        keepWriting()
    }

    private func keepWriting() {
        guard writer == nil, isBehind else { return }
        writer = Task { [weak self] in
            while let self, isBehind {
                write(now: CACurrentMediaTime())
                try? await Task.sleep(for: .seconds(ChatReveal.step))
            }
            self?.writer = nil
        }
    }

    func write(now: Double) {
        guard isBehind else { return }
        if paused {
            // No row came for it in time.
            if let began, now - began > Self.missedWindow { leaveWhole() }
            return
        }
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
        guard shown != text else {
            if isBehind { isBehind = false }
            return
        }
        arriving = false
        shown = text
        shownCount = characters.count
        reveal.jump(to: shownCount)
        isBehind = false
    }
}

/// The prose of a reply, or one part of it between two blocks.
struct ChatStreamingMessage: View {
    let text: String
    /// How much of it is written, in the mode that goes word by word.
    let shown: String
    let streaming: Bool
    /// Whether the last words of `shown` were written, and not put there whole.
    let arriving: Bool
    /// Whether the answer began on screen.
    let isFresh: Bool
    /// How the text comes in. In the mode that waits for the whole answer it is drawn only once that is there.
    let mode: ChatStreamingMode
    /// Whether what it draws takes the place of text that is on screen, or of an answer a person waited for.
    let parsesAtOnce: Bool
    @State private var sawWriting: Bool
    /// The blocks that were there when the text came on screen, which never fade in.
    @State private var firstBlocks = ChatKept<Int?>(nil)

    init(
        text: String, shown: String, streaming: Bool, arriving: Bool, isFresh: Bool, mode: ChatStreamingMode,
        parsesAtOnce: Bool
    ) {
        self.text = text
        self.shown = shown
        self.streaming = streaming
        self.arriving = arriving
        self.isFresh = isFresh
        self.mode = mode
        self.parsesAtOnce = parsesAtOnce
        _sawWriting = State(initialValue: streaming)
    }

    var body: some View {
        Group {
            if mode == .blocks {
                let chunks = streaming ? MarkdownSegments.settled(text) : MarkdownSegments.split(text)
                let first = blocksAtFirst()
                VStack(alignment: .leading, spacing: 14) {
                    ForEach(Array(chunks.enumerated()), id: \.offset) { index, chunk in
                        MarkdownMessage(text: chunk, parsesAtOnce: parsesAtOnce)
                            .modifier(ChatBlockArrival(enabled: sawWriting && index >= first))
                    }
                    if streaming { ChatLiveLabel(text: String(localized: "Writing…")) }
                }
            } else if shown.isEmpty && streaming {
                ChatLiveLabel(text: String(localized: "Writing…")).font(.body)
            } else {
                MarkdownMessage(
                    text: shown, streaming: streaming || shown.utf8.count < text.utf8.count, arriving: arriving,
                    isFresh: arriving, parsesAtOnce: parsesAtOnce)
            }
        }
        .onChange(of: streaming) { _, live in
            if live { sawWriting = true }
        }
    }

    private func blocksAtFirst() -> Int {
        if let first = firstBlocks.value { return first }
        let first = streaming && (isFresh || text.utf8.count <= 40) ? 0 : MarkdownSegments.settled(text).count
        firstBlocks.value = first
        return first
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
    @State private var fades = 0

    var body: some View {
        // Read, so the covers go once the last words faded in.
        let _ = fades
        let plain = String(text.characters)
        let _ = arrivals.value.read(plain, arriving: arriving, now: CACurrentMediaTime())
        let begins = arrivals.value.begins
        rendered(plain)
            .overlay(alignment: .topLeading) {
                // SwiftUI works out the layout of a text again for whoever reads it each time the row moves or grows.
                // So a second one is read, only while words fade in. A reader that comes and goes around the text
                // itself would build that anew, and VoiceOver would lose its place in it.
                if let last = begins.values.max() {
                    words(plain, begins: begins.keys.sorted())
                        .fixedSize(horizontal: false, vertical: true).hidden()
                        .overlayPreferenceValue(Text.LayoutKey.self) { layouts in
                            GeometryReader { geometry in
                                ChatVeil(
                                    covers: covers(begins) { layouts.map { (geometry[$0.origin], $0.layout) } },
                                    ground: ground)
                            }
                        }
                        .allowsHitTesting(false).accessibilityHidden(true)
                        .onFaded(from: last) { fades += 1 }
                }
            }
    }

    @ViewBuilder private func rendered(_ plain: String) -> some View {
        let output = words(plain, begins: [])
        if text.runs[ChatPillAttribute.self].contains(where: { $0.0 != nil }) {
            output.textRenderer(ChatPillRenderer())
        } else {
            output
        }
    }

    /// The text, with every word that fades in marked by its place in `begins`, so the layout says where it stands.
    private func words(_ plain: String, begins: [Int]) -> Text {
        let runs = text.runs[ChatPillAttribute.self]
        guard !begins.isEmpty || runs.contains(where: { $0.0 != nil }) else { return Text(text) }
        let ends = begins.isEmpty ? [] : ChatWordArrivals.wordEnds(plain)
        func opens(_ place: Int) -> Int {
            guard begins.indices.contains(place) else { return .max }
            return begins[place] == 0 ? 0 : ends[begins[place] - 1]
        }
        var place = 0
        var wordEnd = opens(1)
        var offset = 0
        let settled = opens(0)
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
                output = Text(
                    "\(output)\(piece(start..<next, pill: pill, sigil: sigil, word: marked ? begins[place] : nil))")
                start = next
                offset = end
                while offset >= wordEnd {
                    place += 1
                    wordEnd = opens(place + 1)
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

extension View {
    /// Runs `action` once what began to fade in at `begin` stands there.
    fileprivate func onFaded(from begin: Double, _ action: @escaping () -> Void) -> some View {
        task(latest: begin) {
            // A frame more than the fade takes, so what is read then has ended.
            let end = begin + ChatWordArrivals.fade + 1.0 / 60
            do { try await Task.sleep(for: .seconds(max(0, end - CACurrentMediaTime()))) } catch { return }
            action()
        }
    }
}

/// Fades a block in that appears whole while an answer is written.
struct ChatBlockArrival: ViewModifier {
    let enabled: Bool
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.chatGround) private var ground
    /// Decided on the first draw, so a block that was there does not fade when more is written.
    @State private var begin = ChatKept<Double?>(nil)
    @State private var hasFaded = false

    func body(content: Content) -> some View {
        content.overlay {
            if !hasFaded, let begin = started {
                GeometryReader { geometry in
                    // One point more, for a border on the edge.
                    let bounds = CGRect(origin: .zero, size: geometry.size).insetBy(dx: -1, dy: -1)
                    ChatVeil(covers: [.init(id: 0, begin: begin, rects: [bounds])], ground: ground)
                }
                .allowsHitTesting(false).accessibilityHidden(true)
                .onFaded(from: begin) { hasFaded = true }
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
