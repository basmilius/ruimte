import RuimtePulsar
import RuimteShared
import SwiftUI

/// Needs you, from the amber button on any pushed page: every request that waits, answered in place, and what works
/// elsewhere. Open goes to the chat; the sheet closes by itself once the last request is answered.
struct NeedsYouSheet: View {
    let now: NowModel
    /// The node a notification landed on, whose card comes first and outlined.
    var focus: String?
    let open: (ProjectViewTarget) -> Void
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        TimelineView(.periodic(from: .now, by: 60)) { timeline in
            let board = now.board
            NavigationStack {
                List {
                    Group {
                        cards(board, date: timeline.date)
                        working(board)
                    }
                    .pageListRows()
                }
                .listStyle(.plain)
                .scrollContentBackground(.hidden)
                .environment(\.defaultMinListRowHeight, 0)
                .navigationTitle(String(localized: "Needs you"))
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .topBarTrailing) {
                        Button(role: .close) { dismiss() }
                    }
                }
            }
            .onChange(of: board.needsYou.isEmpty) { _, empty in
                if empty { dismiss() }
            }
        }
        .modifier(NowWatch(now: now))
        .presentationDetents([.medium, .large])
    }

    private func cards(_ board: NowBoard, date: Date) -> some View {
        let focused = board.needsYou.filter { $0.target.itemID == focus }
        return ForEach(focused + board.needsYou.filter { $0.target.itemID != focus }) { entry in
            NowCard(
                now: now, entry: entry,
                subtitle: NowCard.subtitle(entry),
                connected: now.connected(entry.target.machineID), task: now.task(for: entry.target),
                answerField: true, highlighted: entry.target.itemID == focus
            ) {
                go(entry.target)
            }
            .listRowInsets(NowSections.cardInsets)
            .pageListLoose()
        }
    }

    @ViewBuilder private func working(_ board: NowBoard) -> some View {
        if !board.working.isEmpty {
            PageGroup(String(localized: "Working elsewhere")) {
                ForEach(board.working) { entry in
                    Button {
                        go(entry.target)
                    } label: {
                        PageRow(title: entry.title) {
                            ViewGlyph(kind: entry.kind, icon: entry.iconName, provider: entry.agent?.provider)
                        } trailing: {
                            HStack(spacing: MobileSpacing.small) {
                                Text(verbatim: entry.projectName)
                                MobileStateMark(tone: .working)
                            }
                        }
                    }
                    .buttonStyle(.plain)
                }
            }
        }
    }

    private func go(_ target: ProjectViewTarget) {
        dismiss()
        open(target)
    }
}
