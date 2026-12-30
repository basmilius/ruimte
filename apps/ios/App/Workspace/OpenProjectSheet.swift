import RuimtePulsar
import RuimteTransport
import SwiftUI

/// A folder of a machine on the way to a project. The first step of a machine is where its work starts.
struct OpenProjectStep: Hashable {
    let machineID: String
    /// Absolute, or `~` for the start of a machine, which only the machine can resolve.
    let path: String
    /// The names from Machines down to this folder. The step carries them, since a pushed page is first drawn before
    /// the sheet's closure has the new path.
    let trail: [String]

    init(start machine: Machine) {
        self.init(machineID: machine.id, path: "~", trail: [String(localized: "Machines"), machine.name])
    }

    private init(machineID: String, path: String, trail: [String]) {
        self.machineID = machineID
        self.path = path
        self.trail = trail
    }

    func deeper(_ folder: String) -> OpenProjectStep {
        OpenProjectStep(
            machineID: machineID, path: folder, trail: trail + [MachinePath(inferring: folder).name(folder)])
    }
}

/// Opens a folder on a machine as a project, as Files walks a folder: a search over every machine, what closed
/// recently, and the machines as the top folder. Offline machines stay dim and do not open.
struct OpenProjectSheet: View {
    let runtime: AppRuntime
    let projects: UnifiedProjects
    let open: (MobileWorkspace) -> Void
    /// The folders walked down to; a caller may start the sheet in one.
    @State var path: [OpenProjectStep] = []
    @State private var search = ""
    @Environment(\.dismiss) private var dismiss
    @Environment(\.movedOn) private var movedOn

    var body: some View {
        NavigationStack(path: $path) {
            PageList {
                let recent = projects.recent.filter { $0.matches(search) }.prefix(search.isEmpty ? 5 : 20)
                if !recent.isEmpty {
                    PageGroup(String(localized: "Recent")) {
                        ForEach(Array(recent)) { row in
                            Button {
                                movedOn()
                                choose(row.workspace(runtime))
                            } label: {
                                PageRow(
                                    title: row.summary.name,
                                    subtitle: [row.machine.name, OpenProjectPlace.parent(of: row.summary.folder)]
                                        .compactMap { $0 }.joined(separator: " · ")
                                ) {
                                    PageGlyph(icon: "rotate-ccw-clock")
                                }
                            }
                            .buttonStyle(.plain)
                            .disabled(!row.connected)
                        }
                    }
                }
                PageGroup(String(localized: "Machines")) {
                    ForEach(machines, id: \.id) { machine in
                        let session = runtime.session(for: machine)
                        Button {
                            path = [OpenProjectStep(start: machine)]
                        } label: {
                            PageRow(title: machine.name, subtitle: state(of: machine), muted: !session.connected) {
                                PageGlyph(
                                    icon: session.icons.icon?.value ?? machine.icon?.value ?? "server",
                                    color: session.connected ? MobileStyle.text : MobileStyle.faint)
                            } trailing: {
                                PageChevron()
                            }
                        }
                        .buttonStyle(.plain)
                        .disabled(!session.connected)
                    }
                }
            }
            .searchable(
                text: $search, placement: .navigationBarDrawer(displayMode: .always),
                prompt: Text("Search projects on every machine")
            )
            .navigationTitle("Open a project")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) { CloseButton { dismiss() } }
            }
            .navigationDestination(for: OpenProjectStep.self) { step in
                if let session = runtime.session(machineID: step.machineID) {
                    OpenProjectFolderPage(
                        session: session, step: step,
                        openProjects: Set(
                            projects.open.filter { $0.machine.id == step.machineID }.map(\.summary.folder)),
                        jump: jump, choose: choose, deeper: { path.append($0) }, close: { dismiss() })
                }
            }
        }
    }

    /// Online with how many of its projects are open, or since when it is offline.
    private func state(of machine: Machine) -> String {
        let session = runtime.session(for: machine)
        guard session.connected else {
            return ProjectMachineHeading.state(reach: .offline, latency: nil, lastSeen: session.lastSeen)
        }
        let open = projects.open.filter { $0.machine.id == machine.id }.count
        guard open > 0 else { return String(localized: "Online") }
        return String(localized: "Online · \(open) projects open")
    }

    private var machines: [Machine] {
        let machines = runtime.machines.onlineFirst { runtime.session(for: $0).linkState == .offline }
        guard !search.isEmpty else { return machines }
        return machines.filter { $0.name.localizedCaseInsensitiveContains(search) }
    }

    /// A step of the path back up: 0 is Machines, 1 the machine's first folder.
    private func jump(_ index: Int) {
        path = Array(path.prefix(max(0, index)))
    }

    private func choose(_ workspace: MobileWorkspace) {
        dismiss()
        open(workspace)
    }
}

