import RuimtePulsar
import RuimteShared
import SwiftUI

/// An earlier prompt the composer holds again.
struct ChatRecalledPrompt: Equatable {
    let itemID: String
    /// The text and the number of files the composer got, so an edit makes it a draft of its own.
    let text: String
    let files: Int
}

extension ChatModel {
    /// How far back earlier prompts go; past that the thread is the faster way.
    private static let earlierLimit = 50

    /// What a person asked in this chat, oldest first.
    var earlierPrompts: [ChatUserItem] {
        items.compactMap { item -> ChatUserItem? in
            guard case .user(let message) = item, message.uiChoice == nil,
                !message.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
            else { return nil }
            return message
        }
        .suffix(Self.earlierLimit)
    }

    /// Whether the composer still holds the earlier prompt as it was put there.
    var holdsRecalled: Bool {
        guard let recalled else { return false }
        return composition.text == recalled.text && composition.uploads.count == recalled.files
            && composition.imports.isEmpty
    }

    /// Whether an earlier prompt may take the place of what the composer holds.
    var canRecall: Bool { !composition.isBusy && !sending && (composition.isEmpty || holdsRecalled) }

    /// Goes one prompt back (-1) or forward (1). Past the newest one the composer is empty again.
    func stepPrompt(_ direction: Int) {
        guard canRecall else { return }
        let prompts = earlierPrompts
        let current = holdsRecalled ? prompts.firstIndex { $0.id == recalled?.itemID } : nil
        guard let next = current.map({ $0 + direction }) ?? (direction < 0 ? prompts.count - 1 : nil), next >= 0 else {
            return
        }
        guard prompts.indices.contains(next) else {
            if current != nil { composition.clear() }
            recalled = nil
            return
        }
        recall(prompts[next])
    }

    /// Puts an earlier prompt in the composer, at first with its files as words and with the files once the machine
    /// gave them back.
    func recall(_ prompt: ChatUserItem) {
        guard canRecall else { return }
        let message = draftRecord(of: prompt)
        let stored = prompt.attachments ?? []
        composition.recall(
            message,
            files: stored.map {
                ChatUploadDescriptor(id: UUID(), name: $0.name, mime: $0.mime, size: Int($0.size))
            })
        let shown = ChatRecalledPrompt(itemID: prompt.id, text: composition.text, files: 0)
        recalled = shown
        guard !stored.isEmpty else { return }
        Task {
            // Without its files the prompt stays the words it is.
            guard let uploads = try? await stageAttachments(stored.map { ($0.id, $0.name, $0.mime) }) else { return }
            guard recalled == shown, holdsRecalled, canRecall else {
                for upload in uploads { await composition.files.discard(upload) }
                return
            }
            composition.recall(message, uploads: uploads)
            recalled = ChatRecalledPrompt(itemID: prompt.id, text: composition.text, files: uploads.count)
        }
    }
}

/// The prompts of this chat and the ones put away, in the composer's add menu. A view of its own, so a streamed word
/// does not build the row of controls again.
struct ChatPromptMenus: View {
    let model: ChatModel
    let stash: ChatStash
    let filled: () -> Void

    var body: some View {
        Section {
            Button(String(localized: "Stash prompt"), lucideIcon: "bookmark-plus") {
                stash.put(model.composition)
            }
            .disabled(!stash.takes(model.composition))
            if !stash.prompts.isEmpty { stashed }
            earlier
        }
    }

    private var stashed: some View {
        Menu {
            ForEach(stash.prompts) { prompt in
                Button {
                    stash.restore(prompt, in: model.composition)
                    filled()
                } label: {
                    Text(verbatim: prompt.title)
                    if !prompt.files.isEmpty { Text("\(prompt.files.count) files, not kept") }
                }
            }
            .disabled(model.composition.isBusy)
            Menu {
                ForEach(stash.prompts) { prompt in
                    Button(prompt.title, role: .destructive) { stash.forget(prompt.id) }
                }
            } label: {
                Label(String(localized: "Delete"), lucideIcon: "trash")
            }
        } label: {
            Label(String(localized: "Stashed prompts"), lucideIcon: "bookmark")
        }
    }

    private var earlier: some View {
        let prompts = model.messageCount == 0 ? [] : model.earlierPrompts
        return Menu {
            ForEach(prompts.reversed(), id: \.id) { prompt in
                Button(ChatStashed.title(of: ChatQuote.line(prompt.text, ChatQuote.read(prompt.quotes)))) {
                    model.recall(prompt)
                    filled()
                }
            }
        } label: {
            Label(String(localized: "Earlier prompts"), lucideIcon: "clock-arrow-left")
        }
        .disabled(prompts.isEmpty || !model.canRecall)
    }
}
