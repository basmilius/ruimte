import RuimtePulsar
import SwiftUI

/// The iPad: a sidebar with the Inbox, the machines, the routines and the open projects with what moves in them, and
/// beside it the page or view picked there. Files, Git and sub-agents stand in an inspector beside the content, the
/// palette opens in the middle with ⌘K, and settings and adding a machine are form sheets.
struct PadHome: View {
    let runtime: AppRuntime
    let projects: UnifiedProjects
    let now: NowModel
    @Bindable var router: PadRouter
    let showSettings: () -> Void
    let addMachine: () -> Void
    @State private var gitLines = ProjectGitLines()
    @State private var scheduled = ScheduledModel()

    var body: some View {
        NavigationSplitView(columnVisibility: $router.sidebar) {
            PadSidebar(
                runtime: runtime, projects: projects, now: now, scheduled: scheduled, router: router,
                gitLines: gitLines, settingsLink: settingsLink, openPalette: { router.palette = true }, open: open
            )
            .anchorPreference(key: SidebarBounds.self, value: .bounds) { $0 }
            .navigationSplitViewColumnWidth(min: 280, ideal: 340, max: 420)
        } detail: {
            PadDetailColumn(
                runtime: runtime, projects: projects, now: now, scheduled: scheduled, router: router, open: open,
                addMachine: addMachine
            )
            .onGeometryChange(for: Bool.self) {
                $0.frame(in: .global).minX < 1
            } action: {
                router.contentAtEdge = $0
            }
        }
        .navigationSplitViewStyle(.balanced)
        // The sidebar and the content carry a toggle of their own (`SidebarToggle`), never the system's beside it.
        .toolbar(removing: .sidebarToggle)
        .inspector(isPresented: inspectorShown) {
            // The content's bar already holds Needs you, so the inspector's pages leave it out.
            PadInspectorPane(router: router)
                .environment(\.needsYou, nil)
                .inspectorColumnWidth(min: 300, ideal: 340, max: 520)
        }
        .overlayPreferenceValue(SidebarBounds.self) { anchor in
            GeometryReader { geometry in
                if let anchor, router.sidebar != .detailOnly {
                    let bounds = geometry[anchor]
                    if bounds.minX >= 0 && bounds.maxX > 1 && bounds.maxX < geometry.size.width {
                        SidebarDivider().offset(x: bounds.maxX - 1)
                    }
                }
            }
            .ignoresSafeArea(.container, edges: .vertical)
            .allowsHitTesting(false)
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
        // On the window rather than a page's bar, so the keys work whatever the content column shows.
        .background {
            Group {
                Button("Search") { router.palette = true }
                    .keyboardShortcut("k", modifiers: .command)
                Button("New chat") {
                    router.palette = false
                    router.newChat = true
                }
                .keyboardShortcut(PadKeys.newChat, modifiers: [.command, .option])
                Button("Settings") { closePalette(then: showSettings) }
                    .keyboardShortcut(PadKeys.settings, modifiers: .command)
            }
            .opacity(0)
            .allowsHitTesting(false)
            .accessibilityHidden(true)
        }
        .onChange(of: router.palette) { _, shown in
            if !shown { router.paletteQuery = "" }
        }
        .environment(\.openMobileWorkspace, router.openAction { router.palette = false })
        .environment(router)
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

    private var inspectorShown: Binding<Bool> {
        Binding(get: { router.showsInspector }, set: { if !$0 { router.inspector = nil } })
    }

    private var settingsLink: SettingsLink { SettingsLink(runtime: runtime, show: showSettings) }

    private var navigator: PadPaletteNavigator {
        PadPaletteNavigator(runtime: runtime, router: router) { router.palette = false }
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

/// The keys of the iPad's own commands, the desktop's where it has one, which the palette names beside them.
enum PadKeys {
    static let newChat: KeyEquivalent = "n"
    static let settings: KeyEquivalent = ","

    static func shortcut(for action: PaletteCommand.Action) -> String? {
        guard MobileDevice.isPad else { return nil }
        switch action {
        case .newChat: return "⌥⌘N"
        case .settings: return "⌘,"
        default: return nil
        }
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
            content
                .frame(width: 600, height: 560)
                .background(MobileStyle.panel, in: RoundedRectangle(cornerRadius: 28))
                .overlay(RoundedRectangle(cornerRadius: 28).stroke(MobileStyle.border))
                .clipShape(RoundedRectangle(cornerRadius: 28))
                .padding(.top, 80)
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
        router.openProject(workspace, view: target.itemID)
    }

    func show(file: ProjectFileTarget) {
        guard let workspace = workspace(file.machineID, file.projectID) else { return }
        close()
        router.openProject(workspace)
        router.show(file: file.path)
    }

    func showMachine(_ id: String) {
        close()
        router.machineID = id
        router.detail = .machines
    }

    func showRecentProjects() {
        close()
        router.detail = .recentlyClosed
    }

    func openProject(_ workspace: MobileWorkspace) -> WorkspaceNavigation {
        close()
        return router.openProject(workspace)
    }

    private func workspace(_ machineID: String, _ projectID: String) -> MobileWorkspace? {
        runtime.session(machineID: machineID).map { MobileWorkspace(session: $0, projectID: projectID) }
    }
}
