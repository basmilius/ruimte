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
        let gate = WorkspaceRequestGate()
        let subscriptions = ProjectSubscriptions { type, payload in try await gate.request(type, payload) }
        subscriptions.retain("project")
        let opening = Task { try await subscriptions.open("project") }
        await gate.waitForOpen()
        let closing = subscriptions.release("project", connected: true)
        XCTAssertEqual(gate.requests, [.projectOpen])
        gate.completeOpen()
        _ = try await opening.value
        await closing.value
        XCTAssertEqual(gate.requests, [.projectOpen, .projectRelease])
    }

    @MainActor func testAnotherWindowRetainsProjectSubscription() async throws {
        let gate = WorkspaceRequestGate()
        let subscriptions = ProjectSubscriptions { type, payload in try await gate.request(type, payload) }
        subscriptions.retain("project")
        subscriptions.retain("project")
        let opening = Task { try await subscriptions.open("project") }
        await gate.waitForOpen()
        await subscriptions.release("project", connected: true).value
        XCTAssertEqual(gate.requests, [.projectOpen])
        gate.completeOpen()
        _ = try await opening.value
        await subscriptions.release("project", connected: true).value
        XCTAssertEqual(gate.requests, [.projectOpen, .projectRelease])
    }

    @MainActor func testASaveThatConflictedGoesOutAgainOnceMerged() async throws {
        let runtime = AppRuntime(connections: MachineConnections(monitorPaths: false))
        let machine = Machine(
            id: "conflict-\(UUID().uuidString)", name: "Mac", icon: nil, publicKey: DeviceKey().publicKey,
            brokerUrl: nil, lastSeenAt: nil)
        let session = runtime.session(for: machine)
        let wire = ConflictWire()
        session.rpc = wire.client
        let workspace = MobileWorkspace(session: session, projectID: "project")
        defer {
            workspace.stop()
            wire.client.shutdown()
            runtime.connections.shutdown()
            UserDefaults.standard.removeObject(forKey: workspace.storageKey)
        }
        workspace.start()
        await workspace.open()
        XCTAssertTrue(workspace.ready, workspace.problem ?? "The project did not open")
        wire.remote = wire.remote.setting("rev", .number(2)).setting("color", .string("#e7000b"))
        wire.conflicts = 1

        await workspace.edit { $0.setting("name", .string("Renamed on the phone")) }

        XCTAssertEqual(wire.saves.count, 2)
        XCTAssertEqual(wire.saves.last?["baseRev"], .number(2))
        XCTAssertEqual(wire.saves.last?["content"]?["name"], .string("Renamed on the phone"))
        XCTAssertEqual(wire.saves.last?["content"]?["color"], .string("#e7000b"))
        XCTAssertNil(workspace.problem)
    }

    @MainActor func testAChatAnotherCopyOnThisPhoneAddedOpensInTheProjectAlreadyOnTheIPad() async {
        let fixture = CameraWorkspaceFixture()
        let workspace = fixture.workspace
        let router = PadRouter()
        let navigation = router.openProject(workspace)
        workspace.start()
        await workspace.open()
        router.show(view: "canvas")
        fixture.wire.add(view: "chat")

        router.openProject(MobileWorkspace(session: workspace.session, projectID: "project"), view: "chat")
        XCTAssertEqual(navigation.pendingViewID, "chat")
        await router.openPending(in: navigation)

        XCTAssertEqual(navigation.selectedViewID, "chat")
        XCTAssertNil(navigation.pendingViewID)
        XCTAssertTrue(fixture.wire.saves.isEmpty)
    }

    @MainActor func testAViewThatArrivesLateLeavesTheOneAPersonPickedMeanwhile() async {
        let fixture = CameraWorkspaceFixture()
        let workspace = fixture.workspace
        let router = PadRouter()
        let navigation = router.openProject(workspace)
        workspace.start()
        await workspace.open()
        fixture.wire.add(view: "late")
        navigation.pendingViewID = "late"
        fixture.wire.opening = { router.show(view: "canvas") }

        await router.openPending(in: navigation)

        XCTAssertEqual(navigation.selectedViewID, "canvas")
        XCTAssertTrue(fixture.wire.saves.isEmpty)
    }

    @MainActor func testATerminalInAWorktreeOfAWindowsMachineStartsInItsAbsoluteFolder() async throws {
        let fixture = CameraWorkspaceFixture()
        let workspace = fixture.workspace
        fixture.wire.folder = "C:\\project"
        workspace.start()
        await workspace.open()

        for cwd in ["C:\\Users\\bas\\worktrees\\x", "packages/app", ""] {
            try await workspace.ensureSession(
                id: "shell", kind: "terminal", raw: .object(["node": .object(["cwd": .string(cwd)])]))
        }

        XCTAssertEqual(
            fixture.wire.sessions.map { $0.text("cwd") },
            ["C:\\Users\\bas\\worktrees\\x", "C:\\project/packages/app", "C:\\project"])
    }

    @MainActor func testAnAccountIsSavedAgainstWhatAnotherClientChoseMeanwhile() async throws {
        let fixture = CameraWorkspaceFixture()
        let workspace = fixture.workspace
        workspace.start()
        await workspace.open()
        let model = ProjectAccountsModel(workspace: workspace)
        let work = ProviderAccountEntry(id: "work", kind: "claude")

        await model.toggle(work)
        XCTAssertEqual(model.off("claude"), ["work"])
        fixture.wire.choose(["claude": .object(["default": .string("spare")])])
        XCTAssertEqual(model.defaultAccount("claude"), "spare")
        XCTAssertEqual(model.off("claude"), [])
        await model.toggle(work)

        XCTAssertNil(model.problem)
        XCTAssertEqual(fixture.wire.accountSaves.last?["seen"], .object(["default": .string("spare")]))
        XCTAssertEqual(model.off("claude"), ["work"])
    }

    @MainActor func testADefaultAccountThatCannotMoveKeepsTheOldOneAndSaysWhy() async throws {
        addTeardownBlock { await AgentDirectory.shared.reset() }
        let fixture = CameraWorkspaceFixture()
        let workspace = fixture.workspace
        workspace.start()
        await workspace.open()
        fixture.wire.choose(["claude": .object(["default": .string("claude")])])
        let model = ProjectAccountsModel(workspace: workspace)
        await model.catalog.load()
        XCTAssertEqual(model.chosen?.id, "claude")
        fixture.wire.refusedAccounts = ["claude"]

        await model.setDefault(model.entries.first { $0.id == "codex" })

        XCTAssertEqual(fixture.wire.accountSaves.map { $0.text("kind") }, ["claude"])
        XCTAssertNotNil(model.problem)
        XCTAssertEqual(model.chosen?.id, "claude")

        fixture.wire.refusedAccounts = []
        await model.setDefault(model.entries.first { $0.id == "codex" })

        XCTAssertNil(model.problem)
        XCTAssertEqual(model.chosen?.id, "codex")
        XCTAssertNil(model.defaultAccount("claude"))
    }

    @MainActor func testAViewImageGoesOutAgainstTheSavedRevOnlyToAMachineThatTakesIt() async throws {
        let runtime = AppRuntime(connections: MachineConnections(monitorPaths: false))
        let machine = Machine(
            id: "view-image-\(UUID().uuidString)", name: "Mac", icon: nil, publicKey: DeviceKey().publicKey,
            brokerUrl: nil, lastSeenAt: nil)
        let session = runtime.session(for: machine)
        let wire = ConflictWire()
        wire.remote = wire.remote.setting(
            "views",
            .array([
                ProjectWire.view(
                    .object([
                        "id": .string("chat"), "kind": .string("chat"),
                        "icon": .object(["kind": .string("lucide"), "value": .string("rocket")]),
                    ]))
            ]))
        session.rpc = wire.client
        let workspace = MobileWorkspace(session: session, projectID: "project")
        defer {
            workspace.stop()
            wire.client.shutdown()
            runtime.connections.shutdown()
            UserDefaults.standard.removeObject(forKey: workspace.storageKey)
        }
        workspace.start()
        await workspace.open()
        XCTAssertTrue(workspace.ready, workspace.problem ?? "The project did not open")
        XCTAssertFalse(workspace.takesViewImages, "A machine from before view images keeps only the symbol")
        wire.client.setFeatures([WireRequest.projectSetViewImage.rawValue])
        XCTAssertTrue(workspace.takesViewImages)

        let sent = await workspace.setViewImage(
            "chat", image: .object(["mime": .string("image/png"), "base64": .string("iVBORw0KGgo=")]))

        XCTAssertTrue(sent, workspace.problem ?? "")
        XCTAssertEqual(wire.viewImages.first?["rev"], .number(1))
        XCTAssertEqual(wire.viewImages.first?["variant"], .string("light"))
        XCTAssertEqual(wire.viewImages.first?["viewId"], .string("chat"))
        XCTAssertEqual(workspace.item("chat")?.image?.light.digest, ConflictWire.digest)
        XCTAssertEqual(workspace.item("chat")?.icon, "rocket")

        // A symbol picked on the phone takes the image away in the one document change the desktop reads.
        await workspace.updateView("chat") { ViewSettings.choosing(symbol: "star", on: $0) }
        let saved = try XCTUnwrap(wire.saves.last?["content"]?["views"]?.arrayValue?.first)
        XCTAssertNil(saved["iconImage"])
        XCTAssertEqual(saved["icon"]?["value"], .string("star"))
        XCTAssertNil(workspace.item("chat")?.image)
        XCTAssertEqual(workspace.item("chat")?.icon, "star")
    }

    @MainActor func testWhatThisAppCannotReadSurvivesASaveAndStillReadsAsUnknown() async throws {
        let runtime = AppRuntime(connections: MachineConnections(monitorPaths: false))
        let machine = Machine(
            id: "unknown-\(UUID().uuidString)", name: "Mac", icon: nil, publicKey: DeviceKey().publicKey,
            brokerUrl: nil, lastSeenAt: nil)
        let session = runtime.session(for: machine)
        let wire = ConflictWire()
        wire.remote = wire.remote.setting(
            "views",
            .array([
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
            ]))
        session.rpc = wire.client
        let workspace = MobileWorkspace(session: session, projectID: "project")
        defer {
            workspace.stop()
            wire.client.shutdown()
            runtime.connections.shutdown()
            UserDefaults.standard.removeObject(forKey: workspace.storageKey)
        }
        workspace.start()
        await workspace.open()
        XCTAssertTrue(workspace.ready, workspace.problem ?? "The project did not open")

        guard case .unknown(let holo) = workspace.storedViews[0] else {
            return XCTFail("An unknown view stays unknown")
        }
        XCTAssertEqual(holo.raw["depth"], .number(3))
        XCTAssertEqual(workspace.storedViews[1].nodes.map(\.kind), [.unknown, .chat])

        await workspace.edit { $0.setting("name", .string("Renamed")) }

        let saved = try XCTUnwrap(wire.saves.last?["content"])
        XCTAssertEqual(saved["views"], workspace.document["views"])
        XCTAssertEqual(saved["views"]?.arrayValue?[0]["raw"]?["depth"], .number(3))
        XCTAssertEqual(saved["views"]?.arrayValue?[1]["nodes"]?.arrayValue?[0]["raw"]?["tilt"], .number(12))
        XCTAssertEqual(saved["views"]?.arrayValue?[1]["nodes"]?.arrayValue?[1]["future"], .bool(true))
    }

    @MainActor func testANewerWordInAKnownKindOpensTheProjectAndSurvivesASave() async throws {
        let runtime = AppRuntime(connections: MachineConnections(monitorPaths: false))
        let machine = Machine(
            id: "newer-\(UUID().uuidString)", name: "Mac", icon: nil, publicKey: DeviceKey().publicKey,
            brokerUrl: nil, lastSeenAt: nil)
        let session = runtime.session(for: machine)
        let wire = ConflictWire()
        let device = { (id: String, platform: String) -> JSONValue in
            .object([
                "id": .string(id), "kind": .string("device"),
                "device": .object([
                    "platform": .string(platform), "kind": .string("simulator"), "name": .string("Phone"),
                    "runtime": .string("27"),
                ]),
            ])
        }
        wire.remote = wire.remote.setting(
            "views",
            .array([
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
            ]))
        session.rpc = wire.client
        let workspace = MobileWorkspace(session: session, projectID: "project")
        defer {
            workspace.stop()
            wire.client.shutdown()
            runtime.connections.shutdown()
            UserDefaults.standard.removeObject(forKey: workspace.storageKey)
        }
        workspace.start()
        await workspace.open()
        XCTAssertTrue(workspace.ready, workspace.problem ?? "The project did not open")

        XCTAssertEqual(workspace.storedViews[0].nodes.map(\.kind), [.device, .unknown])
        guard case .unknown(let notes) = workspace.storedViews[1] else {
            return XCTFail("A view with a word this app does not know reads as unknown")
        }
        XCTAssertEqual(notes.raw["texts"]?.arrayValue?.first?["font"], .string("serif"))

        await workspace.edit { $0.setting("name", .string("Renamed")) }

        let saved = try XCTUnwrap(wire.saves.last?["content"]?["views"]?.arrayValue)
        XCTAssertEqual(saved[0]["nodes"]?.arrayValue?[1]["raw"]?["device"]?["platform"], .string("visionos"))
        XCTAssertEqual(saved[1]["raw"]?["texts"]?.arrayValue?.first?["font"], .string("serif"))
    }

    @MainActor func testAProjectHasTheTitleAndKindOfItsRowBeforeItOpens() {
        let runtime = AppRuntime(connections: MachineConnections(monitorPaths: false))
        let machine = Machine(
            id: "row-\(UUID().uuidString)", name: "Mac", icon: nil, publicKey: DeviceKey().publicKey,
            brokerUrl: nil, lastSeenAt: nil)
        defer { runtime.connections.shutdown() }
        let workspace = MobileWorkspace(
            session: runtime.session(for: machine), projectID: "chats",
            summary: ProjectRowWire.summary("chats", name: "Chats", scratch: true).projectSummary)

        XCTAssertFalse(workspace.ready)
        XCTAssertEqual(workspace.title, "Chats")
        XCTAssertTrue(workspace.isScratch)
    }

    @MainActor func testCameraBurstKeepsLatestPositionWithoutPublishingOrWritingEveryTick() throws {
        let fixture = CameraWorkspaceFixture()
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
        let fixture = CameraWorkspaceFixture()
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
        let fixture = CameraWorkspaceFixture()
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
        let fixture = CameraWorkspaceFixture()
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
        let fixture = CameraWorkspaceFixture()
        let workspace = fixture.workspace
        workspace.start()
        await workspace.open()
        XCTAssertTrue(workspace.ready, workspace.problem ?? "The project did not open")

        let first = JSONValue.object([
            "center": .object(["x": .number(120), "y": .number(-50)]), "zoom": .number(2),
        ])
        workspace.setCamera(first, viewID: "canvas")
        await fixture.scheduler.advance(0)
        XCTAssertTrue(fixture.wire.localSaves.isEmpty)
        await fixture.scheduler.advance(1)
        XCTAssertEqual(fixture.wire.localSaves.count, 1)
        XCTAssertEqual(
            fixture.wire.localSaves.last?["local"]?["views"]?["canvas"]?["camera"], first)

        let final = first.setting("zoom", .number(3))
        workspace.setCamera(final, viewID: "canvas")
        workspace.stop()
        await fixture.scheduler.finishAll()
        let stopped = try JSONValue.decode(XCTUnwrap(UserDefaults.standard.data(forKey: workspace.storageKey)))
        XCTAssertEqual(stopped["views"]?["canvas"]?["camera"], final)
        XCTAssertEqual(fixture.wire.localSaves.count, 1)

        let afterStop = first.setting("zoom", .number(4))
        workspace.setCamera(afterStop, viewID: "canvas")
        await fixture.scheduler.finishAll()
        let late = try JSONValue.decode(XCTUnwrap(UserDefaults.standard.data(forKey: workspace.storageKey)))
        XCTAssertEqual(late["views"]?["canvas"]?["camera"], afterStop)
        XCTAssertEqual(fixture.wire.localSaves.count, 1)
    }
}

