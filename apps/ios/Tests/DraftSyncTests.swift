import Foundation
import Observation
import RuimtePulsar
import RuimteShared
import RuimteTransport
import XCTest

@testable import Ruimte

@MainActor final class DraftSyncTests: XCTestCase {
    private var root: URL!
    private var suite: String!
    private var defaults: UserDefaults!
    private var machine: DraftMachine!
    private var scheduler: ManualScheduler!
    private var sync: DraftSync!
    private var composition: ChatComposition!
    private var machineID = ""

    override func setUp() async throws {
        machineID = UUID().uuidString
        root = FileManager.default.temporaryDirectory.appendingPathComponent(machineID)
        suite = "DraftSyncTests.\(machineID)"
        defaults = UserDefaults(suiteName: suite)
        machine = DraftMachine()
        scheduler = ManualScheduler()
        sync = DraftSync(client: machine, machineID: machineID, scheduler: scheduler, defaults: defaults, root: root)
    }

    override func tearDown() async throws {
        sync.stop()
        await composition?.flush()
        composition = nil
        defaults.removePersistentDomain(forName: suite)
        try? FileManager.default.removeItem(at: root)
    }

    // MARK: Leaving

    func testATypedDraftLeavesOnceTheTypingPauses() async {
        await open()
        composition.text = "Fix the"
        scheduler.advance(by: 900)
        composition.text = "Fix the login"
        scheduler.advance(by: 900)
        XCTAssertTrue(machine.saves.isEmpty)
        scheduler.advance(by: 100)
        await sync.finish()
        XCTAssertEqual(machine.saves.map(\.text), ["Fix the login"])
        XCTAssertEqual(machine.saves.map(\.base), [nil])
    }

    func testAMovedCaretIsNoChange() async {
        await open()
        composition.text = "Fix the login"
        await pause()
        composition.selection = NSRange(location: 3, length: 0)
        XCTAssertEqual(scheduler.pending, 0)
        XCTAssertEqual(machine.saves.count, 1)
    }

    func testAnEmptiedDraftLeavesAtOnceOverTheSaveBeforeIt() async {
        await open()
        composition.text = "Fix the login"
        await pause()
        composition.text = ""
        scheduler.advance(by: 0)
        await sync.finish()
        XCTAssertEqual(machine.saves.map(\.text), ["Fix the login", nil])
        XCTAssertEqual(machine.saves.last?.base, 1)
        XCTAssertNil(machine.drafts["chat"]?.draft)
    }

    func testADraftTypedOfflineLeavesOnTheNextLinkAlsoAfterTheAppWasClosed() async {
        machine.setConnected(false)
        sync.start()
        composition = make()
        sync.show(composition)
        composition.text = "On the train"
        scheduler.advance(by: 1_000)
        await composition.flush()
        XCTAssertTrue(machine.saves.isEmpty)
        sync.stop()
        composition = nil

        sync = DraftSync(client: machine, machineID: machineID, scheduler: scheduler, defaults: defaults, root: root)
        sync.start()
        machine.setConnected(true)
        await waitForNativeState { [machine] in machine!.saves.count == 1 }
        await sync.finish()
        XCTAssertEqual(machine.saves.map(\.text), ["On the train"])
        XCTAssertNil(defaults.stringArray(forKey: "ruimte.ios.unsentDrafts.\(machineID)").flatMap(\.first))
    }

    func testAnAppThatLeavesTheScreenSendsWithoutWaitingForThePause() async {
        await open()
        composition.text = "Fix the login"
        await sync.finish()
        XCTAssertEqual(machine.saves.map(\.text), ["Fix the login"])
        XCTAssertEqual(scheduler.pending, 0)
    }

