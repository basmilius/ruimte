import RuimtePulsar
import RuimteShared
import RuimteTransport
import SwiftUI
import UIKit

struct ChatUserMessage: View {
    let item: ChatUserItem
    let client: any MachineRequesting
    let chatID: String
    let presentation: ChatPresentation
    @Environment(\.chatReferenceLookup) private var lookup

    private var referenced: [String] {
        var seen = Set<String>()
        return ((item.chats ?? []) + (item.references ?? [])).filter { seen.insert($0).inserted }
    }

    /// Each reference under the name it has now, which is how the text spells one that was not renamed since.
    private var tokens: [ChatDraftReference] {
        ChatDraftSyntax.respelled(
            referenced.compactMap { id in lookup.item(id).map { ChatDraftReference(id: id, title: $0.name) } },
            sent: item.referenceNames ?? [:])
    }

    /// A text of the message as it reads now: each reference the machine kept the sent name of, under the name it has
    /// today.
    private func spelled(_ text: String) -> String {
        ChatDraftSyntax.renaming(text, from: item.referenceNames ?? [:], to: tokens)
    }

    /// The message in reading order: the questions it quotes, and the person's own text.
    private var pieces: [Piece] {
        let source = item.text as NSString
        let parts = item.quotes?.isEmpty == false ? ChatQuote.parts(item.text, ChatQuote.read(item.quotes)) : []
        guard !parts.isEmpty else { return [.text(spelled(item.text))] }
        return parts.flatMap { part -> [Piece] in
            switch part {
            case .text(let range): return [.text(spelled(source.substring(with: range)))]
            case .quote(let quote, let words):
                let answer = quote.answer.map { spelled(source.substring(with: $0.range)) } ?? ""
                let question = Piece.question(words, source: quote.source?.itemId)
                return answer.isEmpty ? [question] : [question, .answer(answer)]
            }
        }
    }

    private enum Piece {
        case text(String)
        case question(String, source: String?)
        case answer(String)

        /// What the person wrote, without the words they quote.
        var own: String? {
            switch self {
            case .text(let text), .answer(let text): text
            case .question: nil
            }
        }
    }

    /// A chat attached before `#` existed, or a view gone since or renamed after a message that kept no names, is not in
    /// the text; it stands beside it.
    private var beside: [String] {
        let said = pieces.compactMap(\.own).joined(separator: "\n\n")
        let placed = Set(ChatDraftSyntax.presentReferences(in: said, references: tokens))
        return referenced.filter { !placed.contains($0) }
    }

    private func choiceReveal(_ origin: ChatUserItemUiChoice) -> (() -> Void)? {
        // Only the chat's own screen looks up a block, or the reply of a quote.
        guard !presentation.isReadBack, UiChoiceJump(origin) != nil else { return nil }
        return { presentation.uiChoiceRequest = UiChoiceJump(origin) }
    }

    /// The pictures attached to this message, which a swipe in the lightbox walks.
    private var images: [ChatLightboxImage] {
        (item.attachments ?? []).filter { $0.mime.hasPrefix("image/") }.map {
            ChatLightboxImage(resource: .chatAttachment(chatID: chatID, id: $0.id), name: $0.name, mime: $0.mime)
        }
    }

    var body: some View {
        VStack(alignment: .trailing, spacing: 8) {
            ChatImageGroupScope(images: images) {
                ForEach(Array((item.attachments ?? []).enumerated()), id: \.offset) { _, attachment in
                    ChatAttachmentButton(
                        client: client, chatID: chatID, id: attachment.id, name: attachment.name,
                        mime: attachment.mime, size: attachment.size)
                }
            }
            let beside = beside
            if !beside.isEmpty {
                UiFlowLayout(spacing: 6) {
                    ForEach(beside, id: \.self) { id in
                        ChatReferenceChip(
                            look: ChatReferenceChip.look(
                                id, chat: item.chats?.contains(id) == true, lookup: lookup,
                                lastName: item.referenceNames?[id] ?? ""))
                    }
                }
            }
            if let origin = item.uiChoice {
                UiChoiceLine(origin: origin, reveal: choiceReveal(origin))
            }
            if !item.text.isEmpty {
                ChatFoldingBody(text: item.text) { text }
                    .padding(.horizontal, 16).padding(.vertical, 12)
                    .background(MobileStyle.active, in: RoundedRectangle(cornerRadius: 18))
            }
        }
        .frame(maxWidth: 620, alignment: .trailing)
        .frame(maxWidth: .infinity, alignment: .trailing)
        .accessibilityElement(children: .contain).accessibilityLabel("You")
    }

