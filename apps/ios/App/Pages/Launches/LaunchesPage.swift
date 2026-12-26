import RuimtePulsar
import RuimteShared
import RuimteTransport
import SwiftUI

enum LaunchSheet: Identifiable, Equatable {
    case edit(String?)
    case importing

    var id: String {
        switch self {
        case .edit(let launchID): "edit:\(launchID ?? "")"
        case .importing: "import"
        }
    }
}

/// The launches of a project with the state of each, as the desktop's chip and panel show them. A tap opens a
/// launch's output; the buttons start, restart and stop it, and Force stop is offered only while it is stopping.
struct LaunchesPage: View {
    @State private var store: ProjectLaunches
    @State private var sheet: LaunchSheet?
    @State private var output: String?
    @State private var browsing: LaunchAddress?
    @State private var deleting: LaunchEntry?
    @State private var found: [LaunchSuggestion]?
    /// Named under the title on an iPhone, whose sheet stands over the project.
    private let projectName: String?

    init(client: any MachineRequesting, projectID: String, folder: String, projectName: String? = nil) {
        _store = State(initialValue: ProjectLaunches(client: client, projectID: projectID, folder: folder))
        self.projectName = projectName
    }

    var body: some View {
        MobileList {
            if let problem = store.problem {
                Label(problem, lucideIcon: "triangle-alert").foregroundStyle(MobileStyle.statusError)
            }
            cardsSection
            content
        }
        .navigationTitle("Launches")
        .navigationSubtitle(projectName ?? "")
        .navigationBarTitleDisplayMode(.inline)
        .navigationDestination(item: $output) { launchID in
            LaunchOutputPage(store: store, launchID: launchID)
        }
        .navigationDestination(item: $browsing) { LaunchBrowserPage(address: $0, store: store) }
        .toolbar {
            // A button of its own beside Needs you, as the design draws it.
            ToolbarSpacer(.fixed, placement: .topBarTrailing)
            ToolbarItem(id: "launches.add", placement: .topBarTrailing) {
                Menu {
                    Button(String(localized: "New launch"), lucideIcon: "plus") { sheet = .edit(nil) }
                    Button(String(localized: "Find in project…"), lucideIcon: "search") { sheet = .importing }
                    if store.anyLive {
                        Button(String(localized: "Stop all"), lucideIcon: "circle-stop", role: .destructive) {
                            Task { await store.stopAll() }
                        }
                    }
                } label: {
                    Image(lucide: "plus")
                }
                .accessibilityLabel("Add launches")
                .disabled(store.document == nil)
            }
        }
        .onAppear { store.appear() }
        .onDisappear { store.disappear() }
        .refreshable { await store.load() }
        .task(id: store.document?.launches.map(\.id)) {
            guard let launches = store.document?.launches else { return }
            found = await store.detect().map { LaunchEditing.newSuggestions($0, existing: launches) }
        }
        .mobileSheet(item: $sheet) { sheet in
            switch sheet {
            case .edit(let launchID): LaunchEditorSheet(store: store, launchID: launchID)
            case .importing: LaunchImportSheet(store: store)
            }
        }
        .modifier(LaunchAskModifier(store: store))
        .alert(
            "Delete \(deleting?.name ?? String(localized: "this launch"))?",
            isPresented: $deleting.isPresent(),
            presenting: deleting
        ) { launch in
            Button("Delete launch", role: .destructive) { Task { await store.delete(launch.id) } }
            Button("Cancel", role: .cancel) {}
        } message: { launch in
            Text(
                launch.shared
                    ? "It goes from the project file, for everyone who shares the project."
                    : "It goes from the launches only you have on this machine.")
        }
    }

