import RuimtePulsar
import SwiftUI

/// The messages written while a turn ran, a row each with Edit on it. Sending one now and Remove are a swipe away, and
/// both stand in the row's menu too. One on its way into the running turn only says so.
struct ChatQueueSheet: View {
    @Bindable var model: ChatModel
    let edited: () -> Void
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            PageList {
                if let error = model.queueProblem {
                    PageNote(text: error).foregroundStyle(MobileStyle.statusError)
                }
                if model.queue.isEmpty {
                    PageNote(text: String(localized: "No messages waiting"))
                }
                ForEach(model.queue, id: \.id) { message in row(message) }
                if model.queue.contains(where: { !onItsWay($0) && !editing($0) }) {
                    PageNote(
                        text: String(localized: "Swipe left to remove a message, right to send it without waiting."))
                }
            }
            .overlay {
                if model.queueBusy {
                    ProgressView().padding().background(.regularMaterial, in: RoundedRectangle(cornerRadius: 12))
                }
            }
            .navigationTitle("In queue")
            .navigationSubtitle(model.tasksWait ? String(localized: "Sent after this turn, in this order") : "")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .topBarTrailing) { CloseButton { dismiss() } } }
        }
        .presentationDetents([.medium, .large])
    }

    private var locked: Bool {
        !model.connected || model.queueBusy || model.sending || model.composition.importing
    }

    /// The machine changes nothing about a message while it hands it to the agent.
    private func onItsWay(_ message: ChatInfoQueueItem) -> Bool {
        message.steering == true && message.undelivered == nil
    }

    /// Its text is in the composer, so sending or removing it here would leave the edit nothing to save.
    private func editing(_ message: ChatInfoQueueItem) -> Bool { model.editingQueued == message.id }

    private func sendTitle(_ message: ChatInfoQueueItem) -> String {
        model.sendNowStops(message) ? String(localized: "Stop and send") : String(localized: "Send now")
    }

    private func title(_ message: ChatInfoQueueItem) -> String {
        RuimteSkillNames.withTitles(ChatQuote.line(message.text, ChatQuote.read(message.quotes)))
    }

    @ViewBuilder private func row(_ message: ChatInfoQueueItem) -> some View {
        if onItsWay(message) {
            PageRow(title: title(message), subtitle: detail(message)) {
                EmptyView()
            } trailing: {
                EmptyView()
            }
        } else {
            waiting(message)
        }
    }

    private func waiting(_ message: ChatInfoQueueItem) -> some View {
        PageRow(title: title(message), subtitle: detail(message)) {
            EmptyView()
        } trailing: {
            Button(String(localized: "Edit")) { edit(message) }
                .buttonStyle(MobileCapsuleButtonStyle(size: .small))
                .disabled(locked || editing(message))
        }
        .swipeActions(edge: .trailing, allowsFullSwipe: true) {
            if !editing(message) {
                Button(role: .destructive) {
                    Task { await model.queueAction(message) }
                } label: {
                    Label(String(localized: "Remove"), lucideIcon: "trash")
                }
                .tint(MobileStyle.swipeDestructive)
            }
        }
        .swipeActions(edge: .leading) {
            if !editing(message) {
                Button {
                    Task { await model.queueAction(message, sendNow: true) }
                } label: {
                    Label(sendTitle(message), lucideIcon: "fast-forward")
                }
                .tint(MobileStyle.swipeQuiet)
            }
        }
        .contextMenu {
            Group {
                Button(sendTitle(message), lucideIcon: "fast-forward") {
                    Task { await model.queueAction(message, sendNow: true) }
                }
                .accessibilityHint(model.sendNowStops(message) ? "Stops the current turn and sends this message." : "")
                Button(String(localized: "Edit"), lucideIcon: "pencil") { edit(message) }
                Button(String(localized: "Remove from queue"), lucideIcon: "x", role: .destructive) {
                    Task { await model.queueAction(message) }
                }
            }
            .disabled(editing(message))
        }
        .disabled(locked)
    }

    /// Whether the composer has it, otherwise how it fared on its way to the agent and what goes along with it.
    private func detail(_ message: ChatInfoQueueItem) -> String? {
        if editing(message) { return String(localized: "Editing in the composer") }
        let state: String? =
            switch message.undelivered {
            case .unsent?: String(localized: "Not sent to the agent")
            case .unsure?: String(localized: "The agent may not have this message")
            case nil: onItsWay(message) ? String(localized: "Waiting for the agent to pick this up") : nil
            }
        let attachments = message.attachments?.count ?? 0
        let files = attachments > 0 ? String(localized: "\(attachments) attachments") : nil
        let parts = [state, files].compactMap(\.self)
        return parts.isEmpty ? nil : parts.joined(separator: " · ")
    }

    private func edit(_ message: ChatInfoQueueItem) {
        Task {
            await model.queueAction(message, edit: true)
            if model.queueProblem == nil {
                dismiss()
                edited()
            }
        }
    }
}
