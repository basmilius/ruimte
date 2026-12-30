import Foundation
import RuimtePulsar
import RuimteTransport
import SwiftUI
import Testing
import UIKit

@testable import Ruimte

/// Renders Home against machines that answer from invented data: each page on an iPhone, and on an iPad two and three
/// columns, all light and dark. Runs only when `RUIMTE_DESIGN_SNAPSHOTS` names a folder.
@Suite(.serialized) @MainActor struct DesignHomeSnapshots {
    static let machineKey = "ruimte.ios.home.machine"

    @Test(.enabled(if: designSnapshotFolder != nil)) func phone() async throws {
        guard !MobileDevice.isPad else { return }
        let stage = try Stage(DesignHomeSample.written)
        defer { stage.close() }
        let router = PhoneRouter()
        let window = stage.design.showPhoneHome(projects: stage.projects, now: stage.now, router: router)
        defer { window.isHidden = true }
        try await stage.load()
        for style in [UIUserInterfaceStyle.dark, .light] {
            window.overrideUserInterfaceStyle = style
            for column in HomePager().columns.indices {
                try await turn(window, to: column)
                try window.saveDesign("H\(column + 1)-iphone-\(style == .dark ? "dark" : "light")")
            }
        }
        stage.design.report()
    }

    @Test(.enabled(if: designSnapshotFolder != nil)) func phoneEmpty() async throws {
        guard !MobileDevice.isPad else { return }
        let stage = try Stage(DesignHomeSample.empty)
        defer { stage.close() }
        let window = stage.design.showPhoneHome(projects: stage.projects, now: stage.now, router: PhoneRouter())
        window.overrideUserInterfaceStyle = .dark
        defer { window.isHidden = true }
        try await stage.load()
        for column in HomePager().columns.indices.dropFirst() {
            try await turn(window, to: column)
            try window.saveDesign("H\(column + 1)-iphone-empty")
        }
    }

    @Test(.enabled(if: designSnapshotFolder != nil)) func phoneAnswered() async throws {
        guard !MobileDevice.isPad else { return }
        let stage = try Stage(DesignHomeSample.answered)
        defer { stage.close() }
        let window = stage.design.showPhoneHome(projects: stage.projects, now: stage.now, router: PhoneRouter())
        defer { window.isHidden = true }
        try await stage.load()
        for style in [UIUserInterfaceStyle.dark, .light] {
            window.overrideUserInterfaceStyle = style
            try await turn(window, to: 1)
            try window.saveDesign("H2-iphone-answer-\(style == .dark ? "dark" : "light")")
        }
    }

    @Test(.enabled(if: designSnapshotFolder != nil)) func pad() async throws {
        guard MobileDevice.isPad else { return }
        let stage = try Stage(DesignHomeSample.written)
        defer { stage.close() }
        let router = PadRouter()
        router.sidebar = .all
        let window = UIWindow.overApp()
        window.rootViewController = UIHostingController(
            rootView: PadHome(
                runtime: stage.design.runtime, projects: stage.projects, now: stage.now, router: router,
                showSettings: {}, addMachine: {}
            )
            .environment(\.scenePhase, .active))
        window.isHidden = false
        defer { window.isHidden = true }
        try await stage.load()
        let shapes: [(String, CGSize, NavigationSplitViewVisibility)] = [
            ("landscape-sidebar", CGSize(width: 1180, height: 820), .all),
            ("landscape", CGSize(width: 1180, height: 820), .detailOnly),
            ("portrait", CGSize(width: 820, height: 1180), .detailOnly),
        ]
        for style in [UIUserInterfaceStyle.dark, .light] {
            window.overrideUserInterfaceStyle = style
            for (name, size, sidebar) in shapes {
                window.frame = CGRect(origin: .zero, size: size)
                router.sidebar = sidebar
                try await Task.sleep(for: .milliseconds(1500))
                try window.saveDesign("H-ipad-\(name)-\(style == .dark ? "dark" : "light")")
            }
        }
        stage.design.report()
    }

    /// Turns the page as a finger would leave it, since a test cannot swipe.
    private func turn(_ window: UIWindow, to column: Int) async throws {
        let row = try #require(Self.row(in: window), "No row of columns")
        row.delegate?.scrollViewWillBeginDragging?(row)
        row.setContentOffset(CGPoint(x: CGFloat(column) * row.bounds.width, y: 0), animated: true)
        try await Task.sleep(for: .milliseconds(1500))
    }

