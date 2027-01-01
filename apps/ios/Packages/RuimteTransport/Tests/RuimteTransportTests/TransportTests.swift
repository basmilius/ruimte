import Foundation
import RuimtePulsar
import XCTest

@testable import RuimteTransport

final class TransportTests: XCTestCase {
    func testALongChatSnapshotFitsTheAuthenticatedLimitAndKeepsTheFollowingFrame() {
        let snapshot =
            "{\"items\":[{\"kind\":\"tool\",\"output\":\"" + String(repeating: "x", count: 17 * 1_024 * 1_024) + "\"}]}"
        var assembler = FrameAssembler()
        let pieces = DirectFraming.split(snapshot)
        for (index, piece) in pieces.enumerated() {
            let result = assembler.push(piece, maxChars: DirectFraming.authenticatedFrameChars)
            XCTAssertEqual(result, index == pieces.count - 1 ? .frame(snapshot) : .partial)
        }
        XCTAssertEqual(
            assembler.push("={\"ok\":true}", maxChars: DirectFraming.authenticatedFrameChars), .frame("{\"ok\":true}"))
    }

    func testHandshakeStillRejectsOversizedFrames() {
        var assembler = FrameAssembler()
        XCTAssertEqual(
            assembler.push("=" + String(repeating: "x", count: 4_097), maxChars: DirectFraming.handshakeFrameChars),
            .invalid)
        XCTAssertEqual(assembler.failure, .tooLarge(limit: 4_096))
        XCTAssertEqual(assembler.push("no marker", maxChars: DirectFraming.handshakeFrameChars), .invalid)
        XCTAssertEqual(assembler.failure, .missingMarker)
        XCTAssertEqual(assembler.push("=ok", maxChars: DirectFraming.handshakeFrameChars), .frame("ok"))
        XCTAssertNil(assembler.failure)
    }

    func testUTF16FramingAndLimit() {
        let text = "a🚀e\u{301}😀z"
        let pieces = DirectFraming.split(text, pieceChars: 3)
        XCTAssertEqual(pieces, ["+a🚀", "+e\u{301}", "=😀z"])
        XCTAssertTrue(pieces.allSatisfy { String($0.dropFirst()).utf16.count <= 3 })
        var assembler = FrameAssembler()
        XCTAssertEqual(assembler.push(pieces[0], maxChars: 8), .partial)
        XCTAssertEqual(assembler.push(pieces[1], maxChars: 8), .partial)
        XCTAssertEqual(assembler.push(pieces[2], maxChars: 8), .frame(text))
        XCTAssertEqual(assembler.push("+🚀", maxChars: 2), .partial)
        XCTAssertEqual(assembler.push("=x", maxChars: 2), .invalid)
        XCTAssertEqual(assembler.push("=ok", maxChars: 2), .frame("ok"))
        XCTAssertEqual(assembler.push("missing marker", maxChars: 50), .invalid)
        XCTAssertEqual(assembler.push("=\u{301}a", maxChars: 2), .frame("\u{301}a"))
    }

    func testLivenessUsesPacketsAndStartsTimeoutAtPing() {
        var alive = ChannelLiveness(now: 0)
        XCTAssertEqual(alive.tick(now: 60_000, received: 0), .ping("alive-1"))
        XCTAssertEqual(alive.tick(now: 69_999, received: 0), .none)
        XCTAssertEqual(alive.tick(now: 70_000, received: 1), .none)
        XCTAssertEqual(alive.tick(now: 72_000, received: 1), .ping("alive-2"))
        alive.heard(now: 73_000)
        XCTAssertEqual(alive.tick(now: 74_000), .none)
        XCTAssertEqual(alive.tick(now: 75_000), .ping("alive-3"))
        XCTAssertEqual(alive.tick(now: 85_000), .dead)
    }