    func testFilesStayHereAndOnlyTheirNumberGoesAlong() async throws {
        await open()
        composition.text = "Look at "
        let id = try XCTUnwrap(composition.reserve("shot.png"))
        await composition.finishImport(id, data: Data("Picture".utf8), name: "shot.png", mime: "image/png")
        await pause()
        XCTAssertEqual(machine.saves.last?.files, 1)
        XCTAssertEqual(machine.saves.last?.text?.contains("[Image #1]"), true)
        XCTAssertFalse(machine.saves.last?.text?.contains(ChatAttachmentText.object) ?? true)
    }

    func testAMachineThatKeepsNoDraftsIsAskedNothing() async {
        machine.keepsDrafts = false
        sync.start()
        composition = make()
        sync.show(composition)
        composition.text = "Fix the login"
        scheduler.advance(by: 1_000)
        await sync.finish()
        XCTAssertTrue(machine.requests.isEmpty)
        XCTAssertEqual(composition.text, "Fix the login")
    }

    func testADraftTooLongForTheMachineStaysHere() async {
        await open()
        composition.text = String(repeating: "a", count: DraftSync.maxBytes)
        await pause()
        XCTAssertTrue(machine.saves.isEmpty)
        XCTAssertEqual(composition.text.count, DraftSync.maxBytes)
    }

    func testAQueuedMessageBeingEditedIsNoDraft() async {
        await open()
        composition.text = "Own words"
        await pause()
        composition.beginEdit("queued", message: ChatDraftRecord(text: "Queued"), uploads: [])
        await pause()
        machine.save("chat", "Typed there")
        XCTAssertEqual(composition.text, "Queued")
        XCTAssertEqual(machine.saves.map(\.text), ["Own words"])
        composition.endEdit(keepingEdit: false)
        await pause()
        XCTAssertEqual(composition.text, "Typed there")
    }

    // MARK: Arriving

    func testADraftOfAnotherDeviceArrivesInAnEmptyComposerWithItsChipsAndQuote() async {
        machine.save(
            "chat",
            DraftContent(
                text: "Use $ruimte-design on @src/App.swift like #Sketch and #Plan", quote: "An answer",
                quoteSource: "reply", mentions: ["src/App.swift"], skills: ["ruimte-design"], chats: ["chat-plan"],
                references: ["sketch"], referenceNames: ["sketch": "Sketch", "chat-plan": "Plan"]), files: 2)
        await open()
        XCTAssertEqual(composition.text, "Use $design on @src/App.swift like #Sketch and #Plan")
        XCTAssertEqual(composition.tokens.map(\.value), ["ruimte-design", "src/App.swift", "sketch", "chat-plan"])
        XCTAssertEqual(composition.chats, [ChatDraftReference(id: "chat-plan", title: "Plan")])
        XCTAssertEqual(composition.quote, "An answer")
        XCTAssertEqual(sync.arrived["chat"]?.device, "Mac")
        XCTAssertEqual(sync.arrived["chat"]?.files, 2)
        XCTAssertTrue(machine.saves.isEmpty)

        composition.text += " now"
        XCTAssertNil(sync.arrived["chat"])
        await pause()
        XCTAssertEqual(
            machine.saves.last?.text,
            "An answer\nUse $ruimte-design on @src/App.swift like #Sketch and #Plan now")
        XCTAssertEqual(machine.drafts["chat"]?.draft?.quotes?.map(\.source?.itemId), ["reply"])
        XCTAssertNil(machine.drafts["chat"]?.draft?.quote)
        XCTAssertEqual(machine.drafts["chat"]?.draft?.referenceNames, ["sketch": "Sketch", "chat-plan": "Plan"])
    }

    func testAnUntouchedDraftFollowsTheOtherDeviceAndClearsOnceItWasSentThere() async {
        await open()
        composition.text = "Fix the login"
        await pause()
        machine.save("chat", "Fix the login page")
        XCTAssertEqual(composition.text, "Fix the login page")
        machine.save("chat", nil as DraftContent?)
        XCTAssertEqual(composition.text, "")
        XCTAssertNil(sync.arrived["chat"])
        XCTAssertEqual(machine.saves.count, 1)
    }

