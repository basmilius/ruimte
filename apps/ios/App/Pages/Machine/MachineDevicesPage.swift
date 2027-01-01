import RuimtePulsar
import RuimteTransport
import SwiftUI

enum DeviceViews {
    static func existing(in views: [StoredView], device: DeviceInfo) -> String? {
        views.first { view in
            guard case .device(let shown) = view else { return false }
            return DeviceView.matches(device, shown.device)
        }?.id
    }

    /// A project file names the device the way a person does, since its id is the machine's own.
    static func view(for device: DeviceInfo, id: String = "device-\(UUID().uuidString)") -> JSONValue {
        .object([
            "id": .string(id), "kind": .string("device"), "name": .string(device.name),
            "device": .object([
                "platform": .string(device.platform.rawValue), "kind": .string(device.kind.rawValue),
                "name": .string(device.name), "runtime": .string(device.runtime),
            ]),
        ])
    }
}

/// Where a device goes as a view: into the project its list was opened from, or one a person picks.
enum DevicePlacement {
    case here(() -> Void)
    case projects([ProjectSummary], (ProjectSummary) -> Void)
}

struct OpenDeviceAsView: View {
    let placement: DevicePlacement

    var body: some View {
        switch placement {
        case .here(let open):
            Button(String(localized: "Open as view"), lucideIcon: "square-plus", action: open)
        case .projects(let projects, let open):
            Menu {
                ForEach(projects, id: \.projectId) { project in
                    Button(project.name) { open(project) }
                }
            } label: {
                Label(String(localized: "Open as view"), lucideIcon: "square-plus")
            }
            .disabled(projects.isEmpty)
        }
    }
}

/// The devices of a project's machine, where Open as view adds to that project.
struct ProjectDevicesPage: View {
    let workspace: MobileWorkspace
    let open: (String) -> Void
    @State private var devices: MachineDevices

    init(workspace: MobileWorkspace, open: @escaping (String) -> Void) {
        self.workspace = workspace
        self.open = open
        let endpoint = workspace.session.endpoint
        _devices = State(initialValue: MachineDevices(client: workspace.client) { endpoint.info?.platform })
    }

    var body: some View {
        MachineDevicesPage(
            session: workspace.session, devices: devices, target: .project(workspace, open: open))
    }
}

/// The simulators, emulators and phones of a machine, grouped as the desktop's devices panel groups them. A tap opens
/// the screen of one, where it is driven; Open as view puts it in a project.
struct MachineDevicesPage: View {
    enum Target {
        case project(MobileWorkspace, open: (String) -> Void)
        case any(MachineProjectList)
    }

    private struct Shown: Hashable {
        let device: DeviceInfo

        func hash(into hasher: inout Hasher) { hasher.combine(device.id) }
    }

    let session: SharedMachineSession
    let devices: MachineDevices
    let target: Target
    @State private var opening: String?
    @State private var problem: String?
    @State private var shown: Shown?
    @State private var erasing: DeviceInfo?
    @Environment(\.openMobileWorkspace) private var openWorkspace
    @Environment(\.movedOn) private var movedOn
    @Environment(\.horizontalSizeClass) private var sizeClass

