import RuimtePulsar
import RuimteShared
import SwiftUI

/// The page of a person without a machine yet, which offers to add one.
struct NoMachinesView: View {
    let description: Text
    let add: () -> Void

    var body: some View {
        ContentUnavailableView {
            Label(String(localized: "No machines yet"), lucideIcon: "server", iconSize: 48)
        } description: {
            description
        } actions: {
            Button("Add machine", action: add)
        }
    }
}

/// Every machine as a card: how it is reached and how fast, the limits of its CLIs and an update when one is there. A
/// machine opens its page; one that is away offers Reconnect. Add machine stands under the rows, and on the iPhone's
/// Machines tab the plus as well.
struct MachinesPage: View {
    let runtime: AppRuntime
    let addMachine: () -> Void
    /// Opens a machine by its id, on whichever stack the page stands.
    let open: (String) -> Void
    /// The machine the iPad shows beside the list, whose row is marked.
    var selectedID: String?
    /// How many projects a machine has open and how many agents work on it, for the line under its name.
    var counts: (String) -> (projects: Int, working: Int)? = { _ in nil }
    @State private var limits: MachineLimitsTarget?

    var body: some View {
        let sessions = runtime.machines.map { MachineItem(session: runtime.session(for: $0)) }
            .onlineFirst { $0.session.linkState == .offline }
        PageList {
            if runtime.machines.isEmpty {
                NoMachinesView(
                    description: Text("Add a machine to see its projects, devices and processes."), add: addMachine)
            } else {
                PageGroup {
                    ForEach(sessions) { item in
                        MachineSessionRow(
                            session: item.session, selected: selectedID == item.id, counts: counts(item.id)
                        ) { open(item.id) }
                    }
                }
                let plans = sessions.filter(\.session.connected).flatMap { item in
                    MachineLimits.card(item.session.usageWidget).lines.map {
                        MachinePlan(session: item.session, line: $0)
                    }
                }
                if !plans.isEmpty {
                    PageSection(String(localized: "Plans"))
                    ForEach(plans) { plan in
                        let session = plan.session
                        MachinePlanCard(
                            line: plan.line,
                            machine: sessions.count > 1 ? session.endpoint.label ?? session.machine.name : nil
                        ) {
                            limits = MachineLimitsTarget(session: session, account: plan.line.accountID)
                        }
                    }
                }
            }
        }
        .navigationDestination(item: $limits) { target in
            MachineUsagePage(
                client: target.session.rpc, machineName: target.session.machine.name, account: target.account)
        }
        .navigationTitle("Machines")
        // On an iPad the list and the machine share one bar, so the title stands at its start, over the list it names.
        .toolbarTitleDisplayMode(MobileDevice.isPad ? .inlineLarge : .automatic)
        .onAppear { AppUsage.screen(.screenMachines) }
    }

    /// A row of text alone, such as the legend, on the page's margin.
    static let textInsets = EdgeInsets(
        top: MobileSpacing.small, leading: MobileSpacing.margin, bottom: MobileSpacing.small,
        trailing: MobileSpacing.margin)

    private var showsLegend: Bool {
        runtime.machines.contains { machine in
            let session = runtime.session(for: machine)
            return session.connected && !MachineLimits.card(session.usageWidget).lines.isEmpty
        }
    }
}

/// An account's plan on one machine. The default account of a CLI has the same id on every machine, so the machine is
/// part of the plan's.
struct MachinePlan: Identifiable {
    let session: SharedMachineSession
    let line: MachineLimitLine

    var id: String { "\(session.machine.id):\(line.id)" }
}

/// The limits of one account on one machine, which a plan's card opens.
private struct MachineLimitsTarget: Identifiable, Hashable {
    let session: SharedMachineSession
    let account: String

    var id: String { "\(session.machine.id):\(account)" }

    static func == (lhs: Self, rhs: Self) -> Bool { lhs.id == rhs.id }
    func hash(into hasher: inout Hasher) { hasher.combine(id) }
}

private struct MachineItem: Identifiable {
    let session: SharedMachineSession

    var id: String { session.machine.id }
}

/// A machine's row as the session it has stands.
struct MachineSessionRow: View {
    @Bindable var session: SharedMachineSession
    let selected: Bool
    var counts: (projects: Int, working: Int)?
    let open: () -> Void

