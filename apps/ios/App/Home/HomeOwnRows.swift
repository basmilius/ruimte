import SwiftUI

/// What the first column lists.
struct HomeOwnRows: Equatable {
    var board = HomeBoard(NowBoard(), entries: []) { _ in nil }
    var projects: [UnifiedProjectRow] = []

    /// Which rows stand where, whatever they say.
    struct Order: Equatable {
        let waiting: [String]
        let agents: [[String]]
        let projects: [UnifiedProjectRow.ID]
        let closed: [UnifiedProjectRow.ID]
    }

    var order: Order {
        Order(
            waiting: board.needsYou.map(\.id),
            agents: HomeSection.allCases.map { board.entries(in: $0).map(\.id) },
            projects: projects.filter { !$0.recent }.map(\.id), closed: projects.filter(\.recent).map(\.id))
    }
}

/// Hands the first column its rows as one change. An agent that finishes is several events of its machine (it stops
/// working, it is finished, its project was used last), and rows that follow each of them start over halfway.
struct HomeOwnRowsReader: View {
    let now: NowModel
    let scheduled: ScheduledModel
    let projects: UnifiedProjects
    @Binding var rows: HomeOwnRows
    @State private var waitingSince: ContinuousClock.Instant?
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    /// How long the rows wait for the events that belong together, and the longest a busy machine keeps them.
    private static let settles = Duration.milliseconds(120)
    private static let atMost = Duration.milliseconds(500)

    private struct Change: Equatable {
        let rows: HomeOwnRows
        let loaded: Bool
    }

    var body: some View {
        // A pause of an agent ends on the clock.
        TimelineView(.periodic(from: .now, by: 60)) { timeline in
            let change = Change(
                rows: HomeOwnRows(
                    board: now.home(with: scheduled.board(now: timeline.date)), projects: projects.lastUsed),
                loaded: now.loaded)
            Color.clear.task(id: change) { await take(change) }
        }
        .accessibilityHidden(true)
    }

    private func take(_ change: Change) async {
        guard change.rows != rows else {
            waitingSince = nil
            return
        }
        // The first answers fill the page, which is no change to follow.
        guard change.loaded, rows != HomeOwnRows() else {
            rows = change.rows
            return
        }
        let since = waitingSince ?? .now
        waitingSince = since
        let wait = min(Self.settles, Self.atMost - since.duration(to: .now))
        if wait > .zero { try? await Task.sleep(for: wait) }
        guard !Task.isCancelled else { return }
        waitingSince = nil
        // Only a row that comes, goes or moves has anything to animate, and an animation draws Home for every frame.
        let moves = change.rows.order != rows.order
        withAnimation(moves && !reduceMotion ? .smooth(duration: 0.35) : nil) { rows = change.rows }
    }
}
