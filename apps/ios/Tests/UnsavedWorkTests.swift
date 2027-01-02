import RuimtePulsar
import RuimteTransport
import XCTest

@testable import Ruimte

@MainActor final class UnsavedWorkTests: XCTestCase {
    private var root: URL!
    private var store: UnsavedWork!

    override func setUp() async throws {
        root = FileManager.default.temporaryDirectory.appending(path: "unsaved-\(UUID().uuidString)")
        store = UnsavedWork(root: root)
    }

    override func tearDown() async throws {
        try? FileManager.default.removeItem(at: root)
    }

    private func kept(_ fixture: UnsavedFixture) async -> [PendingProject] {
        await store.entries(
            machineID: fixture.machine.id, area: .project, key: "project", as: PendingProject.self
        ).map(\.value)
    }

    func testAnEditWithoutALinkWaitsOnDiskAndGoesOutMergedWhenTheProjectOpensAgain() async {
        let fixture = UnsavedFixture(store: store)
        let first = await fixture.open()
        fixture.wire.client.disconnected()

        let outcome = await first.edit { $0.setting("name", .string("Renamed offline")) }

        XCTAssertEqual(outcome, .pending)
        XCTAssertTrue(first.hasUnsavedEdits)
        XCTAssertNil(first.problem)
        first.stop()
        let waiting = await kept(fixture)
        XCTAssertEqual(waiting.map { $0.document.text("name") }, ["Renamed offline"])

        fixture.wire.remote = fixture.wire.remote.setting("rev", .number(2)).setting("color", .string("#e7000b"))
        fixture.wire.client.connected()
        let second = await fixture.open()

        XCTAssertEqual(fixture.wire.remote["name"], .string("Renamed offline"))
        XCTAssertEqual(fixture.wire.remote["color"], .string("#e7000b"))
        XCTAssertFalse(second.hasUnsavedEdits)
        let left = await kept(fixture)
        XCTAssertTrue(left.isEmpty)
    }

    func testASaveCutOffByTheLinkIsPendingAndARefusedOneFailed() async {
        let fixture = UnsavedFixture(store: store)
        let workspace = await fixture.open()
        fixture.wire.refused[.projectSave] = "invalid"
        let refused = await workspace.edit { $0.setting("name", .string("Refused")) }
        XCTAssertEqual(refused, .failed)
        XCTAssertNotNil(workspace.problem)

        fixture.wire.refused = [:]
        let saved = await workspace.edit { $0.setting("name", .string("Taken")) }
        XCTAssertEqual(saved, .saved)
        XCTAssertNil(workspace.problem)

        fixture.wire.dropsLinkOnSave = true
        let cut = await workspace.edit { $0.setting("name", .string("Cut off")) }
        XCTAssertEqual(cut, .pending)
        XCTAssertNil(workspace.problem)
        let waiting = await kept(fixture)
        XCTAssertEqual(waiting.first?.document.text("name"), "Cut off")
    }

    func testAnEditThatClashesOnRestoreWaitsForAChoiceAndTheMachineVersionClearsIt() async {
        let fixture = UnsavedFixture(store: store)
        let first = await fixture.open()
        fixture.wire.client.disconnected()
        await first.edit { $0.setting("name", .string("Mine")) }
        first.stop()

        fixture.wire.remote = fixture.wire.remote.setting("rev", .number(2)).setting("name", .string("Theirs"))
        fixture.wire.client.connected()
        let second = await fixture.open()
        XCTAssertNotNil(second.conflict)
        XCTAssertEqual(fixture.wire.remote["name"], .string("Theirs"))
        let waiting = await kept(fixture)
        XCTAssertEqual(waiting.count, 1)

        second.acceptRemote()
        XCTAssertEqual(second.title, "Theirs")
        let left = await kept(fixture)
        XCTAssertTrue(left.isEmpty)
    }

