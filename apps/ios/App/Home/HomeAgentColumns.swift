import RuimteIntelligentUI
import RuimtePulsar
import RuimteShared
import RuimteTransport
import SwiftUI

/// The columns an agent writes, or what stands there while there is nothing to show.
struct HomeAgentColumns: View {
    enum Part {
        case first, second
        /// Both beside each other in one page that scrolls as a whole.
        case both
    }

    let part: Part
    let runtime: AppRuntime
    let now: NowModel
    let home: HomeModel
    let folds: HomeFolds
    let doors: HomeDoors
    let openLink: (HomeLink) -> Void
    let newChat: () -> Void
    let openFolder: () -> Void
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        HomeColumnScroll(refresh: { await home.store?.pull() }) {
            content
                .padding(.horizontal, HomeRowMetrics.margin)
                .padding(.top, MobileSpacing.xSmall)
                .frame(maxWidth: .infinity, alignment: .topLeading)
        }
    }

    @ViewBuilder private var content: some View {
        switch HomeAgentState(home) {
        case .choose: if part != .second { HomeMachineChoice(runtime: runtime, home: home) }
        case .connecting:
            if part != .second {
                MobileLoadingRow(String(localized: "Connecting")).frame(maxWidth: .infinity, minHeight: 120)
            }
        case .away:
            if part != .second {
                HomeMachineAway(name: home.machineName) {
                    home.session?.tryAgain()
                }
            }
        case .unread(let store): if part != .second { unread(store) }
        case .tooOld:
            if part != .second {
                HomeNotice(
                    icon: "circle-arrow-up", title: String(localized: "\(home.machineName) needs an update"),
                    text: String(localized: "Update Ruimte there to use the rest of Home."))
            }
        case .empty(let store): standing(store) { empty(store) }
        case .written(let store, let document): standing(store) { cards(store, document) }
        }
    }

    /// The page as it was read last, under why it may be behind.
    private func standing(_ store: HomeStore, @ViewBuilder page: () -> some View) -> some View {
        VStack(alignment: .leading, spacing: MobileSpacing.medium) {
            if store.unread && part != .second { unread(store) }
            page()
        }
        // Two machines can have a card with the same id, and a card of the other one would keep the first one's block.
        .id(ObjectIdentifier(store))
    }

    private func unread(_ store: HomeStore) -> some View {
        HomeTrouble(
            icon: "circle-alert", text: String(localized: "This machine could not read your Home."),
            action: String(localized: "Try again")
        ) { Task { await store.refresh() } }
    }

    @ViewBuilder private func empty(_ store: HomeStore) -> some View {
        let ways = HomeEmptyWays(store: store, newChat: newChat, openFolder: openFolder)
        switch part {
        case .first: ways
        case .second: HomeExamples(store: store)
        case .both:
            HStack(alignment: .top, spacing: MobileSpacing.large) {
                ways
                HomeExamples(store: store)
            }
        }
    }

    @ViewBuilder private func cards(_ store: HomeStore, _ document: HomeDocument) -> some View {
        let placement = HomePlacement(document.cards, showsAll: part == .both)
        switch part {
        case .first:
            VStack(alignment: .leading, spacing: MobileSpacing.medium) {
                heading(document)
                list(placement.first, store: store)
            }
        case .second:
            list(placement.second, store: store)
        case .both:
            VStack(alignment: .leading, spacing: MobileSpacing.medium) {
                heading(document)
                list(placement.across, store: store)
                HStack(alignment: .top, spacing: MobileSpacing.medium) {
                    list(placement.first, store: store)
                    list(placement.second, store: store)
                }
            }
        }
    }

    @ViewBuilder private func heading(_ document: HomeDocument) -> some View {
        if let heading = document.heading {
            // The words of the time change as it passes.
            TimelineView(.periodic(from: .now, by: 60)) { timeline in
                HomeHeadingView(
                    heading: heading, at: heading.at ?? document.updatedAt, now: timeline.date, large: part == .both)
            }
        }
    }

    private func list(_ cards: [HomeCard], store: HomeStore) -> some View {
        VStack(alignment: .leading, spacing: MobileSpacing.medium) {
            ForEach(cards) { card in
                HomeCardView(
                    card: card, store: store, folds: folds, now: now,
                    session: home.session, projectID: card.projectID ?? store.state?.chat?.projectID,
                    open: doors.open, openLink: openLink
                )
                .equatable()
                .id("\(card.id)/\(store.laid(card))")
                .transition(.asymmetric(insertion: .identity, removal: .opacity))
            }
        }
        .frame(maxWidth: .infinity, alignment: .topLeading)
        .animation(reduceMotion ? nil : .smooth(duration: 0.35), value: cards.map(\.id))
    }
}