    @ViewBuilder private var text: some View {
        let pieces = pieces
        VStack(alignment: .leading, spacing: 8) {
            ForEach(pieces.indices, id: \.self) { index in
                switch pieces[index] {
                case .text(let text): message(text).padding(.top, index > 0 ? 8 : 0)
                case .answer(let text): message(text)
                case .question(let words, let source):
                    question(words, source: source).padding(.top, index > 0 ? 8 : 0)
                    if let source, presentation.goneQuotes.contains(source) {
                        Text("Quoted reply no longer in this chat.").font(.caption).foregroundStyle(MobileStyle.faint)
                    }
                }
            }
        }
    }

    @ViewBuilder private func question(_ words: String, source: String?) -> some View {
        let quoted = MarkdownMessage(text: words)
            .foregroundStyle(MobileStyle.muted)
            .padding(.leading, 10)
            .overlay(alignment: .leading) { Rectangle().fill(MobileStyle.border).frame(width: 2) }
        if let source, !presentation.isReadBack {
            Button {
                presentation.requestQuote(messageID: item.id, sourceID: source)
            } label: {
                quoted.contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityHint("Goes to the reply")
        } else {
            quoted
        }
    }

    private func message(_ text: String) -> some View {
        MarkdownMessage(text: text)
            .environment(\.chatMentions, item.mentions ?? [])
            .environment(\.chatSkills, item.skills ?? [])
            .environment(\.chatAttachmentLabels, item.attachments.map { ChatAttachmentLabels($0) })
            .environment(\.chatPickedReferences, tokens)
    }
}

/// A message another node sent the chat, as a filled card of one line that opens to the whole of it.
struct ChatSentMessage: View {
    let message: ChatNoteItemMessage
    let at: Double
    let client: any MachineRequesting
    let chatID: String
    let presentation: ChatPresentation
    @Environment(\.chatReferenceLookup) private var lookup

    var body: some View {
        // Under the name the node has now, as a reference to it is.
        let look = ChatReferenceChip.look(message.from, chat: false, lookup: lookup, lastName: message.title)
        let name =
            look.gone || !lookup.known
            ? message.title.isEmpty ? String(localized: "another node") : message.title : look.title
        let held = ChatHeldMessages.held(message)
        ChatSaidCard(
            heading: String(
                localized: "Message from \(name)", comment: "%@ is the name the sending node had on the canvas"),
            name: name, text: message.text, filled: true, startsOpen: held
        ) {
            Image(lucide: look.gone || !lookup.known ? "bot" : look.icon, size: ChatLineMetrics.icon)
        } side: {
            switch message.state {
            case .waiting?:
                Text("waiting", comment: "A workflow's agent that has not started yet")
                    .foregroundStyle(MobileStyle.statusNeedsYou)
            case .dropped?: Text("expired", comment: "A message no agent read in time, lowercase")
            case nil: Text(verbatim: ChatLineWords.clock(at)).monospacedDigit()
            }
        } foot: {
            if held {
                ChatHeldMessageState(client: client, chatID: chatID, presentation: presentation)
            } else if let state = message.state {
                Text(
                    state == .waiting
                        ? String(localized: "Waiting for the next turn")
                        : String(localized: "Expired before the agent read it")
                )
                .font(.footnote).foregroundStyle(MobileStyle.muted)
            }
            ChatReferenceChip(look: look)
        }
    }
}

/// A message that waits because messages opened all the turns they may in this chat this hour. A person hands it over
/// with a prompt of their own, whose turn takes every waiting message along; the machine then drops the mark.
enum ChatHeldMessages {
    static func held(_ message: ChatNoteItemMessage) -> Bool { message.limited == true && message.state == .waiting }