    /// A card no row leads to otherwise: a launch that runs and waits to restart shows as running.
    @ViewBuilder private var cardsSection: some View {
        if !store.projectCards.isEmpty {
            MobileSection("Needs you") {
                ForEach(store.projectCards) { card in
                    HStack(spacing: 12) {
                        LaunchStatusIcon(phase: .held)
                        Text(card.heading).frame(maxWidth: .infinity, alignment: .leading)
                        Button("Review") { store.ask = .card(card) }
                            .buttonStyle(.mobileCapsuleSmallProminent)
                            .accessibilityLabel("Review \(card.name)")
                    }
                    .frame(minHeight: 48)
                }
            }
        }
    }

    @ViewBuilder private var content: some View {
        if let document = store.document {
            if document.launches.isEmpty {
                ContentUnavailableView {
                    Label(String(localized: "No launches yet."), lucideIcon: "rocket", iconSize: 48)
                } actions: {
                    Button("New launch") { sheet = .edit(nil) }
                }
                foundSection
            } else {
                let views = store.views
                ForEach(store.sections) { section in
                    Section {
                        ForEach(section.launches) { launch in
                            if let view = views[launch.id] { row(view) }
                        }
                    } header: {
                        if let label = section.label { Text(label) }
                    }
                }
                if let held = document.launches.first(where: { views[$0.id]?.phase == .held }) {
                    Text(
                        "\(held.name) runs on this machine only after you approve it."
                    )
                    .font(.caption).foregroundStyle(MobileStyle.muted)
                }
                foundSection
            }
        } else {
            MobileLoadingRow(String(localized: "Reading the launches")).frame(maxWidth: .infinity).padding()
        }
    }

    @ViewBuilder private var foundSection: some View {
        let rows = found.map(LaunchEditing.foundRows) ?? []
        if !rows.isEmpty {
            MobileSection("Found in project") {
                ForEach(rows, id: \.id) { row in
                    Button {
                        sheet = .importing
                    } label: {
                        HStack(spacing: 10) {
                            Image(lucide: "file-text", size: 15).foregroundStyle(MobileStyle.muted)
                            Text(row.text).foregroundStyle(MobileStyle.text)
                                .frame(maxWidth: .infinity, alignment: .leading)
                            Text("Add").font(.footnote).foregroundStyle(MobileStyle.muted)
                        }
                    }
                }
            }
        }
    }

    private func row(_ view: LaunchView) -> some View {
        let launch = view.launch
        return VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 12) {
                Button {
                    output = launch.id
                } label: {
                    HStack(spacing: 12) {
                        LaunchStatusIcon(phase: view.phase)
                        VStack(alignment: .leading, spacing: 2) {
                            HStack(spacing: 6) {
                                Text(launch.name).lineLimit(1)
                                Image(lucide: launch.shared ? "users" : "lock", size: 12)
                                    .foregroundStyle(MobileStyle.muted)
                                    .accessibilityLabel(launch.shared ? "Shared with team" : "Only on this machine")
                            }
                            TimelineView(.periodic(from: .now, by: 30)) { context in
                                Text(Self.subtitle(view, now: context.date.timeIntervalSince1970 * 1000))
                                    .font(.footnote).monospacedDigit()
                                    .foregroundStyle(MobileStyle.muted)
                                    .lineLimit(1)
                            }
                        }
                        Spacer(minLength: 8)
                    }
                    .frame(minHeight: 48)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                LaunchRowAction(store: store, view: view)
            }
            if let address = LaunchAddress(view) {
                LaunchAddressButton(address: address, client: store.client, open: { browsing = $0 }) {
                    HStack(spacing: 4) {
                        Image(lucide: "globe", size: 11)
                        Text(address.short).lineLimit(1).truncationMode(.middle)
                    }
                    .font(.caption.monospaced()).foregroundStyle(MobileStyle.muted)
                    .padding(.horizontal, 8).padding(.vertical, 3)
                    .background(MobileStyle.inset, in: Capsule())
                    .padding(.vertical, 6).contentShape(.rect)
                }
                .padding(.leading, 30)
            }
        }
        .contextMenu {
            LaunchMenuItems(store: store, view: view)
            Button(String(localized: "Show output"), lucideIcon: "square-terminal") { output = launch.id }
            Button(String(localized: "Edit…"), lucideIcon: "pencil") { sheet = .edit(launch.id) }
            Button(String(localized: "Delete…"), lucideIcon: "trash", role: .destructive) { deleting = launch }
        }
        .swipeActions(edge: .trailing, allowsFullSwipe: false) {
            Button("Delete", role: .destructive) { deleting = launch }.tint(MobileStyle.swipeDestructive)
            Button("Edit") { sheet = .edit(launch.id) }.tint(MobileStyle.swipeAction)
        }
    }

    /// Its kind and where it stands, as "Service · running · 2h"; the address it serves shows under the row.
    static func subtitle(_ view: LaunchView, now: Double) -> String {
        let kind =
            switch view.launch.kind {
            case .service: String(localized: "Service")
            case .task: String(localized: "Task")
            case .group: String(localized: "Group")
            }
        var parts = [kind]
        switch view.phase {
        case .running:
            parts.append(String(localized: "running"))
            if let started = view.status?.startedAt { parts.append(Format.elapsedShort(milliseconds: now - started)) }
        case .held, .starting, .stopping:
            parts.append(view.phase.label)
        case .idle where view.launch.isGroup:
            parts.append(String(localized: "\(view.launch.members.count) launches"))
        case .passed:
            parts.append(view.phase.label)
        case .failed:
            let code = view.status?.exit.map(String.init) ?? "?"
            parts.append(String(localized: "exit \(code)", comment: "%@ is the exit code of a process"))
        case .idle:
            parts.append(view.status?.endedAt == nil ? String(localized: "not running") : String(localized: "stopped"))
        }
        if view.phase != .running, let ended = view.status?.endedAt {
            parts.append(Format.elapsedShort(milliseconds: now - ended))
        }
        return parts.joined(separator: " · ")
    }
}

