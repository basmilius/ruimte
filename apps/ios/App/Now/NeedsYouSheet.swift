import RuimtePulsar
import RuimteShared
import SwiftUI

/// Needs you, from the amber button on any pushed page: every request that waits, answered in place, and what works
/// elsewhere. Open goes to the chat; the sheet closes by itself once the last request is answered.
struct NeedsYouSheet: View {
    let now: NowModel
    let home: HomeModel
    /// The node a notification landed on, whose card comes first and outlined.
    var focus: String?
    /// Under the amber button on an iPad, as tall as its cards and without a way to close: a tap beside it does. What
    /// works elsewhere is the sidebar's there.
    var popover = false
    let open: (ProjectViewTarget) -> Void
    @State private var followUp = LaunchFollowUp()
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        TimelineView(.periodic(from: .now, by: 60)) { _ in
            let board = now.board(of: home.standing)
            if popover {
                ScrollView {
                    VStack(alignment: .leading, spacing: MobileSpacing.medium) {
                        Text("Needs you").font(.headline).foregroundStyle(MobileStyle.text)
                            .padding(.horizontal, MobileSpacing.small)
                            .accessibilityAddTraits(.isHeader)
                        ForEach(ordered(board)) { entry in card(entry) }
                    }
                    .padding(MobileSpacing.large)
                }
                .scrollBounceBehavior(.basedOnSize)
                .onChange(of: isOver(board)) { _, over in
                    if over { dismiss() }
                }
            } else {
                sheet(board)
            }
        }
        .modifier(NowWatch(now: now, followUp: followUp))
    }

    private func isOver(_ board: NowBoard) -> Bool { board.needsYou.isEmpty && !followUp.isActive }

    private func sheet(_ board: NowBoard) -> some View {
        NavigationStack {
            List {
                Group {
                    ForEach(ordered(board)) { entry in
                        card(entry).listRowInsets(MobileSpacing.cardInsets).pageListLoose()
                    }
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
                    CloseButton { dismiss() }
                }
            }
        }
        .onChange(of: isOver(board)) { _, over in
            if over { dismiss() }
        }
        .presentationDetents([.medium, .large])
    }

    private func ordered(_ board: NowBoard) -> [ProjectViewEntry] {
        board.needsYou.filter { $0.target.itemID == focus } + board.needsYou.filter { $0.target.itemID != focus }
    }

    private func card(_ entry: ProjectViewEntry) -> some View {
        NowCard(
            now: now, entry: entry, answerField: true, highlighted: entry.target.itemID == focus, followUp: followUp,
            open: entry.ofHome ? nil : { go(entry.target) })
    }

    @ViewBuilder private func working(_ board: NowBoard) -> some View {
        if !board.atWork.isEmpty {
            PageGroup(String(localized: "Working elsewhere")) {
                ForEach(board.atWork) { entry in
                    Button {
                        go(entry.target)
                    } label: {
                        PageRow(title: entry.title) {
                            ViewGlyph(entry: entry)
                        } trailing: {
                            HStack(spacing: MobileSpacing.small) {
                                Text(verbatim: entry.projectName)
                                MobileStateMark(tone: ProjectOverview.tone(entry))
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
