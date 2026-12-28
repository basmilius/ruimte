import RuimtePulsar
import SwiftUI

/// The content column beside the iPad's sidebar. Each page has a stack of its own, so a page pushed inside one never
/// outlives a switch to another.
struct PadDetailColumn: View {
    let runtime: AppRuntime
    let projects: UnifiedProjects
    let now: NowModel
    let scheduled: ScheduledModel
    let home: HomeModel
    @Bindable var router: PadRouter
    let open: (ProjectViewTarget) -> Void
    let addMachine: () -> Void
    @State private var diagnostics = false
    @State private var scheduledPath: [ScheduledRoute] = []
    @Environment(\.voiceScene) private var voiceScene

    var body: some View {
        content
            .mobileSheet(isPresented: $diagnostics) {
                ClosablePage(isPresented: $diagnostics) { ConnectionScreen(runtime: runtime) }
            }
    }

    @ViewBuilder private var content: some View {
        switch router.detail {
        case .now:
            NavigationStack(path: $router.conversations) {
                HomePage(
                    runtime: runtime, projects: projects, now: now, scheduled: scheduled, home: home,
                    doors: HomeDoors(
                        open: open,
                        openRoutine: { route in
                            scheduledPath = [route]
                            router.detail = .scheduled
                        },
                        openProject: openProject, openConversation: { router.conversations = [$0] },
                        addMachine: addMachine)
                )
                .toolbar {
                    sidebarToggle
                    HomeToolbar(
                        home: home, waiting: now.waiting(with: scheduled), large: false,
                        bars: !runtime.machines.isEmpty)
                }
                .navigationDestination(for: HomeConversation.self) { conversation in
                    HomeConversationPage(runtime: runtime, home: home, conversation: conversation, open: open)
                        .id(conversation)
                }
            }
        case .scheduled:
            NavigationStack(path: $scheduledPath) {
                ScheduledPage(
                    runtime: runtime, model: scheduled, open: { scheduledPath.append($0) }, addMachine: addMachine
                )
                .modifier(MobilePageSurface())
                .navigationTitle(String(localized: "Routines"))
                .toolbar { toolbar }
                .navigationDestination(for: ScheduledRoute.self) { route in
                    ScheduledDestination(
                        runtime: runtime, model: scheduled, route: route, open: { scheduledPath.append($0) })
                }
            }
        case .project:
            if let navigation = router.project {
                PadProjectCell(navigation: navigation, router: router, diagnostics: { diagnostics = true }) {
                    toolbar
                }
                .id(navigation.id)
            } else {
                NavigationStack {
                    ContentUnavailableView(
                        String(localized: "No project open"), lucideIcon: "folder",
                        description: Text("Choose a project in the sidebar.")
                    )
                    .modifier(MobilePageSurface())
                    .toolbar { toolbar }
                }
            }
        case .machines:
            PadMachinesPage(runtime: runtime, router: router, addMachine: addMachine)
        case .recentlyClosed:
            NavigationStack {
                RecentProjectsPage(runtime: runtime, projects: projects)
                    .toolbar { toolbar }
            }
        case .notification(let destination):
            NavigationStack {
                NotificationRoutePage(runtime: runtime, now: now, destination: destination, open: open)
                    .toolbar { toolbar }
            }
            .id(destination.id)
        }
    }

    /// What every page beside the sidebar has in its bar before its own: Needs you, the mic, and Git and Files while a
    /// project folder is open, each lit while it stands in the inspector. New chat and Search are the sidebar's; the
    /// project's launches and Output are in its menu.
    @ToolbarContentBuilder private var toolbar: some ToolbarContent {
        sidebarToggle
        NeedsYouToolbarItem(nodeID: router.shownID)
        if let voiceScene, runtime.showsVoice(in: voiceScene) {
            ToolbarItem(placement: .topBarTrailing) {
                VoiceMicButton(
                    voice: runtime.voice, scene: voiceScene,
                    target: voiceTarget ?? runtime.voiceStartingPoint(now: now))
            }
        }
        if router.offersFilesAndGit && router.detail == .project {
            ToolbarItem(placement: .topBarTrailing) {
                inspectorButton(.git, icon: "git-branch", label: "Git", id: "pad.git")
            }
            ToolbarItem(placement: .topBarTrailing) {
                inspectorButton(.files, icon: "folder", label: "Files", id: "pad.files")
            }
        }
    }