    /// A screen starts with a model of its own before it takes the one the session still holds.
    func testAChatStillFollowsAfterAnotherModelOfItCameAndWent() async {
        sync.start()
        await waitForNativeState { [sync] in sync!.listed }
        let held = ChatModel(client: machine, chatID: "chat", machineID: machineID, draftRoot: root)
        composition = held.composition
        sync.show(held.composition)
        do {
            let brief = ChatModel(client: machine, chatID: "chat", machineID: machineID, draftRoot: root)
            sync.show(brief.composition)
        }
        machine.save("chat", "Typed there")
        XCTAssertEqual(held.draft, "Typed there")
    }

    func testANewDraftThatIsSavedWhileTheListIsReadArrives() async {
        composition = make()
        sync.show(composition)
        machine.afterList = { $0.save("chat", "Typed there") }
        sync.start()
        await waitForNativeState { [sync] in sync!.listed }
        XCTAssertEqual(composition.text, "Typed there")
        XCTAssertEqual(sync.holding, ["chat"])
        XCTAssertTrue(machine.saves.isEmpty)
    }

    func testDraftsStillTravelAfterTheListFailedOnce() async {
        composition = make()
        sync.show(composition)
        machine.listFailures = 1
        sync.start()
        await waitForNativeState { [machine] in machine!.listFailures == 0 }
        XCTAssertFalse(sync.listed)
        machine.save("chat", "Typed there")
        await waitForNativeState { [composition] in composition!.text == "Typed there" }
        XCTAssertEqual(composition.text, "Typed there")
        composition.text = "Typed there and here"
        await pause()
        XCTAssertEqual(machine.saves.map(\.text), ["Typed there and here"])
    }

    func testADraftSavedWhileAReadOfTheListFailsArrives() async {
        composition = make()
        sync.show(composition)
        machine.listFailures = 1
        machine.afterList = { $0.save("chat", "Typed there") }
        sync.start()
        await waitForNativeState { [composition] in composition!.text == "Typed there" }
        XCTAssertEqual(composition.text, "Typed there")
        XCTAssertEqual(machine.requests.filter { $0 == .draftList }.count, 2)
    }

    func testFilesAttachedHereStayWhenAnotherDraftArrives() async throws {
        await open()
        let id = try XCTUnwrap(composition.reserve("note.txt"))
        await composition.finishImport(id, data: Data("Note".utf8), name: "note.txt", mime: "text/plain")
        composition.text = ""
        await pause()
        machine.save("chat", "Typed there")
        XCTAssertEqual(composition.text, "Typed there")
        XCTAssertEqual(composition.uploads.map(\.name), ["note.txt"])
    }

    func testNothingChangesWhileAPersonTypes() async {
        await open()
        composition.text = "Mine"
        machine.save("chat", "Theirs")
        XCTAssertEqual(composition.text, "Mine")
        XCTAssertNil(sync.conflicts["chat"])
        await pause()
        XCTAssertEqual(composition.text, "Mine")
        XCTAssertEqual(sync.conflicts["chat"]?.draft?.text, "Theirs")
        XCTAssertTrue(machine.saves.isEmpty)
    }

    func testADraftSentElsewhereNeverClearsNewerTextHere() async {
        await open()
        composition.text = "Fix the login"
        await pause()
        composition.text = "Fix the login and the logout"
        machine.save("chat", nil as DraftContent?)
        await pause()
        XCTAssertEqual(composition.text, "Fix the login and the logout")
        XCTAssertEqual(machine.drafts["chat"]?.draft?.text, "Fix the login and the logout")
        XCTAssertNil(sync.conflicts["chat"])
    }

    func testADraftSentElsewhereWhileThisIPhoneWasAwayIsClearedHere() async {
        await open()
        composition.text = "Fix the login"
        await pause()
        machine.setConnected(false)
        machine.save("chat", nil as DraftContent?)
        machine.setConnected(true)
        await waitForNativeState { [sync] in sync!.listed }
        XCTAssertEqual(composition.text, "")
    }

