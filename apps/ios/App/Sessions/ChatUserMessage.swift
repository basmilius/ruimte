import RuimtePulsar
import RuimteShared
import RuimteTransport
import SwiftUI
import UIKit

struct ChatUserMessage: View {
    let item: ChatUserItem
    let client: any MachineRequesting
    let chatID: String
    var presentation: ChatPresentation?
    @Environment(\.chatReferenceLookup) private var lookup
    @State private var expanded = false
    private var long: Bool { item.text.count > 600 || item.text.split(separator: "\n").count > 8 }

    private var referenced: [String] {
        var seen = Set<String>()
        return ((item.chats ?? []) + (item.references ?? [])).filter { seen.insert($0).inserted }
    }

    /// Each reference under the name it has now, which is how the text spells one that was not renamed since.
    private var tokens: [ChatDraftReference] {
        referenced.compactMap { id in lookup.item(id).map { ChatDraftReference(id: id, title: $0.name) } }
    }

    /// The message as it reads now: each reference the machine kept the sent name of, under the name it has today.
    private var spelled: String {
        ChatDraftSyntax.renaming(item.text, from: item.referenceNames ?? [:], to: tokens)
    }

    /// A chat attached before `#` existed, or a view gone since or renamed after a message that kept no names, is not in
    /// the text; it stands beside it.
    private var beside: [String] {
        let placed = Set(ChatDraftSyntax.presentReferences(in: spelled, references: tokens))
        return referenced.filter { !placed.contains($0) }
    }

