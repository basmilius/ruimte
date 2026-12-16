import RuimtePulsar
import RuimteShared
import SwiftUI

/// The open projects of every machine: as a card per machine on the iPhone, or in the iPad's sidebar as one list
/// under Projects, each with the views that move in it under it and the view in the content among them.
struct ProjectGroupsList: View {
    let runtime: AppRuntime
    let groups: [ProjectMachineGroup]
    /// A card per machine as the iPhone's Projects tab draws them, instead of the rows of the iPad's sidebar.
    var cards = false
    var board: NowBoard?
    var shown: SidebarShownView?
    @Environment(\.openMobileWorkspace) private var openWorkspace
    /// The iPad's router, which the sidebar's long-press menu opens a project's parts with.
    @Environment(PadRouter.self) private var padRouter: PadRouter?

    var body: some View {
        if cards {
            ProjectMachineCards(groups: groups, session: runtime.session(for:)) { overview in
                openWorkspace(overview.row.workspace(runtime))
            }
        } else {
            sidebarRows
        }
    }

    /// Each machine's projects under its name, as the iPhone's Projects tab lists them, a machine that does not answer
    /// greyed at the bottom.
    private var sidebarRows: some View {
        Section {
            ForEach(groups) { group in
                // A row and not the section's header: a plain list pins its headers, and they piled up under the bar.
                ProjectMachineHeading(
                    machine: group.machine, session: runtime.session(for: group.machine), reach: group.reach
                )
                .padding(.top, MobileSpacing.small)
                .listRowInsets(EdgeInsets(top: 0, leading: 32, bottom: 2, trailing: 32))
                .listRowBackground(Color.clear)
                .listRowSeparator(.hidden)
                ForEach(group.rows) { overview in
                    projectRows(overview, offline: group.reach == .offline)
                }
            }
        }
        .listSectionSeparator(.hidden)
    }

    @ViewBuilder private func projectRows(_ overview: ProjectOverviewRow, offline: Bool) -> some View {
        let session = runtime.session(for: overview.row.machine)
        Button {
            openWorkspace(overview.row.workspace(runtime))
        } label: {
            HStack(spacing: 12) {
                ProjectBadge(
                    summary: overview.row.summary, session: session, chats: overview.isChats, size: 20, tile: false
                )
                .grayscale(offline ? 1 : 0).opacity(offline ? 0.5 : 1)
                .frame(width: 32)
                Text(verbatim: overview.title)
                    .foregroundStyle(offline ? MobileStyle.muted : MobileStyle.text)
                    .lineLimit(1).truncationMode(.tail)
                if overview.isChats && groups.count > 1 {
                    Text(verbatim: overview.row.machine.name).foregroundStyle(MobileStyle.faint).lineLimit(1)
                }
            }
            .modifier(MobileSidebarLabel())
        }
        .modifier(MobileSidebarRow())
        .contextMenu {
            if let padRouter, !offline {
                PadProjectMenu(runtime: runtime, overview: overview, router: padRouter)
            }
        }
        .accessibilityIdentifier(overview.accessibilityID)
        ForEach(offline ? [] : views(of: overview.row.id)) { view in
            Button {
                openWorkspace(overview.row.workspace(runtime), view: view.id)
            } label: {
                HStack(spacing: 12) {
                    ViewGlyph(kind: view.kind, icon: view.icon, provider: view.provider, artwork: view.artwork)
                    Text(verbatim: view.title).foregroundStyle(MobileStyle.text).lineLimit(1).truncationMode(.tail)
                    Spacer(minLength: 0)
                    MobileStateMark(tone: view.tone)
                }
                .padding(.leading, 38)
                .modifier(MobileSidebarLabel())
            }
            .modifier(MobileSidebarRow(selected: shown?.project == overview.row.id && shown?.id == view.id))
            .accessibilityIdentifier("sidebar.view.\(view.id)")
        }
    }

    /// What moves in a project, and the view in the content after it while it rests.
    private func views(of project: UnifiedProjectRow.ID) -> [SidebarShownView] {
        var views = board.map { ProjectOverview.moving(project, board: $0) }?.map(SidebarShownView.init) ?? []
        if let shown, shown.project == project, !views.contains(where: { $0.id == shown.id }) {
            views.append(shown)
        }
        return views
    }
}

/// A view as a row under its project in the iPad's sidebar.
struct SidebarShownView: Identifiable, Equatable {
    let project: UnifiedProjectRow.ID
    let id: String
    let title: String
    let kind: String
    let icon: String
    var provider: String?
    var tone = MobileTone.idle
    /// The image the view wears over `icon`.
    var artwork: ViewArtworkReference?

