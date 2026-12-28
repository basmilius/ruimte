import RuimtePulsar
import RuimteShared
import SwiftUI

/// What Home opens. The page around it knows how, a stack on the iPhone and the content beside the sidebar on the iPad.
struct HomeDoors {
    let open: (ProjectViewTarget) -> Void
    let openRoutine: (ScheduledRoute) -> Void
    let openProject: (ProjectViewTarget) -> Void
    let openConversation: (HomeConversation) -> Void
    let addMachine: () -> Void
}

/// The first column: what waits on the person as a stack of cards, then the agents of every machine by what they do,
/// the projects, and the ways to start.
struct HomeOwnColumn: View {
    let runtime: AppRuntime
    let projects: UnifiedProjects
    let now: NowModel
    let scheduled: ScheduledModel
    let folds: HomeFolds
    let doors: HomeDoors
    /// The machine a column beside this one already calls away.
    var calledAway: String?
    let newChat: () -> Void
    let openFolder: () -> Void
    @State private var followUp = LaunchFollowUp()
    @State private var stack = HomeStack()
    @Environment(\.openMobileWorkspace) private var openWorkspace

    private static let projectLimit = 6

    var body: some View {
        TimelineView(.periodic(from: .now, by: 60)) { timeline in
            let board = now.home(with: scheduled.board(now: timeline.date))
            ScrollView {
                VStack(alignment: .leading, spacing: 0) {
                    if !now.loaded && board.isEmpty {
                        HomeMachines(runtime: runtime, now: now)
                    } else {
                        needsYou(board.needsYou)
                        ForEach(HomeSection.allCases, id: \.self) { section in
                            rows(section, board.entries(in: section), date: timeline.date)
                        }
                        missingMachines
                    }
                    recentProjects(date: timeline.date)
                    ways
                }
            }
            .scrollIndicators(.hidden)
        }
        .modifier(NowWatch(now: now, followUp: followUp))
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
        if waiting.isEmpty {
            // A machine that said nothing may have something waiting.
            if now.complete { HomeNothingWaits() }
        } else {
            HStack(spacing: 0) {
                Label(NowGroup.needsYou.title, lucideIcon: "hand", iconSize: 15)
                    .font(.subheadline.weight(.medium))
                    .foregroundStyle(MobileStyle.statusNeedsYou)
                    .accessibilityAddTraits(.isHeader)
                Spacer(minLength: MobileSpacing.small)
                if waiting.count > 1 {
                    step(-1, icon: "chevron-left", label: "Previous", enabled: index > 0, ids: ids)
                    Text("\(index + 1) of \(waiting.count)")
                        .font(.footnote).monospacedDigit().foregroundStyle(MobileStyle.muted)
                    step(1, icon: "chevron-right", label: "Next", enabled: index < waiting.count - 1, ids: ids)
                }
            }
            .frame(minHeight: 44)
            .padding(.leading, MobileSpacing.large).padding(.trailing, MobileSpacing.xSmall)
            let wait = waiting[index]
            let entry = wait.entry
            NowCard(
                now: now, entry: entry, highlighted: true, project: HomeEntryProject(wait.root.target, now: now),
                wait: wait, followUp: followUp
            ) { open(entry) }
            .contextMenu { menu(entry) }
            .id(entry.id)
            .background { HomeStackEdges(behind: waiting.count - 1) }
            .padding(.horizontal, MobileSpacing.large - MobileSpacing.cardPadding)
            .padding(.bottom, HomeStackEdges.height(behind: waiting.count - 1) + MobileSpacing.small)
            .accessibilityIdentifier("now.\(entry.target.itemID)")
        }
    }

