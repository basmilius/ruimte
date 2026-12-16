import Foundation
import RuimtePulsar
import RuimteTransport
import SwiftUI
import Testing
import UIKit

@testable import Ruimte

/// Renders the pages behind a project's pills and menus (Git, Files, Usage, Processes, Output, Launches) against
/// machines that answer from the design's sample data, each pushed as the app pushes it, to PNG files beside the
/// design. Runs only when `RUIMTE_DESIGN_SNAPSHOTS` names a folder.
@Suite(.serialized) @MainActor struct DesignPageSnapshots {
    private nonisolated static let folder = ProcessInfo.processInfo.environment["RUIMTE_DESIGN_SNAPSHOTS"]

    @Test(.enabled(if: folder != nil)) func pages() async throws {
        let domain = "DesignPageSnapshots.\(UUID().uuidString)"
        let defaults = try #require(UserDefaults(suiteName: domain))
        defer { defaults.removePersistentDomain(forName: domain) }
        let design = DesignMachines(
            order: ["MacBook Pro", "Mac mini"],
            answers: [
                "MacBook Pro": { request, payload in
                    DesignPagesSample.answer(request, payload) ?? DesignSample.macBook(request, payload)
                },
                "Mac mini": DesignSample.macMini,
            ],
            offline: [])
        defer { design.shutdown() }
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
        for _ in 0..<50 where !projects.open.contains(where: { $0.summary.projectId == "ruimte" }) {
            try await Task.sleep(for: .milliseconds(200))
        }
        router.tab = .projects
        let ruimte = try #require(projects.open.first { $0.summary.projectId == "ruimte" })
        let workspace = router.openProject(ruimte.workspace(design.runtime)).workspace
        try await Task.sleep(for: .milliseconds(2500))
        let client = workspace.client
        let project = FilesProject(workspace: workspace)

        let repositories = GitRepositories()
        let running = Task { await repositories.run(client: client, folder: DesignPagesSample.ruimte) }
        defer { running.cancel() }
        let several = GitRepositories()
        let severalRunning = Task { await several.run(client: client, folder: DesignPagesSample.workspace) }
        defer { severalRunning.cancel() }
        let worktrees = GitWorktreesState(repo: DesignPagesSample.ruimte)
        await worktrees.load(client: client)
        try await Task.sleep(for: .milliseconds(1500))
        let commit = GitCommitModel(repositories: repositories)
        let sessions = repositories.checkouts.flatMap { checkout in
            GitChangeTree.entries([checkout], named: false, untracked: false)
        }
        let pills = GitDiffTarget(
            cwd: DesignPagesSample.ruimte, path: "apps/ios/App/Sessions/ChatComposerPills.swift", staged: true,
            commit: nil)

        let shots: [(String, AnyView)] = [
            (
                "G2",
                AnyView(GitPage(client: client, folder: DesignPagesSample.workspace, workspace: workspace))
            ),
            (
                "G4",
                AnyView(
                    GitDiffPage(
                        client: client, target: pills, siblings: sessions.map(\.target), repositories: repositories,
                        project: project))
            ),
            (
                "G5",
                AnyView(
                    GitDiffPage(
                        client: client,
                        target: GitDiffTarget(
                            cwd: DesignPagesSample.ruimte, path: nil, staged: false, commit: "df309c1"),
                        project: project))
            ),
            (
                "G6",
                AnyView(
                    GitConflictFilePage(
                        client: client, session: several.conflicts[path: DesignPagesSample.adecore],
                        path: "packages/ui/src/menu/Menu.tsx"))
            ),
            (
                "G7",
                AnyView(
                    GitChangeFolderPage(
                        client: client, repositories: repositories, untracked: false,
                        prefix: "apps/ios/App/Sessions", onDiff: { _ in }, onDiscard: { _ in }, jump: { _ in },
                        project: project, commit: commit))
            ),
        ]
        let files: [(String, AnyView)] = [
            (
                "F3",
                AnyView(
                    FileGrepPage(client: client, cwd: DesignPagesSample.ruimte, project: project, query: "queuePill"))
            ),
            (
                "F5",
                AnyView(
                    FileContentPage(
                        client: client, path: "\(DesignPagesSample.ruimte)/apps/ios/README.md", project: project))
            ),
            (
                "F6",
                AnyView(
                    MachineFilesPage(
                        client: client, path: "\(DesignPagesSample.ruimte)/apps/ios", project: project,
                        marks: repositories
                    )
                    .environment(\.filesTrail, FilesTrail()))
            ),
        ]
        let launches = ProjectLaunches(client: client, projectID: "ruimte", folder: DesignPagesSample.ruimte)
        launches.start()
        defer { launches.stop() }
        try await Task.sleep(for: .milliseconds(1500))
        let output = OutputContext(workspace: workspace)
        let launchPages: [(String, AnyView)] = [
            ("L2", AnyView(LaunchOutputPage(store: launches, launchID: "dev"))),
            // A launch whose command runs on a simulator the machine has, which Show device opens.
            ("L2-device", AnyView(LaunchOutputPage(store: launches, launchID: "ios-build"))),
            (
                "Q1",
                AnyView(
                    ProcessesPage(
                        client: client, titles: workspace.nodeTitles, machineName: "MacBook Pro", openView: { _ in }))
            ),
            ("R1", AnyView(OutputPage(context: output, projectID: "ruimte", projectName: "Ruimte"))),
            ("R2", AnyView(OutputItemPage(context: output, artifactID: "release-report", title: "Release report"))),
        ]
        for (name, page) in shots + files + launchPages {
            try await show(Pushed { page }, in: window, name: name)
        }
        // Usage from the top, at its tiles and breakdown, and at its limits.
        let machines = [
            UsageMachine(id: "design-macbook-pro", name: "MacBook Pro", client: client),
            UsageMachine(id: "design-mac-mini", name: "Mac mini", client: client),
        ]
        for (name, offset) in [("U1", 0.0), ("U2", 900), ("U3", 1_900)] {
            try await show(
                Pushed { MachineUsagePage(client: client, machineName: "MacBook Pro", machines: machines) },
                in: window, name: name
            ) {
                guard offset > 0 else { return }
                for scroll in Self.views(in: window).compactMap({ $0 as? UIScrollView })
                where scroll.contentSize.height > scroll.bounds.height + 200 {
                    let bottom = scroll.contentSize.height - scroll.bounds.height + scroll.adjustedContentInset.bottom
                    scroll.setContentOffset(CGPoint(x: 0, y: min(offset, bottom)), animated: false)
                }
            }
        }
        // The filter of Files with a name typed, as the machine answers it.
        try await show(Pushed { ProjectFilesPage(workspace: workspace) }, in: window, name: "F2") {
            for field in Self.views(in: window).compactMap({ $0 as? UISearchTextField }) {
                field.text = "Composer"
                field.sendActions(for: .editingChanged)
                NotificationCenter.default.post(name: UITextField.textDidChangeNotification, object: field)
            }
        }
        let sheets: [(String, AnyView)] = [
            (
                "G3",
                AnyView(
                    GitBranchSheet(
                        client: client, repositories: repositories, folder: DesignPagesSample.ruimte,
                        worktrees: worktrees, root: nil, workspace: workspace, switchRoot: { _ in }))
            ),
            ("L3", AnyView(LaunchEditorSheet(store: launches, launchID: "dev"))),
            (
                "L4",
                AnyView(
                    LaunchApprovalSheet(
                        held: [
                            LaunchHeld(
                                launchId: "release-check", command: "bun run check",
                                cwd: "~/Development/Projects/ruimte", env: ["CI": "1"])
                        ], onApprove: {}, onCancel: {}))
            ),
        ]
        for (name, page) in sheets {
            try await show(page, in: window, name: name, sheet: true)
        }
        print("design-unanswered \(design.unanswered.sorted())")
        for (type, problem) in design.invalid { print("design-invalid \(type): \(problem)") }
    }