    func testTwoCopiesOfAProjectKeepEachOthersEdits() async {
        let fixture = UnsavedFixture(store: store)
        let one = await fixture.open()
        let two = await fixture.open()
        fixture.wire.client.disconnected()
        await one.edit { $0.setting("name", .string("Renamed")) }
        await two.edit { $0.setting("color", .string("#e7000b")) }
        one.stop()
        two.stop()

        fixture.wire.client.connected()
        _ = await fixture.open()
        XCTAssertEqual(fixture.wire.remote["name"], .string("Renamed"))
        XCTAssertEqual(fixture.wire.remote["color"], .string("#e7000b"))
    }

    func testADeletedChatEndsOnlyOnceItsDeletionIsSavedAlsoAfterARestart() async {
        let fixture = UnsavedFixture(store: store)
        let first = await fixture.open()
        fixture.wire.client.disconnected()
        let outcome = await first.edit(ending: fixture.question) { $0.setting("views", .array([])) }
        XCTAssertEqual(outcome, .pending)
        XCTAssertTrue(fixture.wire.kills.isEmpty)
        first.stop()

        fixture.wire.client.connected()
        _ = await fixture.open()
        await fixture.settle { fixture.wire.kills.count == 2 }
        XCTAssertEqual(fixture.wire.kills, ["chat", "shell"])
        XCTAssertEqual(
            fixture.wire.requests.filter { [.projectSave, .chatKill, .sessionKill].contains($0) }.prefix(3),
            [.projectSave, .chatKill, .sessionKill])
    }

    func testADeletionTheMachineVersionUndoesEndsNothing() async {
        let fixture = UnsavedFixture(store: store)
        let workspace = await fixture.open()
        fixture.wire.client.disconnected()
        await workspace.edit(ending: fixture.question) { $0.setting("views", .array([])) }
        workspace.stop()
        let views = fixture.wire.remote.list("views").map { $0.setting("name", .string("Still in use")) }
        fixture.wire.remote = fixture.wire.remote.setting("rev", .number(2)).setting("views", .array(views))
        fixture.wire.client.connected()

        let again = await fixture.open()
        XCTAssertNotNil(again.conflict)
        again.acceptRemote()
        await again.endSessions()
        XCTAssertTrue(fixture.wire.kills.isEmpty)
        let left = await kept(fixture)
        XCTAssertTrue(left.isEmpty)
    }

    func testAnEndingThatKeepsFailingIsShownAndAskedAgainOnTheNextLink() async {
        let fixture = UnsavedFixture(store: store)
        let workspace = await fixture.open()
        fixture.wire.refused[.chatKill] = "busy"
        let outcome = await workspace.edit(ending: fixture.question) { $0.setting("views", .array([])) }
        XCTAssertEqual(outcome, .saved)
        // The project also opens by itself, and that open may be the one asking the machine to end the sessions.
        await fixture.settle { workspace.endingFailed }
        XCTAssertTrue(workspace.endingFailed)
        let waiting = await kept(fixture)
        XCTAssertEqual(waiting.first?.unsaved, false)
        XCTAssertEqual(waiting.first?.endings, [SessionEnding.Session(kind: .chat, id: "chat")])

        fixture.wire.refused = [:]
        fixture.wire.client.disconnected()
        fixture.wire.client.connected()
        await fixture.settle { !workspace.endingFailed }
        XCTAssertFalse(workspace.endingFailed)
        XCTAssertEqual(fixture.wire.kills.last, "chat")
        let left = await kept(fixture)
        XCTAssertTrue(left.isEmpty)
    }

    func testANoteThatChangedMeanwhileAsksBeforeItIsReplaced() async {
        let fixture = UnsavedFixture(store: store)
        fixture.wire.remote = UnsavedFixture.canvas(note: "First")
        let workspace = await fixture.open()
        let note = NoteEdit(workspace: workspace, nodeID: "note", keeper: TextDraftKeeper(store: store))
        await note.restore()
        note.begin()
        note.text = "Mine"
        await workspace.edit { _ in UnsavedFixture.canvas(note: "Theirs") }
        XCTAssertEqual(note.saved, "Theirs")

        await note.save()
        XCTAssertTrue(note.clashes)
        XCTAssertEqual(note.text, "Mine")
        XCTAssertEqual(workspace.item("note")?.body, "Theirs")

        await note.save(replacing: true)
        XCTAssertNil(note.draft)
        XCTAssertEqual(workspace.item("note")?.body, "Mine")
    }