    func testProofRejectsIdentityBindingSignatureAndProtocol() throws {
        let machine = DeviceKey()
        let client = DeviceKey()
        let binding = try DirectIdentity.channelBinding(
            offer: "a=fingerprint:sha-256 ab:cd\r\n", answer: "a=fingerprint:sha-256 ef:ab\r\n")
        let nonce = "challenge"
        let message = "ruimte-daemon-channel-v1\nmachine\n\(nonce)\n\(binding)"
        let challenge: JSONValue = .object([
            "type": .string("direct.challenge"), "protocol": .number(Double(WireConstants.protocolVersion)),
            "challenge": .string(nonce),
            "daemon": .object([
                "id": .string("machine"), "publicKey": .string(machine.publicKey),
                "signature": .string(try machine.sign(message)),
            ]),
        ])
        let proof = try DirectIdentity.proof(
            challenge: challenge, binding: binding, machineID: "machine", machineKey: machine.publicKey, signer: client)
        XCTAssertEqual(proof["publicKey"]?.stringValue, client.publicKey)
        XCTAssertNil(proof["compression"])
        var offering = challenge.objectValue!
        offering["compression"] = .array([.string("zstd"), .string(WireConstants.directCompression)])
        let chosen = try DirectIdentity.proof(
            challenge: .object(offering), binding: binding, machineID: "machine", machineKey: machine.publicKey,
            signer: client)
        XCTAssertEqual(chosen["compression"]?.stringValue, WireConstants.directCompression)
        XCTAssertTrue(
            DeviceKey.verify(
                signature: proof["signature"]!.stringValue!,
                message: "ruimte-client-channel-v1\nmachine\nchallenge\n\(client.publicKey)\n\(binding)",
                publicKey: client.publicKey))
        XCTAssertThrowsError(
            try DirectIdentity.proof(
                challenge: challenge, binding: "different", machineID: "machine", machineKey: machine.publicKey,
                signer: client))
        XCTAssertThrowsError(
            try DirectIdentity.proof(
                challenge: challenge, binding: binding, machineID: "another", machineKey: machine.publicKey,
                signer: client))
        XCTAssertThrowsError(
            try DirectIdentity.proof(
                challenge: challenge, binding: binding, machineID: "machine", machineKey: client.publicKey,
                signer: client))
        var changed = challenge.objectValue!
        changed["protocol"] = .number(999)
        XCTAssertThrowsError(
            try DirectIdentity.proof(
                challenge: .object(changed), binding: binding, machineID: "machine", machineKey: machine.publicKey,
                signer: client))
        changed.removeValue(forKey: "protocol")
        XCTAssertThrowsError(
            try DirectIdentity.proof(
                challenge: .object(changed), binding: binding, machineID: "machine", machineKey: machine.publicKey,
                signer: client))
        XCTAssertFalse(
            DeviceKey.verify(
                signature: try machine.sign(message), message: message + "tampered", publicKey: machine.publicKey))
    }

    func testBrokerHostAndSignatures() throws {
        let key = DeviceKey()
        var peer = BrokerPeer(host: "broker.test:443", signer: key)
        XCTAssertEqual(try peer.start().count, 1)
        XCTAssertEqual(try peer.start(), [])
        XCTAssertNil(try peer.ice())
        let challenge: JSONValue = .object([
            "type": .string("challenge"), "broker": .string("broker.test:443"),
            "nonce": .string(String(repeating: "a", count: 22)),
        ])
        let answer = try peer.receive(challenge)
        guard case .send(let frame) = answer.first else { return XCTFail("Missing proof") }
        XCTAssertTrue(
            DeviceKey.verify(
                signature: frame["signature"]!.stringValue!,
                message:
                    "pulsar-broker-hello-v1\n[\"broker.test:443\",\"client\",\"\(key.publicKey)\",\"\(String(repeating: "a", count: 22))\"]",
                publicKey: key.publicKey))
        XCTAssertFalse(peer.isReady)
        XCTAssertNotNil(try peer.ice())
        XCTAssertNil(try peer.relay(to: key.publicKey, envelope: .object([:])))
        XCTAssertEqual(try peer.receive(.object(["type": .string("ready")])), [.ready])
        XCTAssertNotNil(try peer.ice())
        let envelope: JSONValue = .object([
            "connectionId": .string("connection_1"),
            "signal": .object([
                "kind": .string("candidate"), "candidate": .string(""), "sdpMid": .null, "sdpMLineIndex": .null,
            ]),
        ])
        let relay = try XCTUnwrap(peer.relay(to: DeviceKey().publicKey, envelope: envelope))
        XCTAssertTrue(
            DeviceKey.verify(
                signature: relay["signature"]!.stringValue!,
                message: try DirectIdentity.signalMessage(
                    from: key.publicKey, to: relay["to"]!.stringValue!, envelope: envelope),
                publicKey: key.publicKey))
        var wrongHost = BrokerPeer(host: "attacker.test", signer: key)
        _ = try wrongHost.start()
        XCTAssertThrowsError(try wrongHost.receive(challenge))
    }