    // MARK: Two drafts

    func testKeepingThisOneSendsItOverTheOther() async {
        await openWithTwo()
        sync.choose(.mine, chatID: "chat")
        await sync.finish()
        XCTAssertEqual(composition.text, "Mine")
        XCTAssertEqual(machine.drafts["chat"]?.draft?.text, "Mine")
        XCTAssertNil(sync.conflicts["chat"])
    }

    func testUsingTheOtherReplacesTheTextHere() async {
        await openWithTwo()
        sync.choose(.theirs, chatID: "chat")
        await sync.finish()
        XCTAssertEqual(composition.text, "Theirs with #Sketch")
        XCTAssertEqual(composition.tokens.map(\.value), ["sketch"])
        XCTAssertTrue(machine.saves.isEmpty)
        XCTAssertNil(sync.conflicts["chat"])
    }

    func testKeepingBothPutsThisOneAboveTheOtherAndSendsThemAsOne() async throws {
        await open()
        let id = try XCTUnwrap(composition.reserve("shot.png"))
        await composition.finishImport(id, data: Data("Picture".utf8), name: "shot.png", mime: "image/png")
        composition.text += "Mine"
        machine.save("chat", DraftContent(text: "Theirs", quote: "An answer", quoteSource: "reply"))
        await pause()
        sync.choose(.both, chatID: "chat")
        await sync.finish()
        XCTAssertEqual(composition.text, "\(ChatAttachmentText.object) Mine\n\nTheirs")
        XCTAssertEqual(composition.uploads.map(\.name), ["shot.png"])
        XCTAssertEqual(composition.pillLooks.count, 1)
        XCTAssertEqual(composition.quote, "An answer")
        XCTAssertEqual(machine.drafts["chat"]?.draft?.text, "An answer\n[Image #1] Mine\n\nTheirs")
        XCTAssertNil(sync.conflicts["chat"])
    }

    func testSendingTheOneHereBringsTheOtherIn() async {
        await openWithTwo()
        _ = composition.takeOut()
        await pause()
        XCTAssertEqual(composition.text, "", "Nothing arrives while the message is still on its way")
        composition.sent()
        await pause()
        XCTAssertEqual(composition.text, "Theirs with #Sketch")
        XCTAssertNil(sync.conflicts["chat"])
    }

    func testADraftSavedElsewhereWhileThisOneLeavesAsksThePerson() async {
        await open()
        composition.text = "Mine"
        machine.beforeSave = { $0.save("chat", "Theirs", telling: false) }
        await pause()
        XCTAssertEqual(composition.text, "Mine")
        XCTAssertEqual(sync.conflicts["chat"]?.draft?.text, "Theirs")
    }

    // MARK: Quotes

    /// "Before", two questions with their answers and "After", the way a desktop keeps them.
    private var points: DraftContent {
        DraftContent(
            text: "Before\nOne\nYes\nTwo\n\nAfter",
            quotes: [
                .init(from: 7, to: 10, answer: .init(from: 11, to: 14), source: .init(itemId: "a")),
                .init(from: 15, to: 18, answer: .init(from: 19, to: 19), source: .init(itemId: "b")),
            ])
    }

    func testSeveralQuotesOfADesktopSurviveAnEditHere() async {
        machine.save("chat", points)
        await open()
        XCTAssertEqual(composition.text, points.text)
        XCTAssertEqual(composition.quotes.count, 2)
        XCTAssertTrue(machine.saves.isEmpty)

        let typed = "Before\nOne\nYes\nTwo\nNo\nAfter"
        composition.edit(typed, replacing: ChatTextEdit(range: NSRange(location: 19, length: 0), length: 2))
        await pause()
        let saved = machine.drafts["chat"]?.draft
        XCTAssertEqual(saved?.text, typed)
        XCTAssertEqual(
            saved?.quotes,
            [
                points.quotes![0],
                .init(from: 15, to: 18, answer: .init(from: 19, to: 21), source: .init(itemId: "b")),
            ])
    }

