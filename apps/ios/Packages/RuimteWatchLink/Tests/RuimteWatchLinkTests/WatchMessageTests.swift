import Foundation
import RuimteWatchLink
import Testing

private let noon = Date(timeIntervalSinceReferenceDate: 1_000)

private func decode<Value: Decodable>(_ type: Value.Type, _ json: String) throws -> Value {
    try WatchLink.decode(type, from: Data(json.utf8))
}

private let reference = WatchRequestReference(machineID: "mac", chatID: "chat", requestID: "r1", revision: "abc")

@Suite struct WatchMessageTests {
    @Test(arguments: [
        WatchCommand.Action.now(WatchNow(machineID: "mac", settling: "c0")),
        .approve(WatchApprove(request: reference, decision: .allow)),
        .answer(WatchAnswer(request: reference, questionID: "q", text: "Yes")),
        .send(WatchSend(machineID: "mac", chatID: "chat", text: "Go ahead")),
        .chat(WatchChatRead(machineID: "mac", chatID: "chat")),
        .show(WatchShow(machineID: "mac", nodeID: "node", terminal: true)),
    ])
    func aCommandReadsBackAsItWasWritten(action: WatchCommand.Action) throws {
        let command = WatchCommand(id: "c1", action: action, issuedAt: noon)
        #expect(try WatchLink.decode(WatchCommand.self, from: WatchLink.encode(command)) == command)
        #expect(command.expiresAt == noon.addingTimeInterval(20))
    }

