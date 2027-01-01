import Foundation
import RuimtePulsar
import RuimteTransport
import SwiftUI
import Testing
import UIKit

@testable import Ruimte

/// Renders the card of a run of Computer Use to PNG files, as narrow as a phone and as wide as an iPad's chat. Runs only
/// when `RUIMTE_CHAT_SNAPSHOTS` names a folder, as `ChatTimelineSnapshots` does.
@Suite(.serialized) @MainActor struct ChatComputerSnapshots {
    private nonisolated static let folder = ProcessInfo.processInfo.environment["RUIMTE_CHAT_SNAPSHOTS"]

    @Test(.enabled(if: folder != nil), arguments: [("narrow", 402.0), ("wide", 700.0)])
    func card(name: String, width: Double) async throws {
        let machine = ComputerMachine()
        let store = ComputerStore(client: machine)
        let proposals = ProposalStore(client: machine)
        store.start()
        proposals.start()
        defer {
            store.stop()
            proposals.stop()
        }
        let presentation = ChatPresentation()
        presentation.computer = store
        presentation.setConnected(true)
        presentation.replace(Self.items.map(\.chatItem), info: nil)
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
                view, name: "computer-\(name)-\(dark ? "dark" : "light")", dark: dark,
                size: CGSize(width: width, height: 1_000)
            ) { machine.frames > 1 }
        }
    }

    /// A turn that is over, with commands and short replies between the steps, closed and opened.
    @Test(.enabled(if: folder != nil)) func finished() async throws {
        let machine = ScriptedMachine()
        for open in [false, true] {
            let presentation = ChatPresentation()
            presentation.setConnected(true)
            presentation.replace(Self.stretch.map(\.chatItem), info: nil)
            if open {
                for entry in presentation.entries where entry.kind == .computer { presentation.toggleGroup(entry.id) }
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
                view, name: "computer-finished-\(open ? "open" : "closed")", dark: true,
                size: CGSize(width: 402, height: 720))
        }
    }

    private static let stretch: [JSONValue] = {
        func tool(_ id: String, _ name: String, _ input: [String: JSONValue], _ output: String = "") -> JSONValue {
            ChatWire.item([
                "id": .string(id), "kind": .string("tool"), "name": .string(name), "input": .object(input),
                "output": .string(output),
            ])
        }
        func act(_ id: String, _ action: String, _ label: String) -> JSONValue {
            tool(
                id, "mcp__ruimte__computer_act", ["action": .string(action), "app": .string("Reminders")],
                "done\t\(action)\tReminders\ntarget\tButton\t\(label)\t-\tLaunch")
        }
        func say(_ id: String, _ text: String) -> JSONValue {
            ChatWire.item(["id": .string(id), "kind": .string("assistant"), "text": .string(text)])
        }
        let look = "app\tReminders\tcom.apple.reminders\t900"
        return [
            tool("a", "mcp__ruimte__computer_state", ["app": .string("Reminders")], look),
            say("b", "Reminders is open on the Launch list."),
            tool("c", "Bash", ["command": .string("cat launch.md")], "- [ ] Book the venue"),
            act("d", "click", "New Reminder"), act("e", "type", "Title"),
            say("f", "The first one is in. Now the second."),
            act("g", "click", "New Reminder"), act("h", "type", "Title"),
            tool("i", "Bash", ["command": .string("grep -c done launch.md")], "3"),
            tool(
                "j", "mcp__ruimte__computer_menu", ["app": .string("Reminders"), "item": .array([.string("177")])],
                "done\tmenu\tReminders\ndetail\tmenu\tView > Show Completed"),
            tool("k", "mcp__ruimte__computer_state", ["app": .string("Reminders")], look),
            say("l", "Both open points are in the Launch list."),
        ]
    }()

    private static let items: [JSONValue] = {
        func call(_ id: String, _ tool: String, _ input: [String: JSONValue], _ output: String?) -> JSONValue {
            ChatWire.item([
                "id": .string(id), "kind": .string("tool"), "name": .string("mcp__ruimte__\(tool)"),
                "input": .object(input), "output": output.map(JSONValue.string) ?? .null,
                "state": .string(output == nil ? "running" : output!.hasPrefix("refused") ? "error" : "done"),
                "createdAt": .number(Date.now.timeIntervalSince1970 * 1000 - 95_000),
            ])
        }
        func click(_ id: String, _ label: String, done: Bool = true) -> JSONValue {
            call(
                id, "computer_act",
                ["action": .string("click"), "app": .string("Mail"), "element": .string(id)],
                done ? "done\tclick\tMail\ntarget\tButton\t\(label)\t-\tInbox" : nil)
        }
        let app = "app\tMail\tcom.apple.mail\t812"
        return [
            call("a", "computer_state", ["app": .string("Mail")], app), click("b", "Inbox"),
            call("c", "computer_act", ["action": .string("click"), "app": .string("Mail")], "refused app-refused: no"),
            ChatWire.item(["id": .string("said"), "kind": .string("assistant"), "text": .string("Now the reply.")]),
            call("d", "computer_state", ["app": .string("Mail")], app), click("e", "Inbox"), click("f", "Reply"),
            click("g", "Subject"),
            call(
                "h", "computer_act",
                ["action": .string("type"), "app": .string("Mail"), "text": .string("See you there")],
                "done\ttype\tMail\ntarget\tTextField\tMessage\t-\tInbox"),
            click("i", "Send", done: false),
        ]
    }()
}

