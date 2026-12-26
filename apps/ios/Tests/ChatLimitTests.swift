import RuimtePulsar
import RuimteShared
import RuimteTransport
import SwiftUI
import XCTest

@testable import Ruimte

@MainActor final class ChatLimitTests: XCTestCase {
    private func info(
        limit: JSONValue?, resumeAt: Double? = nil, active: Bool = false, account: String? = nil,
        resumeAtReset: Bool? = nil
    ) -> ChatInfo {
        var values: [String: JSONValue] = [
            "chatId": .string("chat"), "provider": .string("claude"),
            "activeTurnId": active ? .string("t2") : .null,
        ]
        if let limit { values["limit"] = limit }
        if let resumeAt { values["resumeAt"] = .number(resumeAt) }
        if let account { values["account"] = .string(account) }
        if let resumeAtReset { values["resumeAtReset"] = .bool(resumeAtReset) }
        return ChatWire.info(values).chatInfo
    }

    /// What the card says at `now`, in epoch milliseconds.
    private func view(_ info: ChatInfo, now: Double = 0) -> ChatLimitView? {
        ChatLimits.view(info: info, now: Date(timeIntervalSince1970: now / 1000)) { "at\(Int($0))" }
    }

    func testAUsageLimitSaysWhenItResetsOrWhenTheChatGoesOn() {
        let usage = JSONValue.object(["kind": .string("usage"), "resetsAt": .number(5)])
        XCTAssertEqual(
            view(info(limit: usage)),
            ChatLimitView(title: "Stopped on a usage limit", detail: "The limit resets at at5."))
        XCTAssertEqual(view(info(limit: usage, resumeAt: 7))?.detail, "Resumes at at7.")
        XCTAssertNil(view(info(limit: .object(["kind": .string("usage")])))?.detail)
    }

    func testAUsageLimitWhoseResetHasPassedSaysThePersonCanGoOn() {
        let usage = JSONValue.object(["kind": .string("usage"), "resetsAt": .number(5)])
        XCTAssertEqual(
            view(info(limit: usage), now: 5)?.detail, "The limit has reset. Send a message to go on.")
        XCTAssertEqual(view(info(limit: usage, resumeAt: 7), now: 6)?.detail, "Resumes at at7.")
    }

    func testALimitOfAKindThisAppDoesNotKnowIsNotCalledAUsageLimit() {
        XCTAssertEqual(
            view(info(limit: .object(["kind": .string("tokens"), "resetsAt": .number(5)]))),
            ChatLimitView(title: "Stopped on a limit", detail: nil))
    }

    func testAResetOnTheSameWeekdayNextWeekNamesItsDate() {
        let now = Date(timeIntervalSince1970: 1_000_000)
        let nextWeek = now.addingTimeInterval(7 * 86_400 - 3_600)
        XCTAssertEqual(
            ChatLimits.moment(nextWeek.timeIntervalSince1970 * 1000, now: now), Format.dayClock(nextWeek))
    }

    func testAnOverloadAsksForAnotherMessageUnlessItTriesAgainItself() {
        let overload = JSONValue.object(["kind": .string("overload")])
        XCTAssertEqual(
            view(info(limit: overload)),
            ChatLimitView(title: "Model overloaded", detail: "Send a message to try again."))
        XCTAssertEqual(view(info(limit: overload, resumeAt: 3))?.detail, "Retries at at3.")
    }

    func testNothingIsSaidWithoutALimitOrWhileATurnRuns() {
        XCTAssertNil(view(info(limit: nil)))
        XCTAssertNil(view(info(limit: .object(["kind": .string("usage")]), active: true)))
    }

    func testTheLineNamesTheAccountThatRanIntoTheLimit() {
        let view = ChatLimitView(title: "Stopped on a usage limit", detail: "The limit resets at 14:00.")
        XCTAssertEqual(ChatLimits.detail(view, account: "Work"), "Work · The limit resets at 14:00.")
        XCTAssertEqual(ChatLimits.detail(ChatLimitView(title: "", detail: nil), account: "Work"), "Work")
        XCTAssertEqual(ChatLimits.detail(view, account: nil), "The limit resets at 14:00.")
    }

