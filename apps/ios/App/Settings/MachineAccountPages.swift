import RuimtePulsar
import RuimteShared
import SwiftUI

/// The accounts of one CLI on a machine, in the order Automatic picks them, with each one's plan and week. Only to
/// read: adding, naming, signing in and ordering accounts happen in Ruimte on the machine.
struct MachineAgentPage: View {
    let session: SharedMachineSession
    let model: MachineAgentsModel
    let agent: MachineAgentsModel.Agent
    @State private var opened: String?

    var body: some View {
        let lines = MachineLimits.card(session.usageWidget).lines.filter { $0.kind == agent.kind }
        PageList {
            PageGroup(String(localized: "Accounts")) {
                ForEach(agent.accounts) { account in
                    let line = lines.first { $0.accountID == account.id }
                    // A button rather than a link, which would add the list's own chevron beside the row's.
                    Button {
                        opened = account.id
                    } label: {
                        MachineAccountRow(kind: agent.kind, account: account, line: line, color: color(account))
                    }
                    .buttonStyle(.plain)
                }
            }
            if agent.accounts.count > 1 {
                PageNote(text: String(localized: "Automatic picks the first account with room left."))
            }
            if let version = agent.version {
                PageGap(height: 10)
                PageRow(title: String(localized: "Version")) {
                    EmptyView()
                } trailing: {
                    Text(verbatim: version)
                }
                .pageListLoose()
            }
        }
        .navigationTitle(agent.name)
        .navigationSubtitle(session.machine.name)
        .navigationBarTitleDisplayMode(.inline)
        .navigationDestination(item: $opened) { id in
            MachineAccountPage(session: session, model: model, kind: agent.kind, accountID: id)
        }
    }

    private func color(_ account: MachineAgentsModel.Account) -> String? {
        model.snapshot?.accounts[account.id]?.color
    }
}

/// An account in a CLI's list: its mark in its color, its name, its plan and how much of the week it used, as words
/// and as a bar.
private struct MachineAccountRow: View {
    let kind: String
    let account: MachineAgentsModel.Account
    let line: MachineLimitLine?
    let color: String?
    @ScaledMetric(relativeTo: .callout) private var height = PageMetrics.row

    private var week: MachineLimitLine.Bar? {
        if case .bars(_, let week) = line?.content { return week }
        return nil
    }

    var body: some View {
        HStack(spacing: MobileSpacing.medium) {
            ProviderMark(provider: kind, accountColor: color, size: 20)
            VStack(alignment: .leading, spacing: 2) {
                Text(verbatim: account.name).font(.callout).lineLimit(1)
                Text(verbatim: subtitle).font(.footnote).foregroundStyle(MobileStyle.muted).lineLimit(1)
                if let week { MobileMeter(value: week.used) }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .alignmentGuide(.listRowSeparatorLeading) { $0[.leading] }
            PageChevron()
        }
        .padding(.horizontal, PageMetrics.margin)
        .padding(.vertical, MobileSpacing.small)
        .frame(minHeight: height)
        .contentShape(Rectangle())
    }

    private var subtitle: String {
        guard account.state == "ready" else { return account.detail }
        let used = week.map {
            String(
                localized: "\(Int(($0.used * 100).rounded()))% this week",
                comment: "How much of its weekly limit an account used")
        }
        return [PlanName.of(line?.plan), used].compactMap { $0 }.joined(separator: " · ")
    }
}

/// One account, only to read: whether it is signed in and when that was checked, its limits and its usage this week.
struct MachineAccountPage: View {
    let session: SharedMachineSession
    let model: MachineAgentsModel
    let kind: String
    let accountID: String
    @State private var usage = false

    private var account: MachineAgentsModel.Account? {
        model.agents.first { $0.kind == kind }?.accounts.first { $0.id == accountID }
    }
    private var status: AccountStatus? { model.snapshot?.statuses.first { $0.id == accountID } }
    private var line: MachineLimitLine? {
        MachineLimits.card(session.usageWidget).lines.first { $0.kind == kind && $0.accountID == accountID }
    }
    private var provider: String { AgentDirectory.shared.name(kind) }
    private var name: String { account?.name ?? line?.name ?? accountID }

    var body: some View {
        PageList {
            PageGap()
            if account == nil, model.state.problem != nil {
                RemotePageStatus(state: model.state) { Task { await model.load() } }
                    .padding(.horizontal, PageMetrics.margin)
                    .pageListLoose()
            } else {
                PageGroup {
                    PageRow(title: signedIn.title, subtitle: signedIn.detail) {
                        if account?.state == "ready" {
                            PageGlyph(icon: "circle-check", color: MobileStyle.statusIdle)
                        } else {
                            PageGlyph(icon: "circle-dashed", color: MobileStyle.faint)
                        }
                    }
                }
            }
            if let line {
                PageGroup(String(localized: "Limits")) {
                    MachinePlanWindows(content: line.content)
                        .padding(.horizontal, PageMetrics.margin)
                        .padding(.top, 6)
                        .padding(.bottom, 10)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .pageListLoose()
                }
            }
            PageGroup {
                Button {
                    usage = true
                } label: {
                    PageRow(title: String(localized: "Usage")) {
                        EmptyView()
                    } trailing: {
                        PageChevron()
                    }
                }
                .buttonStyle(.plain)
            }
            PageNote(text: MachineAgentsPage.accountsNote(machine: session.machine.name))
        }
        .navigationTitle(name)
        .navigationSubtitle([provider, plan, session.machine.name].compactMap { $0 }.joined(separator: " · "))
        .navigationBarTitleDisplayMode(.inline)
        .navigationDestination(isPresented: $usage) {
            MachineUsagePage(client: session.rpc, machineName: session.machine.name, account: accountID)
        }
        .task {
            if account == nil { await model.load() }
        }
    }

    private var plan: String? { PlanName.of(line?.plan ?? status?.plan) }

    /// Signed in with when the machine checked it, or what keeps it from running.
    private var signedIn: (title: String, detail: String?) {
        guard account?.state == "ready" else {
            return (account?.detail ?? String(localized: "Checking"), nil)
        }
        let checked = status.map { status in
            String(
                localized:
                    "Checked \(Format.ago(milliseconds: Date.now.timeIntervalSince1970 * 1000 - status.checkedAt))",
                comment: "%@ is how long ago, such as 2 minutes ago")
        }
        return (String(localized: "Signed in"), checked)
    }
}
