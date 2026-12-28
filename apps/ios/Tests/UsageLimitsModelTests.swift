import RuimtePulsar
import RuimteTransport
import SwiftUI
import XCTest

@testable import Ruimte

@MainActor final class UsageLimitsModelTests: XCTestCase {
    func testOnePendingReadKeepsTheOldValuesOnRefusalAndCanRetry() async {
        let machine = LimitsMachine()
        let model = UsageLimitsModel(client: machine)
        await model.load()
        let before = model.limits
        let entered = expectation(description: "Refresh entered")
        machine.entered = { entered.fulfill() }
        machine.hold = true
        machine.refuse = true
        let pending = Task { await model.refresh() }
        await fulfillment(of: [entered], timeout: 1)
        await model.refresh()
        XCTAssertEqual(machine.refreshes, 1)
        XCTAssertTrue(model.reading)
        machine.release()
        await pending.value
        XCTAssertEqual(model.limits, before)
        XCTAssertEqual(model.problem, "Could not read limits. Try again.")
        XCTAssertFalse(model.reading)
        machine.refuse = false
        await model.refresh()
        XCTAssertEqual(model.limits, machine.snapshot)
        XCTAssertNil(model.problem)
        machine.snapshot = LimitsMachine.limits([
            .object([
                "kind": .string("claude"), "account": .object(["id": .string("work"), "label": .string("Work")]),
                "checkedAt": .number(1_793_340_000_000),
                "windows": .array([
                    .object([
                        "id": .string("session"), "kind": .string("session"), "label": .string("Session"),
                        "used": .number(0.35), "resetsAt": .null, "durationMs": .null,
                    ])
                ]),
                "unavailable": .object(["reason": .string("failed"), "message": .string("CLI did not answer")]),
            ])
        ])
        await record("limits-phone", machine: machine, width: 390)
        await record("limits-tablet-dark", machine: machine, width: 768, dark: true)
    }

    private func record(_ name: String, machine: LimitsMachine, width: CGFloat, dark: Bool = false) async {
        let view = NavigationStack { MachineUsagePage(client: machine, machineName: "Studio") }
            .preferredColorScheme(dark ? .dark : .light)
        let window = UIWindow.showing(
            UIHostingController(rootView: view), size: CGSize(width: width, height: 844))
        defer { window.close() }
        for _ in 0..<10 { await Task.yield() }
        window.layoutIfNeeded()
        if let scroll = window.descendant(of: UIScrollView.self) {
            scroll.setContentOffset(
                CGPoint(x: 0, y: max(0, scroll.contentSize.height - scroll.bounds.height)), animated: false)
        }
        capture(window, name: name)
    }

    func testRefreshingDuringTheFirstLoadKeepsAccountNamesAndLoginCommands() async {
        let machine = LimitsMachine()
        machine.holdSnapshot = true
        let entered = expectation(description: "Initial snapshot held")
        machine.entered = { entered.fulfill() }
        let model = UsageLimitsModel(client: machine)
        let loading = Task { await model.load() }
        await fulfillment(of: [entered], timeout: 1)
        machine.snapshot = LimitsMachine.limits([])
        await model.refresh()
        machine.release()
        await loading.value
        XCTAssertEqual(model.limits, machine.snapshot)
        XCTAssertEqual(model.accounts?.entries.map(\.id), ["work"])
    }

    func testASuccessfulSnapshotClearsAnEarlierRefreshError() async {
        let machine = LimitsMachine()
        let model = UsageLimitsModel(client: machine)
        machine.refuse = true
        await model.refresh()
        XCTAssertNotNil(model.problem)
        await model.load()
        XCTAssertNil(model.problem)
    }

    func testALoadTheMachineRefusesSaysWhatCouldNotBeRead() async throws {
        let snapshot = try JSONValue(encoding: LimitsMachine.limits([]))
        let machine = ScriptedMachine([.usageLimits: { _ in snapshot }])
        machine.refusals = [.usageLimits: "internal", .accountsList: "internal"]
        let model = UsageLimitsModel(client: machine)
        await model.load()
        XCTAssertEqual(model.problem, "Could not read limits. Try again.")
        machine.refusals = [.accountsList: "internal"]
        await model.load()
        XCTAssertNotNil(model.limits)
        XCTAssertEqual(model.problem, "Could not read the accounts of this machine.")
        machine.refusals = [:]
        machine.answers[.accountsList] = { _ in
            .object(["accounts": .object([:]), "statuses": .array([]), "loginCommands": .object([:])])
        }
        await model.load()
        XCTAssertNil(model.problem)
    }

