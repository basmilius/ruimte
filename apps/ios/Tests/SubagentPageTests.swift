import RuimtePulsar
import RuimteShared
import RuimteTransport
import SwiftUI
import UIKit
import XCTest

@testable import Ruimte

/// The conversation of a sub-agent as a person sees it in place of the chat.
@MainActor final class SubagentPageTests: XCTestCase {
    private var windows: [UIWindow] = []

    override func setUp() async throws {
        try NativePresentationProbe.enableAccessibility()
    }

    override func tearDown() async throws {
        windows.forEach { $0.close() }
        windows = []
    }

    private func show<Content: View>(_ content: Content) async -> UIWindow {
        let window = UIWindow.showing(
            UIHostingController(rootView: content), size: CGSize(width: 402, height: 874))
        windows.append(window)
        _ = NativePresentationProbe.labels(in: window)
        await displayFrames(20)
        return window
    }

    private func labels(_ window: UIWindow) async -> [String] {
        await displayFrames(10)
        return NativePresentationProbe.labels(in: window)
    }

    private func press(_ label: String, in window: UIWindow) async -> Bool {
        for _ in 0..<60 {
            await displayFrames()
            for element in NativePresentationProbe.elements(in: window)
            where element.accessibilityLabel == label {
                // A button of the toolbar is a control that does not activate this way.
                if let control = element as? UIControl {
                    control.sendActions(for: .touchUpInside)
                    return true
                }
                if element.accessibilityActivate() { return true }
            }
        }
        return false
    }

    private func reply(_ id: String, _ text: String, extra: [String: JSONValue] = [:]) -> JSONValue {
        ChatWire.item(
            ["id": .string(id), "kind": .string("assistant"), "text": .string(text)].merging(extra) { $1 })
    }

    private func page(_ items: [JSONValue], cursor: String? = nil, chat: String? = nil) -> JSONValue {
        var fields: [String: JSONValue] = [
            "items": .array(items), "history": .object(["cursor": cursor.map(JSONValue.string) ?? .null]),
            "source": .string("claude-transcript"), "live": .bool(false),
        ]
        if let chat {
            fields["context"] = .object([
                "provider": .string("codex"), "cwd": .string("/tree"), "chatId": .string(chat),
            ])
        }
        return .object(fields)
    }

    private func runningAgent() -> JSONValue {
        ChatWire.item([
            "id": .string("one"), "kind": .string("subagent"), "toolUseId": .string("use"),
            "description": .string("Find loops"),
        ])
    }

    private let crumb = SubagentCrumb(toolUseID: "use", description: "Find loops")

    func testEarlierMessagesThatDidNotLoadAreAskedForAgain() async {
        var refuses = true
        let machine = ScriptedMachine([
            .chatSubagent: { [unowned self] payload in
                guard payload["cursor"] != nil else { return page([reply("new", "Newest words")], cursor: "older") }
                if refuses { throw MachineClientError.server(code: "busy", message: "The machine is busy") }
                return page([reply("old", "Earlier words")])
            }
        ])
        let window = await show(
            NavigationStack {
                SubagentConversationPage(model: ChatModel(client: machine, chatID: "chat"), crumb: crumb, session: nil)
            })
        let failed = await labels(window)
        XCTAssertTrue(failed.contains("The machine is busy"), "\(failed)")

        refuses = false
        let pressed = await press("Retry", in: window)
        XCTAssertTrue(pressed)
        let loaded = await labels(window)
        XCTAssertTrue(loaded.contains("Earlier words"), "\(loaded)")
        XCTAssertFalse(loaded.contains("The machine is busy"), "\(loaded)")
    }

    func testRetryOnAConversationSaysThatItLoads() async {
        let machine = ScriptedMachine()
        machine.refusals = [.chatSubagent: "gone"]
        let window = await show(
            NavigationStack {
                SubagentConversationPage(model: ChatModel(client: machine, chatID: "chat"), crumb: crumb, session: nil)
            })
        let failed = await labels(window)
        XCTAssertTrue(failed.contains("Could not open"), "\(failed)")

        machine.hold(.chatSubagent)
        let pressed = await press("Retry", in: window)
        XCTAssertTrue(pressed)
        let loading = await labels(window)
        XCTAssertTrue(loading.contains { $0.contains("Loading conversation") }, "\(loading)")
        XCTAssertFalse(loading.contains("Could not open"), "\(loading)")
        machine.release(.chatSubagent)
    }

