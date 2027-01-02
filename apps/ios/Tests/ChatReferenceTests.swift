import Foundation
import RuimtePulsar
import XCTest

@testable import Ruimte

/// Holds the iPhone to `Fixtures/view-references.json`, which the desktop's referables test and the daemon's note test
/// read too: the same offer, and the same `chat.send` for the same picks, so the agent gets the same note.
@MainActor final class ChatReferenceTests: XCTestCase {
    private struct Fixture: Decodable {
        struct Item: Decodable {
            let id: String
            let name: String
            let kind: String
            let group: String
            let detail: String?
            let trail: [Step]?
            let searchOnly: Bool?
        }

        struct Step: Decodable {
            let id: String
            let name: String
            let kind: String
        }

        struct Pick: Decodable {
            let typed: String
            let id: String
        }

        struct Send: Decodable {
            let text: String
            let chats: [String]
            let references: [String]
            let names: [String: String]
        }

        let chatId: String
        let views: [JSONValue]
        let referables: [Item]
        let picks: [Pick]
        let send: Send
    }

    private var root: URL!

    override func setUp() async throws {
        root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    }

    override func tearDown() async throws {
        try? FileManager.default.removeItem(at: root)
    }

    private func fixture() throws -> Fixture {
        let url = try XCTUnwrap(Bundle(for: Self.self).url(forResource: "view-references", withExtension: "json"))
        return try JSONDecoder().decode(Fixture.self, from: Data(contentsOf: url))
    }

    func testTheOfferIsTheDesktopsGroupsOrderExclusionsAndNames() throws {
        let fixture = try fixture()
        let offered = ChatReferables.project(views: ProjectWire.stored(fixture.views), chatID: fixture.chatId)
        XCTAssertEqual(offered.map(\.id), fixture.referables.map(\.id))
        XCTAssertEqual(offered.map(\.name), fixture.referables.map(\.name))
        XCTAssertEqual(offered.map(\.kind), fixture.referables.map(\.kind))
        XCTAssertEqual(offered.map { $0.group == .canvas ? "canvas" : "views" }, fixture.referables.map(\.group))
        XCTAssertEqual(offered.map(\.detail), fixture.referables.map(\.detail))
        XCTAssertEqual(
            offered.map { $0.trail.map { "\($0.kind) \($0.id) \($0.name)" } },
            fixture.referables.map { ($0.trail ?? []).map { "\($0.kind) \($0.id) \($0.name)" } })
        XCTAssertEqual(offered.map(\.searchOnly), fixture.referables.map { $0.searchOnly ?? false })
    }

    func testANodeOfAnotherCanvasShowsUnderThatCanvasOnlyOnceAPersonSearches() throws {
        let fixture = try fixture()
        let items = ChatReferables.project(views: ProjectWire.stored(fixture.views), chatID: fixture.chatId)
        func shown(_ query: String, exclude: [String] = []) -> [String] {
            ChatReferables.suggestions(items, chatsOnly: false, query: query, exclude: exclude).map(\.id)
        }
        XCTAssertEqual(shown(""), fixture.referables.filter { $0.searchOnly != true }.map(\.id))
        XCTAssertEqual(shown("research"), ["research", "archive", "old-research"])
        XCTAssertEqual(shown("research", exclude: ["research"]), ["archive", "old-research"])
        XCTAssertEqual(shown("lighter"), ["archive", "flyer", "flyer-later"])
    }

    func testAChipOfANodeOnAnotherCanvasNamesThatCanvas() throws {
        let fixture = try fixture()
        let items = ChatReferables.project(views: ProjectWire.stored(fixture.views), chatID: fixture.chatId)
        let chips = ChatComposerChips(referables: items)
        func label(_ id: String, spelled: String) -> String {
            let look = chips.look(ChatDraftToken(range: NSRange(), value: id, kind: "#"), spelled: spelled)
            return look.lead + look.label
        }
        XCTAssertEqual(label("research", spelled: "#Research"), "Research")
        XCTAssertEqual(label("old-research", spelled: "#Research 2"), "Archive › Research 2")
        let sent = ChatReferenceChip.look(
            "old-research", chat: false, lookup: ChatReferenceLookup(items: items, known: true))
        XCTAssertEqual(sent.trail.map(\.name), ["Archive"])
    }

