import Foundation
import RuimtePulsar
import Testing

@testable import RuimteTransport

@MainActor private final class Stopwatch {
    var milliseconds: Double = 1_000
}

@MainActor struct LinkMeasuresTests {
    private func pool(_ stopwatch: Stopwatch) -> MachineConnections {
        let pool = MachineConnections(scheduler: FakeScheduler(), monitorPaths: false, now: { stopwatch.milliseconds })
        pool.setScene("scene", foreground: true)
        return pool
    }

    @Test func anAttemptThatOpensIsMeasuredOnThePathItOpenedOn() {
        let links = FakeLinks()
        let stopwatch = Stopwatch()
        let pool = pool(stopwatch)
        defer { pool.disconnectAll() }
        let measured = reports(to: LinkMeasures.$observer) {
            _ = pool.hold(machineID: "machine", open: links.open, events: .ignored)
            stopwatch.milliseconds += 420
            links.last.events.route(.localNetwork)
            links.last.events.opened()
        }
        #expect(measured == [.connected(path: .lan, outcome: .ok, milliseconds: 420)])
    }

    @Test func anAttemptThatClosesBeforeItOpenedFailsWithTheReasonTheLinkGave() {
        let links = FakeLinks()
        let stopwatch = Stopwatch()
        let pool = pool(stopwatch)
        defer { pool.disconnectAll() }
        let lease = pool.hold(machineID: "machine", open: links.open, events: .ignored)
        defer { lease.release() }
        let failed = reports(to: LinkMeasures.$observer) {
            stopwatch.milliseconds += 20_000
            links.last.events.failing(.timeout)
            links.last.events.closed(TransportFailure.invalid("The direct connection did not come up."))
        }
        #expect(failed == [.connected(path: .direct, outcome: .failed, milliseconds: 20_000), .reconnecting(.timeout)])
        pool.reconnect(machineID: "machine")
        let plain = reports(to: LinkMeasures.$observer) { links.last.events.closed(nil) }
        #expect(plain == [.connected(path: .direct, outcome: .failed, milliseconds: 0), .reconnecting(.failed)])
    }

    @Test func anOpenLinkThatClosesIsADropAndNoFailedAttempt() {
        let links = FakeLinks()
        let pool = pool(Stopwatch())
        defer { pool.disconnectAll() }
        let lease = pool.hold(machineID: "machine", open: links.open, events: .ignored)
        defer { lease.release() }
        links.last.events.route(.relayed)
        let opened = reports(to: LinkMeasures.$observer) { links.last.events.opened() }
        #expect(opened == [.connected(path: .turn, outcome: .ok, milliseconds: 0)])
        let dropped = reports(to: LinkMeasures.$observer) {
            links.last.events.closed(TransportFailure.invalid("The direct connection closed."))
        }
        #expect(dropped == [.reconnecting(.dropped)])
    }

    @Test func anAskedReconnectIsASwitchAndAResumedSceneIsNone() {
        let links = FakeLinks()
        let pool = pool(Stopwatch())
        defer { pool.disconnectAll() }
        let lease = pool.hold(machineID: "machine", open: links.open, events: .ignored)
        defer { lease.release() }
        links.last.events.opened()
        let asked = reports(to: LinkMeasures.$observer) { pool.reconnect(machineID: "machine") }
        #expect(asked == [.reconnecting(.switch)])
        let resumed = reports(to: LinkMeasures.$observer) {
            pool.setScene("scene", foreground: false)
            pool.setScene("scene", foreground: true)
        }
        #expect(resumed.isEmpty)
    }

    private func refusal(of request: String) throws -> JSONValue {
        .object([
            "id": try field(JSONValue.decode(Data(request.utf8)), "id"), "ok": .bool(false),
            "error": .object(["code": .string("x"), "message": .string("No.")]),
        ])
    }

    @Test func aReplyIsMeasuredByThePathOfItsLink() async {
        let stopwatch = Stopwatch()
        var client: MachineClient?
        client = MachineClient(
            send: { text in
                stopwatch.milliseconds += 35
                client?.receive(try refusal(of: text))
            }, connected: true, now: { stopwatch.milliseconds })
        let direct = await reports(to: LinkMeasures.$observer) { _ = try? await client?.request(.serverPing) }
        client?.setRoute(.localNetwork)
        let lan = await reports(to: LinkMeasures.$observer) { _ = try? await client?.request(.serverPing) }

        #expect(direct == [.answered(path: .direct, milliseconds: 35)])
        #expect(lan == [.answered(path: .lan, milliseconds: 35)])
    }

    @Test func aMutationAndAPieceOfBytesAreNotMeasured() async {
        var client: MachineClient?
        client = MachineClient(send: { client?.receive(try refusal(of: $0)) }, connected: true)
        let measured = await reports(to: LinkMeasures.$observer) {
            _ = try? await client?.request(.fsWrite)
            _ = try? await client?.request(.bytesRead)
        }

        #expect(measured.isEmpty)
    }

    @Test func aRequestWithoutAReplyIsNotMeasured() async {
        let clock = FakeScheduler()
        let client = MachineClient(send: { _ in clock.advance() }, scheduler: clock, connected: true)
        let measured = await reports(to: LinkMeasures.$observer) { _ = try? await client.request(.serverPing) }
        #expect(measured.isEmpty)
    }
}
