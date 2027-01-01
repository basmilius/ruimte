import RuimtePulsar
import RuimteShared
import SwiftUI

/// What Home opens. The page around it knows how, a stack on the iPhone and the content beside the sidebar on the iPad.
struct HomeDoors {
    let open: (ProjectViewTarget) -> Void
    let openRoutine: (ScheduledRoute) -> Void
    let openProject: (ProjectViewTarget) -> Void
    /// Opens a project with a sheet or page of it on top.
    let openSheet: (MobileWorkspace, ProjectSheet) -> Void
    let addMachine: () -> Void

    /// The doors as the rows a person presses open them. A chat that was made meanwhile goes through the plain ones.
    @MainActor func pressed(_ movedOn: MovedOnAction) -> Self {
        HomeDoors(
            open: movedOn.then(open), openRoutine: movedOn.then(openRoutine), openProject: movedOn.then(openProject),
            openSheet: { workspace, sheet in
                movedOn()
                openSheet(workspace, sheet)
            }, addMachine: addMachine)
    }
}

/// The first column, which is the iPad's sidebar: what waits on the person as a stack of cards, then the agents of every machine by what they do,
/// the projects, and the ways to start.
struct HomeOwnColumn: View {
    let runtime: AppRuntime
    let projects: UnifiedProjects
    let now: NowModel
    let scheduled: ScheduledModel
    let home: HomeModel
    let folds: HomeFolds
    let doors: HomeDoors
    /// The machine a column beside this one already calls away.
    var calledAway: String?
    /// The view beside the column, whose row is marked.
    var shownID: String?
    /// The Chats projects, on an iPad, which has no tab of projects to find them in.
    var chats: [UnifiedProjectRow] = []
    /// Whether another page or tab stands over Home.
    var covered: () -> Bool = { false }
    /// Nil where the bar over the column starts one.
    var newChat: (() -> Void)?
    let openFolder: () -> Void
    @State private var followUp = LaunchFollowUp()
    @State private var stack = HomeStack()
    @State private var turn = HomeCardTurn()
    @State private var allProjects = false
    @State private var closing: UnifiedProjectRow?
    @State private var rows = HomeOwnRows()
    @Environment(\.openMobileWorkspace) private var openWorkspace
    @Environment(\.movedOn) private var movedOn
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    private static let projectLimit = 6

    var body: some View {
        let lines = lines(of: rows.board)
        HomeColumnScroll {
            VStack(alignment: .leading, spacing: 0) {
                if !now.loaded && rows.board.isEmpty {
                    HomeMachines(runtime: runtime, now: now)
                } else {
                    needsYou(rows.board.needsYou)
                    // The words of a time change as it passes.
                    TimelineView(.periodic(from: .now, by: 60)) { timeline in
                        VStack(alignment: .leading, spacing: 0) {
                            ForEach(lines) { line($0, date: timeline.date) }
                        }
                    }
                    missingMachines
                }
                openProjects
                ways
            }
        }
        .background {
            HomeOwnRowsReader(
                now: now, scheduled: scheduled, projects: projects, home: home, covered: covered, rows: $rows)
        }
        .modifier(NowWatch(now: now, followUp: followUp))
        .modifier(ProjectClosing(runtime: runtime, projects: projects, closing: $closing))
    }

    // MARK: Needs you

    private func needsYou(_ waiting: [HomeWait]) -> some View {
        let ids = waiting.map(\.id)
        // On what stands around the cards, so the stack also hears that the last one went.
        return VStack(alignment: .leading, spacing: 0) { cards(waiting, ids: ids) }
            .onChange(of: ids, initial: true) { _, ids in stack.settle(in: ids) }
    }

    @ViewBuilder private func cards(_ waiting: [HomeWait], ids: [String]) -> some View {
        let index = stack.index(in: ids)
        if !waiting.isEmpty {
            HStack(spacing: 0) {
                Label(NowGroup.needsYou.title, lucideIcon: "hand", iconSize: 15)
                    .font(.subheadline.weight(.medium))
                    .foregroundStyle(MobileStyle.statusNeedsYou)
                    .accessibilityAddTraits(.isHeader)
                Spacer(minLength: MobileSpacing.small)
                if waiting.count > 1 {
                    step(-1, icon: "chevron-left", label: "Previous")
                    Text("\(index + 1) of \(waiting.count)")
                        .font(.footnote).monospacedDigit().foregroundStyle(MobileStyle.muted)
                    step(1, icon: "chevron-right", label: "Next")
                }
            }
            .frame(minHeight: 44)
            .padding(.leading, HomeRowMetrics.margin).padding(.trailing, MobileSpacing.xSmall)
            HomeCardDeck(waiting: waiting, stack: $stack, turn: turn) { wait in
                let entry = wait.entry
                NowCard(
                    now: now, entry: entry, highlighted: true, project: rows.around[wait.root.id]?.project,
                    wait: wait, followUp: followUp, open: entry.ofHome ? nil : { open(entry) }
                )
                .contextMenu { menu(entry) }
                .id(entry.id)
                .padding(.horizontal, HomeRowMetrics.margin - MobileSpacing.cardPadding)
                .accessibilityIdentifier("now.\(entry.target.itemID)")
            }
            .background {
                HomeStackEdges(behind: waiting.count - 1)
                    .padding(.horizontal, HomeRowMetrics.margin - MobileSpacing.cardPadding)
            }
            .padding(.bottom, HomeStackEdges.height(behind: waiting.count - 1) + MobileSpacing.small)
        }
    }