    func testAPickedViewKeepsItsTitleInTheDraftAndATwinGetsANumber() {
        let picked = [
            ChatDraftReference(id: "a", title: "Research"), ChatDraftReference(id: "b", title: "Research 2"),
        ]
        XCTAssertEqual(ChatDraftSyntax.title(of: "a", named: "Renamed", beside: picked), "Research")
        XCTAssertEqual(ChatDraftSyntax.title(of: "c", named: "Research", beside: picked), "Research 3")
        XCTAssertEqual(ChatDraftSyntax.title(of: "c", named: "Other", beside: picked), "Other")
    }

    func testAPickThatHasAChipAlreadyKeepsItsTitle() {
        let text = "#Archive has notes, check #Arc"
        XCTAssertEqual(
            ChatDraftSyntax.title(
                of: "archive", named: "Archive", beside: [ChatDraftReference(id: "archive", title: "Archive")],
                in: text, at: NSRange(location: (text as NSString).length, length: 0)), "Archive")
    }

    func testAPickWhoseNameHoldsCodeEndsTheSearchForANumber() {
        XCTAssertEqual(
            ChatDraftSyntax.title(
                of: "client", named: "API `client`", beside: [ChatDraftReference(id: "api", title: "API")],
                in: "#API", at: NSRange(location: 4, length: 0)), "API `client`")
    }

    func testANumberIsFreeOnlyWhereThePickReadsAsItsOwnChip() {
        func title(_ text: String, beside picked: [ChatDraftReference], mentions: [String] = []) -> String {
            ChatDraftSyntax.title(
                of: "new", named: "Research", beside: picked, in: text,
                at: NSRange(location: (text as NSString).length, length: 0), mentions: mentions)
        }
        let old = ChatDraftReference(id: "old", title: "Research")
        let series = (2...20).map { "#Research \($0)" }.joined(separator: ", ")
        XCTAssertEqual(title("#Research, \(series) and #Res", beside: [old]), "Research 21")
        let task = ChatDraftReference(id: "task", title: "Task #Research 2")
        XCTAssertEqual(title("#Research #Task #Res", beside: [old, task]), "Research 3")
        // A file may go by the id of a view.
        XCTAssertEqual(title("@new #Research 2 options, #Res", beside: [old], mentions: ["new"]), "Research 3")
    }

    func testAPickWhereNoChipCanStandLeavesTheOthersAsTheyAre() {
        let old = ChatDraftReference(id: "old", title: "Research")
        for text in ["#Research 2 options\n~~~\n", "#Research 2 options for #Task "] {
            let title = ChatDraftSyntax.title(
                of: "new", named: "Research", beside: [old, ChatDraftReference(id: "task", title: "Task #Research")],
                in: text, at: NSRange(location: (text as NSString).length, length: 0))
            let placed = ChatDraftSyntax.insertion(
                text: text, selection: NSRange(location: (text as NSString).length, length: 0), kind: "#", value: title)
            let references = [
                old, ChatDraftReference(id: "task", title: "Task #Research"),
                ChatDraftReference(id: "new", title: title),
            ]
            XCTAssertEqual(ChatDraftSyntax.presentReferences(in: placed.text, references: references).first, "old")
        }
    }