    init(project: UnifiedProjectRow.ID, item: ProjectItem) {
        self.project = project
        id = item.id
        title = item.name
        kind = item.kind
        icon = WorkspaceViewIcon.name(kind: item.kind, chosen: item.icon)
        provider = item.provider
        artwork = item.artwork(in: ViewArtworkPlace(machineID: project.machineID, projectID: project.projectID))
    }

    init(_ entry: ProjectViewEntry) {
        project = UnifiedProjectRow.ID(machineID: entry.target.machineID, projectID: entry.target.projectID)
        id = entry.target.itemID
        title = entry.title
        kind = entry.kind
        icon = entry.iconName
        provider = entry.agent?.provider
        tone = ProjectOverview.tone(entry)
        artwork = entry.artwork
    }
}

/// The open projects of every machine as cards, each under the machine's name and how it is reached. The name is a
/// row of the list, not a section's header, so it scrolls with its card instead of pinning under the bar.
struct ProjectMachineCards: View {
    let groups: [ProjectMachineGroup]
    let session: (Machine) -> SharedMachineSession
    let open: (ProjectOverviewRow) -> Void

    var body: some View {
        ForEach(Array(groups.enumerated()), id: \.element.id) { index, group in
            Section {
                ProjectMachineHeading(machine: group.machine, session: session(group.machine), reach: group.reach)
                    .listRowInsets(
                        EdgeInsets(
                            top: index == 0 ? 0 : MobileSpacing.large, leading: MobileSpacing.margin, bottom: 0,
                            trailing: MobileSpacing.margin))
                ProjectCardRows(rows: group.rows, session: session, offline: group.reach == .offline, open: open)
            }
        }
    }
}

/// The rows of one card of projects. A machine that does not answer offers Reconnect on its first row.
struct ProjectCardRows: View {
    let rows: [ProjectOverviewRow]
    let session: (Machine) -> SharedMachineSession
    var offline = false
    let open: (ProjectOverviewRow) -> Void

    var body: some View {
        MobileRowGroup(items: rows) { overview in
            let machineSession = session(overview.row.machine)
            HStack(spacing: 0) {
                Button {
                    open(overview)
                } label: {
                    ProjectCardRow(overview: overview, session: machineSession, offline: offline)
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier(overview.accessibilityID)
                if offline && overview.id == rows.first?.id {
                    Button("Reconnect") { machineSession.reconnect() }
                        .buttonStyle(.mobileCapsuleSmall)
                        .padding(.trailing, MobileSpacing.cardPadding)
                }
            }
        }
        .listRowInsets(NowSections.cardInsets)
    }
}

/// A machine's name over its card, with its round trip while it answers and since when it is gone once it does not.
struct ProjectMachineHeading: View {
    let machine: Machine
    let session: SharedMachineSession
    let reach: MachineLinkState
    @ScaledMetric(relativeTo: .subheadline) private var glyph = 14.0

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: MobileSpacing.small) {
            LucideIcon(name: session.icons.icon?.value ?? machine.icon?.value ?? "server", size: glyph)
                .foregroundStyle(MobileStyle.muted)
                .centeredOnFirstLine(of: .subheadline)
                .accessibilityHidden(true)
            Text(verbatim: machine.name).font(.subheadline.weight(.semibold))
                .foregroundStyle(reach == .offline ? MobileStyle.muted : MobileStyle.text)
                .lineLimit(1).truncationMode(.tail)
            Spacer(minLength: MobileSpacing.small)
            HStack(spacing: 6) {
                Circle().fill(reach == .offline || reach == .connecting ? MobileStyle.faint : MobileStyle.positive)
                    .frame(width: 7, height: 7)
                Text(verbatim: state).monospacedDigit().lineLimit(1)
            }
            .font(.footnote)
            .foregroundStyle(MobileStyle.muted)
        }
        .padding(.top, MobileSpacing.small)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isHeader)
        .task(id: reach) {
            if case .connected = reach { await session.endpoint.followLatency() }
        }
    }

    private var state: String {
        ProjectMachineHeading.state(reach: reach, latency: session.endpoint.latency, lastSeen: session.lastSeen)
    }

    static func state(reach: MachineLinkState, latency: Int?, lastSeen: Date?, now: Date = .now) -> String {
        switch reach {
        case .connected(let relayed):
            guard let latency else { return relayed ? String(localized: "via relay") : String(localized: "Connected") }
            let time = String(localized: "\(latency) ms", comment: "A round trip to a machine in milliseconds")
            return relayed
                ? String(localized: "via relay · \(time)", comment: "%@ is a round trip, such as 12 ms") : time
        case .connecting:
            return String(localized: "Connecting")
        case .offline:
            guard let lastSeen else { return String(localized: "Offline") }
            return String(
                localized: "Offline since \(Format.moment(lastSeen, now: now))",
                comment: "%@ is when the machine was last connected, such as 06:12")
        }
    }
}

