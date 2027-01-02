import Foundation
import Observation
import RuimtePulsar
import RuimteShared
import RuimteTransport
import RuimteVoice
import UIKit
import WidgetKit

@MainActor @Observable
final class AppRuntime {
    var providers: [ProviderId] = []
    var account: Account? {
        didSet { CrashRedactions.remember([account?.login, account?.displayName.present].compactMap { $0 }) }
    }
    /// The machines of the account this device uses.
    var machines: [Machine] = [] {
        didSet { CrashRedactions.remember(machines.map(\.name)) }
    }
    /// The machines of the account a person forgot on this device, which it never connects to.
    private(set) var forgottenMachines: [Machine] = [] {
        didSet { CrashRedactions.remember(forgottenMachines.map(\.name)) }
    }
    /// Whether the address book answered with `machines`, which a start first takes from what this phone kept.
    private(set) var machinesLoaded = false
    var problem: String?
    var signingIn = false
    var signingOut = false
    var loading = false
    var relayOnly = false
    private(set) var key: DeviceKey?
    let client: AddressBookClient
    let sockets = BrokerSockets()
    let connections: MachineConnections
    let pairings: StatementPairings
    let lanDoors: LanDoors
    private let defaults: UserDefaults
    private let keptMachines: MachineListCache
    private let forgotten: ForgottenMachines
    private let pushAPI: PushAPI
    private let pushStore: @Sendable () throws -> SharedPushStore
    private(set) var vault: SessionVault?
    private var authentication: WebAuthentication?
    private var appleAuthentication: NativeAppleAuthentication?
    @ObservationIgnored lazy var notifications = NotificationCoordinator(
        runtime: self, defaults: defaults, store: pushStore, api: pushAPI)
    /// Voice for the whole process: one session at a time, owned by the scene that started it.
    @ObservationIgnored lazy var voice: VoiceCoordinator = {
        let connections = connections
        let voice = VoiceCoordinator(
            media: { VoiceMediaPeer() }, audio: { AudioSessionController.shared }, live: VoiceLiveActivities(),
            holdLinks: { connections.setScene(VoiceCoordinator.linkScene, foreground: $0) })
        VoiceLiveCommands.handler = { [weak voice] in voice?.perform($0) }
        return voice
    }()
    private var sessions: [String: SharedMachineSession] = [:]
    /// Whether the stored account is in, or there is none.
    private(set) var initialized = false
    /// Whether the account and its machines are still to be read, until a start ends with them or without.
    private(set) var starting = true
    /// Whether the phone has no network at all, which leaves every request waiting for one.
    private(set) var offline = false
    @ObservationIgnored private var notificationSyncTask: Task<Void, Never>?
    @ObservationIgnored private var startupTask: Task<Void, Never>?
    private var startupRevision = 0
    /// Moves with every sign-in and sign-out, so what began before one can tell.
    private(set) var sessionRevision = 0
    private(set) var connectionRevision = 0

    init(
        client: AddressBookClient = addressBook(), vault: SessionVault? = nil, defaults: UserDefaults = .standard,
        connections: MachineConnections? = nil, deviceKey: DeviceKey? = nil, pushAPI: PushAPI? = nil,
        pushStore: @escaping @Sendable () throws -> SharedPushStore = { try SharedPushStore() }
    ) {
        self.client = client
        self.vault = vault
        self.key = deviceKey
        self.defaults = defaults
        self.keptMachines = MachineListCache(defaults: defaults)
        self.forgotten = ForgottenMachines(defaults: defaults)
        self.pushAPI = pushAPI ?? PushAPI(baseURL: client.baseURL)
        self.pushStore = pushStore
        self.connections = connections ?? MachineConnections()
        self.pairings = StatementPairings(store: UserDefaultsPairingStore(defaults: defaults))
        self.lanDoors = LanDoors(defaults: defaults)
        self.connections.reachability = { [weak self] in self?.offline = !$0 }
        self.connections.networkChanged = { [sockets, lanDoors] in
            sockets.networkChanged()
            lanDoors.networkChanged()
        }
        self.connections.closedInBackground = { [sockets] in sockets.closeIdle() }
        self.connections.stayAwake = { expired in
            let task = BackgroundTaskLease(name: "Ruimte connections", expired: expired)
            return task.isGranted ? { task.end() } : nil
        }
    }

