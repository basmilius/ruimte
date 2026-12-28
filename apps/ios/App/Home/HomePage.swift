import RuimtePulsar
import RuimteShared
import SwiftUI

/// Home: this device's agents and the two columns an agent writes, as pages on a narrow screen and beside each other
/// where there is room, with the prompt box over them.
struct HomePage: View {
    let runtime: AppRuntime
    let projects: UnifiedProjects
    let now: NowModel
    let scheduled: ScheduledModel
    @Bindable var home: HomeModel
    let doors: HomeDoors
    @State private var link: HomeLink?
    @State private var newChat = false
    @State private var openingFolder = false
    @State private var bounds = CGRect.zero
    @State private var boxTop: CGFloat?
    @Environment(\.openMobileWorkspace) private var openWorkspace

    private var folds: HomeFolds { .shared }

    /// What the columns keep free of the box, and of what stands under it.
    private var covered: CGFloat { max(0, bounds.maxY - (boxTop ?? bounds.maxY)) }

    var body: some View {
        Group {
            if runtime.machines.isEmpty {
                NoMachinesView(
                    description: Text("Connect a machine to see what your agents are doing."), add: doors.addMachine)
            } else {
                pages
            }
        }
        .modifier(MobilePageSurface())
        .navigationTitle(String(localized: "Home"))
        .navigationBarTitleDisplayMode(.inline)
        .toolbar(removing: .title)
        // Nothing scrolls under the bar, so it needs no ground of its own.
        .toolbarBackgroundVisibility(.hidden, for: .navigationBar)
        .onAppear { AppUsage.screen(.screenNow) }
        .onChange(of: home.store?.document?.cards, initial: true) { _, cards in
            if let cards, let store = home.store { folds.keep(cards: cards, on: store.machineID) }
        }
        .modifier(HomeLinkSheet(link: $link))
        .mobileSheet(isPresented: $newChat) { NowNewChatSheet(runtime: runtime, now: now, opened: doors.open) }
        .mobileSheet(isPresented: $openingFolder) {
            OpenProjectSheet(runtime: runtime, projects: projects) { openWorkspace($0) }
        }
        .modifier(HomeTakeDialog(store: home.store))
    }

    private var pages: some View {
        HomePagerView(pager: $home.pager) { slot in
            // With all columns in view the box stands beside the first one.
            column(slot).modifier(HomeColumnEdges(covered: home.pager.showsAll && slot == .own ? 0 : covered))
        }
        .onGeometryChange(for: CGRect.self) {
            $0.frame(in: .global)
        } action: {
            bounds = $0
        }
        .ignoresSafeArea(.container, edges: .bottom)
        .overlay(alignment: .bottom) { box }
    }

    @ViewBuilder private func column(_ slot: HomePager.Slot) -> some View {
        switch slot {
        case .own:
            HomeOwnColumn(
                runtime: runtime, projects: projects, now: now, scheduled: scheduled, folds: folds, doors: doors,
                calledAway: calledAway, newChat: { newChat = true }, openFolder: { openingFolder = true })
        case .first: agents(.first)
        case .second: agents(.second)
        case .both: agents(.both)
        }
    }

    /// The machine of this Home while the column beside the first one says it is away.
    private var calledAway: String? {
        guard home.pager.lit.contains(1), case .away = HomeAgentState(home) else { return nil }
        return home.machineID
    }

    private func agents(_ part: HomeAgentColumns.Part) -> some View {
        HomeAgentColumns(
            part: part, runtime: runtime, now: now, home: home, folds: folds, doors: doors, openLink: { link = $0 },
            newChat: { newChat = true }, openFolder: { openingFolder = true })
    }

    private var box: some View {
        HomePromptBox(
            runtime: runtime, now: now, home: home, availableHeight: bounds.height,
            openConversation: doors.openConversation
        )
        .onGeometryChange(for: CGFloat.self) {
            $0.frame(in: .global).minY
        } action: {
            boxTop = $0
        }
        // With all columns in view it stands under the ones it changes.
        .frame(maxWidth: home.pager.showsAll ? .infinity : MobileMetrics.chatColumn)
        .padding(.horizontal, 14).padding(.top, MobileSpacing.medium).padding(.bottom, MobileSpacing.small)
        .padding(.leading, home.pager.showsAll ? home.pager.ownWidth : 0)
        .frame(maxWidth: .infinity)
    }
}

