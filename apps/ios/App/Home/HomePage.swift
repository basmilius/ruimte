import RuimtePulsar
import RuimteShared
import SwiftUI

/// Home: this device's agents and the two columns an agent writes, as pages on a narrow screen and beside each other
/// where there is room, with the prompt box over them. On an iPad this device's agents are the sidebar instead.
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
    @State private var room = HomeBoxRoom()
    @State private var turning = HomeTurning()
    @State private var scroll = ScrollPosition()
    @State private var height = HomePageHeight()
    @State private var cover = HomeCover()
    @Environment(\.openMobileWorkspace) private var openWorkspace
    @Environment(\.movedOn) private var movedOn
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    private var folds: HomeFolds { .shared }
    private var pressed: HomeDoors { doors.pressed(movedOn) }

    var body: some View {
        Group {
            if runtime.machines.isEmpty {
                NoMachinesView(
                    runtime: runtime,
                    description: Text("Connect a machine to see what your agents are doing."), add: doors.addMachine)
            } else {
                pages
            }
        }
        .modifier(MobilePageSurface())
        .navigationTitle(String(localized: "Home"))
        .toolbarTitleDisplayMode(.inline)
        .onAppear {
            AppUsage.screen(.screenNow)
            cover.now = false
        }
        .onDisappear {
            cover.now = true
            // Not where the box goes, since an iPhone that turns on its side draws that anew.
            home.store?.kept.answer.leave()
        }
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
        if home.pager.inView > 1 && !home.pager.showsAll { wide } else { narrow }
    }

    /// One column in view, or both of the agent as one. The whole page scrolls as one, so the bars and the title do what they do on every page.
    private var narrow: some View {
        ScrollView {
            HomePagerView(pager: $home.pager, turning: $turning.now, page: height) { slot in
                // Part of the page, so a finger on it still turns to another column.
                column(slot).padding(.bottom, room.height)
            }
            .environment(\.homeColumnScrolls, false)
            .withoutRefresh()
        }
        .scrollPosition($scroll)
        .refreshable {
            async let agents: Void = now.refresh()
            await home.store?.pull()
            await agents
        }
        // The insets are already off it.
        .onScrollGeometryChange(for: CGFloat.self) {
            $0.containerSize.height
        } action: { _, height in
            self.height.now = height
        }
        .onScrollGeometryChange(for: Double.self) {
            HomeTitle.opacity(scrolled: $0.contentOffset.y + $0.contentInsets.top)
        } action: { _, opacity in
            home.titleOpacity = opacity
        }
        .onDisappear { home.titleOpacity = 0 }
        .onChange(of: home.pager.leftmost) { _, _ in
            withAnimation(reduceMotion ? nil : .smooth(duration: 0.35)) { scroll.scrollTo(edge: .top) }
        }
        .ignoresSafeArea(.keyboard, edges: .bottom)
        .overlay { box }
    }

    /// Two of the three columns beside each other, as on an iPhone on its side, each with a scroll of its own under the
    /// bar.
    private var wide: some View {
        HomePagerView(pager: $home.pager, turning: $turning.now) { slot in
            // The rows run on under the box, and the last one still scrolls clear of it.
            column(slot)
                .contentMargins(.bottom, room.covered + MobileSpacing.xLarge)
                .clipped()
        }
        .onGeometryChange(for: CGRect.self) {
            $0.frame(in: .global)
        } action: {
            room.columns = $0
        }
        .ignoresSafeArea(.all, edges: .bottom)
        .overlay { box }
    }

    private var box: some View {
        HomeBox(
            runtime: runtime, now: now, scheduled: scheduled, home: home, room: room, turning: turning)
    }

    @ViewBuilder private func column(_ slot: HomePager.Slot) -> some View {
        switch slot {
        case .own:
            HomeOwnColumn(
                runtime: runtime, projects: projects, now: now, scheduled: scheduled, home: home, folds: folds,
                doors: pressed,
                calledAway: home.pager.shows(.first) ? home.away : nil, covered: { [cover] in cover.now },
                newChat: movedOn.then { newChat = true }, openFolder: movedOn.then { openingFolder = true }
            )
            .equatable()
        case .first: agents(.first)
        case .second: agents(.second)
        case .both: agents(.both)
        }
    }

    private func agents(_ part: HomeAgentColumns.Part) -> some View {
        HomeAgentColumns(
            part: part, runtime: runtime, now: now, home: home, folds: folds, doors: pressed,
            openLink: movedOn.then { link = $0 }, newChat: movedOn.then { newChat = true },
            openFolder: movedOn.then { openingFolder = true }
        )
        .equatable()
    }
}