    func testAPickReadsOnlyTheWordsAPersonWrote() {
        let question = "~~~\nSee #Research"
        let quotes = [ChatQuote(from: 0, to: (question as NSString).length)]
        func title(_ answer: String, beside picked: [ChatDraftReference], mentions: [String] = []) -> String {
            let text = question + "\n" + answer
            return ChatDraftSyntax.title(
                of: "new", named: "Research", beside: picked, in: text,
                at: NSRange(location: (text as NSString).length, length: 0), mentions: mentions, outside: quotes)
        }
        XCTAssertEqual(title("#Res", beside: []), "Research")
        XCTAssertEqual(
            title("#Research 2 options with #Res", beside: [ChatDraftReference(id: "old", title: "Research")]),
            "Research 3")
        XCTAssertEqual(title("@notes #Research.md #Res", beside: [], mentions: ["notes #Research.md"]), "Research")
    }

    func testAReferenceWearsTheMarkItsSidebarRowWears() throws {
        let json = """
            [
                {"kind": "canvas", "id": "canvas", "name": "Canvas", "nodes": [
                    {"id": "chat-lead", "kind": "chat", "title": "Lead"},
                    {"id": "node-sketch", "kind": "drawing", "title": "Sketch", "viewId": "drawing-sketch"}
                ]},
                {"kind": "drawing", "id": "drawing-sketch", "name": "Sketch", "icon": {"kind": "lucide", "value": "brain"}},
                {"kind": "chat", "id": "chat-plan", "name": "Plan"}
            ]
            """
        let views = try JSONDecoder().decode([JSONValue].self, from: Data(json.utf8))
        let offered = ChatReferables.project(views: ProjectWire.stored(views), chatID: "chat-lead")
        XCTAssertEqual(offered.map(\.id), ["drawing-sketch", "canvas", "chat-plan"])
        XCTAssertEqual(offered.map(\.mark), ["brain", "frame", "message-square"])
        let lookup = ChatReferenceLookup(items: offered, known: true)
        XCTAssertEqual(ChatReferenceChip.look("drawing-sketch", chat: false, lookup: lookup).icon, "brain")
    }

    func testAReferenceToAViewWithAnImageCarriesItWithItsMachineProjectAndSymbol() throws {
        let digest = String(repeating: "a", count: 64)
        let image = #"{"light": {"digest": "\#(digest)", "ext": "png"}}"#
        let json = """
            [
                {"kind": "canvas", "id": "canvas", "name": "Canvas", "nodes": [
                    {"id": "chat-lead", "kind": "chat", "title": "Lead"},
                    {"id": "node-sketch", "kind": "drawing", "title": "Sketch", "viewId": "drawing-sketch"},
                    {"id": "node-term", "kind": "terminal", "title": "Shell"}
                ]},
                {"kind": "drawing", "id": "drawing-sketch", "name": "Sketch", "icon": {"kind": "lucide", "value": "brain"},
                 "iconImage": \(image)},
                {"kind": "chat", "id": "chat-plan", "name": "Plan", "icon": {"kind": "lucide", "value": "rocket"},
                 "iconImage": \(image)}
            ]
            """
        let views = ProjectWire.stored(try JSONDecoder().decode([JSONValue].self, from: Data(json.utf8)))
        let place = ViewArtworkPlace(machineID: "mac", projectID: "app")
        let offered = ChatReferables.project(views: views, chatID: "chat-lead", place: place)
        let expected = ViewImage(light: .init(digest: digest, ext: "png"), dark: nil)
        let byID = Dictionary(uniqueKeysWithValues: offered.map { ($0.id, $0) })
        XCTAssertEqual(
            byID["chat-plan"]?.artwork,
            ViewArtworkReference(machineID: "mac", projectID: "app", viewID: "chat-plan", image: expected))
        // A node standing for a drawing wears the drawing's image, as it wears its symbol.
        XCTAssertEqual(byID["drawing-sketch"]?.artwork?.viewID, "drawing-sketch")
        XCTAssertNil(byID["node-term"]?.artwork)
        XCTAssertNil(byID["canvas"]?.artwork)
        // The symbol stays the mark under it, for while the image loads or when it cannot.
        XCTAssertEqual(byID["chat-plan"]?.mark, "rocket")
        let look = ChatReferenceChip.look(
            "chat-plan", chat: false, lookup: ChatReferenceLookup(items: offered, known: true))
        XCTAssertEqual(look.icon, "rocket")
        XCTAssertEqual(look.artwork, byID["chat-plan"]?.artwork)
        XCTAssertTrue(ChatReferables.project(views: views, chatID: "chat-lead").allSatisfy { $0.artwork == nil })
    }

