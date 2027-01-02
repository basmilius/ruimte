import Foundation
import RuimtePulsar
import RuimteTransport
import RuimteWatchLink
import XCTest

@testable import Ruimte

final class RuntimeStartupTests: XCTestCase {
    @MainActor func testRestoringAnAccountSurvivesTheRootViewTaskBeingCanceled() async throws {
        let fixture = try RuntimeStartupFixture()
        defer { fixture.close() }
        fixture.runtime.problem = "Could not reach the address book."
        let firstView = Task { await fixture.runtime.start() }
        await fixture.probe.waitForMachines()
        XCTAssertEqual(fixture.runtime.account?.id, "startup-account")
        firstView.cancel()
        let replacementView = Task { await fixture.runtime.start() }
        await fixture.probe.releaseMachines()
        await firstView.value
        await replacementView.value
        XCTAssertEqual(fixture.runtime.machines.map(\.id), ["startup-machine"])
        XCTAssertNil(fixture.runtime.problem)
        XCTAssertFalse(fixture.runtime.loading)
        let counts = await fixture.probe.counts()
        XCTAssertEqual(counts.machines, 1)
        XCTAssertEqual(counts.providers, 1)
    }

    @MainActor func testProviderDiscoveryFailureDoesNotPreventLoadingARestoredAccountsMachines() async throws {
        let fixture = try RuntimeStartupFixture(providerFailure: true)
        defer { fixture.close() }
        await fixture.probe.releaseMachines()
        await fixture.runtime.start()
        XCTAssertEqual(fixture.runtime.machines.map(\.id), ["startup-machine"])
        XCTAssertNil(fixture.runtime.problem)
        XCTAssertTrue(fixture.runtime.providers.isEmpty)
        XCTAssertFalse(fixture.runtime.loading)
    }

    @MainActor func testRetryAsksForTheWaysToSignInAfterSigningOut() async throws {
        let fixture = try RuntimeStartupFixture(providerFailure: true)
        defer { fixture.close() }
        await fixture.probe.releaseMachines()
        await fixture.runtime.start()
        XCTAssertTrue(fixture.runtime.machinesLoaded)
        await fixture.runtime.signOut()
        XCTAssertFalse(fixture.runtime.machinesLoaded)
        await fixture.probe.recoverProviders()

        await fixture.runtime.retryProviders()

        XCTAssertEqual(fixture.runtime.providers, [.apple, .github])
        XCTAssertNil(fixture.runtime.problem)
    }

    @MainActor func testSignOutCancelsStartupWithoutAllowingItsLateMachineListToRestoreTheAccount() async throws {
        let fixture = try RuntimeStartupFixture()
        defer { fixture.close() }
        let startup = Task { await fixture.runtime.start() }
        await fixture.probe.waitForMachines()
        await fixture.runtime.signOut()
        await fixture.probe.releaseMachines()
        await startup.value
        XCTAssertNil(fixture.runtime.account)
        XCTAssertTrue(fixture.runtime.machines.isEmpty)
        XCTAssertNil(fixture.runtime.problem)
        XCTAssertFalse(fixture.runtime.loading)
        let session = try await fixture.runtime.vault?.restore()
        XCTAssertNil(session)
    }

    // MARK: A tap that opened the app

    private let window = "window"

    private func chat(_ id: String) -> NotificationDestination {
        NotificationDestination(machineID: "startup-machine", nodeID: id, target: "chat")
    }

    private func widgetURL(_ machineID: String) throws -> URL {
        try XCTUnwrap(URL(string: "ruimte://node?machine=\(machineID)&node=chat&target=chat"))
    }

    @MainActor func testATapWaitsForTheMachineTheAddressBookNames() async throws {
        let fixture = try RuntimeStartupFixture()
        defer { fixture.close() }
        let notifications = fixture.runtime.notifications
        notifications.openActivityURL(try widgetURL("startup-machine"), in: window)
        XCTAssertNil(notifications.destination(in: window, active: true))
        let startup = Task { await fixture.runtime.start() }
        await fixture.probe.waitForMachines()
        XCTAssertNotNil(fixture.runtime.account)
        XCTAssertNil(notifications.destination(in: window, active: true), "The account is there and its machine is not")

        await fixture.probe.releaseMachines()
        await startup.value
        XCTAssertEqual(notifications.destination(in: window, active: true)?.machineID, "startup-machine")
        XCTAssertEqual(notifications.destination(in: window, active: true)?.nodeID, "chat")
        XCTAssertNotNil(notifications.take(in: window, active: true))
        XCTAssertNil(notifications.destination(in: window, active: true))
    }

