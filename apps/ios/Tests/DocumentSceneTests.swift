import Foundation
import RuimtePulsar
import XCTest

@testable import Ruimte

final class DocumentSceneTests: XCTestCase {
    func testBundledRendererMatchesDaemonScenesForAllDrawingKinds() async throws {
        let renderer = LocalDocumentRenderer()
        for fixture in try fixtures() {
            let result = try await renderer.render(XCTUnwrap(fixture["document"]))
            XCTAssertEqual(result, fixture["scene"])
        }
    }

    @MainActor func testTheMachinesSceneIsUsedWithoutOpeningTheDocument() async throws {
        let scene: JSONValue = .object([
            "rev": .number(0),
            "bounds": .object(["x": .number(0), "y": .number(0), "w": .number(0), "h": .number(0)]),
            "elements": .array([]),
        ])
        let client = ScriptedMachine([.diagramLayout: { _ in scene }])
        let result = try await DocumentSceneLoader.load(client: client, projectID: "project", viewID: "view")
        XCTAssertEqual(result, scene)
        XCTAssertEqual(client.requests, [.diagramLayout])
    }

    func testDocumentTextCannotExecuteJavaScript() async throws {
        let document: JSONValue = .object([
            "version": .number(1), "rev": .number(0),
            "elements": .array([
                .object([
                    "id": .string("text"), "kind": .string("text"),
                    "text": .string("'); throw new Error('injected'); //"),
                    "x": .number(0), "y": .number(0), "w": .number(400), "h": .number(80),
                    "stroke": .string("ink"), "strokeWidth": .number(1), "seed": .number(1), "size": .number(16),
                ])
            ]),
        ])
        let result = try await LocalDocumentRenderer().render(document)
        XCTAssertEqual(
            result["elements"]?.arrayValue?.first?["text"]?.arrayValue?.first?["text"],
            .string("'); throw new Error('injected'); //"))
    }

    private func fixtures() throws -> [JSONValue] {
        let url = try XCTUnwrap(Bundle(for: Self.self).url(forResource: "document-scenes", withExtension: "json"))
        return try XCTUnwrap(JSONValue.decode(Data(contentsOf: url)).arrayValue)
    }
}
