import RuimtePulsar
import XCTest

@testable import RuimteTransport

final class IceCandidateTests: XCTestCase {
    func testCandidatesInTheOfferAreNotReplayedAfterTheAnswer() {
        var queue = PendingIceCandidates()
        let host = candidate("candidate:1 1 udp 2122260223 192.0.2.1 5000 typ host")
        queue.generated(candidate(host["candidate"]!.stringValue! + " generation 0 ufrag test network-cost 10\r\n"))
        queue.offered("v=0\r\na=\(host["candidate"]!.stringValue!)\r\n")
        _ = queue.answerApplied()
        queue.generated(host)
        XCTAssertNil(queue.nextLate(gathering: false))
    }

    func testOfferDeduplicationKeepsCandidatesGatheredAfterTheOffer() {
        var queue = PendingIceCandidates()
        let host = candidate("candidate:1 1 udp 2122260223 192.0.2.1 5000 typ host")
        let relay = candidate("candidate:2 1 udp 1677734911 192.0.2.2 6000 typ relay")
        queue.generated(relay)
        queue.offered("v=0\r\na=\(host["candidate"]!.stringValue!)\r\n")
        queue.generated(host)
        queue.generated(relay)
        _ = queue.answerApplied()
        XCTAssertEqual(queue.nextLate(gathering: true), relay)
        queue.generated(relay)
        XCTAssertNil(queue.nextLate(gathering: false))
    }

    func testAnInitialRouteIsAnyCandidateOrARelayWhenOnlyRelaysCount() {
        let host = "a=candidate:1 1 udp 123 192.168.1.2 4567 typ host\r\n"
        let relay = "a=candidate:2 1 udp 100 203.0.113.2 4568 typ relay\r\n"
        XCTAssertFalse(PendingIceCandidates.hasInitialRoute("v=0\r\n", relayOnly: false))
        XCTAssertTrue(PendingIceCandidates.hasInitialRoute("v=0\r\n" + host, relayOnly: false))
        XCTAssertFalse(PendingIceCandidates.hasInitialRoute("v=0\r\n" + host, relayOnly: true))
        XCTAssertTrue(PendingIceCandidates.hasInitialRoute("v=0\r\n" + host + relay, relayOnly: true))
    }

    func testAnOfferIsCompleteOnceEveryServerGaveItsKindOfRoute() {
        let host = "a=candidate:1 1 udp 123 192.168.1.2 4567 typ host\r\n"
        let reflexive = "a=candidate:2 1 udp 110 198.51.100.7 4567 typ srflx raddr 0.0.0.0 rport 0\r\n"
        let relay = "a=candidate:3 1 udp 100 203.0.113.2 4568 typ relay raddr 0.0.0.0 rport 0\r\n"
        let servers = ["stun:a.example.com", "turns:a.example.com"]
        XCTAssertFalse(PendingIceCandidates.hasEveryRoute(host, serverURLs: []))
        XCTAssertTrue(PendingIceCandidates.hasEveryRoute(host + reflexive, serverURLs: ["stun:a.example.com"]))
        XCTAssertFalse(PendingIceCandidates.hasEveryRoute(host + reflexive, serverURLs: servers))
        XCTAssertTrue(PendingIceCandidates.hasEveryRoute(host + reflexive + relay, serverURLs: servers))
    }

    private func candidate(_ value: String) -> JSONValue {
        .object([
            "kind": .string("candidate"), "candidate": .string(value),
            "sdpMid": .string("0"), "sdpMLineIndex": .number(0),
        ])
    }

    func testCandidatesWaitForTheAnswerAndThenTrickleWithoutAnotherGatheringDelay() {
        var queue = PendingIceCandidates()
        let reflexive = route(1, "srflx")
        queue.generated(reflexive)
        XCTAssertNil(queue.nextLate(gathering: true))
        _ = queue.answerApplied()
        XCTAssertEqual(queue.nextLate(gathering: true), reflexive)
        queue.generated(route(2, "srflx"))
        XCTAssertEqual(queue.nextLate(gathering: true), route(2, "srflx"))
    }

    func testARelayGoesFirstAndHostRoutesLast() {
        var queue = PendingIceCandidates()
        _ = queue.answerApplied()
        for late in [route(1, "host"), route(2, "srflx"), route(3, "srflx"), route(4, "relay"), route(5, "relay")] {
            queue.generated(late)
        }
        let sent = (0..<5).map { _ in queue.nextLate(gathering: false) }
        XCTAssertEqual(sent, [route(4, "relay"), route(2, "srflx"), route(3, "srflx"), route(5, "relay"), nil])
    }

    func testTheLastTurnWaitsForARelayWhileOneMayStillCome() {
        var queue = PendingIceCandidates()
        _ = queue.answerApplied()
        for foundation in 1...4 { queue.generated(route(foundation, "srflx")) }
        for _ in 1...3 { XCTAssertNotNil(queue.nextLate(gathering: true)) }
        XCTAssertNil(queue.nextLate(gathering: true))
        queue.generated(route(5, "relay"))
        XCTAssertEqual(queue.nextLate(gathering: true), route(5, "relay"))
    }

    private func route(_ foundation: Int, _ type: String) -> JSONValue {
        candidate("candidate:\(foundation) 1 udp 100 192.0.2.\(foundation) 5000 typ \(type)")
    }

    func testRemoteCandidatesWaitForTheAnswerAndAreNeverSentBack() {
        var queue = PendingIceCandidates()
        let first = candidate("candidate:1 1 udp 100 192.0.2.1 5000 typ host")
        let second = candidate("candidate:2 1 udp 100 192.0.2.2 6000 typ relay")
        XCTAssertNil(queue.received(first))
        XCTAssertNil(queue.received(second))
        XCTAssertEqual(queue.answerApplied(), [first, second])
        XCTAssertNil(queue.nextLate(gathering: false))
        XCTAssertTrue(queue.answerApplied().isEmpty)
        XCTAssertEqual(queue.received(.string("late")), .string("late"))
    }
}
