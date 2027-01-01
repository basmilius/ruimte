import Foundation
import RuimtePulsar
import os

@MainActor public protocol MachineRequesting: AnyObject {
    func request(_ type: WireRequest, payload: JSONValue) async throws -> JSONValue
    func request(_ type: WireRequest, payload: JSONValue, onResult: @escaping @MainActor @Sendable (JSONValue) -> Void)
        async throws -> JSONValue
    func subscribe(_ event: WireEvent, handler: @escaping @MainActor @Sendable (JSONValue) -> Void) -> () -> Void
    /// Hands over the raw payload of an event that failed validation, which a newer machine may send. A subscriber
    /// can then read its state again instead of waiting on an event that never arrives.
    func subscribeRejected(_ event: WireEvent, handler: @escaping @MainActor @Sendable (JSONValue) -> Void)
        -> () -> Void
    /// Every binary frame of a live stream, in the order the machine sent them.
    func subscribeLiveFrames(_ handler: @escaping @MainActor @Sendable (LiveFrame) -> Void) -> () -> Void
    func acquireSubscription(start: WireRequest, stop: WireRequest, payload: JSONValue, stopPayload: JSONValue)
        -> MachineSubscription
    func acquireAttachment(_ area: AttachmentArea, id: String) -> MachineAttachment
    func observeConnection(_ handler: @escaping @MainActor @Sendable (Bool) -> Void) -> () -> Void
    /// One piece of `bytes.read`, as a binary reply where the machine sends those.
    func readBytes(_ payload: JSONValue) async throws -> BytesPiece
}

/// The two areas whose nodes a client attaches to and detaches from, each with its own requests and the payload key
/// that names the node.
public enum AttachmentArea: String, Sendable {
    case chat
    case session

    var attach: WireRequest {
        switch self {
        case .chat: .chatAttach
        case .session: .sessionAttach
        }
    }
    var detach: WireRequest {
        switch self {
        case .chat: .chatDetach
        case .session: .sessionDetach
        }
    }
    var idKey: String {
        switch self {
        case .chat: "chatId"
        case .session: "sessionId"
        }
    }
}

@MainActor public final class MachineSubscription {
    private var startAction: (() async throws -> JSONValue)?
    private var releaseAction: (() async -> Void)?
    init(start: @escaping () async throws -> JSONValue, release: @escaping () async -> Void) {
        startAction = start
        releaseAction = release
    }
    @discardableResult public func refresh() async throws -> JSONValue {
        guard let startAction else { throw MachineClientError.disconnected }
        return try await startAction()
    }
    public func release() async {
        let action = releaseAction
        releaseAction = nil
        startAction = nil
        await action?()
    }
}

@MainActor public final class MachineAttachment {
    private var snapshotAction:
        ((JSONValue, @escaping @MainActor @Sendable (JSONValue) -> Void) async throws -> JSONValue)?
    private var releaseAction: (() async -> Void)?
    init(
        snapshot: @escaping (JSONValue, @escaping @MainActor @Sendable (JSONValue) -> Void) async throws -> JSONValue,
        release: @escaping () async -> Void
    ) {
        snapshotAction = snapshot
        releaseAction = release
    }
    public func snapshot(payload: JSONValue, onSnapshot: @escaping @MainActor @Sendable (JSONValue) -> Void = { _ in })
        async throws -> JSONValue
    {
        guard let snapshotAction else { throw MachineClientError.disconnected }
        return try await snapshotAction(payload, onSnapshot)
    }
    public func release() async {
        let release = releaseAction
        releaseAction = nil
        snapshotAction = nil
        await release?()
    }
}

@MainActor extension MachineRequesting {
    public func request(
        _ type: WireRequest, payload: JSONValue, onResult: @escaping @MainActor @Sendable (JSONValue) -> Void
    ) async throws -> JSONValue {
        let result = try await request(type, payload: payload)
        onResult(result)
        return result
    }