    /// The links may have stayed open behind another app, and then nothing reads again what came in meanwhile.
    func returned() {
        for session in sessions.values { session.attention.returned() }
    }

    private static func addressBook() -> AddressBookClient {
        #if DEBUG && targetEnvironment(simulator)
            if let url = PhoneRig.addressBook { return AddressBookClient(baseURL: url) }
        #endif
        return AddressBookClient()
    }

    /// The session of a machine still on the account; nil once it left.
    func session(machineID: String) -> SharedMachineSession? {
        machines.first { $0.id == machineID }.map(session(for:))
    }

    func session(for machine: Machine) -> SharedMachineSession {
        guard let current = machines.first(where: { $0.id == machine.id }) else {
            let removed = SharedMachineSession(machine: machine, runtime: self)
            removed.invalidate()
            return removed
        }
        if let existing = sessions[current.id] {
            if existing.machine.publicKey == current.publicKey && existing.machine.brokerUrl == current.brokerUrl {
                return existing
            }
            invalidateMachine(current.id, forgetPairing: existing.machine.publicKey != current.publicKey)
        }
        let session = SharedMachineSession(machine: current, runtime: self)
        sessions[machine.id] = session
        return session
    }

    func start() async {
        WatchRelay.start(for: self)
        if let startupTask {
            await startupTask.value
            return
        }
        guard !initialized, !signingOut else { return }
        starting = true
        startupRevision += 1
        let startup = startupRevision
        let operation = sessionRevision
        // Restoring account changes the root view's identity. Its canceled .task must not cancel this shared startup.
        let task = Task { [weak self] in
            guard let self else { return }
            await self.initialize(startup: startup, operation: operation)
        }
        startupTask = task
        await task.value
    }

    private func initialize(startup: Int, operation: Int) async {
        loading = true
        defer {
            if startup == startupRevision {
                startupTask = nil
                loading = false
                starting = false
                notifications.dropUnreachable()
            }
        }
        do {
            let store = KeychainStore()
            if key == nil { key = try DeviceKey.loadOrCreate(in: store) }
            // Machines added with a pairing link, which a machine no longer lets in.
            defaults.removeObject(forKey: "ruimte.ios.pairedMachines")
            if vault == nil {
                vault = SessionVault(
                    client: client, store: store,
                    signer: {
                        guard let bytes = try store.readData(account: "device-key") else { return nil }
                        return try DeviceKey(rawRepresentation: bytes)
                    })
            }
            let restored = try await restoreSession()
            try Task.checkCancellation()
            guard operation == sessionRevision else { return }
            account = restored
            if let restored { split(keptMachines.read(accountID: restored.id)) } else { keptMachines.forget() }
            initialized = true
            notifications.startActivityObservers()
            async let availableProviders = client.providers()
            if account != nil { await refreshMachines() }
            do {
                let available = try await availableProviders
                try Task.checkCancellation()
                guard operation == sessionRevision else { return }
                providers = available.compactMap(ProviderId.init(rawValue:))
                if account == nil { problem = nil }
            } catch is CancellationError {
                return
            } catch {
                // Provider discovery is optional for a restored account and must not hide its machine list.
                if operation == sessionRevision, account == nil { problem = error.localizedDescription }
            }
        } catch is CancellationError {
            return
        } catch {
            if operation == sessionRevision {
                problem = error.localizedDescription
                initialized = false
            }
        }
    }

