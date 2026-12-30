import RuimtePulsar
import RuimteShared
import SwiftUI
import UIKit

struct AppHome: View {
    @Bindable var runtime: AppRuntime
    @State private var projects: UnifiedProjects
    @State private var window: UIWindow?
    @State private var settings = false
    @State private var addingMachine = false
    @State private var now = NowModel()
    @State private var onboarding = Onboarding()
    @State private var router = PhoneRouter()
    @State private var padRouter = PadRouter()
    @State private var sceneID: String
    @State private var voiceScene: VoiceScene
    @Environment(\.scenePhase) private var phase
    @AppStorage(Settings.appearance) private var appearance
    /// Where a window a person asked for starts.
    private let opening: ScenePlace?

    init(runtime: AppRuntime, projects: UnifiedProjects = UnifiedProjects(), opening: ScenePlace? = nil) {
        self.runtime = runtime
        self.opening = opening
        _projects = State(initialValue: projects)
        let sceneID = UUID().uuidString
        _sceneID = State(initialValue: sceneID)
        _voiceScene = State(initialValue: VoiceScene(id: sceneID))
    }

    private var hasWorkspace: Bool { runtime.account != nil || !runtime.machines.isEmpty }
    private var onboardingStep: OnboardingStep {
        onboarding.step(
            signedIn: runtime.account != nil, machines: runtime.machinesLoaded ? runtime.machines.count : 0,
            notificationsEnabled: runtime.notifications.enabled)
    }
    private var machineRevision: String {
        ([runtime.key?.publicKey ?? "", String(runtime.connectionRevision)]
            + runtime.machines.map {
                "\($0.id):\($0.publicKey):\($0.brokerUrl ?? ""):\($0.name)"
            }).joined(separator: "|")
    }

    var body: some View {
        Group {
            if onboardingStep == .machine {
                MachineStepPage(runtime: runtime, onboarding: onboarding)
            } else if onboardingStep == .notifications {
                notificationStep
            } else if usesSidebar {
                PadHome(
                    runtime: runtime, projects: projects, now: now, router: padRouter,
                    showSettings: { settings = true }, addMachine: { addingMachine = true })
            } else if hasWorkspace {
                PhoneHome(
                    runtime: runtime, projects: projects, now: now, router: router,
                    showSettings: { settings = true }, addMachine: { addingMachine = true })
            } else {
                NavigationStack {
                    WelcomePage(runtime: runtime, window: window, begin: onboarding.begin)
                }
                .containerBackground(MobileStyle.surface, for: .navigation)
            }
        }
        .environment(\.openMobileWorkspace, OpenMobileWorkspaceAction(id: sceneID, action: openWorkspace))
        .environment(\.voiceScene, voiceScene)
        .sheet(isPresented: voicePanel) { VoicePanel(runtime: runtime, scene: voiceScene) }
        .background { VoiceKeyWatch(runtime: runtime) }
        .onAppear { voiceScene.startingPoint = { [runtime, now] in runtime.voiceStartingPoint(now: now) } }
        .onChange(of: window) { _, window in
            guard let window, runtime.voice.declaresMicrophone else { return }
            VoiceKeyCommand.install(in: window, scene: voiceScene)
        }
        .mobileSheet(isPresented: $addingMachine) { AddMachineSheet(runtime: runtime) }
        .mobileSheet(isPresented: $settings) { MobileSettings(runtime: runtime, projects: projects) }
        .id(runtime.account?.id ?? "signed-out")
        .background(PresentationWindow { window = $0 }.frame(width: 0, height: 0))
        .task {
            await runtime.start()
            await runtime.notifications.restore()
        }
        .task(id: machineRevision) {
            projects.reconcile(runtime: runtime)
            now.reconcile(runtime: runtime)
        }
        .background { NowFollower(runtime: runtime, now: now) }
        .modifier(SceneRestoration(runtime: runtime, router: router, padRouter: padRouter, opening: opening))
        .modifier(
            AppDoorWatch(runtime: runtime, now: now, router: router, padRouter: padRouter, voiceScene: voiceScene) {
                settings = false
                addingMachine = false
            }
        )
        .environment(\.machineSessions, MachineSessions(runtime: runtime))
        .onOpenURL { url in
            SplashScreen.shared.skip()
            if url == VoiceLiveAttributes.url {
                voiceScene.showPanel()
            } else {
                runtime.notifications.openActivityURL(url, in: sceneID)
            }
        }
        .preferredColorScheme(appearance.colorScheme)
        .onChange(of: runtime.account?.id) { before, _ in
            // The first account finds the routers new, and may arrive together with a place to land on.
            guard before != nil else { return }
            router = PhoneRouter()
            padRouter = PadRouter()
        }
        // The account decides which page there is, so before it is read there is none to land on.
        .onChange(of: runtime.initialized || runtime.problem != nil, initial: true) { _, drawn in
            if drawn { SplashScreen.shared.appArrived() }
        }
        .onChange(of: runtime.notifications.enabled) { _, enabled in
            if enabled { onboarding.finish() }
        }
        .onChange(of: stand) { before, now in
            if before.left(for: now) { runtime.notifications.movedOn(in: sceneID) }
        }
        .onReceive(NotificationCenter.default.publisher(for: UITextView.textDidChangeNotification), perform: typed)
        .onReceive(NotificationCenter.default.publisher(for: UITextField.textDidChangeNotification), perform: typed)
        // Initial, since a tap may be what opens the window.
        .onChange(
            of: runtime.notifications.destination(in: sceneID, active: phase == .active), initial: true
        ) { _, destination in
            guard destination != nil,
                let destination = runtime.notifications.take(in: sceneID, active: phase == .active)
            else { return }
            SplashScreen.shared.skip()
            settings = false
            addingMachine = false
            // The page looks its node up in Now, which may not have heard yet of a machine that arrived with it.
            now.reconcile(runtime: runtime)
            let place = HomeChatMemory().place(
                of: destination.nodeID, on: destination.machineID,
                subagents: runtime.session(machineID: destination.machineID)?.attention.subagents ?? [:])
            if MobileDevice.isPad {
                padRouter.open(destination, onHome: place)
            } else {
                let waits = now.board.needsYou.contains {
                    $0.target.machineID == destination.machineID && $0.target.itemID == destination.nodeID
                }
                router.open(destination, waits: waits, onHome: place)
            }
        }
        .onChange(of: phase, initial: true) { _, current in
            runtime.connections.setScene(sceneID, foreground: current != .background)
            if current == .active {
                Task { await runtime.notifications.syncBadge(liveKeys: now.attentionKeys) }
                // A quiet board changes nothing, and its widget would look older than it is.
                if now.loaded { NeedsYouWidgetRecorder.record(now) }
            }
            if current == .background, !runtime.machines.isEmpty { UsageWidgetRefresh.schedule() }
        }
        .onDisappear {
            projects.stop()
            now.stop()
            runtime.voice.stop(scene: sceneID)
            runtime.connections.setScene(sceneID, foreground: false)
        }
    }

