#if os(iOS) && canImport(WebRTC)
    import Foundation
    import RuimtePulsar
    @preconcurrency import WebRTC

    @MainActor public final class NativeWebRTCLink: NSObject, MachineLink {
        private static let factory = RTCPeerConnectionFactory()
        private let machineID: String
        private let machineKey: String
        private let signer: any SessionSigner
        private let machineSignaling: MachineSignaling
        private let attemptFailed: (SignalingRoute?) -> Void
        private let ownIce: [JSONValue]
        private let relayOnly: Bool
        /// Asked again for every route it looks for, since a network change is what starts that.
        private let onCellular: @MainActor () -> Bool
        private let access: (() async throws -> JSONValue)?
        private let events: LinkEvents
        private let connectionID: String
        private let startedAt = ProcessInfo.processInfo.systemUptime
        private let scheduler = TaskTransportScheduler()
        private var signaling: SignalingRace?
        private var signalingRoute: SignalingRoute?
        private var peer: RTCPeerConnection?
        private var channel: RTCDataChannel?
        private var bulk: RTCDataChannel?
        private var incoming: DirectFrameInbox?
        private var compression: DirectCompression?
        private var liveness: ChannelLiveness?
        private var gate: ProtocolGate?
        private var receivedBytes: Double?
        private var reportedRoute: LinkRoute?
        private var sampling = false
        private var authenticated = false
        private var proofSent = false
        private var ended = false
        private var negotiationStarted = false
        private var offerSDP: String?
        private var offerSent = false
        private var binding: String?
        private var canReroute = false
        private var reroute: Reroute?
        private var cancelRouteCheck: (() -> Void)?
        private var cancelTimeout: (() -> Void)?
        private var cancelGather: (() -> Void)?
        private var cancelInitialGather: (() -> Void)?
        private var initialGatherElapsed = false
        private var cancelTick: (() -> Void)?
        private var gatherDone: (() -> Void)?
        private var candidates = PendingIceCandidates()
        private var cancelCandidateTurn: (() -> Void)?
        private var offerTask: Task<Void, Never>?
        private var answerTask: Task<Void, Never>?
        private var accessTask: Task<Void, Never>?

        /// An open link that looks for another route, under the session and the channels it has.
        private final class Reroute {
            var answered = false
            var cancelLimit: (() -> Void)?
            var cancelNext: (() -> Void)?
        }

        /// Nothing gets through during the search and a new connection opens within a second or two, so a search that
        /// takes longer only keeps a person waiting.
        private static let rerouteLimitMilliseconds: Double = 6_000
        private static let rerouteRetryMilliseconds: Double = 1_000
        /// Between two questions over a new route. ICE keeps saying it is connected through a restart, also when no new
        /// route works, so only an answer from the machine counts.
        private static let rerouteAskMilliseconds: Double = 500
        /// On the local network the phone's own addresses are all a route needs, and those are there at once.
        private static let localGatherMilliseconds: Double = 30
        private static let initialGatherMilliseconds: Double = 100
        /// The broker drops what one address sends past 20 frames a second, those to other machines included.
        private static let candidateIntervalMilliseconds: Double = 100
        /// How long the machine has to answer over the route there is, once the phone's network changed.
        private static let routeCheckMilliseconds: Double = 1_000

        /// `attemptFailed` runs when an attempt ends before its channel opened, with the way it signaled, nil when none
        /// was ready.
        public init(
            signaling: MachineSignaling, iceServers: [JSONValue], relayOnly: Bool = false,
            onCellular: @escaping @MainActor () -> Bool = { false },
            access: (() async throws -> JSONValue)? = nil,
            events: LinkEvents, attemptFailed: @escaping (SignalingRoute?) -> Void = { _ in }
        ) throws {
            machineSignaling = signaling
            machineID = signaling.machineID
            machineKey = signaling.machineKey
            signer = signaling.signer
            self.attemptFailed = attemptFailed
            self.ownIce = iceServers
            self.relayOnly = relayOnly
            self.onCellular = onCellular
            self.access = access
            self.events = events
            connectionID = try Base64URL.randomToken(bytes: 16)
            super.init()
            incoming = DirectFrameInbox(
                policy: { [weak self] in
                    guard let self, !ended else { return nil }
                    if authenticated { events.progress() }
                    return DirectReceivePolicy(authenticated: authenticated, compression: compression)
                },
                received: { [weak self] in self?.receive($0) })
            cancelTimeout = scheduler.after(milliseconds: 20_000) { [weak self] in
                self?.events.failing(.timeout)
                self?.fail(
                    String(localized: "The direct connection did not come up within 20 seconds.", bundle: .module))
            }
            let race: SignalingRace
            do {
                race = try signaling.race(
                    connectionID: connectionID, scheduler: scheduler,
                    events: .init(
                        ready: { [weak self] route, servers in self?.negotiate(route: route, servers) },
                        signal: { [weak self] envelope in self?.receiveSignal(envelope) },
                        failed: { [weak self] error in self?.end(error) }))
            } catch {
                cancelTimeout?()
                throw error
            }
            self.signaling = race
            race.start(onCellular: onCellular())
        }

        public func send(_ text: String) throws {
            guard authenticated, !ended else {
                throw TransportFailure.invalid(
                    String(localized: "This device is not signed in to the machine.", bundle: .module))
            }
            do { try sendFrame(text) } catch {
                end(error)
                throw error
            }
        }

        public func close() { end(nil) }

        /// iOS tells of many changes that leave the route alone, and looking for another one gives up the route there is.
        public func networkChanged() {
            guard !ended, authenticated, canReroute, reroute == nil, cancelRouteCheck == nil else { return }
            askMachine()
            guard !ended else { return }
            cancelRouteCheck = scheduler.after(milliseconds: Self.routeCheckMilliseconds) { [weak self] in
                self?.cancelRouteCheck = nil
                _ = self?.findAnotherRoute()
            }
        }

        /// The machine answers, so whatever changed, the route works.
        private func routeWorks() {
            cancelRouteCheck?()
            cancelRouteCheck = nil
            // The machine let go of the old route before it answered, so this came over the new one.
            if reroute?.answered == true { settleReroute() }
        }

        private func askMachine() { ping("route") }

        /// False for a link that cannot, which then ends as it always did.
        private func findAnotherRoute() -> Bool {
            guard !ended, authenticated, canReroute, peer != nil else { return false }
            guard reroute == nil else { return true }
            let running = Reroute()
            reroute = running
            running.cancelLimit = scheduler.after(milliseconds: Self.rerouteLimitMilliseconds) { [weak self] in
                self?.fail(TransportWords.stoppedAnswering)
            }
            trace("looking for another route")
            signalReroute(running)
            return true
        }

        private func signalReroute(_ running: Reroute) {
            guard !ended, reroute === running else { return }
            do {
                let race = try machineSignaling.race(
                    connectionID: connectionID, scheduler: scheduler,
                    events: .init(
                        ready: { [weak self] route, servers in self?.offerRoutes(running, route: route, servers) },
                        signal: { [weak self] envelope in self?.receiveSignal(envelope) },
                        failed: { [weak self] _ in self?.retryReroute(running) }))
                signaling = race
                race.start(onCellular: onCellular())
            } catch { retryReroute(running) }
        }

        /// Signaling fails at once while there is no network at all.
        private func retryReroute(_ running: Reroute) {
            guard !ended, reroute === running else { return }
            signaling?.close()
            signaling = nil
            running.cancelNext = scheduler.after(milliseconds: Self.rerouteRetryMilliseconds) { [weak self] in
                self?.signalReroute(running)
            }
        }

        private func offerRoutes(_ running: Reroute, route: SignalingRoute, _ servers: [JSONValue]) {
            guard !ended, reroute === running, let peer else { return }
            do {
                guard peer.setConfiguration(try configuration(servers)) else {
                    throw TransportFailure.invalid(TransportWords.setupFailed)
                }
            } catch {
                end(error)
                return
            }
            signalingRoute = route
            candidates = PendingIceCandidates()
            initialGatherElapsed = false
            offerSDP = nil
            peer.restartIce()
            offerTask = Task { [weak self] in
                let constraints = RTCMediaConstraints(mandatoryConstraints: nil, optionalConstraints: nil)
                do {
                    let description = try await peer.offer(for: constraints)
                    guard let self, self.reroute === running, !Task.isCancelled else { return }
                    try await peer.setLocalDescription(description)
                    guard self.reroute === running, !Task.isCancelled else { return }
                    self.waitForGathering()
                } catch {
                    if !Task.isCancelled { self?.retryReroute(running) }
                }
            }
        }

        /// The answer has to come from the session that proved itself when the link opened.
        private func applyRoutes(_ running: Reroute, answer sdp: String) throws {
            guard let peer, let offerSDP else { return }
            guard try DirectIdentity.channelBinding(offer: offerSDP, answer: sdp) == binding else {
                throw TransportFailure.invalid(TransportWords.stoppedAnswering)
            }
            answerTask = Task { [weak self] in
                do {
                    try await peer.setRemoteDescription(RTCSessionDescription(type: .answer, sdp: sdp))
                    guard let self, self.reroute === running, !Task.isCancelled else { return }
                    running.answered = true
                    try self.exchangeCandidates()
                    self.tryRoute(running)
                } catch {
                    if !Task.isCancelled { self?.end(error) }
                }
            }
        }

        private func tryRoute(_ running: Reroute) {
            guard !ended, reroute === running else { return }
            askMachine()
            running.cancelNext = scheduler.after(milliseconds: Self.rerouteAskMilliseconds) { [weak self] in
                self?.tryRoute(running)
            }
        }

        private func settleReroute() {
            trace("took another route")
            stopReroute()
            // What went unanswered was asked over the old route.
            liveness?.heard(now: now)
            signaling?.close()
            signaling = nil
        }

        private func stopReroute() {
            reroute?.cancelLimit?()
            reroute?.cancelNext?()
            reroute = nil
        }

        private func exchangeCandidates() throws {
            for candidate in candidates.answerApplied() { try addCandidate(candidate) }
            relayLateCandidates()
        }

        private func relayLateCandidates() {
            guard !ended, cancelCandidateTurn == nil,
                let candidate = candidates.nextLate(gathering: peer?.iceGatheringState != .complete)
            else { return }
            relayCandidate(candidate)
            cancelCandidateTurn = scheduler.after(milliseconds: Self.candidateIntervalMilliseconds) { [weak self] in
                self?.cancelCandidateTurn = nil
                self?.relayLateCandidates()
            }
        }

        private func configuration(_ servers: [JSONValue]) throws -> RTCConfiguration {
            let configuration = RTCConfiguration()
            configuration.sdpSemantics = .unifiedPlan
            configuration.iceTransportPolicy = relayOnly ? .relay : .all
            configuration.iceServers = try IceServers.merge(own: ownIce, route: servers).map { server in
                let urls = server["urls"]!.arrayValue!.compactMap(\.stringValue)
                return RTCIceServer(
                    urlStrings: urls, username: server["username"]?.stringValue ?? "",
                    credential: server["credential"]?.stringValue ?? "")
            }
            return configuration
        }

        private func trace(_ message: String) {
            #if DEBUG
                guard ProcessInfo.processInfo.environment["RUIMTE_TRACE_CONNECTION"] == "1" else { return }
                let elapsed = Int((ProcessInfo.processInfo.systemUptime - startedAt) * 1_000)
                print("[connection \(connectionID.prefix(8)) +\(elapsed)ms] \(message)")
            #endif
        }

        private func negotiate(route: SignalingRoute, _ servers: [JSONValue]) {
            guard !ended, !negotiationStarted else { return }
            negotiationStarted = true
            signalingRoute = route
            trace("\(route == .localNetwork ? "door" : "broker") ready, \(servers.count) ICE servers")
            do {
                let configuration = try configuration(servers)
                let constraints = RTCMediaConstraints(mandatoryConstraints: nil, optionalConstraints: nil)
                guard
                    let created = Self.factory.peerConnection(
                        with: configuration, constraints: constraints, delegate: self)
                else {
                    throw TransportFailure.invalid(TransportWords.setupFailed)
                }
                peer = created
                let channelConfiguration = RTCDataChannelConfiguration()
                channelConfiguration.isOrdered = true
                guard
                    let channel = created.dataChannel(
                        forLabel: WireConstants.directChannelLabel, configuration: channelConfiguration)
                else {
                    throw TransportFailure.invalid(TransportWords.setupFailed)
                }
                self.channel = channel
                channel.delegate = self
                offerTask = Task { [weak self] in
                    guard let self, !self.ended else { return }
                    do {
                        let description = try await created.offer(for: constraints)
                        guard !self.ended, !Task.isCancelled else { return }
                        try await created.setLocalDescription(description)
                        guard !self.ended, !Task.isCancelled else { return }
                        self.waitForGathering()
                    } catch {
                        if !Task.isCancelled { self.end(error) }
                    }
                }
            } catch { end(error) }
        }

        private func waitForGathering() {
            guard let peer else { return }
            // Right after a restart this can still tell of the routes before it.
            if peer.iceGatheringState == .complete, reroute == nil {
                offer()
                return
            }
            gatherDone = { [weak self] in self?.offer() }
            // Include initial routes for deployed daemons; slow interfaces and TURN can trickle after the answer.
            let wait =
                signalingRoute == .localNetwork ? Self.localGatherMilliseconds : Self.initialGatherMilliseconds
            cancelInitialGather = scheduler.after(milliseconds: wait) { [weak self] in
                guard let self else { return }
                self.initialGatherElapsed = true
                self.offerIfReady()
            }
            cancelGather = scheduler.after(milliseconds: 5_000) { [weak self] in self?.finishGathering() }
        }

        private func offerIfReady() {
            guard gatherDone != nil, let peer, let sdp = peer.localDescription?.sdp else { return }
            let servers = peer.configuration.iceServers.flatMap(\.urlStrings)
            guard
                PendingIceCandidates.hasEveryRoute(sdp, serverURLs: servers)
                    || initialGatherElapsed && PendingIceCandidates.hasInitialRoute(sdp, relayOnly: relayOnly)
            else { return }
            finishGathering()
        }

        private func finishGathering() {
            cancelInitialGather?()
            cancelInitialGather = nil
            cancelGather?()
            cancelGather = nil
            let finish = gatherDone
            gatherDone = nil
            finish?()
        }

        private func offer() {
            guard !ended, offerSDP == nil, let sdp = peer?.localDescription?.sdp else { return }
            offerSDP = sdp
            candidates.offered(sdp)
            trace("offer with \(sdp.components(separatedBy: "a=candidate:").count - 1) candidates")
            accessTask = Task { [weak self] in
                guard let self else { return }
                do {
                    var signal: [String: JSONValue] = ["kind": .string("offer"), "sdp": .string(sdp)]
                    if let access { signal["access"] = try await access() }
                    guard !ended, !Task.isCancelled else { return }
                    let envelope = try WireSchema.validate(
                        "SignalEnvelopeSchema",
                        .object(["connectionId": .string(connectionID), "signal": .object(signal)]))
                    try signaling?.send(envelope)
                    offerSent = true
                    trace("offer sent")
                } catch { if !Task.isCancelled { end(error) } }
            }
        }

        /// A signal the machine signed for this attempt, whichever way it came.
        private func receiveSignal(_ envelope: JSONValue) {
            guard !ended else { return }
            do {
                let signal = try field(envelope, "signal")
                switch try string(signal, "kind") {
                case "answer":
                    trace("answer received")
                    if let reroute {
                        if !reroute.answered { try applyRoutes(reroute, answer: string(signal, "sdp")) }
                        return
                    }
                    guard let peer, let offerSDP, binding == nil else { return }
                    let sdp = try string(signal, "sdp")
                    binding = try DirectIdentity.channelBinding(offer: offerSDP, answer: sdp)
                    answerTask = Task { [weak self] in
                        guard let self, !self.ended else { return }
                        do {
                            try await peer.setRemoteDescription(RTCSessionDescription(type: .answer, sdp: sdp))
                            guard !self.ended, !Task.isCancelled else { return }
                            self.trace("answer applied")
                            try self.exchangeCandidates()
                        } catch {
                            if !Task.isCancelled { self.end(error) }
                        }
                    }
                case "candidate":
                    if let ready = candidates.received(signal) { try addCandidate(ready) }
                case "close":
                    let reason = try string(signal, "reason")
                    throw TransportFailure.refused(
                        code: MachineErrorCode(rawValue: reason),
                        reason: String(localized: "The machine ended this connection: \(reason).", bundle: .module))
                default: break
                }
            } catch { end(error) }
        }

        private func addCandidate(_ signal: JSONValue) throws {
            let candidate = try string(signal, "candidate")
            guard !candidate.isEmpty else { return }
            let ice = RTCIceCandidate(
                sdp: candidate, sdpMLineIndex: Int32(signal["sdpMLineIndex"]?.numberValue ?? 0),
                sdpMid: signal["sdpMid"]?.stringValue)
            peer?.add(ice) { _ in }
        }

        private func relayCandidate(_ signal: JSONValue) {
            guard !ended, !authenticated || reroute != nil else { return }
            do {
                let envelope = try WireSchema.validate(
                    "SignalEnvelopeSchema",
                    .object([
                        "connectionId": .string(connectionID), "signal": signal,
                    ]))
                try signaling?.send(envelope)
            } catch { end(error) }
        }

        private func generatedCandidate(_ candidate: RTCIceCandidate) {
            guard !ended, !authenticated || reroute != nil else { return }
            let kind =
                candidate.sdp.components(separatedBy: " typ ").last?.components(separatedBy: " ").first ?? "unknown"
            trace("local candidate \(kind)")
            let signal: JSONValue = .object([
                "kind": .string("candidate"), "candidate": .string(candidate.sdp),
                "sdpMid": candidate.sdpMid.map(JSONValue.string) ?? .null,
                "sdpMLineIndex": .number(Double(candidate.sdpMLineIndex)),
            ])
            candidates.generated(signal)
            relayLateCandidates()
            offerIfReady()
        }

        private func receive(_ data: Data, isBinary: Bool) {
            guard !ended else { return }
            liveness?.heard(now: now)
            routeWorks()
            incoming?.push(data, isBinary: isBinary)
        }

        private func receive(_ result: DirectFrameResult) {
            guard !ended else { return }
            switch result {
            case .partial: break
            // The inbox hands the frames of one over by themselves.
            case .several(let results): results.forEach(receive)
            case .failure(let failure):
                switch failure {
                case .tooLarge: fail(TransportWords.tooLarge)
                case .unreadable: fail(TransportWords.unreadableReply)
                case .unexpectedBinary:
                    fail(
                        String(
                            localized: "The machine gave an unexpected answer while connecting.",
                            bundle: .module))
                }
            case .binary(let frame): events.binary(frame)
            case .text(let frame, let units, let deflated):
                if units > 1_024 * 1_024 {
                    trace("received large \(deflated ? "deflated " : "")frame: \(units) UTF-16 units")
                }
                if authenticated {
                    gate?.receive(frame)
                    return
                }
                do { try handshake(JSONValue.decode(Data(frame.utf8))) } catch { end(error) }
            }
        }

        private func handshake(_ frame: JSONValue) throws {
            trace("handshake frame")
            if !proofSent {
                guard let binding else { throw TransportFailure.invalid(TransportWords.setupFailed) }
                let proof = try DirectIdentity.proof(
                    challenge: frame, binding: binding, machineID: machineID, machineKey: machineKey, signer: signer)
                proofSent = true
                compression = DirectCompression.chosen(from: frame["compression"])
                let abilities = frame["abilities"]?.arrayValue?.compactMap(\.stringValue) ?? []
                canReroute = abilities.contains(WireConstants.directRestart)
                if abilities.contains(WireConstants.directBulk) { openBulk() }
                try sendFrame(wireText(proof))
                let gate = protocolGate()
                self.gate = gate
                if abilities.contains(WireConstants.directEarlyFrame) { gate.start() }
                return
            }
            let verdict = try WireSchema.validate("DirectVerdictFrameSchema", frame)
            guard verdict["type"]?.stringValue == "direct.accepted" else {
                throw DirectIdentity.refusal(verdict)
            }
            authenticated = true
            trace("authenticated")
            events.accepted()
            signaling?.close()
            signaling = nil
            liveness = ChannelLiveness(now: now)
            scheduleTick()
            gate?.start()
        }

        private func protocolGate() -> ProtocolGate {
            ProtocolGate(
                send: { [weak self] in try self?.sendFrame($0) },
                open: { [weak self] features in
                    guard let self, !ended else { return }
                    cancelTimeout?()
                    cancelTimeout = nil
                    events.features(features)
                    // The route goes first, so the attempt's measurement knows the path it opened on, a relay the
                    // statistics already found included.
                    report(reportedRoute ?? directRoute)
                    events.opened()
                },
                message: { [weak self] in self?.events.message($0) },
                refuse: { [weak self] in
                    self?.events.failing(.refused)
                    self?.end($0)
                })
        }

        /// The machine sends its files and pictures over this one, beside the text.
        private func openBulk() {
            let configuration = RTCDataChannelConfiguration()
            configuration.isOrdered = true
            bulk = peer?.dataChannel(forLabel: WireConstants.directBulkChannelLabel, configuration: configuration)
            bulk?.delegate = self
        }

        private func report(_ route: LinkRoute) {
            guard reportedRoute != route else { return }
            reportedRoute = route
            events.route(route)
        }

        private var now: Double { ProcessInfo.processInfo.systemUptime * 1_000 }

        private func scheduleTick() {
            cancelTick = scheduler.after(milliseconds: WireConstants.directPingTickMs) { [weak self] in
                guard let self, !self.ended else { return }
                self.tick()
                if !self.ended { self.scheduleTick() }
            }
        }

        private func tick() {
            guard !sampling, let peer else {
                checkLiveness()
                return
            }
            sampling = true
            peer.statistics { [weak self] statistics in
                Task { @MainActor in
                    guard let self else { return }
                    self.sampling = false
                    guard !self.ended else { return }
                    self.observe(statistics)
                    self.checkLiveness()
                }
            }
        }

        /// Takes the bytes received, which liveness counts as hearing the machine, and the route of the selected pair.
        private func observe(_ statistics: RTCStatisticsReport) {
            let stats = Array(statistics.statistics.values)
            let transports = stats.filter { $0.type == "transport" }
            let totals = transports.compactMap { ($0.values["bytesReceived"] as? NSNumber)?.doubleValue }
            if !totals.isEmpty { receivedBytes = totals.reduce(0, +) }
            let selectedID = transports.compactMap { $0.values["selectedCandidatePairId"] as? String }.first
            let pairs = stats.filter { $0.type == "candidate-pair" }
            guard
                let selected = selectedID.flatMap({ statistics.statistics[$0] })
                    ?? pairs.first(where: { ($0.values["selected"] as? Bool) == true })
                    ?? pairs.first(where: {
                        ($0.values["nominated"] as? Bool) == true && ($0.values["state"] as? String) == "succeeded"
                    })
            else { return }
            let candidateType = { (key: String) in
                (selected.values[key] as? String).flatMap {
                    statistics.statistics[$0]?.values["candidateType"] as? String
                }
            }
            let localType = candidateType("localCandidateId")
            let remoteType = candidateType("remoteCandidateId")
            let route = localType == "relay" || remoteType == "relay" ? .relayed : directRoute
            guard reportedRoute != route else { return }
            let rtt = (selected.values["currentRoundTripTime"] as? NSNumber).map { Int($0.doubleValue * 1_000) }
            trace(
                "route \(localType ?? "unknown")/\(remoteType ?? "unknown"), RTT \(rtt.map(String.init) ?? "unknown")ms"
            )
            report(route)
        }

        private var directRoute: LinkRoute { signalingRoute == .localNetwork ? .localNetwork : .broker }

        private func checkLiveness() {
            guard !ended, reroute == nil else { return }
            switch liveness?.tick(now: now, received: receivedBytes) {
            case .ping(let id): ping(id)
            case .dead:
                fail(TransportWords.stoppedAnswering)
            default: break
            }
        }

        private func ping(_ id: String) {
            do {
                let request = try WireSchema.validate(
                    "RequestSchema",
                    .object([
                        "id": .string(id), "type": .string(WireRequest.serverPing.rawValue),
                        "payload": .object([:]),
                    ]))
                try sendFrame(wireText(request))
            } catch { end(error) }
        }

        private func sendFrame(_ frame: String) throws {
            guard let channel, channel.readyState == .open else {
                throw TransportFailure.invalid(String(localized: "The direct connection is not open.", bundle: .module))
            }
            for piece in DirectFraming.outgoing(frame, compression: authenticated ? compression : nil) {
                // A deflated piece starts with a mark no text piece has.
                let isBinary = piece.first.map { $0 < 0x20 } ?? false
                guard channel.sendData(RTCDataBuffer(data: piece, isBinary: isBinary)) else {
                    throw TransportFailure.invalid(
                        String(localized: "The direct connection refused data.", bundle: .module))
                }
            }
        }

        private func fail(_ reason: String) {
            end(TransportFailure.invalid(reason))
        }

        /// Tells the machine an offer it knows goes nowhere, which it would otherwise hold for half a minute.
        private func withdrawOffer(over signaling: SignalingRace?) {
            let envelope: JSONValue = .object([
                "connectionId": .string(connectionID),
                "signal": .object(["kind": .string("close"), "reason": .string("done")]),
            ])
            // The attempt is over either way; without this word the machine ends it on its own.
            try? signaling?.send(envelope)
        }

        private func end(_ error: Error?) {
            guard !ended else { return }
            ended = true
            incoming?.close()
            trace("ended: \(error?.localizedDescription ?? "closed")")
            cancelTimeout?()
            cancelGather?()
            cancelTick?()
            cancelInitialGather?()
            cancelCandidateTurn?()
            gatherDone = nil
            let lostRoute = reroute != nil
            stopReroute()
            cancelRouteCheck?()
            cancelRouteCheck = nil
            offerTask?.cancel()
            offerTask = nil
            answerTask?.cancel()
            answerTask = nil
            accessTask?.cancel()
            accessTask = nil
            let closingSignaling = signaling
            signaling = nil
            if offerSent, !authenticated || lostRoute {
                withdrawOffer(over: closingSignaling)
                // Closing the door's socket drops what is still being written to it.
                scheduler.after(milliseconds: 1_000) { closingSignaling?.close() }
            } else {
                closingSignaling?.close()
            }
            if error != nil, !authenticated { attemptFailed(signalingRoute) }
            let closingPeer = peer
            let closingChannel = channel
            peer = nil
            channel = nil
            bulk?.delegate = nil
            bulk = nil
            closingChannel?.delegate = nil
            closingPeer?.delegate = nil
            if closingChannel?.readyState == .open {
                // SCTP stream reset must reach the machine before tearing down DTLS.
                closingChannel?.close()
                scheduler.after(milliseconds: 2_000) {
                    if closingPeer != nil { LinkProblems.note(.closingPeer) }
                    closingPeer?.close()
                }
            } else {
                closingChannel?.close()
                if closingPeer != nil { LinkProblems.note(.closingPeer) }
                closingPeer?.close()
            }
            events.closed(error)
        }
    }

    extension NativeWebRTCLink: RTCPeerConnectionDelegate, RTCDataChannelDelegate {
        nonisolated public func dataChannelDidChangeState(_ dataChannel: RTCDataChannel) {
            Task { @MainActor [weak self] in
                // A machine that already sent a file over the first channel refuses the second one, and goes on there.
                guard let self, dataChannel === self.channel, dataChannel.readyState == .closed else { return }
                self.fail(String(localized: "The direct connection closed.", bundle: .module))
            }
        }
        nonisolated public func dataChannel(_ dataChannel: RTCDataChannel, didReceiveMessageWith buffer: RTCDataBuffer)
        {
            let data = buffer.data
            let isBinary = buffer.isBinary
            Task { @MainActor [weak self] in self?.receive(data, isBinary: isBinary) }
        }
        nonisolated public func peerConnection(
            _ peerConnection: RTCPeerConnection, didChange stateChanged: RTCSignalingState
        ) {}
        nonisolated public func peerConnection(_ peerConnection: RTCPeerConnection, didAdd stream: RTCMediaStream) {}
        nonisolated public func peerConnection(_ peerConnection: RTCPeerConnection, didRemove stream: RTCMediaStream) {}
        nonisolated public func peerConnectionShouldNegotiate(_ peerConnection: RTCPeerConnection) {}
        nonisolated public func peerConnection(
            _ peerConnection: RTCPeerConnection, didChange newState: RTCIceConnectionState
        ) {
            Task { @MainActor [weak self] in
                self?.trace("ICE state \(newState.rawValue)")
                switch newState {
                case .disconnected: _ = self?.findAnotherRoute()
                default: break
                }
                if newState == .failed, self?.findAnotherRoute() != true {
                    self?.fail(String(localized: "No network path to the machine.", bundle: .module))
                }
            }
        }
        nonisolated public func peerConnection(
            _ peerConnection: RTCPeerConnection, didChange newState: RTCIceGatheringState
        ) {
            Task { @MainActor [weak self] in
                guard newState == .complete else { return }
                self?.finishGathering()
                self?.relayLateCandidates()
            }
        }
        nonisolated public func peerConnection(
            _ peerConnection: RTCPeerConnection, didGenerate candidate: RTCIceCandidate
        ) {
            Task { @MainActor [weak self] in self?.generatedCandidate(candidate) }
        }
        nonisolated public func peerConnection(
            _ peerConnection: RTCPeerConnection, didRemove candidates: [RTCIceCandidate]
        ) {}
        nonisolated public func peerConnection(_ peerConnection: RTCPeerConnection, didOpen dataChannel: RTCDataChannel)
        {}
    }
#endif
