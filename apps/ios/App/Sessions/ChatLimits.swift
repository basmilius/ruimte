import Foundation
import RuimtePulsar
import RuimteShared
import RuimteTransport
import SwiftUI

/// What a chat that stopped on a limit says about it, read from its info alone.
struct ChatLimitView: Equatable {
    let title: String
    /// When it goes on, or what a person can do; nil when the CLI named no time and nothing is owed.
    let detail: String?
}

/// The limit wording of the desktop client, `limit.*` in `@adecore/agents-react/locales/en/agent-chat`,
/// kept in step with it by hand.
enum ChatLimits {
    /// Nil while the last turn stopped on nothing, or a turn runs. `moment` writes a time a limit names.
    static func view(info: ChatInfo?, now: Date, moment: (Double) -> String) -> ChatLimitView? {
        guard let info, let limit = info.limit, info.activeTurnId == nil else { return nil }
        return view(kind: limit.kind, resetsAt: limit.resetsAt, resumeAt: info.resumeAt, now: now, moment: moment)
    }

    static func view(
        kind: ChatInfoLimitKind, resetsAt: Double?, resumeAt: Double?, now: Date, moment: (Double) -> String
    ) -> ChatLimitView {
        let resumes = resumeAt.map(moment)
        if kind == .overload {
            return ChatLimitView(
                title: String(localized: "Model overloaded"),
                detail: resumes.map { String(localized: "Retries at \($0).") }
                    ?? String(localized: "Send a message to try again."))
        }
        // A kind of a newer machine says only that the turn stopped, never which limit it was.
        guard kind == .usage else {
            return ChatLimitView(title: String(localized: "Stopped on a limit"), detail: nil)
        }
        let resets = resetsAt.map { at in
            Date(timeIntervalSince1970: at / 1000) <= now
                ? String(localized: "The limit has reset. Send a message to continue.")
                : String(localized: "The limit resets at \(moment(at)).")
        }
        return ChatLimitView(
            title: String(localized: "Stopped on a usage limit"),
            detail: resumes.map { String(localized: "Resumes at \($0).") } ?? resets)
    }

    static func moment(_ milliseconds: Double, now: Date = .now) -> String {
        Format.moment(Date(timeIntervalSince1970: milliseconds / 1000), now: now)
    }

    /// With a choice of accounts the line names the one that ran into the limit.
    static func detail(_ view: ChatLimitView, account: String?) -> String? {
        guard let account else { return view.detail }
        return view.detail.map { "\(account) · \($0)" } ?? account
    }

    /// The chat's own "Resume at reset". It only counts while the machine allows it, so with the machine's switch off
    /// it stands off and cannot be turned; absent, it follows the machine.
    static func resumeSwitch(info: ChatInfo?, machineAllows: Bool) -> (on: Bool, enabled: Bool) {
        (machineAllows && info?.resumeAtReset != false, machineAllows)
    }

    /// How a session window reads in the account choice: "45% used · resets 14:00".
    static func sessionLine(_ window: AccountSessionWindow, now: Date = .now) -> String {
        let used = String(localized: "\(Int((window.used * 100).rounded()))% used")
        guard let resetsAt = window.resetsAt else { return used }
        return String(localized: "\(used) · resets \(moment(resetsAt, now: now))")
    }
}

extension ChatModel {
    var provider: String { info?.provider ?? "" }
    var accountID: String { info?.account ?? provider }

    /// The account the chat runs under, while its CLI has a choice of accounts.
    var accountChoice: ProviderAccountEntry? {
        guard let accounts, accounts.hasChoice(provider) else { return nil }
        return accounts.entries.first { $0.kind == provider && $0.id == accountID }
    }

    /// What tints the provider's mark, as on the desktop: the account's own color, else its CLI's while the CLI has a
    /// choice of accounts. A sole account without a color keeps the mark as it is.
    var accountTint: Color? {
        let entry = accounts?.entries.first { $0.kind == provider && $0.id == accountID }
        if let color = RuimteColors.nodeAccent(entry?.color) { return color }
        return accountChoice == nil ? nil : ProviderMark.brand(provider)
    }