    public func acquireSubscription(start: WireRequest, stop: WireRequest, payload: JSONValue, stopPayload: JSONValue)
        -> MachineSubscription
    {
        MachineSubscription(
            start: { [weak self] in
                guard let self else { throw MachineClientError.disconnected }
                return try await self.request(start, payload: payload)
            }, release: { [weak self] in _ = try? await self?.request(stop, payload: stopPayload) })
    }
    public func acquireAttachment(_ area: AttachmentArea, id: String) -> MachineAttachment {
        MachineAttachment(
            snapshot: { [weak self] payload, onSnapshot in
                guard let self else { throw MachineClientError.disconnected }
                let result = try await self.request(area.attach, payload: payload)
                onSnapshot(result)
                return result
            },
            release: { [weak self] in
                _ = try? await self?.request(area.detach, payload: .object([area.idKey: .string(id)]))
            })
    }
    public func request(_ type: WireRequest) async throws -> JSONValue {
        try await request(type, payload: .object([:]))
    }
    public func observeConnection(_ handler: @escaping @MainActor @Sendable (Bool) -> Void) -> () -> Void {
        handler(true)
        return {}
    }
    public func subscribeRejected(_ event: WireEvent, handler: @escaping @MainActor @Sendable (JSONValue) -> Void)
        -> () -> Void
    { {} }
    public func subscribeLiveFrames(_ handler: @escaping @MainActor @Sendable (LiveFrame) -> Void) -> () -> Void { {} }
    public func readBytes(_ payload: JSONValue) async throws -> BytesPiece {
        try BytesPiece(json: try WireRequest.bytesRead.validateResult(try await request(.bytesRead, payload: payload)))
    }
}

public enum MachineClientError: Error, LocalizedError, Sendable, Equatable {
    case disconnected
    case timeout(String)
    case server(code: String, message: String)
    case invalid(String)

    public var errorDescription: String? {
        switch self {
        case .disconnected:
            String(localized: "The machine is reconnecting. Try again when it is connected.", bundle: .module)
        case .timeout(let request): String(localized: "The machine did not answer \(request) in time.", bundle: .module)
        case .server(_, let message), .invalid(let message): message
        }
    }
}

@MainActor public final class MachineClient: MachineRequesting {
    /// Only requests that read may time out. A mutation may still be running on the machine, such as a push behind a
    /// slow hook, and a timeout would invite a second press that runs it twice. It ends when the link closes.
    public static let timedRequests: Set<WireRequest> = [
        .serverHello, .serverPing, .pushAttention, .sessionAttach, .sessionList, .browserDevServers, .deviceList,
        .deviceDetail, .chatHistory, .chatAttach, .chatTurnDiff, .chatForkInfo, .chatSubagent, .chatList, .skillsList,
        .providerList, .projectSidebar, .projectList, .projectOpen, .drawingPaths, .drawingOpen,
        .diagramLayout, .diagramOpen, .fsBrowse, .fsSearch, .fsGrep, .fsList, .fsRead, .bytesRead, .gitWorktreeList,
        .gitStatus, .gitDiff, .gitRefs, .gitRepos, .gitLog, .gitConflicts, .gitConflict, .gitCapabilities,
        .usageSummary, .usageLimits, .processesListAlerts, .endpointInfo, .authSessions, .clientList, .taskList,
        .agentChildren, .homeWatch,
        .planList, .artifactList, .artifactGet, .designPage,
    ]

    private static let log = Logger(subsystem: "app.ruimte.mobile", category: "wire")