extension HomeAgentColumns: @MainActor Equatable {
    /// Without the closures, as `HomeOwnColumn` is compared.
    static func == (lhs: Self, rhs: Self) -> Bool {
        lhs.part == rhs.part && lhs.runtime === rhs.runtime && lhs.now === rhs.now && lhs.home === rhs.home
            && lhs.folds === rhs.folds
    }
}

/// What the agent columns show, by what is known of the machine that keeps this Home.
enum HomeAgentState {
    case choose
    case connecting
    case away
    case tooOld
    /// The machine is there, but the page did not come.
    case unread(HomeStore)
    case empty(HomeStore)
    case written(HomeStore, HomeDocument)

    @MainActor init(_ home: HomeModel) {
        guard let store = home.store else {
            self = .choose
            return
        }
        if store.tooOld {
            self = .tooOld
        } else if let document = store.document {
            self = document.isEmpty ? .empty(store) : .written(store, document)
        } else if home.session?.lost == true {
            self = .away
        } else {
            self = store.unread ? .unread(store) : .connecting
        }
    }
}

/// The line an agent wrote over its cards, with who wrote it and when.
private struct HomeHeadingView: View {
    let heading: HomeHeading
    let at: Date?
    let now: Date
    let large: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            if let byline {
                Label(byline, lucideIcon: heading.routine ? "calendar-clock" : "messages-square", iconSize: 13)
                    .font(.footnote).foregroundStyle(MobileStyle.muted)
            }
            Text(verbatim: heading.title)
                .font(large ? .title.weight(.semibold) : .title2.weight(.semibold))
                .foregroundStyle(MobileStyle.text)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityAddTraits(.isHeader)
        }
        .padding(.vertical, MobileSpacing.xSmall)
    }

    private var byline: String? {
        let time = at.map { Format.moment($0, now: now, padded: false) }
        let parts = [heading.from, time].compactMap(\.self)
        return parts.isEmpty ? nil : parts.joined(separator: ", ")
    }
}

