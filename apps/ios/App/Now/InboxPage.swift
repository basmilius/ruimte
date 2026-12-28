import RuimtePulsar
import RuimteShared
import SwiftUI

/// The Inbox: everything that waits on you as a card, then as rows what failed, went silent, stands still, works and
/// ended, the runs of routines among them, and what you put aside at the bottom.
struct InboxPage: View {
    let runtime: AppRuntime
    let now: NowModel
    let scheduled: ScheduledModel
    let open: (ProjectViewTarget) -> Void
    let openRoutine: (ScheduledRoute) -> Void
    let openProject: (ProjectViewTarget) -> Void
    let addMachine: () -> Void
    @State private var followUp = LaunchFollowUp()

    var body: some View {
        TimelineView(.periodic(from: .now, by: 60)) { timeline in
            let board = now.board(with: scheduled.board(now: timeline.date))
            PageList {
                if runtime.machines.isEmpty {
                    NoMachinesView(
                        description: Text("Connect a machine to see what your agents are doing."), add: addMachine)
                } else if !now.loaded && board.isEmpty {
                    InboxMachines(runtime: runtime, now: now)
                } else {
                    InboxSections(
                        runtime: runtime, now: now, board: board, date: timeline.date, followUp: followUp,
                        open: { entry in
                            if let run = entry.run { openRoutine(run.route) } else { open(entry.target) }
                        }, openProject: openProject,
                        scheduled: scheduled)
                }
            }
        }
        .modifier(NowWatch(now: now, followUp: followUp))
        .onAppear { AppUsage.screen(.screenNow) }
    }
}

/// The groups of the Inbox, as rows of one list, on the iPhone and beside the iPad's sidebar alike.
struct InboxSections: View {
    let runtime: AppRuntime
    let now: NowModel
    let board: NowBoard
    let date: Date
    let followUp: LaunchFollowUp
    let open: (ProjectViewEntry) -> Void
    let openProject: (ProjectViewTarget) -> Void
    /// The routines, whose failed run a swipe marks as read.
    let scheduled: ScheduledModel

    /// A filled card already keeps its own distance from the edge; this brings it to the design's 16 points.
    static let cardPadding = EdgeInsets(
        top: MobileSpacing.small / 2 + 1, leading: MobileSpacing.large - MobileSpacing.cardPadding,
        bottom: MobileSpacing.small / 2 + 1, trailing: MobileSpacing.large - MobileSpacing.cardPadding)

    var body: some View {
        cards
        rows
    }

    @ViewBuilder private var cards: some View {
        let waiting = board.needsYou
        PageSection(title: NowGroup.needsYou.title) {
            if !waiting.isEmpty { Text(waiting.count, format: .number) }
        }
        if waiting.isEmpty {
            InboxNothingWaits().pageListLoose()
        } else {
            ForEach(waiting) { entry in
                card(entry).padding(Self.cardPadding).pageListLoose()
                    .swipeActions(edge: .trailing, allowsFullSwipe: true) {
                        if entry.canSnooze { snoozeSwipe(entry) }
                    }
            }
        }
    }

    @ViewBuilder private var rows: some View {
        group(.failed, board.failed)
        group(.silent, board.silent)
        group(.paused, board.paused)
        group(.working, board.working)
        group(.finished, board.recentlyFinished)
        snoozed
    }

    private func card(_ entry: ProjectViewEntry) -> some View {
        NowCard(now: now, entry: entry, followUp: followUp) { open(entry) }
            .contextMenu { menu(entry) }
            .accessibilityIdentifier("now.\(entry.target.itemID)")
    }

    @ViewBuilder private func group(_ group: NowGroup, _ entries: [ProjectViewEntry]) -> some View {
        if !entries.isEmpty {
            PageGroup(group.title, value: entries.count.formatted()) {
                ForEach(entries) { entry in
                    Button {
                        open(entry)
                    } label: {
                        switch group {
                        case .working, .silent: workingRow(entry)
                        case .finished: finishedRow(entry)
                        default: stoppedRow(entry)
                        }
                    }
                    .buttonStyle(.plain)
                    .contextMenu { menu(entry) }
                    .swipeActions(edge: .trailing, allowsFullSwipe: true) {
                        Button {
                            openProject(entry.target)
                        } label: {
                            Label(String(localized: "Project"), lucideIcon: "folder")
                        }
                        .tint(MobileStyle.swipeAction)
                        if entry.works {
                            if entry.canSnooze { snoozeSwipe(entry) }
                        } else if entry.unseen || (entry.run != nil && group == .failed) {
                            Button {
                                markRead(entry)
                            } label: {
                                Label(String(localized: "Mark as read"), lucideIcon: "check")
                            }
                            .tint(MobileStyle.swipeQuiet)
                        }
                    }
                    .accessibilityIdentifier("now.\(entry.target.itemID)")
                }
            }
        }
    }