    var body: some View {
        Group {
            if wide && devices.loaded && !devices.devices.isEmpty && session.connected
                && session.endpoint.streamingAllowed
                && !devices.streamingOff
            {
                grid
            } else {
                PageList {
                    content
                    if let problem = problem ?? devices.problem {
                        MachineProblemRow(problem: problem).pageListLoose()
                    }
                }
            }
        }
        .navigationTitle("Devices")
        .navigationSubtitle(session.endpoint.label ?? session.machine.name)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                Button {
                    Task { await devices.load() }
                } label: {
                    Image(lucide: "refresh-cw").accessibilityLabel("Refresh devices")
                }
                .disabled(devices.loading || !session.connected)
            }
        }
        .task(id: session.connected) {
            if session.connected && session.endpoint.streamingAllowed { await devices.watch() }
        }
        .onAppear { projects?.follow() }
        .onDisappear { projects?.unfollow() }
        .refreshable { await devices.load() }
        .navigationDestination(item: $shown) { shown in
            DeviceViewPage(client: session.rpc, device: shown.device, placement: placement(shown.device))
                .navigationTitle(shown.device.name)
                .navigationBarTitleDisplayMode(.inline)
                .toolbar(.hidden, for: .tabBar)
        }
        .alert(Text("Erase \(erasing?.name ?? "")?"), isPresented: $erasing.isPresent(), presenting: erasing) {
            device in
            Button(String(localized: "Erase"), role: .destructive) { Task { await devices.erase(device) } }
            Button(String(localized: "Cancel"), role: .cancel) {}
        } message: { _ in
            Text("Every app, setting and file on it goes, as on a new device. This cannot be undone.")
        }
    }

    private var wide: Bool { MobileDevice.isWide(sizeClass) }

    private var projects: MachineProjectList? {
        if case .any(let projects) = target { projects } else { nil }
    }

    private func placement(_ device: DeviceInfo) -> DevicePlacement {
        switch target {
        case .project(let workspace, let open):
            .here { Task { await add(device, to: workspace, open: open) } }
        case .any(let projects):
            .projects(projects.listed) { project in
                shown = nil
                Task { await open(device, in: project) }
            }
        }
    }

    private var grid: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                if let problem = problem ?? devices.problem {
                    Label(problem, lucideIcon: "triangle-alert").foregroundStyle(MobileStyle.statusError).font(.callout)
                }
                ForEach(devices.groups) { group in
                    VStack(alignment: .leading, spacing: 8) {
                        Text(group.title).font(.footnote.weight(.semibold)).foregroundStyle(MobileStyle.muted)
                        LazyVGrid(
                            columns: [GridItem(.adaptive(minimum: 260), spacing: 12, alignment: .top)], spacing: 12
                        ) {
                            ForEach(group.devices) { device in
                                cell(device).padding(.vertical, MobileSpacing.small)
                            }
                        }
                    }
                }
                if !devices.notes.isEmpty {
                    Text(devices.notes.joined(separator: "\n")).font(.footnote).foregroundStyle(MobileStyle.muted)
                }
            }
            .padding(.horizontal, MobileSpacing.margin)
            .padding(.vertical, 20)
        }
        .modifier(MobilePageSurface())
    }

    @ViewBuilder private var content: some View {
        if !session.endpoint.streamingAllowed || devices.streamingOff {
            ContentUnavailableView(
                String(localized: "Streaming is off"), lucideIcon: "circle-alert",
                description: Text("Browser and device streaming is off in this machine's settings."))
        } else if !session.connected {
            ContentUnavailableView(String(localized: "The machine is not answering"), lucideIcon: "circle-alert")
        } else if !devices.loaded {
            MobileLoadingRow(String(localized: "Finding devices")).frame(maxWidth: .infinity).padding()
        } else if devices.devices.isEmpty {
            ContentUnavailableView(
                String(localized: "No devices"), lucideIcon: "smartphone",
                description: Text(
                    ([String(localized: "No devices on this machine.")] + devices.notes).joined(separator: "\n")))
        } else {
            ForEach(devices.groups) { group in
                PageGroup(group.title, topSpace: group.id == devices.groups.first?.id ? MobileSpacing.small : 18) {
                    ForEach(group.devices) { device in
                        row(device)
                    }
                }
            }
            if !devices.notes.isEmpty {
                PageNote(text: devices.notes.joined(separator: "\n"))
            }
        }
    }

    @ViewBuilder private func cell(_ device: DeviceInfo) -> some View {
        if device.booted && device.capabilities.stream {
            RunningDeviceCard(
                client: session.rpc, device: device, busy: devices.changing[device.id] != nil || opening == device.id,
                open: { shown = Shown(device: device) },
                shutdown: { Task { await devices.shutdown(device) } }
            )
            .contextMenu { menu(device) }
        } else {
            row(device)
        }
    }

    /// A device in one line: its kind's glyph, its name, its system and state, then what it is doing or the one thing
    /// to do. One that streams opens its screen, which starts a stopped one too.
    private func row(_ device: DeviceInfo) -> some View {
        let changing =
            devices.changing[device.id] != nil || opening == device.id || device.state == .transitioning
        let opens = device.capabilities.stream
        return PageRow(
            title: device.name,
            subtitle: device.runtime.isEmpty ? device.stateText : "\(device.runtime) · \(device.stateText)"
        ) {
            PageGlyph(icon: device.glyph)
        } trailing: {
            if changing {
                MobileStateMark(tone: .working)
            } else if device.state == .shutdown && device.capabilities.boot {
                Button("Start") { Task { await devices.boot(device) } }
                    .buttonStyle(.mobileCapsuleSmall)
            } else if device.waitsOnPerson {
                Button("Retry") { Task { await devices.load() } }
                    .buttonStyle(.mobileCapsuleSmall)
            } else if device.booted {
                HStack(spacing: MobileSpacing.small) {
                    if device.kind != .physical {
                        MobileStatus(
                            title: String(localized: "On", comment: "A device that is running"),
                            color: MobileStyle.positive)
                    }
                    if opens { PageChevron() }
                }
            }
        }
        .contentShape(Rectangle())
        .onTapGesture {
            if opens { shown = Shown(device: device) }
        }
        .contextMenu { menu(device) }
    }

    @ViewBuilder private func menu(_ device: DeviceInfo) -> some View {
        OpenDeviceAsView(placement: placement(device))
        if device.state == .shutdown && device.capabilities.boot {
            Button(String(localized: "Start"), lucideIcon: "power") { Task { await devices.boot(device) } }
        }
        if device.booted && device.capabilities.shutdown {
            Button(String(localized: "Shut down"), lucideIcon: "power") { Task { await devices.shutdown(device) } }
        }
        if DeviceTools.canErase(device) {
            Button(String(localized: "Erase…"), lucideIcon: "eraser", role: .destructive) { erasing = device }
        }
    }

    private func open(_ device: DeviceInfo, in project: ProjectSummary) async {
        movedOn()
        opening = device.id
        defer { opening = nil }
        let workspace = MobileWorkspace(
            session: session, projectID: project.projectId, summary: project)
        workspace.start()
        await workspace.open()
        guard workspace.ready else {
            problem = workspace.problem ?? String(localized: "Could not open the project.")
            workspace.stop()
            return
        }
        do {
            let id = try await view(of: device, in: workspace)
            problem = nil
            openWorkspace(workspace, view: id)
        } catch {
            problem = error.localizedDescription
            workspace.stop()
        }
    }

    private func add(_ device: DeviceInfo, to workspace: MobileWorkspace, open: (String) -> Void) async {
        guard opening == nil else { return }
        movedOn()
        opening = device.id
        defer { opening = nil }
        do {
            let id = try await view(of: device, in: workspace)
            problem = nil
            open(id)
        } catch {
            // The list shows why, so the screen over it goes.
            problem = error.localizedDescription
            shown = nil
        }
    }

    /// The project's view of a device, made when it has none.
    private func view(of device: DeviceInfo, in workspace: MobileWorkspace) async throws -> String {
        if let id = DeviceViews.existing(in: workspace.storedViews, device: device) { return id }
        let view = DeviceViews.view(for: device)
        try await workspace.addNow(view.stableID) { $0.setting("views", .array($0.list("views") + [view])) }
        return view.stableID
    }
}

