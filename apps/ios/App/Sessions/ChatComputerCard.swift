import RuimtePulsar
import RuimteTransport
import SwiftUI

/// Everything an agent did in the apps of a Mac between two of its replies, as `ComputerCard` on the desktop. While it
/// is at work the last card of the chat shows its window and how to stop it; every other one is a line.
struct ChatComputerCard: View {
    let entry: ChatTimelineEntry
    let presentation: ChatPresentation
    let client: any MachineRequesting
    let chatID: String
    @State private var width: CGFloat = 0
    @State private var window: ComputerWindow?
    @State private var enlarged = false
    @State private var visible = false
    @State private var failure: String?
    @Environment(\.scenePhase) private var scenePhase

    /// Below this the window and the list do not fit side by side, and a whole window is too small to read.
    private static let sideBySide: CGFloat = 600
    /// The actions that fit beside the window, and below it.
    private static let tail = (wide: 10, narrow: 3)
    private static let picturePixels = (wide: 1_280, closeUp: 1_600)

    private var store: ComputerStore? { presentation.computer }
    private var narrow: Bool { width < Self.sideBySide }
    private var expanded: Bool { presentation.expandedGroups.contains(entry.id) }

    var body: some View {
        let actions = ChatComputerRun.actions(entry.items.compactMap(\.item.toolItem))
        let state = ComputerCardState(
            actions: actions, latest: presentation.latestComputerRun == entry.id,
            mode: store?.mode(of: chatID), wait: store?.wait(of: chatID), sessionApp: store?.app(of: chatID),
            shows: store?.showsWindows == true, locked: window?.locked == true)
        Group {
            if state.isLive {
                live(state)
            } else {
                finished(actions)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .cardPanel()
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
        return narrow || enlarged ? Self.picturePixels.closeUp : Self.picturePixels.wide
    }

    // MARK: At work

    private func live(_ state: ComputerCardState) -> some View {
        VStack(spacing: 0) {
            HStack(spacing: 10) {
                ComputerAppIcon(app: state.app, store: store, size: 30)
                    .overlay(alignment: .bottomTrailing) {
                        Circle().fill(state.tone).frame(width: 9, height: 9)
                            .padding(2).background(MobileStyle.panel, in: .circle).offset(x: 3, y: 3)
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
        .clipShape(.rect(cornerRadius: MobileMetrics.cardRadius))
        .fullScreenCover(isPresented: $enlarged) {
            ComputerWindowPage(window: window) { enlarged = false }
        }
        .accessibilityIdentifier("chat.computer")
    }

    private var windowPane: some View {
        VStack(spacing: 0) {
            // No button, which would round the corners of what fills it.
            ComputerStage(window: window, closeUp: narrow).frame(height: narrow ? 208 : 320)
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
        let tail = narrow ? Self.tail.narrow : Self.tail.wide
        let first = expanded ? 0 : max(0, state.actions.count - tail)
        VStack(alignment: .leading, spacing: 0) {
            if state.actions.count > tail {
                ChatExpansionButton(expanding: !expanded) {
                    presentation.toggleGroup(entry.id)
                } label: {
                    HStack(spacing: 8) {
                        Image(lucide: expanded ? "chevron-down" : "chevron-right", size: 14)
                        if expanded { Text("Show fewer") } else { Text("\(first) earlier actions") }
                        Spacer(minLength: 0)
                    }
                    .font(.footnote).foregroundStyle(MobileStyle.muted)
                    .frame(minHeight: 28).contentShape(.rect)
                }
                .buttonStyle(.plain)
            }
            ComputerActionList(
                actions: state.actions, first: first, store: store,
                thoughts: expanded ? entry.items : [])
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    // MARK: Over

    private func finished(_ actions: [ComputerAction]) -> some View {
        let apps = ChatComputerRun.apps(actions)
        return VStack(alignment: .leading, spacing: 0) {
            ChatExpansionButton(expanding: !expanded) {
                presentation.toggleGroup(entry.id)
            } label: {
                HStack(spacing: 10) {
                    HStack(spacing: -4) {
                        if apps.isEmpty { ComputerAppIcon(app: nil, store: store, size: 18) }
                        ForEach(apps.prefix(3), id: \.name) { ComputerAppIcon(app: $0, store: store, size: 18) }
                    }
                    VStack(alignment: .leading, spacing: 1) {
                        HStack(spacing: 6) {
                            Text(verbatim: ComputerWords.used(apps)).fontWeight(.medium).foregroundStyle(
                                MobileStyle.text)
                            Text("\(actions.count) actions").foregroundStyle(MobileStyle.muted).layoutPriority(1)
                        }
                        if let last = actions.last, last.state == .failed {
                            Text(verbatim: "\(ComputerWords.line(last)). \(ComputerWords.reason(last.code))")
                                .foregroundStyle(MobileStyle.statusError)
                        }
                    }
                    .lineLimit(1)
                    Spacer(minLength: 0)
                    Image(lucide: expanded ? "chevron-down" : "chevron-right", size: 14)
                        .foregroundStyle(MobileStyle.faint)
                }
                .font(.footnote)
                .padding(.horizontal, 14).frame(minHeight: 44).contentShape(.rect)
            }
            .buttonStyle(.plain)
            .accessibilityValue(expanded ? "Expanded" : "Collapsed")
            if expanded {
                MobileStyle.separator.frame(height: 1)
                ComputerActionList(actions: actions, first: 0, store: store, thoughts: entry.items)
                    .padding(.horizontal, 14).padding(.vertical, 8)
            }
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
            return String(localized: "Another chat has \(appName). This chat goes on once the app is free.")
        }
        return String(localized: "\(title) has \(appName). This chat goes on once the app is free.")
    }
}

/// The actions of a run from `first` on, with a line where the agent went to another app, and the thoughts between
/// them where `thoughts` holds the whole run.
private struct ComputerActionList: View {
    let actions: [ComputerAction]
    let first: Int
    let store: ComputerStore?
    let thoughts: [ChatItemState]

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            if thoughts.isEmpty {
                ForEach(Array(actions.enumerated()).dropFirst(first), id: \.element.id) { index, _ in row(index) }
            } else {
                ForEach(thoughts) { record in
                    if case .thinking(let thought) = record.item {
                        let line = ChatThought.line(thought.text)
                        if !line.isEmpty { self.line("brain", line) }
                    } else if let index = actions.firstIndex(where: { $0.id == record.id }) {
                        row(index)
                    }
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
                ComputerAppIcon(app: app, store: store, size: 14)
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
            Image(lucide: icon, size: 14).centeredOnFirstLine(of: .footnote)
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