    func testBrokerPeerPassesOverFramesItCannotRead() throws {
        var peer = BrokerPeer(host: "broker.test:443", signer: DeviceKey())
        _ = try peer.start()
        _ = try peer.receive(
            .object([
                "type": .string("challenge"), "broker": .string("broker.test:443"),
                "nonce": .string(String(repeating: "a", count: 22)),
            ]))
        XCTAssertEqual(try peer.receive(.object(["type": .string("ready")])), [.ready])
        XCTAssertEqual(try peer.receive(.object(["type": .string("notice"), "text": .string("maintenance")])), [])
        let later: JSONValue = .object([
            "type": .string("relayed"), "from": .string(DeviceKey().publicKey),
            "signature": .string(String(repeating: "s", count: 86)),
            "envelope": .object([
                "connectionId": .string("connection_1"), "signal": .object(["kind": .string("restart")]),
            ]),
        ])
        XCTAssertEqual(try peer.receive(later), [])
        XCTAssertTrue(peer.isReady)
    }

    func testIceDeduplicationPreservesDifferentTurnCredentials() throws {
        let own: JSONValue = .object(["urls": .string("stun:turn.test:3478")])
        let route: JSONValue = .object([
            "urls": .array([.string("stun:turn.test:3478"), .string("turn:turn.test:3478")]),
            "username": .string("first"), "credential": .string("secret"),
        ])
        let other: JSONValue = .object([
            "urls": .string("turn:turn.test:3478"), "username": .string("second"), "credential": .string("secret"),
        ])
        let merged = try IceServers.merge(own: [own], route: [route, route, other])
        XCTAssertEqual(merged.count, 3)
        XCTAssertEqual(merged[0]["urls"]?.arrayValue, [.string("stun:turn.test:3478")])
        XCTAssertEqual(merged[1]["urls"]?.arrayValue, [.string("turn:turn.test:3478")])
        XCTAssertEqual(merged[2]["username"]?.stringValue, "second")
    }
}

final class BrokerAndLifecycleTests: XCTestCase {
    @MainActor func testPathUpdatesPreserveAnInFlightChatSend() async throws {
        let scheduler = FakeScheduler()
        let pool = MachineConnections(scheduler: scheduler, monitorPaths: false)
        pool.setScene("scene", foreground: true)
        pool.pathChanged(reachable: true)
        let links = FakeLinks()
        var lease: MachineLease!
        let client = MachineClient(send: { try lease.send($0) }, scheduler: scheduler)
        lease = pool.hold(
            machineID: "machine", open: links.open,
            events: LinkEvents(
                opened: { client.connected() }, message: { client.receiveInOrder($0) },
                closed: { client.disconnected(error: $0) }))
        let original = links.all[0]
        original.events.opened()
        var sends = 0
        original.onSend = { text in
            sends += 1
            let request = try JSONValue.decode(Data(text.utf8))
            for reachable in [true, false, true] { pool.pathChanged(reachable: reachable) }
            XCTAssertTrue(client.isConnected)
            XCTAssertEqual(client.pendingRequestCount, 1)
            original.events.message(
                try wireText(
                    .object([
                        "id": request["id"]!, "ok": .bool(true),
                        "result": .object(["queued": .bool(false)]),
                    ])))
        }
        let result = try await client.request(
            .chatSend, payload: .object(["chatId": .string("chat"), "text": .string("Hello")]))
        XCTAssertEqual(result["queued"], .bool(false))
        XCTAssertEqual(sends, 1)
        XCTAssertEqual(links.all.count, 1)
        XCTAssertEqual(original.closes, 0)
        // An open link looks for another route itself, once there is a network to look on.
        XCTAssertEqual(original.networkChanges, 2)
        XCTAssertEqual(client.pendingRequestCount, 0)
        XCTAssertTrue(scheduler.pending.isEmpty)

        original.events.closed(TransportFailure.invalid("The channel stopped answering."))
        XCTAssertFalse(client.isConnected)
        // The reconnect and the grace before a drop is reported.
        XCTAssertEqual(scheduler.pending.count, 2)
        pool.pathChanged(reachable: true)
        XCTAssertEqual(links.all.count, 2)
        // A path change reconnects at once and lets go of both timers.
        XCTAssertTrue(scheduler.pending.isEmpty)
        lease.release()
        pool.disconnectAll()
    }

