import Foundation
import Observation
import RuimteWatchLink
import RuimteWatchModel
@preconcurrency import UserNotifications
@preconcurrency import WatchConnectivity

/// The way to the Ruimte app on the iPhone. A message starts that app in the background when it does not run.
@MainActor @Observable
final class PhoneLink: WatchChannel {
    /// Whether the system said what the iPhone left behind, before which an old state could still show an account that
    /// signed out.
    private(set) var ready = false
    @ObservationIgnored private let session = WCSession.default
    @ObservationIgnored private let bridge = PhoneBridge()
    @ObservationIgnored private weak var model: WatchModel?

    var reachable: Bool { session.activationState == .activated && session.isReachable }

    func connect(_ model: WatchModel) {
        self.model = model
        bridge.activated = { [weak self] context in
            if let context { self?.receive(context) }
            self?.ready = true
            self?.model?.reachabilityChanged()
        }
        bridge.reachabilityChanged = { [weak self] in
            guard let model = self?.model else { return }
            let before = model.phone
            model.reachabilityChanged()
            if model.phone == .reachable, before != .reachable { Task { await model.read() } }
        }
        bridge.received = { [weak self] in self?.receive($0) }
        session.delegate = bridge
        session.activate()
    }

    #if DEBUG
        func skip() { ready = true }
    #endif

    private func receive(_ context: Data) {
        guard let snapshot = try? WatchLink.decode(WatchSnapshot.self, from: context) else { return }
        model?.receive(snapshot)
    }

    func send(_ command: Data) async throws -> Data {
        try await withCheckedThrowingContinuation { continuation in
            // Called on a queue of WatchConnectivity, so neither may take over the main actor from here.
            session.sendMessageData(command) { @Sendable reply in
                continuation.resume(returning: reply)
            } errorHandler: { @Sendable error in
                continuation.resume(throwing: Self.reading(error))
            }
        }
    }

    /// Only an error that says the message never left proves that nothing happened.
    nonisolated private static func reading(_ error: any Error) -> WatchChannelError {
        switch (error as? WCError)?.code {
        case .notReachable, .sessionNotActivated, .sessionNotSupported, .sessionInactive, .deviceNotPaired,
            .companionAppNotInstalled, .payloadTooLarge, .invalidParameter:
            .notDelivered
        default: .noAnswer
        }
    }
}

/// Takes the callbacks of WatchConnectivity, which come on a queue of its own.
private final class PhoneBridge: NSObject, WCSessionDelegate, Sendable {
    @MainActor var activated: (Data?) -> Void = { _ in }
    @MainActor var reachabilityChanged: () -> Void = {}
    @MainActor var received: (Data) -> Void = { _ in }

    func session(
        _ session: WCSession, activationDidCompleteWith state: WCSessionActivationState, error: (any Error)?
    ) {
        let context = session.receivedApplicationContext[WatchLink.contextKey] as? Data
        Task { @MainActor in activated(context) }
    }

    func sessionReachabilityDidChange(_ session: WCSession) {
        Task { @MainActor in reachabilityChanged() }
    }

    func session(_ session: WCSession, didReceiveApplicationContext context: [String: Any]) {
        guard let data = context[WatchLink.contextKey] as? Data else { return }
        Task { @MainActor in received(data) }
    }
}

/// Without this watchOS silences a notification from the iPhone while the app is open. The buttons under it still run on
/// the iPhone.
final class WatchNotifications: NSObject, UNUserNotificationCenterDelegate, Sendable {
    @MainActor weak var model: WatchModel?

    func userNotificationCenter(
        _ center: UNUserNotificationCenter, willPresent notification: UNNotification,
        withCompletionHandler completionHandler: @escaping @Sendable (UNNotificationPresentationOptions) -> Void
    ) {
        // The iPhone files its notifications under the machine they are about.
        let machineID = notification.request.content.threadIdentifier
        completionHandler([.banner, .sound])
        Task { @MainActor in await model?.notified(about: machineID) }
    }
}

/// The last state on disk, which holds commands of the machines and so is only readable once the watch was unlocked.
@MainActor final class SnapshotFile: WatchSnapshotStore {
    private let url = URL.applicationSupportDirectory.appending(path: "snapshot.json")

    var snapshot: WatchSnapshot? {
        get { (try? Data(contentsOf: url)).flatMap { try? WatchLink.decode(WatchSnapshot.self, from: $0) } }
        set {
            guard let newValue, newValue.account != .signedOut, let data = try? WatchLink.encode(newValue) else {
                try? FileManager.default.removeItem(at: url)
                return
            }
            try? FileManager.default.createDirectory(
                at: .applicationSupportDirectory, withIntermediateDirectories: true)
            try? data.write(to: url, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
        }
    }
}
