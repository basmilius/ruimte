import Foundation
import RuimtePulsar
import RuimteShared
import RuimteTransport
import SwiftUI
import Testing
import UIKit

@testable import Ruimte

/// Renders the first run, what the Inbox opens over itself (Needs you, a routine, New chat and Chat with), a project's
/// routines and landing in the app from a notification, against machines that answer from the design's sample data.
/// Runs only when `RUIMTE_DESIGN_SNAPSHOTS` names a folder.
@Suite(.serialized) @MainActor struct DesignOutsideSnapshots {
    private nonisolated static let folder = ProcessInfo.processInfo.environment["RUIMTE_DESIGN_SNAPSHOTS"]

    @Test(.enabled(if: folder != nil)) func startAndInbox() async throws {
        let domain = "DesignOutsideSnapshots.\(UUID().uuidString)"
        let defaults = try #require(UserDefaults(suiteName: domain))
        defer { defaults.removePersistentDomain(forName: domain) }
        let design = DesignMachines(
            order: ["MacBook Pro", "Mac mini"],
            answers: [
                "MacBook Pro": { request, payload in
                    DesignOutsideSample.answer(request, payload) ?? DesignSample.macBook(request, payload)
                },
                "Mac mini": DesignSample.macMini,
            ],
            offline: [])
        defer { design.shutdown() }
        let runtime = design.runtime
        let projects = UnifiedProjects(defaults: defaults)
        let now = NowModel()
        let router = PhoneRouter()

        let scene = try #require(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        let window = UIWindow(windowScene: scene)
        window.windowLevel = .alert + 1
        window.overrideUserInterfaceStyle = .dark
        window.rootViewController = UIHostingController(rootView: MobileStyle.surface.ignoresSafeArea())
        window.isHidden = false
        defer { window.isHidden = true }

        // The first run: the welcome, adding a machine and notifications.
        runtime.providers = [.apple, .github]
        try await show(
            NavigationStack { WelcomePage(runtime: runtime, window: window) }
                .containerBackground(MobileStyle.surface, for: .navigation), in: window, name: "S1")
        let onboarding = Onboarding(defaults: defaults)
        try await show(MachineStepPage(runtime: runtime, onboarding: onboarding), in: window, name: "S2")
        let pushDefaults = try #require(UserDefaults(suiteName: "\(domain).push"))
        defer { pushDefaults.removePersistentDomain(forName: "\(domain).push") }
        let notifications = NotificationCoordinator(
            runtime: runtime, defaults: pushDefaults, store: { try SharedPushStore() },
            api: PushAPI(baseURL: runtime.client.baseURL))
        try await show(
            NotificationStepPage(coordinator: notifications, onboarding: onboarding),
            in: window, name: "S3")

        window.rootViewController = UIHostingController(
            rootView: PhoneHome(
                runtime: runtime, projects: projects, now: now, router: router, showSettings: {}, addMachine: {}))
        projects.reconcile(runtime: runtime)
        now.reconcile(runtime: runtime)
        for _ in 0..<50 where now.board.needsYou.count < 2 || projects.open.count < 5 {
            try await Task.sleep(for: .milliseconds(200))
        }
        try await Task.sleep(for: .milliseconds(1000))
        let ruimte = try #require(projects.open.first { $0.summary.projectId == "ruimte" })
        let machineID = ruimte.id.machineID

        // Needs you over a chat, and over the project a notification landed on.
        router.tab = .projects
        router.show(
            ProjectViewTarget(
                machineID: machineID, projectID: "ruimte", viewID: "composer-queue", itemID: "composer-queue"),
            from: .projects)
        try await Task.sleep(for: .milliseconds(2000))
        router.needsYou = true
        try await Task.sleep(for: .milliseconds(2000))
        try save(window, name: "I2")
        router.needsYou = false
        try await Task.sleep(for: .milliseconds(800))
        router.path = []
        try await Task.sleep(for: .milliseconds(800))
        router.openProject(ruimte.workspace(runtime))
        try await Task.sleep(for: .milliseconds(2500))
        router.open(NotificationDestination(machineID: machineID, nodeID: "release-notes", target: "chat"), waits: true)
        try await Task.sleep(for: .milliseconds(2000))
        try save(window, name: "O3")
        router.needsYou = false
        try await Task.sleep(for: .milliseconds(800))

        // A project's routines, as its pill opens them, and a routine from there.
        router.showRoutines(RoutineFilter(machineID: machineID, projectID: "ruimte", name: "Ruimte"))
        try await Task.sleep(for: .milliseconds(2500))
        try save(window, name: "I8")
        router.show(.routine(RoutineTarget(machineID: machineID, projectID: "ruimte", routineID: "nightly-usage")))
        try await Task.sleep(for: .milliseconds(2000))
        try save(window, name: "I3")

        // New chat over the Inbox, and the accounts it picks from.
        router.path = []
        router.tab = .inbox
        try await Task.sleep(for: .milliseconds(1000))
        try await show(
            NowNewChatSheet(
                runtime: runtime, now: now,
                project: NowChatProject(machineID: machineID, projectID: "ruimte", name: "Ruimte"), opened: { _ in }),
            in: window, name: "I4", sheet: true)
        let session = try #require(runtime.session(machineID: machineID))
        let model = NowNewChatModel(machineID: machineID)
        model.projectID = "ruimte"
        await model.load(session)
        try await show(
            NavigationStack { NewChatAgentPage(model: model, project: nil, connected: true) }, in: window, name: "I5",
            sheet: true)
        print("design-unanswered \(design.unanswered.sorted())")
        for (type, problem) in design.invalid { print("design-invalid \(type): \(problem)") }
    }

