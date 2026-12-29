import RuimtePulsar
import SwiftUI

/// The iPad's sidebar, which is the iPhone's app: the first column of Home under the rows that lead to the rest, with a
/// project pushed over it as on the iPhone. What a person opens from it stands beside it.
struct PadSidebar: View {
    let runtime: AppRuntime
    let projects: UnifiedProjects
    let now: NowModel
    let scheduled: ScheduledModel
    let home: HomeModel
    @Bindable var router: PadRouter
    let settingsLink: SettingsLink
    let doors: HomeDoors
    @State private var openingFolder = false
    @Environment(\.openMobileWorkspace) private var openWorkspace

    var body: some View {
        NavigationStack(path: $router.path) {
            list
                .navigationTitle(String(localized: "Home"))
                .navigationBarTitleDisplayMode(.inline)
                // The wordmark says where this is; the title is for the way back to it.
                .toolbar(removing: .title)
                .toolbar { toolbar }
                .navigationDestination(for: PadRoute.self) { route in
                    switch route {
                    case .project(let navigation): WorkspacePage(navigation: navigation, navigator: router)
                    case .recentProjects: RecentProjectsPage(runtime: runtime, projects: projects)
                    }
                }
        }
        .environment(\.pageGround, MobileStyle.canvas)
        .containerBackground(MobileStyle.canvas, for: .navigation)
        .mobileSheet(isPresented: $openingFolder) {
            OpenProjectSheet(runtime: runtime, projects: projects) { openWorkspace($0) }
        }
    }

    private var list: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 0) {
                PadSearchField { router.palette = true }
                    .padding(.horizontal, HomeRowMetrics.margin - MobileSpacing.small)
                    .padding(.bottom, MobileSpacing.small)
                row(String(localized: "Home"), icon: "house", detail: .now, id: "sidebar.now")
                row(String(localized: "Routines"), icon: "calendar-clock", detail: .scheduled, id: "sidebar.routines")
                row(String(localized: "Machines"), icon: "server", detail: .machines, id: "sidebar.machines")
                HomeOwnColumn(
                    runtime: runtime, projects: projects, now: now, scheduled: scheduled, folds: .shared, doors: doors,
                    calledAway: router.listsNeedsYou ? home.away : nil, shownID: router.shownID,
                    chats: projects.chats, openFolder: { openingFolder = true })
            }
            .padding(.bottom, MobileSpacing.xLarge)
            .withoutRefresh()
        }
        .environment(\.homeColumnScrolls, false)
        .refreshable {
            await runtime.refreshMachines()
            projects.reconcile(runtime: runtime)
            await projects.refresh()
            await now.refresh()
        }
        .modifier(MobilePageSurface())
    }

    @ToolbarContentBuilder private var toolbar: some ToolbarContent {
        HomeWordmark()
        if !runtime.machines.isEmpty {
            ToolbarItem(id: "pad.newChat", placement: .topBarTrailing) {
                Button {
                    router.newChat = true
                } label: {
                    Image(lucide: "message-square-plus").accessibilityLabel("New chat")
                }
                .accessibilityIdentifier("pad.newChat")
            }
        }
        SettingsToolbarItem(link: settingsLink)
    }

    private func row(_ title: String, icon: String, detail: PadDetail, id: String) -> some View {
        Button {
            // With one column the list of machines is a page of its own, so its row leads there and not to a machine.
            if router.compact, detail == .machines { router.machineID = nil }
            router.detail = detail
        } label: {
            HomeRow(title: title) {
                LucideIcon(name: icon, size: HomeRowMetrics.icon).foregroundStyle(MobileStyle.muted)
            } trailing: {
                EmptyView()
            }
            .homeRowPicked(router.detail == detail && !router.compact)
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier(id)
    }
}

/// Search at the top of the sidebar, which opens the palette as ⌘K does.
private struct PadSearchField: View {
    let open: () -> Void

    var body: some View {
        Button(action: open) {
            HStack(spacing: MobileSpacing.small) {
                Image(lucide: "search", size: 16)
                Text("Search")
                Spacer(minLength: 0)
                Text(verbatim: "⌘K").font(.footnote)
            }
            .foregroundStyle(MobileStyle.muted)
            .padding(.horizontal, 14)
            .frame(maxWidth: .infinity, minHeight: 40)
            .background(MobileStyle.fill, in: .capsule)
            .contentShape(.capsule)
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Search")
        .accessibilityIdentifier("pad.search")
    }
}