    static var prompt: String { String(localized: "Read the waiting messages and act on them.") }

    /// Nil once the machine took the prompt, otherwise what went wrong.
    @MainActor static func deliver(chatID: String, client: any MachineRequesting) async -> String? {
        do {
            _ = try await client.request(
                .chatSend, payload: .object(["chatId": .string(chatID), "text": .string(prompt)]))
            AppUsage.count(.messageSent)
            return nil
        } catch {
            // A second prompt after a lost answer would start a second turn.
            if ChatModel.mayHaveArrived(error) {
                return ChatModel.uncertainSendMessage
            }
            return String(
                localized: "Could not deliver the messages: \(error.localizedDescription)",
                comment: "%@ is the reason the machine gave")
        }
    }
}

struct ChatHeldMessageState: View {
    let client: any MachineRequesting
    let chatID: String
    let presentation: ChatPresentation
    @State private var sending = false
    @State private var problem: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            HStack(spacing: 12) {
                Text("Waiting. Messages may not wake this chat again this hour.")
                Button {
                    Task {
                        sending = true
                        problem = await ChatHeldMessages.deliver(chatID: chatID, client: client)
                        if problem == nil { presentation.goToLatest() }
                        sending = false
                    }
                } label: {
                    Label(String(localized: "Deliver now"), lucideIcon: "send", iconSize: 12).frame(minHeight: 44)
                }
                .buttonStyle(.plain)
                .disabled(sending)
            }
            if let problem {
                Text(problem).foregroundStyle(MobileStyle.statusError)
            }
        }
        .font(.caption).foregroundStyle(MobileStyle.muted).frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// A message this chat's agent sent another node: said by the agent, so the card has a frame where one said to it is
/// filled. Opened, it leads to where it went and to the call that sent it.
struct ChatAgentSentMessage: View {
    let item: ChatToolItem
    let sent: ChatAgentSent
    @Environment(\.chatReferenceLookup) private var lookup
    @State private var showsCall = false

    var body: some View {
        let look = ChatReferenceChip.look(sent.to, chat: false, lookup: lookup, lastName: sent.title ?? "")
        let name =
            look.gone || !lookup.known ? sent.title ?? String(localized: "another node") : look.title
        ChatSaidCard(
            heading: String(localized: "Message to \(name)", comment: "%@ is the name of the node it went to"),
            name: String(localized: "To \(name)", comment: "%@ is the node a message went to"), text: sent.text
        ) {
            if sent.state == .sending {
                Spinner(size: ChatLineMetrics.icon).foregroundStyle(MobileStyle.statusRunning)
            } else {
                Image(lucide: "send", size: ChatLineMetrics.icon)
            }
        } side: {
            switch sent.state {
            case .sending: ChatElapsed(startedAt: item.progress?.startedAt ?? item.createdAt)
            case .delivered: Text(verbatim: ChatLineWords.clock(item.createdAt)).monospacedDigit()
            case .waiting: Text("waiting", comment: "A workflow's agent that has not started yet")
            // One that was cut off failed on nothing.
            case .failed where item.stopped == true:
                Text("interrupted", comment: "On the line of a call that was cut off, lowercase")
            case .failed:
                Text("not sent", comment: "A message to another agent that failed, lowercase")
                    .foregroundStyle(MobileStyle.statusError)
            }
        } foot: {
            if let reason = sent.reason { Text(reason).font(.footnote).foregroundStyle(MobileStyle.muted) }
            HStack(spacing: 6) {
                ChatReferenceChip(look: look)
                ChatExpansionButton(expanding: !showsCall) {
                    showsCall.toggle()
                } label: {
                    Image(lucide: "square-terminal", size: 14).foregroundStyle(MobileStyle.muted)
                        .frame(minWidth: 44, minHeight: 44).contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel(showsCall ? String(localized: "Hide the call") : String(localized: "Show the call"))
            }
            if showsCall { ChatToolBodyView(item: item) }
        }
    }
}

/// What Ruimte told the agent in front of a prompt, said under Ruimte's own name, which the text then no longer has to
/// lead with.
struct ChatRuimteSaid: View {
    let text: String
    let at: Double

