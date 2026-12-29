import RuimtePulsar
import RuimteShared
import SwiftUI

/// Over the composer: the draft in it came from another device, or that device has a different one and a person chooses.
struct DraftNotice: View {
    let sync: DraftSync
    let chatID: String

    var body: some View {
        if let theirs = sync.conflicts[chatID] {
            VStack(alignment: .leading, spacing: 8) {
                VStack(alignment: .leading, spacing: 2) {
                    Text("Two drafts for this chat").font(.footnote.weight(.semibold))
                    origin(theirs)
                }
                Text(Self.preview(theirs)).font(.footnote).lineLimit(3)
                    .frame(maxWidth: .infinity, alignment: .leading)
                UiFlowLayout(spacing: 6) { choices }
            }
            .padding(12)
            .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 16))
            .accessibilityElement(children: .contain)
            .accessibilityIdentifier("chat.draftConflict")
        } else if let theirs = sync.arrived[chatID] {
            origin(theirs).padding(.horizontal, 8)
        }
    }

    @ViewBuilder private var choices: some View {
        Button("Keep both") { sync.choose(.both, chatID: chatID) }.buttonStyle(.mobileCapsuleSmallProminent)
        Button("Keep this one") { sync.choose(.mine, chatID: chatID) }.buttonStyle(.mobileCapsuleSmall)
        Button("Use the other") { sync.choose(.theirs, chatID: chatID) }.buttonStyle(.mobileCapsuleSmall)
    }

    private func origin(_ draft: StoredDraft) -> some View {
        TimelineView(.everyMinute) { _ in
            Text(Self.origin(draft, now: .now)).font(.caption).foregroundStyle(MobileStyle.muted)
        }
    }

    static func preview(_ draft: StoredDraft) -> String {
        guard let body = draft.draft.map(ChatDraftBody.init(content:)) else { return "" }
        return ChatQuote.line(body.text, body.quotes).trimmingCharacters(in: .whitespacesAndNewlines)
    }

    static func origin(_ draft: StoredDraft, now: Date) -> String {
        let ago = Format.ago(milliseconds: now.timeIntervalSince1970 * 1000 - Double(draft.rev))
        let typed =
            draft.device.map {
                String(localized: "Typed on \($0), \(ago).", comment: "A device's name, then how long ago")
            } ?? String(localized: "Typed on another device, \(ago).", comment: "How long ago")
        guard let files = draft.files else { return typed }
        return typed + " "
            + String(localized: "\(Int(files)) files stay there.", comment: "Files attached on the other device")
    }
}