    func testAConversationThatIsReadAgainKeepsItsMessagesFreeOfTheLoadingRow() async {
        let machine = ScriptedMachine()
        var reads = 0
        machine.answers = [
            .chatAttach: { [unowned self] _ in
                .object([
                    "info": ChatWire.info(["chatId": .string("chat")]), "items": .array([runningAgent()]),
                ])
            },
            .chatSubagent: { [unowned self] _ in
                reads += 1
                if reads == 1 { return page([reply("one", "What it found")]) }
                // The read after the refusal waits, so the page stays in between.
                machine.hold(.chatSubagent)
                throw MachineClientError.server(code: "busy", message: "The machine is busy")
            },
        ]
        let model = ChatModel(client: machine, chatID: "chat")
        model.start()
        defer { model.stop() }
        let window = await show(
            NavigationStack { SubagentConversationPage(model: model, crumb: crumb, session: nil) })
        let read = await labels(window)
        XCTAssertTrue(read.contains("What it found"), "\(read)")

        machine.emit(
            .chatSubagentChanged, .object(["chatId": .string("chat"), "toolUseId": .string("use")]))
        await machine.waitForRequest(.chatSubagent, count: 2)
        machine.hold(.chatAttach)
        model.attach()
        await displayFrames(10)
        machine.release(.chatAttach)
        await machine.waitForRequest(.chatSubagent, count: 3)
        let again = await labels(window)
        XCTAssertTrue(again.contains("What it found"), "\(again)")
        XCTAssertFalse(again.contains { $0.contains("Loading conversation") }, "\(again)")
        machine.release(.chatSubagent)
    }

    func testAnAgentOpenedWhileItsChatLoadsAgainIsReadOnceTheChatIsThere() async {
        let runtime = AppRuntime(connections: MachineConnections(monitorPaths: false))
        defer { runtime.connections.disconnectAll() }
        let session = SharedMachineSession.test(runtime: runtime)
        var loaded = false
        let machine = ScriptedMachine([
            .chatAttach: { _ in
                loaded = true
                return .object(["info": ChatWire.info(["chatId": .string("chat")]), "items": .array([])])
            },
            .chatSubagent: { [unowned self] _ in
                guard loaded else { throw MachineClientError.server(code: "chat-not-found", message: "Not loaded") }
                return page([reply("one", "What it found")])
            },
        ])
        machine.hold(.chatAttach)
        let model = session.retainChat(ChatModel(client: machine, chatID: "chat", machineID: "machine"))
        defer { session.releaseChat(model) }
        await machine.waitForRequest(.chatAttach)
        let window = await show(
            NavigationStack { SubagentConversationPage(model: model, crumb: crumb, session: session) })

        machine.release(.chatAttach)
        await displayFrames(20)
        let shown = await labels(window)
        XCTAssertTrue(shown.contains("What it found"), "\(shown)")
    }

    func testAnAgentAtWorkCanBeStoppedFromItsConversationWhereverItOpened() async {
        let machine = ScriptedMachine([.chatSubagent: { [unowned self] _ in page([reply("one", "Working on it")]) }])
        let model = ChatModel(client: machine, chatID: "chat")
        model.attached(
            .object([
                "info": ChatWire.info(["chatId": .string("chat"), "activeTurnId": .null]),
                "items": .array([runningAgent()]),
            ]), since: nil)
        let window = await show(
            NavigationStack { SubagentConversationPage(model: model, crumb: crumb, session: nil) })
        let pressed = await press("Stop", in: window)
        XCTAssertTrue(pressed)
        await machine.waitForRequest(.chatStopSubagent)
        XCTAssertEqual(machine.sent.last { $0.type == .chatStopSubagent }?.payload["chatId"], .string("chat"))

        // A fork leads to the chat of its original, whose agent is not the fork's to stop.
        let fork = await show(
            NavigationStack {
                SubagentConversationPage(model: model, crumb: crumb, session: nil, root: ChatPresentation())
            })
        let offered = await labels(fork)
        XCTAssertFalse(offered.contains("Stop"), "\(offered)")
    }