/// Whether another page or tab stands over Home, until a swipe back shows the first of it again. An object, so only what
/// reads it is drawn again as a page comes and goes.
@MainActor @Observable final class HomeCover {
    var now = false
}

/// How tall the page is between the bars. It changes on every frame while a bar comes or goes, so nothing but the frame
/// around the columns reads it.
@MainActor @Observable final class HomePageHeight {
    var now: CGFloat = 0
}

struct HomeWordmark: ToolbarContent {
    /// What the bar of a sidebar leaves short of the margin its rows start at.
    var inset: CGFloat = 0

    var body: some ToolbarContent {
        ToolbarItem(id: "home.wordmark", placement: .topBarLeading) {
            Image("RuimteWordmark").resizable().scaledToFit().frame(width: 84)
                .foregroundStyle(MobileStyle.text)
                .modifier(SplashLanding())
                .padding(.leading, inset)
                .accessibilityHidden(true)
        }
        // No button, so without the glass of one.
        .sharedBackgroundVisibility(.hidden)
    }
}

struct HomeTitleItem: ToolbarContent {
    let home: HomeModel

    var body: some ToolbarContent {
        ToolbarItem(id: "home.title", placement: .principal) { HomeTitle(home: home) }
            .sharedBackgroundVisibility(.hidden)
    }
}

/// The name of the page in the bar, once it scrolls. At rest the wordmark says enough.
struct HomeTitle: View {
    let home: HomeModel
    private static let fade: CGFloat = 20

    var body: some View {
        Text("Home").font(.headline)
            .opacity(home.titleOpacity)
            .accessibilityAddTraits(.isHeader)
    }

    static func opacity(scrolled: CGFloat) -> Double { Double(min(max(scrolled / fade, 0), 1)) }
}

extension EnvironmentValues {
    /// Whether a column of Home scrolls by itself. With one in view the page scrolls instead.
    @Entry var homeColumnScrolls = true
}

struct HomeColumnScroll<Content: View>: View {
    /// What a pull does while the column scrolls by itself; the page has its own.
    var refresh: (@MainActor () async -> Void)?
    @ViewBuilder let content: Content
    @Environment(\.homeColumnScrolls) private var scrolls

    var body: some View {
        if !scrolls {
            content
        } else if let refresh {
            ScrollView { content.withoutRefresh() }.refreshable { await refresh() }
        } else {
            ScrollView { content }
        }
    }
}

