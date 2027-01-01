import Foundation
import RuimtePulsar
import RuimteTransport
import RuimteWatchLink

enum WatchMachineError: Error {
    case unknownMachine
    case offline
}

/// The machines of the account as the relay reaches them, which a test replaces.
@MainActor protocol WatchMachines: AnyObject {
    /// Restores the account in an app the watch just woke; false without one.
    func signedIn() async -> Bool
    /// Runs `work` over a link that is held no longer than that.
    func link(
        _ machineID: String, _ work: @escaping @MainActor (any MachineRequesting) async throws -> WatchOutcome
    ) async throws -> WatchOutcome
    /// A person read this chat, said while its link is up.
    func seen(_ machineID: String, _ chatID: String) async
}

/// The rules for an answer from the watch. It knows three writes to a machine, for a chat alone, and reads the request
/// again before each decision.
@MainActor final class WatchDesk {
    /// Tool calls count too, so a last question further back than this is left out.
    private static let historyLimit = 100

    private let machines: any WatchMachines
    private let ledger: WatchLedger
    private let now: @MainActor () -> Date
    private let sleep: @Sendable (Duration) async throws -> Void
    private var running: [String: Task<WatchOutcome, Never>] = [:]
    /// The machine took a request, which the usage counts.
    var landed: (WireRequest) -> Void = { _ in }
    var linked: (String) -> Void = { _ in }
    var answered: (String) -> Void = { _ in }

    init(
        machines: any WatchMachines, ledger: WatchLedger, now: @escaping @MainActor () -> Date = { Date() },
        sleep: @escaping @Sendable (Duration) async throws -> Void = { try await Task.sleep(for: $0) }
    ) {
        self.machines = machines
        self.ledger = ledger
        self.now = now
        self.sleep = sleep
    }

    /// Runs a write once. A repeat gets the outcome of the first run, also after the app was started again.
    func perform(_ command: WatchCommand) async -> WatchOutcome {
        if let run = running[command.id] { return await run.value }
        if let outcome = ledger.outcome(of: command.id) { return outcome }
        // Counted from here as well, so a watch whose clock runs ahead gets no longer window.
        let expiresAt = min(command.expiresAt, now().addingTimeInterval(WatchLink.answerWindow))
        guard now() < expiresAt else { return .expired }
        let run = Task { await limited(command, expiresAt: expiresAt) }
        running[command.id] = run
        defer { running[command.id] = nil }
        return await run.value
    }

    /// Reads the end of a chat. It changes nothing on the machine, so it needs no ledger.
    func read(_ chat: WatchChatRead, for commandID: String) async -> (outcome: WatchOutcome, chat: WatchChat?) {
        let result = await WatchLimit.run(.seconds(WatchLink.answerWindow), sleep: sleep) {
            await self.end(of: chat, for: commandID)
        }
        return result ?? (.offline, nil)
    }

    private func end(of chat: WatchChatRead, for commandID: String) async -> (outcome: WatchOutcome, chat: WatchChat?) {
        guard await machines.signedIn() else { return (.signedOut, nil) }
        var end: WatchChat?
        do {
            let outcome = try await machines.link(chat.machineID) { client in
                self.linked(commandID)
                guard try await self.chat(chat.chatID, client) != nil else { return .refused }
                let attachment = client.acquireAttachment(.chat, id: chat.chatID)
                let result: Result<JSONValue, any Error>
                do {
                    result = .success(
                        try await attachment.snapshot(
                            payload: .object([
                                "chatId": .string(chat.chatID), "historyLimit": .number(Double(Self.historyLimit)),
                            ])))
                } catch { result = .failure(error) }
                await withTaskCancellationShield { await attachment.release() }
                let thread = try result.get().decoded(as: ChatAttachResult.self)
                end = WatchProse.chat(thread.items, running: thread.info.running)
                self.answered(commandID)
                await self.machines.seen(chat.machineID, chat.chatID)
                return .done
            }
            return (outcome, end)
        } catch WatchMachineError.unknownMachine {
            return (.refused, nil)
        } catch WatchMachineError.offline {
            return (.offline, nil)
        } catch {
            return (.failed, nil)
        }
    }

    /// How a command ended that the watch never heard back about. One that never came is refused from here on.
    func settle(_ id: String) async -> WatchOutcome {
        if let run = running[id] { return await run.value }
        return ledger.settle(id, at: now())
    }