    @MainActor func testALinkToANodeNeedsItsMachine() async throws {
        let fixture = try RuntimeStartupFixture()
        defer { fixture.close() }
        fixture.runtime.notifications.openActivityURL(try widgetURL(""), in: window)
        await fixture.probe.releaseMachines()
        await fixture.runtime.start()
        XCTAssertNil(fixture.runtime.notifications.destination(in: window, active: true))
    }

    @MainActor func testATapOnAKeptMachineDoesNotWaitForTheAddressBook() async throws {
        let fixture = try RuntimeStartupFixture()
        defer { fixture.close() }
        fixture.kept.write([machine("startup-machine")], accountID: "startup-account")
        fixture.runtime.notifications.openActivityURL(try widgetURL("startup-machine"), in: window)
        let startup = Task { await fixture.runtime.start() }
        await fixture.probe.waitForMachines()
        XCTAssertEqual(
            fixture.runtime.notifications.destination(in: window, active: true)?.machineID, "startup-machine")
        await fixture.probe.releaseMachines()
        await startup.value
    }

    @MainActor func testATapThatCannotBeReachedIsForgottenWhenTheStartEnds() async throws {
        for offline in [false, true] {
            let fixture = try RuntimeStartupFixture(machineFailure: offline)
            defer { fixture.close() }
            let notifications = fixture.runtime.notifications
            notifications.openActivityURL(try widgetURL("gone"), in: window)
            await fixture.probe.releaseMachines()
            await fixture.runtime.start()
            XCTAssertNil(notifications.destination(in: window, active: true))

            fixture.runtime.machines = [machine("gone")]
            XCTAssertNil(
                notifications.destination(in: window, active: true),
                "It does not come up once the machine is there after all")
        }
    }

    @MainActor func testATapDoesNotReachTheNextAccount() async throws {
        let fixture = try RuntimeStartupFixture()
        defer { fixture.close() }
        await fixture.probe.releaseMachines()
        await fixture.runtime.start()
        let notifications = fixture.runtime.notifications
        notifications.openActivityURL(try widgetURL("startup-machine"), in: window)
        XCTAssertNotNil(notifications.destination(in: window, active: true))
        await fixture.runtime.signOut()
        // Without an account there is nothing to land on, so this one is not kept either.
        notifications.ask(for: chat("chat"), tap: notifications.tap(in: window))

        fixture.runtime.account = Account(id: "another-account", provider: .apple, login: nil)
        fixture.runtime.machines = [machine("startup-machine")]
        XCTAssertNil(notifications.destination(in: window, active: true))
    }

    @MainActor func testATapThatStillWaitsIsOverOnceThePersonGoesOnInItsWindow() async throws {
        let fixture = try RuntimeStartupFixture()
        defer { fixture.close() }
        let notifications = fixture.runtime.notifications
        notifications.openActivityURL(try widgetURL("startup-machine"), in: window)
        notifications.movedOn(in: "another window")
        await fixture.probe.releaseMachines()
        await fixture.runtime.start()
        XCTAssertNotNil(notifications.destination(in: window, active: true))
        notifications.movedOn(in: window)
        XCTAssertNotNil(notifications.take(in: window, active: true), "One that can land is left to its window")

        let next = try RuntimeStartupFixture()
        defer { next.close() }
        let waiting = next.runtime.notifications
        let unread = waiting.tap()
        waiting.openActivityURL(try widgetURL("startup-machine"), in: window)
        waiting.movedOn(in: window)
        await next.probe.releaseMachines()
        await next.runtime.start()
        XCTAssertNil(waiting.destination(in: window, active: true))
        waiting.ask(for: chat("chat"), tap: unread)
        XCTAssertNil(waiting.destination(in: window, active: true), "Nor does one whose push was still being read")
    }

    /// The notice about an answer that failed carries its route itself, which no push vouches for.
    @MainActor func testANoticeOfAMachineThatWasRemovedLeadsNowhere() async throws {
        let fixture = try RuntimeStartupFixture()
        defer { fixture.close() }
        await fixture.probe.releaseMachines()
        await fixture.runtime.start()
        let notifications = fixture.runtime.notifications
        let removed = NotificationDestination(machineID: "gone", nodeID: "chat", target: "chat")
        notifications.ask(for: removed, tap: notifications.tap())
        XCTAssertNil(notifications.destination(in: window, active: true))

        let general = NotificationDestination(machineID: "", nodeID: "", target: "machine")
        notifications.ask(for: general, tap: notifications.tap())
        XCTAssertNotNil(notifications.take(in: window, active: true), "One about no machine opens Home")

        notifications.ask(for: chat("chat"), tap: notifications.tap())
        fixture.runtime.machines = []
        XCTAssertNil(notifications.take(in: window, active: true), "Its machine left while it waited for a window")
    }

