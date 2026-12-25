import Foundation
import RuimtePulsar
import RuimteTransport
import SwiftUI
import Testing
import UIKit

@testable import Ruimte

/// Renders the iPhone's home per tab against machines that answer from the design's sample data (`DesignMachines`),
/// to PNG files to hold beside the design. Runs only when `RUIMTE_DESIGN_SNAPSHOTS` names a folder
/// (`TEST_RUNNER_RUIMTE_DESIGN_SNAPSHOTS` through `xcodebuild`), since it waits on layout.
@Suite(.serialized) @MainActor struct DesignScreenSnapshots {
    private nonisolated static let folder = ProcessInfo.processInfo.environment["RUIMTE_DESIGN_SNAPSHOTS"]

    @Test(.enabled(if: folder != nil)) func home() async throws {
        let domain = "DesignScreenSnapshots.\(UUID().uuidString)"
        let defaults = try #require(UserDefaults(suiteName: domain))
        defer { defaults.removePersistentDomain(forName: domain) }
        let design = DesignMachines(
            order: ["MacBook Pro", "Mac mini"],
            answers: ["MacBook Pro": DesignSample.macBook, "Mac mini": DesignSample.macMini],
            offline: ["Studio", "Old MacBook Air"])
        defer { design.shutdown() }
        for machine in design.machines {
            guard let known = DesignSample.offlineProjects[machine.name] else { continue }
            // The marks the design gives them; a summary without a mark is no summary to the wire schema.
            let marks = ["website": "palette", "portfolio": "camera", "language-server-sql": "braces"]
            let summaries = known.map { id, name in
                JSONValue.object([
                    "projectId": .string(id), "name": .string(name), "color": .string("#6f6f78"),
                    "folder": .string("/work/\(id)"), "lastOpenedAt": .number(1), "closedAt": .null,
                    "available": .bool(true), "nameSource": .string("chosen"),
                    "icon": .object(["kind": .string("lucide"), "value": .string(marks[id] ?? "folder")]),
                ])
            }
            defaults.set(try JSONValue.array(summaries).encoded(), forKey: "ruimte.ios.projects.\(machine.id)")
            defaults.set(machine.publicKey, forKey: "ruimte.ios.projects.\(machine.id).publicKey")
        }
        let projects = UnifiedProjects(defaults: defaults)
        let now = NowModel()
        let router = PhoneRouter()

        let scene = try #require(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        let window = UIWindow(windowScene: scene)
        window.windowLevel = .alert + 1
        window.overrideUserInterfaceStyle = .dark
        window.rootViewController = UIHostingController(
            rootView: PhoneHome(
                runtime: design.runtime, projects: projects, now: now, router: router, showSettings: {},
                addMachine: {}))
        window.isHidden = false
        defer { window.isHidden = true }
        projects.reconcile(runtime: design.runtime)
        now.reconcile(runtime: design.runtime)
        // Until both machines answered what the Inbox and Projects show, or ten seconds passed.
        for _ in 0..<50 where now.board.needsYou.count < 2 || projects.open.count < 5 {
            try await Task.sleep(for: .milliseconds(200))
        }
        print("design-loaded needs-you \(now.board.needsYou.map(\.title)), open \(projects.open.map(\.summary.name))")
        try await Task.sleep(for: .milliseconds(1000))

        let shots: [(String, PhoneTab, String)] = [
            ("I1", .inbox, ""), ("P1", .projects, ""), ("I7", .routines, ""), ("M1", .machines, ""),
            ("Z1", .search, ""), ("Z2", .search, "relea"),
        ]
        for (name, tab, query) in shots {
            router.tab = tab
            router.searchQuery = query
            try await Task.sleep(for: .milliseconds(1500))
            try save(window, name: name)
        }
        // Projects scrolled down to the offline machines and Recent.
        router.searchQuery = ""
        router.tab = .projects
        try await Task.sleep(for: .milliseconds(1500))
        // A list lays its rows out as it scrolls, so its height grows on the way down; a few steps reach the end.
        for _ in 0..<4 {
            for scroll in Self.views(in: window).compactMap({ $0 as? UICollectionView }) where !scroll.isHidden {
                scroll.layoutIfNeeded()
                let bottom = scroll.contentSize.height - scroll.bounds.height + scroll.adjustedContentInset.bottom
                if bottom > 0 { scroll.setContentOffset(CGPoint(x: 0, y: bottom), animated: false) }
            }
            try await Task.sleep(for: .milliseconds(400))
        }
        try save(window, name: "P9")
        // Open a project, at the machines and in a folder of the MacBook.
        let macBook = try #require(design.machines.first { $0.name == "MacBook Pro" })
        let start = OpenProjectStep(start: macBook)
        let development = start.deeper("/Users/bas/Development")
        let steps = [start, development, development.deeper(DesignSample.projectsFolder)]
        for (name, path) in [("P2", [OpenProjectStep]()), ("P8", steps)] {
            let sheet = UIHostingController(
                rootView: OpenProjectSheet(runtime: design.runtime, projects: projects, open: { _ in }, path: path)
                    .environment(\.colorScheme, .dark))
            sheet.sheetPresentationController?.detents = [.large()]
            window.rootViewController?.present(sheet, animated: false)
            try await Task.sleep(for: .milliseconds(2000))
            try save(window, name: name)
            sheet.dismiss(animated: false)
            try await Task.sleep(for: .milliseconds(500))
        }
        // The project Ruimte, and its Git and Files as its pills open them.
        router.searchQuery = ""
        router.tab = .projects
        let ruimte = try #require(projects.open.first { $0.summary.projectId == "ruimte" })
        let sheets: [(String, ProjectSheet?)] = [
            ("P3", nil), ("G1", .git), ("F1", .files), ("L1", .launches), ("P6", .settings),
        ]
        for (name, sheet) in sheets {
            router.path = []
            try await Task.sleep(for: .milliseconds(800))
            router.openProject(ruimte.workspace(design.runtime)).pendingSheet = sheet
            try await Task.sleep(for: .milliseconds(2500))
            try save(window, name: name)
        }
        // Settings, the sheet behind the avatar, once the project's settings left by P6 are down.
        window.rootViewController?.dismiss(animated: false)
        router.path = []
        try await Task.sleep(for: .milliseconds(800))
        let settings = UIHostingController(rootView: MobileSettings(runtime: design.runtime, projects: projects))
        window.rootViewController?.present(settings, animated: false)
        try await Task.sleep(for: .milliseconds(1500))
        try save(window, name: "X1")
        settings.dismiss(animated: false)
        // The MacBook's own page.
        router.path = []
        router.tab = .machines
        try await Task.sleep(for: .milliseconds(800))
        router.showMachine("design-macbook-pro")
        try await Task.sleep(for: .milliseconds(2500))
        try save(window, name: "M2")
        // The settings of a chat in it, as its row's menu opens them over the list.
        router.path = []
        try await Task.sleep(for: .milliseconds(800))
        let workspace = router.openProject(ruimte.workspace(design.runtime)).workspace
        try await Task.sleep(for: .milliseconds(2000))
        if let item = workspace.item("composer-queue") {
            let sheet = UIHostingController(rootView: ViewSettingsSheet(workspace: workspace, item: item))
            sheet.sheetPresentationController?.detents = [.medium(), .large()]
            window.rootViewController?.present(sheet, animated: false)
            try await Task.sleep(for: .milliseconds(1500))
            try save(window, name: "P5")
            sheet.dismiss(animated: false)
            try await Task.sleep(for: .milliseconds(500))
        }
        // New view over the project, from its plus.
        let newView = UIHostingController(rootView: NewViewSheet(workspace: workspace) { _ in })
        newView.sheetPresentationController?.detents = [.medium(), .large()]
        window.rootViewController?.present(newView, animated: false)
        try await Task.sleep(for: .milliseconds(1500))
        try save(window, name: "P4")
        newView.dismiss(animated: false)
        try await Task.sleep(for: .milliseconds(500))
        // A chat of it, pushed from its list. This window never showed a keyboard, so its keyboard guide is the empty
        // rect a chat has to stand without.
        let views = [
            ("C1", "composer-queue"), ("C2", "release-notes"), ("V1", "main"), ("W1", "dev"), ("W2", "sketches"),
            ("W3", "sync-diagram"), ("W4", "mobile-design"),
        ]
        for (name, chat) in views {
            // V1 draws the canvas with its minimap on, as its menu (V-m2) shows it checked.
            UserDefaults.standard.set(name == "V1", forKey: Settings.canvasMinimap.name)
            defer { UserDefaults.standard.removeObject(forKey: Settings.canvasMinimap.name) }
            router.path = []
            try await Task.sleep(for: .milliseconds(800))
            router.openProject(ruimte.workspace(design.runtime))
            try await Task.sleep(for: .milliseconds(2000))
            router.show(
                ProjectViewTarget(machineID: ruimte.id.machineID, projectID: "ruimte", viewID: chat, itemID: chat),
                from: .projects)
            try await Task.sleep(for: .milliseconds(2000))
            try save(window, name: name)
        }
        // An approval that comes in while the queue chat is open, which the composer turns into.
        router.path = []
        try await Task.sleep(for: .milliseconds(800))
        router.openProject(ruimte.workspace(design.runtime))
        try await Task.sleep(for: .milliseconds(2000))
        router.show(
            ProjectViewTarget(
                machineID: ruimte.id.machineID, projectID: "ruimte", viewID: "composer-queue", itemID: "composer-queue"),
            from: .projects)
        try await Task.sleep(for: .milliseconds(2000))
        let liveApproval: JSONValue = .object([
            "id": .string("approval-live"), "kind": .string("approval"),
            "createdAt": .number(Date.now.timeIntervalSince1970 * 1000),
            "turnId": .string("turn-1"), "requestId": .string("live"), "toolUseId": .string("toolu-live"),
            "toolName": .string("Bash"), "input": .object(["command": .string("git worktree remove /tmp/bisect")]),
            "description": .string("Remove the temporary checkout"), "canAllowAlways": .bool(false),
            "decision": .string("pending"),
        ])
        design.push(
            ruimte.id.machineID, event: "chat.event",
            payload: .object([
                "chatId": .string("composer-queue"), "seq": .number(9_000),
                "event": .object(["type": .string("item"), "item": liveApproval]),
            ]))
        try await Task.sleep(for: .milliseconds(2000))
        try save(window, name: "C1-live")
        // To the Inbox with the tab bar, the chat left open under Projects, and in again from there.
        router.tab = .inbox
        try await Task.sleep(for: .milliseconds(800))
        router.show(
            ProjectViewTarget(
                machineID: ruimte.id.machineID, projectID: "ruimte", viewID: "composer-queue",
                itemID: "composer-queue"),
            from: .inbox)
        try await Task.sleep(for: .milliseconds(2500))
        try save(window, name: "C1-again")
        // What the queue chat opens over itself: its queue, plan, sub-agents, a fork and its messages.
        let chat = ChatModel(
            client: workspace.client, chatID: "composer-queue", machineID: workspace.session.machine.id)
        chat.start()
        defer { chat.stop() }
        // What `#` offers, as the chat's screen hands it the project's views.
        chat.referenceSource = ChatReferenceSource(
            items: { [weak workspace] in
                guard let workspace else { return [] }
                return ChatReferables.withReached(
                    ChatReferables.project(views: workspace.storedViews, chatID: "composer-queue"),
                    ownID: "ruimte", ownName: "Ruimte", reached: [])
            },
            viewReferences: { true })
        try await Task.sleep(for: .milliseconds(1500))
        let marks = ChatForking.marks(entries: chat.presentation.entries)
        let pages: [(String, AnyView)] = [
            ("C4", AnyView(ChatQueueSheet(model: chat, edited: {}))),
            (
                "C5",
                AnyView(
                    PlanSheet(
                        store: workspace.session.plans, chatID: "composer-queue", chatTitle: "iOS composer queue",
                        model: chat))
            ),
            ("C3", AnyView(ChatContextPicker(model: chat, kind: "@", choose: { _ in }))),
            ("C9", AnyView(ChatContextPicker(model: chat, kind: "#", choose: { _ in }))),
            (
                "C7",
                AnyView(
                    ChatForkSheet(
                        model: chat, turnID: "turn-0", originalTitle: "iOS composer queue", origin: nil,
                        forked: { _ in }
                    ))
            ),
            (
                "C8",
                AnyView(
                    ChatMessageIndex(
                        marks: marks, onScreen: [], olderCursor: nil, presentation: chat.presentation, loadOlder: {},
                        jump: { _ in }, fork: { _ in }))
            ),
        ]
        // A launch's output, its editor and the approval a changed command waits on.
        let launches = ProjectLaunches(
            client: workspace.client, projectID: "ruimte", folder: "/Users/design/Development/Projects/ruimte")
        launches.start()
        defer { launches.stop() }
        try await Task.sleep(for: .milliseconds(1500))
        let held = LaunchHeld(
            launchId: "release-check", command: "bun run check", cwd: "~/Development/Projects/ruimte",
            env: ["CI": "1"])
        let card = LaunchApproval(
            requestId: "card", projectId: "ruimte", launchId: "release-check", name: "Release check",
            chatId: "composer-queue", held: [held], restart: false, changed: false, createdAt: 0, expiresAt: 1)
        // Follows no cards, so the sample card reads as standing.
        let unread = ProjectLaunches(client: workspace.client, projectID: "ruimte", folder: "")
        let proposals = ProposalStore(client: workspace.client)
        proposals.setLaunches(LaunchApprovals(approvals: .array([try JSONValue(encoding: card)])))
        let launchPages: [(String, AnyView)] = [
            ("L2", AnyView(NavigationStack { LaunchOutputPage(store: launches, launchID: "dev") })),
            ("L3", AnyView(LaunchEditorSheet(store: launches, launchID: "dev"))),
            ("L4", AnyView(LaunchApprovalSheet(held: [held], onApprove: {}, onCancel: {}))),
            ("L5", AnyView(LaunchCardSheet(store: unread, card: card))),
            (
                "L6",
                AnyView(
                    ChatProposalDock(
                        store: proposals, chatID: "composer-queue", client: workspace.client, connected: true))
            ),
        ]
        for (name, page) in pages + launchPages {
            let sheet = UIHostingController(rootView: page.environment(\.colorScheme, .dark))
            sheet.sheetPresentationController?.detents = [.medium(), .large()]
            window.rootViewController?.present(sheet, animated: false)
            try await Task.sleep(for: .milliseconds(1500))
            try save(window, name: name)
            sheet.dismiss(animated: false)
            try await Task.sleep(for: .milliseconds(500))
        }
        // The sub-agents, pushed from the chat as the app pushes them.
        let subagents = UIHostingController(
            rootView: Pushed {
                SubagentListPage(
                    model: chat, tasks: workspace.session.tasks, session: workspace.session,
                    chatTitle: "iOS composer queue")
            }
            .environment(\.colorScheme, .dark))
        subagents.modalPresentationStyle = .fullScreen
        window.rootViewController?.present(subagents, animated: false)
        try await Task.sleep(for: .milliseconds(2000))
        try save(window, name: "C6")
        subagents.dismiss(animated: false)
        try await Task.sleep(for: .milliseconds(500))
        try await canvasStates(workspace: workspace, in: window)
        print("design-unanswered \(design.unanswered.sorted())")
        for (type, problem) in design.invalid { print("design-invalid \(type): \(problem)") }
    }