    /// Asks again which ways to sign in there are. `start` does nothing once it ran, also when it ran for a restored
    /// account and the ways to sign in never came.
    func retryProviders() async {
        await start()
        guard key != nil, providers.isEmpty else { return }
        do {
            providers = try await client.providers().compactMap(ProviderId.init(rawValue:))
            problem = nil
        } catch {
            problem = error.localizedDescription
        }
    }

    private func restoreSession() async throws -> Account? {
        if let restored = try await vault?.restore() { return restored }
        #if DEBUG && targetEnvironment(simulator)
            if PhoneRig.addressBook != nil, let vault {
                try await PhoneRig.signIn(client: client, vault: vault, label: Self.deviceLabel)
                return try await vault.restore()
            }
        #endif
        return nil
    }

    private func cancelStartup() {
        startupRevision += 1
        startupTask?.cancel()
        startupTask = nil
        loading = false
        starting = false
    }

    func signIn(_ provider: ProviderId, window: UIWindow) async {
        guard let vault, !signingIn, !signingOut else { return }
        cancelStartup()
        sessionRevision += 1
        let operation = sessionRevision
        signingIn = true
        problem = nil
        defer {
            if operation == sessionRevision {
                signingIn = false
                authentication = nil
                appleAuthentication = nil
            }
        }
        do {
            let session: SessionView
            let label = Self.deviceLabel
            if provider == .apple {
                let authentication = NativeAppleAuthentication(anchor: window)
                appleAuthentication = authentication
                session = try await authentication.signIn(client: client, vault: vault, label: label)
            } else {
                let authentication = WebAuthentication(anchor: window)
                self.authentication = authentication
                session = try await authentication.signIn(
                    provider: provider, client: client, vault: vault, label: label)
            }
            guard operation == sessionRevision else {
                await withTaskCancellationShield {
                    await vault.discard(accessToken: session.accessToken)
                }
                return
            }
            account = session.account
            await refreshMachines()
        } catch LoginError.cancelled {
            return
        } catch {
            if operation == sessionRevision { problem = error.localizedDescription }
        }
    }

    func cancelSignIn() {
        authentication?.cancel()
        appleAuthentication?.cancel()
        authentication = nil
        appleAuthentication = nil
        if signingIn {
            sessionRevision += 1
            signingIn = false
        }
    }

    /// The account says nothing when a machine joins it, so a page that waits for one reads the list again while it
    /// shows.
    func lookForMachines() async {
        while !Task.isCancelled {
            try? await Task.sleep(for: .seconds(4))
            guard !Task.isCancelled else { return }
            await refreshMachines()
        }
    }

    func refreshMachines() async {
        let operation = sessionRevision
        do {
            let token = try await vault?.accessToken()
            guard operation == sessionRevision else { return }
            guard let token else {
                account = nil
                machinesLoaded = false
                applyMachines([])
                scheduleNotificationSync()
                problem = nil
                return
            }
            let result = try await client.listMachines(accessToken: token)
            guard operation == sessionRevision else { return }
            applyMachineList(result)
            scheduleNotificationSync()
            problem = nil
        } catch is CancellationError {
            return
        } catch {
            if operation == sessionRevision { problem = error.localizedDescription }
        }
    }

    private func scheduleNotificationSync() {
        notificationSyncTask?.cancel()
        notificationSyncTask = Task { [weak self] in await self?.notifications.synchronize() }
    }

    func applyMachineList(_ result: MachineListResult) {
        let removed = Set(result.removedMachineIds ?? [])
        for id in removed { invalidateMachine(id, forgetPairing: true) }
        let listed = result.machines.filter { !removed.contains($0.id) }
        forgotten.keep(Set(listed.map(\.id)))
        applyMachines(listed)
        machinesLoaded = true
    }

    /// Drops a machine that left the account.
    func forgetMachine(_ id: String) {
        invalidateMachine(id, forgetPairing: true)
        forgotten.remove(id)
        machines.removeAll { $0.id == id }
        forgottenMachines.removeAll { $0.id == id }
        keepMachines()
    }

