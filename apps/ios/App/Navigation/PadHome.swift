import RuimtePulsar
import SwiftUI

/// The iPad: the iPhone's app as its sidebar, and beside it the page or view picked there. Files, Git and sub-agents
/// stand in an inspector beside the content, the palette opens in the middle with ⌘K, and New chat, settings and adding
/// a machine are sheets.
struct PadHome: View {
    let runtime: AppRuntime
    let projects: UnifiedProjects
    let now: NowModel
    @Bindable var router: PadRouter
    let showSettings: () -> Void
    let addMachine: () -> Void
    @State private var scheduled = ScheduledModel()
    @State private var scheduledPath: [ScheduledRoute] = []
    @State private var home = HomeModel(own: false)
    @Environment(\.horizontalSizeClass) private var sizeClass

    var body: some View {
        NavigationSplitView(columnVisibility: $router.sidebar, preferredCompactColumn: $router.column) {
            PadSidebar(
                runtime: runtime, projects: projects, now: now, scheduled: scheduled, home: home, router: router,
                settingsLink: settingsLink, doors: doors
            )
            .navigationSplitViewColumnWidth(min: 280, ideal: 340, max: 420)
        } detail: {
            PadDetailColumn(
                runtime: runtime, projects: projects, now: now, scheduled: scheduled, home: home, router: router,
                scheduledPath: $scheduledPath, doors: doors)
        }
        .modifier(PadInspectorHost(router: router, home: home, open: open))
        .mobileSheet(isPresented: $router.newChat) {
            NowNewChatSheet(runtime: runtime, now: now, project: chatProject, opened: open)
        }
        .overlay {
            if router.palette {
                PadPalette(close: { router.palette = false }) {
                    SearchPage(
                        now: now, projects: projects, runtime: runtime, navigator: navigator,
                        query: $router.paletteQuery,
                        palette: true, showSettings: { closePalette(then: showSettings) },
                        addMachine: { closePalette(then: addMachine) })
                }
            }
        }
        .focusedSceneValue(
            \.padCommands,
            PadCommandTarget(router: router, now: now, settings: { closePalette(then: showSettings) })
        )
        .onChange(of: sizeClass, initial: true) { _, size in router.compact = size == .compact }
        .onChange(of: router.palette) { _, shown in
            if !shown { router.paletteQuery = "" }
        }
        .environment(\.openMobileWorkspace, router.openAction { router.palette = false })
        .environment(router)
        .modifier(HomeKeeper(runtime: runtime, home: home))
        .environment(
            \.needsYou,
            NeedsYouPresenter(
                waiting: { [now] in now.board.needsYou.map(\.target.itemID) }, present: {},
                popover: { AnyView(NeedsYouSheet(now: now, popover: true) { open($0) }) },
                popoverShown: $router.needsYou)
        )
        .modifier(
            HomeWatch(runtime: runtime, now: now, scheduled: scheduled) { [router] in
                router.project.map { (VoiceTarget($0.workspace, shown: $0.selectedViewID), $0.workspace.session) }
            })
    }

    private var settingsLink: SettingsLink { SettingsLink(runtime: runtime, show: showSettings) }

    private var navigator: PadPaletteNavigator {
        PadPaletteNavigator(runtime: runtime, router: router) { router.palette = false }
    }

    private var doors: HomeDoors {
        HomeDoors(
            open: open,
            openRoutine: { route in
                scheduledPath = [route]
                router.detail = .scheduled
            },
            openProject: { target in
                guard let session = runtime.session(machineID: target.machineID) else { return }
                router.openProject(MobileWorkspace(session: session, projectID: target.projectID))
            },
            addMachine: addMachine)
    }

    /// Where New chat starts one: the project in the content, or the person picks.
    private var chatProject: NowChatProject? {
        guard let workspace = (router.listed ?? router.project)?.workspace, !workspace.isScratch else { return nil }
        return NowChatProject(
            machineID: workspace.session.machine.id, projectID: workspace.projectID, name: workspace.title)
    }

    /// Opens a view of any project beside the sidebar.
    private func open(_ target: ProjectViewTarget) {
        PadPaletteNavigator(runtime: runtime, router: router) {}.show(view: target)
    }

    private func closePalette(then action: () -> Void) {
        router.palette = false
        action()
    }
}

/// The inspector beside the content, or as a sheet over it where the content has no room to give. A column of its own
/// and not the system's: that one comes back empty when a window grows from one column to several, and closes what
/// stood in it. Outside the split view, so its bar does not run into the content's.
private struct PadInspectorHost: ViewModifier {
    let router: PadRouter
    let home: HomeModel
    let open: (ProjectViewTarget) -> Void
    /// What a person dragged the column to.
    @State private var width = PadInspectorFrame.ideal
    @State private var dragged: CGFloat?
    @State private var room: CGFloat = 0

    func body(content: Content) -> some View {
        HStack(spacing: 0) {
            content.frame(maxWidth: .infinity)
            if shows && !router.inspectorCovers {
                pane
                    .frame(width: shownWidth)
                    .overlay(alignment: .leading) { handle }
            }
        }
        .onGeometryChange(for: CGFloat.self) {
            $0.size.width
        } action: {
            room = $0
        }
        .onChange(of: beside, initial: true) { _, beside in router.inspectorCovers = !beside }
        .mobileSheet(isPresented: covering) { pane }
    }