    @Test func aCommandOfANewerWatchIsUnsupportedAndNeverAGuess() throws {
        let unknownKind = try decode(
            WatchCommand.self,
            #"{"version":9,"id":"c1","issuedAt":0,"expiresAt":20,"kind":"request","body":{"type":"fs.write"},"extra":1}"#
        )
        #expect(unknownKind.action == .unsupported("request"))

        let always = try decode(
            WatchCommand.self,
            #"""
            {"version":9,"id":"c1","issuedAt":0,"expiresAt":20,"kind":"approve","body":{"decision":"allow-always",
            "request":{"machineID":"mac","chatID":"chat","requestID":"r1","revision":"abc"}}}
            """#)
        #expect(always.action == .unsupported("approve"))
    }

    @Test func aStateOfANewerPhoneKeepsWhatThisWatchCanRead() throws {
        let snapshot = try decode(
            WatchSnapshot.self,
            #"""
            {"version":7,"account":"signed-in","updatedAt":0,"mood":"calm",
            "machines":[{"id":"mac","name":"Mac Studio","online":true,"fans":2}],
            "requests":[
              {"id":"a","kind":"poll","machineID":"mac","nodeID":"n","title":"Release","project":"ruimte"},
              {"id":"b","kind":"approval"}],
            "limits":[1,2]}
            """#)
        #expect(snapshot.machines.map(\.name) == ["Mac Studio"])
        #expect(snapshot.requests.map(\.kind) == [.unknown])
        #expect(snapshot.working.isEmpty)
    }

    @Test func anOutcomeThisWatchDoesNotKnowReadsAsUnknown() throws {
        let reply = try decode(WatchReply.self, #"{"version":3,"commandID":"c1","outcome":"postponed"}"#)
        #expect(reply.outcome == .unknown)
        #expect(reply.snapshot == nil)
    }

    @Test func anApprovalThatDoesNotSayItIsCompleteIsNot() throws {
        #expect(try !decode(WatchApproval.self, #"{"tool":"Bash","command":"ls"}"#).complete)
    }

    @Test func anAskForVoiceAndACommandNeverReadAsEachOther() throws {
        let session = WatchVoiceSession(machineID: "mac", sceneID: "s", sessionID: "v")
        let ask = try WatchLink.encode(WatchVoiceAsk.stop(session))
        #expect(try WatchLink.decode(WatchVoiceAsk.self, from: ask) == .stop(session))
        #expect(throws: (any Error).self) { try WatchLink.decode(WatchCommand.self, from: ask) }
        let command = try WatchLink.encode(WatchCommand(action: .now(WatchNow()), issuedAt: noon))
        #expect(throws: (any Error).self) { try WatchLink.decode(WatchVoiceAsk.self, from: command) }
    }

    @Test func aProblemWithVoiceThisWatchDoesNotKnowReadsAsUnknown() throws {
        #expect(try decode(WatchVoiceAnswer.self, #"{"problem":"busy"}"#).problem == .unknown)
    }

    @Test func aMachineOfAnIPhoneThatDoesNotSpeakOfVoiceStillReads() throws {
        #expect(try decode(WatchMachine.self, #"{"id":"mac","name":"Mac","online":true}"#).voice == nil)
    }

    @Test func theAgeOfAStateIsNoDifferenceInWhatItSays() {
        let machine = WatchMachine(id: "mac", name: "Mac", online: true, readAt: noon)
        let first = WatchSnapshot(updatedAt: noon, machines: [machine])
        var later = first
        later.updatedAt = noon.addingTimeInterval(60)
        later.machines[0].readAt = later.updatedAt
        #expect(first.says(later))
        later.machines[0].online = false
        #expect(!first.says(later))
    }

    @Test func aStateTooLargeForAMessageKeepsTheRequestsLongest() throws {
        let long = String(repeating: "x", count: 900)
        func request(_ id: String) -> WatchRequest {
            WatchRequest(
                kind: .approval, machineID: "mac", nodeID: id, chatID: id, requestID: "r", title: id, project: "p",
                approval: WatchApproval(tool: "Bash", command: long, complete: true))
        }
        func agent(_ id: String) -> WatchAgent {
            WatchAgent(machineID: "mac", nodeID: id, title: long, project: "p")
        }
        let snapshot = WatchSnapshot(
            updatedAt: noon, requests: [request("new"), request("old")], working: [agent("w")], finished: [agent("f")])
        let limit = 2_800
        let fitted = try snapshot.fitted(to: limit)
        #expect(try WatchLink.encode(fitted).count <= limit)
        #expect(fitted.shortened)
        #expect(fitted.finished.isEmpty && fitted.working.isEmpty)
        #expect(fitted.requests.map(\.nodeID) == ["new", "old"])

        let single = try WatchSnapshot(updatedAt: noon, requests: [request("only")]).fitted(to: 600)
        #expect(single.requests.map(\.kind) == [.phone])
        #expect(single.requests[0].approval == nil)
    }

    @Test @MainActor func theTimingLogOutlivesTheAppAndKeepsBothSidesApart() throws {
        let name = "watch-timing-tests"
        let defaults = try #require(UserDefaults(suiteName: name))
        defer { defaults.removePersistentDomain(forName: name) }
        let phone = WatchTiming(commandID: "c1", kind: "approve", side: .phone)
        let watch = WatchTiming(commandID: "c1", kind: "approve", side: .watch)
        let log = WatchTimingLog(defaults: defaults)
        log.change(watch) { $0.mark(.command, at: noon) }
        log.change(watch) { $0.mark(.outcome, at: noon.addingTimeInterval(4)) }
        var other = phone
        other.mark(.start, at: noon.addingTimeInterval(1))
        log.adopt([other])

        let restored = WatchTimingLog(defaults: defaults).entries
        #expect(Set(restored.map(\.side)) == [.phone, .watch])
        let marks = try #require(restored.first { $0.side == .watch }).marks
        #expect(marks.map(\.stage) == [.command, .outcome])
        #expect(marks.map(\.at) == [noon, noon.addingTimeInterval(4)])
    }

    @Test @MainActor func aClearedTimingLogStaysClearedForTheOneThatRecords() throws {
        let name = "watch-timing-clear-tests"
        let defaults = try #require(UserDefaults(suiteName: name))
        defer { defaults.removePersistentDomain(forName: name) }
        let recording = WatchTimingLog(defaults: defaults)
        recording.change(WatchTiming(commandID: "old", kind: "now", side: .watch)) { $0.mark(.command, at: noon) }
        WatchTimingLog(defaults: defaults).clear()
        recording.change(WatchTiming(commandID: "new", kind: "now", side: .watch)) { $0.mark(.command, at: noon) }
        #expect(WatchTimingLog(defaults: defaults).entries.map(\.commandID) == ["new"])
    }
}
