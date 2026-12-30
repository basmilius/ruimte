import RuimtePulsar
import RuimteTransport
import SwiftUI

/// The kinds of work a card gathers from the thread, a card each.
enum ChatRunKind: CaseIterable {
    case computer, browser

    @MainActor static func of(_ tool: ChatToolItem) -> ChatRunKind? {
        ChatComputerRun.takes(tool) ? .computer : ChatBrowserRun.takes(tool) ? .browser : nil
    }

    func rowID(_ firstCall: String) -> String {
        switch self {
        case .computer: ChatComputerRun.rowID(firstCall)
        case .browser: ChatBrowserRun.rowID(firstCall)
        }
    }

    var row: ChatTimelineEntry.Kind {
        switch self {
        case .computer: .computer
        case .browser: .browser
        }
    }
}

/// One step of a card, with why it failed.
struct ChatRunLine: View {
    let icon: String
    let words: String
    var reason: String?
    var failed = false

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 8) {
            Image(lucide: icon, size: 14).frame(width: ChatLineMetrics.gutter).centeredOnFirstLine(of: .footnote)
                .foregroundStyle(failed ? MobileStyle.statusError : MobileStyle.muted)
            VStack(alignment: .leading, spacing: 1) {
                Text(verbatim: words).foregroundStyle(failed ? MobileStyle.text : MobileStyle.muted).lineLimit(2)
                if let reason {
                    Text(verbatim: reason).foregroundStyle(failed ? MobileStyle.statusError : MobileStyle.faint)
                }
            }
        }
        .frame(minHeight: 26)
        .accessibilityElement(children: .combine)
    }
}

/// What an agent did and said between two steps, drawn as the thread draws it.
struct ChatRunAsideRows: View {
    let rows: [ChatTimelineEntry]
    let presentation: ChatPresentation
    let client: any MachineRequesting
    let chatID: String
    let workspace: MobileWorkspace?

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            ForEach(rows) { row in
                ChatEntryView(
                    entry: row, presentation: presentation, client: client, chatID: chatID, workspace: workspace
                )
                .modifier(ChatRunAsideReveal(row: row, presentation: presentation))
                .padding(.vertical, row.isWorkLine ? 0 : 6)
            }
        }
        .font(.body).foregroundStyle(MobileStyle.text)
    }
}

/// Scrolls to a row inside an open card when a jump went to it.
private struct ChatRunAsideReveal: ViewModifier {
    let row: ChatTimelineEntry
    let presentation: ChatPresentation
    @State private var top: CGFloat?
    @Environment(\.chatRevealInside) private var reveal

    func body(content: Content) -> some View {
        let jump = presentation.revealedInside.flatMap { jump in
            jump.entryID == row.id || row.items.contains { $0.id == jump.entryID } ? jump : nil
        }
        content
            .onGeometryChange(for: CGFloat.self) {
                $0.frame(in: .named("chat.row")).minY
            } action: {
                top = $0
            }
            .task(id: top == nil ? nil : jump?.nonce) {
                if let top, let jump, jump.fresh { reveal(top: top) }
            }
    }
}
