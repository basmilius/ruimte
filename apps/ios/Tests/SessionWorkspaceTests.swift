import Observation
import RuimtePulsar
import RuimteTransport
import Synchronization
import XCTest

@testable import Ruimte

final class SessionWorkspaceTests: XCTestCase {
    func testMergeCombinesIndependentNodeEditsAndPreservesUnknownRawData() throws {
        let opaque: JSONValue = .object([
            "id": .string("future"), "kind": .string("unknown"), "raw": .object(["tracks": .array([.number(42)])]),
        ])
        let base: JSONValue = .object([
            "rev": .number(1),
            "views": .array([
                .object(["id": .string("chat"), "kind": .string("chat"), "name": .string("Before")]), opaque,
            ]),
        ])
        let local = base.setting("name", .string("Renamed project"))
        let remote = base.setting("rev", .number(2)).setting(
            "views",
            .array([
                .object(["id": .string("chat"), "kind": .string("chat"), "name": .string("Remote title")]), opaque,
            ]))
        let merged = try XCTUnwrap(MobileProjectMerge.merge(base: base, local: local, remote: remote))
        XCTAssertEqual(merged["name"], .string("Renamed project"))
        XCTAssertEqual(merged.list("views")[0]["name"], .string("Remote title"))
        XCTAssertEqual(merged.list("views")[1], opaque)
        XCTAssertEqual(merged["rev"], .number(2))
    }

    func testMergeRefusesEditAgainstDeletionAndConflictingReorder() {
        let one: JSONValue = .object(["id": .string("one"), "name": .string("One")])
        let two: JSONValue = .object(["id": .string("two")])
        let three: JSONValue = .object(["id": .string("three")])
        XCTAssertThrowsError(
            try MobileProjectMerge.merge(
                base: .array([one]), local: .array([one.setting("name", .string("Edited"))]), remote: .array([])))
        XCTAssertThrowsError(
            try MobileProjectMerge.merge(
                base: .array([one, two, three]), local: .array([two, one, three]), remote: .array([one, three, two])))
    }

    func testNestedVersionIsContentRatherThanProjectRevisionMetadata() {
        let base: JSONValue = .object(["settings": .object(["version": .number(1)])])
        let local: JSONValue = .object(["settings": .object(["version": .number(2)])])
        let remote: JSONValue = .object(["settings": .object(["version": .number(3)])])
        XCTAssertThrowsError(try MobileProjectMerge.merge(base: base, local: local, remote: remote))
    }

    @MainActor func testLastViewerReleaseWaitsForInFlightOpen() async throws {
        let machine = ScriptedMachine()
        machine.hold(.projectOpen)
        let subscriptions = ProjectSubscriptions { type, payload in try await machine.request(type, payload: payload) }
        subscriptions.retain("project")
        let opening = Task { try await subscriptions.open("project") }
        await machine.waitForRequest(.projectOpen)
        let closing = subscriptions.release("project", connected: true)
        XCTAssertEqual(machine.requests, [.projectOpen])
        machine.release(.projectOpen)
        _ = try await opening.value
        await closing.value
        XCTAssertEqual(machine.requests, [.projectOpen, .projectRelease])
    }

    @MainActor func testAnotherWindowRetainsProjectSubscription() async throws {
        let machine = ScriptedMachine()
        machine.hold(.projectOpen)
        let subscriptions = ProjectSubscriptions { type, payload in try await machine.request(type, payload: payload) }
        subscriptions.retain("project")
        subscriptions.retain("project")
        let opening = Task { try await subscriptions.open("project") }
        await machine.waitForRequest(.projectOpen)
        await subscriptions.release("project", connected: true).value
        XCTAssertEqual(machine.requests, [.projectOpen])
        machine.release(.projectOpen)
        _ = try await opening.value
        await subscriptions.release("project", connected: true).value
        XCTAssertEqual(machine.requests, [.projectOpen, .projectRelease])
    }

