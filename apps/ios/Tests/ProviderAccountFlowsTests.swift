import RuimtePulsar
import RuimteTransport
import SwiftUI
import XCTest

@testable import Ruimte

@MainActor final class ProviderAccountFlowsTests: XCTestCase {
    func testAnExplicitOriginalAccountOverridesTheMachineOrderInBothChatPayloads() async throws {
        let machine = AccountFlowMachine()
        let model = NewChatModel(client: machine, machineID: "mac")
        await model.load()
        XCTAssertNil(model.account(for: "claude"))
        model.choose("claude", provider: "claude")
        let project = JSONValue.object(["accounts": .object(["claude": .object(["off": .array([.string("work")])])])])
        await record(
            "account-picker-phone",
            view: NewChatAccountSheet(
                model: model, provider: "claude", project: project, connected: true, start: {}, close: {}), width: 390)
        await record(
            "account-picker-tablet",
            view: NewChatAccountSheet(
                model: model, provider: "claude", project: project, connected: true, start: {}, close: {}), width: 768)
        _ = await model.start(provider: "claude")
        XCTAssertEqual(machine.sent.last?.1["account"], .string("claude"))
        XCTAssertEqual(
            NewChat.projectView(id: "chat", provider: "claude", account: "claude")["node"]?["account"],
            .string("claude"))
        model.choose(nil, provider: "claude")
        XCTAssertNil(model.account(for: "claude"))
    }

    func testAProjectOffRuleRefusesTheExplicitChoiceBeforeCreatingAChat() async {
        let machine = AccountFlowMachine()
        let model = NewChatModel(client: machine, machineID: "mac")
        await model.load()
        model.choose("work", provider: "claude")
        let project = JSONValue.object(["accounts": .object(["claude": .object(["off": .array([.string("work")])])])])
        do {
            _ = try await model.prepare(provider: "claude", project: project)
            XCTFail("An off account must refuse")
        } catch { XCTAssertEqual(error.localizedDescription, "Off in this project") }
        XCTAssertFalse(machine.sent.contains { $0.0 == .projectNewChat })
        XCTAssertEqual(model.choices["claude"], "work")
    }

    func testTheStartableStatesAndADeletedSelectionNeverFallBack() async throws {
        let machine = AccountFlowMachine()
        let model = NewChatModel(client: machine, machineID: "mac")
        for state in [
            "checking", "ready", "disabled", "signed-out", "folder-missing", "unavailable", "not-found", "failed",
        ] {
            machine.status = state
            await model.load()
            model.choose("work", provider: "claude")
            XCTAssertEqual(
                model.refusal(provider: "claude") == nil, ["checking", "ready", "failed"].contains(state), state)
        }
        machine.status = nil
        await model.load()
        XCTAssertNil(model.refusal(provider: "claude"))
        machine.accounts["work"] = nil
        let place = await model.start(provider: "claude")
        XCTAssertNil(place)
        XCTAssertEqual(model.choices["claude"], "work")
        XCTAssertFalse(machine.sent.contains { $0.0 == .projectNewChat })
    }

    func testAFailedGrokProbeStillAllowsAutomaticAndNamedChats() async {
        let machine = AccountFlowMachine()
        machine.providerKind = "grok"
        machine.accounts = ["work": .object(["kind": .string("grok"), "label": .string("Work")])]
        machine.status = "failed"
        let model = NewChatModel(client: machine, machineID: "mac")
        await model.load()
        let automatic = await model.start(provider: "grok")
        XCTAssertNotNil(automatic)
        model.choose("work", provider: "grok")
        let named = await model.start(provider: "grok")
        XCTAssertNotNil(named)
        XCTAssertEqual(machine.sent.last?.1["account"], .string("work"))
    }

    func testAnAccountUpdateDuringPreflightDoesNotCancelTheStart() async {
        let machine = AccountFlowMachine()
        let model = NewChatModel(client: machine, machineID: "mac")
        await model.load()
        model.choose("work", provider: "claude")
        let held = expectation(description: "Start preflight held")
        machine.holdList = true
        machine.listHeld = { held.fulfill() }
        let starting = Task { await model.start(provider: "claude") }
        await fulfillment(of: [held], timeout: 1)
        await model.load()
        machine.releaseList()
        let place = await starting.value
        XCTAssertNotNil(place)
        XCTAssertNil(model.problem)
        XCTAssertEqual(machine.sent.last?.1["account"], .string("work"))
    }

    func testAccountChoicesSkipOffAccountsAndLetAnUnavailablePickBeChanged() async {
        let machine = AccountFlowMachine()
        let model = NewChatModel(client: machine, machineID: "mac")
        await model.load()
        XCTAssertTrue(model.needsAccountChoice(provider: "claude"))
        let project = JSONValue.object(["accounts": .object(["claude": .object(["off": .array([.string("work")])])])])
        XCTAssertFalse(model.needsAccountChoice(provider: "claude", project: project))
        model.choose("work", provider: "claude")
        machine.accounts["work"] = nil
        await model.load()
        XCTAssertNotNil(model.refusal(provider: "claude"))
        XCTAssertTrue(model.needsAccountChoice(provider: "claude"))
        model.choose(nil, provider: "claude")
        XCTAssertNil(model.refusal(provider: "claude"))
        XCTAssertFalse(model.needsAccountChoice(provider: "claude"))
    }