    /// As the desktop's Forget on this device: the machine stays on the account, and this device no longer connects to
    /// it. Its pairing and what was not saved yet stay for when a person uses it again.
    func forgetOnThisDevice(_ id: String) {
        guard let index = machines.firstIndex(where: { $0.id == id }) else { return }
        forgotten.insert(id)
        forgottenMachines.append(machines.remove(at: index))
        keepMachines()
        scheduleNotificationSync()
        guard let session = sessions[id], session.connected else {
            invalidateMachine(id, forgetPairing: false)
            return
        }
        // The link closes only after the machine heard to send no more notifications here.
        Task {
            await notifications.unsubscribe(session)
            guard forgotten.ids.contains(id) else { return }
            invalidateMachine(id, forgetPairing: false)
        }
    }

    func useAgain(_ id: String) {
        guard let index = forgottenMachines.firstIndex(where: { $0.id == id }) else { return }
        forgotten.remove(id)
        machines.append(forgottenMachines.remove(at: index))
        keepMachines()
        scheduleNotificationSync()
    }

    /// As the desktop's Remove from account: the account forgets the machine, and so does this phone. A machine the
    /// account no longer has counts as removed.
    func removeFromAccount(_ id: String) async throws {
        guard let token = try await vault?.accessToken() else {
            throw AddressBookRequestError(
                code: "unauthorized", status: 401, message: String(localized: "Sign in again to remove this machine."))
        }
        do {
            try await client.deleteMachine(accessToken: token, machineID: id)
        } catch let error as AddressBookRequestError where error.code == "not-found" {}
        forgetMachine(id)
        await refreshMachines()
    }

    private func applyMachines(_ next: [Machine]) {
        let byID = Dictionary(uniqueKeysWithValues: next.map { ($0.id, $0) })
        let previous = Dictionary(
            (machines + forgottenMachines + sessions.values.map(\.machine)).map { ($0.id, $0) },
            uniquingKeysWith: { first, _ in first })
        for (id, old) in previous {
            guard let replacement = byID[id] else {
                invalidateMachine(id, forgetPairing: true)
                continue
            }
            if old.publicKey != replacement.publicKey || old.brokerUrl != replacement.brokerUrl {
                invalidateMachine(id, forgetPairing: old.publicKey != replacement.publicKey)
            }
        }
        split(next)
        keepMachines()
    }

    /// Takes the machines of the account apart into the ones this device uses and the ones a person forgot on it.
    private func split(_ all: [Machine]) {
        let ids = forgotten.ids
        machines = all.filter { !ids.contains($0.id) }
        forgottenMachines = all.filter { ids.contains($0.id) }
    }

    /// Tells everything this phone keeps by machine which ones there are.
    private func keepMachines() {
        if let account {
            keptMachines.write(machines + forgottenMachines, accountID: account.id)
        } else {
            keptMachines.forget()
        }
        AppUsage.keep(machineIDs: Set(machines.map(\.id)))
        UsageWidgetStore.setMachines(machines.map { UsageWidgetMachine(id: $0.id, name: $0.name) })
        NeedsYouWidgetStore.keep(machineIDs: Set(machines.map(\.id)))
        ProjectWidgetStore.keep(machineIDs: Set(machines.map(\.id)))
        ChatTargetStore.keep(machineIDs: Set(machines.map(\.id)))
        ShareStore()?.keep(machineIDs: Set(machines.map(\.id)))
        WidgetCenter.shared.reloadAllTimelines()
    }

    /// For a background refresh, which has no scene of its own to let connections open.
    func refreshUsageWidgets() async {
        await start()
        let scene = "usage-widget-refresh"
        connections.setScene(scene, foreground: true)
        defer { connections.setScene(scene, foreground: false) }
        await withTaskGroup(of: Void.self) { group in
            for machine in machines {
                let held = self.session(for: machine)
                group.addTask { await held.refreshUsageWidget() }
            }
        }
    }