    @MainActor func testWhatIsHeardLateKeepsItsPlaceAmongTheTaps() async throws {
        let fixture = try RuntimeStartupFixture()
        defer { fixture.close() }
        await fixture.probe.releaseMachines()
        await fixture.runtime.start()
        let notifications = fixture.runtime.notifications
        let moment = { Date(timeIntervalSince1970: $0) }
        notifications.clock = { moment(10) }
        notifications.openActivityURL(try widgetURL("startup-machine"), in: window)
        XCTAssertFalse(notifications.wins(notifications.tap(in: window, at: moment(9))))
        XCTAssertTrue(notifications.wins(notifications.tap(in: "another window", at: moment(9))))
        XCTAssertNotNil(notifications.take(in: window, active: true))
        XCTAssertFalse(
            notifications.wins(notifications.tap(in: window, at: moment(9))), "Also once the newer one landed")

        let later = notifications.tap(in: window, at: moment(11))
        XCTAssertTrue(notifications.wins(later))
        notifications.settle(later)
        notifications.clock = { moment(20) }
        notifications.movedOn(in: window)
        let late = notifications.tap(in: window, at: moment(19))
        XCTAssertFalse(notifications.wins(late), "The person went on after it")
        notifications.ask(for: chat("chat"), tap: late)
        XCTAssertNil(notifications.destination(in: window, active: true))
    }

    /// The link of the other window waits on, and says nothing about what a person does in this one.
    @MainActor func testGoingOnInAWindowEndsItsTapWhileALinkWaitsInAnother() async throws {
        let fixture = try RuntimeStartupFixture()
        defer { fixture.close() }
        let notifications = fixture.runtime.notifications
        notifications.openActivityURL(try widgetURL("startup-machine"), in: "another window")
        // The push of this one is still being read while the person types.
        let notification = notifications.tap()
        notifications.movedOn(in: window)
        notifications.ask(for: chat("notified"), tap: notification)
        await fixture.probe.releaseMachines()
        await fixture.runtime.start()
        XCTAssertNil(notifications.destination(in: window, active: true))
        XCTAssertEqual(notifications.take(in: "another window", active: false)?.nodeID, "chat")
    }

    /// The iPhone may hear a tap on the watch only after the person did something else here.
    @MainActor func testATapOnTheWatchThatIsHeardLateLosesFromWhatCameAfterIt() async throws {
        let fixture = try RuntimeStartupFixture()
        defer { fixture.close() }
        await fixture.probe.releaseMachines()
        await fixture.runtime.start()
        let notifications = fixture.runtime.notifications
        let noon = Date(timeIntervalSince1970: 1_800_000_000)
        var now = noon
        notifications.clock = { now }
        let show = WatchCommand(
            action: .show(WatchShow(machineID: "startup-machine", nodeID: "chat", terminal: false)), issuedAt: noon)
        now += 5
        notifications.movedOn(in: window)
        now += 5
        notifications.ask(for: chat("chat"), tap: notifications.tap(at: show.tapped(heardAt: now)))
        XCTAssertNil(notifications.destination(in: window, active: true))
    }

    /// A tap cannot come from the future, nor from before the watch would have given up on it.
    func testATapOnAWatchWithAnotherTimeCountsFromWhenItIsHeard() {
        let noon = Date(timeIntervalSince1970: 1_800_000_000)
        func tapped(_ offset: TimeInterval) -> TimeInterval {
            WatchCommand(action: .now(WatchNow()), issuedAt: noon + offset).tapped(heardAt: noon)
                .timeIntervalSince(noon)
        }
        XCTAssertEqual(tapped(-10), -10)
        XCTAssertEqual(tapped(3), 0)
        XCTAssertEqual(tapped(3_600), 0)
        XCTAssertEqual(tapped(-3_600), 0)
    }

    @MainActor func testATapIsOverAfterAWhile() async throws {
        let fixture = try RuntimeStartupFixture()
        defer { fixture.close() }
        await fixture.probe.releaseMachines()
        await fixture.runtime.start()
        let notifications = fixture.runtime.notifications
        var now = Date(timeIntervalSince1970: 0)
        notifications.clock = { now }
        let slow = notifications.tap(in: window)
        notifications.ask(for: chat("chat"), tap: notifications.tap(in: window))
        now += OutsideTap.life - 1
        XCTAssertNotNil(notifications.destination(in: window, active: true))
        now += 1
        XCTAssertNil(notifications.take(in: window, active: true))
        notifications.ask(for: chat("chat"), tap: slow)
        XCTAssertNil(notifications.destination(in: window, active: true))
    }