    private struct Pending {
        let type: WireRequest
        let continuation: CheckedContinuation<JSONValue, Error>
        let onResult: (@MainActor @Sendable (JSONValue) -> Void)?
        let sentAt: Double
        // Asked by `readBytes`, which alone takes a binary reply.
        var binary = false
        var cancelTimeout: () -> Void = {}
        // What `heard` had counted when the timer was set.
        var heardAt = 0
        var renewals = 0
    }
    /// `heard` counts pieces of any frame, so a terminal streaming output would renew an unanswered read forever.
    /// Past this many renewals a read times out whatever else is arriving.
    static let maxTimeoutRenewals = 8
    /// How long a read waits in silence before it times out.
    public nonisolated static let requestTimeoutMs: Double = 15_000
    private struct Subscription {
        var owners: Set<UUID>
        let start: WireRequest
        let stop: WireRequest
        let payload: JSONValue
        let stopPayload: JSONValue
    }
    private var remoteSubscriptions: [String: Subscription] = [:]
    private let send: (String) throws -> Void
    private let scheduler: any TransportScheduling
    private let now: @MainActor () -> Double
    private var pending: [String: Pending] = [:]
    // The bytes of a binary reply, held from its arrival until `readBytes` resumes and takes them.
    private var binaryBodies: [String: Data] = [:]
    private var attachments: [String: Set<UUID>] = [:]
    private var subscribers: [WireEvent: [UUID: @MainActor @Sendable (JSONValue) -> Void]] = [:]
    private var rejectedSubscribers: [WireEvent: [UUID: @MainActor @Sendable (JSONValue) -> Void]] = [:]
    private var liveSubscribers: [UUID: @MainActor @Sendable (LiveFrame) -> Void] = [:]
    private var observers: [UUID: @MainActor @Sendable (Bool) -> Void] = [:]
    private var incoming: Task<Void, Never>?
    private var connectionGeneration = 0
    private var heardCount = 0
    private enum HeldFrame {
        case text(String)
        case binary(Data)
    }
    // From `linkOpened` until `connected`; nil while no link is opening.
    private var held: [HeldFrame]?
    private var features: Set<String> = []
    private var route: LinkRoute?
    public private(set) var isConnected: Bool
    public var pendingRequestCount: Int { pending.count }

    public init(
        send: @escaping (String) throws -> Void, scheduler: any TransportScheduling = TaskTransportScheduler(),
        connected: Bool = false,
        now: @escaping @MainActor () -> Double = { ProcessInfo.processInfo.systemUptime * 1_000 }
    ) {
        self.send = send
        self.scheduler = scheduler
        self.now = now
        isConnected = connected
    }

    /// The link opened, but what sends on it is not ready yet and `connected()` follows. A frame that arrives in
    /// between waits for it instead of being dropped, since an event the machine sends once would be lost.
    public func linkOpened() {
        guard !isConnected, held == nil else { return }
        held = []
    }

    public func setFeatures(_ features: [String]) {
        self.features = Set(features)
    }

    /// The route the link last said, for the path a request's wait is measured under.
    public func setRoute(_ route: LinkRoute?) {
        self.route = route
    }

    /// Whether the machine behind the link names this request. False while no link is open. Check any request newer
    /// than 0.18.0 here before sending it; never read the refusal of an unknown request.
    public func answers(_ type: WireRequest) -> Bool {
        features.contains(type.rawValue)
    }

    public func connected() {
        guard !isConnected else { return }
        isConnected = true
        let frames = held ?? []
        held = nil
        for frame in frames { enqueue(frame) }
        for observer in Array(observers.values) { observer(true) }
    }

    public func disconnected(error: Error? = nil) {
        held = nil
        features = []
        connectionGeneration += 1
        incoming?.cancel()
        incoming = nil
        let wasConnected = isConnected
        isConnected = false
        // Mutations may already have reached the daemon; never replay them on a new connection.
        for id in Array(pending.keys) { finish(id, result: .failure(error ?? MachineClientError.disconnected)) }
        if wasConnected { for observer in Array(observers.values) { observer(false) } }
    }

    public func shutdown() {
        disconnected()
        subscribers.removeAll()
        rejectedSubscribers.removeAll()
        liveSubscribers.removeAll()
        attachments.removeAll()
        remoteSubscriptions.removeAll()
        observers.removeAll()
    }

    public func request(_ type: WireRequest, payload: JSONValue) async throws -> JSONValue {
        try await routedRequest(type, payload: payload, onResult: nil)
    }

    public func request(
        _ type: WireRequest, payload: JSONValue, onResult: @escaping @MainActor @Sendable (JSONValue) -> Void
    ) async throws -> JSONValue {
        try await routedRequest(type, payload: payload, onResult: onResult)
    }