private struct RunningDeviceCard: View {
    let device: DeviceInfo
    let busy: Bool
    let open: () -> Void
    let shutdown: () -> Void
    @State private var preview: MachineDevicePreview

    init(
        client: any MachineRequesting, device: DeviceInfo, busy: Bool, open: @escaping () -> Void,
        shutdown: @escaping () -> Void
    ) {
        self.device = device
        self.busy = busy
        self.open = open
        self.shutdown = shutdown
        _preview = State(initialValue: MachineDevicePreview(client: client, device: device))
    }

    var body: some View {
        HStack(alignment: .center, spacing: 12) {
            Button(action: open) { screen }.buttonStyle(.plain)
            VStack(alignment: .leading, spacing: 6) {
                Text(device.name).font(.callout.weight(.semibold)).lineLimit(2)
                MobileStatus(
                    title: device.displayRuntime.isEmpty
                        ? device.stateText : "\(device.stateText) · \(device.displayRuntime)",
                    color: MobileStyle.positive)
                if let unavailable = preview.unavailable {
                    Text(unavailable).font(.caption).foregroundStyle(MobileStyle.muted)
                }
                HStack(spacing: 6) {
                    Button("Open", action: open).buttonStyle(.mobileCapsuleSmallProminent)
                    if device.capabilities.shutdown {
                        Button(action: shutdown) {
                            if busy {
                                ProgressView()
                            } else {
                                Image(lucide: "square", size: 11).accessibilityLabel("Shut down")
                            }
                        }
                        .buttonStyle(.mobileIcon)
                        .disabled(busy)
                    }
                }
                .padding(.top, 2)
            }
        }
        .padding(.vertical, 4)
        .task {
            await preview.start()
        }
        .onDisappear { preview.stop() }
    }

    private var screen: some View {
        RoundedRectangle(cornerRadius: 14, style: .continuous)
            .fill(Color.black)
            .frame(width: 86, height: 176)
            .overlay {
                if let image = preview.image {
                    Image(uiImage: image).resizable().scaledToFit()
                        .clipShape(RoundedRectangle(cornerRadius: 11, style: .continuous))
                        .padding(4)
                } else {
                    Image(lucide: "smartphone", size: 22).foregroundStyle(MobileStyle.faint)
                }
            }
            .accessibilityLabel("Preview of \(device.name)")
    }
}