/// A card an agent wrote: a head that folds it, and its block drawn as a chat draws it.
struct HomeCardView: View {
    let card: HomeCard
    let store: HomeStore
    let folds: HomeFolds
    let now: NowModel
    let session: SharedMachineSession?
    let projectID: String?
    let open: (ProjectViewTarget) -> Void
    let openLink: (HomeLink) -> Void
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.dynamicTypeSize) private var typeSize
    @State private var entered: Bool
    /// Moves when the card says something else than it did.
    @State private var rewrites = 0

    init(
        card: HomeCard, store: HomeStore, folds: HomeFolds, now: NowModel, session: SharedMachineSession?,
        projectID: String?, open: @escaping (ProjectViewTarget) -> Void, openLink: @escaping (HomeLink) -> Void
    ) {
        self.card = card
        self.store = store
        self.folds = folds
        self.now = now
        self.session = session
        self.projectID = projectID
        self.open = open
        self.openLink = openLink
        _entered = State(initialValue: !store.arrives(card))
    }

    private var foldKey: String { HomeFolds.card(card.id, on: store.machineID) }
    private var folded: Bool { folds.holds(foldKey) }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Button {
                withAnimation(reduceMotion ? nil : .smooth(duration: 0.25)) { folds.toggle(foldKey) }
            } label: {
                head
            }
            .buttonStyle(.plain)
            .modifier(HomeFoldAccessibility(folded: folded))
            if !folded {
                Rectangle().fill(MobileStyle.separator).frame(height: 1)
                if card.pending {
                    UiSkeleton().uiPartPadding().accessibilityHidden(true)
                } else {
                    block
                }
            }
        }
        .animation(reduceMotion ? nil : .smooth(duration: 0.35), value: card.pending)
        .background(MobileStyle.panel, in: RoundedRectangle(cornerRadius: MobileMetrics.cardRadius))
        .overlay {
            RoundedRectangle(cornerRadius: MobileMetrics.cardRadius).strokeBorder(MobileStyle.hairline, lineWidth: 1)
        }
        .overlay {
            HomeCardLight(rewrites: rewrites).allowsHitTesting(false).accessibilityHidden(true)
        }
        .clipShape(RoundedRectangle(cornerRadius: MobileMetrics.cardRadius))
        .opacity(entered ? 1 : 0)
        .offset(y: entered || reduceMotion ? 0 : 14)
        .onAppear(perform: enter)
        .onChange(of: card) { old, new in
            if old.revision != new.revision && !old.pending && !new.pending && !reduceMotion { rewrites += 1 }
        }
        .accessibilityIdentifier("home.card.\(card.id)")
    }

    private func enter() {
        let delay = store.enter(card)
        guard !entered else { return }
        withAnimation(reduceMotion ? .easeOut(duration: 0.15) : .smooth(duration: 0.45).delay(delay ?? 0)) {
            entered = true
        }
    }

    private var head: some View {
        HStack(alignment: .firstTextBaseline, spacing: 10) {
            if let icon = card.icon, LucideNames.icon(named: icon) != nil {
                LucideIcon(name: icon, size: 16).foregroundStyle(UiToneStyle.color(card.tone))
                    .centeredOnFirstLine(of: .subheadline)
                    .accessibilityHidden(true)
            }
            VStack(alignment: .leading, spacing: 2) {
                Text(verbatim: card.title).font(.subheadline.weight(.semibold)).foregroundStyle(MobileStyle.text)
                if let detail = card.detail {
                    Text(verbatim: detail).font(.footnote).foregroundStyle(MobileStyle.muted)
                }
                if typeSize.isAccessibilitySize { aside(alignment: .leading) }
            }
            .multilineTextAlignment(.leading)
            .frame(maxWidth: .infinity, alignment: .leading)
            // Large text needs the whole width for the title.
            if !typeSize.isAccessibilitySize && (card.projectID != nil || card.note != nil) {
                aside(alignment: .trailing)
                    .frame(maxWidth: 130, alignment: .trailing)
                    .fixedSize(horizontal: true, vertical: false)
            }
            HomeFoldMark(folded: folded).centeredOnFirstLine(of: .subheadline)
        }
        .padding(.horizontal, 14).padding(.vertical, MobileSpacing.medium)
        .frame(minHeight: 44)
        .contentShape(Rectangle())
    }

    private func aside(alignment: HorizontalAlignment) -> some View {
        VStack(alignment: alignment, spacing: 2) {
            if let id = card.projectID, let session {
                HomeCardProject(now: now, session: session, projectID: id)
            }
            if let note = card.note {
                // The one thing that says how fresh a card is, so it fades with the link to its machine.
                Label(note, lucideIcon: "clock", iconSize: 12).opacity(store.connected ? 1 : 0.5)
            }
        }
        .font(.footnote).foregroundStyle(MobileStyle.muted).lineLimit(1)
    }

    private struct Shown: Equatable {
        let card: HomeCard
        let choice: JSONValue?
    }

    private var block: some View {
        let block = store.block(for: card)
        let shown = Shown(card: card, choice: store.choice(on: card))
        return UiBlockView(model: block.model, localKey: "home/\(store.machineID)/\(card.id)", framed: false)
            .environment(\.uiOnHome, true)
            .environment(
                \.uiHost,
                UiHost(projectID: projectID, nodesAnywhere: true, connected: store.ready) { destination in
                    guard case .node(let projectID, let viewID, let nodeID) = destination else {
                        openLink(HomeLink(destination: destination, client: store.client))
                        return
                    }
                    open(
                        ProjectViewTarget(
                            machineID: store.machineID, projectID: projectID, viewID: viewID, itemID: nodeID))
                }
            )
            .task(id: shown) { await block.update(card, answered: shown.choice) }
    }
}