    @MainActor func testProgressReachesTheHoldersOfTheCurrentLinkOnly() {
        let pool = MachineConnections(scheduler: FakeScheduler(), monitorPaths: false)
        pool.setScene("scene", foreground: true)
        let links = FakeLinks()
        var heard = 0
        let lease = pool.hold(
            machineID: "machine", open: links.open,
            events: LinkEvents(opened: {}, message: { _ in }, closed: { _ in }, progress: { heard += 1 }))
        let link = links.last
        link.events.opened()
        link.events.progress()
        XCTAssertEqual(heard, 1)
        pool.forget(machineID: "machine")
        link.events.progress()
        XCTAssertEqual(heard, 1)
        lease.release()
        pool.disconnectAll()
    }

    @MainActor func testForgetInvalidatesOldLinkAndLeaseWithoutTouchingReplacement() throws {
        let scheduler = FakeScheduler()
        let pool = MachineConnections(scheduler: scheduler, monitorPaths: false)
        pool.setScene("scene", foreground: true)
        let links = FakeLinks()
        var received: [String] = []
        let events = LinkEvents(opened: {}, message: { received.append($0) }, closed: { _ in })
        let oldLease = pool.hold(machineID: "machine", open: links.open, events: events)
        let old = links.last
        old.events.opened()
        pool.forget(machineID: "machine")
        XCTAssertEqual(old.closes, 1)
        XCTAssertThrowsError(try oldLease.send("stale"))
        let newLease = pool.hold(machineID: "machine", open: links.open, events: events)
        let replacement = links.last
        replacement.events.opened()
        old.events.message("stale event")
        replacement.events.message("current event")
        XCTAssertEqual(received, ["current event"])
        pool.setScene("scene", foreground: false)
        oldLease.release()
        XCTAssertEqual(pool.machineCount, 1)
        pool.setScene("scene", foreground: true)
        XCTAssertEqual(pool.machineCount, 1)
        newLease.release()
        pool.disconnectAll()
    }

    @MainActor func testBrokerProofAndIceRequestShareARoundTripButReadinessStillNeedsBothAnswers() throws {
        let socket = FakeSignalSocket()
        let pool = BrokerSockets(createSocket: { _ in socket })
        var ready = 0
        let member = BrokerSockets.Member(
            ready: { _ in ready += 1 }, relayed: { _ in }, refused: { _ in }, lost: { _ in XCTFail("Unexpected loss") })
        let lease = try pool.join(url: URL(string: "wss://broker.test")!, signer: DeviceKey(), member: member)
        defer { lease.leave() }
        XCTAssertEqual(socket.writes.count, 1)
        try socket.receive(
            .object([
                "type": .string("challenge"), "broker": .string("broker.test"),
                "nonce": .string(String(repeating: "a", count: 22)),
            ]))
        XCTAssertEqual(socket.writes.compactMap { $0["type"]?.stringValue }, ["hello", "prove", "ice"])
        let iceID = try XCTUnwrap(socket.writes.last?["id"])
        XCTAssertEqual(ready, 0)
        try socket.receive(.object(["type": .string("ready")]))
        XCTAssertEqual(ready, 0)
        XCTAssertEqual(socket.writes.count, 3)
        try socket.receive(.object(["type": .string("ice"), "id": iceID, "servers": .array([]), "expiresAt": .null]))
        XCTAssertEqual(ready, 1)
    }