    var body: some View {
        ChatSaidCard(
            heading: RuimteCommandLook.brand, name: RuimteCommandLook.brand, text: Self.words(text), filled: true
        ) {
            Image("RuimteMark").resizable().frame(width: 12, height: 12).accessibilityHidden(true)
        } side: {
            Text(verbatim: ChatLineWords.clock(at)).monospacedDigit()
        } foot: {
        }
    }

    /// The text without the "Ruimte: " each paragraph leads with for an agent that reads it as a plain line.
    static func words(_ text: String) -> String {
        let prefix = "\(RuimteCommandLook.brand): "
        return text.components(separatedBy: "\n\n")
            .map { $0.hasPrefix(prefix) ? String($0.dropFirst(prefix.count)) : $0 }
            .joined(separator: "\n\n")
    }
}

/// The body of a message bubble, folded behind "Show all" when `text` is long.
private struct ChatFoldingBody<Content: View>: View {
    let text: String
    @ViewBuilder let content: Content
    @State private var expanded = false
    private var long: Bool { text.count > 600 || text.split(separator: "\n").count > 8 }

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            content
                // Without its full height, every paragraph shrinks to one truncated line to fit the fold.
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxHeight: long && !expanded ? 180 : nil, alignment: .top)
                .clipped()
                .mask {
                    if long && !expanded {
                        LinearGradient(
                            stops: [
                                .init(color: .black, location: 0), .init(color: .black, location: 0.75),
                                .init(color: .clear, location: 1),
                            ], startPoint: .top, endPoint: .bottom)
                    } else {
                        Rectangle()
                    }
                }
            if long {
                ChatExpansionButton(expanding: !expanded) {
                    expanded.toggle()
                } label: {
                    Label(
                        expanded ? String(localized: "Show less") : String(localized: "Show all"),
                        lucideIcon: expanded ? "chevron-up" : "chevron-down", iconSize: 12
                    )
                    .font(.caption).foregroundStyle(MobileStyle.muted).frame(minHeight: 44)
                }.buttonStyle(.plain)
            }
        }
    }
}

/// A message the person did not write: who said it and how it starts on one line, and the whole of it behind that.
private struct ChatSaidCard<Icon: View, Side: View, Foot: View>: View {
    /// What VoiceOver reads before the message.
    let heading: String
    let name: String
    let text: String
    let filled: Bool
    let icon: Icon
    let side: Side
    let foot: Foot
    @State private var open: Bool

    init(
        heading: String, name: String, text: String, filled: Bool = false, startsOpen: Bool = false,
        @ViewBuilder icon: () -> Icon, @ViewBuilder side: () -> Side, @ViewBuilder foot: () -> Foot
    ) {
        self.heading = heading
        self.name = name
        self.text = text
        self.filled = filled
        self.icon = icon()
        self.side = side()
        self.foot = foot()
        _open = State(initialValue: startsOpen)
    }

    var body: some View {
        ChatLineCard(open: open, press: .folds { open.toggle() }, filled: filled) {
            icon.foregroundStyle(MobileStyle.text)
        } words: {
            Text(verbatim: name).chatLineName()
            if !open {
                Text(verbatim: ChatLineWords.flat(ChatThought.stripMarkdown(String(text.prefix(600))))).chatLineAside()
            }
        } side: {
            side
        } content: {
            VStack(alignment: .leading, spacing: 8) {
                MarkdownMessage(text: text)
                foot
            }
            .chatCardBody()
        }
        .accessibilityElement(children: .contain)
        .accessibilityLabel(heading)
    }
}

/// A view, node or chat a message points at that its text does not spell, under the name it has now; one that went
/// says so. It opens what it points at, as the chips in the text do.
struct ChatReferenceChip: View {
    struct Look: Equatable {
        let id: String
        let icon: String
        let title: String
        /// False for one that is no longer in the project, or a thread outside any project.
        let opens: Bool
        let gone: Bool
        var trail: [ChatReferenceStep] = []
        /// The image the view wears, which shows over `icon` once it reads.
        var artwork: ViewArtworkReference?
    }

