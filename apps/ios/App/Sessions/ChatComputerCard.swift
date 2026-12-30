import RuimtePulsar
import RuimteTransport
import SwiftUI

/// One stretch of work of an agent in the apps of a Mac, with what it did and said in between, as `ComputerCard` on the desktop. While it
/// is at work the last card of the chat shows its window and how to stop it; every other one is a line.
struct ChatComputerCard: View {
    let entry: ChatTimelineEntry
    let presentation: ChatPresentation
    let client: any MachineRequesting
    let chatID: String
    var workspace: MobileWorkspace?
    @State private var width: CGFloat = 0
    @State private var window: ComputerWindow?
    @State private var enlarged = false
    @State private var visible = false
    @State private var failure: String?
    @Environment(\.scenePhase) private var scenePhase

    /// Below this the window and the list do not fit side by side.
    private static let sideBySide: CGFloat = 600
    /// The actions that fit beside the window, and below it.
    private static let tail = (wide: 10, narrow: 3)
    private static let picturePixels = (card: 1_280, enlarged: 1_600)

    private var store: ComputerStore? { presentation.computer }
    private var narrow: Bool { width < Self.sideBySide }
    private var expanded: Bool { entry.expanded }

    /// The bookmark of a reply the card does not show.
    private var bookmark: ChatBookmark? {
        guard presentation.ownThread else { return nil }
        return ComputerCardSteps(entry).foldedAsides.lazy.flatMap(\.rows).compactMap { presentation.bookmarks[$0.id] }
            .first
    }

