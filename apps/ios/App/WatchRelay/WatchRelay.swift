import Observation
import RuimtePulsar
import RuimteTransport
import RuimteWatchLink
import UIKit
@preconcurrency import UserNotifications
@preconcurrency import WatchConnectivity
import os

/// The iPhone's end of the watch app. It answers the fixed commands of `WatchCommand` and hands the watch the latest
/// state of Home; the watch never reaches a machine itself.
@MainActor final class WatchRelay {
    private static var current: WatchRelay?

    /// Starts the relay of the app's own runtime, which is the first to start. WatchConnectivity has one delegate, and
    /// it has to be there when the watch wakes the app.
    static func start(for runtime: AppRuntime) {
        guard current == nil, WCSession.isSupported() else { return }
        let relay = WatchRelay(runtime: runtime)
        current = relay
        relay.activate()
    }

    /// How long a place the watch asked to see waits for the app to be opened.
    private static let showFor: TimeInterval = 600
    private static let settle: Duration = .milliseconds(400)

    private unowned let runtime: AppRuntime
    private let session = WCSession.default
    private let bridge = WatchSessionBridge()
    private let inbox: WatchInbox
    private let desk: WatchDesk
    private let logger = Logger(subsystem: "app.ruimte.mobile", category: "watch")
    private var observation: ObservationTracking.Token?
    private var publishing: Task<Void, Never>?
    private var onScreen = false
    private var accountID: String?
    private var last: WatchSnapshot?
    private var pendingShow: (destination: NotificationDestination, at: Date)?
    private let voice: WatchVoiceRelay
    #if DEBUG
        private let log = WatchTimingLog()
    #endif

    private init(runtime: AppRuntime) {
        self.runtime = runtime
        inbox = WatchInbox(runtime: runtime)
        voice = WatchVoiceRelay(runtime: runtime)
        desk = WatchDesk(machines: WatchAccountMachines(runtime: runtime), ledger: WatchLedger(defaults: .standard))
        desk.landed = { type in AppUsage.count(UsageCounter.answering(type) ?? .messageSent) }
        desk.linked = { [weak self] in self?.mark($0, .linkUp) }
        desk.answered = { [weak self] in self?.mark($0, .answered) }
    }

    private func activate() {
        bridge.received = { [weak self] data in await self?.receive(data) ?? Data() }
        bridge.changed = { [weak self] in self?.watchChanged() }
        session.delegate = bridge
        session.activate()
        let center = NotificationCenter.default
        for (name, shown) in [
            (UIApplication.didBecomeActiveNotification, true), (UIApplication.didEnterBackgroundNotification, false),
        ] {
            center.addObserver(forName: name, object: nil, queue: .main) { [weak self] _ in
                Task { @MainActor in self?.screenChanged(shown) }
            }
        }
    }

    private var hasWatch: Bool { session.activationState == .activated && session.isWatchAppInstalled }

    private func watchChanged() {
        guard hasWatch else { return }
        if last == nil {
            last = (session.applicationContext[WatchLink.contextKey] as? Data)
                .flatMap { try? WatchLink.decode(WatchSnapshot.self, from: $0) }
        }
        observe()
        screenChanged(UIApplication.shared.applicationState == .active)
    }

    // MARK: The latest state

    private func screenChanged(_ shown: Bool) {
        if shown { openPendingShow() }
        let live = shown && hasWatch
        guard live != onScreen else { return }
        onScreen = live
        if live {
            inbox.hold()
            schedulePublish()
        } else {
            inbox.release()
        }
    }

    private func observe() {
        guard observation == nil else { return }
        observation = withContinuousObservation(options: .didSet) { [weak self] _ in
            guard let self else { return }
            _ = runtime.account?.id
            _ = runtime.connectionRevision
            _ = runtime.machines.map(\.id)
            _ = inbox.model.board
            for feed in inbox.model.feeds.values { _ = (feed.loaded, feed.session.connected, feed.session.generation) }
            schedulePublish()
        }
    }

    /// Gathers a burst of changes, and reads a machine whose link just came up before it says anything of it.
    private func schedulePublish() {
        publishing?.cancel()
        publishing = Task { [weak self] in
            do { try await Task.sleep(for: Self.settle) } catch { return }
            await self?.publishChange()
        }
    }

    private func publishChange() async {
        let next = runtime.account?.id
        if let accountID, accountID != next {
            last = nil
            inbox.forget()
            pendingShow = nil
            if next == nil { publish(.signedOut(at: .now)) }
        }
        accountID = next
        guard next != nil, onScreen else { return }
        inbox.reconcile()
        await inbox.readNewLinks()
        guard !Task.isCancelled, onScreen else { return }
        publish(inbox.snapshot(last: last))
    }