enum OpenProjectPlace {
    /// The folder a project's folder stands in, with a home folder of macOS or Linux written as `~`.
    static func parent(of folder: String) -> String? {
        let parent = MachinePath(inferring: folder).parent(folder)
        guard !parent.isEmpty, parent != folder else { return nil }
        let parts = parent.split(separator: "/", omittingEmptySubsequences: false)
        guard parts.count >= 3, parts[0].isEmpty, parts[1] == "Users" || parts[1] == "home" else { return parent }
        return (["~"] + parts.dropFirst(3)).joined(separator: "/")
    }
}

/// One folder of a machine: its folders, a repository opening as a project with a tap, and a button to open the folder
/// itself.
private struct OpenProjectFolderPage: View {
    let session: SharedMachineSession
    let step: OpenProjectStep
    /// The folders of the machine's open projects, which say so under their name.
    let openProjects: Set<String>
    let jump: (Int) -> Void
    let choose: (MobileWorkspace) -> Void
    let deeper: (OpenProjectStep) -> Void
    let close: () -> Void
    @State private var search = ""
    @State private var listing: FsListResult?
    @State private var state = RemotePageState()
    @State private var opening = RemotePageState()
    @Environment(\.movedOn) private var movedOn

    /// Folders with a `.git` in them, which open as projects rather than one folder deeper.
    private var repositories: Set<String> {
        Set(
            (listing?.entries ?? []).filter { $0.name == ".git" }
                .map { MachinePath(inferring: $0.path).parent($0.path) })
    }

    private var folders: [FsEntry] {
        let resolved = listing?.path ?? step.path
        let style = MachinePath(inferring: resolved)
        return (listing?.entries ?? [])
            .filter { $0.kind == .directory && !$0.name.hasPrefix(".") && style.parent($0.path) == resolved }
            .sorted { $0.name.localizedStandardCompare($1.name) == .orderedAscending }
    }

    private var name: String {
        let start = session.endpoint.startFolder ?? ""
        let current = listing?.path ?? (step.path == "~" && !start.isEmpty ? start : step.path)
        return MachinePath(inferring: current).name(current)
    }

    var body: some View {
        let repositories = repositories
        let shown = folders.filter { search.isEmpty || $0.name.localizedCaseInsensitiveContains(search) }
        PageList {
            PageCrumbs(steps: step.trail, open: jump)
            RemotePageStatus(state: state) { Task { await load() } }
                .padding(.horizontal, PageMetrics.margin)
                .pageListLoose()
            ForEach(shown, id: \.path) { entry in
                let repository = repositories.contains(entry.path)
                Button {
                    if repository {
                        Task { await open(entry.path) }
                    } else {
                        deeper(step.deeper(entry.path))
                    }
                } label: {
                    PageRow(
                        title: entry.name, subtitle: openProjects.contains(entry.path) ? String(localized: "Open") : nil
                    ) {
                        PageGlyph(icon: repository ? "folder-git-2" : "folder")
                    } trailing: {
                        PageChevron()
                    }
                }
                .buttonStyle(.plain)
                .disabled(opening.busy)
            }
            if listing != nil && shown.isEmpty {
                PageNote(
                    text: search.isEmpty ? String(localized: "No folders here.") : String(localized: "No matches"))
            }
            if let problem = opening.problem {
                PageNote(text: problem).foregroundStyle(MobileStyle.statusError)
            }
        }
        .searchable(
            text: $search, placement: .navigationBarDrawer(displayMode: .always), prompt: Text("Search in \(name)")
        )
        .navigationTitle(step.trail.last ?? session.machine.name)
        .navigationSubtitle(session.machine.name)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) { CloseButton(action: close) }
        }
        .pageBottomBar {
            Spacer()
            Button {
                Task { await open(listing?.path ?? step.path) }
            } label: {
                Label(String(localized: "Open \(name) as project"), lucideIcon: "folder-open")
            }
            .disabled(opening.busy || !session.connected || listing == nil)
        }
        .task(id: step.path) { await load() }
    }

    /// Two levels deep, hidden included, so a folder shows whether it holds a repository.
    private func load() async {
        await state.read(loaded: listing != nil) { stillTheLatest in
            let resolved = step.path == "~" ? try await MachinePath.startFolder(client: session.rpc) : step.path
            let result = try await session.rpc.request(
                .fsList, payload: .object(["path": .string(resolved), "depth": .number(2), "hidden": .bool(true)])
            ).decoded(as: FsListResult.self)
            try stillTheLatest()
            listing = result
        }
    }

    private func open(_ folder: String) async {
        movedOn()
        await opening.perform {
            let result = try await session.rpc.request(
                .projectOpen, payload: .object(["folder": .string(folder), "createFolder": .bool(false)]))
            let id = try result.decoded(as: ProjectOpenResult.self).summary.projectId
            choose(MobileWorkspace(session: session, projectID: id))
        }
    }
}