    func testAMachineThatDropsQuotesIsNotSavedToAgain() async {
        machine.dropsQuotes = true
        machine.save("chat", points)
        await open()
        composition.text += " all"
        await pause()
        XCTAssertEqual(machine.saves.count, 1)
        XCTAssertEqual(composition.quotes.count, 2)
        machine.setConnected(false)
        machine.setConnected(true)
        await waitForNativeState { [sync] in sync!.listed }
        await pause()
        XCTAssertEqual(machine.saves.count, 1)
        XCTAssertEqual(composition.quotes.count, 2)
    }

    func testAnUntouchedDraftThisAppStoredBeforeQuotesIsNotSavedAgain() async throws {
        let old = DraftContent(text: "Why?", quote: "An answer", quoteSource: "reply")
        machine.save("chat", old)
        let files = ChatDraftFiles(machineID: machineID, chatID: "chat", root: root)
        try await files.save(
            ChatDraftRecord(
                text: "Why?", quote: "An answer", quoteSource: "reply", base: ChatDraftBase(rev: 1, draft: old)),
            revision: 0)
        await open()
        await pause()
        XCTAssertEqual(composition.text, "Why?")
        XCTAssertEqual(composition.quote, "An answer")
        XCTAssertEqual(composition.quoteSource, "reply")
        XCTAssertTrue(machine.saves.isEmpty)
        XCTAssertNil(sync.conflicts["chat"])
        machine.save("chat", nil as DraftContent?)
        XCTAssertFalse(composition.hasContent, "It was sent on the other device")
    }

    // MARK: Added from outside

    func testAReviewGoesUnderTheDraftOfAnotherDeviceAndTravelsOn() async throws {
        machine.save("chat", "Typed there")
        sync.start()
        await waitForNativeState { [sync] in sync!.listed }
        try await ChatDraftInbox.add(
            block: "In `App.swift`: rename this", machineID: machineID, chatID: "chat", root: root)
        await pause()
        XCTAssertEqual(
            machine.drafts["chat"]?.draft?.text, "Typed there\n\nIn `App.swift`: rename this\n\n")
    }

    func testAChatOnlyShowsTheMarkOfADraftTheMachineStillHolds() async throws {
        machine.save("there", "Typed there")
        await open()
        composition.text = "Fix the login"
        await pause()
        await composition.flush()
        let saved = try composition.files.read()
        XCTAssertTrue(sync.holdsDraft("there", saved: nil))
        XCTAssertTrue(sync.holdsDraft("chat", saved: saved))
        machine.save("chat", nil as DraftContent?)
        XCTAssertFalse(sync.holdsDraft("chat", saved: saved))
        XCTAssertEqual(sync.holding, ["there"])
    }

    func testANoticeSaysWhereAndWhenADraftWasTypedAndWhatStaysThere() {
        let now = Date(timeIntervalSince1970: 600)
        let ago = Format.ago(milliseconds: 300_000)
        let draft = StoredDraft(chatId: "chat", rev: 300_000, draft: DraftContent(text: "a"), device: "Mac", files: 1)
        XCTAssertEqual(DraftNotice.origin(draft, now: now), "Typed on Mac, \(ago). 1 file stays there.")
        let unnamed = StoredDraft(chatId: "chat", rev: 300_000, draft: DraftContent(text: "a"))
        XCTAssertEqual(DraftNotice.origin(unnamed, now: now), "Typed on another device, \(ago).")
    }

    // MARK: Helpers

    private func make() -> ChatComposition {
        ChatComposition(machineID: machineID, chatID: "chat", root: root, defaults: defaults)
    }

    private func open() async {
        sync.start()
        await waitForNativeState { [sync] in sync!.listed }
        composition = make()
        sync.show(composition)
    }