    func testANoteLeftWhileEditingComesBackWithItsText() async {
        let fixture = UnsavedFixture(store: store)
        fixture.wire.remote = UnsavedFixture.canvas(note: "First")
        let workspace = await fixture.open()
        let left = NoteEdit(workspace: workspace, nodeID: "note", keeper: TextDraftKeeper(store: store))
        await left.restore()
        left.begin()
        left.text = "Half a thought"
        left.leave()

        let back = NoteEdit(workspace: workspace, nodeID: "note", keeper: TextDraftKeeper(store: store))
        await back.restore()
        XCTAssertEqual(back.draft, TextDraft(text: "Half a thought", original: "First"))

        back.cancel()
        let after = NoteEdit(workspace: workspace, nodeID: "note", keeper: TextDraftKeeper(store: store))
        await after.restore()
        XCTAssertNil(after.draft)
    }

    func testADraftIsWrittenOnceForABurstAndAPageThatLeftBeforeReadingItLeavesItAlone() async {
        let place = UnsavedWork.Place(machineID: "mac", area: .file, key: "/work/a.ts")
        let scheduler = ManualScheduler()
        let keeper = TextDraftKeeper(store: store, scheduler: scheduler)
        _ = await keeper.restore(place)
        keeper.changed(TextDraft(text: "o", original: "", mtime: 7))
        keeper.changed(TextDraft(text: "one", original: "", mtime: 7))
        XCTAssertEqual(scheduler.pending, 1)
        var read = await store.read(place, as: TextDraft.self)
        XCTAssertNil(read)
        scheduler.advance(by: 400)
        read = await store.read(place)
        XCTAssertEqual(read, TextDraft(text: "one", original: "", mtime: 7))

        TextDraftKeeper(store: store).keep(nil)
        read = await store.read(place)
        XCTAssertNotNil(read)
    }

    func testAViewUsedAtOnceIsTakenOutAgainUnlessTheMachineHoldsIt() async throws {
        let fixture = UnsavedFixture(store: store)
        let workspace = await fixture.open()
        let view = ProjectWire.view(.object(["id": .string("new"), "kind": .string("chat")]))
        let add: (JSONValue) -> JSONValue = { $0.setting("views", .array($0.list("views") + [view])) }

        fixture.wire.refused[.projectSave] = "invalid"
        do {
            try await workspace.addNow("new", add)
            XCTFail("A refused view is no view")
        } catch { XCTAssertEqual(error.localizedDescription, "invalid") }
        XCTAssertNil(workspace.item("new"))
        XCTAssertNil(workspace.problem)

        fixture.wire.refused = [:]
        fixture.wire.dropsLinkOnSave = true
        do {
            try await workspace.addNow("new", add)
            XCTFail("A waiting view is no view")
        } catch { XCTAssertEqual(error as? MachineClientError, .disconnected) }
        XCTAssertFalse(workspace.hasUnsavedEdits)
        let left = await kept(fixture)
        XCTAssertTrue(left.isEmpty)

        fixture.wire.dropsLinkOnSave = false
        fixture.wire.client.connected()
        try await workspace.addNow("new", add)
        XCTAssertNotNil(workspace.item("new"))
        XCTAssertTrue(fixture.wire.remote.list("views").contains { $0.stableID == "new" })
    }

    func testOnlyASavedChatOpensRightAway() {
        XCTAssertTrue(EditOutcome.saved.opens("chat"))
        for kind in ["chat", "terminal", "design"] { XCTAssertFalse(EditOutcome.pending.opens(kind)) }
        XCTAssertTrue(EditOutcome.pending.opens("file"))
        XCTAssertFalse(EditOutcome.failed.opens("file"))
    }