    private var voicePanel: Binding<Bool> {
        Binding(get: { voiceScene.showsPanel }, set: { voiceScene.showsPanel = $0 })
    }
    private var usesSidebar: Bool { MobileDevice.isPad && hasWorkspace }

    /// What the person has on screen here, the sheets over it included.
    private var stand: WindowStand {
        let stand = MobileDevice.isPad ? padRouter.stand : router.stand
        return WindowStand(
            landings: stand.landings, shown: stand.shown + [settings, addingMachine, voiceScene.showsPanel])
    }

    private func typed(_ change: Notification) {
        guard let window, (change.object as? UIView)?.window === window else { return }
        runtime.notifications.movedOn(in: sceneID)
    }

    private var notificationStep: some View {
        NotificationStepPage(coordinator: runtime.notifications, onboarding: onboarding)
    }

    private func openWorkspace(_ workspace: MobileWorkspace, view: String?) {
        if MobileDevice.isPad {
            padRouter.openProject(workspace, view: view)
        } else {
            // The stack animates its push itself. Inside an animation of ours the page's bar items would animate in
            // after it starts instead of being there for the bar to morph into.
            router.openProject(workspace, view: view)
        }
    }
}

struct RecentProjectsPage: View {
    let runtime: AppRuntime
    let projects: UnifiedProjects
    @State private var search = ""

    var body: some View {
        MobileList {
            let visible = projects.recent.filter { $0.matches(search) }
            if !visible.isEmpty {
                Section { ProjectLinks(runtime: runtime, rows: visible) }
                    .listSectionSeparator(.hidden, edges: .top)
            } else if projects.loading {
                MobileLoadingRow(String(localized: "Loading projects")).frame(maxWidth: .infinity, minHeight: 120)
                    .listRowBackground(Color.clear).listRowSeparator(.hidden)
            } else if !search.isEmpty {
                ContentUnavailableView.search(for: search)
                    .listRowBackground(Color.clear).listRowSeparator(.hidden)
            } else {
                ContentUnavailableView(String(localized: "No recent projects"), lucideIcon: "clock-arrow-left")
                    .listRowBackground(Color.clear).listRowSeparator(.hidden)
            }
        }
        .modifier(ProjectListWidth())
        .navigationTitle("Recent")
        .navigationBarTitleDisplayMode(.inline)
        .searchable(text: $search, prompt: "Search projects or machines")
        .refreshable { await projects.refresh() }
    }
}