    func testASessionWindowReadsAsAPercentAndItsReset() {
        XCTAssertEqual(
            Locale.current.region?.identifier, "US", "Run this app test with -testLanguage en -testRegion US")
        XCTAssertEqual(Bundle.main.preferredLocalizations.first, "en")
        let now = Date(timeIntervalSince1970: 1_000_000)
        XCTAssertEqual(TimeZone.current.secondsFromGMT(for: now), 0, "Run this app test with TZ=UTC")
        XCTAssertEqual(ChatLimits.sessionLine(AccountSessionWindow(used: 0.456, resetsAt: nil), now: now), "46% used")
        let reset = ChatLimits.sessionLine(
            AccountSessionWindow(used: 0.5, resetsAt: (now.timeIntervalSince1970 + 60) * 1000), now: now)
        XCTAssertEqual(reset, "50% used · resets 01:47 PM")
    }

    func testAnotherAccountWithRoomIsOfferedAfterAUsageLimit() async {
        let machine = LimitMachine()
        let model = ChatModel(client: machine, chatID: "chat", machineID: "mac")
        model.connected = true
        model.accounts = machine.accounts
        model.info = info(limit: .object(["kind": .string("usage")]))
        XCTAssertNil(model.continueTarget)
        await model.readLimits(unread: true, now: Date(timeIntervalSince1970: 1))
        XCTAssertEqual(model.continueTarget?.id, "work")
        XCTAssertEqual(machine.requests.map(\.0), [.usageLimits])
        model.info = info(limit: .object(["kind": .string("overload")]))
        XCTAssertNil(model.continueTarget)
    }

    func testAccountsArrivingAfterTheLimitOfferContinuationWithoutAnotherMessage() async {
        let machine = LimitMachine()
        let model = ChatModel(client: machine, chatID: "chat", machineID: "mac")
        model.connected = true
        model.info = info(limit: .object(["kind": .string("usage")]))
        let window = UIWindow.showing(
            UIHostingController(rootView: ChatLimitBanner(model: model, resumeAllowed: true, openFork: { _ in })),
            size: CGSize(width: 390, height: 400))
        defer { window.close() }
        await displayFrames(2)
        XCTAssertTrue(machine.requests.isEmpty)
        model.accounts = machine.accounts
        await displayFrames(3)
        XCTAssertEqual(model.continueTarget?.id, "work")
        XCTAssertEqual(model.continueTargets.map(\.id), ["work", "spare"])
        XCTAssertEqual(machine.requests.map(\.0), [.usageLimits])
        model.connected = false
        await displayFrames(2)
        model.connected = true
        await displayFrames(3)
        XCTAssertEqual(machine.requests.map(\.0), [.usageLimits, .usageLimits])
        capture(window, name: "usage-limit-account-continuation")
    }

    func testAccountsNobodyReadAreAskedForAtMostEveryFiveMinutes() async {
        let machine = LimitMachine()
        machine.workRead = false
        let model = ChatModel(client: machine, chatID: "chat", machineID: "mac-\(UUID().uuidString)")
        model.connected = true
        model.accounts = machine.accounts
        model.info = info(limit: .object(["kind": .string("usage")]))
        let start = Date(timeIntervalSince1970: 1_000)
        await model.readLimits(unread: true, now: start)
        await model.readLimits(unread: true, now: start.addingTimeInterval(60))
        await model.readLimits(unread: true, now: start.addingTimeInterval(301))
        XCTAssertEqual(machine.requests.filter { $0.0 == .usageRefreshLimits }.count, 2)
    }

