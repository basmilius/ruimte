import Foundation
import RuimtePulsar
import Testing

@testable import Ruimte

@Suite struct CanvasNodeMenuTests {
    private func node(_ id: String, _ kind: String, x: Double = 0, y: Double = 0, w: Double = 100, h: Double = 80)
        -> JSONValue
    {
        .object([
            "id": .string(id), "kind": .string(kind), "title": .string(id.uppercased()), "x": .number(x),
            "y": .number(y), "w": .number(w), "h": .number(h),
        ])
    }

    @Test func theMenuOffersWhatEachKindCanDoInTheDesignsSections() {
        #expect(
            CanvasNodeAction.sections(for: node("c", "chat")) == [
                [.open, .openAsView, .rename, .color, .snooze], [.linkAsContext, .groupSelection], [.delete],
            ])
        #expect(
            CanvasNodeAction.sections(for: node("d", "device")) == [
                [.open, .openAsView, .rename, .color], [.linkAsContext, .groupSelection], [.delete],
            ])
        #expect(
            CanvasNodeAction.sections(for: node("n", "note")) == [
                [.open, .rename, .color], [.linkAsContext, .groupSelection], [.delete],
            ])
        #expect(
            CanvasNodeAction.sections(for: node("g", "group")) == [
                [.open, .rename, .color], [.linkAsContext], [.delete],
            ])
        #expect(CanvasNodeAction.sections(for: node("u", "hologram")) == [[.delete]])
    }

    @Test func takingANodeAwaySaysWhatItEnds() {
        #expect(CanvasNodeAction.delete.label(kind: "chat").title == "Remove and end chat…")
        #expect(CanvasNodeAction.delete.label(kind: "terminal").title == "Remove and end terminal…")
        #expect(CanvasNodeAction.delete.label(kind: "note").title == "Remove node")
    }

    @Test func aCopyLandsBesideItsNodeWithoutItsSessionAndJoinsTheGroupItStandsIn() throws {
        let group = node("g", "group", x: -100, y: -100, w: 1000, h: 1000).setting(
            "memberIds", .array([.string("c")]))
        let chat = node("c", "chat", x: 10, y: 20).setting("resume", .string("session")).setting(
            "provider", .string("claude"))
        let canvas: JSONValue = .object(["nodes": .array([group, chat, node("d", "design")])])
        let copied = try #require(CanvasEditing.duplicating(canvas, id: "c", copyID: "copy"))
        let copy = try #require(copied.list("nodes").last)
        #expect(copy.stableID == "copy")
        #expect(copy["x"] == .number(42))
        #expect(copy["y"] == .number(52))
        #expect(copy["resume"] == nil)
        #expect(copy["provider"] == .string("claude"))
        #expect(copied.list("nodes").first?.list("memberIds") == [.string("c"), .string("copy")])
        #expect(CanvasEditing.duplicating(canvas, id: "d", copyID: "none") == nil)
        let groupCopy = try #require(CanvasEditing.duplicating(canvas, id: "g", copyID: "frame"))
        #expect(groupCopy.list("nodes").last?.list("memberIds") == [])
        #expect(groupCopy.list("nodes").last?["membersListed"] == .bool(true))
    }

    @Test func aDraggedNodeSnapsToAnEdgeNearbyAndDrawsTheLineItShares() {
        let other = CGRect(x: 0, y: 0, width: 100, height: 100)
        let moved = CanvasEditing.aligning(
            CGRect(x: 205, y: 300, width: 100, height: 50), to: [CGRect(x: 200, y: 0, width: 100, height: 100), other],
            tolerance: 8)
        #expect(moved.frame.origin == CGPoint(x: 200, y: 300))
        #expect(moved.guides.contains(CanvasEditing.Guide(vertical: true, position: 200, start: 0, end: 350)))
        let far = CanvasEditing.aligning(CGRect(x: 500, y: 500, width: 10, height: 10), to: [other], tolerance: 8)
        #expect(far.frame == CGRect(x: 500, y: 500, width: 10, height: 10))
        #expect(far.guides.isEmpty)
    }

    @Test func aLineFromAPortKeepsItsSide() {
        let canvas: JSONValue = .object(["nodes": .array([node("a", "chat"), node("b", "note")])])
        let linked = CanvasEditing.linking(canvas, from: "b", to: "a", fromSide: "left") { "e" }
        #expect(linked.list("edges").first?["fromSide"] == .string("left"))
        #expect(linked.list("edges").first?["label"] == .string("context"))
    }

    @Test func aCanvasAsAListGroupsItsNodesAndSaysWhatEachDoes() {
        let canvas: JSONValue = .object([
            "nodes": .array([
                node("release", "group", x: 0, y: 0, w: 400, h: 400).setting(
                    "memberIds", .array([.string("notes")])),
                node("notes", "chat", x: 10, y: 40), node("queue", "chat", x: 600),
                node("ideas", "note", x: 600, y: 300),
                node("preview", "browser", x: 600, y: 600).setting("url", .string("http://localhost:5173")),
            ]),
            "edges": .array([
                .object(["id": .string("1"), "from": .string("ideas"), "to": .string("queue")]),
                .object([
                    "id": .string("2"), "from": .string("queue"), "to": .string("preview"), "role": .string("target"),
                ]),
            ]),
        ])
        let sections = CanvasNodeSections.sections(canvas)
        #expect(sections.map { $0.group?.stableID } == ["release", nil])
        #expect(sections.map { $0.nodes.map(\.stableID) } == [["notes"], ["queue", "ideas", "preview"]])
        let links = CanvasNodeSections.Links(canvas)
        let details = canvas.list("nodes").dropFirst(2).map {
            CanvasNodeSections.detail($0, links: links, request: nil, running: false)
        }
        #expect(details == ["Chat · reads IDEAS, works on PREVIEW", "Note", "Browser · localhost:5173"])
    }

    @Test func aColorTakesTheOldPaperOffANoteAndLeavesEveryOtherKeyAlone() throws {
        let old = node("n", "note").setting("color", .string("green")).setting("accent", .string("red"))
        let canvas: JSONValue = .object([
            "nodes": .array([old, node("t", "terminal"), node("u", "hologram").setting("accent", .string("red"))])
        ])
        let teal = CanvasEditing.coloring(canvas, id: "n", accent: "teal")
        let note = try #require(teal.list("nodes").first)
        #expect(note["accent"] == .string("teal"))
        #expect(note["color"] == nil)
        #expect(note["title"] == .string("N"))
        let none = try #require(CanvasEditing.coloring(canvas, id: "n", accent: nil).list("nodes").first)
        #expect(none["accent"] == nil)
        #expect(none["color"] == nil)
        let terminal = CanvasEditing.coloring(canvas, id: "t", accent: "violet").list("nodes")[1]
        #expect(terminal["accent"] == .string("violet"))
        // A name off the set takes the color off rather than writing what no client paints.
        #expect(CanvasEditing.coloring(canvas, id: "t", accent: "gray").list("nodes")[1]["accent"] == nil)
        // A kind this version does not know is written back as it was read.
        #expect(CanvasEditing.coloring(canvas, id: "u", accent: "teal").list("nodes")[2] == canvas.list("nodes")[2])
    }

    @Test func aColorKeepsTheStrengthTheDesktopGaveItAndNoneTakesItOff() {
        let bold = JSONValue.object([
            "nodes": .array([
                node("b", "chat").setting("accent", .string("blue")).setting("accentStrength", .string("bold"))
            ])
        ])
        let recolored = CanvasEditing.coloring(bold, id: "b", accent: "red").list("nodes")[0]
        #expect(recolored["accent"] == .string("red"))
        #expect(recolored["accentStrength"] == .string("bold"))
        #expect(CanvasEditing.coloring(bold, id: "b", accent: nil).list("nodes")[0]["accentStrength"] == nil)
    }

    @Test func aGroupFramesItsMembersOnTheGridWithRoomForItsTitle() throws {
        let canvas: JSONValue = .object([
            "nodes": .array([
                node("a", "chat", x: 10, y: 20), node("b", "note", x: 300, y: 100), node("g", "group", x: 2000),
            ])
        ])
        let grouped = try #require(CanvasEditing.grouping(canvas, ids: ["a", "b", "g"], groupID: "new"))
        let group = try #require(grouped.list("nodes").last)
        #expect(group.text("kind") == "group")
        #expect(group["x"] == .number(-24))
        #expect(group["y"] == .number(-48))
        #expect(group["w"] == .number(456))
        #expect(group["h"] == .number(264))
        #expect(CanvasEditing.grouping(canvas, ids: ["g"], groupID: "none") == nil)
        #expect(CanvasEditing.members(of: group, in: grouped).map(\.stableID) == ["a", "b"])
    }

    @Test func aGroupMadeInsideAGroupThatSpellsOutItsMembersTakesTheirPlaceThere() throws {
        let outer = node("outer", "group", x: -1000, y: -1000, w: 3000, h: 3000).setting(
            "memberIds", .array([.string("kept"), .string("other")]))
        let canvas: JSONValue = .object([
            "nodes": .array([outer, node("kept", "chat", x: 10, y: 20), node("other", "note", x: 900)])
        ])
        let grouped = try #require(CanvasEditing.grouping(canvas, ids: ["kept"], groupID: "inner"))
        let after = try #require(grouped.list("nodes").first)
        #expect(after.list("memberIds") == [.string("other"), .string("inner")])
        #expect(CanvasEditing.members(of: grouped.list("nodes").last!, in: grouped).map(\.stableID) == ["kept"])
    }

    @Test func aCollapsedGroupHoldsTheIdsItSpellsOut() {
        let group = node("g", "group", w: 10, h: 10).setting("collapsed", .bool(true)).setting(
            "memberIds", .array([.string("far"), .string("gone")]))
        let canvas: JSONValue = .object(["nodes": .array([group, node("far", "chat", x: 5000)])])
        #expect(CanvasEditing.members(of: group, in: canvas).map(\.stableID) == ["far"])
    }

    @Test func anOpenGroupThatSpellsOutItsMembersHoldsThoseAlone() {
        let group = node("g", "group", w: 1000, h: 1000).setting("memberIds", .array([.string("far")]))
        let canvas: JSONValue = .object([
            "nodes": .array([group, node("near", "chat", x: 10), node("far", "chat", x: 5000)])
        ])
        #expect(CanvasEditing.members(of: group, in: canvas).map(\.stableID) == ["far"])
    }

    @Test func anOpenGroupWithTheEmptyListA029PhoneWroteHoldsItsFrameAndOneEmptiedSinceHoldsNothing() {
        let older = node("g", "group", w: 1000, h: 1000).setting("memberIds", .array([]))
        let emptied = CanvasEditing.withMemberIds(node("g", "group", w: 1000, h: 1000), [])
        let canvas: JSONValue = .object(["nodes": .array([older, node("near", "chat", x: 10)])])
        #expect(CanvasEditing.members(of: older, in: canvas).map(\.stableID) == ["near"])
        #expect(CanvasEditing.members(of: emptied, in: canvas).isEmpty)
    }

    @Test func deletingANodeLeavesAGroupWithoutAListReadingItsFrame() {
        let open = node("g", "group", w: 1000, h: 1000)
        let canvas: JSONValue = .object([
            "nodes": .array([open, node("kept", "chat", x: 10), node("gone", "note", x: 5000)]), "edges": .array([]),
            "layouts": .array([]),
        ])
        let result = canvasWithoutNode(canvas, id: "gone")
        let group = result.list("nodes")[0]
        #expect(group["memberIds"] == nil)
        #expect(CanvasEditing.members(of: group, in: result).map(\.stableID) == ["kept"])
    }

    @Test func ofTwoOverlappingGroupsOnlyTheLargerHoldsTheOther() {
        let large = node("large", "group", w: 1000, h: 1000)
        let small = node("small", "group", x: 400, y: 400, w: 900, h: 900)
        let canvas: JSONValue = .object(["nodes": .array([large, small])])
        #expect(CanvasEditing.members(of: large, in: canvas).map(\.stableID) == ["small"])
        #expect(CanvasEditing.members(of: small, in: canvas).isEmpty)
    }

    /// An outer group that reads its frame, holding a group that spells out a chat far away, a text and a drawn line.
    private func nested(collapsed: Bool = false) -> JSONValue {
        var outer = node("outer", "group", w: 1000, h: 1000)
        if collapsed {
            outer = outer.setting("collapsed", .bool(true)).setting("h", .number(39)).setting(
                "expandedHeight", .number(1000)
            ).setting("memberIds", .array(["inner", "label", "arrow"].map(JSONValue.string)))
        }
        let inner = node("inner", "group", x: 100, y: 100, w: 300, h: 300).setting(
            "memberIds", .array([.string("far")]))
        return .object([
            "nodes": .array([outer, inner, node("far", "chat", x: 5000), node("beside", "note", x: 2000)]),
            "texts": .array([.object(["id": .string("label"), "x": .number(20), "y": .number(60)])]),
            "lines": .array([
                .object([
                    "id": .string("arrow"), "x": .number(500), "y": .number(500), "endX": .number(600),
                    "endY": .number(700),
                ])
            ]),
        ])
    }

    @Test func aCollapsedGroupHidesEverythingItWouldCarry() {
        #expect(CanvasEditing.hiddenIDs(in: nested(collapsed: true)) == ["inner", "far", "label", "arrow"])
        #expect(CanvasEditing.hiddenIDs(in: nested()).isEmpty)
    }

    @Test func movingAGroupTakesAlongWhatItCarriesAndResizingItDoesNot() {
        let canvas = nested()
        let moved = CanvasEditing.placing(canvas, id: "outer", at: CGRect(x: 50, y: -20, width: 1000, height: 1000))
        #expect(moved.list("nodes").map { $0.number("x") } == [50, 150, 5050, 2000])
        #expect(moved.list("nodes").map { $0.number("y") } == [-20, 80, -20, 0])
        #expect(moved.list("texts")[0].number("x") == 70)
        #expect(moved.list("lines")[0].number("x") == 550)
        #expect(moved.list("lines")[0].number("endY") == 680)

        let resized = CanvasEditing.placing(canvas, id: "outer", at: CGRect(x: 50, y: 0, width: 950, height: 1000))
        #expect(resized.list("nodes")[0].number("w") == 950)
        #expect(Array(resized.list("nodes").dropFirst()) == Array(canvas.list("nodes").dropFirst()))
        #expect(resized.list("texts") == canvas.list("texts"))
        #expect(CanvasEditing.carried(by: "far", in: canvas).isEmpty)
    }

    @Test func onlyANodeAPersonNamedIsMarkedAsTheirs() {
        let unnamed = newCanvasNode(kind: "chat", title: "Claude", after: [])
        #expect(unnamed.text("title") == "Claude")
        #expect(unnamed["titleSource"] == nil)
        #expect(newCanvasNode(kind: "chat", title: "Review", named: true, after: [])["titleSource"] == .string("user"))
    }

    @Test func aContextLinkIntoAnAgentIsLabeledAndRunsBothWaysBetweenAgents() {
        var ids = ["one", "two", "three"].makeIterator()
        let canvas: JSONValue = .object([
            "nodes": .array([node("note", "note"), node("chat", "chat"), node("term", "terminal")]),
            "edges": .array([]),
        ])
        let fromNote = CanvasEditing.linking(canvas, from: "note", to: "chat") { ids.next()! }
        #expect(fromNote.list("edges").count == 1)
        #expect(fromNote.list("edges")[0]["label"] == .string("context"))

        let agents = CanvasEditing.linking(fromNote, from: "chat", to: "term") { ids.next()! }
        let pairs = agents.list("edges").map { "\($0.text("from"))>\($0.text("to"))" }
        #expect(pairs == ["note>chat", "chat>term", "term>chat"])

        let again = CanvasEditing.linking(agents, from: "note", to: "chat") { "unused" }
        #expect(again == agents)
        let stored = try! ProjectWire.view(fromNote.setting("id", .string("canvas")).setting("kind", .string("canvas")))
            .decoded(as: StoredCanvasView.self)
        let nodes = Dictionary(uniqueKeysWithValues: stored.nodes.map { ($0.id, $0) })
        #expect(CanvasEditing.isContext(stored.edges[0], nodes: nodes))
        let intoNote = StoredCanvasViewEdgesItem(id: "back", from: "chat", to: "note")
        #expect(!CanvasEditing.isContext(intoNote, nodes: nodes))
    }

    @Test func openAsViewKeepsTheSessionsIdAndWhatItRunsWith() {
        let future: JSONValue = .object(["nested": .array([.number(7), .string("kept")])])
        let chat = node("chat-1", "chat").setting("provider", .string("claude")).setting("cwd", .string("app"))
            .setting("futureSession", future).setting("machine", .string("live-machine"))
        let view = CanvasEditing.view(for: chat)
        #expect(view.stableID == "chat-1")
        #expect(view["node"]?["provider"] == .string("claude"))
        #expect(view["node"]?["cwd"] == .string("app"))
        #expect(view["node"]?["futureSession"] == future)
        #expect(view["node"]?["machine"] == nil)
        let bold = { (node: JSONValue) in
            node.setting("accent", .string("blue")).setting("accentStrength", .string("bold"))
        }
        #expect(CanvasEditing.view(for: bold(chat))["node"]?["accentStrength"] == .string("bold"))
        let reference: JSONValue = .object(["platform": .string("ios"), "name": .string("iPhone 17")])
        let device = CanvasEditing.view(
            for: bold(node("dev", "device")).setting("device", reference).setting("futureDevice", future))
        // No strength without the color it belongs to, which such a view does not keep.
        #expect(device["accentStrength"] == nil)
        #expect(device["device"] == reference)
        #expect(device["node"] == nil)
        #expect(device["futureDevice"] == future)
        let browser = CanvasEditing.view(
            for: node("browser", "browser").setting("url", .string("http://127.0.0.1:5173/"))
                .setting("browserOwner", .string("owner-machine")).setting("futureBrowser", future))
        #expect(browser["browserOwner"] == .string("owner-machine"))
        #expect(browser["url"] == .string("http://127.0.0.1:5173/"))
        #expect(browser["futureBrowser"] == future)
    }
}