    func testNewChatInAProjectStartsNothingWhenItsViewIsNotSaved() async {
        let fixture = UnsavedFixture(store: .shared)
        defer { UnsavedWork.shared.forget(machineID: fixture.machine.id) }
        // The app holds the machine too, so the workspace of one attempt does not close the link with it.
        fixture.session.retain()
        let model = NowNewChatModel(machineID: fixture.machine.id)
        model.projectID = "project"
        await model.load(fixture.session)
        model.provider = "claude"
        fixture.wire.refused[.projectSave] = "invalid"
        let refused = await model.start(fixture.session)
        XCTAssertNil(refused)
        XCTAssertEqual(model.problem, "invalid")
        XCTAssertFalse(fixture.wire.requests.contains(.chatCreate))
        let left = await onDisk(fixture.machine.id)
        XCTAssertEqual(left, 0)

        fixture.wire.refused = [:]
        let started = await model.start(fixture.session)
        XCTAssertNotNil(started, model.problem ?? "")
    }

    func testANewChatsProblemGoesWithThePlaceItWasAbout() {
        let model = NowNewChatModel(machineID: "mac")
        model.problem = "Refused"
        model.projectID = "project"
        XCTAssertNil(model.problem)
        model.projectID = nil
        model.problem = "Refused"
        model.machineID = "studio"
        XCTAssertNil(model.problem)
    }

    /// The edits and drafts on disk for a machine, read by a store of its own, since a page that reads through the
    /// app's store takes a machine that left back.
    private func onDisk(_ machineID: String) async -> Int {
        _ = await UnsavedWork.shared.read(.init(machineID: "none", area: .note, key: "none"), as: TextDraft.self)
        let fresh = UnsavedWork()
        let edits = await fresh.entries(
            machineID: machineID, area: .project, key: "project", as: PendingProject.self)
        let file = await fresh.read(Self.file(machineID), as: TextDraft.self)
        return edits.count + (file == nil ? 0 : 1)
    }

    private static func file(_ machineID: String) -> UnsavedWork.Place {
        UnsavedWork.Place(machineID: machineID, area: .file, key: "/work/a.ts")
    }

    /// A machine with a project edit and a file draft that wait on disk, and the keeper of the page still open on it.
    private func unsaved(_ fixture: UnsavedFixture) async -> TextDraftKeeper {
        let workspace = await fixture.open()
        let keeper = TextDraftKeeper()
        _ = await keeper.restore(Self.file(fixture.machine.id))
        keeper.keep(TextDraft(text: "two", original: "one", mtime: 1))
        fixture.wire.client.disconnected()
        await workspace.edit { $0.setting("name", .string("Offline")) }
        return keeper
    }

    func testADroppedLinkKeepsUnsavedWorkAndRemovingTheMachineClearsIt() async {
        let fixture = UnsavedFixture(store: .shared)
        let keeper = await unsaved(fixture)
        var left = await onDisk(fixture.machine.id)
        XCTAssertEqual(left, 2)

        fixture.runtime.forgetMachine(fixture.machine.id)
        // The page closes after its machine left and writes what it held.
        keeper.keep(TextDraft(text: "three", original: "one", mtime: 1))
        left = await onDisk(fixture.machine.id)
        XCTAssertEqual(left, 0)
    }

    func testASaveCutOffByRemovingTheMachineLeavesNothing() async {
        let fixture = UnsavedFixture(store: .shared)
        let workspace = await fixture.open()
        fixture.wire.holdsSave = true
        let edit = Task { await workspace.edit { $0.setting("name", .string("In flight")) } }
        await fixture.settle { fixture.wire.requests.contains(.projectSave) }
        fixture.runtime.forgetMachine(fixture.machine.id)
        let outcome = await edit.value
        XCTAssertEqual(outcome, .pending)
        let left = await onDisk(fixture.machine.id)
        XCTAssertEqual(left, 0)
    }

    func testSigningOutClearsUnsavedWork() async {
        let fixture = UnsavedFixture(store: .shared)
        _ = await unsaved(fixture)
        await fixture.runtime.signOut()
        let left = await onDisk(fixture.machine.id)
        XCTAssertEqual(left, 0)
    }

    func testAMachineThatLeavesTakesOnlyItsOwnWorkAlong() async {
        let gone = UnsavedWork.Place(machineID: "gone", area: .file, key: "/a")
        let stays = UnsavedWork.Place(machineID: "stays", area: .file, key: "/a")
        store.write(TextDraft(text: "a", original: ""), to: gone)
        store.write(TextDraft(text: "b", original: ""), to: stays)
        store.forget(machineID: "gone")
        let first = await store.read(gone, as: TextDraft.self)
        let second = await store.read(stays, as: TextDraft.self)
        XCTAssertNil(first)
        XCTAssertEqual(second?.text, "b")
    }
}