    @MainActor func testASaveThatConflictedGoesOutAgainOnceMerged() async throws {
        let fixture = WorkspaceFixture()
        let workspace = fixture.workspace
        await fixture.open()
        fixture.wire.remote = fixture.wire.remote.setting("rev", .number(2)).setting("color", .string("#e7000b"))

        await workspace.edit { $0.setting("name", .string("Renamed on the phone")) }

        XCTAssertEqual(fixture.wire.payloads(of: .projectSave).count, 2)
        XCTAssertEqual(fixture.wire.payloads(of: .projectSave).last?["baseRev"], .number(2))
        XCTAssertEqual(
            fixture.wire.payloads(of: .projectSave).last?["content"]?["name"], .string("Renamed on the phone"))
        XCTAssertEqual(fixture.wire.payloads(of: .projectSave).last?["content"]?["color"], .string("#e7000b"))
        XCTAssertNil(workspace.problem)
    }

    @MainActor func testAChatAnotherCopyOnThisPhoneAddedOpensInTheProjectAlreadyOnTheIPad() async {
        let fixture = WorkspaceFixture()
        let workspace = fixture.workspace
        let router = PadRouter()
        let navigation = router.openProject(workspace)
        await fixture.open()
        router.show(view: "canvas", in: navigation)
        fixture.wire.add(view: "chat")

        router.openProject(MobileWorkspace(session: workspace.session, projectID: "project"), view: "chat")
        XCTAssertEqual(navigation.pendingViewID, "chat")
        await router.openPending(in: navigation)

        XCTAssertEqual(navigation.selectedViewID, "chat")
        XCTAssertNil(navigation.pendingViewID)
        XCTAssertTrue(fixture.wire.payloads(of: .projectSave).isEmpty)
    }

    @MainActor func testAViewThatArrivesLateLeavesTheOneAPersonPickedMeanwhile() async {
        let fixture = WorkspaceFixture()
        let workspace = fixture.workspace
        let router = PadRouter()
        let navigation = router.openProject(workspace)
        await fixture.open()
        fixture.wire.add(view: "late")
        navigation.pendingViewID = "late"
        fixture.wire.opening = { router.show(view: "canvas", in: navigation) }

        await router.openPending(in: navigation)

        XCTAssertEqual(navigation.selectedViewID, "canvas")
        XCTAssertTrue(fixture.wire.payloads(of: .projectSave).isEmpty)
    }

    @MainActor func testATerminalInAWorktreeOfAWindowsMachineStartsInItsAbsoluteFolder() async throws {
        let fixture = WorkspaceFixture()
        let workspace = fixture.workspace
        fixture.wire.folder = "C:\\project"
        await fixture.open()

        for cwd in ["C:\\Users\\bas\\worktrees\\x", "packages/app", ""] {
            try await workspace.ensureSession(
                id: "shell", kind: "terminal", raw: .object(["node": .object(["cwd": .string(cwd)])]))
        }

        XCTAssertEqual(
            fixture.wire.payloads(of: .sessionCreate).map { $0.text("cwd") },
            ["C:\\Users\\bas\\worktrees\\x", "C:\\project/packages/app", "C:\\project"])
    }

    @MainActor func testATerminalWhoseHeldCommandCannotBeReadDoesNotOpenAsIfItHeldNone() async {
        let fixture = WorkspaceFixture()
        // A shell runs already and the machine fails to list it.
        fixture.wire.refused = [.sessionCreate: "session-exists", .sessionList: "internal"]
        do {
            try await fixture.workspace.ensureSession(id: "shell", kind: "terminal", raw: .object([:]))
            XCTFail("The terminal opened without a word on what it holds")
        } catch { XCTAssertEqual(error.localizedDescription, "internal") }
    }