    /// The system keeps only the latest context and hands it over when the watch app next runs.
    private func publish(_ snapshot: WatchSnapshot) {
        guard hasWatch else { return }
        if let last, last.says(snapshot) { return }
        do {
            let fitted = try snapshot.fitted()
            try session.updateApplicationContext([WatchLink.contextKey: WatchLink.encode(fitted)])
            last = fitted
        } catch {
            logger.error("The state did not go to the watch: \(error.localizedDescription, privacy: .public)")
        }
    }

    // MARK: Commands

    private func receive(_ data: Data) async -> Data {
        let background = UIApplication.shared.beginBackgroundTask(withName: "Ruimte watch")
        defer { if background != .invalid { UIApplication.shared.endBackgroundTask(background) } }
        if let ask = try? WatchLink.decode(WatchVoiceAsk.self, from: data) {
            return (try? WatchLink.encode(await voice.answer(ask))) ?? Data()
        }
        guard let command = try? WatchLink.decode(WatchCommand.self, from: data) else { return Data() }
        start(command)
        let reply = await answer(command)
        finish(command, reply.outcome)
        return (try? WatchLink.encode(reply)) ?? Data()
    }

    private func answer(_ command: WatchCommand) async -> WatchReply {
        switch command.action {
        case .now(let now): return await read(now, for: command)
        case .chat(let chat):
            let read = await desk.read(chat, for: command.id)
            return WatchReply(commandID: command.id, outcome: read.outcome, chat: read.chat)
        case .show(let show):
            await self.show(show, at: command.tapped(heardAt: .now))
            return WatchReply(commandID: command.id, outcome: .done)
        case .approve(let approve):
            return await write(command, answering: approve.request)
        case .answer(let answer):
            return await write(command, answering: answer.request)
        case .send:
            return await write(command, answering: nil)
        case .unsupported:
            return WatchReply(commandID: command.id, outcome: .unsupported)
        }
    }

    private func write(_ command: WatchCommand, answering reference: WatchRequestReference?) async -> WatchReply {
        let outcome = await desk.perform(command)
        if outcome == .done || outcome == .answered, let reference, let last { publish(last.without(reference)) }
        return WatchReply(commandID: command.id, outcome: outcome)
    }

    private func read(_ now: WatchNow, for command: WatchCommand) async -> WatchReply {
        await runtime.start()
        var settled: WatchOutcome?
        if let id = now.settling { settled = await desk.settle(id) }
        guard runtime.account != nil else {
            // Without an account because it could not be restored is no sign-out, so the watch keeps what it has.
            guard runtime.problem == nil else {
                return WatchReply(commandID: command.id, outcome: .failed, settled: settled)
            }
            let empty = WatchSnapshot.signedOut(at: .now)
            publish(empty)
            return WatchReply(commandID: command.id, outcome: .signedOut, settled: settled, snapshot: empty)
        }
        accountID = runtime.account?.id
        let scene = "watch-" + UUID().uuidString
        runtime.connections.setScene(scene, foreground: true)
        inbox.hold()
        defer {
            inbox.release()
            runtime.connections.setScene(scene, foreground: false)
        }
        let all = runtime.machines.map(\.id)
        let machineIDs = now.machineID.map { [$0] } ?? all
        _ = await WatchLimit.run(WatchInbox.readTimeout, sleep: { try await Task.sleep(for: $0) }) { [inbox] in
            await inbox.read(machineIDs) { [weak self] in
                guard let self else { return }
                publish(inbox.snapshot(last: last, unread: Set(all)))
            }
        }
        mark(command.id, .answered)
        let snapshot = inbox.snapshot(last: last, unread: Set(all).subtracting(machineIDs))
        publish(snapshot)
        return WatchReply(
            commandID: command.id, outcome: .done, settled: settled, snapshot: (try? snapshot.fitted()) ?? snapshot)
    }

    /// Opens it in an app that is on screen. Otherwise a notification leads there, or without permission for one the
    /// next time the app opens. `moment` is when the person asked, so a request that comes late does not win from what
    /// they did here since.
    private func show(_ show: WatchShow, at moment: Date) async {
        let destination = NotificationDestination(
            machineID: show.machineID, nodeID: show.nodeID, target: show.terminal ? "terminal" : "chat")
        guard UIApplication.shared.applicationState != .active else {
            runtime.notifications.ask(for: destination, tap: runtime.notifications.tap(at: moment))
            return
        }
        let center = UNUserNotificationCenter.current()
        let status = await center.notificationSettings().authorizationStatus
        let title = last?.requests.first { $0.machineID == show.machineID && $0.nodeID == show.nodeID }?.title
        let content = NotificationAnswerNotice.content(
            title: title ?? "Ruimte", message: String(localized: "Continue here from your Apple Watch."),
            route: destination,
            seenKey: try? PushReplayLedger.nodeKey(machineID: show.machineID, nodeID: show.nodeID))
        let request = UNNotificationRequest(
            identifier: "ruimte.watch.show.\(show.machineID).\(show.nodeID)", content: content, trigger: nil)
        guard status == .authorized || status == .provisional, (try? await center.add(request)) != nil else {
            pendingShow = (destination, moment)
            return
        }
    }