/// The one action a launch's row offers, as the design's capsule: Stop while it runs, Review while it waits for a
/// person, Force stop while it stops, else Launch. Restart and the rest are in the row's menu.
struct LaunchRowAction: View {
    let store: ProjectLaunches
    let view: LaunchView

    var body: some View {
        let name = view.launch.name
        Group {
            if view.phase == .stopping {
                button(String(localized: "Force stop"), label: String(localized: "Force stop \(name)")) {
                    await store.stop(view.launch.id, force: true)
                }
            } else if view.live {
                button(String(localized: "Stop"), label: String(localized: "Stop \(name)")) {
                    await store.stop(view.launch.id)
                }
            } else if view.phase == .held {
                Button {
                    Task { await store.press(view.launch) }
                } label: {
                    Text("Review")
                }
                .buttonStyle(.mobileCapsuleSmallProminent)
                .accessibilityLabel("Approve and launch \(name)")
            } else {
                button(String(localized: "Launch"), label: String(localized: "Launch \(name)")) {
                    await store.press(view.launch)
                }
            }
        }
        .disabled(!store.connected)
    }

    private func button(_ title: String, label: String, action: @escaping () async -> Void) -> some View {
        Button {
            Task { await action() }
        } label: {
            Text(title)
        }
        .buttonStyle(.mobileCapsuleSmall)
        .accessibilityLabel(label)
    }
}

struct LaunchStatusIcon: View {
    let phase: LaunchPhase

    var body: some View {
        Group {
            switch phase {
            case .starting, .stopping:
                Spinner(size: 14).foregroundStyle(MobileStyle.statusRunning)
            case .idle: Image(lucide: "circle", size: 15).foregroundStyle(MobileStyle.faint)
            case .held: Image(lucide: "hand", size: 15).foregroundStyle(MobileStyle.statusNeedsYou)
            case .running: Image(lucide: "circle-play", size: 15).foregroundStyle(MobileStyle.positive)
            case .passed: Image(lucide: "circle-check", size: 15).foregroundStyle(MobileStyle.positive)
            case .failed: Image(lucide: "circle-x", size: 15).foregroundStyle(MobileStyle.statusError)
            }
        }
        .frame(width: 18)
        .accessibilityElement()
        .accessibilityLabel(phase.label)
    }
}