    private static func row(in view: UIView) -> UIScrollView? {
        if let scroll = view as? UIScrollView, scroll.contentSize.width > scroll.bounds.width * 1.4,
            scroll.bounds.height > 300
        {
            return scroll
        }
        return view.subviews.lazy.compactMap { row(in: $0) }.first
    }

    /// The machines and stores of one render, with the MacBook as the machine of this Home.
    @MainActor private final class Stage {
        let design: DesignMachines
        let projects: UnifiedProjects
        let now = NowModel()
        private let domain = "DesignHomeSnapshots.\(UUID().uuidString)"
        private let picked = UserDefaults.standard.string(forKey: machineKey)

        init(_ state: JSONValue) throws {
            design = DesignMachines.pair({ request, payload in
                switch request {
                case .homeWatch: DesignHomeSample.named(state)
                case .homeUnwatch: .object([:])
                case .homeStart, .homePrepare: DesignHomeSample.chat
                case .chatAttach where payload.text("chatId") == "home-chat": DesignHomeSample.thread
                default: nil
                }
            })
            projects = UnifiedProjects(defaults: try #require(UserDefaults(suiteName: domain)))
            UserDefaults.standard.set(design.machines[0].id, forKey: machineKey)
        }

        func load() async throws {
            projects.reconcile(runtime: design.runtime)
            now.reconcile(runtime: design.runtime)
            for _ in 0..<50 where now.board.needsYou.count < 2 || projects.open.count < 5 {
                try await Task.sleep(for: .milliseconds(200))
            }
            try await Task.sleep(for: .milliseconds(1500))
        }

        func close() {
            design.shutdown()
            UserDefaults.standard.set(picked, forKey: machineKey)
            UserDefaults(suiteName: domain)?.removePersistentDomain(forName: domain)
        }
    }
}

/// A Home an agent wrote, with invented projects, numbers and commits.
@MainActor enum DesignHomeSample {
    static var written: JSONValue {
        HomeWire.state(
            rev: 7,
            heading: .object([
                "title": .string("The shop opens in 1.8 seconds. Last week that took 4.2."),
                "from": .string("Morning report"), "routine": .bool(true),
            ]), cards: [speed, merged, ask, checks, release])
    }

    static var empty: JSONValue { HomeWire.state(rev: 0, cards: []) }

    /// A Home with the chat behind it, which just answered.
    static var answered: JSONValue { HomeWire.state(chat: "home-chat", rev: 7, cards: [speed, merged, ask]) }

    static var chat: JSONValue { .object(["projectId": .string("chats"), "chatId": .string("home-chat")]) }

    static var thread: JSONValue {
        let now = (Date.now.timeIntervalSince1970 * 1000).rounded()
        return .object([
            "info": ChatWire.info(["chatId": .string("home-chat"), "status": .string("idle")]), "seq": .number(1),
            "subagents": .array([]),
            "items": .array([
                ChatWire.item([
                    "id": .string("u1"), "kind": .string("user"), "text": .string("Put the release at the top."),
                    "createdAt": .number(now - 60_000),
                ]),
                ChatWire.item([
                    "id": .string("a1"), "kind": .string("assistant"), "createdAt": .number(now - 30_000),
                    "text": .string("The release is at the top now. It still waits for the **photos** of two recipes."),
                ]),
            ]),
        ])
    }

    /// The state under the id this device made, without which the app takes it for another device's.
    static func named(_ state: JSONValue) -> JSONValue {
        guard case .object(var values) = state else { return state }
        let device = HomeDevice.current()
        values["deviceId"] = .string(device.id)
        if case .array(let devices) = values["devices"] {
            values["devices"] = .array(
                devices.map { entry in
                    guard case .object(var fields) = entry, fields["kind"] == .string(device.kind) else { return entry }
                    fields["id"] = .string(device.id)
                    return .object(fields)
                })
        }
        if var document = values["document"].flatMap({ value -> [String: JSONValue]? in
            if case .object(let fields) = value { fields } else { nil }
        }), document["updatedAt"] != .null {
            document["updatedAt"] = .number((Date.now.timeIntervalSince1970 * 1000).rounded())
            values["document"] = .object(document)
        }
        return .object(values)
    }

