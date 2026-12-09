import RuimtePulsar
import RuimteShared
import SwiftUI

/// The iPhone's first tab: everything that waits on you as a card, what works and what ended as rows, the routines that
/// come up next, and what you put aside at the bottom.
struct InboxPage: View {
    let runtime: AppRuntime
    let now: NowModel
    let scheduled: ScheduledModel
    let open: (ProjectViewTarget) -> Void
    let openProject: (ProjectViewTarget) -> Void
    let openRoutine: (ScheduledRoute) -> Void
    let openRoutines: () -> Void
    let addMachine: () -> Void

    var body: some View {
        TimelineView(.periodic(from: .now, by: 60)) { timeline in
            let board = now.board
            PageList {
                if runtime.machines.isEmpty {
                    NoMachinesView(
                        description: Text("Connect a machine to see what your agents are doing."), add: addMachine)
                } else if !now.loaded && board.isEmpty {
                    MobileLoadingRow(String(localized: "Connecting to your machines"))
                        .frame(maxWidth: .infinity, minHeight: 120)
                } else {
                    InboxSections(
                        runtime: runtime, now: now, board: board, routines: scheduled.board(now: timeline.date),
                        date: timeline.date, open: open, openProject: openProject, openRoutine: openRoutine,
                        openRoutines: openRoutines)
                }
            }
        }
        .modifier(NowWatch(now: now))
        .onAppear { AppUsage.screen(.screenNow) }
    }
}

/// The groups of the Inbox, as rows of one list. Beside the iPad's sidebar the cards take one column and the rows
/// another, so each column lists its part.
struct InboxSections: View {
    enum Part {
        case all
        /// Needs you.
        case cards
        /// Working, Finished, Coming up and Snoozed.
        case rows
    }

    let runtime: AppRuntime
    let now: NowModel
    let board: NowBoard
    let routines: ScheduledBoard
    let date: Date
    let open: (ProjectViewTarget) -> Void
    let openProject: (ProjectViewTarget) -> Void
    let openRoutine: (ScheduledRoute) -> Void
    let openRoutines: () -> Void
    var part = Part.all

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

    private var comingUp: [ScheduledItem] {
        Array((routines.today + routines.overnight).prefix(3))
    }

    var body: some View {
        if part != .rows { cards }
        if part != .cards { rows }
    }

    @ViewBuilder private var cards: some View {
        let waiting = waiting
        PageSection(title: String(localized: "Needs you")) {
            if !waiting.isEmpty { Text(waiting.count, format: .number) }
        }
        if waiting.isEmpty {
            InboxNothingWaits(notifies: runtime.notifications.enabled).pageListLoose()
        } else {
            ForEach(waiting) { entry in
                card(entry).padding(Self.cardPadding).pageListLoose()
            }
        }
    }

    @ViewBuilder private var rows: some View {
        group(String(localized: "Working"), board.working, finished: false)
        group(String(localized: "Finished"), board.finished, finished: true)
        if routines.answered {
            PageGroup(String(localized: "Coming up")) {
                ForEach(comingUp) { item in
                    Button {
                        openRoutine(.routine(item.target))
                    } label: {
                        PageRow(title: item.entry.title, subtitle: routineLine(item)) {
                            PageGlyph(icon: "clock")
                        }
                    }
                    .buttonStyle(.plain)
                    .accessibilityIdentifier("inbox.routine.\(item.entry.id)")
                }
                Button(action: openRoutines) {
                    PageRow(title: String(localized: "All routines"), muted: true) {
                        PageGlyph(icon: "calendar-clock", color: MobileStyle.faint)
                    } trailing: {
                        PageChevron()
                    }
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("inbox.routines")
            }
        }
        snoozed
    }

    private func routineLine(_ item: ScheduledItem) -> String {
        let place = item.place(namesMachine: board.namesMachines)
        guard let next = item.entry.nextDate else { return place }
        return "\(place) · \(Format.moment(next, now: date))"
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
                            Button {
                                dismiss(entry)
                            } label: {
                                Label(String(localized: "Dismiss"), lucideIcon: "check")
                            }
                            .tint(MobileStyle.swipeQuiet)
                        } else {
                            Button {
                                snooze(entry, for: .hour)
                            } label: {
                                Label(String(localized: "Snooze"), lucideIcon: "alarm-clock")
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
            ViewGlyph(kind: entry.kind, icon: entry.iconName, provider: entry.agent?.provider)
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
            ViewGlyph(kind: entry.kind, icon: entry.iconName, provider: entry.agent?.provider)
        } trailing: {
            HStack(spacing: MobileSpacing.small) {
                if let finishedAt = entry.finishedAt {
                    Text(verbatim: MobileTime.since(Date(timeIntervalSince1970: finishedAt / 1000), now: date))
                }
                MobileStateMark(tone: .done)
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
                            ViewGlyph(kind: entry.kind, icon: entry.iconName, provider: entry.agent?.provider)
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

    private func menu(_ entry: ProjectViewEntry) -> some View {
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

    private func dismiss(_ entry: ProjectViewEntry) {
        Task { await runtime.session(machineID: entry.target.machineID)?.markSeen(entry.target.itemID) }
    }
}

/// The row the Inbox shows in place of the cards while nothing waits, with whether a request would reach you.
struct InboxNothingWaits: View {
    let notifies: Bool

    var body: some View {
        PageRow(title: String(localized: "Nothing needs you")) {
            PageGlyph(icon: "circle-check", color: MobileStyle.statusIdle)
        } trailing: {
            Text(notifies ? String(localized: "Notifications on") : String(localized: "Notifications off"))
        }
    }
}
