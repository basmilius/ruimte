import Foundation
import Observation
import RuimtePulsar
import RuimteShared
import RuimteTransport

@MainActor @Observable
final class SharedMachineSession {
    let machine: Machine
    private(set) var connected = false
    private(set) var generation = 0
    private(set) var failedAttempts = 0
    private(set) var problem: String?
    private(set) var route: LinkRoute?
    private var lease: MachineLease?
    /// The pick of account each new link tells the machine, and again whenever the pick changes.
    @ObservationIgnored private lazy var preferences = LiveResource(
        client: rpc,
        read: { [weak self] in
            guard let self else { return }
            ChatPreferences.shared.send(to: rpc, machineID: machine.id)
        })
    @ObservationIgnored private var stopPreferenceChanges: (() -> Void)?
    private var references = 0
    private var invalidated = false
    /// Moves whenever the link goes away. `hold` reports a connected link before it returns the lease, so `opened`
    /// runs a turn later, and a close in between must not leave a dead link marked connected.
    @ObservationIgnored private var linkEpoch = 0
    private struct ChatEntry {
        let model: ChatModel
        var viewers: Int
        var expiry: Task<Void, Never>?
    }
    @ObservationIgnored private var chats: [String: ChatEntry] = [:]
    @ObservationIgnored private lazy var projectSubscriptions = ProjectSubscriptions { [weak self] type, payload in
        guard let self else { throw CancellationError() }
        return try await self.rpc.request(type, payload: payload)
    }
    private weak var runtime: AppRuntime?
    @ObservationIgnored lazy var attention = AttentionStore(client: rpc)
    @ObservationIgnored lazy var alerts = ProcessAlertStore(client: rpc)
    @ObservationIgnored lazy var tasks = TaskStore(client: rpc)
    @ObservationIgnored lazy var plans = PlanStore(client: rpc)
    @ObservationIgnored lazy var proposals = ProposalStore(client: rpc)
    @ObservationIgnored lazy var computer = ComputerStore(client: rpc)
    @ObservationIgnored lazy var browsers = BrowserRunStore(
        client: rpc, streamingAllowed: { [weak self] in self?.endpoint.streamingAllowed ?? true })
    @ObservationIgnored lazy var drafts = DraftSync(client: rpc, machineID: machine.id)
    @ObservationIgnored lazy var icons = MachineIconState(client: rpc, fallback: machine.icon)
    @ObservationIgnored lazy var skills = RuimteSkillStore(client: rpc)
    @ObservationIgnored lazy var designAgents = DesignAgentFolders(client: rpc)
    @ObservationIgnored lazy var endpoint = MachineEndpoint(
        client: rpc, machineID: machine.id,
        learnedLan: { [weak self] door in
            guard let self else { return }
            runtime?.lanDoors.remember(door, machineID: machine.id, machineKey: machine.publicKey)
        },
        heardUsage: { [machine] on in AppUsage.heard(machineID: machine.id, usageStats: on) })
    @ObservationIgnored lazy var usageWidget = UsageWidgetRecorder(machineID: machine.id, client: rpc)
    @ObservationIgnored lazy var snoozes = MachineSnoozes(machineID: machine.id, client: rpc)
    @ObservationIgnored lazy var rpc = MachineClient(send: { [weak self] text in
        guard let lease = self?.lease else {
            throw TransportFailure.invalid(String(localized: "This machine is not connected."))
        }
        try lease.send(text)
    })

    init(machine: Machine, runtime: AppRuntime) {
        self.machine = machine
        self.runtime = runtime
    }

