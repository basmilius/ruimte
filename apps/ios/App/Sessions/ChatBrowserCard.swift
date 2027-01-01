import RuimtePulsar
import RuimteTransport
import SwiftUI

/// What an agent did in headless browsers of its own in one stretch, with what it did and said in between, as
/// `BrowserRunCard` on the desktop. The last one of the chat shows its pages live while it is at work and has the buttons
/// to hold or stop them; every other one is a line.
struct ChatBrowserCard: View {
    let entry: ChatTimelineEntry
    let presentation: ChatPresentation
    let client: any MachineRequesting
    let chatID: String
    var workspace: MobileWorkspace?
    @State private var enlarged: BrowserCardPage?
    @State private var failure: String?

    /// The lines in sight while the card is closed and the agent is at work.
    private static let tail = 3

    private var store: BrowserRunStore? { presentation.browsers }

    var body: some View {
        let latest = presentation.latestBrowserRun == entry.id
        let run = ChatBrowserRun.read(
            entry.items.compactMap(\.item.toolItem), sessions: latest ? store?.sessions(of: chatID) ?? [] : [])
        let state = BrowserCardState(
            run: run, called: entry.items.last { $0.item.toolItem != nil }?.item.toolItem?.state == .running,
            asks: run.open.contains { store?.asking.contains($0.id) == true },
            inTurn: presentation.isAtWork(turnOf: entry), latest: latest, wentOn: presentation.latestRun != entry.id)
        Group {
            if state.atWork {
                live(run, state).modifier(ChatCardFrame(filled: true))
            } else {
                finished(run, state)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .fullScreenCover(item: $enlarged) { page in
            BrowserPagesPage(
                run: entry.id, chatID: chatID, pages: run.pages.filter { $0.state != .missing }, address: run.address,
                store: store, client: client, shown: page.id
            ) { enlarged = nil }
        }
        // The card that asks for a yes stands under the large page.
        .onChange(of: state.asks) { if state.asks { enlarged = nil } }
        .failureAlert("Could not change the session", $failure)
    }

    // MARK: At work

    private func live(_ run: BrowserRunView, _ state: BrowserCardState) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 10) {
                Image(lucide: "globe", size: 20).foregroundStyle(MobileStyle.muted).frame(width: 30, height: 30)
                    .overlay(alignment: .bottomTrailing) {
                        Circle().fill(state.tone).frame(width: 9, height: 9)
                            .padding(2).background(MobileStyle.surface, in: .circle).offset(x: 3, y: 3)
                    }
                    .accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 1) {
                    Text(verbatim: run.address ?? String(localized: "Browser")).font(.subheadline.weight(.semibold))
                        .foregroundStyle(MobileStyle.text).lineLimit(1).truncationMode(.middle)
                    Text(verbatim: state.now).font(.caption).foregroundStyle(MobileStyle.muted).lineLimit(2)
                }
                Spacer(minLength: 0)
                if let first = entry.items.first {
                    ChatElapsed(startedAt: first.item.createdAt, clock: true).font(.caption)
                        .foregroundStyle(MobileStyle.muted)
                }
            }
            .padding(.horizontal, 14).padding(.vertical, 12)
            MobileStyle.separator.frame(height: 1)
            VStack(alignment: .leading, spacing: 8) {
                pages(run, watching: enlarged == nil && store?.films == true && store?.streams == true)
                if store?.films == false {
                    note("Update Ruimte on the machine to see the pages here.")
                } else if store?.streams == false {
                    note("Live pages are turned off on this machine.")
                }
                steps(run, tail: Self.tail)
            }
            .padding(.horizontal, 14).padding(.vertical, 10)
            if !run.open.isEmpty {
                MobileStyle.separator.frame(height: 1)
                controls(run.open).padding(10)
            }
        }
        .accessibilityIdentifier("chat.browser")
    }

    private func controls(_ open: [BrowserSession]) -> some View {
        let paused = open.contains(where: \.paused)
        return HStack(spacing: 8) {
            Button {
                press(paused ? "resume" : "pause", open)
            } label: {
                Label(
                    paused ? String(localized: "Resume") : String(localized: "Pause"),
                    lucideIcon: paused ? "play" : "pause", iconSize: 14
                )
                .frame(maxWidth: .infinity)
            }
            .buttonStyle(MobileCapsuleButtonStyle(prominent: paused))
            Button(role: .destructive) {
                press("stop", open)
            } label: {
                Text("Stop").frame(maxWidth: .infinity)
            }
            .buttonStyle(MobileCapsuleButtonStyle())
        }
        .disabled(!presentation.connected)
    }

    private func press(_ action: String, _ sessions: [BrowserSession]) {
        Task {
            do { try await store?.press(action, sessions: sessions) } catch { failure = error.localizedDescription }
        }
    }

    // MARK: Over

    private func finished(_ run: BrowserRunView, _ state: BrowserCardState) -> some View {
        let others = entry.asides.flatMap(\.tools)
        let failed = run.failed + others.count { ChatToolPresentation.failed($0) }
        let counts = [
            String(localized: "\(run.lines.values.joined().count) steps"),
            others.isEmpty ? nil : String(localized: "\(others.count) other tool calls"),
        ].compactMap { $0 }.joined(separator: ", ")
        let absent = !run.pages.isEmpty && run.pages.allSatisfy { $0.state == .missing }
        return ChatLineCard(
            open: entry.expanded,
            press: .folds { presentation.toggleRun(entry, open: !entry.expanded) }, filled: true
        ) {
            Image(lucide: "globe", size: ChatLineMetrics.icon)
        } words: {
            Text(verbatim: run.address ?? String(localized: "Browser")).chatLineName().truncationMode(.middle)
            Text(
                verbatim: absent
                    ? String(localized: "not available") : run.stopped ? String(localized: "Stopped") : counts
            )
            .monospacedDigit().chatLineAside()
        } side: {
            if failed > 0 { Text("\(failed) failed").foregroundStyle(MobileStyle.statusError) }
        } content: {
            VStack(alignment: .leading, spacing: 8) {
                pages(run, watching: false)
                if absent { Text(verbatim: Self.missing(run.pages)).font(.footnote).foregroundStyle(MobileStyle.muted) }
                steps(run, tail: 0)
                // A person can hold or end what the agent left open for its next call.
                if state.inTurn, !run.open.isEmpty { controls(run.open) }
            }
            .padding(.horizontal, ChatLineMetrics.cardPadding).padding(.bottom, 10)
        }
    }

    /// WebKit comes with Ruimte itself, so a person has nothing to install for it.
    private static func missing(_ pages: [BrowserCardPage]) -> String {
        var names: [String] = []
        for page in pages {
            let browser = String(page.name.split(separator: "@").first ?? "")
            if browser != "webkit", !names.contains(BrowserWords.page(browser)) {
                names.append(BrowserWords.page(browser))
            }
        }
        return names.isEmpty
            ? String(localized: "WebKit pages need a Mac.")
            : String(localized: "Install \(names.formatted(.list(type: .and))) on this machine to let agents use it.")
    }

    // MARK: The pages and the steps

    /// One page as wide as the card, and several beside each other.
    @ViewBuilder private func pages(_ run: BrowserRunView, watching: Bool) -> some View {
        if run.pages.count == 1, let page = run.pages.first {
            // Without a picture a page that is over has nothing to show.
            if page.live || store?.picture(of: page.id, run: entry.id) != nil {
                tile(page, watching: watching, height: 208)
            }
        } else if run.pages.contains(where: { $0.live || store?.picture(of: $0.id, run: entry.id) != nil }) {
            LazyVGrid(columns: [GridItem(.adaptive(minimum: 132), spacing: 8)], alignment: .leading, spacing: 8) {
                ForEach(run.pages) { page in
                    VStack(alignment: .leading, spacing: 4) {
                        tile(page, watching: watching, height: 132)
                        HStack(spacing: 6) {
                            // The picture above it already says the name to VoiceOver.
                            Text(verbatim: BrowserWords.page(page.name)).lineLimit(1).accessibilityHidden(true)
                            Text(verbatim: Self.progress(page)).monospacedDigit().fixedSize()
                        }
                        .font(.caption)
                        .foregroundStyle(page.state == .failed ? MobileStyle.statusError : MobileStyle.muted)
                    }
                    .accessibilityElement(children: .combine)
                }
            }
        }
    }

    private static func progress(_ page: BrowserCardPage) -> String {
        if page.state == .missing { return String(localized: "not available") }
        if page.state == .starting, page.live { return String(localized: "starting") }
        return page.total == 0 ? "" : "\(page.done)/\(page.total)"
    }

    private func tile(_ page: BrowserCardPage, watching: Bool, height: CGFloat) -> some View {
        BrowserPagePicture(
            page: page, run: entry.id, store: store, client: client, watching: watching && page.live && !page.loading
        )
        .frame(height: height).frame(maxWidth: .infinity)
        .clipShape(.rect(cornerRadius: 8))
        .contentShape(.rect)
        .onTapGesture { if page.state != .missing { enlarged = page } }
        .accessibilityAddTraits(page.state == .missing ? [] : .isButton)
        .accessibilityLabel(BrowserWords.page(page.name))
        .accessibilityHint(page.state == .missing ? "" : "Show larger")
    }

    private func note(_ words: LocalizedStringKey) -> some View {
        Text(words).font(.footnote).foregroundStyle(MobileStyle.muted)
    }

    @ViewBuilder private func steps(_ run: BrowserRunView, tail: Int) -> some View {
        let shown = BrowserCardSteps(entry, lines: run.lines, tail: tail)
        VStack(alignment: .leading, spacing: 0) {
            if tail > 0, shown.earlier > 0 || shown.folds || entry.expanded {
                ChatExpansionButton(expanding: shown.folds) {
                    presentation.toggleRun(entry, open: shown.folds)
                } label: {
                    HStack(spacing: 8) {
                        Image(lucide: shown.folds ? "chevron-right" : "chevron-down", size: 14)
                        if !shown.folds {
                            Text("Show fewer")
                        } else if shown.earlier > 0 {
                            Text("\(shown.earlier) earlier steps")
                        } else {
                            Text("Show all")
                        }
                        Spacer(minLength: 0)
                    }
                    .font(.footnote).foregroundStyle(MobileStyle.muted)
                    .frame(minHeight: 28).contentShape(.rect)
                }
                .buttonStyle(.plain)
            }
            ForEach(shown.rows) { row in
                switch row.content {
                case .line(let line): BrowserStepLine(line: line)
                case .thought(let thought): ChatRunLine(icon: "brain", words: thought)
                case .aside(let aside):
                    ChatRunAsideRows(
                        rows: aside.rows, presentation: presentation, client: client, chatID: chatID,
                        workspace: workspace)
                }
            }
        }
        .font(.footnote).foregroundStyle(MobileStyle.muted)
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// How a run stands, from what the calls and the machine say of it.
struct BrowserCardState: Equatable {
    let atWork: Bool
    let asks: Bool
    let paused: Bool
    let inTurn: Bool
    private let line: BrowserLine?

    /// A session outlives the turn for its next call. Then nothing moves and the card reads as done, unless the person
    /// holds it, and what a later turn does elsewhere is not its work.
    init(run: BrowserRunView, called: Bool, asks: Bool, inTurn: Bool, latest: Bool, wentOn: Bool) {
        self.asks = latest && asks
        self.inTurn = latest && inTurn
        paused = run.open.contains(where: \.paused)
        line = run.now
        atWork =
            latest
            && (called || paused || asks || inTurn && !run.open.isEmpty && !wentOn || run.open.contains(where: \.busy))
    }

    @MainActor var tone: Color {
        asks ? MobileStyle.statusNeedsYou : paused ? MobileStyle.faint : MobileStyle.statusRunning
    }

    /// What the browser does now, or what stops it.
    var now: String {
        if asks { return String(localized: "Needs your permission") }
        if paused { return String(localized: "Paused") }
        return line.map(BrowserWords.line) ?? String(localized: "Thinking")
    }
}

/// Which lines of a card stand in sight.
@MainActor struct BrowserCardSteps {
    struct Row: Identifiable {
        enum Content {
            case line(BrowserLine)
            case thought(String)
            case aside(ChatRunAside)
        }

        let id: String
        let content: Content
    }

    let rows: [Row]
    /// How many lines stand above the ones in sight.
    let earlier: Int
    let folds: Bool

    /// `tail` is how many of the last lines stay in sight above what the card shows whole.
    init(_ entry: ChatTimelineEntry, lines: [String: [BrowserLine]], tail: Int) {
        let steps = ComputerCardSteps(entry)
        let whole = Set(steps.whole.map(\.id))
        var folded: [Row] = []
        var shown: [Row] = []
        for record in entry.items {
            let isWhole = whole.contains(record.id)
            let own = (lines[record.id] ?? []).enumerated().map { index, line in
                Row(id: "\(record.id)-\(index)", content: .line(line))
            }
            guard isWhole else {
                folded += own
                continue
            }
            if case .thinking(let thought) = record.item {
                let line = ChatThought.line(thought.text)
                if !line.isEmpty { shown.append(Row(id: record.id, content: .thought(line))) }
            }
            shown += own
            shown += entry.asides.filter { $0.after == record.id }.map {
                Row(id: "\(record.id)-aside", content: .aside($0))
            }
        }
        // The command a person opened after the last folded step stands right under that step.
        if let after = entry.openAfter, let aside = entry.asides.first(where: { $0.after == after }) {
            shown.insert(Row(id: "\(after)-aside", content: .aside(aside)), at: 0)
        }
        earlier = max(0, folded.count - tail)
        rows = folded.suffix(tail) + shown
        folds = earlier > 0 || !steps.foldedAsides.isEmpty
    }
}

private struct BrowserStepLine: View {
    let line: BrowserLine

    var body: some View {
        let failed = line.state == .failed
        ChatRunLine(
            icon: failed ? "x" : BrowserWords.icon(line.verb), words: BrowserWords.line(line),
            reason: failed ? BrowserWords.reason(line.code) : nil, failed: failed)
    }
}

/// One page of an agent's browser: live while it is watched, then as it last looked, and a globe where no picture came.
private struct BrowserPagePicture: View {
    let page: BrowserCardPage
    let run: String
    let store: BrowserRunStore?
    let client: any MachineRequesting
    let watching: Bool
    @State private var film: BrowserPageFilm?
    @State private var visible = false
    @Environment(\.scenePhase) private var scenePhase

    /// Enough for a tile as wide as a phone.
    private static let pixels = 960

    var body: some View {
        ZStack {
            Rectangle().fill(MobileStyle.inset)
            if let image = film?.image ?? store?.picture(of: page.id, run: run) {
                Image(uiImage: image).resizable().interpolation(.high).scaledToFit()
            } else {
                Image(lucide: "globe", size: 20).foregroundStyle(MobileStyle.faint)
            }
        }
        .onAppear { visible = true }
        .onDisappear { visible = false }
        .task(id: watching && visible && scenePhase == .active ? page.id : nil) {
            guard watching, visible, scenePhase == .active, let session = page.sessionID else { return }
            let film = film ?? BrowserPageFilm(client: client)
            self.film = film
            await film.follow(sessionID: session, page: page.name, width: Self.pixels) {
                store?.remember($0, of: page.id, run: run)
            }
        }
    }
}

/// The pages of a run over the screen, one at a time, live, with the zoom of any other picture.
private struct BrowserPagesPage: View {
    let run: String
    let chatID: String
    let pages: [BrowserCardPage]
    let address: String?
    let store: BrowserRunStore?
    let client: any MachineRequesting
    @State var shown: String
    let close: () -> Void
    @State private var film: BrowserPageFilm?
    @Environment(\.scenePhase) private var scenePhase

    /// As wide as the machine sends a page.
    private static let pixels = 1_280

    private var page: BrowserCardPage? { pages.first { $0.id == shown } }

    /// The page to follow; nil while there is nothing to follow, which leaves its last picture.
    private var watched: String? {
        guard let page, page.live, !page.loading, scenePhase == .active, store?.films == true, store?.streams == true
        else { return nil }
        return page.id
    }

    var body: some View {
        NavigationStack {
            Group {
                if let page, let image = film?.image ?? store?.picture(of: page.id, run: run) {
                    FileImageView(image: image, name: BrowserWords.page(page.name)).id(page.id)
                } else {
                    Image(lucide: "globe", size: 28).foregroundStyle(MobileStyle.faint)
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(MobileStyle.canvas)
            .ignoresSafeArea(edges: .bottom)
            .safeAreaInset(edge: .top) {
                if pages.count > 1 {
                    Picker("Pages", selection: $shown) {
                        ForEach(pages) { Text(verbatim: BrowserWords.page($0.name)).tag($0.id) }
                    }
                    .pickerStyle(.segmented)
                    .padding(.horizontal, 16).padding(.vertical, 8)
                }
            }
            .navigationTitle(address ?? String(localized: "Browser"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Close", lucideIcon: "x") { close() }
                }
            }
        }
        .onChange(of: shown) { film = nil }
        .task(id: watched) {
            guard watched != nil, let page, let session = page.sessionID else { return }
            let film = BrowserPageFilm(client: client, image: store?.picture(of: page.id, run: run))
            self.film = film
            await film.follow(sessionID: session, page: page.name, width: Self.pixels) {
                store?.remember($0, of: page.id, run: run)
            }
        }
    }
}