    func testAnOldMachinesReplyOrErrorCannotReplaceTheNewMachinesPage() async {
        for refused in [false, true] {
            let old = LimitsMachine()
            let next = LimitsMachine()
            next.snapshot = LimitsMachine.limits([])
            let model = UsageLimitsModel(client: old)
            let entered = expectation(description: "Old machine read entered")
            old.entered = { entered.fulfill() }
            old.hold = true
            old.refuse = refused
            let pending = Task { await model.refresh() }
            await fulfillment(of: [entered], timeout: 1)
            model.use(next)
            await model.load()
            old.release()
            await pending.value
            XCTAssertEqual(model.limits, next.snapshot)
            XCTAssertNil(model.problem)
            XCTAssertFalse(model.reading)
        }
    }

    func testDisconnectedMachinesSendNoRead() async {
        let machine = LimitsMachine()
        let model = UsageLimitsModel(client: machine)
        machine.connection?(false)
        await model.load()
        await model.refresh()
        XCTAssertEqual(machine.requests, [])
        XCTAssertFalse(model.connected)
    }
}

@MainActor private final class LimitsMachine: MachineRequesting {
    var requests: [WireRequest] = []
    var refreshes = 0
    var hold = false
    var holdSnapshot = false
    var refuse = false
    var entered: (() -> Void)?
    var connection: (@MainActor @Sendable (Bool) -> Void)?
    private var continuation: CheckedContinuation<Void, Never>?
    var snapshot = LimitsMachine.limits([.object(["kind": .string("claude"), "checkedAt": .number(1_000)])])

    /// `usage.limits` as a machine writes it; an entry names the fields it is about and the rest takes defaults.
    static func limits(_ entries: [JSONValue]) -> UsageLimits {
        let defaults: [String: JSONValue] = [
            "plan": .null, "source": .string("probe"), "windows": .array([]), "cost": .null, "unavailable": .null,
        ]
        let providers = entries.map { entry in
            JSONValue.object(defaults.merging(entry.objectValue ?? [:]) { _, given in given })
        }
        return JSONValue.object(["providers": .array(providers)]).usageLimits
    }

    func release() {
        continuation?.resume()
        continuation = nil
    }

    func request(_ type: WireRequest, payload: JSONValue) async throws -> JSONValue {
        requests.append(type)
        let captured = try JSONValue(encoding: snapshot)
        if type == .usageLimits, holdSnapshot {
            holdSnapshot = false
            await withCheckedContinuation { continuation in
                self.continuation = continuation
                entered?()
            }
        }
        if type == .usageRefreshLimits {
            refreshes += 1
            if hold {
                hold = false
                await withCheckedContinuation { continuation in
                    self.continuation = continuation
                    entered?()
                }
            }
            if refuse { throw MachineClientError.invalid("CLI unavailable") }
        }
        if type == .usageSummary {
            return .object([
                "from": .string("2026-10-30"), "to": .string("2026-10-30"), "resolution": .string("day"),
                "timeZone": .string("Europe/Amsterdam"), "buckets": .array([]), "models": .array([]),
                "projects": .array([]), "sessions": .number(0), "roots": .array([]),
                "scan": .object([
                    "at": .number(0), "files": .number(0), "changedFiles": .number(0), "durationMs": .number(0),
                    "running": .bool(false), "failed": .bool(false),
                ]),
                "pricing": .object(["source": .string("none"), "fetchedAt": .null, "models": .number(0)]),
                "rate": .null,
            ])
        }
        if type == .accountsList {
            return .object([
                "accounts": .object(["work": .object(["kind": .string("claude"), "label": .string("Work")])]),
                "statuses": .array([AccountsWire.status("work")]),
                "loginCommands": .object(["claude": .string("claude auth login")]),
            ])
        }
        return type == .usageLimits ? captured : try JSONValue(encoding: snapshot)
    }

    func observeConnection(_ handler: @escaping @MainActor @Sendable (Bool) -> Void) -> () -> Void {
        connection = handler
        handler(true)
        return { [weak self] in self?.connection = nil }
    }
    func subscribe(_ event: WireEvent, handler: @escaping @MainActor @Sendable (JSONValue) -> Void) -> () -> Void { {} }
}