    private func step(_ offset: Int, icon: String, label: LocalizedStringKey) -> some View {
        Button {
            turn.ask(offset)
        } label: {
            Image(lucide: icon, size: 16)
                .foregroundStyle(MobileStyle.muted)
                .frame(width: 44, height: 44)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(Text(label))
    }

    // MARK: Agents

    /// The titles and rows of every group as one list, so an agent that finishes slides to its new group.
    private func lines(of board: HomeBoard) -> [HomeLine] {
        HomeSection.allCases.flatMap { section -> [HomeLine] in
            let entries = board.entries(in: section)
            if entries.isEmpty { return [] }
            let title = HomeLine.title(section, count: entries.count)
            return folds.holds(section.rawValue) ? [title] : [title] + entries.map(HomeLine.agent)
        }
    }

    @ViewBuilder private func line(_ line: HomeLine, date: Date) -> some View {
        switch line {
        case .title(let section, let count):
            HomeFoldTitle(title: section.title, count: count, folded: folds.holds(section.rawValue)) {
                folds.toggle(section.rawValue)
            }
            .padding(.top, MobileSpacing.small)
        case .agent(let entry):
            Group {
                if entry.ofHome {
                    // It opens nowhere, so a tap shows what a long press does.
                    Menu {
                        menu(entry)
                    } label: {
                        row(entry, date: date)
                    }
                } else {
                    Button {
                        open(entry)
                    } label: {
                        row(entry, date: date)
                    }
                    .contextMenu { menu(entry) }
                }
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("now.\(entry.target.itemID)")
        }
    }

    private func row(_ entry: ProjectViewEntry, date: Date) -> some View {
        HomeEntryRow(
            entry: entry, project: rows.around[entry.id]?.project, task: rows.around[entry.id]?.task, date: date
        )
        .homeRowPicked(entry.target.itemID == shownID)
    }

    private func open(_ entry: ProjectViewEntry) {
        if let run = entry.run { doors.openRoutine(run.route) } else { doors.open(entry.target) }
    }

    // A swipe on a row would take the gesture that pages between the columns, so its actions are all in here.
    @ViewBuilder private func menu(_ entry: ProjectViewEntry) -> some View {
        // The chat of a run or of Home stands in no project a window could open.
        if !entry.target.isLaunch && entry.run == nil && !entry.ofHome {
            OpenInNewWindowButton(place: ScenePlace(entry.target))
        }
        NowEntryMenu(
            now: now, entry: entry, open: entry.ofHome ? nil : { open(entry) },
            openProject: entry.ofHome ? nil : { doors.openProject(entry.target) },
            markRead: canMarkRead(entry) ? { markRead(entry) } : nil,
            mute: {
                runtime.notifications.preferences.set(
                    .off, machineID: entry.target.machineID, projectID: entry.target.projectID)
            })
    }

    private func canMarkRead(_ entry: ProjectViewEntry) -> Bool {
        guard !entry.works, entry.status != .needsYou else { return false }
        return entry.unseen || (entry.run != nil && entry.stop?.hasFailed == true)
    }

    private func markRead(_ entry: ProjectViewEntry) {
        if let run = entry.run {
            guard let routine = scheduled.entry(run.routine) else { return }
            RoutineFailures.shared.markSeen(machineID: run.routine.machineID, entry: routine)
            return
        }
        Task { await runtime.session(machineID: entry.target.machineID)?.markSeen(entry.target.itemID) }
    }

    // MARK: Machines and projects

    /// The machines whose agents are missing above, or may have changed since they were read.
    @ViewBuilder private var missingMachines: some View {
        ForEach(runtime.machines.filter { $0.id != calledAway }, id: \.id) { machine in
            let session = runtime.session(for: machine)
            let name = session.endpoint.label ?? machine.name
            Group {
                if session.lost {
                    HomeMachineAway(name: name) { Task { await now.reconnect(machine.id) } }
                } else if now.problem(on: machine.id) != nil {
                    HomeTrouble(
                        icon: "circle-alert", text: String(localized: "Could not read the agents on \(name)"),
                        action: String(localized: "Try again")
                    ) { Task { await now.reconnect(machine.id) } }
                } else if let feed = scheduled.feed(machine.id), feed.problem != nil {
                    HomeTrouble(
                        icon: "circle-alert", text: String(localized: "Could not read the routines on \(name)"),
                        action: String(localized: "Try again")
                    ) { Task { await feed.refresh() } }
                }
            }
            .padding(.horizontal, HomeRowMetrics.margin)
        }
    }

    private func machineName(_ row: UnifiedProjectRow) -> String {
        runtime.session(for: row.machine).endpoint.label ?? row.machine.name
    }

    /// The open projects, the last used first. The closed ones come after them once a person asks for all.
    @ViewBuilder private var openProjects: some View {
        let open = rows.projects.filter { !$0.recent }
        let closed = rows.projects.filter(\.recent)
        let some = Array(open.prefix(Self.projectLimit))
        let shown = allProjects ? open + closed : some
        let several = Set(shown.map(\.id.machineID)).count > 1
        if !open.isEmpty || !closed.isEmpty || !chats.isEmpty {
            HomeFold(
                title: String(localized: "Projects"), folded: folds.holds(HomeFolds.recentProjects),
                toggle: { folds.toggle(HomeFolds.recentProjects) }
            ) {
                ForEach(shown) { row in
                    Button {
                        openProject(row)
                    } label: {
                        HomeRow(
                            title: row.summary.name,
                            spoken: [
                                row.summary.name, several ? machineName(row) : nil,
                                row.recent ? String(localized: "Closed", comment: "A project that is not open") : nil,
                            ].compactMap(\.self).joined(separator: ", ")
                        ) {
                            ProjectBadge(
                                summary: row.summary, session: runtime.session(for: row.machine),
                                size: HomeRowMetrics.icon, tile: false
                            )
                            .grayscale(row.recent ? 1 : 0).opacity(row.recent ? 0.5 : 1)
                        } trailing: {
                            if several {
                                ProjectMachineMark(machine: row.machine, session: runtime.session(for: row.machine))
                                    .accessibilityHidden(true)
                            }
                        }
                    }
                    .buttonStyle(.plain)
                    .contextMenu { projectMenu(row) }
                    .accessibilityIdentifier("projects.project.\(row.id.projectID)")
                }
                ForEach(chats) { row in
                    Button {
                        openProject(row)
                    } label: {
                        HomeRow(
                            title: String(localized: "Chats"), detail: chats.count > 1 ? machineName(row) : nil
                        ) {
                            ProjectBadge(
                                summary: row.summary, session: runtime.session(for: row.machine), chats: true,
                                size: HomeRowMetrics.icon, tile: false)
                        } trailing: {
                            EmptyView()
                        }
                    }
                    .buttonStyle(.plain)
                    .contextMenu { projectMenu(row) }
                    .accessibilityIdentifier("projects.chats.\(row.machine.id)")
                }
                if some.count < open.count + closed.count {
                    way(
                        allProjects
                            ? String(localized: "Show fewer projects") : String(localized: "Show all projects"),
                        icon: allProjects ? "chevron-up" : "ellipsis", id: "home.allProjects"
                    ) {
                        withAnimation(reduceMotion ? nil : .smooth(duration: 0.35)) { allProjects.toggle() }
                    }
                }
            }
        }
    }

    private func openProject(_ row: UnifiedProjectRow) {
        movedOn()
        openWorkspace(row.workspace(runtime))
    }

    private func projectMenu(_ row: UnifiedProjectRow) -> some View {
        ProjectMenu(
            row: row,
            open: { sheet in
                if let sheet { doors.openSheet(row.workspace(runtime), sheet) } else { openProject(row) }
            }, close: { closing = row })
    }

    private var ways: some View {
        VStack(alignment: .leading, spacing: 0) {
            way(String(localized: "Open folder"), icon: "folder-plus", id: "home.openFolder", action: openFolder)
            if let newChat {
                way(String(localized: "New chat"), icon: "message-square-plus", id: "now.newChat", action: newChat)
            }
            way(String(localized: "Add machine"), icon: "server", id: "home.addMachine", action: doors.addMachine)
        }
        .padding(.top, MobileSpacing.medium)
    }

    private func way(_ title: String, icon: String, id: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HomeRow(title: title, muted: true) {
                LucideIcon(name: icon, size: HomeRowMetrics.icon).foregroundStyle(MobileStyle.muted)
            } trailing: {
                EmptyView()
            }
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier(id)
    }
}

/// The edges of the cards under the one in view.
struct HomeStackEdges: View {
    let behind: Int
    static let drop: CGFloat = 6

    static func height(behind: Int) -> CGFloat { CGFloat(min(behind, 2)) * drop }

    var body: some View {
        ZStack {
            ForEach((1..<(min(behind, 2) + 1)).reversed(), id: \.self) { depth in
                RoundedRectangle(cornerRadius: MobileMetrics.cardRadius)
                    .fill(MobileStyle.panel)
                    .strokeBorder(MobileStyle.statusNeedsYou.opacity(0.45 / Double(depth)), lineWidth: 1)
                    .padding(.horizontal, MobileSpacing.cardPadding + CGFloat(depth) * Self.drop)
                    .offset(y: CGFloat(depth) * Self.drop)
            }
        }
        .accessibilityHidden(true)
    }
}

enum HomeRowMetrics {
    static let icon: CGFloat = 18
    static let height: CGFloat = 44
    /// Where the system starts the letters of a large title and the glass of the tab bar.
    static let margin: CGFloat = 21
}

/// The title of a group, or an agent in it.
private enum HomeLine: Identifiable {
    case title(HomeSection, count: Int)
    case agent(ProjectViewEntry)

    var id: String {
        switch self {
        case .title(let section, _): "title/\(section.rawValue)"
        case .agent(let entry): "agent/\(entry.id)"
        }
    }
}

/// A group that folds under its own title.
struct HomeFold<Content: View>: View {
    let title: String
    let folded: Bool
    let toggle: () -> Void
    @ViewBuilder let content: Content

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HomeFoldTitle(title: title, folded: folded, toggle: toggle)
            if !folded { content }
        }
        .padding(.top, MobileSpacing.small)
    }
}