    @MainActor func testARenameNamesAViewOrTheTitleOfANodeAndRefusesAnEmptyName() async {
        let fixture = WorkspaceFixture()
        let workspace = fixture.workspace
        let node = newCanvasNode(kind: "note", title: "Old", after: []).setting("id", .string("note"))
        let canvas = fixture.wire.remote.list("views")[0].setting("nodes", .array([node]))
        fixture.wire.remote = fixture.wire.remote.setting("views", .array([canvas]))
        await fixture.open()

        await workspace.rename("canvas", to: " Main ")
        await workspace.rename("note", to: " Checklist ")
        await workspace.rename("note", to: "  ")
        await workspace.rename("missing", to: "Elsewhere")

        XCTAssertEqual(workspace.view("canvas").text("name"), "Main")
        XCTAssertEqual(workspace.view("canvas").text("titleSource"), "user")
        XCTAssertEqual(workspace.rawItem("note")?.text("title"), "Checklist")
        XCTAssertEqual(workspace.rawItem("note")?.text("titleSource"), "user")
        XCTAssertEqual(fixture.wire.payloads(of: .projectSave).count, 2)
    }

    @MainActor func testAnAccountIsSavedAgainstWhatAnotherClientChoseMeanwhile() async throws {
        let fixture = WorkspaceFixture()
        let workspace = fixture.workspace
        await fixture.open()
        let model = ProjectAccountsModel(workspace: workspace)
        let work = ProviderAccountEntry(id: "work", kind: "claude")

        await model.toggle(work)
        XCTAssertEqual(model.off("claude"), ["work"])
        await fixture.wire.choose(["claude": .object(["default": .string("spare")])]).value
        XCTAssertEqual(model.defaultAccount("claude"), "spare")
        XCTAssertEqual(model.off("claude"), [])
        await model.toggle(work)

        XCTAssertNil(model.problem)
        XCTAssertEqual(
            fixture.wire.payloads(of: .projectSetAccounts).last?["seen"], .object(["default": .string("spare")]))
        XCTAssertEqual(model.off("claude"), ["work"])
    }

    @MainActor func testADefaultAccountThatCannotMoveKeepsTheOldOneAndSaysWhy() async throws {
        addTeardownBlock { await AgentDirectory.shared.reset() }
        let fixture = WorkspaceFixture()
        let workspace = fixture.workspace
        await fixture.open()
        await fixture.wire.choose(["claude": .object(["default": .string("claude")])]).value
        let model = ProjectAccountsModel(workspace: workspace)
        await model.catalog.load()
        XCTAssertEqual(model.chosen?.id, "claude")
        fixture.wire.refusedAccounts = ["claude"]

        await model.setDefault(model.entries.first { $0.id == "codex" })

        XCTAssertEqual(fixture.wire.payloads(of: .projectSetAccounts).map { $0.text("kind") }, ["claude"])
        XCTAssertNotNil(model.problem)
        XCTAssertEqual(model.chosen?.id, "claude")

        fixture.wire.refusedAccounts = []
        await model.setDefault(model.entries.first { $0.id == "codex" })

        XCTAssertNil(model.problem)
        XCTAssertEqual(model.chosen?.id, "codex")
        XCTAssertNil(model.defaultAccount("claude"))
    }

    @MainActor func testAProjectOffersNoAccountOfACLIThatIsNotInstalledUnlessItNamesOne() async throws {
        addTeardownBlock { await AgentDirectory.shared.reset() }
        let fixture = WorkspaceFixture()
        fixture.wire.answers[.providerList] = ProviderWire.list([
            ProviderWire.provider("claude"), ProviderWire.provider("codex", installed: false),
        ])
        fixture.wire.answers[.accountsList] = AccountsWire.snapshot(accounts: [
            "claude": .object(["kind": .string("claude")]), "codex": .object(["kind": .string("codex")]),
            "spare": .object(["kind": .string("codex")]), "blocked": .object(["kind": .string("codex")]),
        ])
        await fixture.open()
        let model = ProjectAccountsModel(workspace: fixture.workspace)
        await model.catalog.load()
        XCTAssertEqual(model.entries.map(\.id), ["claude"])

        await fixture.wire.choose([
            "codex": .object(["default": .string("codex"), "off": .array([.string("blocked")])])
        ]).value

        XCTAssertEqual(Set(model.entries.map(\.id)), ["claude", "codex", "blocked"], "Not one the project never named")
        XCTAssertEqual(model.chosen?.id, "codex")
    }

