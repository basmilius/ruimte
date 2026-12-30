import RuimtePulsar
import SwiftUI

/// What the first column lists.
struct HomeOwnRows: Equatable {
    var board: HomeBoard
    var projects: [UnifiedProjectRow]
    /// What a row says beside its agent, by the agent. Read here, since a row that looked it up itself was drawn again
    /// for every change on its machine.
    var around: [String: Around]

    struct Around: Equatable {
        let project: HomeEntryProject
        let task: AgentTask?
    }

    @MainActor init(
        now: NowModel, routines: ScheduledBoard, home: HomeStanding? = nil, projects: [UnifiedProjectRow], at date: Date
    ) {
        let board = now.home(with: routines, of: home, at: date)
        let entries = board.needsYou.map(\.root) + HomeSection.allCases.flatMap { board.entries(in: $0) }
        self.init(
            board: board, projects: projects,
            around: Dictionary(
                entries.map {
                    ($0.id, Around(project: HomeEntryProject($0.target, now: now), task: now.task(for: $0.target)))
                }, uniquingKeysWith: { first, _ in first }))
    }

    init(
        board: HomeBoard = HomeBoard(NowBoard(), entries: [], at: .now) { _ in nil },
        projects: [UnifiedProjectRow] = [],
        around: [String: Around] = [:]
    ) {
        self.board = board
        self.projects = projects
        self.around = around
    }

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
/// working, it is finished, its project was used last), and rows that follow each of them start over halfway. Under
/// another page it reads nothing, and takes what changed at once when Home comes back.
struct HomeOwnRowsReader: View {
    let now: NowModel
    let scheduled: ScheduledModel
    let projects: UnifiedProjects
    var home: HomeModel?
    /// Asked while the reader draws, so only the reader follows it.
    let covered: () -> Bool
    @Binding var rows: HomeOwnRows
    @State private var waitingSince: ContinuousClock.Instant?
    /// Whether the rows were read since Home came on screen.
    @State private var caughtUp = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    /// How long the rows wait for the events that belong together, and the longest a busy machine keeps them.
    private static let settles = Duration.milliseconds(120)
    private static let atMost = Duration.milliseconds(500)

    private struct Change: Equatable {
        let rows: HomeOwnRows
        let loaded: Bool
    }

    var body: some View {
        Group {
            if covered() {
                Color.clear.onAppear {
                    caughtUp = false
                    waitingSince = nil
                }
            } else {
                // A pause of an agent ends on the clock, and so does the stay of one that was read.
                TimelineView(.periodic(from: .now, by: 60)) { timeline in
                    let change = Change(
                        rows: HomeOwnRows(
                            now: now, routines: scheduled.board(now: timeline.date), home: home?.standing,
                            projects: projects.lastUsed, at: timeline.date),
                        loaded: now.loaded)
                    Color.clear
                        .onAppear { catchUp(change) }
                        .task(id: change) { await take(change) }
                }
            }
        }
        .accessibilityHidden(true)
    }

    private func catchUp(_ change: Change) {
        guard !caughtUp else { return }
        caughtUp = true
        if change.rows != rows { rows = change.rows }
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