    /// What the app draws outside itself, on a ground like the system's: the Live Activity on the lock screen, the
    /// compact island, and the Needs you and Working widgets. The notification's banner is the system's own.
    @Test(.enabled(if: folder != nil)) func outside() async throws {
        let scene = try #require(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        let window = UIWindow(windowScene: scene)
        window.windowLevel = .alert + 1
        window.overrideUserInterfaceStyle = .dark
        window.isHidden = false
        defer { window.isHidden = true }
        let started = Int64(Date.now.addingTimeInterval(-540).timeIntervalSince1970 * 1000)
        let agent = { (id: String, title: String, phase: String, minutes: Double) in
            JSONValue.object([
                "nodeId": .string(id), "target": .string("chat"), "title": .string(title), "phase": .string(phase),
                "startedAt": .number(((Date.now.timeIntervalSince1970 - minutes * 60) * 1000).rounded()),
            ])
        }
        let state = try JSONValue.object([
            "title": .string("MacBook Pro"), "phase": .string("needs-you"), "startedAt": .number(Double(started)),
            "runningCount": .number(3), "attentionCount": .number(1),
            "agents": .array([
                agent("release-notes", "Release notes", "needs-you", 2),
                agent("composer-queue", "iOS composer queue", "running", 9),
            ]),
        ]).decoded(as: PushActivityContent.self)
        let attributes = try JSONValue.object([
            "machineId": .string("design-macbook-pro"), "collapseId": .string(String(repeating: "a", count: 43)),
        ]).decoded(as: RuimteActivityAttributes.self)
        let lock = VStack(spacing: 0) {
            Text(verbatim: "9:41").font(.system(size: 96, weight: .semibold)).foregroundStyle(.white.opacity(0.9))
                .padding(.top, 100)
            Spacer()
            ActivityCard(state: state, attributes: attributes, stale: false)
                .padding(.horizontal, 16).padding(.vertical, 14)
                .background(RuimteColors.activityTint.onDark, in: RoundedRectangle(cornerRadius: 24))
                .padding(.horizontal, 10)
                .padding(.bottom, 160)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(LinearGradient(colors: [.indigo, .black], startPoint: .top, endPoint: .bottom))
        try await render(lock, in: window, name: "O1")

        let snapshot = NeedsYouWidgetSnapshot(
            items: [
                NeedsYouWidgetItem(
                    machineID: "mac", projectID: "ruimte", nodeID: "release-notes", target: "chat",
                    title: "Release notes", projectName: "Ruimte", detail: "bun run check"),
                NeedsYouWidgetItem(
                    machineID: "mini", projectID: "observatory", nodeID: "retention-job", target: "chat",
                    title: "Retention job", projectName: "Observatory", detail: "30 or 90 days?"),
            ], working: 3, workingProjects: 3)
        let entry = NeedsYouEntry(date: .now, snapshot: snapshot)
        let widget = { (content: AnyView, width: CGFloat) in
            content.padding(16).frame(width: width, height: 170)
                .background(Color(white: 0.13), in: RoundedRectangle(cornerRadius: 24))
        }
        let presentation = ActivityPresentation(state: state, stale: false)
        let home = VStack(spacing: 18) {
            HStack {
                ActivityMark(size: 16)
                Spacer()
                ActivityCompactCount(presentation: presentation)
            }
            .padding(.horizontal, 16)
            .frame(width: 200, height: 36)
            .background(.black, in: Capsule())
            .padding(.top, 12)
            widget(AnyView(NeedsYouListView(entry: entry)), 364)
            widget(AnyView(NeedsYouCountView(entry: entry)), 170)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.leading, 14)
            Spacer()
        }
        .environment(\.colorScheme, .dark)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(
            LinearGradient(
                colors: [Color(red: 0.1, green: 0.2, blue: 0.35), .black], startPoint: .top, endPoint: .bottom))
        try await render(home, in: window, name: "O2")
    }

    private func render(_ view: some View, in window: UIWindow, name: String) async throws {
        window.rootViewController = UIHostingController(rootView: view.ignoresSafeArea())
        try await Task.sleep(for: .milliseconds(1200))
        try save(window, name: name)
    }

    private func show(_ page: some View, in window: UIWindow, name: String, sheet: Bool = false) async throws {
        let host = UIHostingController(rootView: page.environment(\.colorScheme, .dark))
        host.overrideUserInterfaceStyle = .dark
        if sheet {
            host.sheetPresentationController?.detents = [.large()]
        } else {
            host.modalPresentationStyle = .fullScreen
        }
        window.rootViewController?.present(host, animated: false)
        try await Task.sleep(for: .milliseconds(2500))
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
}