    /// Only before the chat spoke, as on the desktop: the next turn then starts a new CLI under the account picked.
    var accountSwitchable: Bool {
        !(info.map(ProviderAccountList.chatStarted) ?? false)
    }

    var accountName: String? {
        guard let accounts, accounts.hasChoice(provider) else { return nil }
        return accountChoice?.name(provider: usageProviderName(provider)) ?? accountID
    }

    /// Another account of the chat's CLI with room left, offered once the last turn stopped on a usage limit.
    var continueTarget: ProviderAccountEntry? {
        continueTargets.first
    }

    var continueTargets: [ProviderAccountEntry] {
        guard info?.limit?.kind == .usage, info?.activeTurnId == nil, let accounts,
            accounts.hasChoice(provider)
        else { return [] }
        return accounts.continueTargets(provider, current: info?.account, limits: limits)
    }

    /// Reads the plan windows once something shows them. A machine reads an account other than a CLI's default one only
    /// while it is in use, so `unread` asks for the other accounts too, at most every five minutes per machine.
    func readLimits(unread: Bool = false, now: Date = .now) async {
        guard connected else { return }
        if let snapshot = try? await client.request(.usageLimits).decoded(as: UsageLimits.self) {
            limits = snapshot
        }
        guard unread, let accounts, accounts.hasChoice(provider),
            accounts.hasUnreadAccount(provider, current: info?.account, limits: limits),
            ChatLimitRefreshes.shared.allow(machineID, now: now)
        else { return }
        if let snapshot = try? await client.request(.usageRefreshLimits).decoded(as: UsageLimits.self) {
            limits = snapshot
        }
    }

    /// Goes on after the limited turn under another account. Answers the fork to open when the machine went on in one,
    /// and nil when the chat itself went on or the request failed.
    func continueOn(_ account: ProviderAccountEntry) async -> String? {
        guard connected, !continuing else { return nil }
        continuing = true
        defer { continuing = false }
        do {
            let result = try await client.request(
                .chatContinueOn, payload: target(["account": .string(account.id)]))
            error = nil
            return result["fork"]?["nodeId"]?.stringValue
        } catch {
            let name = account.name(provider: usageProviderName(provider))
            self.error = String(localized: "Could not continue on \(name). \(error.localizedDescription)")
            return nil
        }
    }

    func setResumeAtReset(_ on: Bool) async {
        await perform(.chatConfigure, ["resumeAtReset": .bool(on)])
    }

    /// From the next turn on. On a machine without an order of accounts it is also the default for new agents of this
    /// CLI there, as a model pick is; one with an order starts where that order says.
    func chooseAccount(_ id: String) {
        let provider = provider
        let ordered = client.machineAnswers(.accountsReorder)
        Task {
            if await configure(["account": .string(id)]), !ordered {
                ChatPreferences.shared.rememberAccount(id, provider: provider, machineID: machineID)
            }
        }
    }
}

/// Asking for the plan of an account nobody uses starts its CLI, so it is asked at most this often per machine.
@MainActor final class ChatLimitRefreshes {
    static let shared = ChatLimitRefreshes()
    static let interval: TimeInterval = 5 * 60
    private var last: [String: Date] = [:]

    func allow(_ machineID: String, now: Date) -> Bool {
        if let previous = last[machineID], now.timeIntervalSince(previous) < Self.interval { return false }
        last[machineID] = now
        return true
    }
}

/// A card over the composer while the last turn stopped on a limit: what stopped it, when it goes on, its own Resume
/// at reset, and another account to go on under when one has room.
struct ChatLimitBanner: View {
    let model: ChatModel
    /// The machine's own `resumeAtReset`, which the chat's switch only counts under.
    let resumeAllowed: Bool
    let openFork: (String) -> Void

    private struct Reading: Equatable {
        let connected: Bool
        let provider: String
        let account: String
        let limit: ChatInfoLimit?
        let accounts: ProviderAccountList?
    }