    @MainActor func testParallelAttemptsShareSocketWaitForIceAndRefreshExpiry() throws {
        var sockets: [FakeSignalSocket] = []
        var now = 0.0
        let scheduler = FakeScheduler()
        let pool = BrokerSockets(
            now: { now }, scheduler: scheduler,
            createSocket: { _ in
                let socket = FakeSignalSocket()
                sockets.append(socket)
                return socket
            })
        let key = DeviceKey()
        var ready = 0
        let member = BrokerSockets.Member(
            ready: { _ in ready += 1 }, relayed: { _ in }, refused: { _ in }, lost: { _ in XCTFail("Unexpected loss") })
        let first = try pool.join(url: URL(string: "wss://broker.test")!, signer: key, member: member)
        let second = try pool.join(url: URL(string: "wss://broker.test")!, signer: key, member: member)
        XCTAssertEqual(sockets.count, 1)
        try sockets[0].receive(.object(["type": .string("ready")]))
        XCTAssertEqual(ready, 0)
        XCTAssertEqual(sockets[0].writes.last?["type"]?.stringValue, "ice")
        let iceID = sockets[0].writes.last!["id"]!
        try sockets[0].receive(
            .object(["type": .string("ice"), "id": iceID, "servers": .array([]), "expiresAt": .number(100)]))
        XCTAssertEqual(ready, 2)
        now = 101
        let third = try pool.join(url: URL(string: "wss://broker.test")!, signer: key, member: member)
        XCTAssertEqual(ready, 2)
        XCTAssertNotEqual(sockets[0].writes.last?["id"], iceID)
        let refreshID = sockets[0].writes.last!["id"]!
        try sockets[0].receive(
            .object(["type": .string("ice"), "id": refreshID, "servers": .array([]), "expiresAt": .number(200)]))
        XCTAssertEqual(ready, 3)
        first.leave()
        second.leave()
        XCTAssertFalse(sockets[0].closed)
        third.leave()
        XCTAssertFalse(sockets[0].closed)
        XCTAssertEqual(scheduler.delays, [BrokerSockets.idleMilliseconds])
        scheduler.advance()
        XCTAssertTrue(sockets[0].closed)
    }

    @MainActor func testAnIdleBrokerSocketIsUsedAgainUntilItsTimeOrItsSilenceEndsIt() throws {
        var sockets: [FakeSignalSocket] = []
        var now = 0.0
        let scheduler = FakeScheduler()
        let pool = BrokerSockets(
            now: { now }, scheduler: scheduler,
            createSocket: { _ in
                let socket = FakeSignalSocket()
                sockets.append(socket)
                return socket
            })
        let key = DeviceKey()
        var losses = 0
        func join() throws -> BrokerMembership {
            try pool.join(
                url: URL(string: "wss://broker.test")!, signer: key,
                member: .init(ready: { _ in }, relayed: { _ in }, refused: { _ in }, lost: { _ in losses += 1 }))
        }
        let envelope = JSONValue.object([
            "connectionId": .string("connection_1"),
            "signal": .object(["kind": .string("offer"), "sdp": .string("v=0")]),
        ])
        let first = try join()
        try sockets[0].announceReady()
        first.leave()

        // A retry announces nothing, and an answer proves the socket alive.
        let second = try join()
        XCTAssertEqual(sockets.count, 1)
        let relayID = try XCTUnwrap(second.relay(to: DeviceKey().publicKey, envelope: envelope))
        XCTAssertEqual(scheduler.delays.last, BrokerSockets.reuseAnswerMilliseconds)
        try sockets[0].receive(.object(["type": .string("delivered"), "id": .string(relayID)]))
        scheduler.advance()
        XCTAssertEqual(losses, 0)
        second.leave()

        // One that says nothing any more is given up.
        let third = try join()
        _ = try third.relay(to: DeviceKey().publicKey, envelope: envelope)
        scheduler.advance()
        XCTAssertEqual(losses, 1)
        XCTAssertTrue(sockets[0].closed)

        // The app was suspended, so the timer never ran.
        let fourth = try join()
        XCTAssertEqual(sockets.count, 2)
        try sockets[1].announceReady()
        fourth.leave()
        now = BrokerSockets.idleMilliseconds
        _ = try join()
        XCTAssertTrue(sockets[1].closed)
        XCTAssertEqual(sockets.count, 3)
    }