    @MainActor func testAViewImageGoesOutAgainstTheSavedRevOnlyToAMachineThatTakesIt() async throws {
        let fixture = WorkspaceFixture(views: [
            ProjectWire.view(
                .object([
                    "id": .string("chat"), "kind": .string("chat"),
                    "icon": .object(["kind": .string("lucide"), "value": .string("rocket")]),
                ]))
        ])
        let workspace = fixture.workspace
        await fixture.open()
        XCTAssertFalse(workspace.takesViewImages, "A machine from before view images keeps only the symbol")
        fixture.wire.client.setFeatures([WireRequest.projectSetViewImage.rawValue])
        XCTAssertTrue(workspace.takesViewImages)

        let sent = await workspace.setViewImage(
            "chat", image: .object(["mime": .string("image/png"), "base64": .string("iVBORw0KGgo=")]))

        XCTAssertTrue(sent, workspace.problem ?? "")
        XCTAssertEqual(fixture.wire.payloads(of: .projectSetViewImage).first?["rev"], .number(1))
        XCTAssertEqual(fixture.wire.payloads(of: .projectSetViewImage).first?["variant"], .string("light"))
        XCTAssertEqual(fixture.wire.payloads(of: .projectSetViewImage).first?["viewId"], .string("chat"))
        XCTAssertEqual(workspace.item("chat")?.image?.light.digest, KeptProjectWire.digest)
        XCTAssertEqual(workspace.item("chat")?.icon, "rocket")

        // A symbol picked on the phone takes the image away in the one document change the desktop reads.
        await workspace.updateView("chat") { ViewSettings.choosing(symbol: "star", on: $0) }
        let saved = try XCTUnwrap(fixture.wire.payloads(of: .projectSave).last?["content"]?["views"]?.arrayValue?.first)
        XCTAssertNil(saved["iconImage"])
        XCTAssertEqual(saved["icon"]?["value"], .string("star"))
        XCTAssertNil(workspace.item("chat")?.image)
        XCTAssertEqual(workspace.item("chat")?.icon, "star")
    }

    @MainActor func testWhatThisAppCannotReadSurvivesASaveAndStillReadsAsUnknown() async throws {
        let fixture = WorkspaceFixture(views: [
            .object([
                "id": .string("holo"), "kind": .string("hologram"), "name": .string("Holo"), "depth": .number(3),
            ]),
            ProjectWire.view(
                .object([
                    "id": .string("main"), "kind": .string("canvas"),
                    "nodes": .array([
                        .object(["id": .string("gizmo"), "kind": .string("gizmo"), "tilt": .number(12)]),
                        .object(["id": .string("chat"), "kind": .string("chat"), "future": .bool(true)]),
                    ]),
                ])),
        ])
        let workspace = fixture.workspace
        await fixture.open()

        guard case .unknown(let holo) = workspace.storedViews[0] else {
            return XCTFail("An unknown view stays unknown")
        }
        XCTAssertEqual(holo.raw["depth"], .number(3))
        XCTAssertEqual(workspace.storedViews[1].nodes.map(\.kind), [.unknown, .chat])

        await workspace.edit { $0.setting("name", .string("Renamed")) }

        let saved = try XCTUnwrap(fixture.wire.payloads(of: .projectSave).last?["content"])
        XCTAssertEqual(saved["views"], workspace.document["views"])
        XCTAssertEqual(saved["views"]?.arrayValue?[0]["raw"]?["depth"], .number(3))
        XCTAssertEqual(saved["views"]?.arrayValue?[1]["nodes"]?.arrayValue?[0]["raw"]?["tilt"], .number(12))
        XCTAssertEqual(saved["views"]?.arrayValue?[1]["nodes"]?.arrayValue?[1]["future"], .bool(true))
    }

