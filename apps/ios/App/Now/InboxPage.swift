import RuimtePulsar
import RuimteShared
import SwiftUI

/// The iPhone's first tab: everything that waits on you as a card, what works and what ended as rows, and what you put
/// aside at the bottom. The routines have a tab of their own.
struct InboxPage: View {
    let runtime: AppRuntime
    let now: NowModel
    let scheduled: ScheduledModel
    let open: (ProjectViewTarget) -> Void
    let openProject: (ProjectViewTarget) -> Void
    let addMachine: () -> Void

    var body: some View {
        TimelineView(.periodic(from: .now, by: 60)) { timeline in
            let board = now.board
            PageList {
                if runtime.machines.isEmpty {
                    NoMachinesView(
                        description: Text("Connect a machine to see what your agents are doing."), add: addMachine)
                } else if !now.loaded && board.isEmpty {
                    InboxMachines(runtime: runtime, now: now)
                } else {
                    InboxSections(
                        runtime: runtime, now: now, board: board, routines: scheduled.board(now: timeline.date),
                        date: timeline.date, open: open, openProject: openProject)
                }
            }
        }
        .modifier(NowWatch(now: now))
        .onAppear { AppUsage.screen(.screenNow) }
    }
}

/// The groups of the Inbox, as rows of one list, on the iPhone and beside the iPad's sidebar alike.
struct InboxSections: View {
    let runtime: AppRuntime
    let now: NowModel
    let board: NowBoard
    let routines: ScheduledBoard
    let date: Date
    let open: (ProjectViewTarget) -> Void
    let openProject: (ProjectViewTarget) -> Void

    /// A filled card already keeps its own distance from the edge; this brings it to the design's 16 points.
    static let cardPadding = EdgeInsets(
        top: MobileSpacing.small / 2 + 1, leading: MobileSpacing.large - MobileSpacing.cardPadding,
        bottom: MobileSpacing.small / 2 + 1, trailing: MobileSpacing.large - MobileSpacing.cardPadding)

    /// The run of a routine that waits on a person reads as any other card, unless its chat already shows as one.
    private var waiting: [ProjectViewEntry] {
        let shown = Set(board.needsYou.map(\.id))
        let runs = routines.needsYou.compactMap(now.entry(for:)).filter { !shown.contains($0.id) }
        return board.needsYou + runs
    }

    var body: some View {
        cards
        rows
    }

    @ViewBuilder private var cards: some View {
        let waiting = waiting
        PageSection(title: String(localized: "Needs you")) {
            if !waiting.isEmpty { Text(waiting.count, format: .number) }
        }
        if waiting.isEmpty {
            InboxNothingWaits().pageListLoose()
        } else {
            ForEach(waiting) { entry in
                card(entry).padding(Self.cardPadding).pageListLoose()
                    .swipeActions(edge: .trailing, allowsFullSwipe: true) { snoozeSwipe(entry) }
            }
        }
    }

    @ViewBuilder private var rows: some View {
        group(String(localized: "Working"), board.working, finished: false)
        group(String(localized: "Finished"), board.recentlyFinished, finished: true)
        snoozed
    }

    private func card(_ entry: ProjectViewEntry) -> some View {
        NowCard(
            now: now, entry: entry, subtitle: NowCard.subtitle(entry),
            connected: now.connected(entry.target.machineID), task: now.task(for: entry.target)
        ) { open(entry.target) }
        .contextMenu { menu(entry) }
        .accessibilityIdentifier("now.\(entry.target.itemID)")
    }

    @ViewBuilder private func group(_ title: String, _ entries: [ProjectViewEntry], finished: Bool) -> some View {
        if !entries.isEmpty {
            PageGroup(title, value: entries.count.formatted()) {
                ForEach(entries) { entry in
                    Button {
                        open(entry.target)
                    } label: {
                        if finished {
                            finishedRow(entry)
                        } else {
                            workingRow(entry)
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
                        if finished {
                            if entry.unseen {
                                Button {
                                    markRead(entry)
                                } label: {
                                    Label(String(localized: "Mark as read"), lucideIcon: "check")
                                }
                                .tint(MobileStyle.swipeQuiet)
                            }
                        } else {
                            snoozeSwipe(entry)
                        }
                    }
                    .accessibilityIdentifier("now.\(entry.target.itemID)")
                }
            }
        }
    }

    private func workingRow(_ entry: ProjectViewEntry) -> some View {
        PageRow(title: entry.title, subtitle: entry.workingLine) {
            ViewGlyph(kind: entry.kind, icon: entry.iconName, provider: entry.agent?.provider, artwork: entry.artwork)
        } trailing: {
            HStack(spacing: MobileSpacing.small) {
                if let task = now.task(for: entry.target) { TaskMark(task: task) }
                if let since = entry.workingSince {
                    Text(verbatim: Format.duration(milliseconds: date.timeIntervalSince1970 * 1000 - since))
                }
                MobileStateMark(tone: .working)
            }
        }
    }

    private func finishedRow(_ entry: ProjectViewEntry) -> some View {
        PageRow(title: entry.title, subtitle: entry.place) {
            ViewGlyph(kind: entry.kind, icon: entry.iconName, provider: entry.agent?.provider, artwork: entry.artwork)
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
                        open(entry.target)
                    } label: {
                        PageRow(title: entry.title, subtitle: entry.place) {
                            ViewGlyph(
                                kind: entry.kind, icon: entry.iconName, provider: entry.agent?.provider,
                                artwork: entry.artwork)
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
            snooze(entry, for: .hour)
        } label: {
            Label(String(localized: "Snooze"), lucideIcon: "alarm-clock")
        }
        .tint(MobileStyle.swipeQuiet)
    }

    @ViewBuilder private func menu(_ entry: ProjectViewEntry) -> some View {
        OpenInNewWindowButton(place: ScenePlace(entry.target))
        NowEntryMenu(now: now, entry: entry) {
            open(entry.target)
        } openProject: {
            openProject(entry.target)
        } mute: {
            runtime.notifications.preferences.set(
                .off, machineID: entry.target.machineID, projectID: entry.target.projectID)
        }
    }

    private func snooze(_ entry: ProjectViewEntry, for choice: SnoozeChoice) {
        now.snoozes(for: entry.target.machineID)?.snooze(entry.target.itemID, until: choice.until(from: .now))
    }

    private func markRead(_ entry: ProjectViewEntry) {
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
