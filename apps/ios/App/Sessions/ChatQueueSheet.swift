import RuimtePulsar
import SwiftUI

/// The messages written while a turn ran, a row each with Edit on it. Sending one now and Remove are a swipe away, and
/// both stand in the row's menu too.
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
                if !model.queue.isEmpty {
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
            .navigationSubtitle("Sent after this turn, in this order")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .topBarTrailing) { CloseButton { dismiss() } } }
        }
        .presentationDetents([.medium, .large])
    }

    private var locked: Bool {
        !model.connected || model.queueBusy || model.sending || model.composition.importing
    }

    /// Sending a queued message ends the turn in its way, which joining the turn from the composer does not.
    private var sendTitle: String {
        model.working ? String(localized: "Stop and send") : String(localized: "Send now")
    }

    private func row(_ message: ChatInfoQueueItem) -> some View {
        PageRow(title: RuimteSkillNames.withTitles(message.text), subtitle: detail(message)) {
            EmptyView()
        } trailing: {
            Button(String(localized: "Edit")) { edit(message) }
                .buttonStyle(MobileCapsuleButtonStyle(size: .small))
                .disabled(locked || model.editingQueued == message.id)
        }
        .swipeActions(edge: .trailing, allowsFullSwipe: true) {
            Button(role: .destructive) {
                Task { await model.queueAction(message) }
            } label: {
                Label(String(localized: "Remove"), lucideIcon: "trash")
            }
            .tint(MobileStyle.swipeDestructive)
        }
        .swipeActions(edge: .leading) {
            Button {
                Task { await model.queueAction(message, sendNow: true) }
            } label: {
                Label(sendTitle, lucideIcon: "fast-forward")
            }
            .tint(MobileStyle.swipeQuiet)
        }
        .contextMenu {
            Button(sendTitle, lucideIcon: "fast-forward") {
                Task { await model.queueAction(message, sendNow: true) }
            }
            .accessibilityHint(model.working ? "Stops the current turn and sends this message." : "")
            Button(String(localized: "Edit"), lucideIcon: "pencil") { edit(message) }
                .disabled(model.editingQueued == message.id)
            Button(String(localized: "Remove from queue"), lucideIcon: "x", role: .destructive) {
                Task { await model.queueAction(message) }
            }
        }
        .disabled(locked)
    }

    /// Whether the composer has it, otherwise what goes along with it.
    private func detail(_ message: ChatInfoQueueItem) -> String? {
        if model.editingQueued == message.id { return String(localized: "Editing in the composer") }
        let attachments = message.attachments?.count ?? 0
        return attachments > 0 ? String(localized: "\(attachments) attachments") : nil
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
