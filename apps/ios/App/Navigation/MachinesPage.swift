import RuimtePulsar
import RuimteShared
import SwiftUI

/// The page of a person without a machine yet, which offers to add one. Only the address book knows there is none, so
/// until it answered this waits, or says why it did not.
struct NoMachinesView: View {
    let runtime: AppRuntime
    let description: Text
    let add: () -> Void

    var body: some View {
        if runtime.machinesLoaded {
            ContentUnavailableView {
                Label(String(localized: "No machines yet"), lucideIcon: "server", iconSize: 48)
            } description: {
                description
            } actions: {
                Button("Add machine", action: add)
            }
        } else if let problem = runtime.problem {
            ContentUnavailableView {
                Label(String(localized: "Could not load your machines"), lucideIcon: "server", iconSize: 48)
            } description: {
                Text(verbatim: problem)
            } actions: {
                Button("Try again") { Task { await runtime.refreshMachines() } }
            }
        } else {
            MobileLoadingRow(String(localized: "Connecting to your machines"))
                .frame(maxWidth: .infinity, minHeight: 120, maxHeight: .infinity)
        }
    }
}

/// Every machine as a row, with the plans of the connected machines under them as cards. Whoever holds the page puts
/// the plus that adds a machine in its bar.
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
    @State private var forgetting: Machine?

    var body: some View {
        let sessions = runtime.machines.map { MachineItem(session: runtime.session(for: $0)) }
            .onlineFirst { $0.session.linkState == .offline }
        PageList {
            if runtime.machines.isEmpty && runtime.forgottenMachines.isEmpty {
                NoMachinesView(
                    runtime: runtime,
                    description: Text("Add a machine to see its projects, devices and processes."), add: addMachine)
            } else {
                PageGroup {
                    ForEach(sessions) { item in
                        MachineSessionRow(
                            session: item.session, selected: selectedID == item.id, counts: counts(item.id)
                        ) { open(item.id) }
                        .contextMenu {
                            Button(String(localized: "Reconnect"), lucideIcon: "refresh-cw") {
                                item.session.tryAgain()
                            }
                            Divider()
                            ForgetMachineButton { forgetting = item.session.machine }
                        }
                    }
                }
                if !runtime.forgottenMachines.isEmpty {
                    PageGroup(String(localized: "Forgotten", comment: "The machines this device does not connect to")) {
                        ForEach(runtime.forgottenMachines, id: \.id) { machine in
                            ForgottenMachineRow(machine: machine) { runtime.useAgain(machine.id) }
                        }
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
        .contentDestination(item: $limits) { target in
            MachineUsagePage(
                client: target.session.rpc, machineName: target.session.machine.name, account: target.account)
        }
        .modifier(MachineForgetting(runtime: runtime, forgetting: $forgetting))
        .navigationTitle("Machines")
        .onAppear { AppUsage.screen(.screenMachines) }
    }
}

struct ForgetMachineButton: View {
    let action: () -> Void

    var body: some View {
        Button(String(localized: "Forget on this device…"), lucideIcon: "unplug", action: action)
    }
}

/// Asks before this device forgets a machine, and does it.
struct MachineForgetting: ViewModifier {
    let runtime: AppRuntime
    @Binding var forgetting: Machine?
    var forgotten: () -> Void = {}

    func body(content: Content) -> some View {
        let name = forgetting.map { runtime.session(machineID: $0.id)?.endpoint.label ?? $0.name } ?? ""
        content.alert(
            String(localized: "Forget \(name) on this device?"), isPresented: $forgetting.isPresent(),
            presenting: forgetting
        ) { machine in
            Button("Forget", role: .destructive) {
                runtime.forgetOnThisDevice(machine.id)
                forgotten()
            }
            Button("Cancel", role: .cancel) {}
        } message: { _ in
            Text(
                "This device no longer connects to it. It stays in your account, and you can connect it again under Machines."
            )
        }
    }
}

/// A machine of the account this device does not connect to, with the way to use it again.
private struct ForgottenMachineRow: View {
    let machine: Machine
    let connect: () -> Void

    var body: some View {
        PageRow(title: machine.name, muted: true) {
            PageGlyph(icon: machine.icon?.value ?? "server", color: MobileStyle.faint)
        } trailing: {
            Button("Connect", action: connect).buttonStyle(.mobileCapsuleSmall)
        }
        .accessibilityIdentifier("machines.forgotten.\(machine.id)")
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
    let session: SharedMachineSession
    let selected: Bool
    var counts: (projects: Int, working: Int)?
    let open: () -> Void

    var body: some View {
        MachineRow(
            name: session.endpoint.label ?? session.machine.name, icon: session.icons.icon?.value,
            reach: reach, connected: session.connected, update: session.endpoint.update?.installable == true,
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
    var selected = false
    var retry: (() -> Void)?
    let open: () -> Void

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
        .cardPanel()
    }
}

/// The session and the week of an account. An account whose numbers say nothing has its state instead.
struct MachinePlanWindows: View {
    let content: MachineLimitLine.Content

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
        PlanWindowRow(name: name, used: bar.used, resetsAt: bar.resetsAt, now: .now)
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
                    .foregroundStyle(MobileMeter.color(used, below: MobileStyle.muted))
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
        let moment = Format.weekMoment(date, now: now)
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
                Capsule().fill(Self.color(value, below: MobileStyle.text))
                    .frame(width: proxy.size.width * min(max(value, 0), 1))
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

    /// `below` is the color of a window that is not close to full yet.
    static func color(_ value: Double, below: Color) -> Color {
        value >= 0.9 ? MobileStyle.statusError : value >= 0.7 ? MobileStyle.statusNeedsYou : below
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

    var body: some View {
        if let session = runtime.session(machineID: machineID) {
            MachinePage(session: session, runtime: runtime)
        }
    }
}