/// A file, diff or commit a card points at, and the machine it is on.
@MainActor struct HomeLink {
    let destination: UiLinkDestination
    let client: any MachineRequesting
    /// Holds what a person picks in a file with conflicts while the sheet is up.
    let conflict: GitConflictSession?

    init(destination: UiLinkDestination, client: any MachineRequesting) {
        self.destination = destination
        self.client = client
        if case .diff(let cwd, _, _, true) = destination {
            conflict = GitConflictSession(cwd: cwd)
        } else {
            conflict = nil
        }
    }
}

/// Shows a link over Home. On the page and not on the card, which goes when the page is written anew or folds into
/// other columns.
struct HomeLinkSheet: ViewModifier {
    @Binding var link: HomeLink?

    func body(content: Content) -> some View {
        content.mobileSheet(isPresented: $link.isPresent()) {
            if let link {
                NavigationStack {
                    page(link).toolbar {
                        ToolbarItem(placement: .cancellationAction) { CloseButton { self.link = nil } }
                    }
                }
            }
        }
    }

    @ViewBuilder private func page(_ link: HomeLink) -> some View {
        let client = link.client
        switch link.destination {
        case .file(let path, let line): FileContentPage(client: client, path: path, initialLine: line)
        case .diff(_, let path, _, true):
            if let conflict = link.conflict { GitConflictFilePage(client: client, session: conflict, path: path) }
        case .diff(let cwd, let path, let staged, false):
            GitDiffPage(client: client, target: GitDiffTarget(cwd: cwd, path: path, staged: staged, commit: nil))
        case .commit(let cwd, let sha):
            GitDiffPage(client: client, target: GitDiffTarget(cwd: cwd, path: nil, staged: false, commit: sha))
        case .node: EmptyView()
        }
    }
}

/// What a column says in place of cards.
private struct HomeNotice: View {
    let icon: String
    let title: String
    let text: String

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Label(title, lucideIcon: icon, iconSize: 18)
                .font(.headline).foregroundStyle(MobileStyle.text)
                .accessibilityAddTraits(.isHeader)
            Text(verbatim: text).font(.subheadline).foregroundStyle(MobileStyle.muted)
        }
        .padding(.vertical, MobileSpacing.medium)
    }
}

/// Which machine keeps the Home of this device, asked once there are several.
private struct HomeMachineChoice: View {
    let runtime: AppRuntime
    let home: HomeModel
    @Environment(\.movedOn) private var movedOn

    var body: some View {
        VStack(alignment: .leading, spacing: MobileSpacing.small) {
            HomeNotice(
                icon: "house", title: String(localized: "Choose a machine"),
                text: String(localized: "It keeps your Home."))
            ForEach(runtime.machines, id: \.id) { machine in
                let session = runtime.session(for: machine)
                HomeChoiceButton(
                    title: session.endpoint.label ?? machine.name, icon: session.icons.icon?.value ?? "server"
                ) {
                    movedOn()
                    home.pick(machine.id, runtime: runtime)
                }
            }
        }
    }
}

struct HomeChoiceButton: View {
    let title: String
    let icon: String
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: 10) {
                LucideIcon(name: icon, size: 16).foregroundStyle(MobileStyle.muted).accessibilityHidden(true)
                Text(verbatim: title).font(.subheadline).foregroundStyle(MobileStyle.text)
                    .multilineTextAlignment(.leading)
                Spacer(minLength: 0)
            }
            .padding(.horizontal, 14).padding(.vertical, MobileSpacing.small)
            .frame(minHeight: 48)
            .background(MobileStyle.panel, in: RoundedRectangle(cornerRadius: 14))
            .overlay { RoundedRectangle(cornerRadius: 14).strokeBorder(MobileStyle.hairline, lineWidth: 1) }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }
}