private struct HomeFoldTitle: View {
    let title: String
    var count: Int?
    let folded: Bool
    let toggle: () -> Void
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        Button {
            withAnimation(reduceMotion ? nil : .smooth(duration: 0.25)) { toggle() }
        } label: {
            HStack(spacing: 6) {
                Text(verbatim: title).font(.subheadline.weight(.medium))
                if let count {
                    Text(count, format: .number).font(.subheadline).monospacedDigit()
                        .contentTransition(.numericText(value: Double(count)))
                }
                Spacer(minLength: MobileSpacing.small)
                HomeFoldMark(folded: folded)
            }
            .foregroundStyle(MobileStyle.muted)
            .frame(minHeight: 44)
            .padding(.horizontal, HomeRowMetrics.margin)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .modifier(HomeFoldAccessibility(folded: folded))
    }
}

struct HomeFoldMark: View {
    let folded: Bool

    var body: some View {
        Image(lucide: "chevron-down", size: 14).foregroundStyle(MobileStyle.faint)
            .rotationEffect(.degrees(folded ? -90 : 0))
            .accessibilityHidden(true)
    }
}

struct HomeFoldAccessibility: ViewModifier {
    let folded: Bool

    func body(content: Content) -> some View {
        content
            .accessibilityAddTraits(.isHeader)
            .accessibilityValue(folded ? Text("Collapsed") : Text("Expanded"))
    }
}

