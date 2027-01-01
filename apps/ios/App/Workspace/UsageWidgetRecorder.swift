import Foundation
import Observation
import RuimtePulsar
import RuimteShared
import RuimteTransport
import WidgetKit

/// The machine's accounts as the limit rows know them: not asked yet, the list it gave, or a list it could not give,
/// which says nothing about which accounts are there.
enum UsageAccounts: Equatable {
    case unknown
    case loaded(ProviderAccountList)
    case failed
}

/// Keeps the usage widgets' snapshot of one machine current while the app holds a connection to it. The machines list
/// draws its limits from the same reading, with the machine's accounts beside it.
@MainActor @Observable
final class UsageWidgetRecorder {
    private static let costLifetime: TimeInterval = 5 * 60
    /// The limits per account as last read, also from an earlier launch while the machine is away.
    private(set) var providers: [UsageWidgetSnapshot.Provider]
    /// The `usage.limits` reading as it came, newest first: an event is taken at once, also while a load still waits on
    /// the day's cost. Held for this connection only; the widgets keep their snapshot.
    private(set) var limits: UsageLimits?
    private(set) var accounts: UsageAccounts = .unknown
    @ObservationIgnored private let machineID: String
    @ObservationIgnored private let client: any MachineRequesting
    // Holds the events and the link only; the reading below keeps its own tasks, since an event can hand it limits.
    @ObservationIgnored private lazy var live = LiveResource(
        client: client,
        events: [
            .apply(.usageLimitsChanged, as: UsageLimits.self) { [weak self] limits in
                guard let self else { return }
                take(limits)
                if running == nil { begin(limits: limits) } else { pending = limits }
            },
            .apply(.accountsChanged, as: AccountsSnapshot.self) { [weak self] snapshot in
                guard let self else { return }
                accountsRevision += 1
                accounts = .loaded(ProviderAccountList(snapshot))
            },
        ],
        connection: { [weak self] connected in
            guard let self else { return }
            if connected {
                begin()
                listAccounts()
            } else {
                cancel()
            }
        })
    @ObservationIgnored private var running: Task<Void, Never>?
    @ObservationIgnored private var revision = 0
    /// Limits that came while a load ran, which the snapshot takes once that load is done.
    @ObservationIgnored private var pending: UsageLimits?
    /// Counts every reading of the limits and of the accounts taken, so an answer asked for before a newer event leaves
    /// that event standing.
    @ObservationIgnored private var limitsRevision = 0
    @ObservationIgnored private var accountsRevision = 0
    @ObservationIgnored private var listing: Task<Void, Never>?

    init(machineID: String, client: any MachineRequesting) {
        self.machineID = machineID
        self.client = client
        providers = UsageWidgetStore.snapshot(machineID: machineID)?.providers ?? []
    }

    func start() { live.start() }

    func stop() {
        cancel()
        live.stop()
        limits = nil
        accounts = .unknown
    }

    func refresh() async { await begin().value }

    @discardableResult private func begin(limits: UsageLimits? = nil) -> Task<Void, Never> {
        if let running { return running }
        revision += 1
        let operation = revision
        let task = Task { [weak self] in
            await self?.load(limits: limits)
            guard let self, revision == operation else { return }
            running = nil
            if let next = pending {
                pending = nil
                begin(limits: next)
            }
        }
        running = task
        return task
    }

    private func cancel() {
        revision += 1
        running?.cancel()
        running = nil
        pending = nil
        listing?.cancel()
        listing = nil
    }

    private func take(_ limits: UsageLimits) {
        limitsRevision += 1
        self.limits = limits
    }

    /// The accounts once per connection; after that `accounts.changed` keeps them, also while this answer is on its
    /// way.
    private func listAccounts() {
        listing?.cancel()
        let seen = accountsRevision
        listing = Task { [weak self] in
            guard let client = self?.client else { return }
            let next: UsageAccounts
            do {
                next = .loaded(
                    ProviderAccountList(try await client.request(.accountsList).decoded(as: AccountsSnapshot.self)))
            } catch {
                next = .failed
            }
            guard !Task.isCancelled, let self, accountsRevision == seen else { return }
            accounts = next
        }
    }