    public func readBytes(_ payload: JSONValue) async throws -> BytesPiece {
        guard case .object(var fields) = payload else { throw MachineClientError.invalid("Invalid bytes request") }
        fields["binary"] = .bool(true)
        fields["acceptEncoding"] = .string(Self.bytesEncoding)
        let id = UUID().uuidString
        let result = try await routedRequest(
            .bytesRead, payload: .object(fields), onResult: nil, id: id, binary: true)
        guard let data = binaryBodies.removeValue(forKey: id) else {
            throw MachineClientError.invalid(TransportWords.unreadablePiece)
        }
        guard let encoding = result["encoding"]?.stringValue else { return try BytesPiece(header: result, data: data) }
        guard encoding == Self.bytesEncoding, let inflated = await Self.inflated(data) else {
            throw MachineClientError.invalid(TransportWords.unreadablePiece)
        }
        return try BytesPiece(header: result, data: inflated)
    }

    private static let bytesEncoding = "deflate-raw"

    /// Off the main actor, since a document asks for many pieces after each other.
    @concurrent private static func inflated(_ data: Data) async -> Data? {
        try? DirectFraming.inflateBytes(data, maxBytes: Int(WireConstants.bytesChunkMax))
    }

    private func routedRequest(
        _ type: WireRequest, payload: JSONValue, onResult: (@MainActor @Sendable (JSONValue) -> Void)?,
        id: String = UUID().uuidString, binary: Bool = false
    ) async throws -> JSONValue {
        try Task.checkCancellation()
        guard isConnected else { throw MachineClientError.disconnected }
        let checked = try type.validatePayload(payload)
        let frame = JSONValue.object(["id": .string(id), "type": .string(type.rawValue), "payload": checked])
        let text = String(decoding: try frame.encoded(), as: UTF8.self)
        return try await withTaskCancellationHandler {
            try await withCheckedThrowingContinuation { continuation in
                if Task.isCancelled {
                    continuation.resume(throwing: CancellationError())
                    return
                }
                pending[id] = Pending(
                    type: type, continuation: continuation, onResult: onResult, sentAt: now(), binary: binary)
                if Self.timedRequests.contains(type) { armTimeout(id, type: type) }
                do { try send(text) } catch { finish(id, result: .failure(error)) }
            }
        } onCancel: { [weak self] in
            Task { @MainActor in self?.finish(id, result: .failure(CancellationError())) }
        }
    }

    /// A piece of any frame arrived. A timed request times out on silence rather than on its whole reply, which over
    /// a slow link can take longer than the timeout to come in.
    public func heard() {
        heardCount += 1
    }

    private func armTimeout(_ id: String, type: WireRequest) {
        pending[id]?.cancelTimeout()
        pending[id]?.heardAt = heardCount
        pending[id]?.cancelTimeout = scheduler.after(milliseconds: Self.requestTimeoutMs) { [weak self] in
            guard let self, let request = pending[id] else { return }
            if request.heardAt == heardCount || request.renewals >= Self.maxTimeoutRenewals {
                LinkProblems.report(.timeout(request: type.rawValue))
                finish(id, result: .failure(MachineClientError.timeout(type.rawValue)))
            } else {
                pending[id]?.renewals += 1
                armTimeout(id, type: type)
            }
        }
    }

    public func acquireSubscription(start: WireRequest, stop: WireRequest, payload: JSONValue, stopPayload: JSONValue)
        -> MachineSubscription
    {
        let key = stop.rawValue + ":" + String(decoding: (try? stopPayload.encoded()) ?? Data(), as: UTF8.self)
        let owner = UUID()
        if remoteSubscriptions[key] == nil {
            remoteSubscriptions[key] = Subscription(
                owners: [], start: start, stop: stop, payload: payload, stopPayload: stopPayload)
        }
        remoteSubscriptions[key]?.owners.insert(owner)
        return MachineSubscription(
            start: { [weak self] in
                guard let self, self.remoteSubscriptions[key]?.owners.contains(owner) == true else {
                    throw MachineClientError.disconnected
                }
                return try await self.request(start, payload: payload)
            },
            release: { [weak self] in
                guard let self, self.remoteSubscriptions[key]?.owners.remove(owner) != nil,
                    self.remoteSubscriptions[key]?.owners.isEmpty == true
                else { return }
                self.remoteSubscriptions.removeValue(forKey: key)
                _ = try? await self.request(stop, payload: stopPayload)
                // A recursive file watch may have replaced its children's watches on the daemon.
                for subscription in Array(self.remoteSubscriptions.values) where subscription.stop == stop {
                    _ = try? await self.request(subscription.start, payload: subscription.payload)
                }
            })
    }