/// One line of the first column.
struct HomeRow<Leading: View, Trailing: View>: View {
    let title: String
    var detail: String?
    var muted = false
    /// What VoiceOver says for the title and detail together.
    var spoken: String?
    @ViewBuilder let leading: Leading
    @ViewBuilder let trailing: Trailing

    var body: some View {
        HStack(spacing: MobileSpacing.small) {
            leading
            HStack(alignment: .firstTextBaseline, spacing: 6) {
                Text(verbatim: title).font(.subheadline)
                    .foregroundStyle(muted ? MobileStyle.muted : MobileStyle.text)
                    .layoutPriority(1)
                if let detail {
                    Text(verbatim: detail).font(.footnote).foregroundStyle(MobileStyle.muted)
                }
            }
            .lineLimit(1)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(Text(verbatim: spoken ?? title))
            Spacer(minLength: MobileSpacing.small)
            trailing.font(.footnote).monospacedDigit().foregroundStyle(MobileStyle.muted).lineLimit(1)
        }
        .frame(minHeight: HomeRowMetrics.height)
        .padding(.horizontal, HomeRowMetrics.margin)
        // Moves as one, or the glyph and the title each find their own way to a new place.
        .geometryGroup()
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
    }
}

extension View {
    /// Marks a row of the first column whose page stands beside it, as `PageRow` marks one.
    func homeRowPicked(_ picked: Bool) -> some View {
        background {
            if picked {
                RoundedRectangle(cornerRadius: 12).fill(MobileStyle.fill).padding(.horizontal, MobileSpacing.small)
            }
        }
        .accessibilityAddTraits(picked ? .isSelected : [])
    }
}

