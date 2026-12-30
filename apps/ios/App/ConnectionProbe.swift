import Foundation
import Observation
import RuimtePulsar
import RuimteTransport

@MainActor @Observable
final class ConnectionProbe {
    struct Check: Identifiable {
        let id = UUID()
        let at: Date
        let text: String

        var time: String { at.formatted(date: .omitted, time: .standard) }
    }

    var machine: Machine?
    var status = String(localized: "Not connected")
    var hello: ServerHelloResult?
    var route: LinkRoute?
    var elapsedMilliseconds: Int?
    var history: [Check] = []
    private var lease: MachineLease?
    private var startedAt = ContinuousClock.now
    private var helloID: String?
    private var timeout: Task<Void, Never>?

    /// The probe holds a link of its own, so its relay-only switch and its reconnects never touch the link an open
    /// project or chat shares.
    static func connectionKey(_ machineID: String) -> String { "diagnostic:" + machineID }

    func connect(_ machine: Machine, runtime: AppRuntime) {
        disconnect()
        self.machine = machine
        guard let key = runtime.key, runtime.reachable(machine) else {
            status = String(localized: "This machine cannot be reached through your account.")
            return
        }
        status = String(localized: "Connecting")
        startedAt = .now
        let events = LinkEvents(
            opened: { [weak self] in
                self?.opened()
            },
            message: { [weak self] text in
                self?.receive(text)
            },
            closed: { [weak self] error in
                guard let self else { return }
                timeout?.cancel()
                helloID = nil
                hello = nil
                route = nil
                status = error?.localizedDescription ?? String(localized: "Waiting to reconnect")
                record(status)
                startedAt = .now
            },
            route: { [weak self] route in
                self?.route = route
            })
        lease = runtime.connections.hold(
            machineID: Self.connectionKey(machine.id),
            open: { events in
                try runtime.openLink(to: machine, key: key, relayOnly: runtime.relayOnly, events: events)
            }, events: events)
    }

    func reconnect(runtime: AppRuntime) {
        guard let machine else { return }
        startedAt = .now
        status = String(localized: "Reconnecting")
        runtime.connections.reconnect(machineID: Self.connectionKey(machine.id))
    }

    /// What a person pastes into a report, one fact to a line.
    var results: String {
        var lines: [String] = []
        if let machine { lines.append("\(machine.name): \(summary)") }
        lines += facts.map { "\($0.title): \($0.value)" }
        lines.append("\(String(localized: "Protocol")): \(WireConstants.protocolVersion)")
        lines += history.map { "\($0.time)  \($0.text)" }
        return lines.joined(separator: "\n")
    }

    /// The status, with how long the machine took once it answered.
    var summary: String {
        guard hello != nil, let elapsedMilliseconds else { return status }
        return "\(status) · \(String(localized: "\(elapsedMilliseconds) ms", comment: "Duration in milliseconds"))"
    }

    /// What the test found out about the machine.
    var facts: [(title: String, value: String)] {
        var facts: [(title: String, value: String)] = []
        if let route { facts.append((String(localized: "Route"), route.label)) }
        if let hello {
            facts.append((String(localized: "Version"), hello.version))
            facts.append(
                (
                    String(localized: "Platform"),
                    [hello.platform, hello.model].compactMap { $0 }.joined(separator: " · ")
                ))
            facts.append((String(localized: "Home"), hello.home))
        }
        return facts
    }

    func foregrounded() { startedAt = .now }

    func disconnect() {
        timeout?.cancel()
        timeout = nil
        lease?.release()
        lease = nil
        helloID = nil
        machine = nil
        hello = nil
        route = nil
        elapsedMilliseconds = nil
        status = String(localized: "Not connected")
    }

    private func opened() {
        status = String(localized: "Checking the machine")
        let identifier = UUID().uuidString
        helloID = identifier
        // A held connection can announce itself synchronously before hold returns its lease.
        Task { @MainActor [weak self] in
            guard let self, helloID == identifier else { return }
            do {
                let frame = Request(id: identifier, type: WireRequest.serverHello.rawValue, payload: .object([:]))
                try lease?.send(String(decoding: JSONEncoder().encode(frame), as: UTF8.self))
                timeout = Task { @MainActor [weak self] in
                    do { try await Task.sleep(for: .seconds(30)) } catch { return }
                    guard let self, helloID == identifier else { return }
                    status = String(localized: "The machine did not answer.")
                    record(status)
                }
            } catch { status = error.localizedDescription }
        }
    }

    func receive(_ text: String) {
        do {
            let frame = try WireSchema.validate("ServerFrameSchema", JSONValue.decode(Data(text.utf8)))
            guard let pendingID = helloID, frame["id"]?.stringValue == pendingID else { return }
            timeout?.cancel()
            helloID = nil
            guard frame["ok"] == .bool(true), let result = frame["result"] else {
                status =
                    frame["error"]?["message"]?.stringValue ?? String(localized: "The machine refused the connection.")
                record(status)
                return
            }
            hello = try JSONDecoder().decode(ServerHelloResult.self, from: result.encoded())
            let duration = startedAt.duration(to: .now).components
            elapsedMilliseconds = Int(duration.seconds * 1000 + duration.attoseconds / 1_000_000_000_000_000)
            status = String(localized: "Connected")
            record(String(localized: "Answered in \(elapsedMilliseconds ?? 0) ms"))
        } catch {
            status = error.localizedDescription
            record(status)
        }
    }

    private func record(_ text: String) {
        history.insert(Check(at: .now, text: text), at: 0)
        if history.count > 20 { history.removeLast(history.count - 20) }
    }
}