    func testAMessageOfAnExternalMCPClientWearsAPlugAndIsNotGone() {
        let lookup = ChatReferenceLookup(items: [], known: true)
        let look = ChatReferenceChip.look("external-cred-1", chat: false, lookup: lookup, lastName: "MCP · claude.ai")
        XCTAssertEqual(look.icon, "plug")
        XCTAssertEqual(look.title, "MCP · claude.ai")
        XCTAssertFalse(look.gone)
    }

    func testAReferenceSentFromTheIPhoneCarriesWhatTheDesktopSends() async throws {
        let fixture = try fixture()
        let client = ScriptedMachine()
        let model = ChatModel(client: client, chatID: fixture.chatId, machineID: "machine", draftRoot: root)
        model.connected = true
        model.referenceSource = ChatReferenceSource(
            items: { ChatReferables.project(views: ProjectWire.stored(fixture.views), chatID: fixture.chatId) },
            viewReferences: { true })
        for pick in fixture.picks {
            model.draft += pick.typed
            model.composition.selection = NSRange(location: (model.draft as NSString).length, length: 0)
            let query = try XCTUnwrap(model.draftQuery)
            XCTAssertEqual(query.kind, "#")
            await model.search(query.kind, query: query.text)
            let suggestion = try XCTUnwrap(model.suggestions.first { $0.value == pick.id })
            model.chooseSuggestion(suggestion)
        }
        await model.send()
        let payload = try XCTUnwrap(client.sent.first { $0.type == .chatSend }?.payload)
        XCTAssertEqual(payload.text("text").trimmingCharacters(in: .whitespaces), fixture.send.text)
        XCTAssertEqual(payload.list("chats").compactMap(\.stringValue), fixture.send.chats)
        XCTAssertEqual(payload.list("references").compactMap(\.stringValue), fixture.send.references)
        XCTAssertEqual(payload["referenceNames"], .object(fixture.send.names.mapValues(JSONValue.string)))
        await model.composition.flush()
    }

    func testASecondPickNeverTakesTheWordsBehindTheFirstOrTheOtherWayAround() async throws {
        let fixture = try fixture()
        let client = ScriptedMachine()
        let model = ChatModel(client: client, chatID: fixture.chatId, machineID: "machine", draftRoot: root)
        model.connected = true
        model.referenceSource = ChatReferenceSource(
            items: { ChatReferables.project(views: ProjectWire.stored(fixture.views), chatID: fixture.chatId) },
            viewReferences: { true })
        func pick(_ id: String, at location: Int) async throws {
            model.composition.selection = NSRange(location: location, length: 0)
            await model.search("#", query: "Research")
            model.chooseSuggestion(try XCTUnwrap(model.suggestions.first { $0.value == id }))
        }
        func sent() async throws -> JSONValue {
            await model.send()
            return try XCTUnwrap(client.sent.last { $0.type == .chatSend }?.payload)
        }

        // The number of the second pick stands in the text already, behind the first.
        try await pick("research", at: 0)
        model.draft += "2 options with #Res"
        try await pick("old-research", at: (model.draft as NSString).length)
        let behind = try await sent()
        XCTAssertEqual(
            behind.text("text").trimmingCharacters(in: .whitespaces), "#Research 2 options with #Research 3")
        XCTAssertEqual(behind.list("references").compactMap(\.stringValue), ["research", "old-research"])
        XCTAssertEqual(
            behind["referenceNames"],
            .object(["research": .string("Research"), "old-research": .string("Research 3")]))

        // The first goes and comes back in front of words that would make it read as the second.
        try await pick("research", at: 0)
        try await pick("old-research", at: (model.draft as NSString).length)
        model.draft = "2 options with #Research 2"
        try await pick("research", at: 0)
        let front = try await sent()
        XCTAssertEqual(
            front.text("text").trimmingCharacters(in: .whitespaces), "#Research 3 2 options with #Research 2")
        XCTAssertEqual(front.list("references").compactMap(\.stringValue), ["research", "old-research"])
        await model.composition.flush()
    }