/// Keeps what a column scrolls clear of the bar over it and the box under it. The rows go out there instead of showing
/// through the glass.
private struct HomeColumnEdges: ViewModifier {
    /// The height the box and what is under it take from the bottom.
    let covered: CGFloat
    private static let top: CGFloat = 8
    private static let bottom: CGFloat = 28

    func body(content: Content) -> some View {
        content
            .contentMargins(.bottom, covered + MobileSpacing.xLarge, for: .scrollContent)
            .scrollEdgeEffectHidden(true, for: .vertical)
            .mask {
                VStack(spacing: 0) {
                    LinearGradient(colors: [.clear, .black], startPoint: .top, endPoint: .bottom)
                        .frame(height: Self.top)
                    Color.black
                    LinearGradient(colors: [.black, .clear], startPoint: .top, endPoint: .bottom)
                        .frame(height: covered > 0 ? Self.bottom : 0)
                    Color.clear.frame(height: covered)
                }
            }
    }
}

/// The columns as one row that scrolls sideways, a column at a time, whatever number of them is in view.
struct HomePagerView<Column: View>: View {
    @Binding var pager: HomePager
    @ViewBuilder let column: (HomePager.Slot) -> Column
    @State private var position = ScrollPosition(idType: HomePager.Slot.self)
    @State private var paging = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        ScrollView(.horizontal) {
            HStack(spacing: 0) {
                ForEach(pager.slots, id: \.self) { slot in
                    column(slot)
                        .frame(width: pager.width(of: slot))
                        .background(ground(slot))
                        .overlay(alignment: .leading) {
                            if pager.inView > 1 && slot != .own {
                                Rectangle().fill(MobileStyle.separator).frame(width: 1).ignoresSafeArea()
                            }
                        }
                }
            }
            .scrollTargetLayout()
        }
        .scrollTargetBehavior(.viewAligned(limitBehavior: .alwaysByOne))
        .scrollPosition($position, anchor: .leading)
        .scrollIndicators(.hidden)
        .scrollEdgeEffectHidden(true, for: .all)
        .scrollDisabled(pager.showsAll)
        .onScrollPhaseChange { _, phase, context in
            // A tapped bar scrolls by itself past columns nobody asked for.
            paging = phase == .interacting || phase == .decelerating
            // VoiceOver turns a page without a finger, so where the row came to rest decides.
            if phase == .idle { turned(to: column(at: context.geometry)) }
        }
        .onScrollGeometryChange(for: Int.self) {
            column(at: $0)
        } action: { _, column in
            // A new width moves the offset as well, and that is no page a person turned.
            if paging { turned(to: column) }
        }
        .onGeometryChange(for: CGFloat.self) {
            $0.size.width
        } action: { width in
            guard width != pager.width else { return }
            pager.resize(to: width)
        }
        // Once the columns have the new width, or it would scroll to where they stood before.
        .onChange(of: pager.width) { _, _ in show() }
        .onChange(of: pager.asked) { _, _ in withAnimation(reduceMotion ? nil : .smooth(duration: 0.35)) { show() } }
        .onAppear(perform: show)
        .sensoryFeedback(.selection, trigger: pager.leftmost)
    }

    private func column(at geometry: ScrollGeometry) -> Int {
        Int(((geometry.contentOffset.x + geometry.contentInsets.leading) / max(1, pager.columnWidth)).rounded())
    }

    private func turned(to column: Int) {
        if !pager.showsAll, column != pager.first { pager.go(to: column) }
    }

    private func show() { position.scrollTo(id: pager.slots[pager.showsAll ? 0 : pager.first], anchor: .leading) }

    private func ground(_ slot: HomePager.Slot) -> some View {
        (pager.inView > 1 && slot == .own ? MobileStyle.canvas : MobileStyle.surface).ignoresSafeArea()
    }
}