    var body: some View {
        MachineRow(
            name: session.endpoint.label ?? session.machine.name, icon: session.icons.icon?.value,
            reach: reach, connected: session.connected, update: session.endpoint.update?.installable == true,
            limits: session.connected ? MachineLimits.card(session.usageWidget) : MachineLimits(),
            selected: selected, retry: session.lost ? { session.tryAgain() } : nil, open: open
        )
        .accessibilityIdentifier("machines.\(session.machine.id)")
        .task(id: session.connected) {
            if session.connected { await session.endpoint.followLatency() }
        }
    }

    /// Online with what it holds, as "Online · 4 projects · 3 agents working", or how it was last reached.
    private var reach: String {
        if session.connected, let counts {
            var parts = [String(localized: "Online"), String(localized: "\(counts.projects) projects")]
            if counts.working > 0 { parts.append(String(localized: "\(counts.working) agents working")) }
            return parts.joined(separator: " · ")
        }
        return MachineReach.line(
            connected: session.connected, connecting: !session.lost, route: session.route,
            latency: session.endpoint.latency, problem: session.problem, lastSeen: session.lastSeen)
    }
}

/// A machine in the list: its mark, its name over how it is reached, Update when one is there and Reconnect while it
/// is away.
struct MachineRow: View {
    let name: String
    let icon: String?
    let reach: String
    let connected: Bool
    var update = false
    var limits = MachineLimits()
    var selected = false
    var retry: (() -> Void)?
    let open: () -> Void
    @ScaledMetric(relativeTo: .subheadline) private var height = MobileMetrics.rowHeight
    @ScaledMetric(relativeTo: .subheadline) private var column = MobileMetrics.statusColumn

    var body: some View {
        // Beside the row's own button and not in it, so each has a tap and a name of its own.
        HStack(spacing: 0) {
            row
            if let retry {
                Button("Reconnect", action: retry)
                    .buttonStyle(.mobileCapsuleSmall)
                    .padding(.trailing, PageMetrics.margin)
            }
        }
    }