    func testANodeNamedLikeItsCanvasKeepsItsPlaceWhenThereAreTooMany() {
        let canvas = ChatReferenceStep(id: "canvas", name: "API", kind: "canvas")
        func node(_ id: String, _ name: String, on parent: ChatReferenceStep = canvas) -> ChatReferable {
            ChatReferable(id: id, name: name, kind: "note", group: .views, trail: [parent], searchOnly: true)
        }
        let items =
            [ChatReferable(id: "canvas", name: "API", kind: "canvas", group: .views)]
            + (1...30).map { node("note-\($0)", "Note \($0)") } + [node("api", "API")]
            + [
                ChatReferable(id: "ideas", name: "Ideas", kind: "canvas", group: .views),
                node("keys", "API keys", on: ChatReferenceStep(id: "ideas", name: "Ideas", kind: "canvas")),
            ]
        XCTAssertEqual(
            ChatReferables.suggestions(items, chatsOnly: false, query: "api", exclude: [], limit: 6).map(\.id),
            ["canvas", "note-1", "note-2", "api", "ideas", "keys"])
        // A node never stands without its canvas, so one that no longer fits with it leaves its place to another.
        XCTAssertEqual(
            ChatReferables.suggestions(items, chatsOnly: false, query: "api", exclude: [], limit: 3).map(\.id),
            ["canvas", "note-1", "api"])
    }

    private func artifacts() throws -> [ArtifactSummary] {
        try [OutputWire.summary("a1", title: "Weekly report"), OutputWire.summary("a2", title: "Screens")].map {
            try $0.decoded(as: ArtifactSummary.self)
        }
    }

    func testOutputIsOfferedUnderItsOwnHeadingAndSentAtItsLatestVersion() async throws {
        let output = ChatReferables.output(try artifacts())
        let version = try artifacts()[0].latest.versionId
        let items =
            output + [
                ChatReferable(id: "sketch", name: "Sketch", kind: "drawing", group: .views),
                ChatReferable(
                    id: "far", name: "Far", kind: "drawing", group: .views,
                    section: ChatReferenceSection(id: "other", name: "Other")),
            ]
        XCTAssertEqual(
            ChatReferables.suggestions(items, chatsOnly: false, query: "", exclude: []).map(\.name),
            ["Sketch", "Weekly report", "Screens", "Far"])
        XCTAssertTrue(ChatReferables.suggestions(output, chatsOnly: true, query: "", exclude: []).isEmpty)

        let client = ScriptedMachine()
        let model = ChatModel(client: client, chatID: "chat", machineID: "machine", draftRoot: root)
        model.connected = true
        model.referenceSource = ChatReferenceSource(items: { items }, viewReferences: { true })
        await model.search("#", query: "week")
        let suggestion = try XCTUnwrap(model.suggestions.first)
        XCTAssertEqual(ChatPickerGroup.groups(model.suggestions).map(\.title), ["Output"])
        XCTAssertEqual(suggestion.icon, "package")
        model.chooseSuggestion(suggestion)
        XCTAssertEqual(model.composition.tokens.map(\.value), ["artifact:a1:\(version)"])
        await model.send()
        let payload = try XCTUnwrap(client.sent.first { $0.type == .chatSend }?.payload)
        XCTAssertEqual(payload.text("text").trimmingCharacters(in: .whitespaces), "#Weekly report")
        XCTAssertEqual(payload.list("references"), [.string("artifact:a1:\(version)")])
        await model.composition.flush()
    }

