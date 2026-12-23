import Foundation
import Observation
import RuimteWatchLink

/// Everything the watch app knows: the last state from the iPhone, whether the iPhone is in reach, and the one answer
/// that is under way. An answer is sent at once or not at all; nothing here waits for the iPhone to come back.
@MainActor @Observable
public final class WatchModel {
    public enum Phone: Equatable, Sendable {
        /// WatchConnectivity says out of reach for a moment after every start, so that is not believed at once.
        case connecting
        case reachable
        case unreachable
    }

    /// How long a missing iPhone may take to turn up.
    public static let reachGrace: Duration = .seconds(3)
    /// How old a read may be for the buttons to open without another one.
    public static let freshFor: TimeInterval = 20

    public private(set) var phone: Phone = .connecting
    public private(set) var exchange: WatchExchange?
    /// Whether a read is under way.
    public var reading: Bool { !reads.isEmpty }
    /// Whether the state on screen is still being checked, so an empty one says nothing yet.
    public var checking: Bool { phone == .connecting || reading }
    /// Why the last read brought nothing.
    public private(set) var readFailed = false
    private var stored: WatchSnapshot?
    private var order: [String] = []
    /// Machines read since the wrist came up, whose requests may be answered.
    private var confirmed: Set<String> = []
    /// Requests answered from here, which the iPhone may still list for a moment.
    private var answered: Set<String> = []
    private var reads: [String: String?] = [:]
    @ObservationIgnored private var grace: Task<Void, Never>?
    @ObservationIgnored private let channel: any WatchChannel
    @ObservationIgnored private let store: (any WatchSnapshotStore)?
    @ObservationIgnored private let log: WatchTimingLog?
    @ObservationIgnored private let now: @MainActor () -> Date
    @ObservationIgnored private let sleep: @Sendable (Duration) async throws -> Void

    public init(
        channel: any WatchChannel, store: (any WatchSnapshotStore)? = nil, log: WatchTimingLog? = nil,
        now: @escaping @MainActor () -> Date = { Date() },
        sleep: @escaping @Sendable (Duration) async throws -> Void = { try await Task.sleep(for: $0) }
    ) {
        self.channel = channel
        self.store = store
        self.log = log
        self.now = now
        self.sleep = sleep
        stored = store?.snapshot
        arrange(afresh: true)
    }

    // MARK: What to show

    public var snapshot: WatchSnapshot? { stored }
    public var signedOut: Bool { stored?.account == .signedOut }
    /// Whether a machine runs Voice for the watch, without which there is no button for it.
    public var offersVoice: Bool { stored?.machines.contains { $0.voice == true } ?? false }
    /// The state on screen may no longer hold: it is the last one known, and nothing can be answered.
    public var stale: Bool { phone == .unreachable }

