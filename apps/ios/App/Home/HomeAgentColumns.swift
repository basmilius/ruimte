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
    let newChat: () -> Void
    let openFolder: () -> Void

    var body: some View {
        ScrollView {
            content
                .padding(.horizontal, MobileSpacing.large)
                .padding(.top, MobileSpacing.xSmall)
                .frame(maxWidth: .infinity, alignment: .topLeading)
        }
        .scrollIndicators(.hidden)
        .refreshable { await home.store?.refresh() }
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
                    if home.session?.lost == true {
                        home.session?.tryAgain()
                    } else {
                        Task { await home.store?.refresh() }
                    }
                }
            }
        case .tooOld:
            if part != .second {
                HomeNotice(
                    icon: "circle-arrow-up", title: String(localized: "\(home.machineName) needs an update"),
                    text: String(localized: "Update Ruimte there to use the rest of Home."))
            }
        case .empty(let store): empty(store)
        case .written(let store, let document): cards(store, document)
        }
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
            HomeHeadingView(heading: heading, at: document.updatedAt, large: part == .both)
        }
    }

    private func list(_ cards: [HomeCard], store: HomeStore) -> some View {
        VStack(alignment: .leading, spacing: MobileSpacing.medium) {
            ForEach(cards) { card in
                HomeCardView(
                    card: card, store: store, folds: folds, project: project(of: card),
                    session: home.session, projectID: card.projectID ?? store.state?.chat?.projectID,
                    machineID: home.machineID, open: doors.open)
            }
        }
        .frame(maxWidth: .infinity, alignment: .topLeading)
    }

    private func project(of card: HomeCard) -> ProjectSummary? {
        guard let machineID = home.machineID, let id = card.projectID else { return nil }
        return now.feeds[machineID]?.projects.first { $0.summary.projectId == id }?.summary
    }
}

/// What the agent columns show, by what is known of the machine that keeps this Home.
enum HomeAgentState {
    case choose
    case connecting
    case away
    case tooOld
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
        } else {
            self = home.session?.lost == true || store.unread ? .away : .connecting
        }
    }
}

/// The line an agent wrote over its cards, with who wrote it and when.
private struct HomeHeadingView: View {
    let heading: HomeHeading
    let at: Date?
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
        let time = at.map { Format.moment($0, now: .now, padded: false) }
        let parts = [heading.from, time].compactMap(\.self)
        return parts.isEmpty ? nil : parts.joined(separator: ", ")
    }
}

/// A card an agent wrote: a head that folds it, and its block drawn as a chat draws it.
struct HomeCardView: View {
    let card: HomeCard
    let store: HomeStore
    let folds: HomeFolds
    let project: ProjectSummary?
    let session: SharedMachineSession?
    let projectID: String?
    let machineID: String?
    let open: (ProjectViewTarget) -> Void
    @State private var link: UiLinkDestination?
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    private var folded: Bool { folds.holds(HomeFolds.card(card.id)) }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Button {
                withAnimation(reduceMotion ? nil : .smooth(duration: 0.25)) { folds.toggle(HomeFolds.card(card.id)) }
            } label: {
                head
            }
            .buttonStyle(.plain)
            .modifier(HomeFoldAccessibility(folded: folded))
            if !folded {
                Rectangle().fill(MobileStyle.separator).frame(height: 1)
                block.padding(14)
            }
        }
        .background(MobileStyle.panel, in: RoundedRectangle(cornerRadius: MobileMetrics.cardRadius))
        .overlay {
            RoundedRectangle(cornerRadius: MobileMetrics.cardRadius).strokeBorder(MobileStyle.hairline, lineWidth: 1)
        }
        .clipShape(RoundedRectangle(cornerRadius: MobileMetrics.cardRadius))
        .accessibilityIdentifier("home.card.\(card.id)")
        .modifier(HomeLinkSheet(link: $link, client: store.client))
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
            }
            .multilineTextAlignment(.leading)
            .frame(maxWidth: .infinity, alignment: .leading)
            aside
            HomeFoldMark(folded: folded).centeredOnFirstLine(of: .subheadline)
        }
        .padding(.horizontal, 14).padding(.vertical, MobileSpacing.medium)
        .frame(minHeight: 44)
        .contentShape(Rectangle())
    }

    @ViewBuilder private var aside: some View {
        VStack(alignment: .trailing, spacing: 2) {
            if let project, let session {
                HStack(spacing: 5) {
                    ProjectBadge(summary: project, session: session, size: 14, tile: false)
                    Text(verbatim: project.name)
                }
            }
            if let note = card.note {
                // The one thing that says how fresh a card is, so it fades with the link to its machine.
                Label(note, lucideIcon: "clock", iconSize: 12).opacity(store.connected ? 1 : 0.5)
            }
        }
        .font(.footnote).foregroundStyle(MobileStyle.muted).lineLimit(1)
        .frame(maxWidth: 130, alignment: .trailing)
        .fixedSize(horizontal: true, vertical: false)
    }

    private struct Shown: Equatable {
        let card: HomeCard
        let choice: JSONValue?
    }

    private var block: some View {
        let block = store.block(for: card)
        let shown = Shown(card: card, choice: store.choice(on: card))
        return UiBlockView(model: block.model, localKey: "home/\(card.id)", banded: false)
            .environment(
                \.uiHost,
                UiHost(projectID: projectID, connected: store.connected) { destination in
                    guard case .node(let viewID, let nodeID) = destination else {
                        link = destination
                        return
                    }
                    guard let machineID, let projectID else { return }
                    open(
                        ProjectViewTarget(
                            machineID: machineID, projectID: projectID, viewID: viewID, itemID: nodeID))
                }
            )
            .task(id: shown) { await block.update(card, answered: shown.choice) }
    }
}

/// A file, diff or commit a card points at, over Home.
private struct HomeLinkSheet: ViewModifier {
    @Binding var link: UiLinkDestination?
    let client: any MachineRequesting

    func body(content: Content) -> some View {
        content.mobileSheet(isPresented: $link.isPresent()) {
            NavigationStack {
                page.toolbar {
                    ToolbarItem(placement: .cancellationAction) { CloseButton { link = nil } }
                }
            }
        }
    }

    @ViewBuilder private var page: some View {
        switch link {
        case .file(let path, let line): FileContentPage(client: client, path: path, initialLine: line)
        case .diff(let cwd, let path, let staged, _):
            GitDiffPage(client: client, target: GitDiffTarget(cwd: cwd, path: path, staged: staged, commit: nil))
        case .commit(let cwd, let sha):
            GitDiffPage(client: client, target: GitDiffTarget(cwd: cwd, path: nil, staged: false, commit: sha))
        case .node, nil: EmptyView()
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

    var body: some View {
        VStack(alignment: .leading, spacing: MobileSpacing.small) {
            HomeNotice(
                icon: "house", title: String(localized: "Choose a machine"),
                text: String(localized: "It keeps your Home."))
            ForEach(runtime.machines, id: \.id) { machine in
                let session = runtime.session(for: machine)
                HomeChoiceButton(
                    title: session.endpoint.label ?? machine.name, icon: session.icons.icon?.value ?? "server"
                ) { home.pick(machine.id, runtime: runtime) }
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
                HomeChoiceButton(title: question, icon: "sparkles") { store.draft = question }
            }
        }
        .frame(maxWidth: .infinity, alignment: .topLeading)
    }
}