    private func step(
        _ offset: Int, icon: String, label: LocalizedStringKey, enabled: Bool, ids: [String]
    ) -> some View {
        Button {
            stack.step(offset, in: ids)
        } label: {
            Image(lucide: icon, size: 16)
                .foregroundStyle(enabled ? MobileStyle.muted : MobileStyle.faint)
                .frame(width: 44, height: 44)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(!enabled)
        .accessibilityLabel(Text(label))
    }

    // MARK: Agents

    @ViewBuilder private func rows(_ section: HomeSection, _ entries: [ProjectViewEntry], date: Date) -> some View {
        if !entries.isEmpty {
            HomeFold(
                title: section.title, count: entries.count, folded: folds.holds(section.rawValue),
                toggle: { folds.toggle(section.rawValue) }
            ) {
                ForEach(entries) { entry in
                    Button {
                        open(entry)
                    } label: {
                        HomeEntryRow(
                            entry: entry, project: HomeEntryProject(entry.target, now: now),
                            task: now.task(for: entry.target), date: date)
                    }
                    .buttonStyle(.plain)
                    .contextMenu { menu(entry) }
                    .accessibilityIdentifier("now.\(entry.target.itemID)")
                }
            }
        }
    }

    private func open(_ entry: ProjectViewEntry) {
        if let run = entry.run { doors.openRoutine(run.route) } else { doors.open(entry.target) }
    }

    // A swipe on a row would take the gesture that pages between the columns, so its actions are all in here.
    @ViewBuilder private func menu(_ entry: ProjectViewEntry) -> some View {
        // The chat of a run stands in no project a window could open.
        if !entry.target.isLaunch && entry.run == nil { OpenInNewWindowButton(place: ScenePlace(entry.target)) }
        NowEntryMenu(
            now: now, entry: entry, open: { open(entry) }, openProject: { doors.openProject(entry.target) },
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
                }
            }
            .padding(.horizontal, MobileSpacing.large)
        }
    }

    private func machineName(_ row: UnifiedProjectRow) -> String {
        runtime.session(for: row.machine).endpoint.label ?? row.machine.name
    }

    @ViewBuilder private func recentProjects(date: Date) -> some View {
        let recent = Array(projects.lastUsed.prefix(Self.projectLimit))
        let several = Set(recent.map(\.id.machineID)).count > 1
        if !recent.isEmpty {
            HomeFold(
                title: String(localized: "Recent projects"), folded: folds.holds(HomeFolds.recentProjects),
                toggle: { folds.toggle(HomeFolds.recentProjects) }
            ) {
                ForEach(recent) { row in
                    Button {
                        openWorkspace(row.workspace(runtime))
                    } label: {
                        HomeRow(
                            title: row.summary.name, detail: several ? machineName(row) : nil,
                            spoken: several ? "\(row.summary.name), \(machineName(row))" : nil
                        ) {
                            ProjectBadge(
                                summary: row.summary, session: runtime.session(for: row.machine),
                                size: HomeRowMetrics.icon, tile: false)
                        } trailing: {
                            Text(
                                verbatim: MobileTime.since(
                                    Date(timeIntervalSince1970: row.summary.lastUsedAt / 1000), now: date))
                        }
                    }
                    .buttonStyle(.plain)
                }
            }
        }
    }

    private var ways: some View {
        VStack(alignment: .leading, spacing: 0) {
            way(String(localized: "Open folder"), icon: "folder-plus", id: "home.openFolder", action: openFolder)
            way(String(localized: "New chat"), icon: "message-square-plus", id: "now.newChat", action: newChat)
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
private struct HomeStackEdges: View {
    let behind: Int
    private static let drop: CGFloat = 6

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

/// The row in place of the cards while nothing waits.
private struct HomeNothingWaits: View {
    var body: some View {
        HomeRow(title: String(localized: "Nothing needs you")) {
            LucideIcon(name: "circle-check", size: HomeRowMetrics.icon).foregroundStyle(MobileStyle.statusIdle)
        } trailing: {
            EmptyView()
        }
    }
}

enum HomeRowMetrics {
    static let icon: CGFloat = 18
    static let height: CGFloat = 44
}

/// A group that folds under its own title.
struct HomeFold<Content: View>: View {
    let title: String
    var count: Int?
    let folded: Bool
    let toggle: () -> Void
    @ViewBuilder let content: Content
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Button {
                withAnimation(reduceMotion ? nil : .smooth(duration: 0.25)) { toggle() }
            } label: {
                HStack(spacing: 6) {
                    Text(verbatim: title).font(.subheadline.weight(.medium))
                    if let count { Text(count, format: .number).font(.subheadline).monospacedDigit() }
                    Spacer(minLength: MobileSpacing.small)
                    HomeFoldMark(folded: folded)
                }
                .foregroundStyle(MobileStyle.muted)
                .frame(minHeight: 44)
                .padding(.horizontal, MobileSpacing.large)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .modifier(HomeFoldAccessibility(folded: folded))
            if !folded { content }
        }
        .padding(.top, MobileSpacing.small)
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
        .padding(.horizontal, MobileSpacing.large)
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
    }
}

/// The project a row stands in, which only its icon and VoiceOver tell, and the canvas around a node.
struct HomeEntryProject {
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

    @MainActor func badge(size: CGFloat) -> ProjectBadge? {
        guard let summary, let session else { return nil }
        return ProjectBadge(summary: summary, session: session, chats: summary.isChats, size: size, tile: false)
    }
}

private struct HomeEntryRow: View {
    let entry: ProjectViewEntry
    let project: HomeEntryProject
    let task: AgentTask?
    let date: Date

    var body: some View {
        HomeRow(
            title: entry.title, detail: project.canvas,
            spoken: [entry.title, project.canvas, entry.place].compactMap(\.self).joined(separator: ", ")
        ) {
            project.badge(size: HomeRowMetrics.icon)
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