    private func openWithTwo() async {
        await open()
        composition.text = "Mine"
        machine.save(
            "chat",
            DraftContent(text: "Theirs with #Sketch", references: ["sketch"], referenceNames: ["sketch": "Sketch"]))
        await pause()
        XCTAssertNotNil(sync.conflicts["chat"])
    }

    /// Lets the typing pause pass and the save it brings finish.
    private func pause() async {
        scheduler.advance(by: DraftSync.pauseMilliseconds)
        await sync.finish()
    }
}

/// Keeps drafts by the rules of the machine's own store, and tells what another device saved.
@MainActor @Observable private final class DraftMachine: MachineRequesting, MachineFeatures {
    struct Save {
        let text: String?
        let base: Int64?
        let files: Int?
    }

    @ObservationIgnored private let events = MachineEvents()
    @ObservationIgnored var keepsDrafts = true
    /// A machine from before `quotes`, whose schema leaves the field out.
    @ObservationIgnored var dropsQuotes = false
    @ObservationIgnored var beforeSave: ((DraftMachine) -> Void)?
    /// How many reads of the list fail from now on.
    var listFailures = 0
    /// Runs once the list was read and before its answer arrives.
    @ObservationIgnored var afterList: ((DraftMachine) -> Void)?
    private(set) var drafts: [String: StoredDraft] = [:]
    private(set) var saves: [Save] = []
    private(set) var requests: [WireRequest] = []
    private var rev: Int64 = 0

    func answers(_ type: WireRequest) -> Bool { keepsDrafts }

    func setConnected(_ connected: Bool) { events.setConnected(connected) }

    func save(_ chatID: String, _ text: String, telling: Bool = true) {
        save(chatID, DraftContent(text: text), telling: telling)
    }

    func save(_ chatID: String, _ draft: DraftContent?, files: Int64? = nil, telling: Bool = true) {
        rev += 1
        let stored = StoredDraft(chatId: chatID, rev: rev, draft: draft, device: "Mac", files: files)
        drafts[chatID] = stored
        if telling, events.connected, let payload = try? JSONValue(encoding: stored) {
            events.emit(.draftChanged, payload)
        }
    }

    func request(_ type: WireRequest, payload: JSONValue) async throws -> JSONValue {
        requests.append(type)
        guard events.connected else { throw MachineClientError.disconnected }
        switch type {
        case .draftList:
            if listFailures > 0 {
                listFailures -= 1
                afterList?(self)
                afterList = nil
                // The change is told while the answer is still on its way.
                await Task.yield()
                await Task.yield()
                throw MachineClientError.server(code: "internal", message: "Not now")
            }
            let list = DraftListResult(drafts: Array(drafts.values))
            afterList?(self)
            afterList = nil
            return try JSONValue(encoding: list)
        case .draftSet:
            beforeSave?(self)
            beforeSave = nil
            let chatID = payload.text("chatId")
            var kept = payload["draft"]?.objectValue
            if dropsQuotes { kept?["quotes"] = nil }
            let draft = kept.flatMap { try? JSONValue.object($0).decoded(as: DraftContent.self) }
            let base = payload["baseRev"]?.numberValue.map { Int64($0) }
            if let held = drafts[chatID], held.draft != nil, held.rev != base {
                return try JSONValue(encoding: DraftSetResult(saved: false, current: held))
            }
            saves.append(Save(text: draft?.text, base: base, files: payload["files"]?.numberValue.map { Int($0) }))
            rev += 1
            let stored = StoredDraft(chatId: chatID, rev: rev, draft: draft, device: "iPhone")
            drafts[chatID] = stored
            return try JSONValue(encoding: DraftSetResult(saved: true, current: stored))
        default: return .object([:])
        }
    }

    func subscribe(_ event: WireEvent, handler: @escaping @MainActor @Sendable (JSONValue) -> Void) -> () -> Void {
        events.subscribe(event, handler: handler)
    }

    func observeConnection(_ handler: @escaping @MainActor @Sendable (Bool) -> Void) -> () -> Void {
        events.observeConnection(handler)
    }
}