    private func choiceReveal(_ origin: ChatUserItemUiChoice) -> (() -> Void)? {
        guard let presentation, UiChoiceJump(origin) != nil else { return nil }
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
                VStack(alignment: .leading, spacing: 4) {
                    text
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
                .padding(.horizontal, 16).padding(.vertical, 12)
                .background(MobileStyle.active, in: RoundedRectangle(cornerRadius: 18))
            }
        }
        .frame(maxWidth: 620, alignment: .trailing)
        .frame(maxWidth: .infinity, alignment: .trailing)
        .accessibilityElement(children: .contain).accessibilityLabel("You")
    }

    /// A quote only leads somewhere while the message still opens with the blockquote it was sent with.
    @ViewBuilder private var text: some View {
        if let source = item.quoteSource?.itemId, let presentation, let quoted = ChatQuote.split(spelled) {
            VStack(alignment: .leading, spacing: 8) {
                Button {
                    presentation.requestQuote(messageID: item.id, sourceID: source)
                } label: {
                    MarkdownMessage(text: quoted.quote)
                        .foregroundStyle(MobileStyle.muted)
                        .padding(.leading, 10)
                        .overlay(alignment: .leading) { Rectangle().fill(MobileStyle.border).frame(width: 2) }
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityHint("Goes to the reply")
                if presentation.goneQuotes.contains(item.id) {
                    Text("Quoted reply no longer in this chat.").font(.caption).foregroundStyle(MobileStyle.faint)
                }
                if !quoted.rest.isEmpty { message(quoted.rest) }
            }
        } else {
            message(spelled)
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

/// A message another node sent the chat: a bubble like a person's, under a chip that names and opens the sender, but
/// on the leading side, since the person did not write it.
struct ChatSentMessage: View {
    let message: ChatNoteItemMessage
    let client: any MachineRequesting
    let chatID: String
    @Environment(\.chatReferenceLookup) private var lookup

    var body: some View {
        ChatSaidMessage(
            text: message.text,
            label: message.title.isEmpty
                ? String(localized: "Message from another node")
                : String(
                    localized: "Message from \(message.title)",
                    comment: "%@ is the name the sending node had on the canvas")
        ) {
            ChatReferenceChip(
                look: ChatReferenceChip.look(message.from, chat: false, lookup: lookup, lastName: message.title))
        }
        if ChatHeldMessages.held(message) {
            ChatHeldMessageState(client: client, chatID: chatID)
        } else if let state = message.state {
            Text(
                state == .waiting
                    ? String(localized: "Waiting for the next turn")
                    : String(localized: "Expired before the agent read it")
            )
            .font(.caption).foregroundStyle(MobileStyle.muted).frame(maxWidth: .infinity, alignment: .leading)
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

/// A message this chat's agent sent another node: said by the agent, so outlined rather than filled like what is said
/// to it, under a chip that names and opens where it went, with how it went below. Tapping that opens the call.
struct ChatAgentSentMessage: View {
    let item: ChatToolItem
    let sent: ChatAgentSent
    @Environment(\.chatReferenceLookup) private var lookup
    @State private var opened = false

    private var status: String {
        let word =
            switch sent.state {
            case .sending: String(localized: "Sending")
            case .delivered: String(localized: "Delivered")
            case .waiting: String(localized: "Waiting for its next turn")
            case .failed: String(localized: "Not sent")
            }
        return sent.reason.map { "\(word) · \($0)" } ?? word
    }

    var body: some View {
        ChatSaidMessage(
            text: sent.text,
            label: String(
                localized: "Message to \(sent.title ?? String(localized: "another node"))",
                comment: "%@ is the name of the node it went to"),
            outlined: true,
            dimmed: sent.state == .failed
        ) {
            HStack(spacing: 6) {
                Label(String(localized: "To"), lucideIcon: "send", iconSize: 12).font(.caption).foregroundStyle(
                    MobileStyle.muted)
                ChatReferenceChip(
                    look: ChatReferenceChip.look(sent.to, chat: false, lookup: lookup, lastName: sent.title ?? ""))
            }
        }
        HStack(spacing: 6) {
            Text(status)
            if sent.state == .sending {
                ChatElapsed(startedAt: item.progress?.startedAt ?? item.createdAt, runningFor: true)
                    .foregroundStyle(MobileStyle.faint)
            }
            ChatExpansionButton(expanding: !opened) {
                opened.toggle()
            } label: {
                Image(lucide: "square-terminal", size: 14).frame(minWidth: 44, minHeight: 44)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel(opened ? String(localized: "Hide the call") : String(localized: "Show the call"))
            Spacer(minLength: 0)
        }
        .font(.caption).foregroundStyle(MobileStyle.muted)
        if opened {
            ChatToolBodyView(item: item)
        }
    }
}

/// What Ruimte told the agent in front of a prompt, said under Ruimte's own name, which the text then no longer has to
/// lead with.
struct ChatRuimteSaid: View {
    let text: String

    var body: some View {
        ChatSaidMessage(text: Self.words(text), label: RuimteCommandLook.brand) {
            HStack(spacing: 4) {
                Image("RuimteMark").resizable().frame(width: 12, height: 12).accessibilityHidden(true)
                Text(RuimteCommandLook.brand).lineLimit(1)
            }
            .chatChip(gone: false)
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

/// A message the person did not write: a bubble like theirs, quieter and on the leading side, under a chip of who said
/// it. A long one folds.
private struct ChatSaidMessage<Chip: View>: View {
    let text: String
    let label: String
    var outlined = false
    var dimmed = false
    @ViewBuilder let chip: Chip
    @State private var expanded = false
    private var long: Bool { text.count > 600 || text.split(separator: "\n").count > 8 }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            chip
            VStack(alignment: .leading, spacing: 4) {
                MarkdownMessage(text: text)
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
            .padding(.horizontal, 16).padding(.vertical, 12)
            .background(outlined ? Color.clear : MobileStyle.hover, in: RoundedRectangle(cornerRadius: 18))
            .overlay {
                if outlined { RoundedRectangle(cornerRadius: 18).strokeBorder(MobileStyle.text.opacity(0.16)) }
            }
            .opacity(dimmed ? 0.6 : 1)
        }
        .frame(maxWidth: 620, alignment: .leading)
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .contain)
        .accessibilityLabel(label)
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
        // The person's external MCP client sent it, as the daemon's `isExternalActor` reads the id: no node, and never gone.
        if id.hasPrefix("external-") {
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
    func body(content: Content) -> some View {
        content.contextMenu {
            if !text.isEmpty {
                Button(String(localized: "Copy message"), lucideIcon: "copy") {
                    UIPasteboard.general.string =
                        (try? AttributedString(markdown: text)).map { String($0.characters) } ?? text
                }
                Button(String(localized: "Copy as Markdown"), lucideIcon: "file-code") {
                    UIPasteboard.general.string = text
                }
            }
            if let bookmarks, !itemID.isEmpty {
                ChatBookmarkButtons(presentation: bookmarks, itemID: itemID)
            }
            if let presentation, presentation.forkable, !turnID.isEmpty {
                Section { ChatForkButton(presentation: presentation, turnID: turnID) }
            }
        }
    }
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

/// The long press on a turn's header, which forks after that turn.
struct ChatForkMenu: ViewModifier {
    let presentation: ChatPresentation
    let turnID: String
    func body(content: Content) -> some View {
        if presentation.forkable {
            content.contextMenu { ChatForkButton(presentation: presentation, turnID: turnID) }
        } else {
            content
        }
    }
}

/// Under a turn that forks went on after, the way over to them: one fork opens at once, more open a menu of them by
/// name. A fork no longer in the project has nowhere to lead.
struct ChatForksRow: View {
    let forkIDs: [String]
    let presentation: ChatPresentation

    var body: some View {
        Group {
            if forkIDs.count == 1, let id = forkIDs.first {
                Button {
                    presentation.openRequest = id
                } label: {
                    label
                }
                .disabled(presentation.places?.title(id) == nil)
            } else {
                Menu {
                    ForEach(forkIDs, id: \.self) { id in
                        let title = presentation.places?.title(id)
                        Button(
                            title ?? String(localized: "Fork", comment: "A forked conversation"), lucideIcon: "git-fork"
                        ) { presentation.openRequest = id }
                        .disabled(title == nil)
                    }
                } label: {
                    label
                }
            }
        }
        .buttonStyle(.plain)
    }

    private var label: some View {
        HStack(spacing: 8) {
            Image(lucide: "git-fork", size: 12)
            Text(ChatForking.forksLabel(forkIDs.count))
            Image(lucide: "chevron-right", size: 12)
        }
        .font(.footnote).foregroundStyle(MobileStyle.muted)
        .frame(minHeight: 44).contentShape(Rectangle())
    }
}

/// A compaction as a dashed rule: what stands above it is still there to read, but only a summary to the agent.
struct ChatCompactionRule: View {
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
        HStack(spacing: 12) {
            dash
            Text(Self.text(preTokens: preTokens, postTokens: postTokens))
                .font(.caption).foregroundStyle(MobileStyle.faint).lineLimit(1).layoutPriority(1)
            dash
        }
        .accessibilityElement(children: .combine)
        .accessibilityHint("Everything above reaches the agent only as a summary")
    }

    private var dash: some View {
        ChatHorizontalLine().stroke(MobileStyle.border, style: StrokeStyle(lineWidth: 1, dash: [4, 3])).frame(height: 1)
    }
}

/// A solid line where the model or effort changed, so a reader can tell which answers came from which.
struct ChatSelectionSwitchRule: View {
    let from: ChatTurnItemSelection
    let to: ChatTurnItemSelection
    let models: [ProviderModel]
    var provider: String?

    var body: some View {
        if let text = ChatSelectionSwitch.text(from: from, to: to, models: models) {
            HStack(spacing: 12) {
                line
                HStack(spacing: 6) {
                    if let provider {
                        ChatProviderMark(provider: provider, size: 12).accessibilityHidden(true)
                    }
                    Text(verbatim: "\(text.from) → \(text.to)").font(.caption).lineLimit(1)
                }
                .foregroundStyle(MobileStyle.faint).layoutPriority(1)
                line
            }
            .accessibilityElement(children: .combine)
            .accessibilityHint("The model or reasoning effort changed before this turn")
        }
    }

    private var line: some View {
        ChatHorizontalLine().stroke(MobileStyle.border, lineWidth: 1).frame(height: 1)
    }
}

private struct ChatHorizontalLine: Shape {
    func path(in rect: CGRect) -> Path {
        Path { path in
            path.move(to: CGPoint(x: rect.minX, y: rect.midY))
            path.addLine(to: CGPoint(x: rect.maxX, y: rect.midY))
        }
    }
}

/// A line from the machine. A note of more than one line (a summary a fork sent back) shows its first line and
/// folds the rest open as Markdown; one that came from a fork still in the project leads to it.
struct ChatNoteRow: View {
    let item: ChatNoteItem
    let presentation: ChatPresentation?
    @State private var expanded = false

    var body: some View {
        let level = item.level
        let parts = ChatForking.noteParts(ChatForking.noteText(item.text))
        let from = item.from
        let placeTitle = from.flatMap { presentation?.places?.title($0) }
        // A child no view holds is answered from this chat's composer rather than opened.
        let waitingTitle =
            placeTitle == nil && ChatForking.waitingNote(item)
            ? from.flatMap { presentation?.places?.waitingChild($0) } : nil
        let forkTitle = placeTitle ?? waitingTitle
        VStack(alignment: .leading, spacing: 6) {
            Label(
                parts.head,
                lucideIcon: level == .error ? "circle-alert" : level == .warning ? "triangle-alert" : "info",
                iconSize: 14
            )
            .font(.callout).foregroundStyle(
                level == .error
                    ? MobileStyle.statusError : level == .warning ? MobileStyle.statusNeedsYou : MobileStyle.muted
            )
            .accessibilityLabel("\(Self.levelName(level)): \(parts.head)")
            if !parts.rest.isEmpty || forkTitle != nil {
                HStack(spacing: 16) {
                    if !parts.rest.isEmpty {
                        ChatExpansionButton(expanding: !expanded) {
                            expanded.toggle()
                        } label: {
                            Label(
                                expanded ? String(localized: "Hide") : String(localized: "Show"),
                                lucideIcon: expanded ? "chevron-up" : "chevron-down",
                                iconSize: 12
                            )
                            .frame(minHeight: 44)
                        }
                        .buttonStyle(.plain)
                        .accessibilityLabel(expanded ? "Hide summary" : "Show summary")
                    }
                    if let from, forkTitle != nil {
                        Button {
                            if waitingTitle != nil {
                                presentation?.promptRequest = from
                            } else {
                                presentation?.openRequest = from
                            }
                        } label: {
                            Group {
                                if ChatForking.waitingNote(item) {
                                    Label(
                                        String(localized: "Open to answer"),
                                        lucideIcon: "message-circle-question-mark", iconSize: 12)
                                } else {
                                    Label(String(localized: "Open fork"), lucideIcon: "git-fork", iconSize: 12)
                                }
                            }
                            .frame(minHeight: 44)
                        }
                        .buttonStyle(.plain)
                        .accessibilityHint(forkTitle ?? "")
                    }
                }
                .font(.caption).foregroundStyle(MobileStyle.muted)
            }
            if expanded && !parts.rest.isEmpty {
                MarkdownMessage(text: parts.rest)
            }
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