    public func acquireAttachment(_ area: AttachmentArea, id: String) -> MachineAttachment {
        let key = "\(area.rawValue):\(id)"
        let owner = UUID()
        attachments[key, default: []].insert(owner)
        return MachineAttachment(
            snapshot: { [weak self] payload, onSnapshot in
                guard let self, self.attachments[key]?.contains(owner) == true else {
                    throw MachineClientError.disconnected
                }
                return try await self.routedRequest(area.attach, payload: payload, onResult: onSnapshot)
            },
            release: { [weak self] in
                guard let self, self.attachments[key]?.remove(owner) != nil else { return }
                if self.attachments[key]?.isEmpty == true {
                    self.attachments.removeValue(forKey: key)
                    _ = try? await self.request(area.detach, payload: .object([area.idKey: .string(id)]))
                }
            })
    }

    public func subscribe(_ event: WireEvent, handler: @escaping @MainActor @Sendable (JSONValue) -> Void) -> () -> Void
    {
        let id = UUID()
        subscribers[event, default: [:]][id] = handler
        return { [weak self] in
            self?.subscribers[event]?.removeValue(forKey: id)
            if self?.subscribers[event]?.isEmpty == true { self?.subscribers.removeValue(forKey: event) }
        }
    }

    public func subscribeRejected(_ event: WireEvent, handler: @escaping @MainActor @Sendable (JSONValue) -> Void)
        -> () -> Void
    {
        let id = UUID()
        rejectedSubscribers[event, default: [:]][id] = handler
        return { [weak self] in
            guard let self else { return }
            rejectedSubscribers[event]?.removeValue(forKey: id)
            if rejectedSubscribers[event]?.isEmpty == true { rejectedSubscribers.removeValue(forKey: event) }
        }
    }

    public func subscribeLiveFrames(_ handler: @escaping @MainActor @Sendable (LiveFrame) -> Void) -> () -> Void {
        let id = UUID()
        liveSubscribers[id] = handler
        return { [weak self] in self?.liveSubscribers.removeValue(forKey: id) }
    }

    public func observeConnection(_ handler: @escaping @MainActor @Sendable (Bool) -> Void) -> () -> Void {
        let id = UUID()
        observers[id] = handler
        handler(isConnected)
        return { [weak self] in self?.observers.removeValue(forKey: id) }
    }

    @discardableResult public func receiveInOrder(_ text: String) -> Task<Void, Never> {
        enqueue(.text(text))
    }

    @discardableResult public func receiveBinaryInOrder(_ frame: Data) -> Task<Void, Never> {
        enqueue(.binary(frame))
    }

    @discardableResult private func enqueue(_ frame: HeldFrame) -> Task<Void, Never> {
        guard isConnected else {
            held?.append(frame)
            return Task {}
        }
        let previous = incoming
        let generation = connectionGeneration
        // Await delivery as well as decoding: a snapshot must precede its following deltas.
        let task = Task.detached(priority: .userInitiated) { [weak self] in
            await previous?.value
            guard !Task.isCancelled else { return }
            switch frame {
            case .text(let text):
                guard let decoded = try? JSONValue.decode(Data(text.utf8)) else {
                    await self?.unreadable(text, generation: generation)
                    return
                }
                await self?.receive(decoded, generation: generation)
            case .binary(let data):
                if let live = LiveFrame(data) {
                    await self?.receive(live, generation: generation)
                } else if let reply = BytesReply(data) {
                    await self?.receive(reply, generation: generation)
                }
            }
        }
        incoming = task
        return task
    }