    /// The pages behind a machine's page and Settings: a CLI and one of its accounts, devices, access, storage, adding a
    /// machine, the account, notifications and their sound packs, About, and Files and Git.
    @Test(.enabled(if: folder != nil)) func machineAndSettings() async throws {
        let domain = "DesignPageSnapshots.\(UUID().uuidString)"
        let defaults = try #require(UserDefaults(suiteName: domain))
        defer { defaults.removePersistentDomain(forName: domain) }
        let design = DesignMachines(
            order: ["MacBook Pro", "Mac mini"],
            answers: [
                "MacBook Pro": { request, payload in
                    DesignPagesSample.answer(request, payload) ?? DesignSample.macBook(request, payload)
                },
                "Mac mini": DesignSample.macMini,
            ],
            offline: ["Studio"])
        defer { design.shutdown() }
        design.runtime.account = Account(id: "design", provider: .apple, login: nil)
        let projects = UnifiedProjects(defaults: defaults)
        let scene = try #require(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        let window = UIWindow(windowScene: scene)
        window.windowLevel = .alert + 1
        window.overrideUserInterfaceStyle = .dark
        window.rootViewController = UIHostingController(rootView: MobileStyle.surface.ignoresSafeArea())
        window.isHidden = false
        defer { window.isHidden = true }
        projects.reconcile(runtime: design.runtime)
        let machine = try #require(design.machines.first { $0.name == "MacBook Pro" })
        let session = design.runtime.session(for: machine)
        let lease = MachineNavigationLease(session)
        defer { _ = lease }
        for _ in 0..<50 where !session.connected || projects.open.count < 4 {
            try await Task.sleep(for: .milliseconds(200))
        }
        let agents = MachineAgentsModel(client: session.rpc)
        await agents.load()
        let claude = try #require(agents.agents.first { $0.kind == "claude" })
        let devices = MachineDevices(client: session.rpc)
        let machineProjects = MachineProjectList(session: session)
        machineProjects.follow()
        defer { machineProjects.unfollow() }
        let notificationDefaults = try #require(UserDefaults(suiteName: "\(domain).push"))
        defer { notificationDefaults.removePersistentDomain(forName: "\(domain).push") }
        notificationDefaults.set(true, forKey: "ruimte.push.enabled")
        var preferences = NotificationPreferences()
        preferences.quietHours = QuietHours(on: true)
        preferences.set(.needsYou, machineID: machine.id, projectID: "adecore")
        preferences.set(.off, machineID: machine.id, projectID: "language-server-php")
        preferences.save(notificationDefaults)
        let notifications = NotificationCoordinator(
            runtime: design.runtime, defaults: notificationDefaults, store: { try SharedPushStore() },
            api: PushAPI(baseURL: design.runtime.client.baseURL))
        let packs = NotificationSounds.customPacks
        defer { NotificationSounds.customPacks = packs }
        let pack = NotificationSounds.CustomPack(
            id: "custom-design", name: "My pack",
            files: ["question": "ping.caf", "error": "knock-soft.caf", "finished": "done.caf"], muted: ["limit"])
        NotificationSounds.customPacks = [pack]
        try await Task.sleep(for: .milliseconds(1000))

        let pages: [(String, AnyView)] = [
            ("M3", AnyView(MachineAgentPage(session: session, model: agents, agent: claude))),
            ("M4", AnyView(MachineAccountPage(session: session, model: agents, kind: "claude", accountID: "work"))),
            ("M5", AnyView(MachineDevicesPage(session: session, devices: devices, projects: machineProjects))),
            (
                "M8",
                AnyView(
                    MachineStoragePage(session: session, machineName: "MacBook Pro", projects: machineProjects.listed))
            ),
            ("X2", AnyView(AccountSettingsPage(runtime: design.runtime, closeSettings: nil))),
            ("X3", AnyView(NotificationsSettingsPage(coordinator: notifications, projects: projects))),
            ("X4", AnyView(AboutPage())),
            ("X5", AnyView(FilesAndGitSettingsPage())),
            ("X6", AnyView(SoundPackPage())),
            ("P7", AnyView(SoundPackPage(project: (machine.id, "observatory")))),
            ("X7", AnyView(CustomSoundPackPage(pack: pack, changed: {}))),
        ]
        for (name, page) in pages {
            try await show(Pushed { page }, in: window, name: name)
        }
        let sheets: [(String, AnyView)] = [
            ("M6", AnyView(MachineAccessSheet(session: session, runtime: design.runtime, name: "MacBook Pro"))),
            ("M7", AnyView(AddMachineSheet(runtime: design.runtime))),
        ]
        for (name, page) in sheets {
            try await show(page, in: window, name: name, sheet: true)
        }
        print("design-unanswered \(design.unanswered.sorted())")
        for (type, problem) in design.invalid { print("design-invalid \(type): \(problem)") }
    }