    private func workingRow(_ entry: ProjectViewEntry) -> some View {
        PageRow(title: entry.title, subtitle: entry.workingLine) {
            ViewGlyph(entry: entry)
        } trailing: {
            HStack(spacing: MobileSpacing.small) {
                if let task = now.task(for: entry.target) { TaskMark(task: task) }
                if entry.silentSince != nil {
                    EntryStateMark(entry: entry, date: date)
                } else {
                    if let since = entry.workingSince {
                        Text(verbatim: Format.duration(milliseconds: date.timeIntervalSince1970 * 1000 - since))
                    }
                    if entry.onlyBackground {
                        // No agent works on these, so the row wears the icon of the chat's background chip.
                        Image(
                            lucide: ChatBackground.icon(
                                shell: entry.activity.background.contains(where: \.shell),
                                wakeupsOnly: entry.activity.background.allSatisfy { $0.wakesAt != nil }), size: 12
                        )
                        .foregroundStyle(MobileStyle.faint)
                    } else {
                        MobileStateMark(tone: .working)
                    }
                }
            }
        }
    }

    /// A chat that failed or stands still, with since when, or when it goes on.
    private func stoppedRow(_ entry: ProjectViewEntry) -> some View {
        PageRow(title: entry.title, subtitle: entry.place) {
            ViewGlyph(entry: entry)
        } trailing: {
            EntryStateMark(entry: entry, date: date)
        }
    }

    private func finishedRow(_ entry: ProjectViewEntry) -> some View {
        PageRow(title: entry.title, subtitle: entry.projectName) {
            ViewGlyph(entry: entry)
        } trailing: {
            HStack(spacing: MobileSpacing.small) {
                if let finishedAt = entry.finishedAt {
                    Text(verbatim: MobileTime.since(Date(timeIntervalSince1970: finishedAt / 1000), now: date))
                }
                // Kept in place once read, so the times stay in one column.
                MobileStateMark(tone: .done)
                    .opacity(entry.unseen ? 1 : 0)
                    .accessibilityHidden(!entry.unseen)
            }
        }
    }

    /// A snoozed card sinks to the bottom until it wakes.
    @ViewBuilder private var snoozed: some View {
        if !board.snoozed.isEmpty {
            PageGroup(String(localized: "Snoozed"), value: board.snoozed.count.formatted()) {
                ForEach(board.snoozed) { entry in
                    Button {
                        open(entry)
                    } label: {
                        PageRow(title: entry.title, subtitle: entry.projectName) {
                            ViewGlyph(entry: entry)
                        } trailing: {
                            if let until = entry.snoozedUntil {
                                Text(verbatim: SnoozeChoice.moment(until, from: date))
                            }
                        }
                    }
                    .buttonStyle(.plain)
                    .contextMenu { menu(entry) }
                    .swipeActions(edge: .trailing, allowsFullSwipe: true) {
                        Button {
                            now.snoozes(for: entry.target.machineID)?.clear(entry.target.itemID)
                        } label: {
                            Label(String(localized: "End snooze"), lucideIcon: "alarm-clock-off")
                        }
                        .tint(MobileStyle.swipeQuiet)
                    }
                    .accessibilityIdentifier("now.\(entry.target.itemID)")
                }
            }
        }
    }

    private func snoozeSwipe(_ entry: ProjectViewEntry) -> some View {
        Button {
            now.snoozes(for: entry.target.machineID)?.snooze(
                entry.target.itemID, until: SnoozeChoice.hour.until(from: .now))
        } label: {
            Label(String(localized: "Snooze"), lucideIcon: "alarm-clock")
        }
        .tint(MobileStyle.swipeQuiet)
    }

    @ViewBuilder private func menu(_ entry: ProjectViewEntry) -> some View {
        if !entry.target.isLaunch { OpenInNewWindowButton(place: ScenePlace(entry.target)) }
        NowEntryMenu(now: now, entry: entry) {
            open(entry)
        } openProject: {
            openProject(entry.target)
        } mute: {
            runtime.notifications.preferences.set(
                .off, machineID: entry.target.machineID, projectID: entry.target.projectID)
        }
    }

    private func markRead(_ entry: ProjectViewEntry) {
        if let run = entry.run {
            guard let routine = scheduled.entry(run.routine) else { return }
            RoutineFailures.shared.markSeen(machineID: run.routine.machineID, entry: routine)
            return
        }
        Task { await runtime.session(machineID: entry.target.machineID)?.markSeen(entry.target.itemID) }
    }
}

/// The row the Inbox shows in place of the cards while nothing waits.
struct InboxNothingWaits: View {
    var body: some View {
        PageRow(title: String(localized: "Nothing needs you")) {
            PageGlyph(icon: "circle-check", color: MobileStyle.statusIdle)
        }
    }
}