    /// A frame that does not decode has no `id` to read, but a reply still names its request, which would otherwise
    /// wait for a timer or, for a mutation, for the link to close.
    private func unreadable(_ text: String, generation: Int) {
        guard generation == connectionGeneration else { return }
        let replied = pending.keys.filter { text.contains(#""id":"\#($0)""#) }
        let count = replied.count
        Self.log.error("Dropped a frame that does not decode, which answered \(count, privacy: .public) requests")
        for id in replied {
            finish(id, result: .failure(MachineClientError.invalid(TransportWords.unreadableReply)))
        }
    }

    private func receive(_ reply: BytesReply, generation: Int) {
        guard generation == connectionGeneration, let request = pending[reply.id], request.binary else { return }
        measure(request)
        binaryBodies[reply.id] = reply.data
        finish(reply.id, result: .success(reply.header))
    }

    private func receive(_ frame: LiveFrame, generation: Int) {
        guard generation == connectionGeneration else { return }
        for handler in Array(liveSubscribers.values) { handler(frame) }
    }

    private func receive(_ frame: JSONValue, generation: Int) {
        guard generation == connectionGeneration else { return }
        receive(frame)
    }

    /// Internal for the tests of `LinkMeasures`, whose observer the detached task of `enqueue` does not inherit.
    func receive(_ frame: JSONValue) {
        if let id = frame["id"]?.stringValue {
            guard let request = pending[id] else { return }
            measure(request)
            do {
                let reply = try WireSchema.validate("ReplySchema", frame)
                if reply["ok"] == .bool(true), let value = reply["result"] {
                    finish(id, result: .success(try request.type.validateResult(value)))
                } else if let code = reply["error"]?["code"]?.stringValue,
                    let message = reply["error"]?["message"]?.stringValue
                {
                    finish(id, result: .failure(MachineClientError.server(code: code, message: message)))
                } else {
                    throw MachineClientError.invalid(TransportWords.unreadableReply)
                }
            } catch {
                let type = request.type.rawValue
                let reason = error.localizedDescription
                Self.log.error("Rejected a reply to \(type, privacy: .public): \(reason, privacy: .public)")
                finish(id, result: .failure(error))
            }
            return
        }
        guard frame["type"] == .string("event"), let name = frame["event"]?.stringValue,
            let event = WireEvent(rawValue: name), let input = frame["payload"]
        else { return }
        let payload: JSONValue
        do {
            payload = try event.validatePayload(input)
        } catch {
            let reason = String(describing: error)
            Self.log.error("Dropped an invalid \(name, privacy: .public) event: \(reason, privacy: .public)")
            for handler in Array(rejectedSubscribers[event]?.values ?? [:].values) { handler(input) }
            return
        }
        for handler in Array(subscribers[event]?.values ?? [:].values) { handler(payload) }
    }

    /// Only a reply comes here; a request that timed out or lost its link is never measured. Only a read says how
    /// quick the link is: a mutation may wait on a hook, and `bytes.read` comes as pieces, dozens a second for a video.
    private func measure(_ request: Pending) {
        guard Self.timedRequests.contains(request.type), request.type != .bytesRead else { return }
        LinkMeasures.record(.answered(path: LinkPath(route), milliseconds: max(0, now() - request.sentAt)))
    }

    private func finish(_ id: String, result: Result<JSONValue, Error>) {
        guard let request = pending.removeValue(forKey: id) else { return }
        request.cancelTimeout()
        if case .success(let value) = result { request.onResult?(value) }
        request.continuation.resume(with: result)
    }
}

public struct MachineResource: Sendable, Equatable {
    public let data: Data
    public let mime: String
    public init(data: Data, mime: String) {
        self.data = data
        self.mime = mime
    }
}

@MainActor extension MachineRequesting {
    /// Writes a resource to a new file as it arrives, for one too large to hold in memory. Pieces are asked `ahead` at
    /// once, which stays under the machine's output gate. A resource that changes halfway fails the download, and what
    /// was written stays for the caller to remove.
    public func downloadResource(
        _ resource: JSONValue, to url: URL, maxBytes: Int, chunkBytes: Int = Int(WireConstants.bytesChunkMax),
        ahead: Int = 3
    ) async throws {
        let length = min(max(chunkBytes, 1), Int(WireConstants.bytesChunkMax))
        let piece = { @MainActor (offset: Int) async throws -> BytesPiece in
            try await self.readBytes(
                .object([
                    "resource": resource, "offset": .number(Double(offset)), "length": .number(Double(length)),
                ]))
        }
        var attributes: [FileAttributeKey: Any] = [:]
        #if os(iOS)
            // Still written after the phone locks, unlike a file under complete protection.
            attributes[.protectionKey] = FileProtectionType.completeUnlessOpen
        #endif
        guard
            FileManager.default.createFile(
                atPath: url.path(percentEncoded: false), contents: nil, attributes: attributes)
        else { throw CocoaError(.fileWriteUnknown) }
        let handle = try FileHandle(forWritingTo: url)
        defer { try? handle.close() }

        let first = try await piece(0)
        guard first.size <= maxBytes else {
            throw MachineClientError.invalid(
                String(localized: "This file is too large to load over this connection.", bundle: .module))
        }
        var waiting: [Task<BytesPiece, any Error>] = []
        defer { for task in waiting { task.cancel() } }
        var current = first
        var written = 0
        var asked = length
        while true {
            try Task.checkCancellation()
            guard current.version == first.version, current.size == first.size, current.offset == written else {
                throw MachineClientError.invalid(
                    String(localized: "The file changed while it was loading.", bundle: .module))
            }
            guard current.data.count == min(length, first.size - written) else {
                throw MachineClientError.invalid(TransportWords.unreadablePiece)
            }
            try handle.write(contentsOf: current.data)
            written += current.data.count
            if written == first.size { return }
            while waiting.count < max(ahead, 1), asked < first.size {
                let offset = asked
                waiting.append(Task { try await piece(offset) })
                asked += length
            }
            let next = waiting.removeFirst()
            current = try await withTaskCancellationHandler {
                try await next.value
            } onCancel: {
                next.cancel()
            }
        }
    }

    public func readResource(
        _ resource: JSONValue, chunkBytes: Int = Int(WireConstants.bytesChunkMax),
        maxBytes: Int = Int(WireConstants.bytesReadMaxBytes), restarts: Int = 1
    ) async throws -> MachineResource {
        let length = min(chunkBytes, Int(WireConstants.bytesChunkMax))
        // A model an agent attached to its chat is the largest resource a client reads whole.
        let limit = min(maxBytes, max(Int(WireConstants.bytesReadMaxBytes), WireConstants.chatModelMaxBytes))
        // A piece of another version, size or type than the first starts the read over.
        reading: for _ in 0...min(restarts, 3) {
            var data = Data()
            var first: BytesPiece?
            while true {
                try Task.checkCancellation()
                let piece = try await readBytes(
                    .object([
                        "resource": resource, "offset": .number(Double(data.count)), "length": .number(Double(length)),
                    ]))
                guard piece.size <= limit else {
                    throw MachineClientError.invalid(
                        String(localized: "This file is too large to load over this connection.", bundle: .module))
                }
                let pinned = first ?? piece
                first = pinned
                guard piece.version == pinned.version, piece.size == pinned.size, piece.mime == pinned.mime,
                    piece.offset == data.count
                else { continue reading }
                guard piece.data.count <= length, data.count + piece.data.count <= piece.size else {
                    throw MachineClientError.invalid(TransportWords.unreadablePiece)
                }
                data.append(piece.data)
                if data.count == piece.size {
                    return MachineResource(data: data, mime: piece.mime)
                }
                if piece.data.isEmpty {
                    throw MachineClientError.invalid(
                        String(localized: "The file stopped loading before the end. Try again.", bundle: .module))
                }
            }
        }
        throw MachineClientError.invalid(String(localized: "The file changed while it was loading.", bundle: .module))
    }
}