    /// The canvas Main in the states a gesture puts it in: a node selected, two selected while selecting more, a line
    /// on its way, adding, a node opened over it and the canvas as a list.
    private func canvasStates(workspace: MobileWorkspace, in window: UIWindow) async throws {
        let main = try #require(workspace.item("main"))
        let states: [(String, CanvasPreset)] = [
            ("V2", CanvasPreset(selection: ["composer-queue"])),
            ("V3", CanvasPreset(selection: ["composer-queue", "ideas"], selectingMore: true)),
            ("V4", CanvasPreset(line: CanvasLinePreset(from: "composer-queue", to: "release-check"))),
            ("V5", CanvasPreset()),
            ("V6", CanvasPreset(opened: "composer-queue")),
            ("V7", CanvasPreset(listed: true)),
        ]
        for (name, preset) in states {
            let host = UIHostingController(
                rootView: Pushed {
                    ProjectItemPage(workspace: workspace, item: main, showsProject: true, canvasPreset: preset)
                }
                .environment(\.colorScheme, .dark))
            host.overrideUserInterfaceStyle = .dark
            host.modalPresentationStyle = .fullScreen
            window.rootViewController?.present(host, animated: false)
            try await Task.sleep(for: .milliseconds(2500))
            if name == "V5" {
                let sheet = UIHostingController(
                    rootView: CanvasAddSheet(workspace: workspace, viewID: "main", center: nil) { _ in }
                        .environment(\.colorScheme, .dark))
                sheet.sheetPresentationController?.detents = [.medium()]
                host.present(sheet, animated: false)
                try await Task.sleep(for: .milliseconds(1500))
            }
            try save(window, name: name)
            host.presentedViewController?.dismiss(animated: false)
            try await Task.sleep(for: .milliseconds(500))
            host.dismiss(animated: false)
            try await Task.sleep(for: .milliseconds(1000))
        }
    }

    private func save(_ window: UIWindow, name: String) throws {
        let image = UIGraphicsImageRenderer(bounds: window.bounds).image { _ in
            window.drawHierarchy(in: window.bounds, afterScreenUpdates: true)
        }
        let folder = URL(fileURLWithPath: try #require(Self.folder), isDirectory: true)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        try #require(image.pngData()).write(to: folder.appendingPathComponent("\(name).png"))
        let fields = Self.views(in: window).compactMap { $0 as? UISearchTextField }.filter { field in
            sequence(first: field as UIView, next: \.superview).allSatisfy { !$0.isHidden && $0.alpha > 0.01 }
        }
        print("design-search \(name): \(fields.map { $0.convert($0.bounds, to: window) })")
    }

    private static func views(in view: UIView) -> [UIView] { [view] + view.subviews.flatMap(views) }
}
