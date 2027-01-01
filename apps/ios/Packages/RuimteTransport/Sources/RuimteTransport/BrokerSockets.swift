import Foundation
import RuimtePulsar

/// One WebSocket that carries signaling: to a broker, or to a machine's door on the local network.
@MainActor public protocol SignalSocket: AnyObject {
    var received: ((String) -> Void)? { get set }
    var failed: ((Error) -> Void)? { get set }
    func start()
    func send(_ text: String)
    func close()
}

@MainActor public final class URLSessionSignalSocket: SignalSocket {
    public var received: ((String) -> Void)?
    public var failed: ((Error) -> Void)?
    private let socket: URLSessionWebSocketTask
    private var reader: Task<Void, Never>?
    private var writer: Task<Void, Never>?

    public init(url: URL) {
        socket = URLSession.shared.webSocketTask(with: url)
        socket.maximumMessageSize = 65_536
    }

    public func start() {
        socket.resume()
        reader = Task { [weak self] in
            guard let self else { return }
            do {
                while !Task.isCancelled {
                    let message = try await socket.receive()
                    switch message {
                    case .string(let text): received?(text)
                    case .data(let data):
                        guard let text = String(data: data, encoding: .utf8) else {
                            throw TransportFailure.invalid(TransportWords.unreadableReply)
                        }
                        received?(text)
                    @unknown default: throw TransportFailure.invalid("Unknown WebSocket message")
                    }
                }
            } catch {
                if !Task.isCancelled { failed?(error) }
            }
        }
    }

    public func send(_ text: String) {
        let previous = writer
        writer = Task { [weak self] in
            await previous?.value
            guard let self, !Task.isCancelled else { return }
            do { try await socket.send(.string(text)) } catch { if !Task.isCancelled { failed?(error) } }
        }
    }

    public func close() {
        received = nil
        failed = nil
        reader?.cancel()
        writer?.cancel()
        reader = nil
        writer = nil
        socket.cancel(with: .normalClosure, reason: nil)
    }
}

@MainActor public final class BrokerMembership {
    private var leaveAction: (() -> Void)?
    private let relayAction: (String, JSONValue) throws -> String?

    init(leave: @escaping () -> Void, relay: @escaping (String, JSONValue) throws -> String?) {
        leaveAction = leave
        relayAction = relay
    }
    public func relay(to: String, envelope: JSONValue) throws -> String? {
        guard leaveAction != nil else { return nil }
        return try relayAction(to, envelope)
    }
    public func leave() {
        let action = leaveAction
        leaveAction = nil
        action?()
    }
}

/// One socket per broker and key for every attempt at once. It stays open for `idleMilliseconds` after the last attempt
/// left it, so retrying a machine that is away does not announce the key every time: the broker allows ten
/// announcements at once and one per 6 s after that, for all machines of this device together.
@MainActor public final class BrokerSockets {
    /// Longer than the pause between two attempts at a machine that is away.
    public static let idleMilliseconds: Double = 15_000
    /// How long a socket that sat idle has to answer. The network may have changed under it without a close.
    public static let reuseAnswerMilliseconds: Double = 3_000

    public struct Member {
        public var ready: ([JSONValue]) -> Void
        public var relayed: (JSONValue) -> Void
        public var refused: (JSONValue) -> Void
        public var lost: (Error) -> Void
        public init(
            ready: @escaping ([JSONValue]) -> Void, relayed: @escaping (JSONValue) -> Void,
            refused: @escaping (JSONValue) -> Void, lost: @escaping (Error) -> Void
        ) {
            self.ready = ready
            self.relayed = relayed
            self.refused = refused
            self.lost = lost
        }
    }
    private final class Shared {
        var peer: BrokerPeer
        let socket: any SignalSocket
        var members: [UUID: Member] = [:]
        var waiting = Set<UUID>()
        var ice: JSONValue?
        var iceID: String?
        /// False once the broker refused to hand out servers, since the next attempt has to ask again.
        var reusable = true
        /// The network changed since it opened, so it serves whoever is on it and nobody after them.
        var stale = false
        var closed = false
        /// Until when the socket waits for another attempt; nil while one is on it.
        var idleUntil: Double?
        /// True from the moment an idle socket is used again until the broker says something on it.
        var unproven = false
        var cancelTimer: (() -> Void)?
        init(peer: BrokerPeer, socket: any SignalSocket) {
            self.peer = peer
            self.socket = socket
        }
    }
    private var open: [String: Shared] = [:]
    private let createSocket: @MainActor (URL) -> any SignalSocket
    private let now: () -> Double
    private let scheduler: any TransportScheduling