    @MainActor func testTheNewestTapWinsWhicheverIsReadFirst() async throws {
        let fixture = try RuntimeStartupFixture()
        defer { fixture.close() }
        await fixture.probe.releaseMachines()
        await fixture.runtime.start()
        let notifications = fixture.runtime.notifications
        let older = notifications.tap()
        let newer = notifications.tap()
        notifications.ask(for: chat("newer"), tap: newer)
        notifications.ask(for: chat("older"), tap: older)
        XCTAssertEqual(notifications.take(in: window, active: true)?.nodeID, "newer")
        notifications.ask(for: chat("older"), tap: older)
        XCTAssertNil(notifications.destination(in: window, active: true), "Also once the newer one landed")
    }

    @MainActor func testATapReadUnderOneAccountDoesNotLandInTheNext() async throws {
        let fixture = try RuntimeStartupFixture()
        defer { fixture.close() }
        await fixture.probe.releaseMachines()
        await fixture.runtime.start()
        let notifications = fixture.runtime.notifications
        let tap = notifications.tap()
        await fixture.runtime.signOut()
        fixture.runtime.account = Account(id: "another-account", provider: .apple, login: nil)
        fixture.runtime.machines = [machine("startup-machine")]
        notifications.ask(for: chat("chat"), tap: tap)
        XCTAssertNil(notifications.destination(in: window, active: true))
        notifications.ask(for: chat("chat"), tap: notifications.tap())
        XCTAssertNotNil(notifications.destination(in: window, active: true))
    }

    @MainActor func testALinkLandsInItsWindowAndANotificationInTheActiveOne() async throws {
        let fixture = try RuntimeStartupFixture()
        defer { fixture.close() }
        await fixture.probe.releaseMachines()
        await fixture.runtime.start()
        let notifications = fixture.runtime.notifications
        notifications.openActivityURL(try widgetURL("startup-machine"), in: window)
        XCTAssertNil(notifications.take(in: "another window", active: true))
        XCTAssertNotNil(notifications.take(in: window, active: false))

        notifications.ask(for: chat("chat"), tap: notifications.tap())
        XCTAssertNil(notifications.take(in: "another window", active: false))
        XCTAssertNotNil(notifications.take(in: window, active: true))
        XCTAssertNil(notifications.take(in: "another window", active: true), "One window takes it")
    }

    // MARK: The machines of an earlier start

    private func machine(_ id: String, name: String = "Kept") -> Machine {
        Machine(
            id: id, name: name, icon: nil, publicKey: String(repeating: "k", count: 43),
            brokerUrl: "wss://broker.test", lastSeenAt: nil)
    }

    @MainActor func testAStartHasTheKeptMachinesAndTheirProjectsBeforeTheAddressBookAnswers() async throws {
        let fixture = try RuntimeStartupFixture()
        defer { fixture.close() }
        fixture.kept.write([machine("startup-machine")], accountID: "startup-account")
        let project = ProjectRowWire.summary("acme", name: "acme-web", opened: 1)
        fixture.defaults.set(
            try JSONValue.array([project]).encoded(), forKey: ProjectsCache.key(machineID: "startup-machine"))
        let startup = Task { await fixture.runtime.start() }
        await fixture.probe.waitForMachines()

        XCTAssertEqual(fixture.runtime.machines.map(\.name), ["Kept"])
        XCTAssertFalse(fixture.runtime.machinesLoaded, "Only an answer of the address book counts as the list")
        let projects = UnifiedProjects(defaults: fixture.defaults)
        defer { projects.stop() }
        projects.reconcile(runtime: fixture.runtime)
        XCTAssertEqual(projects.lastUsed.map(\.summary.name), ["acme-web"])
        let session = fixture.runtime.session(for: machine("startup-machine"))

        await fixture.probe.releaseMachines()
        await startup.value
        XCTAssertEqual(fixture.runtime.machines.map(\.name), ["Computer"])
        XCTAssertTrue(fixture.runtime.machinesLoaded)
        XCTAssertTrue(
            fixture.runtime.session(for: machine("startup-machine")) === session,
            "The same machine goes on with the link the start opened")
        XCTAssertEqual(fixture.kept.read(accountID: "startup-account").map(\.name), ["Computer"])
    }