struct ProjectListWidth: ViewModifier {
    @Environment(\.horizontalSizeClass) private var sizeClass

    func body(content: Content) -> some View {
        if sizeClass == .regular {
            GeometryReader { geometry in
                let width = geometry.size.width - geometry.safeAreaInsets.leading - geometry.safeAreaInsets.trailing
                content.safeAreaPadding(.horizontal, max(0, (width - 760) / 2))
            }
        } else {
            content
        }
    }
}

struct ProjectLinks: View {
    let runtime: AppRuntime
    let rows: [UnifiedProjectRow]
    @Environment(\.openMobileWorkspace) private var openWorkspace
    var body: some View {
        ForEach(rows) { row in
            Button {
                openWorkspace(row.workspace(runtime))
            } label: {
                ProjectHomeRow(
                    summary: row.summary, machine: row.machine.name, connected: row.connected,
                    session: runtime.session(for: row.machine)
                )
                .modifier(MobileSidebarLabel())
            }
            .modifier(MobileSidebarRow())
            .accessibilityIdentifier("projects.project.\(row.id.projectID)")
        }
    }
}

struct ProjectHomeRow: View {
    let summary: ProjectSummary
    let machine: String
    let connected: Bool
    var session: SharedMachineSession? = nil
    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 12) {
            Group {
                if case .image = summary.icon, let session {
                    ProjectArtwork(session: session, project: summary, size: 32)
                } else {
                    ProjectHomeGlyph(summary: summary)
                }
            }
            .centeredOnFirstLine(of: .callout)
            VStack(alignment: .leading, spacing: 2) {
                Text(summary.name)
                    .font(.callout).foregroundStyle(MobileStyle.text).lineLimit(1).truncationMode(.tail)
                HStack(spacing: 5) {
                    ProjectMachineGlyph(icon: session?.icons.icon)
                    Text(machine).truncationMode(.tail)
                    if !connected { Text("· Offline").fixedSize() }
                }.font(.caption).foregroundStyle(MobileStyle.muted).lineLimit(1)
            }
        }.frame(minHeight: 44)
    }
}

private struct ProjectMachineGlyph: View {
    let icon: MachineIcon?
    @ScaledMetric(relativeTo: .caption) private var size = 12.0

    var body: some View {
        LucideIcon(name: icon?.value ?? "server", size: size).accessibilityHidden(true)
    }
}

private struct ProjectHomeGlyph: View {
    let summary: ProjectSummary

    var body: some View {
        Group {
            if case .lucide(let icon) = summary.icon {
                LucideIcon(name: icon.value, size: 20).foregroundStyle(MobileStyle.accent)
            } else {
                Text(summary.initial).font(.title3.weight(.semibold)).foregroundStyle(MobileStyle.accent)
            }
        }
        .frame(width: 32, height: 32)
        .accessibilityHidden(true)
    }
}

/// Reports the window it stands in, which SwiftUI does not name.
struct PresentationWindow: UIViewRepresentable {
    let found: (UIWindow?) -> Void
    func makeUIView(context: Context) -> Reader {
        let view = Reader()
        view.found = found
        return view
    }
    func updateUIView(_ view: Reader, context: Context) { view.found = found }
    final class Reader: UIView {
        var found: ((UIWindow?) -> Void)?
        override func didMoveToWindow() {
            super.didMoveToWindow()
            found?(window)
        }
    }
}

/// Passes what the machines report on to the widgets, the badge and the sounds. In a view of its own, since every event
/// of a machine changes the entries and the root would draw the whole app again for each.
private struct NowFollower: View {
    let runtime: AppRuntime
    let now: NowModel

    var body: some View {
        Color.clear
            .onChange(of: now.entries) { record() }
            // A machine whose last project closed while this phone was away answers without changing the entries.
            .onChange(of: now.unheard) { record() }
            .task(id: now.attentionKeys) { await runtime.notifications.syncBadge(liveKeys: now.attentionKeys) }
            .accessibilityHidden(true)
    }

    private func record() {
        guard now.loaded else { return }
        ProjectWidgetRecorder.record(now)
        NeedsYouWidgetRecorder.record(now)
        ChatTargetRecorder.record(now)
        NotificationSounds.recordNodes(
            now.entries.map { ($0.target.machineID, $0.target.itemID, $0.target.projectID) }, unheard: now.unheard)
    }
}
