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
    /// The bars show when the app starts and while a person turns a page.
    @State private var showsBars = true
    @State private var turning = false
    @State private var scroll = ScrollPosition()
    /// How tall the page is between the bars.
    @State private var visible: CGFloat = 0
    @Environment(\.openMobileWorkspace) private var openWorkspace
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    @Environment(\.accessibilityVoiceOverEnabled) private var voiceOver

    private var folds: HomeFolds { .shared }
    private var typing: Bool { home.typing }

    /// How much of the columns the box covers, with what stands under it.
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
        .toolbarTitleDisplayMode(MobileDevice.isPad ? .inlineLarge : .automatic)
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

    @ViewBuilder private var pages: some View {
        if home.pager.inView > 1 { wide } else { narrow }
    }

    /// One column in view. The whole page scrolls as one, so the bars and the title do what they do on every page.
    private var narrow: some View {
        ScrollView {
            HomePagerView(pager: $home.pager, turning: $turning, minHeight: visible) { column($0) }
                .environment(\.homeColumnScrolls, false)
        }
        .scrollPosition($scroll)
        .refreshable { await home.store?.refresh() }
        .onScrollGeometryChange(for: CGFloat.self) {
            max(0, $0.containerSize.height - $0.contentInsets.top - $0.contentInsets.bottom)
        } action: { _, height in
            visible = height
        }
        .onChange(of: home.pager.leftmost) { _, _ in
            withAnimation(reduceMotion ? nil : .smooth(duration: 0.35)) { scroll.scrollTo(edge: .top) }
        }
        .overlay { if typing { typingShield } }
        .safeAreaInset(edge: .bottom, spacing: 0) { box }
        .onGeometryChange(for: CGRect.self) {
            $0.frame(in: .global)
        } action: {
            bounds = $0
        }
    }

    /// Columns beside each other, each with a scroll of its own under the bar.
    private var wide: some View {
        HomePagerView(pager: $home.pager, turning: $turning) { slot in
            // The rows run on under the box, and the last one still scrolls clear of it. With all columns in view the
            // box stands beside the first one.
            column(slot)
                .contentMargins(
                    .bottom, (home.pager.showsAll && slot == .own ? 0 : covered) + MobileSpacing.xLarge
                )
                .clipped()
        }
        .onGeometryChange(for: CGRect.self) {
            $0.frame(in: .global)
        } action: {
            bounds = $0
        }
        .ignoresSafeArea(.container, edges: .bottom)
        .overlay { if typing { typingShield } }
        .overlay(alignment: .bottom) { box }
    }

    /// While a person types, a tap or drag on the columns only puts the keyboard away.
    private var typingShield: some View {
        Color.clear
            .contentShape(Rectangle())
            .onTapGesture { home.typing = false }
            .gesture(DragGesture(minimumDistance: 10).onChanged { _ in home.typing = false })
            .accessibilityLabel("Close the keyboard")
            .accessibilityAddTraits(.isButton)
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
            runtime: runtime, now: now, home: home, focused: $home.typing, availableHeight: bounds.height,
            openConversation: doors.openConversation
        )
        .onGeometryChange(for: CGFloat.self) {
            $0.frame(in: .global).minY
        } action: {
            boxTop = $0
        }
        // With all columns in view it stands under the ones it changes.
        .frame(maxWidth: home.pager.showsAll ? .infinity : MobileMetrics.chatColumn)
        .padding(.horizontal, HomeRowMetrics.margin).padding(.top, MobileSpacing.medium).padding(
            .bottom, MobileSpacing.small
        )
        .padding(.leading, home.pager.showsAll ? home.pager.ownWidth : 0)
        .frame(maxWidth: .infinity)
        .overlay(alignment: .top) { bars.alignmentGuide(.top) { $0[.bottom] } }
        .task(id: turning) {
            if turning {
                showsBars = true
            } else {
                try? await Task.sleep(for: .seconds(1.5))
                if !Task.isCancelled { showsBars = false }
            }
        }
    }

    /// Over the page, so nothing under them moves when they come and go. VoiceOver goes by them, so there they stay.
    private var bars: some View {
        ZStack {
            // With every column in view there is none to go to, and with the keyboard up the box needs the room.
            if !home.pager.showsAll && !typing && (showsBars || voiceOver) {
                HomeBars(home: home, waiting: now.waiting(with: scheduled)).transition(.opacity)
            }
        }
        .animation(reduceMotion ? nil : .smooth(duration: 0.25), value: showsBars && !typing)
    }
}