    @MainActor func testAKeptMachineTheAddressBookNoLongerNamesGoesWithItsPairing() async throws {
        let fixture = try RuntimeStartupFixture()
        defer { fixture.close() }
        let gone = machine("gone")
        fixture.kept.write([gone, machine("startup-machine")], accountID: "startup-account")
        let pairings = UserDefaultsPairingStore(defaults: fixture.defaults)
        let identity = PairingIdentity(machineID: gone.id, machineKey: gone.publicKey, clientKey: "client")
        pairings.insert(identity)
        await fixture.probe.releaseMachines()
        await fixture.runtime.start()
        XCTAssertEqual(fixture.runtime.machines.map(\.id), ["startup-machine"])
        XCTAssertFalse(pairings.contains(identity))
        XCTAssertEqual(fixture.kept.read(accountID: "startup-account").map(\.id), ["startup-machine"])
    }

    @MainActor func testSigningOutForgetsTheKeptMachines() async throws {
        let fixture = try RuntimeStartupFixture()
        defer { fixture.close() }
        await fixture.probe.releaseMachines()
        await fixture.runtime.start()
        XCTAssertFalse(fixture.kept.read(accountID: "startup-account").isEmpty)
        await fixture.runtime.signOut()
        XCTAssertTrue(fixture.kept.read(accountID: "startup-account").isEmpty)
    }

    @MainActor func testTheKeptMachinesOfAnotherAccountAreNeverUsed() async throws {
        let fixture = try RuntimeStartupFixture()
        defer { fixture.close() }
        fixture.kept.write([machine("theirs")], accountID: "another-account")
        let startup = Task { await fixture.runtime.start() }
        await fixture.probe.waitForMachines()
        XCTAssertTrue(fixture.runtime.machines.isEmpty)
        XCTAssertTrue(fixture.kept.read(accountID: "another-account").isEmpty)
        await fixture.probe.releaseMachines()
        await startup.value
    }

    @MainActor func testASessionThatEndedTakesTheKeptMachinesAlong() async throws {
        let fixture = try RuntimeStartupFixture(sessionEnded: true)
        defer { fixture.close() }
        fixture.kept.write([machine("startup-machine")], accountID: "startup-account")
        await fixture.runtime.start()
        XCTAssertNil(fixture.runtime.account)
        XCTAssertTrue(fixture.runtime.machines.isEmpty)
        XCTAssertTrue(fixture.kept.read(accountID: "startup-account").isEmpty)
    }

    @MainActor func testWithoutANetworkTheKeptMachinesStay() async throws {
        let fixture = try RuntimeStartupFixture(machineFailure: true)
        defer { fixture.close() }
        fixture.kept.write([machine("startup-machine")], accountID: "startup-account")
        fixture.runtime.connections.pathChanged(reachable: false)
        await fixture.runtime.start()
        XCTAssertTrue(fixture.runtime.offline)
        XCTAssertEqual(fixture.runtime.machines.map(\.name), ["Kept"])
        XCTAssertFalse(fixture.runtime.machinesLoaded)
        XCTAssertEqual(fixture.kept.read(accountID: "startup-account").map(\.name), ["Kept"])
    }
}

final class NotificationSyncTests: XCTestCase {
    @MainActor func testACancelledSyncLeavesNoProblem() async throws {
        for replacementFails in [false, true] {
            for lateFailure in [false, true] {
                let probe = NotificationSyncProbe(replacementFails: replacementFails, lateFailure: lateFailure)
                let fixture = try NotificationSyncFixture(probe: probe)
                defer { fixture.close() }
                let coordinator = fixture.runtime.notifications
                let waiting = Task { await coordinator.synchronize() }
                await probe.waitForRequest()
                let request = await probe.firstRequest
                XCTAssertEqual(request?.httpMethod, "DELETE")
                XCTAssertEqual(request?.url?.path, "/v1/push/devices/retired")
                XCTAssertEqual(request?.value(forHTTPHeaderField: "Authorization"), "Bearer \(testAccessToken)")

                waiting.cancel()
                await coordinator.synchronize()
                let expected = replacementFails ? "Newer sync failed" : nil
                XCTAssertEqual(coordinator.problem, expected)
                await probe.releaseRequest()
                await waiting.value
                XCTAssertEqual(coordinator.problem, expected)
                let state = await probe.state()
                XCTAssertEqual(state.requests, 2)
                XCTAssertTrue(state.cancelledAtCompletion)
            }
        }
        try await assertCancellationWhileConnecting()
    }

