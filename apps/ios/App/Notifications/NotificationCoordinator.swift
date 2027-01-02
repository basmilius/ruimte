import ActivityKit
import CryptoKit
import Observation
import RuimtePulsar
import RuimteShared
import RuimteTransport
import UIKit
@preconcurrency import UserNotifications
import WidgetKit

@MainActor final class NotificationAppDelegate: NSObject, UIApplicationDelegate {
    static let runtime = AppRuntime()
    static var latestToken: Data?
    private static let delivery = NotificationDeliveryBridge()
    private static weak var coordinator: NotificationCoordinator?
    private static var pendingResponses: [@MainActor (NotificationCoordinator) async -> Void] = []

    func application(
        _ application: UIApplication,
        didFinishLaunchingWithOptions options: [UIApplication.LaunchOptionsKey: Any]? = nil
    ) -> Bool {
        UNUserNotificationCenter.current().delegate = Self.delivery
        #if DEBUG && targetEnvironment(simulator)
            // Apple hands a simulator no token, and `bun run dev:phone` delivers its pushes without one.
            if PhoneRig.addressBook != nil {
                Self.latestToken = Data(repeating: 0xA5, count: 32)
            }
        #endif
        WaitingAnswers.handler = { answer in
            await Self.runtime.start()
            await Self.runtime.notifications.restore()
            await Self.runtime.notifications.answer(answer)
        }
        let background = BackgroundTaskLease(name: "Restore notification delivery")
        Task { @MainActor in
            defer { background.end() }
            // Push-to-start wakes the application without creating a SwiftUI screen.
            await Self.runtime.start()
            await Self.runtime.notifications.restore()
        }
        return true
    }

    func application(
        _ application: UIApplication, didReceiveRemoteNotification userInfo: [AnyHashable: Any],
        fetchCompletionHandler completionHandler: @escaping (UIBackgroundFetchResult) -> Void
    ) {
        let data = userInfo[NotificationKeys.envelope].flatMap { try? JSONSerialization.data(withJSONObject: $0) }
        Task { @MainActor in
            guard let data else {
                completionHandler(.noData)
                return
            }
            do {
                let envelope = try JSONValue.decode(data)
                guard envelope["pushType"] == .string("background") else {
                    completionHandler(.noData)
                    return
                }
                let store = try SharedPushStore()
                guard let context = try store.context() else { throw PushCryptoError.wrongDevice }
                let content = try store.key().decryptBackground(
                    envelope, handle: context.handle, machinePublicKeys: context.machinePublicKeys)
                guard let machineID = envelope["machineId"]?.stringValue,
                    let id = envelope["id"]?.stringValue, let expires = envelope["expiresAt"]?.numberValue
                else {
                    throw PushCryptoError.invalid
                }
                if let widgets = content.widgets {
                    for kind in WidgetPush.apply(widgets, machineID: machineID) {
                        WidgetCenter.shared.reloadTimelines(ofKind: kind)
                    }
                }
                guard let read = content.read else {
                    completionHandler(.newData)
                    return
                }
                let receipt = try PushReplayLedger.nodeKey(machineID: machineID, nodeID: id)
                try store.claim(id: receipt, expiresAt: expires, now: Date().timeIntervalSince1970 * 1000)
                try await NotificationReadSync.apply(
                    machineID: machineID, nodeID: read.nodeId, through: Double(read.through), store: store)
                await Self.coordinator?.updateBadge()
                completionHandler(.newData)
            } catch { completionHandler(.failed) }
        }
    }

    static func receive(_ data: Data, response: NotificationResponse, tap: OutsideTap) async {
        await hand { await $0.respond(data: data, response: response, tap: tap) }
    }

    static func open(_ route: NotificationDestination, tap: OutsideTap) async {
        await hand { $0.ask(for: route, tap: tap) }
    }

    private static func hand(_ response: @escaping @MainActor (NotificationCoordinator) async -> Void) async {
        guard let coordinator else {
            pendingResponses.append(response)
            return
        }
        await response(coordinator)
    }

    static func attach(_ value: NotificationCoordinator) async {
        coordinator = value
        let pending = pendingResponses
        pendingResponses.removeAll()
        for response in pending { await response(value) }
    }

    static let tokenChanged = Notification.Name("ruimte.push-token")
    static let tokenFailed = Notification.Name("ruimte.push-token-failed")
    func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {
        Self.latestToken = deviceToken
        NotificationCenter.default.post(name: Self.tokenChanged, object: deviceToken)
    }

    func application(_ application: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: Error) {
        NotificationCenter.default.post(name: Self.tokenFailed, object: error.localizedDescription)
    }
}

private final class NotificationDeliveryBridge: NSObject, UNUserNotificationCenterDelegate, Sendable {
    func userNotificationCenter(
        _ center: UNUserNotificationCenter, willPresent notification: UNNotification,
        withCompletionHandler completionHandler: @escaping @Sendable (UNNotificationPresentationOptions) -> Void
    ) {
        let info = notification.request.content.userInfo
        let nodeKey = info[NotificationKeys.seenKey] as? String
        let issuedAt = (info[NotificationKeys.issuedAt] as? NSNumber)?.doubleValue
        Task { @MainActor in
            if let nodeKey, let issuedAt, let through = try? SharedPushStore().readThrough(node: nodeKey),
                through >= issuedAt
            {
                completionHandler([])
            } else {
                completionHandler([.banner, .sound])
            }
        }
    }