extension EnvironmentValues {
    /// Whether a column of Home scrolls by itself. With one in view the page scrolls instead.
    @Entry var homeColumnScrolls = true
}

struct HomeColumnScroll<Content: View>: View {
    @ViewBuilder let content: Content
    @Environment(\.homeColumnScrolls) private var scrolls

    var body: some View {
        if scrolls { ScrollView { content } } else { content }
    }
}

/// The columns as one row that scrolls sideways, a column at a time, whatever number of them is in view.
struct HomePagerView<Column: View>: View {
    @Binding var pager: HomePager
    /// Whether the row moves, by a finger or by itself.
    @Binding var turning: Bool
    /// Set where the page around the row scrolls: the row is then as tall as the column in view, and at least this.
    var minHeight: CGFloat?
    @ViewBuilder let column: (HomePager.Slot) -> Column
    @State private var position = ScrollPosition(idType: HomePager.Slot.self)
    @State private var paging = false
    @State private var heights: [HomePager.Slot: CGFloat] = [:]
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        ScrollView(.horizontal) {
            HStack(alignment: .top, spacing: 0) {
                ForEach(pager.slots, id: \.self) { slot in
                    column(slot)
                        .frame(width: pager.width(of: slot))
                        .fixedSize(horizontal: false, vertical: minHeight != nil)
                        .onGeometryChange(for: CGFloat.self) {
                            $0.size.height
                        } action: {
                            heights[slot] = $0
                        }
                        .background(ground(slot))
                        .overlay(alignment: .leading) {
                            if pager.inView > 1 && slot != .own {
                                Rectangle().fill(MobileStyle.separator).frame(width: 1).ignoresSafeArea()
                            }
                        }
                }
            }
            .scrollTargetLayout()
            .frame(height: height, alignment: .top)
        }
        .frame(height: height)
        // A column next to a shorter one shows whole while it comes in.
        .scrollClipDisabled(minHeight != nil)
        .scrollTargetBehavior(.viewAligned(limitBehavior: .alwaysByOne))
        .scrollPosition($position, anchor: .leading)
        .scrollIndicators(.hidden)
        .scrollEdgeEffectHidden(true, for: .horizontal)
        .scrollDisabled(pager.showsAll)
        .onScrollPhaseChange { _, phase, context in
            turning = phase != .idle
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

    private var height: CGFloat? { minHeight.map { max($0, heights[pager.slots[pager.first]] ?? 0) } }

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

/// The columns as bars over the prompt box: which are in view, what waits in the first, and a tap to go to one.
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
                        .padding(.horizontal, 5)
                        .frame(minHeight: 28)
                        // A finger gets the room around the glass as well.
                        .contentShape(Rectangle().inset(by: -8))
                }
                .buttonStyle(.plain)
                .accessibilityLabel(label(column))
                .accessibilityAddTraits(home.pager.lit.contains(column) ? .isSelected : [])
                .accessibilityIdentifier("home.bar.\(column)")
            }
        }
        .padding(.horizontal, 7)
        .glassEffect(.regular, in: .capsule)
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
        } else {
            Capsule().fill(lit ? MobileStyle.text : MobileStyle.faint.opacity(0.5))
                .frame(width: lit ? 16 : 6, height: 6)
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