    @MainActor private func assertCancellationWhileConnecting() async throws {
        let connections = MachineConnections(scheduler: ManualScheduler(), monitorPaths: false)
        let fixture = try NotificationSyncFixture(connections: connections)
        defer { fixture.close() }
        let machine = Machine(
            id: fixture.domain, name: "Offline", icon: nil,
            publicKey: String(repeating: "A", count: 43), brokerUrl: "wss://broker.test", lastSeenAt: nil)
        fixture.runtime.machines = [machine]
        let arrival = NativeArrival()
        var attempts = 0
        var opened: NotificationSyncLink?
        connections.setScene("notification-sync", foreground: true)
        let seed = connections.hold(
            machineID: machine.id,
            open: { events in
                attempts += 1
                // Leave the existing opener cached for the real session's next hold.
                if attempts == 1 { throw MachineClientError.disconnected }
                let link = NotificationSyncLink(events: events)
                opened = link
                arrival.record()
                return link
            }, events: LinkEvents(opened: {}, message: { _ in }, closed: { _ in }))
        seed.release()
        let coordinator = fixture.runtime.notifications
        let atOnce = Task { await coordinator.synchronize() }
        atOnce.cancel()
        await atOnce.value
        XCTAssertNil(coordinator.problem)
        let waiting = Task { await coordinator.synchronize() }
        await arrival.wait()
        let link = try XCTUnwrap(opened)
        XCTAssertEqual(attempts, 2)
        XCTAssertNil(coordinator.problem)
        waiting.cancel()
        await waiting.value
        XCTAssertNil(coordinator.problem)
        let lateOpen = NativeTaskDrain {
            link.events.features(["push.subscribe"])
            link.events.opened()
        }
        await lateOpen.finish()
        XCTAssertFalse(fixture.runtime.session(for: machine).connected)
        XCTAssertTrue(link.sent.isEmpty)
    }

    @MainActor func testAChoiceMadeWhileAMachineAnswersStandsOverWhatThatMachineDoes() async throws {
        for chosenBefore in [true, false] {
            let connections = MachineConnections(scheduler: ManualScheduler(), monitorPaths: false)
            let fixture = try NotificationSyncFixture(enabled: false, connections: connections)
            defer { fixture.close() }
            let defaults = try XCTUnwrap(UserDefaults(suiteName: fixture.domain))
            defaults.set(false, forKey: "ruimte.push.activities")
            if chosenBefore { NotificationPreferences().save(defaults) }
            let machine = Machine(
                id: fixture.domain, name: "Studio", icon: nil,
                publicKey: String(repeating: "A", count: 43), brokerUrl: "wss://broker.test", lastSeenAt: nil)
            fixture.runtime.machines = [machine]
            let coordinator = fixture.runtime.notifications
            let session = fixture.runtime.session(for: machine)
            let reply = NotificationPreferencesReply { coordinator.preferences.notify = [.turn] }
            session.rpc = reply.client
            defer { reply.client.shutdown() }
            connections.setScene("notification-preferences", foreground: true)
            var link: NotificationSyncLink?
            let holder = connections.hold(
                machineID: machine.id,
                open: { events in
                    let opened = NotificationSyncLink(events: events)
                    link = opened
                    return opened
                }, events: LinkEvents(opened: {}, message: { _ in }, closed: { _ in }))
            defer { holder.release() }
            link?.events.opened()
            session.retain()
            defer { session.release() }
            await waitForNativeState { session.connected }

            await coordinator.readPreferences()

            XCTAssertTrue(reply.answered)
            XCTAssertEqual(coordinator.preferences.notify, [.turn])
        }
    }

    @MainActor func testSynchronizationUsesOnlyItsRuntimeDefaultsAndPushStore() async throws {
        let standardBefore = UserDefaults.standard.dictionaryRepresentation().filter {
            $0.key.hasPrefix("ruimte.push.")
        }
        let shared = try XCTUnwrap(UserDefaults(suiteName: SharedPushStore.group))
        let sharedBefore = shared.data(forKey: "push-context")
        let first = try NotificationSyncFixture()
        let second = try NotificationSyncFixture(enabled: false)
        defer {
            first.close()
            second.close()
        }
        XCTAssertTrue(first.runtime.notifications.enabled)
        XCTAssertFalse(second.runtime.notifications.enabled)
        await first.runtime.notifications.synchronize()
        XCTAssertEqual(try first.store.context()?.handle, first.domain)
        XCTAssertEqual(try first.store.context()?.machinePublicKeys, [:])
        XCTAssertEqual(try second.store.context()?.handle, second.domain)
        XCTAssertEqual(try second.store.context()?.machinePublicKeys, ["untouched": "key"])
        XCTAssertNil(first.runtime.notifications.problem)
        XCTAssertEqual(shared.data(forKey: "push-context"), sharedBefore)
        let standardAfter = UserDefaults.standard.dictionaryRepresentation().filter { $0.key.hasPrefix("ruimte.push.") }
        XCTAssertEqual(standardAfter as NSDictionary, standardBefore as NSDictionary)
    }
}

