import RuimtePulsar
import RuimteShared
import RuimteTransport
import XCTest

@testable import Ruimte

@MainActor final class ChatSenderTests: XCTestCase {
    private let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)

    override func tearDown() async throws { try? FileManager.default.removeItem(at: root) }

    private static let chats: (JSONValue) throws -> JSONValue = { _ in
        .object(["chats": .array([ChatWire.info(["chatId": .string("chat")])])])
    }

    private func sender(
        _ machine: ScriptedMachine,
        sleep: @escaping @Sendable (Duration) async throws -> Void = { _ in try await Task.sleep(for: .seconds(3600)) }
    ) -> ChatSender {
        ChatSender(link: { _, work in try await work(machine) }, draftRoot: root, sleep: sleep)
    }

    private func saved() throws -> ChatDraftRecord? {
        try ChatDraftFiles(machineID: "mac", chatID: "chat", root: root).read()
    }

    func testAMessageGoesOutWithItsIdAndLeavesNoDraft() async throws {
        let machine = ScriptedMachine([.chatList: Self.chats, .chatSend: { _ in .object(["queued": .bool(false)]) }])
        let outcome = await sender(machine).send("Go on", machineID: "mac", chatID: "chat", id: "shortcut-1")
        XCTAssertEqual(outcome, .sent)
        XCTAssertEqual(
            machine.sent.last?.payload,
            .object(["chatId": .string("chat"), "text": .string("Go on"), "requestId": .string("shortcut-1")]))
        XCTAssertNil(try saved())
    }

    func testNothingGoesToWhatIsNoChat() async throws {
        let machine = ScriptedMachine([.chatList: { _ in .object(["chats": .array([])]) }])
        let outcome = await sender(machine).send("ls", machineID: "mac", chatID: "chat", id: "shortcut-1")
        XCTAssertEqual(outcome, .drafted(uncertain: false))
        XCTAssertEqual(machine.requests, [.chatList])
        XCTAssertEqual(try saved()?.text, "ls")
    }

    func testALostAnswerKeepsTheTextAsOneThatMayHaveArrived() async throws {
        let machine = ScriptedMachine([
            .chatList: Self.chats, .chatSend: { _ in throw MachineClientError.disconnected },
        ])
        let outcome = await sender(machine).send("Go on", machineID: "mac", chatID: "chat", id: "shortcut-1")
        XCTAssertEqual(outcome, .drafted(uncertain: true))
        XCTAssertEqual(try saved()?.text, "Go on")
        XCTAssertEqual(try saved()?.deliveryUncertain, true)
    }

    func testAMachineThatDoesNotAnswerInTimeLeavesADraft() async throws {
        let sender = ChatSender(
            link: { _, _ in try await Task.sleep(for: .seconds(3600)) }, draftRoot: root, sleep: { _ in })
        let outcome = await sender.send("Go on", machineID: "mac", chatID: "chat", id: "shortcut-1")
        XCTAssertEqual(outcome, .drafted(uncertain: false))
        XCTAssertEqual(try saved()?.text, "Go on")
    }
}

@MainActor final class AppDoorTests: XCTestCase {
    func testARequestIsTakenOnceAndNotAfterItsMoment() {
        let door = AppDoor()
        let asked = Date(timeIntervalSince1970: 100)
        door.open(.needsYou, at: asked)
        XCTAssertEqual(door.take(now: asked.addingTimeInterval(5)), .needsYou)
        XCTAssertNil(door.take(now: asked.addingTimeInterval(5)))
        door.open(.voice, at: asked)
        XCTAssertNil(door.take(now: asked.addingTimeInterval(AppDoor.waitsFor + 1)))
        XCTAssertNil(door.request)
    }

    func testTheQuickActionsOfTheIconAreTheOnesTheAppKnows() throws {
        let items = try XCTUnwrap(
            Bundle.main.object(forInfoDictionaryKey: "UIApplicationShortcutItems") as? [[String: String]])
        let types = items.compactMap { $0["UIApplicationShortcutItemType"] }
        XCTAssertEqual(types.map { QuickAction(rawValue: $0)?.place }, [.voice, .newChat(nil), .needsYou])
    }
}

final class ChatTargetRecorderTests: XCTestCase {
    private func machine(_ id: String, _ projects: [ProjectSidebarEntry]) -> NowMachineInput {
        NowMachineInput(machineID: id, machineName: id.capitalized, projects: projects, attention: NowAttention())
    }

    private func project(_ id: String, opened: Double, scratch: Bool = false) -> ProjectSidebarEntry {
        ProjectRowWire.sidebarEntry(
            ProjectRowWire.summary(id, name: id, opened: opened, scratch: scratch), views: []
        ).sidebarEntry
    }

    private func entry(
        _ id: String, in project: String, kind: String = "chat", status: AgentStatus? = nil, finished: Double? = nil
    ) -> ProjectViewEntry {
        ProjectViewEntry(
            target: ProjectViewTarget(machineID: "mac", projectID: project, viewID: id, itemID: id),
            machineName: "Mac", projectName: project, title: id, kind: kind, iconName: "x", status: status,
            finishedAt: finished)
    }

    func testListsChatsAloneTheLatestFirst() {
        let list = ChatTargetRecorder.projects(
            [machine("mac", [project("site", opened: 1), project("app", opened: 2)])],
            entries: [
                entry("quiet", in: "app"), entry("done", in: "app", finished: 5),
                entry("shell", in: "app", kind: "terminal", status: .running),
                entry("busy", in: "app", status: .running),
            ])
        XCTAssertEqual(list.map(\.projectID), ["app", "site"])
        XCTAssertEqual(list[0].chats.map(\.id), ["busy", "done", "quiet"])
        XCTAssertEqual(ChatEntity.all(in: list).map(\.id), ["mac/busy", "mac/done", "mac/quiet"])
    }

    func testAMachineThatDidNotAnswerYetKeepsWhatWasKnown() {
        let known = ChatTargetProject(
            machineID: "away", projectID: "old", name: "Old", machineName: "Away", isChats: false, chats: [])
        let list = ChatTargetRecorder.projects(
            [machine("mac", [project("app", opened: 1)]), machine("away", [])], entries: [], unheard: ["away"],
            before: [known])
        XCTAssertEqual(list.map(\.projectID), ["app", "old"])
    }

    func testTheProjectOfLooseChatsIsNoProjectToOpen() {
        let list = ChatTargetRecorder.projects(
            [machine("mac", [project("chats", opened: 2, scratch: true), project("app", opened: 1)])], entries: [])
        XCTAssertEqual(ProjectEntity.all(in: list).map(\.id), ["mac/app"])
    }
}