@MainActor private final class ComputerMachine: MachineEvents, MachineRequesting, MachineFeatures {
    private(set) var frames = 0

    func answers(_ type: WireRequest) -> Bool { true }

    func request(_ type: WireRequest, payload: JSONValue) async throws -> JSONValue {
        let mail: JSONValue = .object(["name": .string("Mail"), "bundleId": .string("com.apple.mail")])
        switch type {
        case .computerStatus:
            return .object([
                "enabled": .bool(true), "present": .bool(true), "running": .bool(true),
                "accessibility": .bool(true), "screenRecording": .bool(true),
                "sessions": .array([
                    .object(["nodeId": .string("chat"), "mode": .string("running"), "app": mail])
                ]),
            ])
        case .computerFrame:
            frames += 1
            return .object([
                "locked": .bool(false),
                "picture": .object([
                    "image": .string(Self.window), "stamp": .string("s"), "width": .number(1_600),
                    "height": .number(1_100), "scale": .number(2), "title": .string("Inbox, 3 unread"),
                    "cursor": .object(["x": .number(0.62), "y": .number(0.7), "state": .string("think")]),
                    "still": .bool(false),
                ]),
            ])
        case .computerApprovals:
            return .object([
                "approvals": .array([
                    .object([
                        "requestId": .string("a"), "nodeId": .string("chat"), "surface": .string("chat"),
                        "nodeTitle": .string("Reply to Fleur"), "projectId": .string("p"),
                        "projectName": .string("Garden"), "app": mail, "command": .string("state"),
                        "createdAt": .number(1), "expiresAt": .number(600),
                    ])
                ])
            ])
        default: throw URLError(.unsupportedURL)
        }
    }

    /// A window with a sidebar and lines of text, drawn here so no picture has to ride along.
    private static let window: String = {
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        let size = CGSize(width: 1_600, height: 1_100)
        return UIGraphicsImageRenderer(size: size, format: format).jpegData(withCompressionQuality: 0.8) { context in
            UIColor(white: 0.97, alpha: 1).setFill()
            context.fill(CGRect(origin: .zero, size: size))
            UIColor(white: 0.88, alpha: 1).setFill()
            context.fill(CGRect(x: 0, y: 0, width: 380, height: 1_100))
            for line in 0..<16 {
                let words = "Line \(line + 1) of a message in the window"
                words.draw(
                    at: CGPoint(x: 430, y: 60 + line * 62), withAttributes: [.font: UIFont.systemFont(ofSize: 28)])
            }
        }.base64EncodedString()
    }()
}