    func testAMessageShowsAnArtifactAlsoAtAnEarlierVersionAndOpensThatOne() throws {
        let artifacts = try artifacts()
        let latest = artifacts[0].latest.versionId
        let lookup = ChatReferenceLookup(items: ChatReferables.output(artifacts), known: true, knowsOutput: true)
        let earlier = ChatReferenceChip.look("artifact:a1:v0", chat: false, lookup: lookup, lastName: "Old name")
        XCTAssertEqual(earlier.title, "Weekly report")
        XCTAssertEqual(earlier.icon, "package")
        XCTAssertTrue(ChatReferenceChip.look("artifact:gone:v0", chat: false, lookup: lookup).gone)
        XCTAssertEqual(
            ChatReferables.outputDestination("artifact:a1:v0", artifacts: artifacts),
            ChatOutputOpen(artifactID: "a1", title: "Weekly report", versionID: "v0"))
        XCTAssertNil(ChatReferables.outputDestination("artifact:a1:\(latest)", artifacts: artifacts)?.versionID)
        XCTAssertNil(ChatReferables.outputDestination("sketch", artifacts: artifacts))
    }

    func testAnArtifactIsNotCalledGoneBeforeTheMachineListedItsOutput() {
        let look = ChatReferenceChip.look(
            "artifact:a1:v1", chat: false, lookup: ChatReferenceLookup(known: true), lastName: "Weekly report")
        XCTAssertFalse(look.gone)
        XCTAssertEqual(look.title, "Weekly report")
    }

    func testAMachineWithoutViewReferencesIsOfferedChatsAndSentNoReferences() async throws {
        let fixture = try fixture()
        let client = ScriptedMachine()
        let model = ChatModel(client: client, chatID: fixture.chatId, machineID: "machine", draftRoot: root)
        model.connected = true
        model.referenceSource = ChatReferenceSource(
            items: { ChatReferables.project(views: ProjectWire.stored(fixture.views), chatID: fixture.chatId) },
            viewReferences: { false })
        await model.search("#", query: "")
        XCTAssertEqual(Set(model.suggestions.compactMap(\.referable?.kind)), ["chat"])
        model.draft = "Ask #Release notes and #Research"
        model.composition.chats = [ChatDraftReference(id: "standalone", title: "Release notes")]
        model.composition.references = [ChatDraftReference(id: "research", title: "Research")]
        await model.send()
        let payload = try XCTUnwrap(client.sent.first { $0.type == .chatSend }?.payload)
        XCTAssertEqual(payload.list("chats").compactMap(\.stringValue), ["standalone"])
        XCTAssertNil(payload["references"])
        await model.composition.flush()
    }

    private let grok = ProviderWire.provider(
        "grok", name: "Grok", models: [ProviderWire.model("grok-4", name: "Grok 4")]
    ).providerInfo

    func testModelSuggestionsStayWhenTheFileSearchFails() async throws {
        let machine = ScriptedMachine()
        machine.refusals[.fsSearch] = "not-readable"
        let model = ChatModel(client: machine, chatID: "chat", draftRoot: root)
        model.providers = [grok]
        await model.search("@", query: "Grok")
        XCTAssertEqual(model.suggestions.map(\.title), ["Grok 4"])
        XCTAssertNotNil(model.searchProblem)
        await model.composition.flush()
    }

    func testFilesFollowTheModelsWhenTheFileSearchAnswers() async throws {
        let machine = ScriptedMachine([
            .fsSearch: { _ in .object(["files": .array([.string("docs/grok.md")]), "truncated": .bool(false)]) }
        ])
        let model = ChatModel(client: machine, chatID: "chat", draftRoot: root)
        model.providers = [grok]
        await model.search("@", query: "Grok")
        XCTAssertEqual(model.suggestions.map(\.title), ["Grok 4", "grok.md"])
        XCTAssertNil(model.searchProblem)
        await model.composition.flush()
    }