/// The project a row stands in, which only its icon and VoiceOver tell, and the canvas around a node.
struct HomeEntryProject: Equatable {
    let summary: ProjectSummary?
    let session: SharedMachineSession?
    let canvas: String?

    @MainActor init(_ target: ProjectViewTarget, now: NowModel) {
        session = now.session(target.machineID)
        let project = now.feeds[target.machineID]?.projects.first { $0.summary.projectId == target.projectID }
        summary = project?.summary
        canvas =
            target.viewID == target.itemID ? nil : project?.views?.first { $0.id == target.viewID }?.name
    }

    static func == (one: Self, other: Self) -> Bool {
        one.summary == other.summary && one.session === other.session && one.canvas == other.canvas
    }

    @MainActor func badge(size: CGFloat) -> ProjectBadge? {
        guard let summary, let session else { return nil }
        return ProjectBadge(summary: summary, session: session, chats: summary.isChats, size: size, tile: false)
    }
}

private struct HomeEntryRow: View {
    let entry: ProjectViewEntry
    let project: HomeEntryProject?
    let task: AgentTask?
    let date: Date

    var body: some View {
        HomeRow(
            title: entry.title, detail: project?.canvas,
            spoken: [entry.title, project?.canvas, entry.place].compactMap(\.self).joined(separator: ", ")
        ) {
            project?.badge(size: HomeRowMetrics.icon)
            ViewGlyph(entry: entry)
        } trailing: {
            HStack(spacing: MobileSpacing.small) {
                if let task { TaskMark(task: task) }
                state
            }
        }
    }

    @ViewBuilder private var state: some View {
        if let until = entry.snoozedUntil {
            Text(verbatim: SnoozeChoice.moment(until, from: date))
        } else {
            switch ProjectOverview.tone(entry) {
            case .working:
                if let since = entry.workingSince {
                    Text(verbatim: MobileTime.since(Date(timeIntervalSince1970: since / 1000), now: date))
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
            case .done:
                if let finishedAt = entry.finishedAt {
                    Text(verbatim: MobileTime.since(Date(timeIntervalSince1970: finishedAt / 1000), now: date))
                }
                // Kept in place once read, so the times stay in one column.
                MobileStateMark(tone: .done)
                    .opacity(entry.unseen ? 1 : 0)
                    .accessibilityHidden(!entry.unseen)
            default: EntryStateMark(entry: entry, date: date)
            }
        }
    }
}

/// Which machine is missing, with the way to try it again.
struct HomeMachineAway: View {
    let name: String
    let reconnect: () -> Void

    var body: some View {
        HomeTrouble(
            icon: "wifi-off", text: String(localized: "\(name) is not reachable"),
            action: String(localized: "Reconnect"), perform: reconnect)
    }
}

/// Why something is missing on Home, with what a person can do about it.
struct HomeTrouble: View {
    let icon: String
    let text: String
    let action: String
    let perform: () -> Void

    var body: some View {
        HStack(spacing: MobileSpacing.small) {
            Image(lucide: icon, size: 15).accessibilityHidden(true)
            Text(verbatim: text).lineLimit(2)
            Spacer(minLength: MobileSpacing.small)
            Button(action, action: perform).buttonStyle(.mobileCapsuleSmall)
        }
        .font(.footnote).foregroundStyle(MobileStyle.muted)
        .frame(minHeight: 44)
    }
}

extension HomeOwnColumn: @MainActor Equatable {
    /// Without the closures, which never compare equal and would draw every row again with the page around them. They
    /// reach what they open through objects that live as long as the page, so an older one opens the same.
    static func == (lhs: Self, rhs: Self) -> Bool {
        lhs.runtime === rhs.runtime && lhs.projects === rhs.projects && lhs.now === rhs.now
            && lhs.scheduled === rhs.scheduled && lhs.home === rhs.home && lhs.folds === rhs.folds
            && lhs.calledAway == rhs.calledAway && lhs.shownID == rhs.shownID && lhs.chats == rhs.chats
            && (lhs.newChat == nil) == (rhs.newChat == nil)
    }
}
