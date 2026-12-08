import RuimtePulsar
import RuimteTransport
import SwiftUI

/// Opens a folder on a machine as a project: what closed recently, then the machine's folders from where its work
/// starts, one folder per page.
struct OpenProjectSheet: View {
    let runtime: AppRuntime
    let projects: UnifiedProjects
    let open: (MobileWorkspace) -> Void
    @State private var machineID: String
    @Environment(\.dismiss) private var dismiss

    init(runtime: AppRuntime, projects: UnifiedProjects, open: @escaping (MobileWorkspace) -> Void) {
        self.runtime = runtime
        self.projects = projects
        self.open = open
        let first = runtime.machines.first { runtime.session(for: $0).connected } ?? runtime.machines.first
        _machineID = State(initialValue: first?.id ?? "")
    }

    private var session: SharedMachineSession? { runtime.session(machineID: machineID) }

    var body: some View {
        NavigationStack {
            PageList {
                if runtime.machines.count > 1 {
                    Picker("Machine", selection: $machineID) {
                        ForEach(runtime.machines, id: \.id) { Text($0.name).tag($0.id) }
                    }
                    .pickerStyle(.segmented)
                    .padding(.horizontal, MobileSpacing.large)
                    .padding(.vertical, MobileSpacing.small)
                }
                let recent = projects.recent.filter { $0.id.machineID == machineID }.prefix(5)
                if !recent.isEmpty {
                    PageSection(String(localized: "Recent"))
                    ForEach(Array(recent)) { row in
                        Button {
                            choose(row.workspace(runtime))
                        } label: {
                            PageRow(title: row.summary.name, subtitle: row.summary.folder) {
                                PageGlyph(icon: "history")
                            }
                        }
                        .buttonStyle(.plain)
                    }
                }
                if let session {
                    PageSection(String(localized: "Folders"))
                    FolderRows(session: session, path: session.endpoint.startFolder ?? "~", choose: choose)
                }
            }
            .navigationTitle("Open a project")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) { Button(role: .close) { dismiss() } }
            }
        }
    }

    private func choose(_ workspace: MobileWorkspace) {
        dismiss()
        open(workspace)
    }
}

/// The folders inside one folder of a machine, each opening the next page down.
private struct FolderRows: View {
    let session: SharedMachineSession
    let path: String
    let choose: (MobileWorkspace) -> Void
    @State private var listing: FsListResult?
    @State private var state = RemotePageState()

    var body: some View {
        Group {
            RemotePageStatus(state: state) { Task { await load() } }
            ForEach(folders, id: \.path) { entry in
                NavigationLink {
                    FolderPage(session: session, path: entry.path, name: entry.name, choose: choose)
                } label: {
                    PageRow(title: entry.name) {
                        PageGlyph(icon: "folder")
                    } trailing: {
                        PageChevron()
                    }
                }
                .buttonStyle(.plain)
            }
        }
        .task(id: path) { await load() }
    }

    private var folders: [FsEntry] {
        (listing?.entries ?? []).filter { $0.kind == .directory && !$0.name.hasPrefix(".") }
            .sorted { $0.name.localizedStandardCompare($1.name) == .orderedAscending }
    }

    private func load() async {
        await state.perform {
            let result = try await session.rpc.request(
                .fsList, payload: .object(["path": .string(path), "depth": .number(1), "hidden": .bool(false)]))
            listing = try result.decoded(as: FsListResult.self)
        }
    }
}

/// One folder: the folders in it, and Open as project at the bottom.
private struct FolderPage: View {
    let session: SharedMachineSession
    let path: String
    let name: String
    let choose: (MobileWorkspace) -> Void
    @State private var opening = RemotePageState()

    var body: some View {
        PageList {
            FolderRows(session: session, path: path, choose: choose)
            if let problem = opening.problem {
                PageNote(text: problem).foregroundStyle(MobileStyle.statusError)
            }
        }
        .navigationTitle(name)
        .navigationSubtitle(path)
        .navigationBarTitleDisplayMode(.inline)
        .pageBottomBar {
            Spacer()
            Button {
                Task { await open() }
            } label: {
                Label(String(localized: "Open as project"), lucideIcon: "folder-open")
            }
            .disabled(opening.busy || !session.connected)
        }
    }

    private func open() async {
        await opening.perform {
            let result = try await session.rpc.request(
                .projectOpen, payload: .object(["folder": .string(path), "createFolder": .bool(false)]))
            let id = try result.decoded(as: ProjectOpenResult.self).summary.projectId
            choose(MobileWorkspace(session: session, projectID: id))
        }
    }
}
