import Foundation
import RuimtePulsar
import RuimteTransport
import UIKit

@testable import Ruimte

/// Machines that answer the app's requests from the design's sample data, so a screen renders as the design draws it.
/// Each holds the link of its machine before the app does, which the connections then share with the app's session.
@MainActor final class DesignMachines {
    let connections: MachineConnections
    let runtime: AppRuntime
    let machines: [Machine]
    private var holders: [MachineLease] = []
    private var links: [String: DesignLink] = [:]
    /// Every request type a screen asked that no answer covers, for filling the fixtures in.
    private(set) var unanswered: Set<String> = []
    /// Answers the wire schema refuses, which the app would drop as a broken reply.
    private(set) var invalid: [String: String] = [:]

    /// `order` names the machines that answer, in the order of the account's list.
    init(order: [String], answers: [String: DesignAnswers], offline: [String]) {
        connections = MachineConnections(monitorPaths: false)
        connections.setScene("design", foreground: true)
        runtime = AppRuntime(connections: connections, deviceKey: DeviceKey())
        let hourAgo = Int64(Date.now.addingTimeInterval(-3_600).timeIntervalSince1970 * 1000)
        machines = (order + offline).map { name in
            Machine(
                id: "design-\(name.lowercased().replacingOccurrences(of: " ", with: "-"))", name: name, icon: nil,
                publicKey: DeviceKey().publicKey, brokerUrl: "wss://broker.test", lastSeenAt: hourAgo)
        }
        runtime.machines = machines
        for machine in machines {
            let answer = answers[machine.name]
            holders.append(
                connections.hold(
                    machineID: machine.id,
                    open: { [weak self] events in
                        guard let answer else { throw TransportFailure.invalid("Offline") }
                        let link = DesignLink(
                            events: events, answer: answer, missed: { self?.unanswered.insert($0) },
                            refused: { self?.invalid[$0] = $1 })
                        self?.links[machine.id] = link
                        return link
                    }, events: LinkEvents(opened: {}, message: { _ in }, closed: { _ in })))
        }
    }

    /// Sends an event from a machine, as one that happens while a screen is open.
    func push(_ machineID: String, event: String, payload: JSONValue) {
        links[machineID]?.push(event: event, payload: payload)
    }

    func shutdown() {
        for holder in holders { holder.release() }
        connections.shutdown()
    }
}

/// What one machine answers, by request type; nil leaves the request unanswered as a machine that does not know it.
typealias DesignAnswers = (WireRequest, JSONValue) -> JSONValue?

/// A link that opens at once with every request the app knows and answers from `answer`.
@MainActor private final class DesignLink: MachineLink {
    private let events: LinkEvents
    private let answer: DesignAnswers
    private let missed: (String) -> Void
    private let refused: (String, String) -> Void

    init(
        events: LinkEvents, answer: @escaping DesignAnswers, missed: @escaping (String) -> Void,
        refused: @escaping (String, String) -> Void
    ) {
        self.events = events
        self.answer = answer
        self.missed = missed
        self.refused = refused
        Task { @MainActor in
            events.route(.broker)
            events.features(WireRequest.allCases.map(\.rawValue))
            events.opened()
        }
    }

    func send(_ text: String) throws {
        guard let frame = try? JSONValue.decode(Data(text.utf8)), let id = frame["id"],
            let type = frame["type"]?.stringValue
        else { return }
        let request = WireRequest(rawValue: type)
        let result = request.flatMap { answer($0, frame["payload"] ?? .null) }
        if result == nil { missed(type) }
        if let request, let result {
            do { _ = try request.validateResult(result) } catch { refused(type, "\(error)") }
        }
        let reply: JSONValue =
            result.map { .object(["id": id, "ok": .bool(true), "result": $0]) }
            ?? .object([
                "id": id, "ok": .bool(false),
                "error": .object(["code": .string("unknown-request"), "message": .string(type)]),
            ])
        let events = events
        Task { @MainActor in
            events.message(String(decoding: (try? reply.encoded()) ?? Data(), as: UTF8.self))
        }
    }

    func push(event: String, payload: JSONValue) {
        let frame: JSONValue = .object(["type": .string("event"), "event": .string(event), "payload": payload])
        events.message(String(decoding: (try? frame.encoded()) ?? Data(), as: UTF8.self))
    }

    func close() {}
}