    @MainActor func testANewerWordInAKnownKindOpensTheProjectAndSurvivesASave() async throws {
        let device = { (id: String, platform: String) -> JSONValue in
            .object([
                "id": .string(id), "kind": .string("device"),
                "device": .object([
                    "platform": .string(platform), "kind": .string("simulator"), "name": .string("Phone"),
                    "runtime": .string("27"),
                ]),
            ])
        }
        let fixture = WorkspaceFixture(views: [
            ProjectWire.view(
                .object([
                    "id": .string("main"), "kind": .string("canvas"),
                    "nodes": .array([device("phone", "ios"), device("headset", "visionos")]),
                ])),
            ProjectWire.view(
                .object([
                    "id": .string("notes"), "kind": .string("canvas"),
                    "texts": .array([
                        .object([
                            "id": .string("title"), "x": .number(0), "y": .number(0), "text": .string("Plan"),
                            "size": .number(16), "font": .string("serif"),
                        ])
                    ]),
                ])),
        ])
        let workspace = fixture.workspace
        await fixture.open()

        XCTAssertEqual(workspace.storedViews[0].nodes.map(\.kind), [.device, .unknown])
        guard case .unknown(let notes) = workspace.storedViews[1] else {
            return XCTFail("A view with a word this app does not know reads as unknown")
        }
        XCTAssertEqual(notes.raw["texts"]?.arrayValue?.first?["font"], .string("serif"))

        await workspace.edit { $0.setting("name", .string("Renamed")) }

        let saved = try XCTUnwrap(fixture.wire.payloads(of: .projectSave).last?["content"]?["views"]?.arrayValue)
        XCTAssertEqual(saved[0]["nodes"]?.arrayValue?[1]["raw"]?["device"]?["platform"], .string("visionos"))
        XCTAssertEqual(saved[1]["raw"]?["texts"]?.arrayValue?.first?["font"], .string("serif"))
    }

    @MainActor func testAProjectHasTheTitleAndKindOfItsRowBeforeItOpens() {
        let runtime = AppRuntime(connections: MachineConnections(monitorPaths: false))
        let machine = Machine(
            id: "row-\(UUID().uuidString)", name: "Mac", icon: nil, publicKey: DeviceKey().publicKey,
            brokerUrl: nil, lastSeenAt: nil)
        defer { runtime.connections.disconnectAll() }
        let workspace = MobileWorkspace(
            session: runtime.session(for: machine), projectID: "chats",
            summary: ProjectRowWire.summary("chats", name: "Chats", scratch: true).projectSummary)

        XCTAssertFalse(workspace.ready)
        XCTAssertEqual(workspace.title, "Chats")
        XCTAssertTrue(workspace.isScratch)
    }

    @MainActor func testCameraBurstKeepsLatestPositionWithoutPublishingOrWritingEveryTick() throws {
        let fixture = WorkspaceFixture()
        let workspace = fixture.workspace
        let before = workspace.local
        let publications = Mutex(0)
        withObservationTracking {
            _ = workspace.camera(for: "canvas")
        } onChange: {
            publications.withLock { $0 += 1 }
        }
        for offset in 0..<100 {
            workspace.setCamera(.object(["zoom": .number(Double(offset + 1))]), viewID: "canvas")
        }
        let latest = JSONValue.object(["zoom": .number(100)])
        XCTAssertEqual(workspace.camera(for: "canvas"), latest)
        XCTAssertEqual(workspace.local, before)
        XCTAssertEqual(publications.withLock { $0 }, 0)
        XCTAssertNil(UserDefaults.standard.data(forKey: workspace.storageKey))

        workspace.stop()
        let stored = try JSONValue.decode(XCTUnwrap(UserDefaults.standard.data(forKey: workspace.storageKey)))
        XCTAssertEqual(stored["views"]?["canvas"]?["camera"], latest)
        XCTAssertEqual(publications.withLock { $0 }, 1)
    }