    private func invalidateMachine(_ id: String, forgetPairing: Bool) {
        connectionRevision += 1
        sessions.removeValue(forKey: id)?.invalidate()
        connections.forget(machineID: id)
        connections.forget(machineID: ConnectionProbe.connectionKey(id))
        if forgetPairing {
            pairings.forget(machineID: id)
            lanDoors.forget(machineID: id)
            UnsavedWork.shared.forget(machineID: id)
        }
    }

    /// How the account names this device's session and its access to a machine, and a machine its Home.
    static var deviceLabel: String { "Ruimte on \(UIDevice.current.model)" }

    /// The broker a machine announces, which a phone reaches only over `wss`.
    static func broker(of machine: Machine) -> URL? {
        machine.brokerUrl.flatMap(URL.init(string:)).flatMap { $0.scheme == "wss" ? $0 : nil }
    }

    /// Whether an attempt has any way to signal the machine: its broker, or the door on its local network.
    func reachable(_ machine: Machine) -> Bool {
        Self.broker(of: machine) != nil
            || lanDoors.door(machineID: machine.id, machineKey: machine.publicKey, hasBroker: false) != nil
    }

    /// One attempt at a machine, its doors on the local network raced against its broker.
    func openLink(to machine: Machine, key: DeviceKey, relayOnly: Bool = false, events: LinkEvents) throws
        -> any MachineLink
    {
        let broker = Self.broker(of: machine)
        // A relay-only test needs TURN, which only the broker hands out.
        let lan =
            relayOnly
            ? nil : lanDoors.door(machineID: machine.id, machineKey: machine.publicKey, hasBroker: broker != nil)
        let identity = PairingIdentity(machineID: machine.id, machineKey: machine.publicKey, clientKey: key.publicKey)
        return try pairings.open(
            identity: identity,
            requestAccess: { [weak self] in
                guard let self, let token = try await vault?.accessToken() else {
                    throw TransportFailure.invalid(String(localized: "Sign in to connect to this machine."))
                }
                let access = try await client.signalAccess(
                    accessToken: token, machineID: machine.id, key: key, label: Self.deviceLabel)
                return try JSONValue.decode(JSONEncoder().encode(access))
            }, events: events,
            makeLink: { [lanDoors, sockets] access, authenticatedEvents in
                try NativeWebRTCLink(
                    signaling: MachineSignaling(
                        machineID: machine.id, machineKey: machine.publicKey, signer: key, lan: lan, brokerURL: broker,
                        sockets: sockets),
                    iceServers: [.object(["urls": .string("stun:stun.cloudflare.com:3478")])], relayOnly: relayOnly,
                    onCellular: { [weak connections] in connections?.usesCellular == true }, access: access,
                    events: authenticatedEvents,
                    attemptFailed: { route in
                        if route == .localNetwork {
                            lanDoors.skip(machineID: machine.id)
                        } else {
                            lanDoors.unskip(machineID: machine.id)
                        }
                    })
            })
    }

    /// After a deletion the account's sessions and push devices are gone already; signing out forgets them here.
    func signOut(accountDeleted: Bool = false) async {
        guard !signingOut else { return }
        signingOut = true
        defer { signingOut = false }
        cancelStartup()
        cancelSignIn()
        sessionRevision += 1
        let operation = sessionRevision
        notificationSyncTask?.cancel()
        notificationSyncTask = nil
        await notifications.disable(accountDeleted: accountDeleted)
        for id in Set((machines + forgottenMachines).map(\.id)).union(sessions.keys) {
            invalidateMachine(id, forgetPairing: true)
        }
        sessions.removeAll()
        connections.disconnectAll()
        account = nil
        split([])
        machinesLoaded = false
        keepMachines()
        problem = nil
        do {
            try await vault?.signOut()
        } catch {
            if operation == sessionRevision { problem = error.localizedDescription }
        }
    }
}