    func userNotificationCenter(
        _ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse,
        withCompletionHandler completionHandler: @escaping @Sendable () -> Void
    ) {
        let info = response.notification.request.content.userInfo
        let data = info[NotificationKeys.envelope].flatMap { try? JSONSerialization.data(withJSONObject: $0) }
        let route = NotificationDestination(userInfo: info)
        let answer = NotificationResponse(
            action: response.actionIdentifier, text: (response as? UNTextInputNotificationResponse)?.userText)
        Task { @MainActor in
            // UIKit's notification completion updates scene snapshots and must run on the main thread.
            defer { completionHandler() }
            guard let answer else { return }
            // An answer opens nothing, unless it fails.
            let tap = NotificationAppDelegate.runtime.notifications.tap(leads: route != nil || answer == .open)
            if let route {
                await NotificationAppDelegate.open(route, tap: tap)
            } else if let data {
                await NotificationAppDelegate.receive(data, response: answer, tap: tap)
            }
        }
    }
}

/// A tap outside the app as it was made, before anything that takes time. Every step hands on this one, so what is
/// heard late keeps the moment the person made it.
struct OutsideTap {
    /// Longer than a start with a slow network takes, and short enough that the person still expects the page.
    static let life: TimeInterval = 30

    /// Tells two taps of one moment apart.
    let order: Int
    let at: Date
    let until: Date
    /// The sign-in it was made under.
    let session: Int
    /// The window that got it. Without one, the active window takes it.
    let scene: String?
    /// Whether it means to open something. The answer to a notification only does once it failed.
    let leads: Bool
    /// Where it leads, once that is read.
    var destination: NotificationDestination?

    func concerns(_ scene: String) -> Bool { self.scene ?? scene == scene }

    /// The one rule for which tap came first.
    static func < (lhs: Self, rhs: Self) -> Bool { (lhs.at, lhs.order) < (rhs.at, rhs.order) }
}

struct NotificationDestination: Identifiable, Hashable {
    let id = UUID()
    let machineID: String
    let nodeID: String
    let target: String

    /// A notification about the machine itself, or one without a node to open, opens on Now rather than in a project. A
    /// launch card is no node, and a widget or the Watch may still name one that is answered.
    var opensMachine: Bool { target == "machine" || nodeID.isEmpty || ProjectViewTarget.namesLaunch(nodeID) }

    /// Where the node is answered: its own place in a project, or for an agent another agent opened outside every
    /// view, the first chat above it a project shows, whose composer holds its requests. Nil when none is found.
    @MainActor func answeredAt(
        parentOf: (String) -> String?, locate: (String) async -> ProjectViewTarget?
    ) async -> ProjectViewTarget? {
        var id = nodeID
        var seen = Set<String>()
        while seen.insert(id).inserted {
            if let target = await locate(id) { return target }
            guard let parent = parentOf(id), !parent.isEmpty else { return nil }
            id = parent
        }
        return nil
    }
}

@MainActor @Observable final class NotificationCoordinator: NSObject {
    private weak var runtime: AppRuntime?
    private let api: PushAPI
    private let defaults: UserDefaults
    private let store: @Sendable () throws -> SharedPushStore
    private(set) var enabled: Bool
    var approvals: Bool
    var activities: Bool
    var preferences: NotificationPreferences
    /// The machines that answered `push.preferences` without the quiet hours this phone sent, which need an update.
    private(set) var machinesWithoutQuietHours = Set<String>()
    var supportsActivities: Bool { UIDevice.current.userInterfaceIdiom == .phone }
    var problem: String?
    var busy = false
    /// The taps that may still lead somewhere. One leaves once a window took it or a later one, or the person went on.
    private var taps: [OutsideTap] = []
    /// When the person last went on in a window, or the tap it landed on was made. What is older comes too late.
    @ObservationIgnored private var wentOn: [String: Date] = [:]
    @ObservationIgnored private var issued = 0
    @ObservationIgnored var clock: () -> Date = { .now }
    private var activityTasks: [String: Task<Void, Never>] = [:]
    private var activityDiscoveryTask: Task<Void, Never>?
    private var startTokenTask: Task<Void, Never>?
    private var activityRegistrationTask: Task<Void, Never>?
    @ObservationIgnored private var preferenceSaveTask: Task<Void, Never>?
    @ObservationIgnored private var preferenceObservation: ObservationTracking.Token?
    private var startToken: Data?
    private var activityStateTasks: [String: Task<Void, Never>] = [:]
    private var liveAttentionKeys = Set<String>()
    private var retiredHandles: [String] {
        get { defaults.stringArray(forKey: "ruimte.push.retired-handles") ?? [] }
        set { defaults.set(newValue, forKey: "ruimte.push.retired-handles") }
    }

    private var restored = false
    private var revision = 0
    var machines: [Machine] { runtime?.machines ?? [] }

    init(
        runtime: AppRuntime, defaults: UserDefaults, store: @escaping @Sendable () throws -> SharedPushStore,
        api: PushAPI
    ) {
        self.runtime = runtime
        self.api = api
        self.defaults = defaults
        self.store = store
        enabled = defaults.bool(forKey: "ruimte.push.enabled")
        approvals = defaults.object(forKey: "ruimte.push.approvals") as? Bool ?? true
        activities = defaults.object(forKey: "ruimte.push.activities") as? Bool ?? true
        preferences = NotificationPreferences.load(defaults) ?? NotificationPreferences()
        super.init()
        observePreferences()
    }

    private func observePreferences() {
        preferenceObservation = withContinuousObservation(options: .didSet) { [weak self] event in
            guard let self else { return }
            _ = self.approvals
            _ = self.activities
            _ = self.preferences
            guard event.kind == .didSet else { return }
            self.preferenceSaveTask?.cancel()
            self.preferenceSaveTask = Task { [weak self] in
                await Task.yield()
                guard !Task.isCancelled else { return }
                await self?.savePreferences()
            }
        }
    }