@MainActor private final class CameraWorkspaceFixture {
    let runtime = AppRuntime(connections: MachineConnections(monitorPaths: false))
    let scheduler = WorkspaceScheduler()
    let wire = ConflictWire()
    let workspace: MobileWorkspace

    init() {
        let machine = Machine(
            id: "camera-\(UUID().uuidString)", name: "Mac", icon: nil, publicKey: DeviceKey().publicKey,
            brokerUrl: nil, lastSeenAt: nil)
        let session = runtime.session(for: machine)
        session.rpc = wire.client
        wire.remote = wire.remote.setting(
            "views",
            .array([
                .object([
                    "id": .string("canvas"), "kind": .string("canvas"), "name": .string("Canvas"), "nodes": .array([]),
                    "edges": .array([]), "texts": .array([]), "layouts": .array([]),
                ])
            ]))
        workspace = MobileWorkspace(session: session, projectID: "project", schedule: scheduler.schedule)
    }

    isolated deinit {
        workspace.stop()
        scheduler.releaseAll()
        wire.client.shutdown()
        runtime.connections.shutdown()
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

/// A machine whose project changed elsewhere: the next `conflicts` saves are refused until the phone reopens it.
@MainActor private final class ConflictWire {
    var remote: JSONValue = .object([
        "version": .number(3), "rev": .number(1), "name": .string("Ruimte"), "color": .string("#155dfc"),
        "views": .array([]),
    ])
    static let digest = String(repeating: "f", count: 64)
    var conflicts = 0
    /// What happens on the phone while the machine reads the project.
    var opening: () -> Void = {}
    private(set) var saves: [JSONValue] = []
    private(set) var viewImages: [JSONValue] = []
    private(set) var localSaves: [JSONValue] = []
    private(set) var sessions: [JSONValue] = []
    private(set) var accountSaves: [JSONValue] = []
    var folder = "/work/project"
    /// The CLIs whose accounts the machine refuses to change.
    var refusedAccounts: Set<String> = []
    lazy var client = MachineClient(send: { [weak self] text in try self?.receive(text) }, connected: true)

    /// Sets the project's accounts and tells the phone, as the machine does for a change of any client.
    func choose(_ accounts: [String: JSONValue]) {
        remote = remote.setting("accounts", .object(accounts)).setting("rev", .number(remote.number("rev") + 1))
        let event: JSONValue = .object([
            "type": .string("event"), "event": .string("project.changed"),
            "payload": .object(["projectId": .string("project"), "document": remote]),
        ])
        client.receive(String(decoding: try! event.encoded(), as: UTF8.self))
    }

    /// Adds a chat view as the next revision, without a word to the phone.
    func add(view id: String) {
        let view = ProjectWire.view(.object(["id": .string(id), "kind": .string("chat")]))
        remote = remote.setting("views", .array(remote.list("views") + [view]))
            .setting("rev", .number(remote.number("rev") + 1))
    }

    private func receive(_ text: String) throws {
        let frame = try JSONValue.decode(Data(text.utf8))
        let id = frame["id"] ?? .null
        let reply: JSONValue
        switch WireRequest(rawValue: frame.text("type")) {
        case .projectOpen:
            opening()
            reply = .object([
                "id": id, "ok": .bool(true),
                "result": .object([
                    "summary": summary, "document": remote,
                    "local": .object(["activeViewId": .null, "views": .object([:])]),
                ]),
            ])
        case .projectSave where conflicts > 0:
            conflicts -= 1
            saves.append(frame["payload"] ?? .null)
            reply = .object([
                "id": id, "ok": .bool(false),
                "error": .object(["code": .string("rev-conflict"), "message": .string("The project changed.")]),
            ])
        case .projectSave:
            saves.append(frame["payload"] ?? .null)
            let rev = remote.number("rev") + 1
            remote = (frame["payload"]?["content"] ?? remote).setting("rev", .number(rev))
            reply = .object(["id": id, "ok": .bool(true), "result": .object(["rev": .number(rev)])])
        case .projectSetViewImage:
            let payload = frame["payload"] ?? .null
            viewImages.append(payload)
            let rev = remote.number("rev") + 1
            let image: JSONValue? =
                payload["image"] == .null
                ? nil : .object(["light": .object(["digest": .string(Self.digest), "ext": .string("png")])])
            let views = remote.list("views").map { view in
                view.stableID == payload.text("viewId") ? view.setting("iconImage", image) : view
            }
            remote = remote.setting("views", .array(views)).setting("rev", .number(rev))
            reply = .object([
                "id": id, "ok": .bool(true), "result": .object(["rev": .number(rev), "image": image ?? .null]),
            ])
        case .projectSaveLocal:
            localSaves.append(frame["payload"] ?? .null)
            reply = .object(["id": id, "ok": .bool(true), "result": .object([:])])
        case .sessionCreate:
            let payload = frame["payload"] ?? .null
            sessions.append(payload)
            reply = .object([
                "id": id, "ok": .bool(true),
                "result": .object([
                    "sessionId": .string(payload.text("sessionId")), "cwd": .string(payload.text("cwd")),
                    "pid": .number(1), "cols": .number(payload.number("cols")), "rows": .number(payload.number("rows")),
                    "createdAt": .number(0), "attached": .number(0), "exited": .bool(false),
                ]),
            ])
        case .providerList:
            let list = ProviderWire.list([ProviderWire.provider("claude"), ProviderWire.provider("codex")])
            reply = .object(["id": id, "ok": .bool(true), "result": list])
        case .accountsList:
            let snapshot = AccountsWire.snapshot(accounts: [
                "claude": .object(["kind": .string("claude")]), "codex": .object(["kind": .string("codex")]),
            ])
            reply = .object(["id": id, "ok": .bool(true), "result": snapshot])
        case .projectSetAccounts:
            let payload = frame["payload"] ?? .null
            accountSaves.append(payload)
            let kind = payload.text("kind")
            if refusedAccounts.contains(kind) {
                reply = .object([
                    "id": id, "ok": .bool(false),
                    "error": .object(["code": .string("rev-conflict"), "message": .string("The accounts changed.")]),
                ])
            } else {
                var choice: [String: JSONValue] = [:]
                if payload["default"] != .null { choice["default"] = payload["default"] }
                if !payload.list("off").isEmpty { choice["off"] = payload["off"] }
                var accounts = remote["accounts"]?.objectValue ?? [:]
                accounts[kind] = choice.isEmpty ? nil : .object(choice)
                choose(accounts)
                reply = .object([
                    "id": id, "ok": .bool(true), "result": .object(["accounts": .object(accounts)]),
                ])
            }
        default:
            reply = .object(["id": id, "ok": .bool(true), "result": .object([:])])
        }
        client.receive(String(decoding: try reply.encoded(), as: UTF8.self))
    }

    private var summary: JSONValue {
        .object([
            "projectId": .string("project"), "name": .string("Ruimte"), "color": .string("#155dfc"),
            "folder": .string(folder), "lastOpenedAt": .number(1), "closedAt": .null, "available": .bool(true),
            "icon": .object(["kind": .string("initial"), "value": .string("R")]), "nameSource": .string("chosen"),
        ])
    }
}

@MainActor private final class WorkspaceRequestGate {
    var requests: [WireRequest] = []
    private var openContinuation: CheckedContinuation<JSONValue, Error>?
    private var waiting: CheckedContinuation<Void, Never>?
    func request(_ type: WireRequest, _ payload: JSONValue) async throws -> JSONValue {
        requests.append(type)
        if type == .projectOpen {
            return try await withCheckedThrowingContinuation { continuation in
                openContinuation = continuation
                waiting?.resume()
                waiting = nil
            }
        }
        return .object([:])
    }
    func waitForOpen() async {
        if openContinuation != nil { return }
        await withCheckedContinuation { waiting = $0 }
    }
    func completeOpen() {
        openContinuation?.resume(returning: .object([:]))
        openContinuation = nil
    }
}