    let look: Look
    @Environment(\.openURL) private var openURL

    var body: some View {
        Button {
            if let url = ChatReferables.url(look.id) { openURL(url) }
        } label: {
            HStack(spacing: 4) {
                ForEach(look.trail, id: \.id) { step in
                    Image(lucide: ChatReferables.icon(step.kind), size: 12).foregroundStyle(MobileStyle.muted)
                    Text(step.name).lineLimit(1).fontWeight(.regular).foregroundStyle(MobileStyle.muted)
                    Image(lucide: "chevron-right", size: 12).foregroundStyle(MobileStyle.muted)
                }
                ViewMark(artwork: look.artwork, size: 12) { Image(lucide: look.icon, size: 12) }
                // The name it leads to stays whole; the places on the way shorten first.
                Text(look.title).lineLimit(1).layoutPriority(1)
            }
            .chatChip(gone: look.gone)
        }
        .buttonStyle(.plain)
        .disabled(!look.opens)
        .accessibilityLabel((look.trail.map(\.name) + [look.title]).joined(separator: ", "))
    }

    /// Without the project around it a thread cannot tell a reference that left it from one it does not know.
    /// `lastName` is what the message knows the reference was called, shown when it is not in the project now.
    static func look(_ id: String, chat: Bool, lookup: ChatReferenceLookup, lastName: String = "") -> Look {
        // An external MCP client is no node, and never gone.
        if isExternalActor(id) {
            return Look(
                id: id, icon: "plug", title: lastName.isEmpty ? String(localized: "External MCP client") : lastName,
                opens: false, gone: false)
        }
        guard lookup.known else {
            let fallback = chat ? String(localized: "Chat") : String(localized: "View or node")
            return Look(
                id: id, icon: chat ? "message-square" : "hash",
                title: lastName.isEmpty ? fallback : lastName, opens: false, gone: false)
        }
        guard let item = lookup.item(id) else {
            if ChatReferables.artifact(id) != nil, !lookup.knowsOutput {
                return Look(
                    id: id, icon: ChatReferables.outputIcon,
                    title: lastName.isEmpty ? String(localized: "Output") : lastName,
                    opens: true, gone: false)
            }
            return Look(
                id: id, icon: "circle-off",
                title: lastName.isEmpty ? String(localized: "Not in this project") : lastName,
                opens: false, gone: true)
        }
        return Look(
            id: id, icon: item.mark,
            title: item.name.isEmpty ? String(localized: "Untitled") : item.name, opens: true, gone: false,
            trail: item.trail, artwork: item.artwork)
    }
}

extension View {
    fileprivate func chatChip(gone: Bool) -> some View {
        font(.footnote.weight(.medium)).foregroundStyle(gone ? MobileStyle.faint : MobileStyle.text)
            .padding(.horizontal, 6).frame(minHeight: 22)
            .background(MobileStyle.text.opacity(gone ? 0.04 : 0.08), in: RoundedRectangle(cornerRadius: 6))
            .overlay {
                RoundedRectangle(cornerRadius: 6).strokeBorder(MobileStyle.text.opacity(gone ? 0.08 : 0.16))
            }
    }
}