@MainActor private final class UnsavedFixture {
    let runtime = AppRuntime(connections: MachineConnections(monitorPaths: false))
    let machine = Machine(
        id: "unsaved-\(UUID().uuidString)", name: "Mac", icon: nil, publicKey: DeviceKey().publicKey, brokerUrl: nil,
        lastSeenAt: nil)
    let wire = KeptProjectWire()
    let question = SessionEnding.Question(chats: ["chat"], terminals: ["shell"])
    let session: SharedMachineSession
    private let store: UnsavedWork
    private var opened: [MobileWorkspace] = []

    init(store: UnsavedWork) {
        self.store = store
        // A machine that is not on the account gets a session that takes no holders.
        runtime.applyMachineList(MachineListResult(machines: [machine]))
        session = runtime.session(for: machine)
        session.rpc = wire.client
    }

    isolated deinit {
        for workspace in opened { workspace.stop() }
        wire.client.shutdown()
        runtime.connections.disconnectAll()
        if let key = opened.first?.storageKey { UserDefaults.standard.removeObject(forKey: key) }
    }

    func open() async -> MobileWorkspace {
        let workspace = MobileWorkspace(session: session, projectID: "project", store: store)
        opened.append(workspace)
        workspace.start()
        await workspace.open()
        XCTAssertTrue(workspace.ready, workspace.problem ?? "The project did not open")
        return workspace
    }

    /// Lets the tasks a new link started run on. Reading the store waits for its queue, not for the clock.
    func settle(until done: () -> Bool) async {
        for _ in 0..<2_000 where !done() {
            _ = await store.read(.init(machineID: "none", area: .note, key: "none"), as: TextDraft.self)
        }
        XCTAssertTrue(done(), "The workspace did not settle")
    }

    static func canvas(note: String) -> JSONValue {
        .object([
            "version": .number(3), "rev": .number(1), "name": .string("Ruimte"), "color": .string("#155dfc"),
            "views": .array([
                ProjectWire.view(
                    .object([
                        "id": .string("main"), "kind": .string("canvas"),
                        "nodes": .array([
                            .object(["id": .string("note"), "kind": .string("note"), "body": .string(note)])
                        ]),
                    ]))
            ]),
        ])
    }
}

/// A machine that keeps one project. It takes a save only against the rev it holds, and records what it was sent.
@MainActor final class KeptProjectWire {
    static let digest = String(repeating: "f", count: 64)
    var remote: JSONValue = .object([
        "version": .number(3), "rev": .number(1), "name": .string("Ruimte"), "color": .string("#155dfc"),
        "views": .array([
            ProjectWire.view(.object(["id": .string("chat"), "kind": .string("chat")])),
            ProjectWire.view(.object(["id": .string("shell"), "kind": .string("terminal")])),
        ]),
    ])
    var folder = "/work/project"
    /// What it answers to a request that is not about the project; an empty object without one.
    var answers: [WireRequest: JSONValue] = [:]
    /// Request types it refuses, with the error code it refuses them with.
    var refused: [WireRequest: String] = [:]
    /// The CLIs whose accounts it refuses to change.
    var refusedAccounts: Set<String> = []
    var dropsLinkOnSave = false
    var holdsSave = false
    /// What happens on the phone while the machine reads the project.
    var opening: () -> Void = {}
    private(set) var sent: [(type: WireRequest, payload: JSONValue)] = []
    lazy var client = MachineClient(send: { [weak self] text in try self?.receive(text) }, connected: true)

    var requests: [WireRequest] { sent.map(\.type) }

    /// The chats and terminals it was asked to end.
    var kills: [String] {
        sent.compactMap {
            switch $0.type {
            case .chatKill: $0.payload.text("chatId")
            case .sessionKill: $0.payload.text("sessionId")
            default: nil
            }
        }
    }