    private func limited(_ command: WatchCommand, expiresAt: Date) async -> WatchOutcome {
        let outcome = await WatchLimit.run(.seconds(expiresAt.timeIntervalSince(now())), sleep: sleep) {
            await self.run(command, expiresAt: expiresAt)
        }
        return outcome ?? ledger.settle(command.id, at: now())
    }

    private func run(_ command: WatchCommand, expiresAt: Date) async -> WatchOutcome {
        guard await machines.signedIn() else { return .signedOut }
        do {
            switch command.action {
            case .approve(let approve):
                return try await machines.link(approve.request.machineID) { client in
                    self.linked(command.id)
                    let request: NowRequest
                    switch try await self.read(approve.request, client) {
                    case .outcome(let outcome): return outcome
                    case .waiting(let waiting): request = waiting
                    }
                    guard let approval = request.approval else { return .refused }
                    if approve.decision == .allow, !WatchState.isComplete(approval) { return .incomplete }
                    let decision: ApprovalDecision = approve.decision == .allow ? .allow : .deny
                    return try await self.write(
                        command.id, .chatApprove,
                        request.approvePayload(chatID: approve.request.chatID, decision: decision), client,
                        expiresAt: expiresAt)
                }
            case .answer(let answer):
                let text = answer.text.trimmingCharacters(in: .whitespacesAndNewlines)
                guard !text.isEmpty else { return .refused }
                return try await machines.link(answer.request.machineID) { client in
                    self.linked(command.id)
                    let request: NowRequest
                    switch try await self.read(answer.request, client) {
                    case .outcome(let outcome): return outcome
                    case .waiting(let waiting): request = waiting
                    }
                    guard request.inlineQuestion?.id == answer.questionID else { return .refused }
                    return try await self.write(
                        command.id, .chatAnswer,
                        request.answerPayload(chatID: answer.request.chatID, answers: [answer.questionID: text]),
                        client, expiresAt: expiresAt)
                }
            case .send(let send):
                let text = send.text.trimmingCharacters(in: .whitespacesAndNewlines)
                guard !text.isEmpty else { return .refused }
                return try await machines.link(send.machineID) { client in
                    self.linked(command.id)
                    guard try await self.chat(send.chatID, client) != nil else { return .refused }
                    return try await self.write(
                        command.id, .chatSend,
                        .object([
                            "chatId": .string(send.chatID), "text": .string(text), "requestId": .string(command.id),
                        ]), client, expiresAt: expiresAt)
                }
            case .now, .chat, .show, .unsupported:
                return .unsupported
            }
        } catch WatchMachineError.unknownMachine {
            return .refused
        } catch WatchMachineError.offline {
            return .offline
        } catch {
            return Task.isCancelled ? .expired : .failed
        }
    }

    private enum Reading {
        case waiting(NowRequest)
        case outcome(WatchOutcome)
    }

    /// The request as the machine has it now, or why it takes no decision.
    private func read(_ reference: WatchRequestReference, _ client: any MachineRequesting) async throws -> Reading {
        guard let chat = try await chat(reference.chatID, client) else { return .outcome(.refused) }
        guard let item = chat.requests?.first(where: { $0.requestId == reference.requestID }) else {
            return .outcome(.answered)
        }
        guard let request = NowRequest(item), WatchState.revision(of: request) == reference.revision else {
            return .outcome(.changed)
        }
        return .waiting(request)
    }

    /// Nil for an id that is no chat, which is how a terminal is told apart.
    private func chat(_ id: String, _ client: any MachineRequesting) async throws -> ChatInfo? {
        try await client.request(.chatList, payload: .object(["omitCommands": .bool(true)])).decoded(
            as: ChatListResult.self
        )
        .chats.first { $0.chatId == id }
    }

    private func write(
        _ id: String, _ type: WireRequest, _ payload: JSONValue, _ client: any MachineRequesting, expiresAt: Date
    ) async throws -> WatchOutcome {
        try Task.checkCancellation()
        guard now() < expiresAt, ledger.begin(id, at: now()) else { return .expired }
        let outcome: WatchOutcome
        do {
            _ = try await client.request(type, payload: payload)
            outcome = .done
            landed(type)
        } catch let error as MachineClientError where error.code == .requestNotFound {
            outcome = .answered
        } catch MachineClientError.server {
            outcome = .failed
        } catch {
            outcome = .unconfirmed
        }
        if outcome != .unconfirmed { answered(id) }
        ledger.finish(id, outcome, at: now())
        return outcome
    }
}
