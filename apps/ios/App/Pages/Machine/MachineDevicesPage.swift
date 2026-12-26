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

/// The simulators, emulators and phones of a machine, grouped as the desktop's devices panel groups them. A running
/// one shows a read-only preview; Open as view puts it in a project, which is where it is driven.
struct MachineDevicesPage: View {
    let session: SharedMachineSession
    let devices: MachineDevices
    let projects: MachineProjectList
    @State private var opening: String?
    @State private var problem: String?
    @State private var previewing: String?
    @State private var erasing: DeviceInfo?
    @Environment(\.openMobileWorkspace) private var openWorkspace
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
        .navigationBarTitleDisplayMode(MobileDevice.isPad ? .automatic : .inline)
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
        .onAppear { projects.follow() }
        .onDisappear { projects.unfollow() }
        .refreshable { await devices.load() }
        .mobileSheet(isPresented: $previewing.isPresent()) {
            preview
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
                client: session.rpc, device: device, busy: devices.changing[device.id] != nil,
                opening: opening == device.id, projects: projects.listed,
                open: { project in Task { await open(device, in: project) } },
                shutdown: { Task { await devices.shutdown(device) } })
        } else {
            row(device)
        }
    }

    /// A device in one line: its kind's glyph, its name, its system and state, then what it is doing or the one thing
    /// to do. A running one that streams opens its preview, where it opens as a view.
    private func row(_ device: DeviceInfo) -> some View {
        let changing = devices.changing[device.id] != nil || device.state == .transitioning
        let previews = device.booted && device.capabilities.stream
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
            } else if device.booted && device.kind == .physical && previews {
                PageChevron()
            } else if device.booted {
                MobileStatus(
                    title: String(localized: "On", comment: "A device that is running"), color: MobileStyle.positive)
            }
        }
        .contentShape(Rectangle())
        .onTapGesture {
            if previews { previewing = device.id }
        }
        .contextMenu { menu(device) }
    }

    @ViewBuilder private func menu(_ device: DeviceInfo) -> some View {
        if device.booted && device.capabilities.stream {
            Button(String(localized: "Preview"), lucideIcon: "eye") { previewing = device.id }
        }
        Menu {
            ForEach(projects.listed, id: \.projectId) { project in
                Button(project.name) {
                    Task { await open(device, in: project) }
                }
            }
        } label: {
            Label(String(localized: "Open as view"), lucideIcon: "square-plus")
        }
        .disabled(projects.listed.isEmpty)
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

    private var preview: some View {
        NavigationStack {
            ScrollView {
                if let id = previewing, let device = devices.device(id) {
                    RunningDeviceCard(
                        client: session.rpc, device: device, busy: devices.changing[device.id] != nil,
                        opening: opening == device.id, projects: projects.listed,
                        open: { project in
                            previewing = nil
                            Task { await open(device, in: project) }
                        },
                        shutdown: { Task { await devices.shutdown(device) } }
                    )
                    .padding(.horizontal, PageMetrics.margin)
                    .navigationTitle(device.name)
                }
            }
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) { CloseButton { previewing = nil } }
            }
        }
    }

    private func open(_ device: DeviceInfo, in project: ProjectSummary) async {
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
        var id = DeviceViews.existing(in: workspace.storedViews, device: device)
        if id == nil {
            let view = DeviceViews.view(for: device)
            do {
                try await workspace.addNow(view.stableID) { $0.setting("views", .array($0.list("views") + [view])) }
            } catch {
                problem = error.localizedDescription
                workspace.stop()
                return
            }
            id = view.stableID
        }
        problem = nil
        openWorkspace(workspace, view: id)
    }
}

private struct RunningDeviceCard: View {
    let device: DeviceInfo
    let busy: Bool
    let opening: Bool
    let projects: [ProjectSummary]
    let open: (ProjectSummary) -> Void
    let shutdown: () -> Void
    @State private var preview: MachineDevicePreview

    init(
        client: any MachineRequesting, device: DeviceInfo, busy: Bool, opening: Bool, projects: [ProjectSummary],
        open: @escaping (ProjectSummary) -> Void, shutdown: @escaping () -> Void
    ) {
        self.device = device
        self.busy = busy
        self.opening = opening
        self.projects = projects
        self.open = open
        self.shutdown = shutdown
        _preview = State(initialValue: MachineDevicePreview(client: client, device: device))
    }

    var body: some View {
        HStack(alignment: .center, spacing: 12) {
            screen
            VStack(alignment: .leading, spacing: 6) {
                Text(device.name).font(.callout.weight(.semibold)).lineLimit(2)
                MobileStatus(
                    title: device.displayRuntime.isEmpty
                        ? device.stateText : "\(device.stateText) · \(device.displayRuntime)",
                    color: MobileStyle.positive)
                Text(
                    preview.unavailable
                        ?? String(localized: "Read-only preview. Open it as a view in a project to use it.")
                )
                .font(.caption).foregroundStyle(MobileStyle.muted)
                HStack(spacing: 6) {
                    Menu {
                        ForEach(projects, id: \.projectId) { project in
                            Button(project.name) { open(project) }
                        }
                    } label: {
                        if opening {
                            ProgressView()
                        } else {
                            Text("Open as view")
                        }
                    }
                    .buttonStyle(.mobileCapsuleSmallProminent)
                    .disabled(projects.isEmpty || opening)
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