    func testAnAccountAtItsLimitIsMarkedAndStillChosenOnPurpose() async {
        let machine = AccountFlowMachine()
        machine.features.insert("usage.limits")
        let reset = Int64(Date.now.timeIntervalSince1970 * 1000) + 86_400_000
        machine.limits = .object([
            "providers": .array([
                .object([
                    "kind": .string("claude"), "plan": .string("max"), "checkedAt": .number(1),
                    "source": .string("probe"), "cost": .null, "unavailable": .null,
                    "windows": .array([
                        .object([
                            "id": .string("weekly"), "kind": .string("weekly"), "label": .string("Weekly"),
                            "used": .number(1), "resetsAt": .number(Double(reset)), "durationMs": .null,
                        ])
                    ]),
                ])
            ])
        ])
        let model = NewChatModel(client: machine, machineID: "mac")
        await model.load()
        let entries = model.accounts?.accounts(of: "claude") ?? []
        XCTAssertEqual(entries.filter(model.isAtLimit).map(\.id), ["claude"])
        XCTAssertTrue(model.needsAccountChoice(provider: "claude"))
        model.choose("claude", provider: "claude")
        await record(
            "account-picker-at-limit",
            view: NewChatAccountSheet(model: model, provider: "claude", connected: true, start: {}, close: {}),
            width: 390)
        let account = try? await model.prepare(provider: "claude")
        XCTAssertEqual(account, "claude")
    }

    func testANewerAccountReadWinsWhenAnOlderReplyArrivesLast() async {
        let machine = AccountFlowMachine()
        let model = NewChatModel(client: machine, machineID: "mac")
        await model.load()
        let held = expectation(description: "Older new-chat account list held")
        machine.holdList = true
        machine.listHeld = { held.fulfill() }
        let older = Task { await model.load() }
        await fulfillment(of: [held], timeout: 1)
        machine.accounts["work"] = machine.accounts["work"]!.setting("label", .string("Newest name"))
        await model.load()
        machine.releaseList()
        await older.value
        XCTAssertEqual(model.accounts?.entries.first { $0.id == "work" }?.label, "Newest name")
    }

    func testAutomaticUsesTheProjectDefaultInsteadOfAnOlderRememberedAccount() async throws {
        let machine = AccountFlowMachine()
        machine.features.remove("accounts.reorder")
        let domain = "AccountFlowTests.\(UUID().uuidString)"
        let defaults = UserDefaults(suiteName: domain)!
        defer { defaults.removePersistentDomain(forName: domain) }
        let preferences = ChatPreferences(defaults: defaults)
        preferences.rememberAccount("work", provider: "claude", machineID: "mac")
        let model = NewChatModel(client: machine, machineID: "mac", preferences: preferences)
        await model.load()
        XCTAssertEqual(model.account(for: "claude"), "work")
        let project = JSONValue.object([
            "accounts": .object(["claude": .object(["default": .string("claude"), "off": .array([.string("work")])])])
        ])
        let automatic = try await model.prepare(provider: "claude", project: project)
        XCTAssertNil(automatic)
        model.choose("work", provider: "claude")
        do {
            _ = try await model.prepare(provider: "claude", project: project)
            XCTFail("A named off account must refuse")
        } catch { XCTAssertEqual(error.localizedDescription, "Off in this project") }
    }

    private func record<Content: View>(_ name: String, view: Content, width: CGFloat) async {
        let window = UIWindow.showing(
            UIHostingController(rootView: view), size: CGSize(width: width, height: 844))
        defer { window.close() }
        await Task.yield()
        capture(window, name: name)
    }
}

@MainActor private final class AccountFlowMachine: MachineRequesting, MachineFeatures {
    var features: Set<String> = ["accounts.reorder"]
    var sent: [(WireRequest, JSONValue)] = []
    var status: String? = "ready"
    var providerKind = "claude"
    var holdList = false
    var limits: JSONValue?
    var listHeld: (() -> Void)?
    private var release: CheckedContinuation<Void, Never>?
    var accounts: [String: JSONValue] = [
        "claude": .object(["kind": .string("claude"), "order": .number(1)]),
        "work": .object([
            "kind": .string("claude"), "label": .string("Work"), "order": .number(0),
            "home": .string("/accounts/work"), "shadowHome": .string("/accounts/auth"),
            "future": .object(["keep": .bool(true)]),
            "env": .array([
                .object([
                    "name": .string("SECRET"), "value": .string(""), "sensitive": .bool(true),
                    "valueRedacted": .bool(true),
                ])
            ]),
        ]),
    ]

    func answers(_ type: WireRequest) -> Bool { features.contains(type.rawValue) }
    func releaseList() {
        release?.resume()
        release = nil
    }
    private var snapshot: JSONValue {
        AccountsWire.snapshot(
            accounts: accounts,
            statuses: status.map { [AccountsWire.status("work", kind: providerKind, state: $0)] } ?? [])
    }

    func request(_ type: WireRequest, payload: JSONValue) async throws -> JSONValue {
        sent.append((type, payload))
        switch type {
        case .providerList:
            return ProviderWire.list([ProviderWire.provider(providerKind, name: "Agent")])
        case .accountsList:
            let value = snapshot
            if holdList {
                holdList = false
                await withCheckedContinuation { continuation in
                    release = continuation
                    listHeld?()
                }
            }
            return value
        case .projectNewChat:
            return .object(["summary": ProjectRowWire.summary("chats", scratch: true), "viewId": .string("chat")])
        case .usageLimits: return limits ?? .object(["providers": .array([])])
        default: return .object([:])
        }
    }
    func subscribe(_ event: WireEvent, handler: @escaping @MainActor @Sendable (JSONValue) -> Void) -> () -> Void { {} }
}