    func restore() async {
        guard !restored else { return }
        restored = true
        UNUserNotificationCenter.current().setNotificationCategories(NotificationActions.categories())
        await NotificationAppDelegate.attach(self)
        NotificationCenter.default.addObserver(
            forName: NotificationAppDelegate.tokenChanged, object: nil, queue: .main
        ) { [weak self] event in
            guard let token = event.object as? Data else { return }
            Task { @MainActor in await self?.register(token) }
        }
        NotificationCenter.default.addObserver(
            forName: NotificationAppDelegate.tokenFailed, object: nil, queue: .main
        ) { [weak self] event in
            let message = event.object as? String
            Task { @MainActor in self?.problem = message }
        }
        do { try await removeRetiredDevices() } catch { problem = error.localizedDescription }
        guard enabled else { return }
        startActivityObservers()
        let settings = await UNUserNotificationCenter.current().notificationSettings()
        guard settings.authorizationStatus == .authorized || settings.authorizationStatus == .provisional else {
            return
        }
        UIApplication.shared.registerForRemoteNotifications()
        if let token = NotificationAppDelegate.latestToken { await register(token) }
    }

    func enable() async {
        guard !busy else { return }
        busy = true
        defer { busy = false }
        do {
            guard try await UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound, .badge])
            else {
                problem = String(localized: "Allow notifications for Ruimte in Settings to receive updates.")
                return
            }
            _ = try store().key(create: true)
            enabled = true
            defaults.set(true, forKey: "ruimte.push.enabled")
            UIApplication.shared.registerForRemoteNotifications()
            if let token = NotificationAppDelegate.latestToken { await register(token) }
        } catch { problem = error.localizedDescription }
    }

    private func register(_ token: Data) async {
        guard enabled, let runtime else { return }
        let current = revision
        do {
            try await removeRetiredDevices()
            guard let access = try await runtime.vault?.accessToken() else { return }
            #if DEBUG
                let environment = "sandbox"
            #else
                let environment = "production"
            #endif
            let handle = try await api.register(token: Self.hex(token), environment: environment, accessToken: access)
            guard current == revision, enabled else {
                try? await api.remove(handle: handle, accessToken: access)
                return
            }
            let store = try store()
            _ = try store.key(create: true)
            try store.save(
                PushDeviceContext(handle: handle, machinePublicKeys: Self.publicKeys(of: runtime)))
            await synchronizeActivityTarget()
            startActivityObservers()
            await synchronize()
        } catch { if current == revision { problem = error.localizedDescription } }
    }

    private func removeRetiredDevices() async throws {
        guard !retiredHandles.isEmpty, let access = try await runtime?.vault?.accessToken() else { return }
        for handle in retiredHandles {
            do { try await api.remove(handle: handle, accessToken: access) } catch let error as AddressBookRequestError
                where error.status == 404
            {}
            retiredHandles.removeAll { $0 == handle }
        }
    }

    /// A sync that was cancelled reports nothing: the sync that replaced it says what it found.
    func synchronize() async {
        do { try await removeRetiredDevices() } catch {
            if !Task.isCancelled { problem = error.localizedDescription }
            return
        }
        guard enabled, let runtime else { return }
        problem = nil
        do {
            let store = try store()
            guard var context = try store.context() else {
                if let token = NotificationAppDelegate.latestToken {
                    await register(token)
                } else {
                    UIApplication.shared.registerForRemoteNotifications()
                }
                return
            }
            context.machinePublicKeys = Self.publicKeys(of: runtime)
            try store.save(context)
            let widgets = await Self.showsAgentsOnWidgets()
            for machine in runtime.machines {
                try Task.checkCancellation()
                guard enabled else { return }
                do { try await subscribe(machine, context: context, widgets: widgets) } catch {
                    if Task.isCancelled { return }
                    problem = "\(machine.name): \(error.localizedDescription)"
                }
            }
            await synchronizeActivityTarget()
        } catch { if !Task.isCancelled { problem = error.localizedDescription } }
    }

    /// The key of every machine on the account, which the notification extension checks a push against.
    private static func publicKeys(of runtime: AppRuntime) -> [String: String] {
        Dictionary(uniqueKeysWithValues: runtime.machines.map { ($0.id, $0.publicKey) })
    }

    /// Whether a widget stands on this device that says what agents do. Without one a machine has nothing to keep level.
    private static func showsAgentsOnWidgets() async -> Bool {
        let kinds = [NeedsYouWidgetStore.countKind, NeedsYouWidgetStore.listKind, ProjectWidgetStore.kind]
        return await withCheckedContinuation { continuation in
            WidgetCenter.shared.getCurrentConfigurations { result in
                let placed = (try? result.get()) ?? []
                continuation.resume(returning: placed.contains { kinds.contains($0.kind) })
            }
        }
    }

    private func subscribe(_ machine: Machine, context: PushDeviceContext, widgets: Bool) async throws {
        guard let runtime else { return }
        let current = revision
        let session = runtime.session(for: machine)
        session.retain()
        defer { session.release() }
        try await session.waitForConnection()
        guard enabled, revision == current, try store().context()?.handle == context.handle else { return }
        let key = try store().key()
        let payload = Self.subscription(
            handle: context.handle, publicKey: key.publicKey, approvals: approvals,
            activities: activities && supportsActivities, widgets: widgets, preferences: preferences,
            machineID: machine.id)
        _ = try await session.rpc.request(.pushSubscribe, payload: payload)
    }

    /// What this phone sends a machine. It follows every node with `followAll`, so no node ids ride along.
    static func subscription(
        handle: String, publicKey: String, approvals: Bool, activities: Bool, widgets: Bool,
        preferences: NotificationPreferences, machineID: String
    ) -> JSONValue {
        let payload: [String: JSONValue] = [
            "handle": .string(handle), "publicKey": .string(publicKey),
            "follow": .array([]), "followAll": .bool(true), "approvals": .bool(approvals),
            "readSync": .bool(true),
            "widgets": .bool(widgets),
            "activities": .bool(activities),
            "activityScope": .string("machine"),
        ]
        return .object(payload.merging(preferences.subscription(machineID: machineID)) { kept, _ in kept })
    }

    /// Asks every connected machine what it applies. A phone that never chose its own takes the first answer, so a
    /// reinstall shows what the machines still do.
    func readPreferences() async {
        guard let runtime else { return }
        let chosen = NotificationPreferences.load(defaults) != nil
        var adoptKinds = !chosen
        let before = preferences
        var next = before
        var outdated = Set<String>()
        for machine in runtime.machines {
            let session = runtime.session(for: machine)
            guard session.connected else { continue }
            guard let result = try? await session.rpc.request(.pushPreferences) else { continue }
            // A machine from before quiet hours drops them without a word, and answers without.
            if result["subscribed"] == .bool(true), result["quietHours"] == nil { outdated.insert(machine.id) }
            guard !chosen else { continue }
            next.adopt(result, machineID: machine.id, kinds: adoptKinds)
            if result["subscribed"] == .bool(true) { adoptKinds = false }
        }
        // A cancelled read got no answer from the machines it had not asked yet.
        guard !Task.isCancelled else { return }
        // What a person chose while the machines answered goes before what they do.
        if preferences == before, next != before { preferences = next }
        if outdated != machinesWithoutQuietHours { machinesWithoutQuietHours = outdated }
    }

    /// Asks one machine to send no more notifications to this device.
    func unsubscribe(_ session: SharedMachineSession) async {
        guard let context = try? store().context() else { return }
        _ = try? await session.rpc.request(
            .pushUnsubscribe, payload: .object(["handle": .string(context.handle)]))
    }

    func disable(accountDeleted: Bool = false) async {
        revision += 1
        enabled = false
        defaults.set(false, forKey: "ruimte.push.enabled")
        stopActivityObservers()
        activityStateTasks.values.forEach { $0.cancel() }
        activityStateTasks.removeAll()
        for activity in Activity<RuimteActivityAttributes>.activities {
            await activity.end(nil, dismissalPolicy: .immediate)
        }
        do {
            let store = try store()
            let context = try store.context()
            if let context, let runtime {
                for machine in runtime.machines {
                    let session = runtime.session(for: machine)
                    if session.connected {
                        Task {
                            _ = try? await session.rpc.request(
                                .pushUnsubscribe, payload: .object(["handle": .string(context.handle)]))
                        }
                    }
                }
            }
            if accountDeleted {
                // The address book deleted every push device of the account with it, so nothing is left to revoke.
                retiredHandles = []
            } else if let context {
                retiredHandles = Array(Set(retiredHandles + [context.handle]))
            }
            // Keep the opaque revocation handle while discarding decryption secrets immediately.
            try store.clear()
            try await removeRetiredDevices()
        } catch { problem = error.localizedDescription }
        UIApplication.shared.unregisterForRemoteNotifications()
        UNUserNotificationCenter.current().removeAllDeliveredNotifications()
    }

    private func savePreferences() async {
        defaults.set(approvals, forKey: "ruimte.push.approvals")
        defaults.set(activities, forKey: "ruimte.push.activities")
        preferences.save(defaults)
        if activities && supportsActivities {
            startActivityObservers()
        } else {
            stopActivityObservers()
            await synchronizeActivityTarget()
            for activity in Activity<RuimteActivityAttributes>.activities {
                guard !activities else { break }
                await retire(activity)
            }
        }
        await synchronize()
        if preferences.quietHours?.on == true { await readPreferences() }
    }

    private func stopActivityObservers() {
        startTokenTask?.cancel()
        startTokenTask = nil
        activityDiscoveryTask?.cancel()
        activityDiscoveryTask = nil
        activityTasks.values.forEach { $0.cancel() }
        activityTasks.removeAll()
    }

    func startActivityObservers() {
        guard enabled, activities, supportsActivities else { return }
        for activity in Activity<RuimteActivityAttributes>.activities { observe(activity) }
        if activityDiscoveryTask == nil {
            activityDiscoveryTask = Task { [weak self] in
                for await activity in Activity<RuimteActivityAttributes>.activityUpdates {
                    guard !Task.isCancelled else { break }
                    self?.observe(activity)
                }
            }
        }
        if startTokenTask == nil {
            startToken = Activity<RuimteActivityAttributes>.pushToStartToken
            startTokenTask = Task { [weak self] in
                for await token in Activity<RuimteActivityAttributes>.pushToStartTokenUpdates {
                    guard let self, !Task.isCancelled, self.enabled, self.activities else { break }
                    self.startToken = token
                    await self.synchronizeActivityTarget()
                }
            }
        }
        Task { await synchronizeActivityTarget() }
    }

    private func synchronizeActivityTarget() async {
        let previous = activityRegistrationTask
        let current = revision
        activityRegistrationTask = Task { [weak self] in
            await previous?.value
            guard let self, current == self.revision, let context = try? self.store().context() else { return }
            do {
                guard let access = try await self.runtime?.vault?.accessToken() else { return }
                let active =
                    self.enabled && self.activities && self.supportsActivities
                    && ActivityAuthorizationInfo().areActivitiesEnabled
                try await self.api.startActivity(
                    handle: context.handle, token: active ? self.startToken.map(Self.hex) : nil,
                    scope: active ? "machines" : nil, accessToken: access)

            } catch { if current == self.revision { self.problem = error.localizedDescription } }
        }
        await activityRegistrationTask?.value
    }

    private nonisolated static func endActivity(id: String) async {
        guard let activity = Activity<RuimteActivityAttributes>.activities.first(where: { $0.id == id }) else { return }
        await activity.end(nil, dismissalPolicy: .immediate)
    }

    private func retire(
        _ activity: Activity<RuimteActivityAttributes>, release: Bool = true, cancelStateObserver: Bool = true,
        dismiss: Bool = true
    ) async {
        activityTasks.removeValue(forKey: activity.id)?.cancel()
        let stateObserver = activityStateTasks.removeValue(forKey: activity.id)
        // The state observer must finish its token revocation before it exits.
        if cancelStateObserver { stateObserver?.cancel() }
        if dismiss { await Self.endActivity(id: activity.id) }
        if let context = try? store().context(), let access = try? await runtime?.vault?.accessToken() {
            try? await api.activity(
                handle: context.handle, machineID: activity.attributes.machineId,
                collapseID: activity.attributes.collapseId, token: nil, release: release,
                startedAt: activity.content.state.startedAt, accessToken: access)
        }
    }

    private func observe(_ activity: Activity<RuimteActivityAttributes>) {
        guard activityTasks[activity.id] == nil, enabled, activities, supportsActivities,
            activity.activityState == .active || activity.activityState == .stale
        else { return }
        guard knowsMachine(activity.attributes.machineId),
            activity.attributes.collapseId == Self.collapseID(machineID: activity.attributes.machineId),
            !Activity<RuimteActivityAttributes>.activities.contains(where: {
                $0.id != activity.id && activityTasks[$0.id] != nil && $0.attributes == activity.attributes
                    && ($0.activityState == .active || $0.activityState == .stale)
                    && $0.content.state.startedAt >= activity.content.state.startedAt
            })
        else {
            let id = activity.id
            Task { await Self.endActivity(id: id) }
            return
        }
        for older in Activity<RuimteActivityAttributes>.activities
        where
            older.id != activity.id && older.attributes == activity.attributes
            && older.content.state.startedAt < activity.content.state.startedAt
        {
            Task { await self.retire(older) }
        }
        activityStateTasks[activity.id] = Task { [weak self] in
            for await state in activity.activityStateUpdates {
                guard let self, !Task.isCancelled else { break }
                if state == .ended || state == .dismissed {
                    await self.retire(activity, release: state == .ended, cancelStateObserver: false, dismiss: false)
                    break
                }
            }
        }
        activityTasks[activity.id] = Task { [weak self] in
            var uploaded: Data?
            if let token = activity.pushToken, await self?.uploadActivityToken(token, activity: activity) == true {
                uploaded = token
            }
            for await token in activity.pushTokenUpdates {
                guard let self, !Task.isCancelled else { break }
                if token != uploaded, await self.uploadActivityToken(token, activity: activity) {
                    uploaded = token
                }
            }
        }
    }

    private func knowsMachine(_ id: String) -> Bool {
        runtime?.machines.contains(where: { $0.id == id }) == true
            || (try? store().context()?.machinePublicKeys[id]) != nil
    }

    private func uploadActivityToken(_ token: Data, activity: Activity<RuimteActivityAttributes>) async -> Bool {
        let machineID = activity.attributes.machineId
        let collapseID = activity.attributes.collapseId
        let background = BackgroundTaskLease(name: "Register activity updates")
        defer { background.end() }
        for attempt in 0..<3 {
            do {
                guard let context = try store().context(),
                    let access = try await runtime?.vault?.accessToken(),
                    !Task.isCancelled, enabled, activities, supportsActivities, knowsMachine(machineID),
                    activity.activityState == .active || activity.activityState == .stale,
                    Self.collapseID(machineID: machineID) == collapseID
                else { return false }
                try await api.activity(
                    handle: context.handle, machineID: machineID, collapseID: collapseID, token: Self.hex(token),
                    startedAt: activity.content.state.startedAt, accessToken: access)
                return true
            } catch is CancellationError { return false } catch {
                if attempt == 2 {
                    problem = error.localizedDescription
                    return false
                }
                do { try await Task.sleep(for: .seconds(attempt == 0 ? 1 : 3)) } catch { return false }
            }
        }
        return false
    }

    func syncBadge(liveKeys: Set<String>) async {
        liveAttentionKeys = liveKeys
        await updateBadge()
    }

    fileprivate func updateBadge() async {
        let offline = (try? store().attentionKeys()) ?? []
        try? await UNUserNotificationCenter.current().setBadgeCount(offline.union(liveAttentionKeys).count)
    }

    func applyRead(machineID: String, nodeID: String, through: Double) async {
        try? await NotificationReadSync.apply(machineID: machineID, nodeID: nodeID, through: through, store: store())
        await updateBadge()
    }

    func retainUnread(machineID: String, nodeIDs: Set<String>) async {
        _ = try? store().retainAttention(machineID: machineID, nodeIDs: nodeIDs)
        await updateBadge()
    }

    func markSeen(machineID: String, nodeID: String) async {
        guard let key = try? PushReplayLedger.nodeKey(machineID: machineID, nodeID: nodeID) else { return }
        _ = try? store().clearAttention(node: key)
        let delivered = await UNUserNotificationCenter.current().deliveredNotifications()
        let identifiers = delivered.filter { $0.request.content.userInfo[NotificationKeys.seenKey] as? String == key }
            .map {
                $0.request.identifier
            }
        UNUserNotificationCenter.current().removeDeliveredNotifications(withIdentifiers: identifiers)
        await updateBadge()
    }

    /// Notes a tap, so what is read before `ask` cannot change its place or its account. `moment` is for one that is
    /// heard later than the person made it.
    func tap(
        in scene: String? = nil, at moment: Date? = nil, for life: TimeInterval = OutsideTap.life, leads: Bool = true
    ) -> OutsideTap {
        let at = moment ?? clock()
        issued += 1
        let tap = OutsideTap(
            order: issued, at: at, until: at.addingTimeInterval(life), session: runtime?.sessionRevision ?? 0,
            scene: scene, leads: leads)
        taps.removeAll { !stands($0) }
        // Heard after the person already went on, or after a later tap landed.
        if !wentOn.contains(where: { tap.concerns($0) && at < $1 }) { taps.append(tap) }
        return tap
    }

    /// Leads a window to a place, at once or when the start has read the account, unless the tap is over by now.
    func ask(for destination: NotificationDestination, tap: OutsideTap) {
        guard let runtime, !runtime.signingOut,
            runtime.starting || (runtime.account != nil && knows(destination)),
            let index = taps.firstIndex(where: { $0.order == tap.order }), stands(tap)
        else { return }
        taps[index].destination = destination
        // The person asked the same windows for something else since.
        taps.removeAll { $0.scene == tap.scene && $0 < tap }
    }

    /// Whether a tap may still lead somewhere.
    private func stands(_ tap: OutsideTap) -> Bool {
        tap.session == runtime?.sessionRevision && clock() < tap.until
    }

    /// The tap a window can go to now: its newest, once the account and the machine are there. The machines this phone
    /// kept may miss one the account has, so what they do not name waits for the start to end, and one the account no
    /// longer has is never reached.
    private func reachable(in scene: String, active: Bool) -> OutsideTap? {
        guard runtime?.account != nil,
            let tap = taps.filter({ $0.destination != nil && ($0.scene.map { $0 == scene } ?? active) && stands($0) })
                .max(by: <),
            let destination = tap.destination, knows(destination)
        else { return nil }
        return tap
    }

    /// Where a window should go now.
    func destination(in scene: String, active: Bool) -> NotificationDestination? {
        reachable(in: scene, active: active)?.destination
    }

    /// Hands a window its destination, once.
    func take(in scene: String, active: Bool) -> NotificationDestination? {
        guard let tap = reachable(in: scene, active: active) else { return nil }
        settle(tap, in: scene)
        return tap.destination
    }

    /// Whether a tap is the last thing a person asked its window for. One that lost is over.
    func wins(_ tap: OutsideTap) -> Bool {
        let outrun = taps.contains { other in
            other.leads && tap < other && stands(other) && (tap.scene.map(other.concerns) ?? true)
        }
        guard !outrun, stands(tap) else {
            taps.removeAll { $0.order == tap.order }
            return false
        }
        return taps.contains { $0.order == tap.order }
    }

    /// A tap got what it asked for, and nothing the person asked that window for before may follow.
    func settle(_ tap: OutsideTap, in scene: String? = nil) {
        let scene = scene ?? tap.scene
        taps.removeAll { other in
            other.order == tap.order || (other < tap && (scene.map(other.concerns) ?? true))
        }
        if let scene { wentOn[scene] = max(wentOn[scene] ?? tap.at, tap.at) }
    }

    /// The person went on in a window, so a tap that still waits no longer takes them away. One that can land already
    /// is left to its window.
    func movedOn(in scene: String) {
        wentOn[scene] = clock()
        let landing = reachable(in: scene, active: true)?.order
        taps.removeAll { $0.concerns(scene) && $0.order != landing }
    }

    /// Forgets what the start that just ended brought no account or machine for.
    func dropUnreachable() {
        taps.removeAll { tap in tap.destination.map { runtime?.account == nil || !knows($0) } ?? false }
    }

    private func knows(_ destination: NotificationDestination) -> Bool {
        destination.machineID.isEmpty || runtime?.machines.contains { $0.id == destination.machineID } == true
    }

    func openActivityURL(_ url: URL, in scene: String) {
        let tap = tap(in: scene)
        if url.scheme == "ruimte", url.host == "now" {
            ask(for: NotificationDestination(machineID: "", nodeID: "", target: "machine"), tap: tap)
            return
        }
        if url.scheme == "ruimte", url.host == "node" {
            openWidgetURL(url, tap: tap)
            return
        }
        guard url.scheme == "ruimte", url.host == "activity",
            let parts = URLComponents(url: url, resolvingAgainstBaseURL: false),
            let machine = parts.queryItems?.first(where: { $0.name == "machine" })?.value,
            let collapse = parts.queryItems?.first(where: { $0.name == "collapse" })?.value,
            !machine.isEmpty,
            collapse == Self.collapseID(machineID: machine)
        else { return }
        if let node = parts.queryItems?.first(where: { $0.name == "node" })?.value,
            !node.isEmpty, node.count <= 256,
            let target = parts.queryItems?.first(where: { $0.name == "target" })?.value,
            target == "terminal" || target == "chat"
        {
            ask(for: NotificationDestination(machineID: machine, nodeID: node, target: target), tap: tap)
        } else {
            ask(for: NotificationDestination(machineID: machine, nodeID: "", target: "machine"), tap: tap)
        }
    }

    /// A needs-you widget's row: the node it names, on a machine this phone still knows.
    private func openWidgetURL(_ url: URL, tap: OutsideTap) {
        let items = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems ?? []
        let value = { (name: String) in items.first { $0.name == name }?.value ?? "" }
        let machine = value("machine")
        let node = value("node")
        let target = value("target")
        // A view comes from the project widget, which lists every kind; the needs-you widgets name a session.
        guard !node.isEmpty, node.count <= 256, ["chat", "terminal", "view"].contains(target),
            !machine.isEmpty
        else { return }
        ask(for: NotificationDestination(machineID: machine, nodeID: node, target: target), tap: tap)
    }

    private struct OpenedPush {
        let alert: PushAlertContent
        let id: String
        let route: NotificationDestination
    }

    private func open(_ data: Data) throws -> OpenedPush {
        let envelope = try JSONValue.decode(data)
        let store = try store()
        guard enabled, let context = try store.context() else { throw PushCryptoError.wrongDevice }
        let alert = try store.key().decrypt(
            envelope, handle: context.handle, machinePublicKeys: context.machinePublicKeys,
            allowExpiredRouting: true)
        guard let machineID = envelope["machineId"]?.stringValue, let id = envelope["id"]?.stringValue else {
            throw PushCryptoError.invalid
        }
        guard
            runtime?.machines.contains(where: {
                $0.id == machineID && $0.publicKey == context.machinePublicKeys[machineID]
            }) == true
        else { throw PushCryptoError.unknownMachine }
        return OpenedPush(
            alert: alert, id: id,
            route: NotificationDestination(machineID: machineID, nodeID: alert.nodeId, target: alert.target.rawValue))
    }

    fileprivate func respond(data: Data, response: NotificationResponse, tap: OutsideTap) async {
        let background = BackgroundTaskLease(name: "Answer a notification")
        defer { background.end() }
        let push: OpenedPush
        do { push = try open(data) } catch {
            if response == .open {
                problem = error.localizedDescription
            } else {
                await post(.unsent, for: response, push: nil, tap: tap)
            }
            return
        }
        guard response != .open else {
            await markSeen(machineID: push.route.machineID, nodeID: push.route.nodeID)
            ask(for: push.route, tap: tap)
            return
        }
        // An answer leaves the open project where it was; the notice about one that did not land opens the chat.
        await NotificationAnswerDelivery(
            send: { attempt in try await self.send(response, to: push, attempt: attempt) },
            landed: { await self.markSeen(machineID: push.route.machineID, nodeID: push.route.nodeID) },
            failed: { problem in await self.post(problem, for: response, push: push, tap: tap) }
        ).run()
    }

    /// An answer from the Needs you widget, sent and followed up as one from a notification.
    func answer(_ answer: WaitingAnswers.Answer) async {
        let item = NeedsYouWidgetStore.answering(answer.requestID)
        WidgetCenter.shared.reloadTimelines(ofKind: NeedsYouWidgetStore.listKind)
        let push = OpenedPush(
            alert: PushAlertContent(
                kind: .approval, target: .chat, nodeId: answer.chatID, title: item?.title ?? "Ruimte",
                body: item?.approval?.text ?? "", requestId: answer.requestID,
                expiresAt: Int64(Date().timeIntervalSince1970 * 1000 + WireConstants.pushMaxAgeMs)),
            id: answer.requestID,
            route: NotificationDestination(machineID: answer.machineID, nodeID: answer.chatID, target: "chat"))
        let response = NotificationResponse.decision(answer.allow ? .allow : .deny)
        let tap = tap(leads: false)
        await NotificationAnswerDelivery(
            send: { attempt in try await self.send(response, to: push, attempt: attempt) },
            landed: {
                await self.markSeen(machineID: push.route.machineID, nodeID: push.route.nodeID)
                if let item {
                    NeedsYouWidgetStore.answered(answer.requestID, item: item)
                    ProjectWidgetStore.answered(item)
                }
            },
            failed: { problem in await self.post(problem, for: response, push: push, tap: tap) }
        ).run()
        for kind in [NeedsYouWidgetStore.countKind, NeedsYouWidgetStore.listKind, ProjectWidgetStore.kind] {
            WidgetCenter.shared.reloadTimelines(ofKind: kind)
        }
    }

    private func send(_ response: NotificationResponse, to push: OpenedPush, attempt: NotificationAnswerAttempt)
        async throws
    {
        switch response {
        case .open: return
        case .decision(let decision):
            guard Double(push.alert.expiresAt) > Date().timeIntervalSince1970 * 1000 else {
                throw PushCryptoError.expired
            }
            try claim(["action", push.alert.nodeId, push.alert.requestId ?? ""], push: push)
            try await answerInBackground {
                try await self.answer(push.alert, machineID: push.route.machineID, decision: decision, attempt: attempt)
            }
        case .reply(let text):
            let payload = try NotificationReply.payload(alert: push.alert, pushID: push.id, text: text)
            try claim(["reply", push.alert.nodeId, push.id], push: push)
            try await answerInBackground {
                try await self.withSession(push.route.machineID) { session in
                    attempt.sent = true
                    _ = try await session.rpc.request(.chatSend, payload: payload)
                    AppUsage.count(.messageSent)
                }
            }
        }
    }

    /// Takes an answer once, so a response the system hands over twice is sent once. A reply may come after its push
    /// expired, so its claim is held for a day at least.
    private func claim(_ parts: [String], push: OpenedPush) throws {
        let key = try PushReplayLedger.nodeKey(
            machineID: push.route.machineID,
            nodeID: String(decoding: try JSONValue.array(parts.map(JSONValue.string)).encoded(), as: UTF8.self))
        let now = Date().timeIntervalSince1970 * 1000
        _ = try store().claim(
            id: key, expiresAt: max(Double(push.alert.expiresAt), now + 24 * 60 * 60 * 1000), now: now)
    }

    private func post(
        _ problem: NotificationAnswerProblem, for response: NotificationResponse, push: OpenedPush?, tap: OutsideTap
    ) async {
        var drafted = false
        if case .reply(let text) = response, let push, push.alert.target == .chat,
            let session = runtime?.session(machineID: push.route.machineID)
        {
            // The model on screen when the chat is open, whose composer would otherwise write over the saved draft.
            let model = session.retainChat(
                ChatModel(client: session.rpc, chatID: push.route.nodeID, machineID: push.route.machineID))
            ChatDraftInbox.register(
                model.composition, machineID: push.route.machineID, chatID: push.route.nodeID)
            drafted = await NotificationReply.keep(
                text, uncertain: problem == .uncertain, in: model.composition)
            session.releaseChat(model)
        }
        let route = push?.route ?? NotificationDestination(machineID: "", nodeID: "", target: "machine")
        let seenKey = push.flatMap {
            try? PushReplayLedger.nodeKey(machineID: $0.route.machineID, nodeID: $0.route.nodeID)
        }
        let message = problem.message(for: response, drafted: drafted)
        let content = NotificationAnswerNotice.content(
            title: push?.alert.title ?? "Ruimte", message: message, route: route, seenKey: seenKey)
        do {
            try await UNUserNotificationCenter.current().add(
                UNNotificationRequest(identifier: "ruimte.answer.\(UUID().uuidString)", content: content, trigger: nil))
        } catch {
            self.problem = message
            ask(for: route, tap: tap)
        }
    }

    private func answerInBackground(_ send: @escaping @MainActor @Sendable () async throws -> Void) async throws {
        guard let runtime else { throw MachineClientError.disconnected }
        let sceneID = "push-action-" + UUID().uuidString
        runtime.connections.setScene(sceneID, foreground: true)
        let work = Task { @MainActor in
            try await withThrowingTaskGroup(of: Void.self) { group in
                group.addTask { try await send() }
                group.addTask {
                    try await Task.sleep(for: .seconds(25))
                    throw MachineClientError.timeout("answer")
                }
                defer { group.cancelAll() }
                _ = try await group.next()
            }
        }
        let background = UIApplication.shared.beginBackgroundTask(withName: "Ruimte answer") { work.cancel() }
        defer {
            work.cancel()
            runtime.connections.setScene(sceneID, foreground: false)
            if background != .invalid { UIApplication.shared.endBackgroundTask(background) }
        }
        try await work.value
    }

    private func withSession(
        _ machineID: String, _ body: @MainActor (SharedMachineSession) async throws -> Void
    ) async throws {
        guard let runtime, let machine = runtime.machines.first(where: { $0.id == machineID }) else {
            throw PushCryptoError.unknownMachine
        }
        let session = runtime.session(for: machine)
        session.retain()
        defer { session.release() }
        try await session.waitForConnection()
        try await body(session)
    }

    private func answer(
        _ alert: PushAlertContent, machineID: String, decision: ApprovalDecision,
        attempt: NotificationAnswerAttempt
    ) async throws {
        // Only a chat's request is answered from a notification; a terminal's stays in its TUI.
        guard alert.requestId != nil, alert.kind == .approval, alert.target == .chat else {
            throw PushCryptoError.invalid
        }
        try await withSession(machineID) { session in
            guard Double(alert.expiresAt) > Date().timeIntervalSince1970 * 1000 else { throw PushCryptoError.expired }
            let lease = session.rpc.acquireAttachment(.chat, id: alert.nodeId)
            defer {
                await withTaskCancellationShield {
                    await lease.release()
                }
            }
            let snapshot = try await lease.snapshot(
                payload: .object(["chatId": .string(alert.nodeId), "historyLimit": .number(1)]))
            try Task.checkCancellation()
            let payload: JSONValue
            do {
                payload = try NotificationApproval.chatPayload(alert: alert, snapshot: snapshot, decision: decision)
            } catch PushCryptoError.expired where Double(alert.expiresAt) > Date().timeIntervalSince1970 * 1000 {
                // Still in time, so what is missing is the request itself.
                throw NotificationAnswerProblem.answered
            }
            attempt.sent = true
            _ = try await session.rpc.request(.chatApprove, payload: payload)
            AppUsage.count(.approvalAnswered)
        }
    }

    private static let machineActivityNode = "__ruimte_machine_activity__"
    private static func hex(_ data: Data) -> String { data.map { String(format: "%02x", $0) }.joined() }
    private static func collapseID(machineID: String) -> String {
        let bytes = try! JSONValue.array([.string(machineID), .string(machineActivityNode)]).encoded()
        return Base64URL.encode(Data(SHA256.hash(data: bytes)))
    }
}

@MainActor private enum NotificationReadSync {
    static func apply(
        machineID: String, nodeID: String, through: Double, store: SharedPushStore
    ) async throws {
        let key = try PushReplayLedger.nodeKey(machineID: machineID, nodeID: nodeID)
        try store.markRead(node: key, through: through)
        let center = UNUserNotificationCenter.current()
        let delivered = await center.deliveredNotifications()
        let identifiers = delivered.filter { notification in
            let info = notification.request.content.userInfo
            guard info[NotificationKeys.seenKey] as? String == key else { return false }
            let issuedAt =
                (info[NotificationKeys.issuedAt] as? NSNumber)?.doubleValue
                ?? ((info[NotificationKeys.envelope] as? [String: Any])?["issuedAt"] as? NSNumber)?.doubleValue
            return issuedAt.map { $0 <= through } ?? false
        }.map { $0.request.identifier }
        center.removeDeliveredNotifications(withIdentifiers: identifiers)
        try await center.setBadgeCount(store.attentionKeys().count)
    }
}