struct ChatMessageMenu: ViewModifier {
    let text: String
    /// The thread that can fork after this row's turn; nil where a row has nothing to fork.
    var presentation: ChatPresentation?
    var turnID = ""
    /// The thread whose bookmarks this row can hold; nil where a row takes none.
    var bookmarks: ChatPresentation?
    var itemID = ""
    /// The thread whose composer can quote this row; nil where a row is no reply to answer.
    var quotes: ChatPresentation?
    func body(content: Content) -> some View {
        content.contextMenu {
            let bookmarked = bookmarks?.bookmarks[itemID] != nil
            let refusal = presentation?.forkRefusal(turnID: turnID)
            ControlGroup {
                if !text.isEmpty {
                    Button(String(localized: "Copy"), lucideIcon: "copy") {
                        UIPasteboard.general.string = ChatThought.stripMarkdown(text)
                    }
                }
                if let bookmarks, !itemID.isEmpty, !bookmarked {
                    ChatBookmarkButtons(presentation: bookmarks, itemID: itemID)
                }
                if let presentation, forks, refusal == nil {
                    Button(
                        String(localized: "Fork", comment: "Starts a new chat from this one"), lucideIcon: "git-fork"
                    ) { presentation.forkRequest = ChatForkRequest(turnID: turnID) }
                }
            }
            if let quotes, !text.isEmpty {
                Button(String(localized: "Reply per point"), lucideIcon: "text-quote") {
                    quotes.pointsRequest = ChatQuoteRequest(itemID: itemID, text: text)
                }
            }
            if !text.isEmpty {
                Button(String(localized: "Copy as Markdown"), lucideIcon: "file-code") {
                    UIPasteboard.general.string = text
                }
            }
            if let bookmarks, bookmarked { ChatBookmarkButtons(presentation: bookmarks, itemID: itemID) }
            // The row above has no room to say why not.
            if let presentation, forks, refusal != nil {
                Section { ChatForkButton(presentation: presentation, turnID: turnID) }
            }
        }
    }

    private var forks: Bool { presentation?.forkable == true && !turnID.isEmpty }
}

/// "Fork from here" in a row's menu, with the reason beneath it while the turn cannot be forked.
struct ChatForkButton: View {
    let presentation: ChatPresentation
    let turnID: String
    var body: some View {
        let refusal = presentation.forkRefusal(turnID: turnID)
        Button {
            presentation.forkRequest = ChatForkRequest(turnID: turnID)
        } label: {
            Label(String(localized: "Fork from here"), lucideIcon: "git-fork")
            if let refusal { Text(refusal) }
        }
        .disabled(refusal != nil)
    }
}

/// The long press on a turn's header, which forks after that turn, and opens the sub-agent whose work woke a turn on a
/// header that folds.
struct ChatForkMenu: ViewModifier {
    let presentation: ChatPresentation
    let turnID: String
    var openAgent: (() -> Void)?
    func body(content: Content) -> some View {
        if presentation.forkable || openAgent != nil {
            content.contextMenu {
                if let openAgent {
                    Button(String(localized: "Open"), lucideIcon: "arrow-up-right", action: openAgent)
                }
                if presentation.forkable { ChatForkButton(presentation: presentation, turnID: turnID) }
            }
        } else {
            content
        }
    }
}

/// Under a turn that forks went on after: how many, and the way over to each of them behind it.
struct ChatForksRow: View {
    let forkIDs: [String]
    let presentation: ChatPresentation
    @State private var open = false

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            ChatLine(open: open, press: .folds { open.toggle() }) {
                Image(lucide: "git-fork", size: ChatLineMetrics.icon)
            } words: {
                Text(ChatForking.forksLabel(forkIDs.count)).lineLimit(1)
            }
            if open {
                VStack(alignment: .leading, spacing: 0) {
                    ForEach(forkIDs, id: \.self) { id in
                        // A fork no longer in the project has nowhere to lead, so it only says it is there.
                        let title = presentation.places?.title(id)
                        ChatLine(press: title == nil ? .none : .leads { presentation.openRequest = id }) {
                            Image(lucide: "git-fork", size: ChatLineMetrics.icon)
                        } words: {
                            Text(title ?? String(localized: "Fork", comment: "A forked conversation")).lineLimit(1)
                                .foregroundStyle(title == nil ? MobileStyle.muted : MobileStyle.text)
                        }
                    }
                }
                .chatLineChildren()
            }
        }
    }
}

/// Where the context was compacted: what stands above it is still there to read, but only a summary to the agent.
struct ChatCompactionRow: View {
    let preTokens: Double?
    var postTokens: Double? = nil

    /// A size the CLI did not name, or named as zero, is left out rather than guessed.
    static func text(preTokens: Double?, postTokens: Double?) -> String {
        switch (preTokens.flatMap { $0 == 0 ? nil : $0 }, postTokens) {
        case (let pre?, let post?):
            String(localized: "Context compacted from \(Format.tokens(pre)) to \(Format.tokens(post)) tokens")
        case (let pre?, nil): String(localized: "Context compacted from \(Format.tokens(pre)) tokens")
        case (nil, let post?): String(localized: "Context compacted to \(Format.tokens(post)) tokens")
        case (nil, nil): String(localized: "Context compacted")
        }
    }