    private static var speed: JSONValue {
        card(
            "speed", column: "first", wide: true, title: "The first screen no longer waits for images",
            detail: "Measured on an iPhone at 9:40", icon: "circle-check", tone: "success", project: "ruimte",
            nodes: [
                node(
                    "Stats",
                    children: [
                        node(
                            "Stat",
                            [
                                "label": .string("Cold start"), "value": .number(1.8), "previous": .number(4.2),
                                "unit": .string("s"),
                            ]),
                        node(
                            "Stat",
                            [
                                "label": .string("Bundle"), "value": .number(412), "previous": .number(455),
                                "unit": .string("kB"),
                            ]),
                    ]),
                node(
                    "Steps",
                    children: [
                        node("Step", ["state": .string("done")], text: "Images load after the first paint"),
                        node("Step", ["state": .string("done")], text: "The font ships with the app"),
                        node("Step", ["state": .string("pending")], text: "Try it once on a slow network"),
                    ]),
            ])
    }

    private static var merged: JSONValue {
        func row(_ change: String, _ added: Double, _ removed: Double) -> JSONValue {
            .object(["Change": .string(change), "Added": .number(added), "Removed": .number(removed)])
        }
        return card(
            "merged", column: "first", title: "Three pull requests merged overnight", icon: "git-merge",
            note: "0:10 to 2:05",
            nodes: [
                node(
                    "Table",
                    [
                        "rows": .array([
                            row("Checkout keeps its cart", 412, 88), row("Search by ingredient", 236, 41),
                            row("Drop the old exporter", 12, 530),
                        ])
                    ])
            ])
    }

    private static var ask: JSONValue {
        card(
            "ask", column: "first", title: "The release notes are ready", icon: "message-circle-question-mark",
            nodes: [
                node(
                    "Choices",
                    children: [
                        node("Choice", ["primary": .bool(true)], text: "Release on Monday"),
                        node("Choice", text: "Wait for the photos"),
                    ])
            ])
    }

    private static var checks: JSONValue {
        card(
            "checks", column: "second", title: "The checks went red once", detail: "The fix is in, they run again",
            icon: "circle-x", tone: "danger", project: "ruimte",
            nodes: [
                node(
                    "Timeline",
                    children: [
                        event("10:09", "danger", "Checkout test failed", "A date of last year was left in the sample"),
                        event("10:14", "success", "Fixed in 4b1d9e2", "All parts pass on this machine"),
                        event("10:15", "info", "Checks run on main", nil),
                    ])
            ])
    }

    private static var release: JSONValue {
        card(
            "release", column: "second", title: "Recipes went out twice", icon: "package", note: "Yesterday",
            nodes: [
                node(
                    "Timeline",
                    children: [event("16:20", "neutral", "3.2.0", nil), event("18:05", "neutral", "3.2.1", nil)])
            ])
    }

    private static func event(_ at: String, _ tone: String, _ title: String, _ detail: String?) -> JSONValue {
        var props: [String: JSONValue] = ["at": .string(at), "tone": .string(tone)]
        if let detail { props["detail"] = .string(detail) }
        return node("Event", props, text: title)
    }

    private static func card(
        _ id: String, column: String, wide: Bool = false, title: String, detail: String? = nil, icon: String,
        tone: String = "neutral", note: String? = nil, project: String? = nil, nodes: [JSONValue]
    ) -> JSONValue {
        var values: [String: JSONValue] = [
            "id": .string(id), "column": .string(column), "wide": .bool(wide), "title": .string(title),
            "icon": .string(icon), "tone": .string(tone), "revision": .string("\(id)-1"),
            "block": .object([
                "id": .string(id), "catalogVersion": .number(1), "start": .number(0), "end": .number(1),
                "complete": .bool(true), "revision": .string("r"), "nodes": .array(numbered(nodes, under: id)),
                "defaults": .object([:]), "queries": .object([:]), "diagnostics": .array([]),
                "fallback": .string(title),
            ]),
        ]
        if let detail { values["detail"] = .string(detail) }
        if let note { values["note"] = .string(note) }
        if let project { values["projectId"] = .string(project) }
        return .object(values)
    }

    private static func node(
        _ type: String, _ props: [String: JSONValue] = [:], text: String? = nil, children: [JSONValue] = []
    ) -> JSONValue {
        let inside = text.map { [node("$text", ["text": .string($0)])] } ?? children
        return .object([
            "type": .string(type), "props": .object(props), "expressions": .object([:]), "bindings": .object([:]),
            "children": .array(inside), "complete": .bool(true), "fallback": .string(text ?? type),
            "start": .number(0), "end": .number(1),
        ])
    }

    private static func numbered(_ nodes: [JSONValue], under parent: String) -> [JSONValue] {
        nodes.enumerated().map { index, node in
            guard case .object(var values) = node else { return node }
            let id = "\(parent):\(index)"
            values["id"] = .string(id)
            values["children"] = .array(numbered(values["children"]?.arrayValue ?? [], under: id))
            return .object(values)
        }
    }
}