    func testAnAnswerOnAnotherLaunchDoesNotShowTheStatusOfTheFirst() async throws {
        let source = "<Card>"
        let reference = JSONValue.object(["kind": .string("reference"), "name": .string("$launch")])
        let words = UiWire.node("words", "$text", ["text": .string("Ship it")])
        let block = JSONValue.object([
            "id": .string("card"), "catalogVersion": .number(1), "complete": .bool(true), "revision": .string("1"),
            "nodes": .array([
                UiWire.node("pick", "Choices", [:], [UiWire.node("ship", "Choice", ["id": .string("ship")], [words])])
            ]),
            "defaults": .object(["$launch": .string("web")]),
            "queries": .object([
                "$status": .object([
                    "source": .string("launch.status"), "args": .object(["launch": .string("web")]),
                    "expression": .object([
                        "kind": .string("object"),
                        "entries": .array([.object(["key": .string("launch"), "value": reference])]),
                    ]),
                ])
            ]),
            "diagnostics": .array([]), "fallback": .string("Fallback words"), "start": .number(0),
            "end": .number(Double(source.utf16.count)),
        ])
        let frozen = JSONValue.object([
            "revision": .string("1"), "fallback": .string("Fallback words"),
            "readings": .object([
                "$status": .object([
                    "state": .string("fresh"), "readId": .string("read"), "readAt": .number(1_000),
                    "value": .object(["state": .string("running")]),
                ])
            ]),
        ])
        let answer = { (launch: String) in
            JSONValue.object([
                "blockId": .string("card"), "itemId": .string("one"), "revision": .string("1"),
                "choiceId": .string("ship"), "label": .string("Ship it"), "queued": .bool(false),
                "turnId": .string("next"), "sourceAt": .number(0), "older": .bool(false), "at": .number(0),
                "values": .object(["$launch": .string(launch)]),
            ])
        }
        for (launch, line) in [("web", "Read at"), ("api", "Not read")] {
            let machine = ScriptedMachine([
                .chatSubagent: { [unowned self] _ in
                    page(
                        [
                            reply(
                                "one", source,
                                extra: [
                                    "ui": .array([block]),
                                    "uiQueries": .object([
                                        "authorChatId": .string("child"), "blocks": .object(["card": frozen]),
                                    ]),
                                    "uiAnswers": .object(["card": answer(launch)]),
                                ])
                        ], chat: "child")
                }
            ])
            let window = await show(
                NavigationStack {
                    SubagentConversationPage(
                        model: ChatModel(client: machine, chatID: "chat"), crumb: crumb, session: nil)
                })
            let shown = await labels(window)
            XCTAssertTrue(shown.contains { $0.contains(line) }, "\(launch): \(shown)")
            XCTAssertFalse(shown.contains { $0.contains("Fallback words") }, "\(launch): \(shown)")
        }
    }

    func testABlockOfADelegatedAgentIsDrawnAndItsChoiceStaysClosed() async throws {
        let source = "<Card>"
        let words = UiWire.node("words", "$text", ["text": .string("Ship it")])
        let choices = UiWire.node(
            "pick", "Choices", [:], [UiWire.node("ship", "Choice", ["id": .string("ship")], [words])])
        let block = JSONValue.object([
            "id": .string("card"), "catalogVersion": .number(1), "complete": .bool(true), "revision": .string("1"),
            "nodes": .array([choices]), "defaults": .object([:]), "queries": .object([:]), "diagnostics": .array([]),
            "fallback": .string("Fallback words"), "start": .number(0), "end": .number(Double(source.utf16.count)),
        ])
        let machine = ScriptedMachine([
            .chatSubagent: { [unowned self] _ in
                page([reply("one", source, extra: ["ui": .array([block])])], chat: "child")
            }
        ])
        let window = await show(
            NavigationStack {
                SubagentConversationPage(model: ChatModel(client: machine, chatID: "chat"), crumb: crumb, session: nil)
            })
        let shown = await labels(window)
        XCTAssertTrue(shown.contains { $0.contains("Ship it") }, "\(shown)")
        XCTAssertFalse(shown.contains { $0.contains("Fallback words") }, "\(shown)")
        for element in NativePresentationProbe.elements(in: window)
        where element.accessibilityLabel?.contains("Ship it") == true {
            _ = element.accessibilityActivate()
        }
        await displayFrames(5)
        XCTAssertEqual(
            Set(machine.requests), [.chatSubagent], "The machine answers a block only for a chat it attached")
    }