    public init(
        now: @escaping () -> Double = { Date().timeIntervalSince1970 * 1_000 },
        scheduler: any TransportScheduling = TaskTransportScheduler(),
        createSocket: @escaping @MainActor (URL) -> any SignalSocket = { URLSessionSignalSocket(url: $0) }
    ) {
        self.now = now
        self.scheduler = scheduler
        self.createSocket = createSocket
    }

    public func join(url: URL, signer: any SessionSigner, member: Member) throws -> BrokerMembership {
        guard url.scheme == "wss", let host = url.host, url.user == nil, url.password == nil else {
            throw TransportFailure.invalid(
                String(localized: "The broker needs a secure WebSocket URL.", bundle: .module))
        }
        let hostPort = host + (url.port.flatMap { $0 == 443 ? nil : ":\($0)" } ?? "")
        let id = url.absoluteString + " " + signer.publicKey
        let memberID = UUID()
        let shared: Shared
        let reused = reuse(id)
        let isNew = reused == nil
        if let existing = reused {
            shared = existing
        } else {
            shared = Shared(peer: BrokerPeer(host: hostPort, signer: signer), socket: createSocket(url))
            open[id] = shared
            shared.socket.received = { [weak self, weak shared] text in
                guard let self, let shared, !shared.closed else { return }
                if shared.unproven {
                    shared.unproven = false
                    shared.cancelTimer?()
                    shared.cancelTimer = nil
                }
                do {
                    let events = try shared.peer.receive(JSONValue.decode(Data(text.utf8)))
                    for event in events { try self.handle(event, id: id, shared: shared) }
                } catch { self.lose(id, shared: shared, error: error) }
            }
            shared.socket.failed = { [weak self, weak shared] error in
                guard let shared else { return }
                self?.lose(id, shared: shared, error: error)
            }
        }
        shared.members[memberID] = member
        shared.waiting.insert(memberID)
        if isNew {
            shared.socket.start()
            for event in try shared.peer.start() { try handle(event, id: id, shared: shared) }
        } else if shared.peer.isReady {
            if let ice = shared.ice, ice["expiresAt"] == .null || (ice["expiresAt"]?.numberValue ?? 0) > now() {
                Task { [weak self, weak shared] in
                    guard self != nil, let shared, !shared.closed,
                        shared.waiting.remove(memberID) != nil, let current = shared.members[memberID]
                    else { return }
                    current.ready(ice["servers"]?.arrayValue ?? [])
                }
            } else if shared.iceID == nil {
                try requestIce(shared)
                awaitAnswer(id, shared: shared)
            }
        }
        // Held strongly: a socket the network changed under is no longer in `open`, and only its members keep it.
        return BrokerMembership(
            leave: { [weak self] in
                guard let self else { return }
                shared.members.removeValue(forKey: memberID)
                shared.waiting.remove(memberID)
                if shared.members.isEmpty { self.rest(id, shared: shared) }
            },
            relay: { [weak self] to, envelope in
                guard let self, !shared.closed,
                    let frame = try shared.peer.relay(to: to, envelope: envelope)
                else { return nil }
                shared.socket.send(try wireText(frame))
                self.awaitAnswer(id, shared: shared)
                return frame["id"]?.stringValue
            })
    }

    /// A socket opened on the network before this one most likely leads nowhere, which a new attempt would wait
    /// seconds to find out.
    public func networkChanged() {
        for (id, shared) in open {
            if shared.idleUntil != nil { drop(id, shared: shared) } else { shared.stale = true }
        }
    }