private struct HomeEmptyWays: View {
    let store: HomeStore
    let newChat: () -> Void
    let openFolder: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: MobileSpacing.small) {
            HomeNotice(
                icon: "house", title: String(localized: "Your Home is empty"),
                text: String(localized: "Ask for what you want to see here."))
            ForEach((store.state?.otherDevices ?? []).filter(\.written)) { device in
                HomeChoiceButton(title: String(localized: "Use the Home of \(device.name)"), icon: "copy") {
                    Task { await store.requestTake(from: device) }
                }
                .disabled(!store.connected)
            }
            HomeChoiceButton(title: String(localized: "New chat"), icon: "message-square-plus", action: newChat)
            HomeChoiceButton(title: String(localized: "Open folder"), icon: "folder-plus", action: openFolder)
        }
        .frame(maxWidth: .infinity, alignment: .topLeading)
    }
}

/// Questions to start with. A tap puts one in the prompt box, where a person can still change it.
private struct HomeExamples: View {
    let store: HomeStore

    private var questions: [String] {
        [
            String(localized: "Show my open pull requests"),
            String(localized: "What did my agents finish today?"),
            String(localized: "Give me a morning report every weekday"),
        ]
    }

    var body: some View {
        VStack(alignment: .leading, spacing: MobileSpacing.small) {
            Text("Try asking").font(.subheadline.weight(.medium)).foregroundStyle(MobileStyle.muted)
                .accessibilityAddTraits(.isHeader)
                .padding(.vertical, MobileSpacing.medium)
            ForEach(questions, id: \.self) { question in
                HomeChoiceButton(title: question, icon: "sparkles") { store.suggest(question) }
                    .disabled(store.asking)
            }
        }
        .frame(maxWidth: .infinity, alignment: .topLeading)
    }
}

/// The project a card is about. It looks that up itself, so a change on the machine draws this line and not the cards.
private struct HomeCardProject: View {
    let now: NowModel
    let session: SharedMachineSession
    let projectID: String

    var body: some View {
        let feed = now.feeds[session.machine.id]
        if let project = feed?.projects.first(where: { $0.summary.projectId == projectID })?.summary {
            HStack(spacing: 5) {
                ProjectBadge(summary: project, session: session, size: 14, tile: false)
                Text(verbatim: project.name)
            }
        }
    }
}

/// Lights the edge of a card that was rewritten and lets it fade. Core Animation runs the fade outside the app, where
/// SwiftUI would draw Home again for every frame of it.
private struct HomeCardLight: UIViewRepresentable {
    let rewrites: Int

    func makeCoordinator() -> Coordinator { Coordinator(seen: rewrites) }

    func makeUIView(context: Context) -> UIView {
        let view = UIView()
        view.backgroundColor = .clear
        view.layer.cornerRadius = MobileMetrics.cardRadius
        view.layer.cornerCurve = .continuous
        view.layer.borderWidth = 1.5
        view.layer.opacity = 0
        return view
    }

    func updateUIView(_ view: UIView, context: Context) {
        guard context.coordinator.seen != rewrites else { return }
        context.coordinator.seen = rewrites
        view.layer.borderColor = MobileStyle.accentColor.resolvedColor(with: view.traitCollection).cgColor
        let fade = CABasicAnimation(keyPath: "opacity")
        fade.fromValue = 0.8
        fade.toValue = 0
        fade.duration = 1.4
        fade.timingFunction = CAMediaTimingFunction(name: .easeOut)
        view.layer.add(fade, forKey: "light")
    }

    final class Coordinator {
        var seen: Int

        init(seen: Int) { self.seen = seen }
    }
}

extension HomeCardView: @MainActor Equatable {
    /// Without the closures, as `HomeOwnColumn` is compared.
    static func == (lhs: Self, rhs: Self) -> Bool {
        lhs.card == rhs.card && lhs.store === rhs.store && lhs.folds === rhs.folds && lhs.now === rhs.now
            && lhs.session === rhs.session && lhs.projectID == rhs.projectID
    }
}