/// The columns as bars beside the title: which are in view, what waits in the first, and a tap to go to one.
struct HomeBars: View {
    @Bindable var home: HomeModel
    let waiting: Int
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        HStack(spacing: 0) {
            ForEach(0..<HomePager.columns, id: \.self) { column in
                Button {
                    home.pager.ask(for: column)
                } label: {
                    bar(column, lit: home.pager.lit.contains(column))
                        .frame(minWidth: 32, minHeight: 44)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel(label(column))
                .accessibilityAddTraits(home.pager.lit.contains(column) ? .isSelected : [])
                .accessibilityIdentifier("home.bar.\(column)")
            }
        }
        .animation(reduceMotion ? nil : .smooth(duration: 0.2), value: home.pager.lit)
    }

    @ViewBuilder private func bar(_ column: Int, lit: Bool) -> some View {
        if column == 0 && waiting > 0 {
            HStack(spacing: 3) {
                Image(lucide: "hand", size: 12)
                Text(waiting, format: .number).font(.caption.weight(.semibold)).monospacedDigit()
            }
            .foregroundStyle(lit ? MobileStyle.surface : MobileStyle.statusNeedsYou)
            .padding(.horizontal, MobileSpacing.small)
            .frame(minHeight: 22)
            .background(MobileStyle.statusNeedsYou.opacity(lit ? 1 : 0.16), in: .capsule)
            .padding(.trailing, MobileSpacing.xSmall)
        } else {
            Capsule().fill(lit ? MobileStyle.text : MobileStyle.faint.opacity(0.5)).frame(width: 20, height: 5)
        }
    }

    private func label(_ column: Int) -> Text {
        switch column {
        case 0: waiting > 0 ? Text("Your agents, \(waiting) need you") : Text("Your agents")
        case 1: Text("First column")
        default: Text("Second column")
        }
    }
}

/// The title and the bars of Home on one row.
struct HomeToolbar: ToolbarContent {
    let home: HomeModel
    let waiting: Int
    /// The size the other tabs of the iPhone have for their titles.
    let large: Bool
    /// Without a machine there are no columns to go to.
    var bars = true

    var body: some ToolbarContent {
        ToolbarItem(id: "home.title", placement: .topBarLeading) { HomeTitle(large: large) }
            .sharedBackgroundVisibility(.hidden)
        // With every column in view there is none to go to.
        if bars && !home.pager.showsAll {
            ToolbarItem(id: "home.bars", placement: .topBarTrailing) { HomeBars(home: home, waiting: waiting) }
                .sharedBackgroundVisibility(.hidden)
        }
    }
}

private struct HomeTitle: View {
    let large: Bool

    var body: some View {
        Text("Home")
            .font(large ? .largeTitle.weight(.bold) : .headline)
            .foregroundStyle(MobileStyle.text)
            .fixedSize()
            .dynamicTypeSize(...DynamicTypeSize.xxLarge)
            .accessibilityAddTraits(.isHeader)
    }
}

/// Asks before the page of another device replaces the one that stands here.
private struct HomeTakeDialog: ViewModifier {
    let store: HomeStore?

    func body(content: Content) -> some View {
        content.alert(
            "Replace this Home?",
            isPresented: Binding(get: { store?.taking != nil }, set: { if !$0 { store?.taking = nil } }),
            presenting: store?.taking
        ) { take in
            Button("Cancel", role: .cancel) {}
            Button("Replace", role: .destructive) { Task { await store?.take(take) } }
        } message: { take in
            if take.changed {
                Text("It just changed. You get a copy of \(take.from.name) and lose what is here now.")
            } else {
                Text("You get a copy of \(take.from.name) and lose what is here now.")
            }
        }
    }
}

/// Keeps the Home of this device up while the app shows, and lets its machine go in the background.
struct HomeKeeper: ViewModifier {
    let runtime: AppRuntime
    let home: HomeModel
    /// Moves when a person asked for what waits on them.
    let asked: Int
    @Environment(\.scenePhase) private var phase

    func body(content: Content) -> some View {
        content
            .onChange(of: phase == .background) { _, _ in reconcile() }
            .onChange(of: runtime.machines.map(\.id)) { _, _ in reconcile() }
            // A new link brings new sessions, while the machines stay the same.
            .onChange(of: runtime.connectionRevision) { _, _ in reconcile() }
            .onChange(of: asked) { _, _ in home.pager.ask(for: 0) }
            .onAppear(perform: reconcile)
            .onDisappear { home.stop() }
    }

    private func reconcile() { home.reconcile(runtime: runtime, active: phase != .background) }
}