    var body: some View {
        TimelineView(.everyMinute) { context in
            let limit = ChatLimits.view(
                info: model.info, now: context.date, moment: { ChatLimits.moment($0, now: context.date) })
            if let view = limit {
                VStack(alignment: .leading, spacing: 10) {
                    VStack(alignment: .leading, spacing: 4) {
                        HStack(spacing: 8) {
                            Image(lucide: "hourglass", size: 15).foregroundStyle(MobileStyle.statusNeedsYou)
                                .accessibilityHidden(true)
                            Text(view.title).font(.subheadline.weight(.semibold)).foregroundStyle(MobileStyle.text)
                                .accessibilityAddTraits(.isHeader)
                        }
                        if let detail = ChatLimits.detail(view, account: model.accountName) {
                            Text(detail).font(.footnote).foregroundStyle(MobileStyle.muted).monospacedDigit()
                        }
                    }
                    resumeToggle
                    if let target = model.continueTarget {
                        Rectangle().fill(MobileStyle.text.opacity(0.08)).frame(height: 1)
                        continueRow(target, now: context.date)
                    }
                }
                .chatDockCard(vertical: 12)
                .accessibilityElement(children: .contain)
                .task(
                    id: Reading(
                        connected: model.connected, provider: model.provider, account: model.accountID,
                        limit: model.info?.limit, accounts: model.accounts)
                ) {
                    if model.info?.limit?.kind == .usage && model.accounts?.hasChoice(model.provider) == true {
                        await model.readLimits(unread: true)
                    }
                }
            }
        }
    }

    private var resumeToggle: some View {
        let state = ChatLimits.resumeSwitch(info: model.info, machineAllows: resumeAllowed)
        return VStack(alignment: .leading, spacing: 2) {
            Toggle(
                "Resume at reset",
                isOn: Binding(get: { state.on }, set: { on in Task { await model.setResumeAtReset(on) } })
            )
            .font(.subheadline)
            .disabled(!state.enabled || !model.connected)
            if !state.enabled {
                Text("Turned off for this machine. Turn it on there, under Settings, Agents.")
                    .font(.caption).foregroundStyle(MobileStyle.muted)
            }
        }
    }

    /// The account with the most room, its window as the account choice reads it, and the way over to it.
    private func continueRow(_ target: ProviderAccountEntry, now: Date) -> some View {
        let name = target.name(provider: usageProviderName(model.provider))
        let window = ProviderAccountList.sessionWindow(model.limits, account: target.id)
        return HStack(spacing: 10) {
            AccountDot(color: target.color)
            VStack(alignment: .leading, spacing: 1) {
                Text(name).font(.subheadline).lineLimit(1)
                if let window {
                    Text(ChatLimits.sessionLine(window, now: now))
                        .font(.caption).monospacedDigit()
                        .foregroundStyle(MobileMeter.color(window.used, below: MobileStyle.muted))
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            Button {
                Task {
                    if let fork = await model.continueOn(target) { openFork(fork) }
                }
            } label: {
                Text("Continue on")
            }
            .buttonStyle(.mobileCapsuleSmallProminent)
            .disabled(model.continuing || !model.connected)
            .accessibilityLabel("Continue on \(name)")
            .accessibilityHint(
                "Resends the turn on \(name), the account with the most room left.")
            if model.continueTargets.count > 1 {
                Menu {
                    ForEach(model.continueTargets) { account in
                        Button {
                            Task {
                                if let fork = await model.continueOn(account) { openFork(fork) }
                            }
                        } label: {
                            let name = account.name(provider: usageProviderName(model.provider))
                            Text(name)
                            if let window = ProviderAccountList.sessionWindow(model.limits, account: account.id) {
                                Text(ChatLimits.sessionLine(window, now: now))
                            }
                        }
                    }
                } label: {
                    Image(lucide: "chevron-down", size: 16).frame(width: 44, height: 44)
                }
                .disabled(model.continuing || !model.connected)
                .accessibilityLabel("Choose account")
            }
        }
    }
}