@MainActor
private final class NotificationSyncFixture {
    let domain = "app.ruimte.tests.notifications.\(UUID().uuidString)"
    let runtime: AppRuntime
    let store: SharedPushStore
    private let defaults: UserDefaults
    private let connections: MachineConnections

    init(probe: NotificationSyncProbe? = nil, enabled: Bool = true, connections: MachineConnections? = nil) throws {
        let defaults = try XCTUnwrap(UserDefaults(suiteName: domain))
        defaults.set(enabled, forKey: "ruimte.push.enabled")
        if probe != nil { defaults.set(["retired"], forKey: "ruimte.push.retired-handles") }
        let store = try SharedPushStore(accessGroup: domain, suiteName: domain)
        try store.save(PushDeviceContext(handle: domain, machinePublicKeys: ["untouched": "key"]))
        let connections = connections ?? MachineConnections(monitorPaths: false)
        let key = DeviceKey()
        let vault = probe.map { _ in signedInVault(accountID: "push-account", key: key) }
        self.defaults = defaults
        self.store = store
        self.connections = connections
        runtime = AppRuntime(
            vault: vault, defaults: defaults, connections: connections, deviceKey: key,
            pushAPI: PushAPI(fetch: { request in
                guard let probe else { throw URLError(.unsupportedURL) }
                return try await probe.fetch(request)
            }), pushStore: { store })
    }

    func close() {
        connections.disconnectAll()
        defaults.removePersistentDomain(forName: domain)
    }
}

@MainActor private final class NotificationSyncLink: MachineLink {
    let events: LinkEvents
    private(set) var sent: [String] = []
    init(events: LinkEvents) { self.events = events }
    func send(_ text: String) throws { sent.append(text) }
    func close() {}
}

/// A machine that answers `push.preferences` alone, after what a person does in the meantime.
@MainActor private final class NotificationPreferencesReply {
    private let meanwhile: () -> Void
    private(set) var answered = false
    lazy var client = MachineClient(send: { [weak self] text in try self?.receive(text) }, connected: true)

    init(meanwhile: @escaping () -> Void) { self.meanwhile = meanwhile }

    private func receive(_ text: String) throws {
        let frame = try JSONValue.decode(Data(text.utf8))
        guard frame["type"] == .string(WireRequest.pushPreferences.rawValue) else { return }
        meanwhile()
        answered = true
        let reply = JSONValue.object([
            "id": frame["id"] ?? .null, "ok": .bool(true),
            "result": .object([
                "subscribed": .bool(true), "approvals": .bool(true), "notify": .array([.string("needs-you")]),
                "projects": .array([]),
            ]),
        ])
        client.receiveInOrder(String(decoding: try reply.encoded(), as: UTF8.self))
    }
}

private actor NotificationSyncProbe {
    private let replacementFails: Bool
    private let lateFailure: Bool
    private var arrived: CheckedContinuation<Void, Never>?
    private var pending: CheckedContinuation<Void, Never>?
    private var requests = 0
    private var cancelledAtCompletion = false
    private(set) var firstRequest: URLRequest?

    init(replacementFails: Bool, lateFailure: Bool) {
        self.replacementFails = replacementFails
        self.lateFailure = lateFailure
    }

    func waitForRequest() async {
        if pending == nil { await withCheckedContinuation { arrived = $0 } }
    }

    func releaseRequest() {
        pending?.resume()
        pending = nil
    }

    func state() -> (requests: Int, cancelledAtCompletion: Bool) { (requests, cancelledAtCompletion) }

    func fetch(_ request: URLRequest) async throws -> (Data, HTTPURLResponse) {
        if request.httpMethod == "DELETE" {
            requests += 1
            if requests == 1 {
                firstRequest = request
                await withCheckedContinuation {
                    pending = $0
                    arrived?.resume()
                    arrived = nil
                }
                cancelledAtCompletion = Task.isCancelled
                if lateFailure { throw URLError(.networkConnectionLost) }
                throw CancellationError()
            }
            if replacementFails {
                throw AddressBookRequestError(code: "push", status: 503, message: "Newer sync failed")
            }
        }
        return (
            Data("{}".utf8),
            HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!
        )
    }
}