    @ToolbarContentBuilder private var sidebarToggle: some ToolbarContent {
        // In a window with one column the system's back button leads to the sidebar.
        if !router.sidebarShown && !router.compact {
            ToolbarItem(placement: .topBarLeading) { SidebarToggle(router: router, hides: false) }
        }
    }

    private func inspectorButton(
        _ panel: PadInspector, icon: String, label: LocalizedStringKey, id: String
    ) -> some View {
        let shown = router.inspector == panel
        return Button {
            router.toggle(panel)
        } label: {
            Image(lucide: icon).accessibilityLabel(Text(label))
        }
        .tint(shown ? MobileStyle.text : nil)
        .background(shown ? MobileStyle.text.opacity(0.2) : .clear, in: .circle)
        .accessibilityAddTraits(shown ? .isSelected : [])
        .accessibilityIdentifier(id)
    }

    /// The project in the sidebar, which the mic proposes to talk about.
    private var voiceTarget: VoiceScene.Place? {
        guard let navigation = router.project, router.detail == .project else { return nil }
        let workspace = navigation.workspace
        guard runtime.voice.offers(machineID: workspace.session.machine.id, client: workspace.client) else {
            return nil
        }
        return (VoiceTarget(workspace, shown: navigation.selectedViewID), workspace.session)
    }

    private func openProject(_ target: ProjectViewTarget) {
        guard let session = runtime.session(machineID: target.machineID) else { return }
        router.openProject(MobileWorkspace(session: session, projectID: target.projectID))
    }
}

/// The inspector beside the content, which stands on the split view itself: inside the content column it shared that
/// column's navigation, so what it pushed took the content's place.
struct PadInspectorPane: View {
    let router: PadRouter

    var body: some View {
        if case .subagent(let pane) = router.inspector {
            SubagentInspector(
                model: pane.model, crumb: pane.crumb, session: pane.session,
                openAsView: {
                    router.show(subagent: PadSubagent(chatID: pane.model.chatID, crumb: pane.crumb))
                },
                close: { router.inspector = nil }
            )
            .id(pane)
        } else if let navigation = router.project {
            let workspace = navigation.workspace
            NavigationStack {
                switch router.inspector {
                case .files:
                    ProjectFilesPage(
                        workspace: workspace, openView: { router.show(view: $0) },
                        openFile: { router.show(file: $0, line: $1) }, shownFile: router.file)
                case .git:
                    GitPage(
                        client: workspace.client, folder: workspace.folder, workspace: workspace,
                        openView: { router.show(view: $0) })
                case .subagent, nil:
                    EmptyView()
                }
            }
            .id("\(navigation.id):\(router.inspector == .git ? "git" : "files")")
            .modifier(InspectorEdge())
        }
    }
}

/// What the sidebar's project shows beside it: its selected view, a file the palette opened, or the card that says
/// its machine stopped answering.
private struct PadProjectCell<Bar: ToolbarContent>: View {
    let navigation: WorkspaceNavigation
    let router: PadRouter
    let diagnostics: () -> Void
    @ToolbarContentBuilder let toolbar: () -> Bar
    @Environment(\.canvasPreset) private var canvasPreset

    private var workspace: MobileWorkspace { navigation.workspace }

