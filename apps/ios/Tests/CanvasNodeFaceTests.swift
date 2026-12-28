import RuimtePulsar
import XCTest

@testable import Ruimte

/// What a node's card on the canvas says under its head, from what the app holds for it.
@MainActor final class CanvasNodeFaceTests: XCTestCase {
    private func canvas(_ nodes: [JSONValue], edges: [JSONValue] = []) -> JSONValue {
        .object(["kind": .string("canvas"), "nodes": .array(nodes), "edges": .array(edges)])
    }

    private func node(_ id: String, _ kind: String, _ extra: [String: JSONValue] = [:]) -> JSONValue {
        .object(
            extra.merging(
                ["id": .string(id), "kind": .string(kind), "title": .string(id)], uniquingKeysWith: { _, new in new }))
    }

    private func approval(command: String) throws -> ChatInfoRequestsItem {
        try JSONValue.object([
            "requestId": .string("r1"), "itemId": .string("i1"), "kind": .string("approval"), "createdAt": .number(1),
            "approval": .object([
                "toolName": .string("Bash"), "subject": .string(command), "description": .null,
                "command": .string(command), "canAllowAlways": .bool(false),
            ]),
        ]).decoded(as: ChatInfoRequestsItem.self)
    }

    func testAWaitingChatShowsTheCommandItWantsToRunAndAWaitingMark() throws {
        let board = canvas([node("notes", "chat", ["provider": .string("claude")])])
        let sources = CanvasFaceSources(
            needingYou: ["notes"],
            waits: ["notes": ChatWait(provider: "claude", requests: [try approval(command: "bun run check")])])

        let face = try XCTUnwrap(CanvasNodeFaces.make(board, sources: sources)["notes"])

        XCTAssertEqual(face.body, .request(label: String(localized: "Wants to run"), code: "bun run check"))
        XCTAssertEqual(face.mark, .waiting)
        XCTAssertEqual(face.provider, "claude")
    }

    func testAWorkingChatSaysSoAndNamesWhatItReadsAndWorksOn() throws {
        let board = canvas(
            [node("queue", "chat"), node("ideas", "note"), node("preview", "browser")],
            edges: [
                .object(["id": .string("a"), "from": .string("ideas"), "to": .string("queue")]),
                .object([
                    "id": .string("b"), "from": .string("queue"), "to": .string("preview"), "role": .string("target"),
                ]),
            ])

        let face = try XCTUnwrap(
            CanvasNodeFaces.make(board, sources: CanvasFaceSources(statuses: ["queue": .running]))["queue"])

        guard case .lines(let lines) = face.body else { return XCTFail("\(face.body)") }
        XCTAssertEqual(lines.first, CanvasNodeFace.Line(text: String(localized: "Working…"), tone: .running))
        XCTAssertEqual(lines.count, 2)
        XCTAssertEqual(lines.last, CanvasNodeFace.Line(text: "reads ideas, works on preview", tone: .faint))
        XCTAssertEqual(face.mark, .working)
    }

    func testATerminalShowsItsScreenAndElseTheCommandItRuns() throws {
        let board = canvas([
            node("check", "terminal", ["command": .string("bun run check")]),
            node("shell", "terminal", ["command": .string("bun dev")]),
        ])
        let faces = CanvasNodeFaces.make(board, sources: CanvasFaceSources(screens: ["check": ["$ x", "✓ types"]]))

        XCTAssertEqual(faces["check"]?.body, .terminal(["$ x", "✓ types"]))
        XCTAssertEqual(faces["shell"]?.body, .terminal(["$ bun dev"]))
    }

    func testANoteShowsItsTextAndABrowserItsAddressAndAGroupNoCard() {
        let board = canvas([
            node("ideas", "note", ["body": .string("Count inside.")]),
            node("preview", "browser", ["url": .string("http://localhost:5173/")]),
            node("release", "group"),
        ])
        let faces = CanvasNodeFaces.make(board, sources: CanvasFaceSources())

        XCTAssertEqual(faces["ideas"]?.body, .note("Count inside."))
        XCTAssertEqual(faces["preview"]?.body, .page("localhost:5173"))
        XCTAssertNil(faces["release"])
    }

    func testANewScreenChangesOnlyItsTerminalsFace() {
        let board = canvas(
            [
                node("check", "terminal", ["command": .string("bun run check")]),
                node("shell", "terminal", ["command": .string("bun dev")]),
                node("notes", "chat"),
            ],
            edges: [.object(["id": .string("e"), "from": .string("shell"), "to": .string("notes")])])
        let screens = ["check": ["$ x"], "shell": ["ready"]]
        var faces = CanvasNodeFaces.make(board, sources: CanvasFaceSources(screens: screens))
        let before = faces
        let commands = ["check": "bun run check", "shell": "bun dev"]

        var next = screens
        next["check"] = ["$ x", "✓ types"]
        next["shell"] = ["changed but not named"]
        let changed = CanvasNodeFaces.update(&faces, screens: next, of: ["check", "notes"], commands: commands)

        XCTAssertEqual(changed, ["check"])
        XCTAssertEqual(faces["check"]?.body, .terminal(["$ x", "✓ types"]))
        XCTAssertEqual(faces["shell"], before["shell"])
        XCTAssertEqual(faces["notes"], before["notes"])
        XCTAssertEqual(
            faces,
            CanvasNodeFaces.make(
                board, sources: CanvasFaceSources(screens: ["check": next["check"]!, "shell": ["ready"]])))

        next["check"] = nil
        XCTAssertEqual(CanvasNodeFaces.update(&faces, screens: next, of: ["check"], commands: commands), ["check"])
        XCTAssertEqual(faces["check"]?.body, .terminal(["$ bun run check"]))
    }

    func testAnUnseenEndIsMarkedDoneAndAnIdleNodeNotAtAll() {
        let sources = CanvasFaceSources(unseen: ["a"])
        XCTAssertEqual(CanvasNodeFaces.mark("a", sources: sources), .done)
        XCTAssertNil(CanvasNodeFaces.mark("b", sources: sources))
    }

    func testAStoppedNodeSaysWhyUntilItWorksAgain() {
        let sources = CanvasFaceSources(
            statuses: ["again": .running], unseen: ["failed", "paused"],
            stops: [
                "failed": .failed(at: 1), "again": .failed(at: 1),
                "paused": .paused(overload: false, resetsAt: nil, resumeAt: nil),
            ])
        XCTAssertEqual(CanvasNodeFaces.mark("failed", sources: sources), .failed)
        XCTAssertEqual(CanvasNodeFaces.mark("paused", sources: sources), .paused)
        XCTAssertEqual(CanvasNodeFaces.mark("again", sources: sources), .working)
    }
}