    func testAHashOpensThePickerOnlyBeforeALetterAndNeverOverAChip() {
        func query(_ text: String) -> ChatDraftQuery? {
            ChatDraftSyntax.query(in: text, selection: NSRange(location: (text as NSString).length, length: 0))
        }
        XCTAssertEqual(query("See #Sk")?.kind, "#")
        XCTAssertNil(query("# Heading"))
        XCTAssertNil(query("Issue #123"))
        XCTAssertNil(query("See #Admin?"))
        XCTAssertNil(query("color#fff"))
        let model = ChatModel(client: ScriptedMachine(), chatID: "asker", machineID: "machine", draftRoot: root)
        model.referenceSource = ChatReferenceSource(
            items: { [ChatReferable(id: "sketch", name: "Sketch", kind: "drawing", group: .views)] },
            viewReferences: { true })
        model.composition.references = [ChatDraftReference(id: "sketch", title: "Sketch")]
        model.draft = "See #Sketch"
        model.composition.selection = NSRange(location: (model.draft as NSString).length, length: 0)
        XCTAssertNil(model.draftQuery)
    }

    func testTheThreadNamesWhatAPersonPointedAtOldestFirst() {
        let items: [ChatItem] = [
            .user(ChatUserItem(id: "u2", createdAt: 2, turnId: "t2", text: "b", references: ["n1", "v1"])),
            .user(ChatUserItem(id: "u1", createdAt: 1, turnId: "t1", text: "a", chats: ["c1"], references: ["n1"])),
        ]
        XCTAssertEqual(ChatReferables.referenced(items).map(\.id), ["c1", "n1", "n1", "v1"])
    }

    func testAChipOpensItsViewItsNodeOnItsCanvasOrTheCanvasOfAText() throws {
        let views = ProjectWire.stored(try fixture().views)
        XCTAssertEqual(ChatReferables.destination("sketch", views: views)?.viewID, "sketch")
        XCTAssertEqual(ChatReferables.destination("research", views: views)?.viewID, "main")
        XCTAssertEqual(ChatReferables.destination("research", views: views)?.nodeID, "research")
        XCTAssertEqual(ChatReferables.destination("label", views: views)?.nodeID, "main")
        XCTAssertNil(ChatReferables.destination("gone", views: views))
        let url = try XCTUnwrap(ChatReferables.url("research"))
        XCTAssertEqual(ChatReferables.id(from: url), "research")
    }
}

final class ChatReferenceTrailTests: XCTestCase {
    private let canvas: JSONValue = .object([
        "kind": .string("canvas"), "id": .string("board"), "name": .string("Board"),
        "nodes": .array([
            .object(["kind": .string("terminal"), "id": .string("runner"), "title": .string("Runner")])
        ]),
    ])

    func testAChatViewReachesANodeThroughItsCanvas() {
        let chat: JSONValue = .object(["kind": .string("chat"), "id": .string("lead"), "name": .string("Lead")])
        let items = ChatReferables.project(views: ProjectWire.stored([chat, canvas]), chatID: "lead")
        XCTAssertEqual(items.map(\.id), ["board", "runner"])
        XCTAssertEqual(items[1].trail.map(\.name), ["Board"])
    }

    static let designs = """
        [
            {"kind": "canvas", "id": "board", "name": "Board", "nodes": [
                {"id": "chat-here", "kind": "chat", "title": "Lead"},
                {"id": "site", "kind": "design", "title": "Site", "chats": [{"id": "site-later", "name": "Second pass"}]},
                {"id": "research", "kind": "note", "title": "Research"}
            ]},
            {"kind": "design", "id": "desktop", "name": "Desktop", "path": "desktop", "node": {}, "chats": [
                {"id": "later", "name": "Darker", "node": {}}, {"id": "latest", "name": "Lighter", "node": {}}
            ]},
            {"kind": "chat", "id": "lead", "name": "Lead", "node": {}}
        ]
        """

