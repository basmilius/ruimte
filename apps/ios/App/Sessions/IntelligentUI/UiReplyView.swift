import RuimteIntelligentUI
import RuimtePulsar
import SwiftUI

/// A reply. Its text may hold blocks: the prose around them stays prose, and each compiled block is a card in its place,
/// split on the daemon's UTF-16 offsets. A block that is supplied never falls back to its raw fence; what it cannot
/// draw, the card itself shows as text. The prose is written in the order it stands, and a card waits for its turn.
struct UiReplyView: View {
    let item: ChatAssistantItem
    /// Nil for a reply without blocks, whose text is one part.
    let trees: UiReplyTrees?
    /// Nil where blocks cannot be drawn, and the text with their source shows as it is.
    let pacer: ChatPacer?
    var presentation: ChatPresentation?
    /// The model of a block, kept by the caller across rows (`UiBlockModelCache`), created with the block it draws.
    let model: @MainActor (JSONValue) -> UiBlockModel?
    @AppStorage(Settings.chatStreaming) private var mode
    @Environment(\.chatContent) private var chat
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.accessibilityVoiceOverEnabled) private var voiceOver
    @Environment(\.scenePhase) private var scenePhase

    private var paces: Bool {
        scenePhase == .active && !reduceMotion && !voiceOver && mode == .words && pacer?.isAway != true
    }

    private struct Writing: Hashable {
        let isBehind: Bool
        let pacer: ObjectIdentifier?
    }

    var body: some View {
        let streaming = item.streaming
        let text = item.text
        VStack(alignment: .leading, spacing: 14) {
            ForEach(written(paces ? pacer?.shown : nil), id: \.id) { part in
                switch part.part {
                case .text(let text):
                    ChatStreamingMessage(
                        text: text, shown: part.shown, streaming: streaming && part.isLast,
                        arriving: pacer?.arriving == true, isFresh: pacer?.isFresh == true, mode: mode)
                case .block(let block):
                    let id = block["id"]?.stringValue ?? ""
                    if let model = model(block) {
                        UiReplyBlock(
                            block: block, model: model, flash: highlight(block),
                            frozen: trees?.frozen[id],
                            answered: trees?.answered[id],
                            source: UiReplyParts.source(text: text, block: block),
                            localKey: "\(chat?.scopeID ?? "")\n\(chat?.chatID ?? "")\n\(item.id)\n\(id)"
                        )
                        .environment(\.markdownTableBleed, 0)
                    }
                }
            }
        }
        .onAppear { if paces { pacer?.resume(now: CACurrentMediaTime()) } else { pacer?.pause() } }
        .onChange(of: paces) { _, paces in
            if paces { pacer?.resume(now: CACurrentMediaTime()) } else { pacer?.pause() }
        }
        // A thread that is read again has new records under the same rows.
        .onChange(of: pacer.map(ObjectIdentifier.init)) { _, _ in
            if paces { pacer?.resume(now: CACurrentMediaTime()) }
        }
        .task(id: Writing(isBehind: paces && pacer?.isBehind == true, pacer: pacer.map(ObjectIdentifier.init))) {
            while paces, let pacer, pacer.isBehind, !Task.isCancelled {
                pacer.write(now: CACurrentMediaTime())
                do { try await Task.sleep(for: .seconds(ChatReveal.step)) } catch { return }
            }
        }
    }

    /// The parts that are on screen once `shown` of the prose is written, or all of them for nil.
    private func written(_ shown: String?) -> [Part] {
        let parts = Self.identified(trees?.parts(of: item) ?? [.text(item.text)])
        var left = shown?.utf8.count ?? .max
        var written: [Part] = []
        for (index, (id, part)) in parts.enumerated() {
            let isLast = index == parts.count - 1
            guard case .text(let text) = part else {
                written.append(Part(id: id, part: part, shown: "", isLast: isLast))
                continue
            }
            let count = text.utf8.count
            let here = left >= count ? text : String(Substring(text.utf8.prefix(left)))
            if parts.count == 1 || !here.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                written.append(Part(id: id, part: part, shown: here, isLast: isLast))
            }
            if left < count { break }
            left -= count
        }
        return written
    }

    private func highlight(_ block: JSONValue) -> UUID? {
        guard let target = presentation?.uiChoiceHighlight,
            target.itemID == item.id, target.blockID == block.text("id"),
            target.revision == block.text("revision")
        else { return nil }
        return target.nonce
    }

    private struct Part {
        let id: String
        let part: UiReplyPart
        /// What is written of a text.
        let shown: String
        let isLast: Bool
    }

    /// Text is keyed by the block before it, so a block that arrives leaves the prose before it where it was.
    private static func identified(_ parts: [UiReplyPart]) -> [(id: String, part: UiReplyPart)] {
        var after = "start"
        return parts.map { part in
            switch part {
            case .text: return ("text:\(after)", part)
            case .block(let block):
                after = block["id"]?.stringValue ?? after
                return ("block:\(after)", part)
            }
        }
    }
}

/// A reply's blocks with the readings and answers stored for them, as the interpreter takes them: JSON, since it hands
/// them to JavaScriptCore as they are.
struct UiReplyTrees {
    let blocks: [JSONValue]
    let frozen: [String: JSONValue]
    let answered: [String: JSONValue]

    init(_ reply: ChatAssistantItem) {
        blocks = (reply.ui ?? []).compactMap { try? JSONValue(encoding: $0) }
        frozen = (reply.uiQueries?.blocks ?? [:]).compactMapValues { try? JSONValue(encoding: $0) }
        answered = (reply.uiAnswers ?? [:]).compactMapValues { try? JSONValue(encoding: $0) }
    }

    func parts(of reply: ChatAssistantItem) -> [UiReplyPart] {
        UiReplyParts.split(text: reply.text, blocks: blocks, streaming: reply.streaming)
    }
}

/// One card, which hands its model every new compile, the stored readings and the stored answer.
private struct UiReplyBlock: View {
    let block: JSONValue
    let model: UiBlockModel
    let flash: UUID?
    let frozen: JSONValue?
    let answered: JSONValue?
    let source: String?
    let localKey: String

    private struct Update: Equatable {
        let block: JSONValue
        let frozen: JSONValue?
        let answered: JSONValue?
        let source: String?
    }

    var body: some View {
        UiBlockView(model: model, localKey: localKey, flash: flash)
            .task(id: Update(block: block, frozen: frozen, answered: answered, source: source)) {
                await model.update(block: block, frozen: frozen, answered: answered, source: source)
            }
    }
}
