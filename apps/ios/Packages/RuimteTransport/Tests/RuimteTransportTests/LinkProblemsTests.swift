import Foundation
import RuimtePulsar
import Testing

@testable import RuimteTransport

@MainActor struct LinkProblemsTests {
    @Test func anOpenLinkThatClosesOnItsOwnAndStaysDownIsADrop() {
        let links = FakeLinks()
        let clock = FakeScheduler()
        let pool = MachineConnections(scheduler: clock, monitorPaths: false)
        pool.setScene("scene", foreground: true)
        let lease = pool.hold(machineID: "machine", open: links.open, events: .ignored)
        defer {
            lease.release()
            pool.disconnectAll()
        }
        let lost = TransportFailure.invalid("The direct connection closed.")
        let beforeOpening = reports(to: LinkProblems.$observer) { links.last.events.closed(lost) }
        #expect(beforeOpening.isEmpty)
        pool.reconnect(machineID: "machine")
        links.last.events.opened()
        let whileOpen = reports(to: LinkProblems.$observer) {
            links.last.events.closed(lost)
            clock.advance()
        }
        #expect(whileOpen == [.dropped])
        #expect(clock.delays.contains(MachineConnections.dropGraceMs))
    }

    @Test func aDropTheReconnectMendsIsNoReport() {
        let links = FakeLinks()
        let clock = FakeScheduler()
        let pool = MachineConnections(scheduler: clock, monitorPaths: false)
        pool.setScene("scene", foreground: true)
        let lease = pool.hold(machineID: "machine", open: links.open, events: .ignored)
        defer {
            lease.release()
            pool.disconnectAll()
        }
        links.last.events.opened()
        let heard = reports(to: LinkProblems.$observer) {
            links.last.events.closed(TransportFailure.invalid("The direct connection closed."))
            pool.reconnect(machineID: "machine")
            links.last.events.opened()
            clock.advance()
        }
        #expect(heard.isEmpty)
    }

    @Test func aLinkThisPhoneLetsGoIsNoDrop() {
        let links = FakeLinks()
        let pool = MachineConnections(scheduler: FakeScheduler(), monitorPaths: false)
        pool.setScene("scene", foreground: true)
        let lease = pool.hold(machineID: "machine", open: links.open, events: .ignored)
        links.last.events.opened()
        let heard = reports(to: LinkProblems.$observer) {
            pool.setScene("scene", foreground: false)
            pool.forget(machineID: "machine")
            lease.release()
            pool.disconnectAll()
        }
        #expect(heard.isEmpty)
    }

    @Test func aReadWithoutAnAnswerIsATimeout() async {
        let clock = FakeScheduler()
        let client = MachineClient(send: { _ in clock.advance() }, scheduler: clock, connected: true)
        let heard = await reports(to: LinkProblems.$observer) { _ = try? await client.request(.serverPing) }
        #expect(heard == [.timeout(request: "server.ping")])
    }

    @Test func aMachineWithoutFeaturesIsRefusedAsOlder() {
        let gate = ProtocolGate(send: { _ in }, open: { _ in }, message: { _ in }, refuse: { _ in })
        let heard = reports(to: LinkProblems.$observer) {
            gate.receive(#"{"id":"protocol","ok":true,"result":{"protocol":1}}"#)
        }
        #expect(heard == [.refused(mismatch: .daemonOlder)])
    }

    @Test func aChallengeOnAnotherWireVersionNamesWhichSide() {
        let machine = DeviceKey()
        let heard = [Double(WireConstants.protocolVersion) - 1, Double(WireConstants.protocolVersion) + 1].flatMap {
            version in
            let challenge: JSONValue = .object([
                "type": .string("direct.challenge"), "protocol": .number(version), "challenge": .string("nonce"),
                "daemon": .object([
                    "id": .string("machine"), "publicKey": .string(machine.publicKey), "signature": .string("x"),
                ]),
            ])
            return reports(to: LinkProblems.$observer) {
                _ = try? DirectIdentity.proof(
                    challenge: challenge, binding: "binding", machineID: "machine", machineKey: machine.publicKey,
                    signer: machine)
            }
        }
        #expect(heard == [.refused(mismatch: .daemonOlder), .refused(mismatch: .daemonNewer)])
    }
}