    private func load(limits known: UsageLimits?) async {
        var limits: UsageLimits
        if let known {
            limits = known
        } else {
            let seen = limitsRevision
            do {
                limits = try await client.request(.usageLimits).decoded(as: UsageLimits.self)
            } catch {
                // An unreachable machine leaves its last snapshot standing; that is what the widget shows offline.
                return
            }
            guard !Task.isCancelled else { return }
            if limitsRevision == seen { take(limits) } else if let newer = self.limits { limits = newer }
        }
        let now = Date.now
        var snapshot = UsageWidgetStore.snapshot(machineID: machineID) ?? UsageWidgetSnapshot()
        // A CLI that is not installed has nothing for a widget to show or to be set to.
        let installed = UsageLimits(providers: limits.providers.filter { $0.unavailable?.reason != .notInstalled })
        snapshot.providers = Self.providers(installed).filter { AgentDirectory.shared.offers($0.kind) }
        snapshot.updatedAt = now
        providers = snapshot.providers
        if known == nil || snapshot.cost.map({ now.timeIntervalSince($0.fetchedAt) > Self.costLifetime }) ?? true {
            let day = UsageWidgetSnapshot.day(of: now)
            let payload = JSONValue.object([
                "from": .string(day), "to": .string(day), "resolution": .string("day"),
                "timeZone": .string(TimeZone.current.identifier),
            ])
            if let summary = try? await client.request(.usageSummary, payload: payload)
                .decoded(as: UsageSummary.self)
            {
                let byProvider = Dictionary(
                    summary.models.map { ($0.provider, $0.costUsd ?? 0) }, uniquingKeysWith: +)
                snapshot.cost = UsageWidgetSnapshot.Cost(
                    day: day, usd: summary.models.reduce(0) { $0 + ($1.costUsd ?? 0) }, usdByProvider: byProvider,
                    usdByAccount: await costByAccount(snapshot, payload: payload),
                    rate: summary.rate.flatMap { try? JSONValue(encoding: $0) }, fetchedAt: now)
            }
        }
        guard !Task.isCancelled else { return }
        UsageWidgetStore.save(snapshot, machineID: machineID)
        WidgetCenter.shared.reloadAllTimelines()
    }

    /// Only a CLI with several accounts needs the cost split per account, which a second summary asks for; the first
    /// keeps the machine's total, which also counts the accounts that are gone.
    private func costByAccount(_ snapshot: UsageWidgetSnapshot, payload: JSONValue) async -> [String: Double]? {
        guard snapshot.providers.contains(where: { snapshot.accountCount($0.kind) > 1 }) else { return nil }
        let ids = snapshot.providers.compactMap(\.account?.id)
        let split = payload.setting("accounts", .array(ids.map(JSONValue.string)))
        guard
            let summary = try? await client.request(.usageSummary, payload: split).decoded(as: UsageSummary.self)
        else { return nil }
        let models = summary.models.filter { $0.account != nil }
        // A machine that ignores the filter folds every account into one, which says nothing per account.
        guard !models.isEmpty || summary.models.isEmpty else { return nil }
        return Dictionary(models.map { ($0.account ?? "", $0.costUsd ?? 0) }, uniquingKeysWith: +)
    }

    static func providers(_ limits: UsageLimits) -> [UsageWidgetSnapshot.Provider] {
        limits.providers.map { provider in
            UsageWidgetSnapshot.Provider(
                kind: provider.kind,
                account: provider.account.map {
                    UsageWidgetSnapshot.Account(id: $0.id, label: $0.label, color: $0.color)
                },
                windows: provider.windows.map { window in
                    UsageWidgetSnapshot.Window(
                        kind: window.kind.rawValue, label: window.label, used: window.used,
                        resetsAt: window.resetsAt.map { Date(timeIntervalSince1970: Double($0) / 1000) })
                })
        }
    }
}