    @MainActor func testOnlyARefusedOfferEndsAnAttemptOnASharedSocket() throws {
        let socket = FakeSignalSocket()
        let pool = BrokerSockets(now: { 0 }, scheduler: FakeScheduler(), createSocket: { _ in socket })
        let key = DeviceKey()
        let machine = DeviceKey()
        var failures = 0
        func signaling(_ connectionID: String) -> BrokerSignaling {
            BrokerSignaling(
                url: URL(string: "wss://broker.test")!, sockets: pool, signer: key, machineKey: machine.publicKey,
                connectionID: connectionID,
                events: .init(ready: { _ in }, signal: { _ in }, failed: { _ in failures += 1 }))
        }
        func envelope(_ connectionID: String, _ signal: [String: JSONValue]) -> JSONValue {
            .object(["connectionId": .string(connectionID), "signal": .object(signal)])
        }
        func refusal(_ id: JSONValue?) -> JSONValue {
            var frame: [String: JSONValue] = [
                "type": .string("rate-limited"), "scope": .string("ip"), "retryAfterMs": .number(50),
            ]
            frame["id"] = id
            return .object(frame)
        }
        let attempt = signaling("attempt-with-an-offer-1")
        let bystander = signaling("attempt-without-one-22")
        try attempt.start()
        try bystander.start()
        try socket.announceReady()

        try attempt.send(
            envelope(
                "attempt-with-an-offer-1",
                [
                    "kind": .string("candidate"), "candidate": .string("candidate:1"), "sdpMid": .string("0"),
                    "sdpMLineIndex": .number(0),
                ]))
        try socket.receive(refusal(socket.writes.last!["id"]))
        try socket.receive(refusal(nil))
        XCTAssertEqual(failures, 0)
        XCTAssertFalse(socket.closed)

        try attempt.send(envelope("attempt-with-an-offer-1", ["kind": .string("offer"), "sdp": .string("v=0")]))
        try socket.receive(refusal(nil))
        XCTAssertEqual(failures, 1)
        XCTAssertFalse(socket.closed)

        try bystander.send(envelope("attempt-without-one-22", ["kind": .string("offer"), "sdp": .string("v=0")]))
        try socket.receive(refusal(socket.writes.last!["id"]))
        XCTAssertEqual(failures, 2)
    }

    @MainActor func testANewNetworkGetsABrokerSocketOfItsOwn() throws {
        var sockets: [FakeSignalSocket] = []
        let pool = BrokerSockets(
            now: { 0 }, scheduler: FakeScheduler(),
            createSocket: { _ in
                let socket = FakeSignalSocket()
                sockets.append(socket)
                return socket
            })
        let key = DeviceKey()
        var losses = 0
        func join() throws -> BrokerMembership {
            try pool.join(
                url: URL(string: "wss://broker.test")!, signer: key,
                member: .init(ready: { _ in }, relayed: { _ in }, refused: { _ in }, lost: { _ in losses += 1 }))
        }
        try join().leave()
        let idle = try join()
        try sockets.last!.announceReady()
        idle.leave()
        XCTAssertFalse(sockets.last!.closed)
        pool.networkChanged()
        XCTAssertTrue(sockets.last!.closed)

        // So does one that idles while the app goes behind another one.
        let beforeSuspension = try join()
        try sockets.last!.announceReady()
        pool.closeIdle()
        XCTAssertFalse(sockets.last!.closed)
        beforeSuspension.leave()
        pool.closeIdle()
        XCTAssertTrue(sockets.last!.closed)

        // One in use stays with who is on it, who still hears of its end.
        let underWay = try join()
        let old = sockets.last!
        try old.announceReady()
        pool.networkChanged()
        XCTAssertFalse(old.closed)
        let next = try join()
        XCTAssertFalse(sockets.last! === old)
        old.failed?(TransportFailure.invalid("Gone"))
        XCTAssertEqual(losses, 1)
        XCTAssertTrue(old.closed)
        XCTAssertFalse(sockets.last!.closed)
        underWay.leave()
        next.leave()
    }

