import Foundation
import RuimtePulsar
import Testing

@testable import Ruimte

@Suite struct DiagramAgentTests {
    private let views: [ProjectItem] = [
        ProjectWire.item(.object(["id": .string("chat-a"), "kind": .string("chat"), "name": .string("Plan")])),
        ProjectWire.item(
            .object([
                "id": .string("canvas"), "kind": .string("canvas"),
                "nodes": .array([
                    .object(["id": .string("chat-b"), "kind": .string("chat")]),
                    .object(["id": .string("diagram-node"), "kind": .string("diagram")]),
                ]),
            ])),
        ProjectWire.item(.object(["id": .string("diagram-view"), "kind": .string("diagram")])),
        ProjectWire.item(.object(["id": .string("notes"), "kind": .string("file")])),
    ]

    @Test func anEmptyDiagramAsksForWhatItShouldShow() {
        let text = DiagramAgentPrompt.text(
            name: "Data model", diagramID: "d1", shared: [], request: " the tables and their relations \n", empty: true)
        #expect(
            text
                == "Fill the empty diagram \"Data model\" with `view_diagram d1`. It should show the tables and their relations"
        )
    }

    @Test func aChangeNamesTheVerbAndTheFileItIsIn() {
        let text = DiagramAgentPrompt.text(
            name: "Architecture", diagramID: "d2", shared: ["d2"], request: "Add Redis.", empty: false)
        #expect(text.contains("`view_diagram d2`"))
        #expect(text.contains(".ruimte/diagrams/d2.json"))
        #expect(text.hasSuffix("Add Redis."))
    }

    @Test func aDiagramNobodySharedIsInThePrivateFolder() {
        let text = DiagramAgentPrompt.text(
            name: "Architecture", diagramID: "d2", shared: ["d1"], request: "Add Redis.", empty: false)
        #expect(text.contains(".ruimte/private/diagrams/d2.json"))
    }

    @Test func theChatsOfAProjectAreItsChatViewsThenItsChatNodes() {
        #expect(DiagramAgentPrompt.chats(in: views).map(\.id) == ["chat-a", "chat-b"])
    }

    @Test func aNewChatGoesRightAfterTheDiagramOrTheCanvasThatHoldsIt() {
        let view = views[2]
        #expect(DiagramAgentPrompt.insertion(after: view, in: views) == 3)
        let node = views[1].nodes[1]
        #expect(DiagramAgentPrompt.insertion(after: node, in: views) == 2)
        #expect(DiagramAgentPrompt.insertion(after: ProjectWire.item(.object(["id": .string("gone"), "kind": .string("chat")])), in: views) == 4)
    }
}