    @MainActor func testLocalSavesIncludePendingCamerasAndPreserveSelectionAndLocks() throws {
        let fixture = WorkspaceFixture()
        let workspace = fixture.workspace
        workspace.select("first")
        let locks = CanvasLocks(pan: true, zoom: false, move: true, resize: true)
        workspace.setLocks(locks, viewID: "first")
        workspace.setCamera(.object(["zoom": .number(2)]), viewID: "first")
        workspace.setCamera(.object(["zoom": .number(3)]), viewID: "second")
        workspace.setLocks(locks, viewID: "second")
        workspace.setCamera(.object(["zoom": .number(4)]), viewID: "first")
        workspace.select("second")

        let selected = try JSONValue.decode(XCTUnwrap(UserDefaults.standard.data(forKey: workspace.storageKey)))
        XCTAssertEqual(selected["activeViewId"], .string("second"))
        XCTAssertEqual(selected["views"]?["first"]?["camera"], .object(["zoom": .number(4)]))
        XCTAssertEqual(selected["views"]?["second"]?["camera"], .object(["zoom": .number(3)]))
        for id in ["first", "second"] {
            XCTAssertEqual(selected["views"]?[id]?["locks"], locks.json)
            XCTAssertEqual(selected["views"]?[id]?["focusedNodeId"], .null)
        }

        workspace.setCamera(.object(["zoom": .number(5)]), viewID: "second")
        workspace.flushCameras()
        let flushed = try JSONValue.decode(XCTUnwrap(UserDefaults.standard.data(forKey: workspace.storageKey)))
        XCTAssertEqual(flushed["views"]?["second"]?["camera"], .object(["zoom": .number(5)]))
        XCTAssertEqual(flushed["views"]?["first"], selected["views"]?["first"])
        XCTAssertEqual(flushed["activeViewId"], .string("second"))
    }

    @MainActor func testCameraProgressIsCheckpointedWhileUpdatesContinue() async throws {
        let fixture = WorkspaceFixture()
        let workspace = fixture.workspace
        for zoom in 1...100 {
            workspace.setCamera(.object(["zoom": .number(Double(zoom))]), viewID: "canvas")
        }
        XCTAssertEqual(fixture.scheduler.delays, [.milliseconds(400)])
        await fixture.scheduler.advance(0)

        let stored = try JSONValue.decode(XCTUnwrap(UserDefaults.standard.data(forKey: workspace.storageKey)))
        XCTAssertEqual(stored["views"]?["canvas"]?["camera"], .object(["zoom": .number(100)]))
        XCTAssertEqual(stored, workspace.local)
        workspace.setCamera(.object(["zoom": .number(101)]), viewID: "canvas")
        XCTAssertEqual(fixture.scheduler.delays, Array(repeating: .milliseconds(400), count: 3))
        await fixture.scheduler.advance(2)
        XCTAssertEqual(workspace.local["views"]?["canvas"]?["camera"], .object(["zoom": .number(101)]))
    }

    @MainActor func testAnEqualCameraSchedulesNothingAndLeavesLocalStateAlone() {
        let fixture = WorkspaceFixture()
        let workspace = fixture.workspace
        let camera = JSONValue.object(["zoom": .number(2)])
        workspace.setCamera(camera, viewID: "canvas")
        workspace.flushCameras()
        let before = workspace.local
        let stored = UserDefaults.standard.data(forKey: workspace.storageKey)
        let delays = fixture.scheduler.delays

        for _ in 0..<100 { workspace.setCamera(camera, viewID: "canvas") }
        workspace.flushCameras()

        XCTAssertEqual(fixture.scheduler.delays, delays)
        XCTAssertEqual(workspace.local, before)
        XCTAssertEqual(UserDefaults.standard.data(forKey: workspace.storageKey), stored)
    }

