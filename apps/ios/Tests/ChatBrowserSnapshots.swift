import Foundation
import RuimtePulsar
import RuimteTransport
import SwiftUI
import Testing
import UIKit

@testable import Ruimte

/// Renders the card of a run in browsers to PNG files. Runs only when `RUIMTE_CHAT_SNAPSHOTS` names a folder, as
/// `ChatTimelineSnapshots` does.
@Suite(.serialized) @MainActor struct ChatBrowserSnapshots {
    private nonisolated static let folder = ProcessInfo.processInfo.environment["RUIMTE_CHAT_SNAPSHOTS"]

    @Test(.enabled(if: folder != nil), arguments: [("narrow", 402.0), ("wide", 700.0)])
    func card(name: String, width: Double) async throws {
        let machine = BrowsersMachine()
        let store = BrowserRunStore(client: machine)
        let proposals = ProposalStore(client: machine)
        store.start()
        proposals.start()
        defer {
            store.stop()
            proposals.stop()
        }
        let presentation = ChatPresentation()
        presentation.browsers = store
        presentation.setConnected(true)
        presentation.replace(Self.items(done: false).map(\.chatItem), info: nil)
        for dark in [false, true] {
            let view = ScrollView {
                VStack(spacing: 20) {
                    ForEach(presentation.entries) { entry in
                        ChatEntryView(entry: entry, presentation: presentation, client: machine, chatID: "chat")
                    }
                    ChatProposalDock(store: proposals, chatID: "chat", client: machine, connected: true)
                }
                .padding(.horizontal, 20)
            }
            .environment(\.scenePhase, .active)
            try await ChatTimelineSnapshots.render(
                view, name: "browser-\(name)-\(dark ? "dark" : "light")", dark: dark,
                size: CGSize(width: width, height: 1_000)
            ) { machine.drawn > 2 }
        }
    }

    @Test(.enabled(if: folder != nil)) func finished() async throws {
        let machine = ScriptedMachine()
        for open in [false, true] {
            let presentation = ChatPresentation()
            presentation.setConnected(true)
            presentation.replace(Self.items(done: true).map(\.chatItem), info: nil)
            if open {
                for entry in presentation.entries where entry.kind == .browser {
                    presentation.toggleRun(entry, open: true)
                }
            }
            let view = ScrollView {
                VStack(spacing: 12) {
                    ForEach(presentation.entries) { entry in
                        ChatEntryView(entry: entry, presentation: presentation, client: machine, chatID: "chat")
                    }
                }
                .padding(.horizontal, 20)
            }
            try await ChatTimelineSnapshots.render(
                view, name: "browser-finished-\(open ? "open" : "closed")", dark: true,
                size: CGSize(width: 402, height: 720))
        }
    }

    private static func items(done: Bool) -> [JSONValue] {
        func call(_ id: String, _ input: [String: JSONValue], _ output: String?) -> JSONValue {
            ChatWire.item([
                "id": .string(id), "kind": .string("tool"), "name": .string("mcp__ruimte__browser_run"),
                "input": .object(input), "output": output.map(JSONValue.string) ?? .null,
                "state": .string(output == nil ? "running" : "done"), "createdAt": .number(Date.now.timeIntervalSince1970 * 1000 - 95_000),
            ])
        }
        func step(_ word: String, _ fields: [String: String]) -> JSONValue {
            .object(fields.merging(["do": word]) { given, _ in given }.mapValues(JSONValue.string))
        }
        let browsers: JSONValue = .array(["chrome", "firefox", "webkit"].map(JSONValue.string))
        let head = "session\ts1\thttp://localhost:3000/checkout"
        let pay = [step("click", ["text": "Pay"]), step("wait", ["text": "Thank you"])]
        return [
            call(
                "a",
                [
                    "url": .string("http://localhost:3000/checkout"), "browsers": browsers,
                    "steps": .array([
                        step("fill", ["label": "Email", "value": "ada@example.com"]),
                        step("select", ["label": "Country", "option": "Netherlands"]),
                    ]),
                ], "\(head)\npage\tchrome\tdone\t2/2\t-\npage\tfirefox\tdone\t2/2\t-\npage\twebkit\tdone\t2/2\t-"),
            ChatWire.item([
                "id": .string("said"), "kind": .string("assistant"), "text": .string("The form is filled in."),
            ]),
            call(
                "b", ["session": .string("s1"), "steps": .array(pay)],
                done
                    ? "\(head)\npage\tchrome\tdone\t2/2\t-\npage\tfirefox\tfailed\t1/2\tcovered\t-\npage\twebkit\tdone\t2/2\t-"
                    : nil),
        ]
            + (done
                ? [
                    ChatWire.item([
                        "id": .string("closing"), "kind": .string("assistant"),
                        "text": .string("Firefox cannot press Pay, a banner covers it."),
                    ])
                ] : [])
    }
}