    @MainActor func testANewPathIsToldBeforeALinkOpensOverIt() {
        let pool = MachineConnections(scheduler: FakeScheduler(), monitorPaths: false)
        let links = FakeLinks()
        var opened: [Int] = []
        pool.networkChanged = { opened.append(links.all.count) }
        pool.setScene("scene", foreground: true)
        let lease = pool.hold(machineID: "machine", open: links.open, events: .ignored)
        pool.pathChanged(to: NetworkIdentity(reachable: true, interface: "en0"))
        XCTAssertEqual(opened, [])
        pool.pathChanged(to: NetworkIdentity(reachable: true, interface: "pdp_ip0"))
        XCTAssertEqual(opened, [1])
        XCTAssertEqual(links.all.count, 2)
        // iOS tells of the same network again when its quality changes, which the attempt under way survives.
        pool.pathChanged(to: NetworkIdentity(reachable: true, interface: "pdp_ip0"))
        XCTAssertEqual(opened, [1])
        XCTAssertEqual(links.all.count, 2)
        XCTAssertEqual(links.last.closes, 0)
        lease.release()
        pool.disconnectAll()
    }

    @MainActor func testExpiredIceAnswerFailsBeforeGathering() throws {
        let socket = FakeSignalSocket()
        let pool = BrokerSockets(now: { 100 }, createSocket: { _ in socket })
        var failures = 0
        let member = BrokerSockets.Member(
            ready: { _ in XCTFail("Must not gather") }, relayed: { _ in }, refused: { _ in },
            lost: { _ in failures += 1 })
        let first = try pool.join(url: URL(string: "wss://broker.test")!, signer: DeviceKey(), member: member)
        try socket.receive(.object(["type": .string("ready")]))
        let iceID = socket.writes.last!["id"]!
        try socket.receive(
            .object(["type": .string("ice"), "id": iceID, "servers": .array([]), "expiresAt": .number(99)]))
        XCTAssertEqual(failures, 1)
        XCTAssertTrue(socket.closed)
        first.leave()
    }

    @MainActor func testCancelledAttemptCannotReceiveIceReadiness() throws {
        let socket = FakeSignalSocket()
        let scheduler = FakeScheduler()
        let pool = BrokerSockets(scheduler: scheduler, createSocket: { _ in socket })
        let key = DeviceKey()
        var ready = 0
        let cancelled = try pool.join(
            url: URL(string: "wss://broker.test")!, signer: key,
            member: .init(
                ready: { _ in XCTFail("Cancelled member became ready") }, relayed: { _ in }, refused: { _ in },
                lost: { _ in }))
        let held = try pool.join(
            url: URL(string: "wss://broker.test")!, signer: key,
            member: .init(ready: { _ in ready += 1 }, relayed: { _ in }, refused: { _ in }, lost: { _ in }))
        try socket.receive(.object(["type": .string("ready")]))
        cancelled.leave()
        try socket.receive(
            .object([
                "type": .string("ice"), "id": socket.writes.last!["id"]!, "servers": .array([]), "expiresAt": .null,
            ]))
        XCTAssertEqual(ready, 1)
        held.leave()
        scheduler.advance()
        XCTAssertTrue(socket.closed)
    }

    @MainActor func testAGlanceAtAnotherAppKeepsTheLink() {
        let scheduler = FakeScheduler()
        let pool = MachineConnections(scheduler: scheduler, monitorPaths: false)
        let links = FakeLinks()
        var slept = 0
        pool.stayAwake = { _ in { slept += 1 } }
        pool.setScene("scene", foreground: true)
        let lease = pool.hold(machineID: "machine", open: links.open, events: .ignored)
        links.last.events.opened()
        pool.setScene("scene", foreground: false, lingers: true)
        XCTAssertNoThrow(try lease.send("still open"))
        pool.setScene("scene", foreground: true)
        XCTAssertEqual(slept, 1)
        scheduler.advance()
        XCTAssertEqual(links.all.count, 1)
        XCTAssertEqual(links.last.closes, 0)
        pool.disconnectAll()
    }

