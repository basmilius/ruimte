import RuimtePulsar
import SwiftUI

/// The content column beside the iPad's sidebar: Home, a view or a machine, and over it the pages a list in the sidebar
/// opened. What stands at the bottom has a stack of its own, so a page pushed there never outlives a switch to another.
struct PadDetailColumn: View {
    let runtime: AppRuntime
    let projects: UnifiedProjects
    let now: NowModel
    let scheduled: ScheduledModel
    let home: HomeModel
    @Bindable var router: PadRouter
    let doors: HomeDoors
    @State private var diagnostics = false
    @Environment(\.voiceScene) private var voiceScene
    @Environment(\.canvasPreset) private var canvasPreset
    @Environment(\.movedOn) private var movedOn

    var body: some View {
        NavigationStack(path: $router.pages.pressed(movedOn)) {
            bottom
                .id(bottomID)
                .navigationDestination(for: BesidePage.self) { over($0) }
        }
        .environment(\.projectNavigator, router)
        .mobileSheet(isPresented: $diagnostics) {
            ClosablePage(isPresented: $diagnostics) { ConnectionScreen(runtime: runtime) }
        }
        .mobileSheet(isPresented: $router.subagent.isPresent()) {
            if let pane = router.subagent { subagent(pane) }
        }
        .modifier(
            HomeAnswerSheet(
                home: home, shows: router.detail == .now && router.top == nil, open: movedOn.then(doors.open)))
    }

    private var bottomID: AnyHashable {
        if let alone = router.alone { return alone }
        guard router.detail == .project, let navigation = router.project else { return router.detail }
        return [navigation.id.uuidString, navigation.selectedViewID ?? ""]
    }

    @ViewBuilder private var bottom: some View {
        if let alone = router.alone {
            over(alone)
        } else {
            switch router.detail {
            case .now:
                HomePage(
                    runtime: runtime, projects: projects, now: now, scheduled: scheduled, home: home, doors: doors
                )
                .toolbar {
                    HomeTitleItem(home: home)
                    toolbar
                }
            case .project:
                if let navigation = router.project {
                    PadProjectContent(
                        navigation: navigation, router: router, canvasPreset: canvasPreset,
                        diagnostics: { diagnostics = true }
                    ) { toolbar }
                } else {
                    ContentUnavailableView(
                        String(localized: "No project open"), lucideIcon: "folder",
                        description: Text("Choose a project in the sidebar.")
                    )
                    .modifier(MobilePageSurface())
                    .toolbar { toolbar }
                }
            case .machine(let id):
                MachineRoutePage(runtime: runtime, machineID: id).toolbar { toolbar }
            case .notification(let destination):
                NotificationRoutePage(runtime: runtime, now: now, destination: destination, open: doors.open)
                    .toolbar { toolbar }
            }
        }
    }

    private func over(_ page: BesidePage) -> some View {
        page.content().id(page.id).toolbar { toolbar }
    }

    /// What everything beside the sidebar has in its bar before its own.
    @ToolbarContentBuilder private var toolbar: some ToolbarContent {
        if !router.listsNeedsYou { NeedsYouToolbarItem(nodeID: router.shownID) }
        mic
    }

    @ToolbarContentBuilder private var mic: some ToolbarContent {
        if let voiceScene, runtime.showsVoice(in: voiceScene) {
            ToolbarItem(placement: .topBarTrailing) {
                VoiceMicButton(
                    voice: runtime.voice, scene: voiceScene,
                    target: voiceTarget ?? runtime.voiceStartingPoint(now: now))
            }
        }
    }

    /// The project in the content, which the mic proposes to talk about.
    private var voiceTarget: VoiceScene.Place? {
        guard let navigation = router.project, router.detail == .project else { return nil }
        let workspace = navigation.workspace
        guard runtime.voice.offers(machineID: workspace.session.machine.id, client: workspace.client) else {
            return nil
        }
        return (VoiceTarget(workspace, shown: navigation.selectedViewID), workspace.session)
    }

    /// A sub-agent is a sheet at every width: a system inspector lost its pane when the window shrank and grew again.
    private func subagent(_ pane: PadSubagentPane) -> some View {
        SubagentSheet(
            model: pane.model, crumb: pane.crumb, session: pane.session,
            openAsView: {
                movedOn()
                router.subagent = nil
                router.follow(
                    BesidePage(id: pane) {
                        SubagentOpener(model: pane.model, crumb: pane.crumb, session: pane.session) { opener in
                            SubagentConversationPage(
                                model: opener, crumb: pane.crumb, session: pane.session, root: pane.model.presentation)
                        }
                    })
            },
            close: { router.subagent = nil })
    }
}

/// The view of a project beside the sidebar, or the card that says its machine stopped answering.
private struct PadProjectContent<Bar: ToolbarContent>: View {
    let navigation: WorkspaceNavigation
    let router: PadRouter
    let canvasPreset: CanvasPreset
    let diagnostics: () -> Void
    @ToolbarContentBuilder let toolbar: () -> Bar

    @Environment(\.movedOn) private var movedOn

    private var workspace: MobileWorkspace { navigation.workspace }

    var body: some View {
        shown
            .modifier(MobilePageSurface())
            .toolbar(content: toolbar)
            .toolbarTitleMenu { OpenInNewWindowButton(place: router.place) }
            .opacity(workspace.session.lost ? 0.3 : 1)
            .allowsHitTesting(!workspace.session.lost)
            .overlay {
                if workspace.session.lost {
                    MachineLostCard(session: workspace.session, diagnostics: diagnostics) {
                        movedOn()
                        router.close(navigation)
                    }
                }
            }
            // The project need not stand in the sidebar, so the content opens it and the view itself.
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

    @ViewBuilder private var shown: some View {
        if !workspace.ready {
            WorkspaceOpeningStatus(
                workspace: workspace, failure: String(localized: "Could not open project"),
                opening: String(localized: "Opening project"))
        } else if let id = navigation.selectedViewID, let item = workspace.item(id) {
            // The sidebar does not name the project above the content, so the title does.
            ProjectItemPage(
                workspace: workspace, item: item, showsProject: true, canvasPreset: canvasPreset,
                designChat: navigation.designChats[id]
            ).id(id)
        } else {
            ContentUnavailableView(
                String(localized: "Select a view"), lucideIcon: "panel-left",
                description: Text("Choose a view in the sidebar to get started.")
            )
            .navigationTitle(workspace.title)
            .navigationBarTitleDisplayMode(.inline)
        }
    }
}