    var body: some View {
        NavigationStack {
            shown
                .modifier(MobilePageSurface())
                .toolbar(content: toolbar)
                .toolbarTitleMenu { OpenInNewWindowButton(place: router.place) }
        }
        .id(shownKey)
        .environment(\.projectNavigator, router)
        .opacity(workspace.session.lost ? 0.3 : 1)
        .allowsHitTesting(!workspace.session.lost)
        .overlay {
            if workspace.session.lost {
                MachineLostCard(session: workspace.session, diagnostics: diagnostics) { router.closeProject() }
            }
        }
        // A view opened from the sidebar's projects, Home or a notification leaves the project's page unpushed, so
        // the content opens the project and the view itself.
        .task { workspace.start() }
        // Not a task with an id: in a window with one column that one does not start again once the project is there.
        .onChange(of: workspace.ready, initial: true) { _, ready in
            guard ready else { return }
            Task { await router.openPending(in: navigation) }
        }
        .onChange(of: navigation.pendingViewID) { _, pending in
            guard workspace.ready, pending != nil else { return }
            Task { await router.openPending(in: navigation) }
        }
        .onChange(of: workspace.views.map(\.stableID)) { _, _ in
            guard workspace.ready else { return }
            router.forget { workspace.item($0) != nil }
        }
    }

    private var shownKey: String {
        router.file.map { "\($0):\(router.fileLine ?? 0)" } ?? router.subagent.map { "\($0.chatID)/\($0.crumb.id)" }
            ?? navigation.selectedViewID ?? ""
    }

    @ViewBuilder private var shown: some View {
        if let path = router.file {
            FileContentPage(
                client: workspace.client, path: path, initialLine: router.fileLine,
                project: FilesProject(workspace: workspace, openView: { router.show(view: $0) }))
        } else if !workspace.ready {
            opening
        } else if let subagent = router.subagent {
            PadSubagentPage(workspace: workspace, subagent: subagent) { router.show(view: subagent.chatID) }
        } else if let id = navigation.selectedViewID, let item = workspace.item(id) {
            // The sidebar does not name the project above the content, so the title does.
            ProjectItemPage(workspace: workspace, item: item, showsProject: true, canvasPreset: canvasPreset).id(id)
        } else {
            ContentUnavailableView(
                String(localized: "Select a view"), lucideIcon: "panel-left",
                description: Text("Choose a view in the sidebar to get started.")
            )
            .navigationTitle(workspace.title)
            .navigationBarTitleDisplayMode(.inline)
        }
    }

    private var opening: some View {
        WorkspaceOpeningStatus(
            workspace: workspace, failure: String(localized: "Could not open project"),
            opening: String(localized: "Opening project"))
    }
}

/// A sub-agent opened as a view of its own: its conversation, holding its chat while it shows.
private struct PadSubagentPage: View {
    let workspace: MobileWorkspace
    let subagent: PadSubagent
    let showChat: () -> Void
    /// Kept while a page this one opened covers it, since dropping it would take that page away too.
    @State private var model: ChatModel?
    @State private var holding = false

    var body: some View {
        Group {
            if let model {
                SubagentOpener(model: model, crumb: subagent.crumb, session: workspace.session) { opener in
                    SubagentConversationPage(
                        model: opener, crumb: subagent.crumb, session: workspace.session, root: model.presentation)
                }
            } else {
                MobileLoadingRow(String(localized: "Opening"))
                    .navigationTitle(subagent.crumb.description)
                    .navigationBarTitleDisplayMode(.inline)
            }
        }
        .toolbar {
            ToolbarItem(placement: .topBarLeading) {
                Button(String(localized: "Show chat"), lucideIcon: "messages-square", action: showChat)
            }
        }
        .task {
            guard !holding else { return }
            if let chat = workspace.item(subagent.chatID) { try? await workspace.ensureSession(chat) }
            // The page went while its chat started, and nothing would release the chat after that.
            guard !Task.isCancelled else { return }
            let session = workspace.session
            let chat = session.retainChat(
                model ?? ChatModel(client: workspace.client, chatID: subagent.chatID, machineID: session.machine.id))
            chat.furnish(session: session, workspace: workspace)
            model = chat
            holding = true
        }
        .onDisappear {
            guard holding, let model else { return }
            holding = false
            workspace.session.releaseChat(model)
        }
    }
}