    @MainActor func testLinksCloseBeforeTheAppIsSuspended() {
        let scheduler = FakeScheduler()
        let pool = MachineConnections(scheduler: scheduler, monitorPaths: false)
        let links = FakeLinks()
        var slept = 0
        var expire: (@MainActor () -> Void)?
        pool.stayAwake = { expired in
            expire = expired
            return { slept += 1 }
        }
        var closesHeard: [Int] = []
        pool.closedInBackground = { closesHeard.append(links.last.closes) }
        pool.setScene("scene", foreground: true)
        _ = pool.hold(machineID: "machine", open: links.open, events: .ignored)
        links.last.events.opened()
        pool.setScene("scene", foreground: false, lingers: true)
        XCTAssertEqual(closesHeard, [])
        scheduler.advance()
        XCTAssertEqual(links.last.closes, 1)
        XCTAssertEqual(closesHeard, [1])
        // The goodbye still has to leave the phone.
        XCTAssertEqual(slept, 0)
        scheduler.advance()
        XCTAssertEqual(slept, 1)
        pool.setScene("scene", foreground: true)
        XCTAssertEqual(links.all.count, 2)
        links.last.events.opened()
        pool.setScene("scene", foreground: false, lingers: true)
        expire?()
        scheduler.advance()
        XCTAssertEqual(links.last.closes, 1)
        XCTAssertEqual(slept, 2)
        pool.setScene("scene", foreground: true)
        pool.setScene("scene", foreground: false)
        XCTAssertEqual(links.last.closes, 1)
        XCTAssertEqual(slept, 2)
        pool.disconnectAll()
    }

    @MainActor func testALinkThatDropsBehindAnotherAppReopensOnReturn() {
        let scheduler = FakeScheduler()
        let pool = MachineConnections(scheduler: scheduler, monitorPaths: false)
        let links = FakeLinks()
        pool.stayAwake = { _ in {} }
        pool.setScene("scene", foreground: true)
        _ = pool.hold(machineID: "machine", open: links.open, events: .ignored)
        links.last.events.opened()
        pool.setScene("scene", foreground: false, lingers: true)
        links.last.events.closed(TransportFailure.invalid("Network lost"))
        XCTAssertEqual(links.all.count, 1)
        pool.setScene("scene", foreground: true)
        XCTAssertEqual(links.all.count, 2)
        pool.disconnectAll()
    }

    @MainActor func testMultipleScenesOneMachineAndReconnectCancellation() {
        let scheduler = FakeScheduler()
        let pool = MachineConnections(scheduler: scheduler, monitorPaths: false)
        let links = FakeLinks()
        pool.setScene("one", foreground: true)
        pool.setScene("two", foreground: true)
        let first = pool.hold(machineID: "machine", open: links.open, events: .ignored)
        let second = pool.hold(machineID: "machine", open: links.open, events: .ignored)
        XCTAssertEqual(links.all.count, 1)
        links.all[0].events.opened()
        pool.setScene("one", foreground: false)
        XCTAssertEqual(links.all[0].closes, 0)
        pool.setScene("two", foreground: false)
        XCTAssertEqual(links.all[0].closes, 1)
        pool.setScene("one", foreground: true)
        XCTAssertEqual(links.all.count, 2)
        links.all[0].events.closed(TransportFailure.invalid("Stale callback"))
        XCTAssertEqual(scheduler.pending.count, 0)
        links.all[1].events.closed(TransportFailure.invalid("Network lost"))
        XCTAssertEqual(scheduler.pending.count, 1)
        scheduler.advance()
        XCTAssertEqual(links.all.count, 3)
        pool.pathChanged(to: NetworkIdentity(reachable: true, interface: "en0"))
        XCTAssertEqual(links.all.count, 3)
        pool.pathChanged(to: NetworkIdentity(reachable: true, interface: "pdp_ip0"))
        XCTAssertEqual(links.all.count, 4)
        first.release()
        XCTAssertEqual(pool.machineCount, 1)
        second.release()
        XCTAssertEqual(scheduler.delays.last, 30_000)
        XCTAssertEqual(pool.machineCount, 1)
        let returning = pool.hold(machineID: "machine", open: links.open, events: .ignored)
        XCTAssertEqual(scheduler.pending.count, 0)
        XCTAssertEqual(links.all.count, 4)
        returning.release()
        scheduler.advance()
        XCTAssertEqual(pool.machineCount, 0)
        XCTAssertEqual(links.all.count, 4)
        pool.disconnectAll()
    }
}