/// The columns as one row that scrolls sideways, a column at a time, whatever number of them is in view.
struct HomePagerView<Column: View>: View {
    @Binding var pager: HomePager
    /// Whether the row moves, by a finger or by itself.
    @Binding var turning: Bool
    /// Set where the page around the row scrolls: the row is then as tall as the column in view, and at least this.
    var page: HomePageHeight?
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
                        .fixedSize(horizontal: false, vertical: page != nil)
                        .onGeometryChange(for: CGFloat.self) {
                            $0.size.height
                        } action: {
                            heights[slot] = $0
                        }
                        .background(ground(slot))
                        .overlay(alignment: .leading) {
                            if pager.inView > 1 && !pager.showsAll && slot != .own {
                                Rectangle().fill(MobileStyle.separator).frame(width: 1).ignoresSafeArea()
                            }
                        }
                }
            }
            .scrollTargetLayout()
            .modifier(HomePagerHeight(page: page, column: shownHeight))
        }
        .modifier(HomePagerHeight(page: page, column: shownHeight))
        // Never taller than its room. A column is at least as tall as the margin it keeps under the box, and that margin
        // comes from this height, so in the little room halfway a turn the page would lay out again without an end.
        .frame(minHeight: page == nil ? 0 : nil, maxHeight: page == nil ? .infinity : nil)
        // A column next to a shorter one shows whole while it comes in.
        .scrollClipDisabled(page != nil)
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

    private var shownHeight: CGFloat { heights[pager.slots[pager.first]] ?? 0 }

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

private struct HomePagerHeight: ViewModifier {
    let page: HomePageHeight?
    /// How tall the column in view is.
    let column: CGFloat

    func body(content: Content) -> some View {
        content.frame(height: page.map { max($0.now, column) }, alignment: .top)
    }
}

/// The columns as bars over the prompt box: which are in view, what waits in the first, and a tap to go to one.
struct HomeBars: View {
    @Bindable var home: HomeModel
    let waiting: Int
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        HStack(spacing: 0) {
            ForEach(home.pager.columns.indices, id: \.self) { column in
                Button {
                    home.pager.ask(for: column)
                } label: {
                    bar(home.pager.columns[column], lit: home.pager.lit.contains(column))
                        .padding(.horizontal, 5)
                        .frame(minHeight: 28)
                        // A finger gets the room around the glass as well.
                        .contentShape(Rectangle().inset(by: -8))
                }
                .buttonStyle(.plain)
                .accessibilityLabel(label(home.pager.columns[column]))
                .accessibilityAddTraits(home.pager.lit.contains(column) ? .isSelected : [])
                .accessibilityIdentifier("home.bar.\(column)")
            }
        }
        .padding(.horizontal, 7)
        .glassEffect(.regular, in: .capsule)
        .animation(reduceMotion ? nil : .smooth(duration: 0.2), value: home.pager.lit)
    }

    @ViewBuilder private func bar(_ column: HomePager.Slot, lit: Bool) -> some View {
        if column == .own && waiting > 0 {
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

    private func label(_ column: HomePager.Slot) -> Text {
        switch column {
        case .own: waiting > 0 ? Text("Your agents, \(waiting) need you") : Text("Your agents")
        case .first: Text("First column")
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
    var asked = 0
    /// Moves when a tap from outside the app landed on a page, which the answer would stand over.
    var landings = 0
    /// The machine a notification asked Home for, taken once.
    var machine: Binding<String?> = .constant(nil)
    @Environment(\.scenePhase) private var phase

    func body(content: Content) -> some View {
        content
            .onChange(of: phase == .background) { _, _ in reconcile() }
            .onChange(of: runtime.machines.map(\.id)) { _, _ in reconcile() }
            // A new link brings new sessions, while the machines stay the same.
            .onChange(of: runtime.connectionRevision) { _, _ in reconcile() }
            .onChange(of: asked) { _, _ in home.pager.ask(for: 0) }
            .onChange(of: machine.wrappedValue, initial: true) { _, id in
                guard let id else { return }
                machine.wrappedValue = nil
                // The machines may still be read when a notification opened the app.
                if runtime.machines.isEmpty || runtime.machines.contains(where: { $0.id == id }) {
                    home.pick(id, runtime: runtime)
                }
            }
            .onChange(of: landings) { _, _ in
                if let answer = home.store?.kept.answer, answer.opens { answer.fold() }
            }
            .onAppear(perform: reconcile)
            .onDisappear { home.stop() }
    }

    private func reconcile() { home.reconcile(runtime: runtime, active: phase != .background) }
}