    /// The views of other kinds as Ruimte opens them: a browser, a simulator with its tools and a document.
    @Test(.enabled(if: folder != nil)) func otherViews() async throws {
        let domain = "DesignPageSnapshots.\(UUID().uuidString)"
        let defaults = try #require(UserDefaults(suiteName: domain))
        defer { defaults.removePersistentDomain(forName: domain) }
        let design = DesignMachines(
            order: ["MacBook Pro", "Mac mini"],
            answers: [
                "MacBook Pro": { request, payload in
                    DesignPagesSample.views(request, payload) ?? DesignPagesSample.answer(request, payload)
                        ?? DesignSample.macBook(request, payload)
                },
                "Mac mini": DesignSample.macMini,
            ],
            offline: [])
        defer { design.shutdown() }
        let projects = UnifiedProjects(defaults: defaults)
        let router = PhoneRouter()
        let scene = try #require(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        let window = UIWindow(windowScene: scene)
        window.windowLevel = .alert + 1
        window.overrideUserInterfaceStyle = .dark
        window.rootViewController = UIHostingController(
            rootView: PhoneHome(
                runtime: design.runtime, projects: projects, now: NowModel(), router: router, showSettings: {},
                addMachine: {}))
        window.isHidden = false
        defer { window.isHidden = true }
        projects.reconcile(runtime: design.runtime)
        for _ in 0..<50 where !projects.open.contains(where: { $0.summary.projectId == "ruimte" }) {
            try await Task.sleep(for: .milliseconds(200))
        }
        router.tab = .projects
        let ruimte = try #require(projects.open.first { $0.summary.projectId == "ruimte" })
        let workspace = router.openProject(ruimte.workspace(design.runtime)).workspace
        try await Task.sleep(for: .milliseconds(2500))
        let machineID = ruimte.id.machineID
        for (name, id) in [("W5", "preview-view"), ("W6-page", "iphone-17-view"), ("W7", "release-doc")] {
            let item = try #require(workspace.item(id))
            try await show(
                Pushed { ProjectItemPage(workspace: workspace, item: item, showsProject: true) }, in: window,
                name: name
            ) {
                guard name == "W6-page" else { return }
                design.push(machineID, event: "device.frame", payload: Self.deviceFrame())
            }
        }
        // The simulator again, with its tools over it as the menu opens them.
        let device = try #require(
            try? JSONValue.object([
                "deviceId": .string("iphone-17"), "backendId": .string("simctl"), "platform": .string("ios"),
                "kind": .string("simulator"), "name": .string("iPhone 17"), "runtime": .string("iOS 27"),
                "state": .string("booted"),
                "capabilities": .object([
                    "boot": .bool(true), "shutdown": .bool(true), "stream": .bool(true), "input": .bool(true),
                    "screenshot": .bool(true), "tools": .array(DesignPagesSample.simulatorTools.map { .string($0) }),
                ]),
            ]).decoded(as: DeviceInfo.self))
        let item = try #require(workspace.item("iphone-17-view"))
        let host = UIHostingController(
            rootView: Pushed { ProjectItemPage(workspace: workspace, item: item, showsProject: true) }
                .environment(\.colorScheme, .dark))
        host.overrideUserInterfaceStyle = .dark
        host.modalPresentationStyle = .fullScreen
        window.rootViewController?.present(host, animated: false)
        try await Task.sleep(for: .milliseconds(1500))
        design.push(machineID, event: "device.frame", payload: Self.deviceFrame())
        let tools = UIHostingController(
            rootView: DeviceToolsSheet(
                client: workspace.client, device: device,
                page: DeviceViewTools(rotate: {}, shutDown: {}, erase: {})
            )
            .environment(\.colorScheme, .dark))
        tools.sheetPresentationController?.detents = [.medium()]
        host.present(tools, animated: false)
        try await Task.sleep(for: .milliseconds(2000))
        try save(window, name: "W6")
        tools.dismiss(animated: false)
        try await Task.sleep(for: .milliseconds(500))
        host.dismiss(animated: false)
        print("design-unanswered \(design.unanswered.sorted())")
        for (type, problem) in design.invalid { print("design-invalid \(type): \(problem)") }
    }

    /// A frame of the simulator's screen as the machine sends it: a JPEG of a home screen, in the frame event's fields.
    private static func deviceFrame() -> JSONValue {
        let size = CGSize(width: 393, height: 852)
        let image = UIGraphicsImageRenderer(size: size).image { context in
            UIColor(red: 0.16, green: 0.2, blue: 0.32, alpha: 1).setFill()
            context.fill(CGRect(origin: .zero, size: size))
            let colors: [UIColor] = [.systemBlue, .systemGreen, .systemOrange, .systemPink, .systemTeal, .systemIndigo]
            for index in 0..<16 {
                colors[index % colors.count].setFill()
                let frame = CGRect(
                    x: 30 + CGFloat(index % 4) * 88, y: 120 + CGFloat(index / 4) * 104, width: 64, height: 64)
                UIBezierPath(roundedRect: frame, cornerRadius: 15).fill()
            }
        }
        return .object([
            "deviceId": .string("iphone-17"), "backendId": .string("simctl"), "platform": .string("ios"),
            "sequence": .number(1), "width": .number(393), "height": .number(852), "format": .string("jpeg"),
            "data": .string(image.jpegData(compressionQuality: 0.8)?.base64EncodedString() ?? ""),
        ])
    }

    private func show(
        _ page: some View, in window: UIWindow, name: String, sheet: Bool = false, then act: () -> Void = {}
    ) async throws {
        let host = UIHostingController(rootView: page.environment(\.colorScheme, .dark))
        host.overrideUserInterfaceStyle = .dark
        if sheet {
            host.sheetPresentationController?.detents = [.large()]
        } else {
            host.modalPresentationStyle = .fullScreen
        }
        window.rootViewController?.present(host, animated: false)
        try await Task.sleep(for: .milliseconds(1500))
        act()
        try await Task.sleep(for: .milliseconds(1500))
        try save(window, name: name)
        host.dismiss(animated: false)
        try await Task.sleep(for: .milliseconds(500))
    }

    private func save(_ window: UIWindow, name: String) throws {
        let image = UIGraphicsImageRenderer(bounds: window.bounds).image { _ in
            window.drawHierarchy(in: window.bounds, afterScreenUpdates: true)
        }
        let folder = URL(fileURLWithPath: try #require(Self.folder), isDirectory: true)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        try #require(image.pngData()).write(to: folder.appendingPathComponent("\(name).png"))
    }

    private static func views(in view: UIView) -> [UIView] { [view] + view.subviews.flatMap(views) }
}

/// A page as the app pushes it: on a stack, with the way back.
struct Pushed<Page: View>: View {
    @ViewBuilder let page: Page
    @State private var shown = true

    var body: some View {
        NavigationStack {
            MobileStyle.surface.ignoresSafeArea()
                .navigationDestination(isPresented: $shown) { page }
        }
    }
}