    private func openPendingShow() {
        guard let show = pendingShow else { return }
        pendingShow = nil
        guard Date.now.timeIntervalSince(show.at) < Self.showFor else { return }
        runtime.notifications.ask(
            for: show.destination, tap: runtime.notifications.tap(at: show.at, for: Self.showFor))
    }

    // MARK: Timings

    private func start(_ command: WatchCommand) {
        #if DEBUG
            let timing = WatchTiming(
                commandID: command.id, kind: command.kind,
                foreground: UIApplication.shared.applicationState == .active)
            log.change(timing) {
                $0.mark(.command, at: command.issuedAt)
                $0.mark(.start, at: .now)
            }
        #endif
    }

    private func mark(_ id: String, _ stage: WatchTiming.Stage) {
        #if DEBUG
            guard let timing = log.entries.first(where: { $0.commandID == id }) else { return }
            log.change(timing) { $0.mark(stage, at: .now) }
        #endif
    }

    private func finish(_ command: WatchCommand, _ outcome: WatchOutcome) {
        #if DEBUG
            guard let timing = log.entries.first(where: { $0.commandID == command.id }) else { return }
            log.change(timing) {
                $0.mark(.outcome, at: .now)
                $0.outcome = outcome.rawValue
            }
        #endif
    }
}

/// The machines of the signed-in account, linked for one command at a time. A machine sends no push to a client with
/// an open link, so the link goes as soon as the command is done.
@MainActor private final class WatchAccountMachines: WatchMachines {
    private unowned let runtime: AppRuntime

    init(runtime: AppRuntime) { self.runtime = runtime }

    func signedIn() async -> Bool {
        await runtime.start()
        return runtime.account != nil
    }

    func seen(_ machineID: String, _ chatID: String) async {
        await runtime.session(machineID: machineID)?.markSeen(chatID)
    }

    func link(
        _ machineID: String, _ work: @escaping @MainActor (any MachineRequesting) async throws -> WatchOutcome
    ) async throws -> WatchOutcome {
        guard let session = runtime.session(machineID: machineID) else { throw WatchMachineError.unknownMachine }
        let scene = "watch-" + UUID().uuidString
        runtime.connections.setScene(scene, foreground: true)
        session.retain()
        defer {
            session.release()
            runtime.connections.setScene(scene, foreground: false)
        }
        do {
            try await session.waitForConnection(timeout: WatchInbox.connectTimeout)
        } catch {
            throw WatchMachineError.offline
        }
        return try await work(session.rpc)
    }
}

/// Takes the callbacks of WatchConnectivity, which come on a queue of its own.
private final class WatchSessionBridge: NSObject, WCSessionDelegate, Sendable {
    @MainActor var received: (Data) async -> Data = { _ in Data() }
    @MainActor var changed: () -> Void = {}

    func session(_ session: WCSession, didReceiveMessageData data: Data, replyHandler: @escaping (Data) -> Void) {
        nonisolated(unsafe) let reply = replyHandler
        Task { @MainActor in reply(await received(data)) }
    }

    /// The end of a Voice call on the watch, which has to arrive even when the iPhone was out of reach.
    func session(_ session: WCSession, didReceiveUserInfo userInfo: [String: Any] = [:]) {
        guard let data = userInfo[WatchLink.contextKey] as? Data else { return }
        Task { @MainActor in _ = await received(data) }
    }

    func session(
        _ session: WCSession, activationDidCompleteWith state: WCSessionActivationState, error: (any Error)?
    ) {
        Task { @MainActor in changed() }
    }

    func sessionWatchStateDidChange(_ session: WCSession) {
        Task { @MainActor in changed() }
    }

    func sessionDidBecomeInactive(_ session: WCSession) {}

    /// Another watch took over; the session starts again for it.
    func sessionDidDeactivate(_ session: WCSession) { session.activate() }
}

extension WatchCommand {
    /// When the person tapped, by the clock here. That is what the watch says, unless it lies ahead or further back than
    /// the watch waits for a reply. The two clocks differ then, so it counts from when it is heard.
    func tapped(heardAt now: Date) -> Date {
        (0...WatchLink.replyTimeout).contains(now.timeIntervalSince(issuedAt)) ? issuedAt : now
    }
}