    /// A page per request, in an order that holds while a person looks: a new one joins at the end.
    public var requests: [WatchRequest] {
        let byID = Dictionary((stored?.requests ?? []).map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
        return order.compactMap { byID[$0] }.filter { !answered.contains($0.id) }
    }

    public var working: [WatchAgent] { stored?.working ?? [] }
    public var finished: [WatchAgent] { stored?.finished ?? [] }

    public func request(_ id: String) -> WatchRequest? { requests.first { $0.id == id } }

    public func machineName(_ id: String) -> String? { stored?.machine(id)?.name }

    /// Since when what is shown of a machine holds.
    public func readAt(_ machineID: String) -> Date? { stored?.machine(machineID)?.readAt }

    /// Whether the buttons of a request are open: its machine was read since the wrist came up and nothing is under way.
    /// The iPhone reads the request once more before it sends a decision.
    public func canAnswer(_ request: WatchRequest) -> Bool {
        phone == .reachable && confirmed.contains(request.machineID) && isOnline(request.machineID)
            && self.request(request.id) == request && exchange?.underWay != true
    }

    /// Whether the last read of a machine found it; true for one that was never read.
    public func isOnline(_ machineID: String) -> Bool { stored?.machine(machineID)?.online ?? true }

    public func canReply(_ agent: WatchAgent) -> Bool {
        phone == .reachable && agent.chatID != nil && exchange?.underWay != true
    }

    private func isFresh(_ machineID: String) -> Bool {
        guard let machine = stored?.machine(machineID), machine.online, let readAt = machine.readAt else {
            return false
        }
        return now().timeIntervalSince(readAt) < Self.freshFor
    }

    // MARK: What happens around it

    /// The wrist came up. The pages are put in order again, and everything is read anew.
    public func activate() async {
        confirmed = []
        arrange(afresh: true)
        reachabilityChanged()
        if phone == .reachable { await read() }
    }

    public func reachabilityChanged() {
        if channel.reachable {
            grace?.cancel()
            grace = nil
            phone = .reachable
        } else if phone != .unreachable, grace == nil {
            phone = .connecting
            grace = Task { [weak self, sleep] in
                do { try await sleep(Self.reachGrace) } catch { return }
                guard let self, !Task.isCancelled else { return }
                grace = nil
                if !channel.reachable {
                    phone = .unreachable
                    confirmed = []
                }
            }
        }
    }

    /// Looks for the iPhone again, which a person asks for from the screen that misses it.
    public func retry() async {
        if !channel.reachable, phone == .unreachable { phone = .connecting }
        reachabilityChanged()
        if phone == .reachable { await read() }
    }

    /// The latest state the iPhone left for the watch.
    public func receive(_ snapshot: WatchSnapshot) {
        if let stored, snapshot.updatedAt < stored.updatedAt { return }
        if snapshot.account == .signedOut {
            answered = []
            confirmed = []
            exchange = nil
        }
        stored = snapshot
        store?.snapshot = snapshot
        answered.formIntersection(snapshot.requests.map(\.id))
        arrange(afresh: false)
    }

    private func arrange(afresh: Bool) {
        let ids = (stored?.requests ?? [])
            .sorted { ($0.waitingSince ?? .distantPast) > ($1.waitingSince ?? .distantPast) }.map(\.id)
        let kept = afresh ? [] : order.filter(ids.contains)
        order = kept + ids.filter { !kept.contains($0) }
    }

    // MARK: Reading

    /// Reads one machine, or all of them. A second ask for the same read joins none and is dropped.
    public func read(_ machineID: String? = nil) async {
        guard phone == .reachable, !reads.values.contains(machineID) else { return }
        _ = await ask(WatchNow(machineID: machineID))
    }

    /// A notification came in while the app is open. Only its machine is read, which waits for no other.
    public func notified(about machineID: String) async {
        await read(stored?.machine(machineID) == nil ? nil : machineID)
    }

    /// A request came on screen. Its buttons open once its machine was read.
    public func open(_ request: WatchRequest) async {
        if let exchange, !exchange.underWay { self.exchange = nil }
        guard !confirmed.contains(request.machineID) else { return }
        if isFresh(request.machineID) {
            confirmed.insert(request.machineID)
        } else {
            await read(request.machineID)
        }
    }

    private func ask(_ body: WatchNow) async -> WatchReply? {
        let command = WatchCommand(action: .now(body), issuedAt: now())
        reads[command.id] = body.machineID
        defer { reads[command.id] = nil }
        do {
            let reply = try await exchangeWords(command)
            readFailed = reply.outcome != .done && reply.outcome != .signedOut
            if let read = reply.snapshot {
                confirmed.formUnion(
                    read.machines.filter { machine in
                        machine.online && (body.machineID == nil || body.machineID == machine.id)
                    }.map(\.id))
            }
            return reply
        } catch {
            readFailed = true
            return nil
        }
    }

    // MARK: Answering

    public func decide(_ decision: WatchDecision, on request: WatchRequest) async {
        guard canAnswer(request), request.kind == .approval, let approval = request.approval,
            decision == .deny || approval.complete, let reference = WatchRequestReference(request)
        else { return }
        await write(
            .approve(WatchApprove(request: reference, decision: decision)), subject: .request(request),
            act: decision == .allow ? .allow : .deny)
    }

    public func answer(_ text: String, to request: WatchRequest) async {
        let text = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard canAnswer(request), !text.isEmpty, request.kind == .question, let question = request.question,
            let reference = WatchRequestReference(request)
        else { return }
        await write(
            .answer(WatchAnswer(request: reference, questionID: question.id, text: text)), subject: .request(request),
            act: .answer)
    }

    public func reply(_ text: String, to agent: WatchAgent) async {
        let text = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard canReply(agent), !text.isEmpty, let chatID = agent.chatID else { return }
        await write(
            .send(WatchSend(machineID: agent.machineID, chatID: chatID, text: text)), subject: .chat(agent),
            act: .reply)
    }

    public enum ChatReading: Equatable, Sendable {
        case chat(WatchChat)
        case failed
        case oldPhone
    }

    /// The end of a chat, for its page to keep.
    public func readChat(_ agent: WatchAgent) async -> ChatReading {
        guard phone == .reachable, let chatID = agent.chatID else { return .failed }
        let command = WatchCommand(
            action: .chat(WatchChatRead(machineID: agent.machineID, chatID: chatID)), issuedAt: now())
        guard let reply = try? await exchangeWords(command) else { return .failed }
        if reply.outcome == .unsupported { return .oldPhone }
        guard reply.outcome == .done, let chat = reply.chat else { return .failed }
        return .chat(chat)
    }

    public func show(_ agent: WatchAgent) async {
        guard phone == .reachable, exchange?.underWay != true else { return }
        await write(
            .show(WatchShow(machineID: agent.machineID, nodeID: agent.nodeID, terminal: agent.chatID == nil)),
            subject: .chat(agent), act: .show)
    }

    public func show(_ request: WatchRequest) async {
        guard phone == .reachable, exchange?.underWay != true else { return }
        await write(
            .show(
                WatchShow(
                    machineID: request.machineID, nodeID: request.nodeID, terminal: request.kind == .terminal)),
            subject: .request(request), act: .show)
    }

    /// Asks what became of an answer that got no reply. It reads and never sends the answer again.
    public func settle() async {
        guard let open = exchange, open.state == .unconfirmed else { return }
        guard phone == .reachable else {
            await retry()
            return
        }
        change(open.commandID, to: .settling)
        let reply = await ask(WatchNow(machineID: open.subject.machineID, settling: open.commandID))
        switch reply?.settled {
        case .none, .unknown: change(open.commandID, to: .unconfirmed)
        case .unconfirmed: settleByReading(open)
        case .some(let outcome): finish(open.commandID, with: outcome)
        }
    }

    /// The machine never confirmed the answer to the iPhone either. A request it no longer lists is answered, and one it
    /// still lists was not. A message to a chat leaves no such trace.
    private func settleByReading(_ open: WatchExchange) {
        guard case .request(let request) = open.subject, open.act != .show, confirmed.contains(request.machineID),
            isOnline(request.machineID)
        else {
            change(open.commandID, to: .unconfirmed)
            return
        }
        let waits = stored?.requests.contains { $0.id == request.id } == true
        change(open.commandID, to: waits ? .failed(.refused) : .answeredElsewhere)
    }

    public func dismissExchange() {
        if exchange?.underWay != true { exchange = nil }
    }

    private func write(_ action: WatchCommand.Action, subject: WatchExchange.Subject, act: WatchExchange.Act) async {
        let command = WatchCommand(action: action, issuedAt: now())
        exchange = WatchExchange(commandID: command.id, subject: subject, act: act, state: .sending)
        do {
            finish(command.id, with: try await exchangeWords(command).outcome)
        } catch WatchChannelError.notDelivered {
            change(command.id, to: .failed(.phone))
        } catch {
            change(command.id, to: .unconfirmed)
        }
        if exchange?.state == .changed { await read(subject.machineID) }
    }

    private func finish(_ commandID: String, with outcome: WatchOutcome) {
        guard let exchange, exchange.commandID == commandID else { return }
        switch outcome {
        case .done:
            if exchange.act != .show { putAway(exchange.subject) }
            change(commandID, to: .done)
        case .answered:
            putAway(exchange.subject)
            change(commandID, to: .answeredElsewhere)
        case .changed, .incomplete: change(commandID, to: .changed)
        case .expired: change(commandID, to: .failed(.tooLate))
        case .refused, .failed: change(commandID, to: .failed(.refused))
        case .offline: change(commandID, to: .failed(.machineOffline))
        case .signedOut: change(commandID, to: .failed(.signedOut))
        case .unsupported: change(commandID, to: .failed(.oldPhone))
        case .unconfirmed, .unknown: change(commandID, to: .unconfirmed)
        }
    }

    private func putAway(_ subject: WatchExchange.Subject) {
        if case .request(let request) = subject { answered.insert(request.id) }
    }

    private func change(_ commandID: String, to state: WatchExchange.State) {
        guard exchange?.commandID == commandID else { return }
        exchange?.state = state
    }

    // MARK: The iPhone

    private func exchangeWords(_ command: WatchCommand) async throws -> WatchReply {
        let timing = WatchTiming(commandID: command.id, kind: command.kind, side: .watch)
        mark(timing, .command, at: command.issuedAt)
        mark(timing, .linkUp)
        do {
            let answer = try await deliver(try WatchLink.encode(command))
            mark(timing, .answered)
            let reply = try WatchLink.decode(WatchReply.self, from: answer)
            finish(timing, reply.outcome.rawValue)
            if let timings = reply.timings { log?.adopt(timings) }
            if let snapshot = reply.snapshot { receive(snapshot) }
            return reply
        } catch {
            finish(timing, (error as? WatchChannelError) == .notDelivered ? "not-delivered" : "no-answer")
            throw error
        }
    }

    private func deliver(_ data: Data) async throws -> Data {
        // Decided by whichever comes first; WatchConnectivity cannot take a message back, so its task is left behind.
        let race = FirstAnswer()
        let sending = Task { [channel] in
            do { race.settle(.success(try await channel.send(data))) } catch { race.settle(.failure(error)) }
        }
        let limit = Task { [sleep] in
            do { try await sleep(.seconds(WatchLink.replyTimeout)) } catch { return }
            race.settle(.failure(WatchChannelError.noAnswer))
        }
        defer {
            sending.cancel()
            limit.cancel()
        }
        return try await race.value()
    }

    private func mark(_ timing: WatchTiming, _ stage: WatchTiming.Stage, at date: Date? = nil) {
        let date = date ?? now()
        log?.change(timing) { $0.mark(stage, at: date) }
    }

    private func finish(_ timing: WatchTiming, _ outcome: String) {
        let date = now()
        log?.change(timing) {
            $0.mark(.outcome, at: date)
            $0.outcome = outcome
        }
    }
}

@MainActor private final class FirstAnswer {
    private var result: Result<Data, any Error>?
    private var waiting: CheckedContinuation<Data, any Error>?

    func settle(_ next: Result<Data, any Error>) {
        guard result == nil else { return }
        result = next
        waiting?.resume(with: next)
        waiting = nil
    }

    func value() async throws -> Data {
        if let result { return try result.get() }
        return try await withCheckedThrowingContinuation { waiting = $0 }
    }
}