    func payloads(of type: WireRequest) -> [JSONValue] { sent.filter { $0.type == type }.map(\.payload) }

    /// Sets the project's accounts and tells the phone, as the machine does for a change of any client.
    @discardableResult func choose(_ accounts: [String: JSONValue]) -> Task<Void, Never> {
        advance { $0.setting("accounts", .object(accounts)) }
        let event: JSONValue = .object([
            "type": .string("event"), "event": .string("project.changed"),
            "payload": .object(["projectId": .string("project"), "document": remote]),
        ])
        return client.receiveInOrder(String(decoding: try! event.encoded(), as: UTF8.self))
    }

    /// Adds a chat view as the next revision, without a word to the phone.
    func add(view id: String) {
        let view = ProjectWire.view(.object(["id": .string(id), "kind": .string("chat")]))
        advance { $0.setting("views", .array($0.list("views") + [view])) }
    }

    private func advance(_ change: (JSONValue) -> JSONValue) {
        remote = change(remote).setting("rev", .number(remote.number("rev") + 1))
    }

    private func receive(_ text: String) throws {
        let frame = try JSONValue.decode(Data(text.utf8))
        guard let type = WireRequest(rawValue: frame.text("type")) else { return }
        let payload = frame["payload"] ?? .null
        sent.append((type, payload))
        if type == .projectSave && holdsSave { return }
        if type == .projectSave && dropsLinkOnSave {
            client.disconnected()
            return
        }
        var reply: [String: JSONValue] = ["id": frame["id"] ?? .null]
        do {
            reply["result"] = try answer(type, payload)
            reply["ok"] = .bool(true)
        } catch let refusal as Refusal {
            reply["error"] = .object(["code": .string(refusal.code), "message": .string(refusal.code)])
            reply["ok"] = .bool(false)
        }
        client.receiveInOrder(String(decoding: try JSONValue.object(reply).encoded(), as: UTF8.self))
    }

    private struct Refusal: Error {
        let code: String
    }

    private func answer(_ type: WireRequest, _ payload: JSONValue) throws -> JSONValue {
        if let code = refused[type] { throw Refusal(code: code) }
        switch type {
        case .projectOpen:
            opening()
            return .object([
                "summary": ProjectRowWire.summary(name: "Ruimte", opened: 1, color: "#155dfc", folder: folder),
                "document": remote, "local": .object(["activeViewId": .null, "views": .object([:])]),
            ])
        case .projectSave:
            guard payload.number("baseRev") == remote.number("rev") else { throw Refusal(code: "rev-conflict") }
            advance { (payload["content"] ?? $0).setting("version", .number(3)) }
            return .object(["rev": .number(remote.number("rev"))])
        case .projectSetViewImage:
            let image: JSONValue? =
                payload["image"] == .null
                ? nil : .object(["light": .object(["digest": .string(Self.digest), "ext": .string("png")])])
            advance { project in
                let views = project.list("views").map { view in
                    view.stableID == payload.text("viewId") ? view.setting("iconImage", image) : view
                }
                return project.setting("views", .array(views))
            }
            return .object(["rev": .number(remote.number("rev")), "image": image ?? .null])
        case .projectSetAccounts:
            let kind = payload.text("kind")
            guard !refusedAccounts.contains(kind) else { throw Refusal(code: "rev-conflict") }
            var choice: [String: JSONValue] = [:]
            if payload["default"] != .null { choice["default"] = payload["default"] }
            if !payload.list("off").isEmpty { choice["off"] = payload["off"] }
            var accounts = remote["accounts"]?.objectValue ?? [:]
            accounts[kind] = choice.isEmpty ? nil : .object(choice)
            choose(accounts)
            return .object(["accounts": .object(accounts)])
        case .sessionCreate:
            return .object([
                "sessionId": .string(payload.text("sessionId")), "cwd": .string(payload.text("cwd")),
                "pid": .number(1), "cols": .number(payload.number("cols")), "rows": .number(payload.number("rows")),
                "createdAt": .number(0), "attached": .number(0), "exited": .bool(false),
            ])
        default:
            return answers[type] ?? .object([:])
        }
    }
}
