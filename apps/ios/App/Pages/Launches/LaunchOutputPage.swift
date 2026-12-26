import RuimtePulsar
import RuimteTransport
import SwiftUI

/// The output of a launch: where it runs, its command and address above the machine's terminal for it, followed and
/// never created here, so its screen outlives the process until the next start. A group shows the member that runs,
/// else the one that failed. Show device, Restart and Stop float at the bottom; Force stop, Show device, Edit and
/// Delete are in the menu.
struct LaunchOutputPage: View {
    let store: ProjectLaunches
    let launchID: String
    @State private var editing = false
    @State private var deleting: LaunchEntry?
    @State private var deviceFinder: LaunchDeviceFinder
    @State private var shownDevice: DeviceInfo?
    @State private var browsing: LaunchAddress?
    @Environment(\.dismiss) private var dismiss

    init(store: ProjectLaunches, launchID: String) {
        self.store = store
        self.launchID = launchID
        _deviceFinder = State(initialValue: LaunchDeviceFinder(client: store.client))
    }

    /// The command whose device Show device opens: the one of the launch whose output shows.
    private var command: String? {
        let views = store.views
        return views[launchID].flatMap { LaunchLogic.output(views: views, launch: $0.launch) }?.launch.command
    }

    var body: some View {
        let views = store.views
        let view = views[launchID]
        Group {
            if let view {
                content(view, output: LaunchLogic.output(views: views, launch: view.launch))
            } else {
                ContentUnavailableView(String(localized: "This launch was removed"), lucideIcon: "rocket")
            }
        }
        .modifier(MobilePageSurface())
        .navigationTitle(view?.launch.name ?? "")
        .modifier(
            PhoneSubtitle(text: view.map { LaunchesPage.subtitle($0, now: Date.now.timeIntervalSince1970 * 1000) })
        )
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            if let view {
                ToolbarItem(placement: .topBarTrailing) { menu(view) }
            }
        }
        .pageBottomBar {
            if let view { bar(view) }
        }
        .mobileSheet(isPresented: $editing) { LaunchEditorSheet(store: store, launchID: launchID) }
        .navigationDestination(isPresented: $shownDevice.isPresent()) {
            if let device = shownDevice {
                DeviceViewPage(client: store.client, reference: LaunchDevice.reference(device))
                    .navigationTitle(device.name)
                    .navigationBarTitleDisplayMode(.inline)
            }
        }
        .navigationDestination(item: $browsing) { LaunchBrowserPage(address: $0, store: store) }
        .onAppear {
            store.appear()
            deviceFinder.follow(command: command)
        }
        .onChange(of: command) { _, command in deviceFinder.follow(command: command) }
        .onDisappear {
            deviceFinder.stop()
            store.disappear()
        }
        .alert(
            "Delete \(deleting?.name ?? String(localized: "this launch"))?",
            isPresented: $deleting.isPresent(),
            presenting: deleting
        ) { launch in
            Button("Delete launch", role: .destructive) {
                Task {
                    await store.delete(launch.id)
                    if store.problem == nil { dismiss() }
                }
            }
            Button("Cancel", role: .cancel) {}
        } message: { launch in
            Text(
                launch.shared
                    ? "It goes from the project file, for everyone who shares the project."
                    : "It goes from the launches only you have on this machine.")
        }
    }

    @ViewBuilder private func content(_ view: LaunchView, output: LaunchView?) -> some View {
        VStack(spacing: MobileSpacing.medium) {
            if let output { commandCard(output) }
            if let problem = store.problem {
                Label(problem, lucideIcon: "triangle-alert").font(.caption).foregroundStyle(MobileStyle.statusError)
            }
            if let output, let status = output.status {
                // A start makes a fresh session under the same id, so a new start time attaches afresh.
                TerminalScreen(
                    client: store.client, sessionID: status.sessionId, title: view.launch.name, screenOnly: true
                )
                .id("\(status.sessionId):\(status.startedAt)")
                .clipShape(RoundedRectangle(cornerRadius: MobileMetrics.cardRadius))
                .overlay {
                    RoundedRectangle(cornerRadius: MobileMetrics.cardRadius).strokeBorder(MobileStyle.border)
                }
            } else {
                ContentUnavailableView {
                    Label(
                        String(localized: "\(view.launch.name) has not run since the machine started."),
                        lucideIcon: "play", iconSize: 40)
                }
                .frame(maxHeight: .infinity)
            }
        }
        .padding(.horizontal, MobileSpacing.large)
        .padding(.top, MobileSpacing.small)
    }

    /// Where the command runs, what it is, and the address it answers on once running, which opens in the browser.
    private func commandCard(_ output: LaunchView) -> some View {
        let launch = output.launch
        let address = output.phase == .running ? LaunchAddress(output) : nil
        return VStack(alignment: .leading, spacing: 3) {
            Text(verbatim: LaunchLogic.folder(of: launch, in: store.folder)).foregroundStyle(MobileStyle.muted)
            Text(verbatim: "$ \(launch.command ?? "")")
            if let address {
                LaunchAddressButton(address: address, client: store.client, open: { browsing = $0 }) {
                    Text(verbatim: address.short).foregroundStyle(MobileStyle.accent)
                        .padding(.vertical, 6).contentShape(.rect)
                }
            }
        }
        .font(.footnote.monospaced())
        .lineLimit(1)
        .truncationMode(.middle)
        .textSelection(.enabled)
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(14)
        .background(MobileStyle.fill, in: RoundedRectangle(cornerRadius: MobileMetrics.tileRadius))
    }

    /// Restart and Stop while it runs, Approve while it waits for a person, Force stop while it stops, else Launch.
    @ViewBuilder private func bar(_ view: LaunchView) -> some View {
        let name = view.launch.name
        if let device = deviceFinder.device {
            Button {
                shownDevice = device
            } label: {
                Label(String(localized: "Show device"), lucideIcon: "smartphone")
            }
        }
        Spacer(minLength: 0)
        if view.phase == .stopping {
            Button(role: .destructive) {
                Task { await store.stop(view.launch.id, force: true) }
            } label: {
                Label(String(localized: "Force stop"), lucideIcon: "octagon-x")
            }
            .disabled(!store.connected)
        } else if view.live {
            Button {
                Task { await store.run(view.launch.id, restart: true) }
            } label: {
                Label(String(localized: "Restart"), lucideIcon: "rotate-cw")
            }
            .disabled(!store.connected)
            Button {
                Task { await store.stop(view.launch.id) }
            } label: {
                Label(String(localized: "Stop \(name)"), lucideIcon: "square").labelStyle(.iconOnly)
            }
            .disabled(!store.connected)
        } else if view.phase == .held {
            Button {
                Task { await store.press(view.launch) }
            } label: {
                Label(String(localized: "Review"), lucideIcon: "hand")
            }
            .disabled(!store.connected)
            .accessibilityLabel("Approve and launch \(name)")
        } else {
            Button {
                Task { await store.press(view.launch) }
            } label: {
                Label(String(localized: "Launch"), lucideIcon: "play")
            }
            .disabled(!store.connected)
        }
    }

    private func menu(_ view: LaunchView) -> some View {
        Menu {
            Button(String(localized: "Force stop"), lucideIcon: "octagon-x") {
                Task { await store.stop(view.launch.id, force: true) }
            }
            .disabled(!view.live && view.phase != .stopping)
            if let device = deviceFinder.device {
                Button(String(localized: "Show device"), lucideIcon: "smartphone") { shownDevice = device }
            }
            Divider()
            Button(String(localized: "Edit…"), lucideIcon: "square-pen") { editing = true }
            Button(String(localized: "Delete…"), lucideIcon: "trash", role: .destructive) { deleting = view.launch }
        } label: {
            Label(String(localized: "Launch actions"), lucideIcon: "ellipsis")
        }
    }
}