    @MainActor func testCameraCheckpointsReachTheDaemonButStopAndLateUpdatesStayLocal() async throws {
        let fixture = WorkspaceFixture()
        let workspace = fixture.workspace
        await fixture.open()

        let first = JSONValue.object([
            "center": .object(["x": .number(120), "y": .number(-50)]), "zoom": .number(2),
        ])
        workspace.setCamera(first, viewID: "canvas")
        await fixture.scheduler.advance(0)
        XCTAssertTrue(fixture.wire.payloads(of: .projectSaveLocal).isEmpty)
        await fixture.scheduler.advance(1)
        XCTAssertEqual(fixture.wire.payloads(of: .projectSaveLocal).count, 1)
        XCTAssertEqual(
            fixture.wire.payloads(of: .projectSaveLocal).last?["local"]?["views"]?["canvas"]?["camera"], first)

        let final = first.setting("zoom", .number(3))
        workspace.setCamera(final, viewID: "canvas")
        workspace.stop()
        await fixture.scheduler.finishAll()
        let stopped = try JSONValue.decode(XCTUnwrap(UserDefaults.standard.data(forKey: workspace.storageKey)))
        XCTAssertEqual(stopped["views"]?["canvas"]?["camera"], final)
        XCTAssertEqual(fixture.wire.payloads(of: .projectSaveLocal).count, 1)

        let afterStop = first.setting("zoom", .number(4))
        workspace.setCamera(afterStop, viewID: "canvas")
        await fixture.scheduler.finishAll()
        let late = try JSONValue.decode(XCTUnwrap(UserDefaults.standard.data(forKey: workspace.storageKey)))
        XCTAssertEqual(late["views"]?["canvas"]?["camera"], afterStop)
        XCTAssertEqual(fixture.wire.payloads(of: .projectSaveLocal).count, 1)
    }
}

@MainActor private final class WorkspaceFixture {
    let runtime = AppRuntime(connections: MachineConnections(monitorPaths: false))
    let scheduler = WorkspaceScheduler()
    let wire = KeptProjectWire()
    let workspace: MobileWorkspace

    init(
        views: [JSONValue] = [
            .object([
                "id": .string("canvas"), "kind": .string("canvas"), "name": .string("Canvas"), "nodes": .array([]),
                "edges": .array([]), "texts": .array([]), "layouts": .array([]),
            ])
        ]
    ) {
        let machine = Machine(
            id: "workspace-\(UUID().uuidString)", name: "Mac", icon: nil, publicKey: DeviceKey().publicKey,
            brokerUrl: nil, lastSeenAt: nil)
        let session = runtime.session(for: machine)
        session.rpc = wire.client
        wire.remote = wire.remote.setting("views", .array(views))
        wire.answers = [
            .providerList: ProviderWire.list([ProviderWire.provider("claude"), ProviderWire.provider("codex")]),
            .accountsList: AccountsWire.snapshot(accounts: [
                "claude": .object(["kind": .string("claude")]), "codex": .object(["kind": .string("codex")]),
            ]),
        ]
        workspace = MobileWorkspace(session: session, projectID: "project", schedule: scheduler.schedule)
    }

    func open() async {
        workspace.start()
        await workspace.open()
        XCTAssertTrue(workspace.ready, workspace.problem ?? "The project did not open")
    }

    isolated deinit {
        workspace.stop()
        scheduler.releaseAll()
        wire.client.shutdown()
        runtime.connections.disconnectAll()
        UserDefaults.standard.removeObject(forKey: workspace.storageKey)
    }
}

@MainActor private final class WorkspaceScheduler {
    @MainActor private final class Gate {
        private var released = false
        private var continuation: CheckedContinuation<Void, Never>?

        func wait() async {
            guard !released else { return }
            await withCheckedContinuation { continuation = $0 }
        }

        func release() {
            released = true
            continuation?.resume()
            continuation = nil
        }
    }

    private var entries: [(delay: Duration, gate: Gate, task: Task<Void, Never>)] = []
    var delays: [Duration] { entries.map(\.delay) }

    func schedule(_ delay: Duration, action: @escaping @MainActor () async -> Void) -> Task<Void, Never> {
        let gate = Gate()
        let task = Task {
            await gate.wait()
            guard !Task.isCancelled else { return }
            await action()
        }
        entries.append((delay, gate, task))
        return task
    }

    func advance(_ index: Int) async {
        entries[index].gate.release()
        await entries[index].task.value
    }

    func finishAll() async {
        var index = 0
        while index < entries.count {
            await advance(index)
            index += 1
        }
    }

    func releaseAll() {
        for entry in entries { entry.gate.release() }
    }
}