    func retain() {
        guard !invalidated else { return }
        references += 1
        guard lease == nil, let runtime, let key = runtime.key else { return }
        guard runtime.reachable(machine) else {
            problem = String(localized: "This machine cannot be reached through your account.")
            return
        }
        let events = LinkEvents(
            opened: { [weak self] in
                guard let epoch = self?.linkEpoch else { return }
                self?.rpc.linkOpened()
                Task { @MainActor [weak self] in
                    guard let self, lease != nil, linkEpoch == epoch else { return }
                    connected = true
                    failedAttempts = 0
                    problem = nil
                    generation += 1
                    rpc.connected()
                }
            }, message: { [weak self] text in self?.rpc.receiveInOrder(text) },
            binary: { [weak self] frame in self?.rpc.receiveBinaryInOrder(frame) },
            closed: { [weak self] error in
                guard let self else { return }
                linkEpoch += 1
                if error != nil || !connected { failedAttempts += 1 }
                connected = false
                route = nil
                problem = error?.localizedDescription
                discardIdleChats()
                rpc.disconnected(error: error)
            },
            route: { [weak self] in
                self?.route = $0
                self?.rpc.setRoute($0)
            }, features: { [weak self] in self?.rpc.setFeatures($0) },
            progress: { [weak self] in self?.rpc.heard() })
        lease = runtime.connections.hold(
            machineID: machine.id,
            open: { [weak runtime, machine] events in
                guard let runtime else { throw CancellationError() }
                return try runtime.openLink(to: machine, key: key, events: events)
            }, events: events)
        attention.onRead = { [weak self] nodeID, through in
            guard let self else { return }
            await self.runtime?.notifications.applyRead(machineID: self.machine.id, nodeID: nodeID, through: through)
        }
        attention.onUnread = { [weak self] nodeIDs in
            guard let self else { return }
            await self.runtime?.notifications.retainUnread(machineID: self.machine.id, nodeIDs: nodeIDs)
        }
        attention.start()
        alerts.start()
        snoozes.start()
        tasks.start()
        plans.start()
        proposals.start()
        computer.start()
        browsers.start()
        drafts.start()
        icons.start()
        skills.start()
        endpoint.start()
        usageWidget.start()
        startPreferences()
    }

    private func startPreferences() {
        guard !preferences.isStarted else { return }
        preferences.start()
        stopPreferenceChanges = ChatPreferences.shared.observe { [weak self] in
            guard let self, rpc.isConnected else { return }
            ChatPreferences.shared.send(to: rpc, machineID: machine.id)
        }
    }

    private func stopPreferences() {
        preferences.stop()
        stopPreferenceChanges?()
        stopPreferenceChanges = nil
    }

    func release() {
        references = max(0, references - 1)
        guard references == 0 else { return }
        stopServices()
        lease?.release()
        lease = nil
        linkEpoch += 1
        connected = false
        rpc.disconnected(error: nil)
    }

    private func stopServices() {
        clearChats()
        attention.stop()
        alerts.stop()
        snoozes.stop()
        tasks.stop()
        plans.stop()
        proposals.stop()
        computer.stop()
        browsers.stop()
        drafts.stop()
        icons.stop()
        skills.stop()
        endpoint.stop()
        usageWidget.stop()
        stopPreferences()
    }

    func retainProject(_ id: String) { projectSubscriptions.retain(id) }

    func retainChat(_ fallback: ChatModel) -> ChatModel {
        let id = fallback.chatID
        var entry = chats[id] ?? ChatEntry(model: fallback, viewers: 0)
        entry.expiry?.cancel()
        entry.expiry = nil
        entry.viewers += 1
        chats[id] = entry
        entry.model.start()
        return entry.model
    }

    /// The chat a screen has open now, or had a moment ago.
    func openChat(_ id: String) -> ChatModel? { chats[id]?.model }

    func releaseChat(_ model: ChatModel) {
        let id = model.chatID
        guard var entry = chats[id], entry.model === model else {
            model.stop()
            return
        }
        entry.viewers = max(0, entry.viewers - 1)
        chats[id] = entry
        guard entry.viewers == 0 else { return }
        // Keep just the last hidden chat live; its events prevent a stale snapshot on quick return.
        discardIdleChats(except: connected ? id : nil)
        guard connected else { return }
        entry.expiry = Task { [weak self] in
            do { try await Task.sleep(for: .seconds(30)) } catch { return }
            self?.removeChat(id)
        }
        chats[id] = entry
    }