@MainActor private final class BrowsersMachine: MachineEvents, MachineRequesting, MachineFeatures {
    private(set) var drawn = 0
    private var viewers: [UUID: @MainActor @Sendable (LiveFrame) -> Void] = [:]

    func answers(_ type: WireRequest) -> Bool { true }

    func subscribeLiveFrames(_ handler: @escaping @MainActor @Sendable (LiveFrame) -> Void) -> () -> Void {
        let id = UUID()
        viewers[id] = handler
        return { [weak self] in self?.viewers[id] = nil }
    }

    func request(_ type: WireRequest, payload: JSONValue) async throws -> JSONValue {
        switch type {
        case .browserRunStatus:
            let pages = [("chrome", 1), ("firefox", 0), ("webkit", 1)].map { name, done in
                JSONValue.object([
                    "id": .string(name), "browser": .string(name), "width": .number(1_280), "height": .number(800),
                    "state": .string("working"), "done": .number(Double(done)), "total": .number(2),
                ])
            }
            return .object([
                "sessions": .array([
                    .object([
                        "sessionId": .string("s1"), "nodeId": .string("chat"),
                        "address": .string("localhost:3000/checkout"), "paused": .bool(false), "busy": .bool(true),
                        "startedAt": .number(Date.now.timeIntervalSince1970 * 1000), "pages": .array(pages),
                    ])
                ]),
                "approvals": .array([
                    .object([
                        "requestId": .string("r"), "sessionId": .string("s2"), "nodeId": .string("chat"),
                        "nodeTitle": .string("Checkout"), "projectId": .string("p"), "projectName": .string("Shop"),
                        "host": .string("example.com"), "createdAt": .number(1), "expiresAt": .number(600),
                    ])
                ]),
            ])
        case .browserRunWatch:
            let head: JSONValue = .object(["watchId": payload["watchId"] ?? .null])
            let data = Self.page(payload["page"]?.stringValue ?? "")
            for viewer in viewers.values { viewer(LiveFrame(event: "browserRun.frame", payload: head, data: data)) }
            drawn += 1
            return .object([:])
        case .browserRunUnwatch: return .object([:])
        default: throw URLError(.unsupportedURL)
        }
    }

    /// A page with a heading and lines of text, drawn here so no picture has to ride along.
    private static func page(_ name: String) -> Data {
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        let size = CGSize(width: 640, height: 400)
        return UIGraphicsImageRenderer(size: size, format: format).jpegData(withCompressionQuality: 0.8) { context in
            UIColor.white.setFill()
            context.fill(CGRect(origin: .zero, size: size))
            "Checkout in \(name)".draw(
                at: CGPoint(x: 40, y: 30), withAttributes: [.font: UIFont.boldSystemFont(ofSize: 36)])
            UIColor(white: 0.88, alpha: 1).setFill()
            for line in 0..<5 { context.fill(CGRect(x: 40, y: 110 + line * 52, width: 560, height: 30)) }
        }
    }
}