@MainActor
private final class RuntimeStartupFixture {
    let runtime: AppRuntime
    let probe: RuntimeStartupProbe
    let defaults: UserDefaults
    var kept: MachineListCache { MachineListCache(defaults: defaults) }
    private let domain = "app.ruimte.tests.startup.\(UUID().uuidString)"
    private let connections: MachineConnections

    init(providerFailure: Bool = false, machineFailure: Bool = false, sessionEnded: Bool = false) throws {
        let defaults = try XCTUnwrap(UserDefaults(suiteName: domain))
        let connections = MachineConnections(monitorPaths: false)
        let probe = RuntimeStartupProbe(providerFailure: providerFailure, machineFailure: machineFailure)
        let client = AddressBookClient(fetch: { try await probe.fetch($0) })
        let key = DeviceKey()
        let vault = signedInVault(accountID: "startup-account", key: key, ended: sessionEnded)
        let pushStore = try SharedPushStore(accessGroup: domain, suiteName: domain)
        self.defaults = defaults
        self.connections = connections
        self.probe = probe
        runtime = AppRuntime(
            client: client, vault: vault, defaults: defaults, connections: connections, deviceKey: key,
            pushStore: { pushStore })
    }

    func close() {
        connections.disconnectAll()
        defaults.removePersistentDomain(forName: domain)
    }
}

private struct RuntimeStartupSessionAPI: SessionAPI {
    let session: SessionResult
    let ended: Bool
    func exchange(_ payload: SessionExchangePayload) async throws -> SessionResult { session }
    func refresh(_ payload: SessionRefreshPayload) async throws -> SessionResult {
        if ended { throw AddressBookRequestError(code: "unauthorized", status: 401, message: "Signed out") }
        return session
    }
    func endSession(accessToken: String) async throws {}
}

private let testAccessToken = String(repeating: "a", count: 43)

/// A vault that holds the session of an account which signed in just now.
private func signedInVault(accountID: String, key: DeviceKey, ended: Bool = false) -> SessionVault {
    let account = Account(id: accountID, provider: .apple, login: nil)
    let now = Int64(Date().timeIntervalSince1970 * 1000)
    let session = SessionResult(
        accessToken: testAccessToken, accessExpiresAt: now + 900_000,
        refreshToken: String(repeating: "r", count: 43), expiresAt: now + 86_400_000, account: account)
    let store = MemorySessionStore(
        StoredSession(refreshToken: session.refreshToken, expiresAt: session.expiresAt, account: account))
    return SessionVault(client: RuntimeStartupSessionAPI(session: session, ended: ended), store: store, signer: { key })
}

private actor RuntimeStartupProbe {
    private var providerFailure: Bool
    private let machineFailure: Bool
    private var providerCalls = 0
    private var machineCalls = 0
    private var arrived = false
    private var released = false
    private var arrivals: [CheckedContinuation<Void, Never>] = []
    private var requests: [CheckedContinuation<Void, Never>] = []

    init(providerFailure: Bool, machineFailure: Bool) {
        self.providerFailure = providerFailure
        self.machineFailure = machineFailure
    }
    func recoverProviders() { providerFailure = false }
    func counts() -> (machines: Int, providers: Int) { (machineCalls, providerCalls) }
    func waitForMachines() async {
        if !arrived { await withCheckedContinuation { arrivals.append($0) } }
    }
    func releaseMachines() {
        released = true
        let pending = requests
        requests.removeAll()
        for request in pending { request.resume() }
    }

    func fetch(_ request: URLRequest) async throws -> (Data, HTTPURLResponse) {
        let data: Data
        if request.url?.path == "/v1/providers" {
            providerCalls += 1
            if providerFailure { throw URLError(.notConnectedToInternet) }
            data = Data(#"{"providers":["apple","github"]}"#.utf8)
        } else {
            if machineFailure { throw URLError(.notConnectedToInternet) }
            machineCalls += 1
            arrived = true
            let waiting = arrivals
            arrivals.removeAll()
            for waiter in waiting { waiter.resume() }
            if !released { await withCheckedContinuation { requests.append($0) } }
            try Task.checkCancellation()
            let machine = Machine(
                id: "startup-machine", name: "Computer", icon: nil,
                publicKey: String(repeating: "k", count: 43), brokerUrl: "wss://broker.test", lastSeenAt: nil)
            data = try JSONEncoder().encode(MachineListResult(machines: [machine]))
        }
        return (data, HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!)
    }
}