    /// The answer to the last question of Home, which stands beside Home alone.
    private var answers: Bool { router.detail == .now && home.store?.kept.answer.opens == true }

    private var shows: Bool { router.showsInspector || answers }

    /// The content's bar already holds Needs you, so the inspector's pages leave it out.
    private var pane: some View {
        Group {
            if answers {
                HomeAnswerPage(home: home, open: open).modifier(InspectorEdge())
            } else {
                PadInspectorPane(router: router)
            }
        }
        .environment(\.needsYou, nil)
    }

    /// What the content has to share with the inspector, which the sidebar takes its part of while it shows.
    private var shared: CGFloat { room - (router.compact || !router.sidebarShown ? 0 : PadInspectorFrame.sidebar) }

    private var beside: Bool { !router.compact && PadInspectorFrame.fits(in: shared) }

    private var shownWidth: CGFloat { PadInspectorFrame.width(dragged ?? width, in: shared) }

    private var handle: some View {
        Color.clear
            .frame(width: 16)
            .contentShape(Rectangle())
            .hoverEffect(.highlight)
            .offset(x: -8)
            .gesture(
                DragGesture(minimumDistance: 2, coordinateSpace: .global)
                    .onChanged { dragged = PadInspectorFrame.width(width - $0.translation.width, in: shared) }
                    .onEnded { _ in
                        width = dragged ?? width
                        dragged = nil
                    }
            )
            .accessibilityHidden(true)
    }

    /// The sheet also goes when the window grows, which closes nothing.
    private var covering: Binding<Bool> {
        Binding(
            get: { shows && router.inspectorCovers },
            set: {
                guard !$0, router.inspectorCovers else { return }
                if answers { home.store?.kept.answer.fold() } else { router.inspector = nil }
            })
    }
}

/// The width of the inspector's column in the room the content and it share.
enum PadInspectorFrame {
    static let ideal: CGFloat = 340
    static let sidebar: CGFloat = 340
    private static let minimum: CGFloat = 300
    private static let maximum: CGFloat = 520
    /// What the content keeps at least.
    private static let content: CGFloat = 320

    static func fits(in room: CGFloat) -> Bool { room >= minimum + content }

    static func width(_ wanted: CGFloat, in room: CGFloat) -> CGFloat {
        max(minimum, min(wanted, maximum, room - content))
    }
}

/// The palette's place in the room a window leaves it above the keyboard: at most 600 by 560.
enum PadPaletteFrame {
    static let margin: CGFloat = 16

    static func top(in room: CGSize) -> CGFloat { min(80, max(margin, room.height * 0.1)) }

    static func size(in room: CGSize) -> CGSize {
        CGSize(
            width: max(0, min(600, room.width - 2 * margin)),
            height: max(0, min(560, room.height - top(in: room) - margin)))
    }
}

/// Search as a palette in the middle of the window, over a dimmed page: a tap beside it or Escape closes it.
private struct PadPalette<Content: View>: View {
    let close: () -> Void
    @ViewBuilder let content: Content

    var body: some View {
        ZStack(alignment: .top) {
            Color.black.opacity(0.5)
                .ignoresSafeArea()
                .onTapGesture(perform: close)
                .accessibilityHidden(true)
            // The keyboard takes its part of the height here, so the palette shrinks above it.
            GeometryReader { geometry in
                let size = PadPaletteFrame.size(in: geometry.size)
                content
                    .frame(width: size.width, height: size.height)
                    .background(MobileStyle.panel, in: RoundedRectangle(cornerRadius: 28))
                    .overlay(RoundedRectangle(cornerRadius: 28).stroke(MobileStyle.border))
                    .clipShape(RoundedRectangle(cornerRadius: 28))
                    .padding(.top, PadPaletteFrame.top(in: geometry.size))
                    .frame(maxWidth: .infinity, alignment: .top)
            }
            Button("Close", action: close)
                .keyboardShortcut(.cancelAction)
                .opacity(0)
                .allowsHitTesting(false)
                .accessibilityHidden(true)
        }
        .accessibilityAddTraits(.isModal)
    }
}

/// The palette on an iPad: what it finds opens in the sidebar's project and the content beside it, once the palette
/// closed.
struct PadPaletteNavigator: PaletteNavigator {
    let runtime: AppRuntime
    let router: PadRouter
    let close: () -> Void

    func show(view target: ProjectViewTarget) {
        guard let workspace = workspace(target.machineID, target.projectID) else { return }
        close()
        if target.isLaunch {
            router.openProject(workspace).pendingSheet = .launches
        } else {
            router.openProject(workspace, view: target.itemID)
        }
    }

    func show(file: ProjectFileTarget) {
        guard let workspace = workspace(file.machineID, file.projectID) else { return }
        close()
        router.show(file: file.path, in: router.openProject(workspace))
    }

    func showMachine(_ id: String) {
        close()
        router.machineID = id
        router.detail = .machines
    }

    func showRecentProjects() {
        close()
        router.showRecentProjects()
    }

    func openProject(_ workspace: MobileWorkspace) -> WorkspaceNavigation {
        close()
        return router.openProject(workspace)
    }

    private func workspace(_ machineID: String, _ projectID: String) -> MobileWorkspace? {
        runtime.session(machineID: machineID).map { MobileWorkspace(session: $0, projectID: projectID) }
    }
}