struct LaunchMenuItems: View {
    let store: ProjectLaunches
    let view: LaunchView

    var body: some View {
        let id = view.launch.id
        if view.phase == .stopping {
            Button(String(localized: "Force stop"), lucideIcon: "octagon-x", role: .destructive) {
                Task { await store.stop(id, force: true) }
            }
        } else if view.live {
            Button(String(localized: "Restart"), lucideIcon: "rotate-cw") {
                Task { await store.run(id, restart: true) }
            }
            Button(String(localized: "Stop"), lucideIcon: "square") { Task { await store.stop(id) } }
        } else {
            Button(String(localized: "Launch"), lucideIcon: "play") { Task { await store.press(view.launch) } }
        }
    }
}

struct LaunchAskModifier: ViewModifier {
    @Bindable var store: ProjectLaunches

    private var busy: (launchID: String, restart: Bool, holder: String, port: Int, approve: Bool)? {
        if case .busy(let launchID, let restart, let holder, let port, let approve) = store.ask {
            return (launchID, restart, holder, port, approve)
        }
        return nil
    }

    private var card: LaunchApproval? {
        if case .card(let card) = store.ask { card } else { nil }
    }

    func body(content: Content) -> some View {
        content
            .mobileSheet(
                item: Binding(
                    get: { card },
                    set: { if $0 == nil, card != nil { store.ask = nil } })
            ) { card in
                LaunchCardSheet(store: store, card: card)
            }
            .mobileSheet(
                isPresented: Binding(
                    get: { if case .held = store.ask { true } else { false } },
                    set: { if !$0, case .held = store.ask { store.ask = nil } })
            ) {
                if case .held(let launchID, let restart, let held, let replace) = store.ask {
                    LaunchApprovalSheet(held: held) {
                        store.ask = nil
                        Task { await store.run(launchID, restart: restart, approve: true, replace: replace) }
                    } onCancel: {
                        store.ask = nil
                    }
                }
            }
            .alert(
                "Port \(busy?.port ?? 0) is in use",
                isPresented: Binding(
                    get: { busy != nil },
                    set: { if !$0, busy != nil { store.ask = nil } })
            ) {
                if let busy {
                    Button("Stop and launch", role: .destructive) {
                        store.ask = nil
                        Task {
                            await store.run(busy.launchID, restart: busy.restart, approve: busy.approve, replace: true)
                        }
                    }
                }
                Button("Cancel", role: .cancel) { store.ask = nil }
            } message: {
                if let busy {
                    Text(
                        "Stop \(store.name(busy.holder)) and launch \(store.name(busy.launchID))?"
                    )
                }
            }
    }
}

/// The card of a held start. Closing it without an answer leaves the card, under Needs you on the Launches page.
struct LaunchCardSheet: View {
    let store: ProjectLaunches
    let card: LaunchApproval

    var body: some View {
        let current = store.current(card)
        let shown = current ?? card
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: MobileSpacing.medium) {
                    Text(shown.heading).font(.headline).foregroundStyle(MobileStyle.text)
                        .fixedSize(horizontal: false, vertical: true)
                        .accessibilityAddTraits(.isHeader)
                    LaunchCardDetails(card: shown)
                    if current == nil {
                        Text("This card is gone or was answered elsewhere.")
                            .font(.footnote).foregroundStyle(MobileStyle.statusNeedsYou)
                    }
                    VStack(spacing: MobileSpacing.small) {
                        Button(shown.confirmLabel) {
                            store.ask = nil
                            Task { await store.approve(shown) }
                        }
                        .buttonStyle(MobileCapsuleButtonStyle(prominent: true, size: .large))
                        .disabled(current?.changed != false)
                        Button("Not now") {
                            store.ask = nil
                            Task { await store.decline(shown) }
                        }
                        .buttonStyle(MobileCapsuleButtonStyle(size: .large))
                        .disabled(current == nil)
                    }
                    .padding(.top, MobileSpacing.xSmall)
                }
                .padding(.horizontal, MobileSpacing.large)
                .padding(.bottom, MobileSpacing.large)
            }
            .navigationTitle("Approve launch")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) { CloseButton { store.ask = nil } }
            }
        }
        .presentationDetents([.medium, .large])
    }
}