    /// The machine keeps with a reply what its blocks read and linked to, which is all there is to show here.
    func testABlockOfADelegatedAgentOffersNothingThatHasToAskTheMachine() async throws {
        let source = "<Card>"
        let words = { (text: String) in UiWire.node("said-\(text)", "$text", ["text": .string(text)]) }
        let block = JSONValue.object([
            "id": .string("card"), "catalogVersion": .number(1), "complete": .bool(true), "revision": .string("asks"),
            "nodes": .array([
                UiWire.node("diff", "Diff", ["path": .string("src/a.ts"), "open": .bool(true)]),
                UiWire.node("file", "File", ["path": .string("src/b.ts")], [words("The file")]),
                UiWire.node("site", "Ref", ["url": .string("https://ruimte.app/docs")], [words("The site")]),
            ]),
            "defaults": .object([:]),
            "queries": .object(["$git": .object(["source": .string("git.status"), "args": .object([:])])]),
            "diagnostics": .array([]), "fallback": .string(""), "start": .number(0),
            "end": .number(Double(source.utf16.count)),
        ])
        let chip = JSONValue.object(["state": .string("chip")])
        let kept = JSONValue.object([
            "authorChatId": .string("child"),
            "blocks": .object([
                "card": .object([
                    "revision": .string("asks"), "fallback": .string(""),
                    "links": .object(["diff": chip, "file": chip]),
                    "readings": .object([
                        "$git": .object([
                            "state": .string("fresh"), "readAt": .number(1_000), "value": .object([:]),
                        ])
                    ]),
                ])
            ]),
        ])
        let machine = ScriptedMachine([
            .chatSubagent: { [unowned self] _ in
                page([reply("one", source, extra: ["ui": .array([block]), "uiQueries": kept])], chat: "child")
            }
        ])
        machine.features = [.uiDiff]
        let lone = LoneMachine()
        let workspace = lone.workspace()
        let model = ChatModel(client: machine, chatID: "chat")
        model.connected = true
        model.presentation.agentSources = ChatAgentSources(workspace: workspace)
        let window = await show(
            NavigationStack { SubagentConversationPage(model: model, crumb: crumb, session: nil) })

        let shown = await labels(window)
        XCTAssertFalse(shown.contains("Loading diff"), "\(shown)")
        XCTAssertTrue(shown.contains { $0.hasPrefix("Read at ") }, "\(shown)")
        XCTAssertFalse(shown.contains { $0.contains("Live") }, "\(shown)")
        let elements = NativePresentationProbe.elements(in: window)
        let closed = { (label: String) in
            elements.first { $0.accessibilityLabel == label }?.accessibilityTraits.contains(.notEnabled)
        }
        XCTAssertEqual(closed("src/b.ts"), true, "\(shown)")
        XCTAssertEqual(closed("https://ruimte.app/docs"), false, "\(shown)")
    }

    /// Both lead to a place in the thread, which only the chat's own screen looks up.
    func testAMessageOfADelegatedConversationOffersNoWayBackToAQuoteOrChoice() async {
        let message = ChatWire.item([
            "id": .string("said"), "kind": .string("user"), "text": .string("> Which one?\n\nThe first"),
            "quotes": .array([
                .object([
                    "from": .number(0), "to": .number(12),
                    "answer": .object(["from": .number(14), "to": .number(23)]),
                    "source": .object(["kind": .string("reply"), "itemId": .string("reply")]),
                ])
            ]),
            "uiChoice": .object([
                "itemId": .string("reply"), "blockId": .string("b"), "revision": .string("r"),
                "choiceId": .string("c"), "label": .string("Ship it"), "sourceAt": .number(0), "older": .bool(false),
                "at": .number(0),
            ]),
        ]).chatItem.userItem!
        for readBack in [false, true] {
            let presentation = ChatPresentation()
            presentation.isReadBack = readBack
            let window = await show(
                ChatUserMessage(item: message, client: ScriptedMachine(), chatID: "chat", presentation: presentation))
            let buttons = NativePresentationProbe.elements(in: window).filter {
                $0.accessibilityTraits.contains(.button)
            }.compactMap(\.accessibilityLabel)
            XCTAssertEqual(buttons.contains { $0.contains("Which one?") }, !readBack, "\(buttons)")
            XCTAssertEqual(buttons.contains { $0.contains("Ship it") }, !readBack, "\(buttons)")
        }
    }
}