    func hasLiveChat(_ id: String) -> Bool {
        guard connected, let model = chats[id]?.model else { return false }
        return model.connected && !model.loading && model.info != nil && model.error == nil
    }

    private func discardIdleChats(except retainedID: String? = nil) {
        for (id, entry) in chats where entry.viewers == 0 && id != retainedID { removeChat(id) }
    }

    func removeChat(_ id: String) {
        guard let entry = chats.removeValue(forKey: id) else { return }
        entry.expiry?.cancel()
        entry.model.stop()
    }

    private func clearChats() {
        for id in Array(chats.keys) { removeChat(id) }
    }

    func openProject(_ id: String) async throws -> JSONValue { try await projectSubscriptions.open(id) }

    func releaseProject(_ id: String) async { await projectSubscriptions.release(id, connected: connected).value }

    func invalidate() {
        invalidated = true
        stopServices()
        projectSubscriptions.invalidate()
        lease?.release()
        lease = nil
        linkEpoch += 1
        references = 0
        connected = false
        route = nil
        runtime = nil
        rpc.disconnected(error: MachineClientError.disconnected)
    }

    func markSeen(_ nodeID: String) async {
        attention.markSeen(nodeID)
        await runtime?.notifications.markSeen(machineID: machine.id, nodeID: nodeID)
    }

    func waitForConnection(timeout: Duration = .seconds(15)) async throws {
        if connected { return }
        try await withThrowingTaskGroup(of: Void.self) { group in
            group.addTask { try await self.connectionBecameReady() }
            group.addTask {
                try await Task.sleep(for: timeout)
                throw MachineClientError.timeout("connect")
            }
            defer { group.cancelAll() }
            _ = try await group.next()
        }
    }

    private func connectionBecameReady() async throws {
        let (stream, continuation) = AsyncStream<Bool>.makeStream()
        let stop = rpc.observeConnection { continuation.yield($0) }
        defer {
            stop()
            continuation.finish()
        }
        for await connected in stream { if connected { return } }
        throw CancellationError()
    }

    func refreshUsageWidget() async {
        retain()
        defer { release() }
        guard (try? await waitForConnection(timeout: .seconds(20))) != nil else { return }
        await usageWidget.refresh()
    }

    func reconnect() {
        failedAttempts = 0
        problem = nil
        runtime?.connections.reconnect(machineID: machine.id)
    }
}

@MainActor
final class MachineNavigationLease {
    private let session: SharedMachineSession
    init(_ session: SharedMachineSession) {
        self.session = session
        session.retain()
    }
    isolated deinit { session.release() }
}

@MainActor
final class ProjectSubscriptions {
    private let request: (WireRequest, JSONValue) async throws -> JSONValue
    private var references: [String: Int] = [:]
    private var operations: [String: Task<JSONValue, Error>] = [:]

    init(request: @escaping (WireRequest, JSONValue) async throws -> JSONValue) { self.request = request }

    func retain(_ id: String) { references[id, default: 0] += 1 }

    func invalidate() { references.removeAll() }

    func open(_ id: String) async throws -> JSONValue {
        let previous = operations[id]
        let task = Task {
            _ = try? await previous?.value
            guard references[id, default: 0] > 0 else { throw CancellationError() }
            return try await request(.projectOpen, .object(["projectId": .string(id)]))
        }
        operations[id] = task
        return try await task.value
    }

    func release(_ id: String, connected: Bool) -> Task<Void, Never> {
        references[id] = max(0, references[id, default: 0] - 1)
        guard references[id] == 0 else { return Task {} }
        let previous = operations[id]
        let task = Task {
            // The daemon registers a viewer only after its asynchronous open completes.
            _ = try? await previous?.value
            guard connected, references[id, default: 0] == 0 else { return JSONValue.object([:]) }
            return try await request(.projectRelease, .object(["projectId": .string(id)]))
        }
        operations[id] = task
        return Task { _ = try? await task.value }
    }
}