    func testContinuingInPlaceStaysAndInAForkOpensIt() async {
        let machine = LimitMachine()
        let model = ChatModel(client: machine, chatID: "chat", machineID: "mac")
        model.connected = true
        model.info = info(limit: .object(["kind": .string("usage")]))
        let work = ProviderAccountEntry(id: "work", kind: "claude", label: "Work")
        let inPlace = await model.continueOn(work)
        XCTAssertNil(inPlace)
        XCTAssertEqual(machine.requests.last?.1, .object(["chatId": .string("chat"), "account": .string("work")]))
        machine.fork = true
        let spare = ProviderAccountEntry(id: "spare", kind: "claude", label: "Personal")
        let fork = await model.continueOn(spare)
        XCTAssertEqual(fork, "fork-node")
        XCTAssertEqual(machine.requests.last?.1, .object(["chatId": .string("chat"), "account": .string("spare")]))
        XCTAssertNil(model.error)
    }

    func testTheChatsResumeSwitchFollowsTheMachineAndCountsOnlyWhileItAllows() {
        let absent = info(limit: nil)
        XCTAssertTrue(ChatLimits.resumeSwitch(info: absent, machineAllows: true) == (true, true))
        XCTAssertTrue(ChatLimits.resumeSwitch(info: absent, machineAllows: false) == (false, false))
        let off = info(limit: nil, resumeAtReset: false)
        XCTAssertTrue(ChatLimits.resumeSwitch(info: off, machineAllows: true) == (false, true))
        let on = info(limit: nil, resumeAtReset: true)
        XCTAssertTrue(ChatLimits.resumeSwitch(info: on, machineAllows: false) == (false, false))
    }

    func testTurningTheSwitchConfiguresTheChat() async {
        let machine = LimitMachine()
        let model = ChatModel(client: machine, chatID: "chat", machineID: "mac")
        await model.setResumeAtReset(false)
        XCTAssertEqual(machine.requests.last?.0, .chatConfigure)
        XCTAssertEqual(machine.requests.last?.1, .object(["chatId": .string("chat"), "resumeAtReset": .bool(false)]))
    }

    func testAFailedContinueOnSaysWhichAccountItWas() async {
        let machine = LimitMachine()
        machine.refuses = true
        let model = ChatModel(client: machine, chatID: "chat", machineID: "mac")
        model.connected = true
        _ = await model.continueOn(ProviderAccountEntry(id: "work", kind: "claude"))
        XCTAssertEqual(model.error, "Could not continue on work. Busy")
    }
}

@MainActor private final class LimitMachine: MachineRequesting {
    var requests: [(WireRequest, JSONValue)] = []
    var fork = false
    var refuses = false
    var workRead = true
    let accounts = ProviderAccountList(entries: [
        ProviderAccountEntry(id: "claude", kind: "claude", state: "ready"),
        ProviderAccountEntry(id: "work", kind: "claude", label: "Work", state: "ready"),
        ProviderAccountEntry(id: "spare", kind: "claude", label: "Personal", state: "ready"),
    ])

    func request(_ type: WireRequest, payload: JSONValue) async throws -> JSONValue {
        requests.append((type, payload))
        if refuses { throw MachineClientError.server(code: "chat-busy", message: "Busy") }
        switch type {
        case .usageLimits, .usageRefreshLimits:
            let window = JSONValue.object([
                "id": .string("session"), "kind": .string("session"), "label": .string("Session"),
                "used": .number(0.2), "resetsAt": .null, "durationMs": .null,
            ])
            return .object([
                "providers": .array(
                    ["work", "spare"].map { id in
                        .object([
                            "kind": .string("claude"), "account": .object(["id": .string(id), "label": .string(id)]),
                            "plan": .null,
                            "checkedAt": .number(workRead ? 1 : 0), "source": .string("probe"),
                            "windows": .array([window.setting("used", .number(id == "work" ? 0.2 : 0.4))]),
                            "cost": .null, "unavailable": .null,
                        ])
                    })
            ])
        case .chatContinueOn:
            guard fork else { return .object(["chatId": .string("chat")]) }
            return .object(["chatId": .string("fork-chat"), "fork": .object(["nodeId": .string("fork-node")])])
        default:
            return .object([:])
        }
    }

    func subscribe(_ event: WireEvent, handler: @escaping @MainActor @Sendable (JSONValue) -> Void) -> () -> Void { {} }
}
