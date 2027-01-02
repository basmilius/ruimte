import Foundation
import JavaScriptCore
import RuimtePulsar
import RuimteTransport

@MainActor
enum DocumentSceneLoader {
    /// The laid out scene of a diagram; a drawing is drawn on this device by `LocalDocumentRenderer`.
    static func load(client: any MachineRequesting, projectID: String, viewID: String) async throws -> JSONValue {
        try await client.request(
            .diagramLayout, payload: .object(["projectId": .string(projectID), "viewId": .string(viewID)]))
    }
}

actor LocalDocumentRenderer {
    static let shared = LocalDocumentRenderer()
    private var context: JSContext?

    func render(_ drawing: JSONValue) throws -> JSONValue {
        try Task.checkCancellation()
        _ = try WireRequest.drawingOpen.validateResult(.object(["document": drawing]))
        let data = try drawing.encoded()
        guard data.count <= 8 * 1024 * 1024 else {
            throw MachineClientError.invalid(String(localized: "This document is too large to show on this device."))
        }
        let engine = try engine()
        engine.exception = nil
        // Only the bundled renderer executes; document contents are passed as JSON arguments, never JavaScript source.
        let rendered = engine.objectForKeyedSubscript("ruimteRenderDrawing")?.call(withArguments: [
            String(decoding: data, as: UTF8.self)
        ])
        guard engine.exception == nil, let json = rendered?.toString(), let resultData = json.data(using: .utf8) else {
            throw MachineClientError.invalid(String(localized: "Could not show this document."))
        }
        try Task.checkCancellation()
        let result = try JSONValue.decode(resultData)
        return try WireRequest.drawingPaths.validateResult(result)
    }

    private func engine() throws -> JSContext {
        if let context { return context }
        guard let url = Bundle.main.url(forResource: "document-renderer", withExtension: "js"), let engine = JSContext()
        else {
            throw MachineClientError.invalid(String(localized: "Could not show this document."))
        }
        engine.evaluateScript(try String(contentsOf: url, encoding: .utf8))
        guard engine.exception == nil, engine.objectForKeyedSubscript("ruimteRenderDrawing")?.isObject == true else {
            throw MachineClientError.invalid(String(localized: "Could not show this document."))
        }
        context = engine
        return engine
    }
}