extension LaunchApproval {
    var confirmLabel: String {
        restart ? String(localized: "Approve and restart") : String(localized: "Approve and start")
    }
}

/// What a yes on a card covers, and whether it still stands.
struct LaunchCardDetails: View {
    let card: LaunchApproval

    var body: some View {
        let name = VisibleText.of(card.name)
        VStack(alignment: .leading, spacing: MobileSpacing.small) {
            Text(
                card.isGroup
                    ? "\(name) starts these once you approve them:" : "It runs only once you approve it:"
            )
            .font(.footnote).foregroundStyle(MobileStyle.text)
            LaunchHeldCommands(held: card.held, named: card.isGroup)
            if card.changed {
                Text("\(name) changed since this card asked. Start it again to see what it runs now.")
                    .font(.caption).foregroundStyle(MobileStyle.statusNeedsYou)
            } else {
                Text("A change to a command, folder or variable asks again.")
                    .font(.caption).foregroundStyle(MobileStyle.muted)
            }
        }
        .fixedSize(horizontal: false, vertical: true)
    }
}

/// Every launch an approval covers with its folder, command and variables, with nothing in them that hides what runs.
struct LaunchHeldCommands: View {
    let held: [LaunchHeld]
    var named = false

    var body: some View {
        ForEach(held) { entry in
            VStack(alignment: .leading, spacing: 4) {
                if named {
                    Text(verbatim: VisibleText.of(entry.label)).font(.caption).foregroundStyle(MobileStyle.muted)
                }
                VStack(alignment: .leading, spacing: 3) {
                    Text(verbatim: VisibleText.of(entry.cwd)).foregroundStyle(MobileStyle.muted)
                    Text(verbatim: "$ \(VisibleText.of(entry.command))")
                    ForEach((entry.env ?? [:]).sorted { $0.key < $1.key }, id: \.key) { variable in
                        Text(verbatim: "\(VisibleText.of(variable.key))=\(Self.value(variable.value))")
                    }
                }
                .font(.footnote.monospaced())
                .textSelection(.enabled)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(14)
                .background(MobileStyle.fill, in: RoundedRectangle(cornerRadius: MobileMetrics.tileRadius))
            }
        }
    }

    private static func value(_ value: String) -> String {
        value == LaunchHeld.secretReference
            ? String(localized: "Secret, kept on this machine") : VisibleText.of(value)
    }
}

/// What a launch would run here, whole: every variable, the folder and the command, since the approval covers all
/// three and a change to any of them asks again.
struct LaunchApprovalSheet: View {
    let held: [LaunchHeld]
    let onApprove: () -> Void
    let onCancel: () -> Void

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: MobileSpacing.medium) {
                    Text("Someone changed this launch in the shared project file. It runs only after you approve it.")
                        .font(.subheadline)
                        .foregroundStyle(MobileStyle.muted)
                        .fixedSize(horizontal: false, vertical: true)
                    LaunchHeldCommands(held: held)
                    VStack(spacing: MobileSpacing.small) {
                        Button("Launch", action: onApprove)
                            .buttonStyle(MobileCapsuleButtonStyle(prominent: true, size: .large))
                        Button("Cancel", action: onCancel)
                            .buttonStyle(MobileCapsuleButtonStyle(size: .large))
                    }
                    .padding(.top, MobileSpacing.xSmall)
                }
                .padding(.horizontal, MobileSpacing.large)
                .padding(.bottom, MobileSpacing.large)
            }
            .navigationTitle("Run a command from the project file?")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) { CloseButton(action: onCancel) }
            }
        }
        .presentationDetents([.medium, .large])
    }
}