    /// Each row as its id behind a dot for every row it stands under.
    private func menu(_ chatID: String, query: String = "", exclude: [String] = []) throws -> [String] {
        let views = ProjectWire.stored(try JSONDecoder().decode([JSONValue].self, from: Data(Self.designs.utf8)))
        let shown = ChatReferables.suggestions(
            ChatReferables.project(views: views, chatID: chatID), chatsOnly: false, query: query, exclude: exclude)
        return shown.map { String(repeating: ".", count: ChatReferables.depth($0, in: shown)) + $0.id }
    }

    func testTheLaterChatsOfADesignStandUnderIt() throws {
        XCTAssertEqual(
            try menu("lead"),
            ["board", ".chat-here", ".site", "..site-later", ".research", "desktop", ".later", ".latest"])
        XCTAssertEqual(
            try menu("chat-here"),
            ["site", ".site-later", "research", "board", "desktop", ".later", ".latest", "lead"])
    }

    func testAChipOfALaterChatOpensItsDesign() throws {
        let views = ProjectWire.stored(try JSONDecoder().decode([JSONValue].self, from: Data(Self.designs.utf8)))
        XCTAssertEqual(ChatReferables.destination("later", views: views)?.nodeID, "desktop")
        XCTAssertEqual(ChatReferables.destination("site-later", views: views)?.viewID, "board")
        XCTAssertEqual(ChatReferables.destination("site-later", views: views)?.nodeID, "site")
    }

    func testADesignThatAsksIsLeftOutAndIndentsNothing() throws {
        XCTAssertEqual(
            try menu("desktop"),
            ["board", ".chat-here", ".site", "..site-later", ".research", "later", "latest", "lead"])
        XCTAssertEqual(
            try menu("site"),
            ["chat-here", "site-later", "research", "board", "desktop", ".later", ".latest", "lead"])
        XCTAssertEqual(
            try menu("site-later"), ["chat-here", "site", "research", "board", "desktop", ".later", ".latest", "lead"])
    }

    func testADesignStaysAboveAChatThatMatchesAlone() throws {
        XCTAssertEqual(try menu("lead", query: "darker"), ["desktop", ".later"])
        XCTAssertEqual(try menu("lead", query: "second"), ["board", ".site", "..site-later"])
        XCTAssertEqual(try menu("lead", query: "darker", exclude: ["desktop"]), ["desktop", ".later"])
    }

    func testThePickerSheetIndentsAChatUnderItsDesign() throws {
        let views = ProjectWire.stored(try JSONDecoder().decode([JSONValue].self, from: Data(Self.designs.utf8)))
        let suggestions = ChatReferables.project(views: views, chatID: "lead").map {
            ChatSuggestion(kind: "#", value: $0.id, title: $0.name, detail: "", referable: $0)
        }
        let groups = ChatPickerGroup.groups(suggestions)
        XCTAssertEqual(groups.map(\.title), [String(localized: "Views"), "Board", String(localized: "Views")])
        XCTAssertEqual(groups.map { group in group.items.map(group.depth) }, [[0], [1, 1, 2, 1], [0, 1, 1]])
    }

    func testAnotherProjectComesBehindTheChatsOwn() {
        let reached: JSONValue = .object([
            "project": .object(["projectId": .string("other"), "name": .string("Other")]),
            "items": .array([.object(["id": .string("note"), "name": .string("Note"), "kind": .string("note")])]),
        ])
        let own = [ChatReferable(id: "board", name: "Board", kind: "canvas", group: .views)]
        let items = ChatReferables.withReached(own, ownID: "mine", ownName: "Mine", reached: [reached])
        XCTAssertEqual(items.map(\.section?.id), ["mine", "other"])
        XCTAssertEqual(items[1].trail.map(\.name), ["Other"])
        XCTAssertEqual(ChatReferables.withReached(own, ownID: "mine", ownName: "Mine", reached: []), own)
    }
}