    /// iOS cuts the sockets of a suspended app, and an attempt on one of those fails before it starts over on a new one.
    public func closeIdle() {
        for (id, shared) in open where shared.idleUntil != nil { drop(id, shared: shared) }
    }

    /// The open socket, unless it idled past its time: a suspended app stops the timer, not the clock.
    private func reuse(_ id: String) -> Shared? {
        guard let shared = open[id], !shared.stale else { return nil }
        guard let idleUntil = shared.idleUntil else { return shared }
        guard idleUntil > now() else {
            drop(id, shared: shared)
            return nil
        }
        shared.cancelTimer?()
        shared.cancelTimer = nil
        shared.idleUntil = nil
        shared.unproven = true
        return shared
    }

    private func rest(_ id: String, shared: Shared) {
        guard !shared.closed else { return }
        guard !shared.stale, shared.peer.isReady, shared.ice != nil, shared.reusable, !shared.unproven else {
            drop(id, shared: shared)
            return
        }
        shared.idleUntil = now() + Self.idleMilliseconds
        shared.cancelTimer = scheduler.after(milliseconds: Self.idleMilliseconds) { [weak self, weak shared] in
            guard let self, let shared else { return }
            self.drop(id, shared: shared)
        }
    }

    private func awaitAnswer(_ id: String, shared: Shared) {
        guard shared.unproven, shared.cancelTimer == nil else { return }
        shared.cancelTimer = scheduler.after(milliseconds: Self.reuseAnswerMilliseconds) { [weak self, weak shared] in
            guard let self, let shared else { return }
            self.lose(id, shared: shared, error: TransportFailure.invalid(TransportWords.setupFailed))
        }
    }

    private func requestIce(_ shared: Shared) throws {
        if let frame = try shared.peer.ice() {
            shared.iceID = try string(frame, "id")
            shared.socket.send(try wireText(frame))
        }
    }

    private func handle(_ event: BrokerPeer.Event, id: String, shared: Shared) throws {
        switch event {
        case .send(let frame):
            shared.socket.send(try wireText(frame))
            // The socket writes in order and the broker checks the proof synchronously. Asking now saves a round trip.
            if frame["type"]?.stringValue == "prove" { try requestIce(shared) }
        case .ready:
            if shared.iceID == nil { try requestIce(shared) }
        case .ice(let frame):
            guard frame["id"]?.stringValue == shared.iceID else { return }
            if let expiry = frame["expiresAt"]?.numberValue, expiry <= now() {
                throw TransportFailure.invalid(TransportWords.setupFailed)
            }
            shared.reusable = true
            settleIce(shared, frame: frame)
        case .relayed(let frame):
            for member in Array(shared.members.values) { member.relayed(frame) }
        case .refused(let frame):
            let frameID = frame["id"]?.stringValue
            if shared.peer.isReady, shared.iceID != nil, frameID == shared.iceID {
                shared.reusable = false
                settleIce(shared, frame: .object(["servers": .array([]), "expiresAt": .null]))
            } else if shared.peer.isReady, frameID != nil {
                for member in Array(shared.members.values) { member.refused(frame) }
            } else {
                throw TransportFailure.invalid(
                    frame["message"]?.stringValue
                        ?? String(
                            localized: "Too many attempts from this device. Try again later.",
                            bundle: .module))
            }
        }
    }

    private func settleIce(_ shared: Shared, frame: JSONValue) {
        shared.ice = frame
        shared.iceID = nil
        let waiting = shared.waiting
        shared.waiting.removeAll()
        for id in waiting { shared.members[id]?.ready(frame["servers"]?.arrayValue ?? []) }
    }

    private func lose(_ id: String, shared: Shared, error: Error) {
        guard !shared.closed else { return }
        let members = Array(shared.members.values)
        drop(id, shared: shared)
        for member in members { member.lost(error) }
    }

    private func drop(_ id: String, shared: Shared) {
        shared.closed = true
        if open[id] === shared { open.removeValue(forKey: id) }
        shared.cancelTimer?()
        shared.cancelTimer = nil
        shared.socket.close()
    }
}