    var body: some View {
        ChatLine {
            Image(lucide: "minimize-2", size: ChatLineMetrics.icon)
        } words: {
            Text(Self.text(preTokens: preTokens, postTokens: postTokens)).lineLimit(1)
        }
        .accessibilityHint("Everything above reaches the agent only as a summary")
    }
}

/// Where the model or effort changed, so a reader can tell which answers came from which.
struct ChatSelectionSwitchRow: View {
    let from: ChatTurnItemSelection
    let to: ChatTurnItemSelection
    let models: [ProviderModel]
    var provider: String?

    var body: some View {
        if let text = ChatSelectionSwitch.text(from: from, to: to, models: models) {
            ChatLine {
                if let provider {
                    ProviderMark(provider: provider, size: ChatLineMetrics.icon).accessibilityHidden(true)
                } else {
                    Image(lucide: "cpu", size: ChatLineMetrics.icon)
                }
            } words: {
                Text("\(text.from) switched to \(text.to)", comment: "The model of a chat and the one it went on with")
                    .lineLimit(1)
            }
            .accessibilityHint("The model or reasoning effort changed before this turn")
        }
    }
}

/// A line from the machine. A note of more than one line (a summary a fork sent back) shows its first line and
/// folds the rest open as Markdown; one that came from a fork still in the project leads to it.
struct ChatNoteRow: View {
    let item: ChatNoteItem
    let presentation: ChatPresentation
    /// What the person chose; until then a note that waits on them stands open.
    @State private var expanded: Bool?

    var body: some View {
        let level = item.level
        let parts = ChatForking.noteParts(ChatForking.noteText(item.text))
        let from = item.from
        let placeTitle = from.flatMap { presentation.places?.title($0) }
        // A child no view holds is answered from this chat's composer rather than opened.
        let waitingTitle =
            placeTitle == nil && ChatForking.waitingNote(item)
            ? from.flatMap { presentation.places?.waitingChild($0) } : nil
        let forkTitle = placeTitle ?? waitingTitle
        let waits = ChatForking.waitingNote(item)
        let opens = !parts.rest.isEmpty || forkTitle != nil
        let open = opens && (expanded ?? waits)
        VStack(alignment: .leading, spacing: 0) {
            ChatLine(
                tone: level == .error ? .failed : level == .warning || waits ? .waiting : nil, open: open,
                press: opens ? .folds { expanded = !open } : .none
            ) {
                Image(lucide: icon(waits: waits), size: ChatLineMetrics.icon)
            } words: {
                Text(parts.head).multilineTextAlignment(.leading)
                    .accessibilityLabel("\(Self.levelName(level)): \(parts.head)")
            }
            if open {
                VStack(alignment: .leading, spacing: 8) {
                    if !parts.rest.isEmpty { MarkdownMessage(text: parts.rest).font(.footnote) }
                    if let from, forkTitle != nil {
                        Button {
                            if waitingTitle != nil {
                                presentation.promptRequest = from
                            } else {
                                presentation.openRequest = from
                            }
                        } label: {
                            if waits { Text("Open to answer") } else { Text("Open fork") }
                        }
                        .buttonStyle(MobileCapsuleButtonStyle(size: .small))
                        .accessibilityHint(forkTitle ?? "")
                    }
                }
                .foregroundStyle(MobileStyle.muted)
                .chatLineBody()
            }
        }
    }

    private func icon(waits: Bool) -> String {
        if waits { return "bot" }
        if item.from != nil { return "git-fork" }
        return switch item.level {
        case .error: "circle-alert"
        case .warning: "triangle-alert"
        case .info: "info"
        }
    }

    private static func levelName(_ level: ChatNoteItemLevel) -> String {
        switch level {
        case .error: String(localized: "Error")
        case .warning: String(localized: "Warning")
        case .info: String(localized: "Info")
        }
    }
}