    private var row: some View {
        Button(action: open) {
            PageRow(title: name, subtitle: reach, muted: !connected, picked: selected) {
                PageGlyph(icon: icon ?? "server", color: connected ? MobileStyle.text : MobileStyle.faint)
            } trailing: {
                HStack(spacing: MobileSpacing.small) {
                    if update {
                        Text("Update", comment: "Badge on a machine that has a newer version to install")
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(MobileStyle.statusRunning)
                    }
                    if connected { Circle().fill(MobileStyle.positive).frame(width: 6, height: 6) }
                    if retry == nil { PageChevron() }
                }
            }
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(selected ? .isSelected : [])
    }

    /// The card this row was before the row system; the iPad's list of machines keeps it beside a picked machine.
    var card: some View {
        HStack(spacing: MobileSpacing.medium) {
            Button(action: open) {
                VStack(alignment: .leading, spacing: MobileSpacing.small) {
                    HStack(spacing: MobileSpacing.medium) {
                        HStack(alignment: .firstTextBaseline, spacing: MobileSpacing.medium) {
                            MobileStatusGlyph(tone: .idle, symbol: icon ?? "server")
                                .centeredOnFirstLine(of: .subheadline)
                                .accessibilityHidden(true)
                            VStack(alignment: .leading, spacing: 1) {
                                Text(verbatim: name).font(.subheadline.weight(.semibold))
                                    .foregroundStyle(connected ? MobileStyle.text : MobileStyle.muted)
                                    .lineLimit(1).truncationMode(.tail)
                                MobileStatus(
                                    title: reach, color: connected ? MobileStyle.positive : MobileStyle.muted)
                            }
                        }
                        .frame(maxWidth: .infinity, alignment: .leading)
                        if update {
                            Text("Update", comment: "Badge on a machine that has a newer version to install")
                                .font(.caption.weight(.semibold))
                                .foregroundStyle(MobileStyle.statusRunning)
                        }
                    }
                    if !limits.lines.isEmpty {
                        MachineLimitList(limits: limits).padding(.leading, column + MobileSpacing.medium)
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityAddTraits(selected ? .isSelected : [])
            if let retry {
                Button("Reconnect", action: retry).buttonStyle(.mobileCapsuleSmall)
            }
        }
        .padding(.horizontal, MobileSpacing.cardPadding)
        .padding(.vertical, MobileSpacing.medium)
        .frame(maxWidth: .infinity, minHeight: height, alignment: .leading)
        .background(selected ? MobileStyle.active : .clear, in: .rect(cornerRadius: MobileMetrics.cardRadius))
    }
}

/// An account's plan as a card under the machines: the CLI's mark in the account's color, the account's name over its
/// provider and plan, and each window it has with how much is used and when it resets. A tap opens its limits.
struct MachinePlanCard: View {
    let line: MachineLimitLine
    /// The machine's name, for a person with more than one.
    var machine: String?
    let open: () -> Void

    var body: some View {
        Button(action: open) {
            PlanCard(
                kind: line.kind, color: line.color, name: line.name,
                subtitle: [line.subtitle, machine].compactMap { $0 }.joined(separator: " · "), opens: true
            ) {
                MachinePlanWindows(content: line.content)
            }
            .contentShape(.rect(cornerRadius: MobileMetrics.cardRadius))
        }
        .buttonStyle(.plain)
        .padding(.horizontal, MobileSpacing.large)
        .padding(.bottom, 10)
        .listRowSeparator(.hidden)
        .accessibilityElement(children: .combine)
        .accessibilityHint(Text("Opens its limits"))
    }
}

/// The card of an account's limits wherever they stand: the CLI's mark in the account's color, the account's name over
/// a line about it, and its windows.
struct PlanCard<Windows: View>: View {
    let kind: String
    let color: String?
    let name: String
    let subtitle: String
    /// Whether a tap on the card leads somewhere, which its chevron says.
    var opens = false
    @ViewBuilder var windows: Windows

    var body: some View {
        VStack(alignment: .leading, spacing: MobileSpacing.medium) {
            HStack(spacing: 10) {
                ProviderMark(provider: kind, accountColor: color, size: 20)
                VStack(alignment: .leading, spacing: 1) {
                    Text(verbatim: name).font(.callout).lineLimit(1)
                    Text(verbatim: subtitle).font(.footnote).foregroundStyle(MobileStyle.muted).lineLimit(1)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                if opens { PageChevron() }
            }
            windows
        }
        .padding(.horizontal, MobileSpacing.large)
        .padding(.vertical, 14)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(MobileStyle.panel, in: .rect(cornerRadius: MobileMetrics.cardRadius))
        .overlay(RoundedRectangle(cornerRadius: MobileMetrics.cardRadius).strokeBorder(MobileStyle.hairline))
    }
}

/// The session and the week of an account. An account whose numbers say nothing has its state instead.
struct MachinePlanWindows: View {
    let content: MachineLimitLine.Content
    var now: Date = .now

    var body: some View {
        switch content {
        case .bars(let session, let week):
            VStack(alignment: .leading, spacing: MobileSpacing.medium) {
                if let session { window(String(localized: "Session"), session) }
                if let week { window(String(localized: "Weekly"), week) }
            }
        case .status(let status):
            Text(verbatim: status).font(.footnote).foregroundStyle(MobileStyle.muted)
        }
    }

    private func window(_ name: String, _ bar: MachineLimitLine.Bar) -> some View {
        PlanWindowRow(name: name, used: bar.used, resetsAt: bar.resetsAt, now: now)
    }
}

/// One window of a plan: its name and how much is used, the bar in the color of that, and when it resets.
struct PlanWindowRow: View {
    let name: String
    let used: Double
    let resetsAt: Date?
    /// How long the window runs, which places the mark of an even pace; nil leaves it out.
    var duration: TimeInterval?
    /// Whether how long the reset still takes stands behind it.
    var countsDown = false
    let now: Date

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack {
                Text(verbatim: name)
                Spacer(minLength: MobileSpacing.small)
                Text(verbatim: Format.percent((used * 100).rounded()))
                    .monospacedDigit()
                    .foregroundStyle(used >= 0.7 ? MobileMeter.color(used) : MobileStyle.muted)
            }
            .font(.footnote)
            MobileMeter(value: used, pace: Self.pace(resetsAt: resetsAt, duration: duration, now: now))
            if let resetsAt {
                resets(resetsAt)
                    .font(.caption).foregroundStyle(MobileStyle.muted).monospacedDigit()
                    .padding(.top, MobileSpacing.xSmall)
            }
        }
        .accessibilityElement(children: .combine)
    }

    private func resets(_ date: Date) -> Text {
        let moment = Self.moment(date, now: now)
        if countsDown {
            let left = Format.elapsedShort(milliseconds: max(0, date.timeIntervalSince(now)) * 1000)
            return Text("Resets \(moment) · \(left)", comment: "When a limit resets, then how long until then")
        }
        return Text("Resets \(moment)", comment: "%@ is when a limit starts over, such as Thu 14:00")
    }

    /// How far through its window an even pace would be now, from 0 to 1.
    static func pace(resetsAt: Date?, duration: TimeInterval?, now: Date) -> Double? {
        guard let resetsAt, let duration, duration > 0 else { return nil }
        return min(1, max(0, 1 - resetsAt.timeIntervalSince(now) / duration))
    }

    /// The time alone today, the weekday with it within a week, the date beyond.
    static func moment(_ date: Date, now: Date) -> String {
        if Format.isSameDay(date, now) { return Format.clock(date) }
        return date.timeIntervalSince(now) < 6 * 86_400 ? Format.weekdayClock(date) : Format.dayClock(date)
    }
}

/// A thin bar of how much is used, amber from 70% and red from 90%, as the desktop's limits color it.
struct MobileMeter: View {
    let value: Double
    /// Where a mark stands over the bar, from 0 to 1.
    var pace: Double?

    var body: some View {
        GeometryReader { proxy in
            ZStack(alignment: .leading) {
                Capsule().fill(MobileStyle.fill)
                Capsule().fill(color).frame(width: proxy.size.width * min(max(value, 0), 1))
            }
            .overlay(alignment: .leading) {
                if let pace {
                    Rectangle().fill(MobileStyle.muted).frame(width: 2, height: 10)
                        .offset(x: proxy.size.width * pace - 1)
                }
            }
        }
        .frame(height: 4)
        .padding(.top, 4)
        .accessibilityHidden(true)
    }

    private var color: Color { Self.color(value) }

    static func color(_ value: Double) -> Color {
        value >= 0.9 ? MobileStyle.statusError : value >= 0.7 ? MobileStyle.statusNeedsYou : MobileStyle.text
    }
}

extension SharedMachineSession {
    /// Down with at least one failed attempt, or no way to reach it at all.
    var lost: Bool { MachineLost.isLost(connected: connected, failedAttempts: failedAttempts, problem: problem) }

    /// Tries at once. A machine that had no way to be reached holds no link to open again, so it is held anew, which
    /// also says again that it has none.
    func tryAgain() {
        reconnect()
        retain()
        release()
    }

    /// When the machine was last there: for the address book or for this phone, whichever is later.
    var lastSeen: Date? {
        let book = machine.lastSeenAt.map { Date(timeIntervalSince1970: Double($0) / 1000) }
        return [book, endpoint.lastConnected].compactMap { $0 }.max()
    }
}

struct MachineRoutePage: View {
    let runtime: AppRuntime
    let machineID: String
    var settingsLink: SettingsLink?

    var body: some View {
        if let session = runtime.session(machineID: machineID) {
            MachinePage(session: session, runtime: runtime, settingsLink: settingsLink)
        }
    }
}

/// The machines on an iPad: the cards and the machine picked among them side by side, while the sidebar stays the
/// project's. In a window with one column the machine is pushed over the cards.
struct PadMachinesPage: View {
    let runtime: AppRuntime
    @Bindable var router: PadRouter
    let addMachine: () -> Void

    var body: some View {
        if router.compact {
            NavigationStack {
                list(selectedID: nil)
                    .navigationDestination(item: $router.machineID) {
                        MachineRoutePage(runtime: runtime, machineID: $0)
                    }
            }
        } else {
            columns
        }
    }

    private func list(selectedID: String?) -> some View {
        MachinesPage(
            runtime: runtime, addMachine: addMachine, open: { router.machineID = $0 }, selectedID: selectedID
        )
        .toolbar {
            if !router.sidebarShown && !router.compact {
                ToolbarItem(placement: .topBarLeading) { SidebarToggle(router: router, hides: false) }
            }
            ToolbarItem(placement: .topBarTrailing) {
                Button(action: addMachine) {
                    Image(lucide: "plus").accessibilityLabel("Add machine")
                }
            }
        }
    }

    private var columns: some View {
        HStack(spacing: 0) {
            NavigationStack { list(selectedID: shownID) }
                .frame(width: 340)
            MobileStyle.border.frame(width: 1).ignoresSafeArea()
            NavigationStack {
                if let shownID {
                    MachineRoutePage(runtime: runtime, machineID: shownID)
                } else {
                    ContentUnavailableView(
                        String(localized: "No machines yet"), lucideIcon: "server",
                        description: Text("Add a machine to see its projects, devices and processes."))
                }
            }
            .id(shownID)
        }
    }

    private var shownID: String? {
        if let selected = router.machineID, runtime.machines.contains(where: { $0.id == selected }) { return selected }
        return runtime.machines.first?.id
    }
}