/// A project in its machine's card: its mark, its name, and the branch with what waits and works, with a dot for
/// each node that waits and the spinner while one works. Chats counts its chats instead.
struct ProjectCardRow: View {
    let overview: ProjectOverviewRow
    let session: SharedMachineSession
    var offline = false
    @ScaledMetric(relativeTo: .subheadline) private var column = MobileMetrics.statusColumn
    @ScaledMetric(relativeTo: .caption) private var branchGlyph = 11.0

    var body: some View {
        MobileCardRow {
            ProjectBadge(
                summary: overview.row.summary, session: session, chats: overview.isChats, size: column.rounded(),
                tile: false
            )
            .opacity(offline ? 0.6 : 1)
            .frame(width: column)
            .centeredOnFirstLine(of: .subheadline)
        } text: {
            VStack(alignment: .leading, spacing: 1) {
                Text(verbatim: overview.title).font(.subheadline.weight(overview.isChats ? .regular : .semibold))
                    .foregroundStyle(offline ? MobileStyle.muted : MobileStyle.text)
                    .lineLimit(1).truncationMode(.tail)
                if !overview.isChats, let detail = overview.detail {
                    HStack(spacing: MobileSpacing.xSmall) {
                        if overview.git?.branch != nil {
                            LucideIcon(name: "git-branch", size: branchGlyph).accessibilityHidden(true)
                        }
                        Text(verbatim: detail).lineLimit(1).truncationMode(.middle)
                    }
                    .font(.caption).foregroundStyle(MobileStyle.muted)
                }
            }
        } trailing: {
            trailing
        }
    }

    @ViewBuilder private var trailing: some View {
        if overview.isChats {
            if let chats = overview.activity?.chats, chats > 0 {
                MobileRowValue(text: Format.number(Double(chats)))
            }
        } else if !offline, let activity = overview.activity {
            HStack(spacing: 3) {
                ForEach(0..<min(activity.needsYou, 3), id: \.self) { _ in
                    Circle().fill(MobileStyle.statusNeedsYou).frame(width: 7, height: 7)
                }
                if activity.working > 0 {
                    Spinner(size: 12, label: String(localized: "Working")).foregroundStyle(MobileStyle.statusRunning)
                        .padding(.leading, activity.needsYou > 0 ? 3 : 0)
                }
            }
            .accessibilityHidden(true)
        }
    }
}

/// A project's mark at the size of a list row: its initial on its own color, the symbol picked for it, or the image
/// its folder declares.
struct ProjectBadge: View {
    let summary: ProjectSummary
    let session: SharedMachineSession
    var chats = false
    var size: CGFloat = 26
    /// Without the tile, the mark stands in a list's icon column as the other rows' icons do.
    var tile = true

    var body: some View {
        if tile { tiled } else { bare }
    }

    private var bare: some View {
        Group {
            if chats {
                Image(lucide: "messages-square", size: size)
            } else if case .image = summary.icon {
                ProjectArtwork(session: session, project: summary, size: size, inset: 0)
            } else if case .lucide(let icon) = summary.icon {
                Image(lucide: icon.value, size: size).foregroundStyle(projectColor)
            } else {
                Text(initial)
                    .font(.system(size: (size * 0.8).rounded(), weight: .bold))
                    .foregroundStyle(Color(projectHex: summary.color) ?? MobileStyle.accent)
            }
        }
        .frame(width: size, height: size)
        .foregroundStyle(MobileStyle.text)
        .accessibilityHidden(true)
    }

    private var tiled: some View {
        let corner = (size * 0.27).rounded()
        return Group {
            // An icon or picture stands on the page as it is; only a letter has a ground of its own.
            if chats {
                LucideIcon(name: "messages-square", size: (size * 0.7).rounded())
                    .frame(width: size, height: size)
            } else if case .image = summary.icon {
                ProjectArtwork(session: session, project: summary, size: size, inset: 0)
            } else if case .lucide(let icon) = summary.icon {
                LucideIcon(name: icon.value, size: (size * 0.7).rounded())
                    .foregroundStyle(projectColor)
                    .frame(width: size, height: size)
            } else {
                Text(initial)
                    .font(.system(size: (size * 0.5).rounded(), weight: .bold)).foregroundStyle(.white)
                    .frame(width: size, height: size)
                    .background(
                        Color(projectHex: summary.color) ?? MobileStyle.accent, in: .rect(cornerRadius: corner))
            }
        }
        .foregroundStyle(MobileStyle.text)
        .accessibilityHidden(true)
    }

    private var projectColor: Color { Color(projectHex: summary.color) ?? MobileStyle.text }

    private var initial: String {
        let picked: String
        if case .initial(let icon) = summary.icon { picked = icon.value } else { picked = "" }
        return picked.isEmpty ? String(summary.name.prefix(1)).uppercased() : picked
    }
}