    var body: some View {
        let actions = ChatComputerRun.actions(entry.items.compactMap(\.item.toolItem), typed: entry.typedBefore)
        let state = ComputerCardState(
            actions: actions, latest: presentation.latestComputerRun == entry.id,
            mode: store?.mode(of: chatID), wait: store?.wait(of: chatID), sessionApp: store?.app(of: chatID),
            shows: store?.showsWindows == true, locked: window?.locked == true)
        VStack(alignment: .leading, spacing: 8) {
            if let bookmark { ChatBookmarkMarker(bookmark: bookmark) }
            if state.isLive {
                live(state).modifier(ChatCardFrame(filled: true))
            } else {
                finished(actions)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .onGeometryChange(for: CGFloat.self) {
            $0.size.width
        } action: {
            width = $0
        }
        .onAppear { visible = true }
        .onDisappear { visible = false }
        .task(id: watch(state)) {
            guard let pixels = watch(state) else { return }
            let window = window ?? ComputerWindow(client: client, nodeID: chatID)
            self.window = window
            await window.follow(width: pixels)
        }
        .failureAlert("Could not change the session", $failure)
    }

    /// How many pixels wide the window is asked for; nil while nobody sees it.
    private func watch(_ state: ComputerCardState) -> Int? {
        guard state.watches, visible || enlarged, scenePhase == .active, width > 0 else { return nil }
        return enlarged ? Self.picturePixels.enlarged : Self.picturePixels.card
    }

    // MARK: At work

    private func live(_ state: ComputerCardState) -> some View {
        VStack(spacing: 0) {
            HStack(spacing: 10) {
                ComputerAppIcon(app: state.app, store: store, size: 30)
                    .overlay(alignment: .bottomTrailing) {
                        Circle().fill(state.tone).frame(width: 9, height: 9)
                            .padding(2).background(MobileStyle.surface, in: .circle).offset(x: 3, y: 3)
                    }
                VStack(alignment: .leading, spacing: 1) {
                    Text(verbatim: state.appName).font(.subheadline.weight(.semibold)).foregroundStyle(MobileStyle.text)
                        .lineLimit(1)
                    Text(verbatim: state.now).font(.caption).foregroundStyle(MobileStyle.muted)
                        .lineLimit(narrow ? 2 : 1)
                }
                Spacer(minLength: 0)
                if let first = entry.items.first {
                    ChatElapsed(startedAt: first.item.createdAt, clock: true).font(.caption)
                        .foregroundStyle(MobileStyle.muted)
                }
                if !narrow, let mode = state.mode { controls(mode) }
            }
            .padding(.horizontal, 14).padding(.vertical, 12)
            .accessibilityElement(children: .contain)
            if let wait = state.wait {
                MobileStyle.separator.frame(height: 1)
                Text(verbatim: state.held(wait)).font(.caption).foregroundStyle(MobileStyle.muted)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.horizontal, 14).padding(.vertical, 10)
                // What the agent said and did besides stands only in the open list.
                if !entry.asides.isEmpty { list(state).padding(.horizontal, 14).padding(.bottom, 8) }
            } else {
                MobileStyle.separator.frame(height: 1)
                if narrow {
                    if state.watches { windowPane }
                    list(state).padding(.horizontal, 14).padding(.vertical, 8)
                } else {
                    HStack(alignment: .top, spacing: 0) {
                        if state.watches {
                            windowPane
                            MobileStyle.separator.frame(width: 1)
                        }
                        ScrollView { list(state).padding(.horizontal, 14).padding(.vertical, 8) }
                            .defaultScrollAnchor(.bottom)
                            .frame(width: state.watches ? 220 : nil, height: state.watches ? 356 : nil)
                    }
                }
            }
            if narrow, let mode = state.mode {
                MobileStyle.separator.frame(height: 1)
                controls(mode).padding(10)
            }
        }
        .fullScreenCover(isPresented: $enlarged) {
            ComputerWindowPage(window: window) { enlarged = false }
        }
        .accessibilityIdentifier("chat.computer")
    }

    private var windowPane: some View {
        VStack(spacing: 0) {
            // No button, which would round the corners of what fills it.
            ComputerStage(window: window).frame(height: narrow ? 208 : 320)
                .contentShape(.rect)
                .onTapGesture { if window?.shot != nil { enlarged = true } }
                .accessibilityElement()
                .accessibilityAddTraits([.isButton, .isImage])
                .accessibilityLabel(window?.shot?.picture.title ?? String(localized: "The agent's window"))
                .accessibilityHint("Show larger")
            MobileStyle.separator.frame(height: 1)
            HStack(spacing: 8) {
                Text(verbatim: window?.shot?.picture.title ?? "").lineLimit(1)
                Spacer(minLength: 0)
                if window?.shot?.picture.agentScreen == true {
                    Text("Agent screen").foregroundStyle(MobileStyle.faint).fixedSize()
                }
                Image(lucide: "maximize-2", size: 13).foregroundStyle(MobileStyle.faint)
            }
            .font(.caption).foregroundStyle(MobileStyle.muted)
            .padding(.horizontal, 14).frame(height: 35)
            .contentShape(.rect)
            .onTapGesture { if window?.shot != nil { enlarged = true } }
            .accessibilityHidden(true)
            if narrow { MobileStyle.separator.frame(height: 1) }
        }
    }

    private func controls(_ mode: ComputerSessionMode) -> some View {
        HStack(spacing: 8) {
            if mode == .running {
                Button(action: { press("pause") }) {
                    Label(String(localized: "Pause"), lucideIcon: "pause", iconSize: 14).frame(
                        maxWidth: narrow ? .infinity : nil)
                }
                .buttonStyle(MobileCapsuleButtonStyle(size: narrow ? .regular : .small))
            } else {
                Button(action: { press("resume") }) {
                    Label(String(localized: "Resume"), lucideIcon: "play", iconSize: 14).frame(
                        maxWidth: narrow ? .infinity : nil)
                }
                .buttonStyle(MobileCapsuleButtonStyle(prominent: true, size: narrow ? .regular : .small))
            }
            Button(role: .destructive, action: { press("stop") }) {
                Text("Stop").frame(maxWidth: narrow ? .infinity : nil)
            }
            .buttonStyle(MobileCapsuleButtonStyle(size: narrow ? .regular : .small))
        }
        .disabled(!presentation.connected)
    }

    private func press(_ action: String) {
        Task {
            do { try await store?.press(action, nodeID: chatID) } catch { failure = error.localizedDescription }
        }
    }

    @ViewBuilder private func list(_ state: ComputerCardState) -> some View {
        let tail = state.wait != nil ? 0 : narrow ? Self.tail.narrow : Self.tail.wide
        steps(state.actions, ComputerCardSteps(entry, tail: tail), closes: true)
    }

    /// The steps, under what unfolds the ones before them. `closes` is for a card without a line of its own to close it by.
    private func steps(_ actions: [ComputerAction], _ steps: ComputerCardSteps, closes: Bool) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            if steps.folds || closes && expanded {
                ChatExpansionButton(expanding: steps.folds) {
                    presentation.toggleComputer(entry, open: steps.folds)
                } label: {
                    HStack(spacing: 8) {
                        Image(lucide: steps.folds ? "chevron-right" : "chevron-down", size: 14)
                        if !steps.folds {
                            Text("Show fewer")
                        } else if steps.lines.lowerBound > 0 {
                            Text("\(steps.lines.lowerBound) earlier actions")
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
            ComputerActionList(
                actions: actions, steps: steps, openAfter: entry.openAfter, store: store,
                asides: expanded ? asides : [:])
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    /// The rows between two steps, by the step they follow.
    private var asides: [String: ComputerAsideRows] {
        Dictionary(
            entry.asides.map { aside in
                (
                    aside.after,
                    ComputerAsideRows(
                        rows: aside.rows, presentation: presentation, client: client, chatID: chatID,
                        workspace: workspace)
                )
            }, uniquingKeysWith: { first, _ in first })
    }

    // MARK: Over

    private func finished(_ actions: [ComputerAction]) -> some View {
        let apps = ChatComputerRun.apps(actions)
        let others = entry.asides.flatMap(\.tools)
        let failed = actions.count { $0.state == .failed } + others.count { ChatToolPresentation.failed($0) }
        let counts = [
            String(localized: "\(actions.count) steps"),
            others.isEmpty ? nil : String(localized: "\(others.count) other tool calls"),
        ].compactMap { $0 }
        return ChatLineCard(
            open: expanded, press: .folds { presentation.toggleComputer(entry, open: !expanded) }, filled: true
        ) {
            ComputerAppIcon(app: apps.first, store: store, size: ChatLineMetrics.icon)
        } words: {
            Text(verbatim: ComputerWords.used(apps)).chatLineName()
            Text(verbatim: counts.joined(separator: ", ")).monospacedDigit().chatLineAside()
        } side: {
            if failed > 0 { Text("\(failed) failed").foregroundStyle(MobileStyle.statusError) }
        } content: {
            steps(actions, ComputerCardSteps(entry), closes: false)
                .padding(.horizontal, ChatLineMetrics.cardPadding).padding(.bottom, 10)
        }
    }
}

/// Which steps of a card stand in sight.
@MainActor struct ComputerCardSteps {
    /// The actions listed by themselves, without the thoughts and other work between them.
    let lines: Range<Int>
    /// The steps told whole, with what lies between them.
    let whole: ArraySlice<ChatItemState>
    /// What the card went on over and does not show.
    let foldedAsides: ArraySlice<ChatComputerAside>

    var folds: Bool { lines.lowerBound > 0 || !foldedAsides.isEmpty }

    /// `tail` is how many of the last actions stay in sight above what the card shows whole. They stay when the card takes
    /// in a command that stood open under it, so nothing above that command changes its height.
    init(_ entry: ChatTimelineEntry, tail: Int = 0) {
        let items = entry.items
        func actions(_ steps: ArraySlice<ChatItemState>) -> Int { steps.count { $0.item.toolItem != nil } }
        if let after = entry.openAfter, let index = items.firstIndex(where: { $0.id == after }) {
            let count = actions(items[...index])
            lines = max(0, count - tail)..<count
            whole = items[(index + 1)...]
            foldedAsides = entry.asides.prefix { $0.after != after }
        } else if entry.expanded {
            lines = 0..<0
            whole = items[...]
            foldedAsides = []
        } else {
            let count = actions(items[...])
            lines = max(0, count - tail)..<count
            whole = []
            foldedAsides = entry.asides[...]
        }
    }
}

/// How a run stands, from what the agent did and what the machine says of it.
struct ComputerCardState {
    let actions: [ComputerAction]
    let mode: ComputerSessionMode?
    let wait: ComputerUseStatusWaitingForItem?
    let app: ComputerApp?
    let isLive: Bool
    /// Whether there is a window to look at.
    let watches: Bool
    let locked: Bool

    init(
        actions: [ComputerAction], latest: Bool, mode: ComputerSessionMode?, wait: ComputerUseStatusWaitingForItem?,
        sessionApp: ComputerApp?, shows: Bool, locked: Bool
    ) {
        let last = actions.last
        // A lock ends the session, so the agent's last answer is what says the card should look at the machine.
        let mayBeLocked = latest && last?.lostDesktop == true
        let lastApp = actions.last { $0.app != nil }?.app
        self.actions = actions
        self.mode = latest ? mode : nil
        self.wait = latest ? wait : nil
        self.locked = mayBeLocked && locked
        app =
            lastApp?.bundleID == nil && (lastApp == nil || lastApp?.name == sessionApp?.name)
            ? sessionApp ?? lastApp : lastApp
        isLive = latest && (mode != nil || wait != nil || last?.state == .running) || self.locked
        watches = shows && latest && wait == nil && (mode != nil || mayBeLocked)
    }

    var appName: String { app?.name ?? String(localized: "An app") }

    @MainActor var tone: Color {
        wait != nil || locked || mode != nil && mode != .running ? MobileStyle.faint : MobileStyle.statusRunning
    }

    /// What the agent does now, or what stops it.
    var now: String {
        if wait != nil { return String(localized: "Waiting, another agent is using \(appName)") }
        if locked { return String(localized: "The Mac is locked") }
        switch mode {
        case .paused?: return String(localized: "Paused")
        case .takenOver?: return String(localized: "You have control on the Mac")
        case .running?, nil:
            guard let last = actions.last, last.state == .running else { return String(localized: "Thinking") }
            return ComputerWords.line(last)
        }
    }

    func held(_ wait: ComputerUseStatusWaitingForItem) -> String {
        guard let title = wait.holder?.title else {
            return String(localized: "Another chat has \(appName). This chat continues once the app is free.")
        }
        return String(localized: "\(title) has \(appName). This chat continues once the app is free.")
    }
}

/// What an agent did and said between two steps, drawn as the thread draws it.
private struct ComputerAsideRows: View {
    let rows: [ChatTimelineEntry]
    let presentation: ChatPresentation
    let client: any MachineRequesting
    let chatID: String
    let workspace: MobileWorkspace?

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            ForEach(rows) { row in
                ChatEntryView(
                    entry: row, presentation: presentation, client: client, chatID: chatID, workspace: workspace
                )
                .modifier(ComputerAsideReveal(row: row, presentation: presentation))
                .padding(.vertical, row.isWorkLine ? 0 : 6)
            }
        }
        .font(.body).foregroundStyle(MobileStyle.text)
    }
}

/// Scrolls to a row inside an open card when a jump went to it.
private struct ComputerAsideReveal: ViewModifier {
    let row: ChatTimelineEntry
    let presentation: ChatPresentation
    @State private var top: CGFloat?
    @Environment(\.chatRevealInside) private var reveal

    func body(content: Content) -> some View {
        let jump = presentation.revealedInside.flatMap { jump in
            jump.entryID == row.id || row.items.contains { $0.id == jump.entryID } ? jump : nil
        }
        content
            .onGeometryChange(for: CGFloat.self) {
                $0.frame(in: .named("chat.row")).minY
            } action: {
                top = $0
            }
            .task(id: top == nil ? nil : jump?.nonce) {
                if let top, let jump, jump.fresh { reveal(top: top) }
            }
    }
}

/// The actions of a run that stand in sight, with a line where the agent went to another app, and the thoughts and other
/// work between those told whole.
private struct ComputerActionList: View {
    let actions: [ComputerAction]
    let steps: ComputerCardSteps
    let openAfter: String?
    let store: ComputerStore?
    let asides: [String: ComputerAsideRows]

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            ForEach(steps.lines.clamped(to: actions.indices), id: \.self) { row($0) }
            if let openAfter { asides[openAfter] }
            ForEach(steps.whole) { record in
                if case .thinking(let thought) = record.item {
                    let line = ChatThought.line(thought.text)
                    if !line.isEmpty { self.line("brain", line) }
                } else if let index = actions.firstIndex(where: { $0.id == record.id }) {
                    row(index)
                    asides[record.id]
                }
            }
        }
        .font(.footnote).foregroundStyle(MobileStyle.muted)
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    @ViewBuilder private func row(_ index: Int) -> some View {
        let action = actions[index]
        if let app = ChatComputerRun.switched(actions, at: index) {
            HStack(spacing: 8) {
                ComputerAppIcon(app: app, store: store, size: 14).frame(width: ChatLineMetrics.gutter)
                Text("Switched to \(app.name)").fontWeight(.medium).foregroundStyle(MobileStyle.text).lineLimit(1)
            }
            .frame(minHeight: 26)
        }
        switch action.state {
        case .running, .done: line(ComputerWords.icon(action.verb), ComputerWords.line(action))
        case .held:
            line(
                ComputerWords.icon(action.verb), ComputerWords.line(action),
                reason: ComputerWords.reason(action.code))
        case .failed:
            line("x", ComputerWords.line(action), reason: ComputerWords.reason(action.code), failed: true)
        }
    }

    private func line(_ icon: String, _ words: String, reason: String? = nil, failed: Bool = false) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 8) {
            Image(lucide: icon, size: 14).frame(width: ChatLineMetrics.gutter).centeredOnFirstLine(of: .footnote)
                .foregroundStyle(failed ? MobileStyle.statusError : MobileStyle.muted)
            VStack(alignment: .leading, spacing: 1) {
                Text(verbatim: words).foregroundStyle(failed ? MobileStyle.text : MobileStyle.muted).lineLimit(2)
                if let reason {
                    Text(verbatim: reason).foregroundStyle(failed ? MobileStyle.statusError : MobileStyle.faint)
                }
            }
        }
        .frame(minHeight: 26)
        .accessibilityElement(children: .combine)
    }
}

/// The icon of an app as the machine has it, a window until it came or when it is not known.
private struct ComputerAppIcon: View {
    let app: ComputerApp?
    let store: ComputerStore?
    let size: CGFloat

    var body: some View {
        Group {
            if let image = app.flatMap({ store?.icon(of: $0) }) {
                Image(uiImage: image).resizable().interpolation(.high)
            } else {
                Image(lucide: "app-window", size: size * 0.75).foregroundStyle(MobileStyle.muted)
            }
        }
        .frame(width: size, height: size)
        .accessibilityHidden(true)
        .task(id: app) { if let app { await store?.loadIcon(of: app) } }
    }
}
