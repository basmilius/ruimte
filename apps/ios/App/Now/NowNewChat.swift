import Foundation
import Observation
import RuimtePulsar
import RuimteTransport
import SwiftUI

/// An open project a chat can start in, as Now read it.
struct NowChatProject: Identifiable, Hashable {
    let machineID: String
    let projectID: String
    let name: String
    var id: String { "\(machineID):\(projectID)" }
}

extension NowModel {
    /// The open projects of a machine, without its Chats, in the order Now reads them.
    func chatProjects(on machineID: String) -> [NowChatProject] {
        (feeds[machineID]?.projects ?? []).compactMap { project in
            let summary = project.summary
            guard !summary.isChats else { return nil }
            return NowChatProject(machineID: machineID, projectID: summary.projectId, name: summary.name)
        }
    }
}

extension NewChat {
    /// A chat view at the end of a project's list. It carries no name of a person's, so the agent's title takes over.
    static func projectView(id: String, provider: String, account: String?) -> JSONValue {
        var node: [String: JSONValue] = ["provider": .string(provider)]
        if let account { node["account"] = .string(account) }
        return .object([
            "id": .string(id), "kind": .string("chat"), "name": .string("New chat"), "node": .object(node),
        ])
    }
}

/// The New chat sheet of Now: which agent, and where the chat lives, a machine's Chats or one of its open projects.
@MainActor @Observable
final class NowNewChatModel {
    var machineID: String {
        didSet {
            guard machineID != oldValue else { return }
            projectID = nil
            catalog = nil
            projectWorkspace = nil
        }
    }
    /// The project the chat starts in; nil is the machine's Chats.
    var projectID: String? {
        didSet { if projectID != oldValue { projectWorkspace = nil } }
    }
    private var projectWorkspace: MobileWorkspace?
    var projectDocument: JSONValue? { projectWorkspace?.ready == true ? projectWorkspace?.document : nil }
    var provider: String?
    private(set) var catalog: NewChatModel?
    private(set) var starting = false
    var problem: String?

    init(machineID: String) { self.machineID = machineID }

    func load(_ session: SharedMachineSession) async {
        guard session.machine.id == machineID else { return }
        let catalog = catalog ?? NewChatModel(client: session.rpc, machineID: session.machine.id)
        self.catalog = catalog
        let loadingMachine = machineID
        await catalog.load()
        guard machineID == loadingMachine, self.catalog === catalog, !Task.isCancelled else { return }
        let agents = (catalog.agents ?? []).map(\.kind)
        if provider.map({ !agents.contains($0) }) ?? true { provider = agents.first }
    }

    func watchProject(_ session: SharedMachineSession) async {
        guard session.machine.id == machineID, let id = projectID else { return }
        let workspace = MobileWorkspace(session: session, projectID: id)
        projectWorkspace = workspace
        workspace.start()
        defer { if projectWorkspace === workspace { projectWorkspace = nil } }
        await RemotePageLifecycle.run(client: session.rpc, stop: { workspace.stop() }, load: {})
    }

    func start(_ session: SharedMachineSession) async -> ProjectViewTarget? {
        guard !starting, let provider, let catalog, catalog.machineID == session.machine.id,
            machineID == session.machine.id
        else { return nil }
        starting = true
        defer { starting = false }
        problem = nil
        let machineID = session.machine.id
        guard let projectID else {
            guard let place = await catalog.start(provider: provider) else {
                problem = catalog.problem
                return nil
            }
            guard self.machineID == machineID, self.catalog === catalog else { return nil }
            return ProjectViewTarget(
                machineID: machineID, projectID: place.projectID, viewID: place.viewID, itemID: place.viewID)
        }
        let workspace = MobileWorkspace(session: session, projectID: projectID)
        workspace.start()
        defer { workspace.stop() }
        // A project that does not open within fifteen seconds is the failure the person is told about.
        _ = await waitUntil(timeout: .seconds(15)) { workspace.ready }
        if Task.isCancelled { return nil }
        guard workspace.ready else {
            problem = workspace.problem ?? String(localized: "The project did not open in time.")
            return nil
        }
        let id = "chat-" + UUID().uuidString
        let account: String?
        do { account = try await catalog.prepare(provider: provider, project: workspace.document) } catch {
            problem = error.localizedDescription
            return nil
        }
        guard self.machineID == machineID, self.projectID == projectID, self.catalog === catalog else { return nil }
        let view = NewChat.projectView(id: id, provider: provider, account: account)
        await workspace.edit { $0.setting("views", .array($0.list("views") + [view])) }
        if let failure = workspace.problem {
            problem = failure
            return nil
        }
        AppUsage.count(.chatStarted)
        return ProjectViewTarget(machineID: machineID, projectID: projectID, viewID: id, itemID: id)
    }
}

struct NowNewChatSheet: View {
    let runtime: AppRuntime
    let now: NowModel
    let opened: (ProjectViewTarget) -> Void
    @State private var model: NowNewChatModel
    @State private var lease: MachineNavigationLease?
    @Environment(\.dismiss) private var dismiss

    /// `project` is where the chat starts unless a person picks another place, such as the project an iPad has open.
    init(
        runtime: AppRuntime, now: NowModel, project: NowChatProject? = nil,
        opened: @escaping (ProjectViewTarget) -> Void
    ) {
        self.runtime = runtime
        self.now = now
        self.opened = opened
        let first = runtime.machines.first { now.connected($0.id) } ?? runtime.machines.first
        let model = NowNewChatModel(machineID: project?.machineID ?? first?.id ?? "")
        model.projectID = project?.projectID
        _model = State(initialValue: model)
    }

    private var session: SharedMachineSession? {
        runtime.session(machineID: model.machineID)
    }

    var body: some View {
        NavigationStack {
            PageList {
                if runtime.machines.count > 1 {
                    pickerRow(String(localized: "Machine"), value: session?.machine.name ?? "") {
                        ForEach(runtime.machines, id: \.id) { machine in
                            Button(machine.name) { model.machineID = machine.id }
                        }
                    }
                }
                pickerRow(String(localized: "Project"), value: placeName) {
                    Button(chatsName) { model.projectID = nil }
                    ForEach(now.chatProjects(on: model.machineID)) { project in
                        Button(project.name) { model.projectID = project.projectID }
                    }
                }
                NavigationLink {
                    NewChatAgentPage(model: model, project: model.projectDocument, connected: session?.connected)
                } label: {
                    PageRow(title: String(localized: "Agent")) {
                        EmptyView()
                    } trailing: {
                        HStack(spacing: 6) {
                            if let provider = model.provider {
                                ProviderMark(provider: provider, accountColor: accountColor, size: 16)
                                Text(verbatim: AgentDirectory.shared.name(provider))
                            }
                            PageChevron()
                        }
                    }
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("now.newChat.agent")
                if let provider = model.provider, let catalog = model.catalog {
                    NavigationLink {
                        NewChatAgentPage(model: model, project: model.projectDocument, connected: session?.connected)
                    } label: {
                        PageRow(title: String(localized: "Account")) {
                            PageValue(value: accountName(catalog, provider: provider))
                        }
                    }
                    .buttonStyle(.plain)
                }
                PageNote(
                    text: model.projectID == nil
                        ? String(localized: "A chat in Chats works outside any project.")
                        : String(localized: "The chat works in the project's folder and is listed with its views."))
                if let problem = model.problem ?? model.catalog?.problem {
                    PageNote(text: problem).foregroundStyle(MobileStyle.statusError)
                }
                Button(String(localized: "Start chat")) {
                    guard let session else { return }
                    Task {
                        guard let target = await model.start(session) else { return }
                        dismiss()
                        opened(target)
                    }
                }
                .buttonStyle(MobileCapsuleButtonStyle(prominent: true, size: .large))
                .padding(.horizontal, MobileSpacing.large)
                .padding(.vertical, MobileSpacing.medium)
                .disabled(
                    model.starting || model.provider == nil || session?.connected != true
                        || model.provider.flatMap {
                            model.catalog?.refusal(provider: $0, project: model.projectDocument)
                        } != nil
                )
                .accessibilityIdentifier("now.newChat.start")
            }
            .navigationTitle("New chat")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) { Button(role: .close) { dismiss() } }
            }
        }
        .disabled(model.starting)
        .task(id: model.machineID) {
            guard let session else { return }
            lease = MachineNavigationLease(session)
        }
        .task(id: "\(model.machineID):\(model.projectID ?? "")") {
            guard let session else { return }
            await model.watchProject(session)
        }
        .task(id: "\(model.machineID):\(session?.generation ?? 0)") {
            guard let session, session.connected else { return }
            await RemotePageLifecycle.run(
                client: session.rpc, events: [.accountsChanged], load: { await model.load(session) })
        }
    }

    private var chatsName: String {
        session.map { String(localized: "Chats on \($0.machine.name)") } ?? String(localized: "Chats on this machine")
    }

    private var placeName: String {
        guard let projectID = model.projectID else { return chatsName }
        return now.chatProjects(on: model.machineID).first { $0.projectID == projectID }?.name ?? projectID
    }

    private var accountColor: String? {
        guard let provider = model.provider, let chosen = model.catalog?.choices[provider] else { return nil }
        return model.catalog?.accounts?.accounts(of: provider).first { $0.id == chosen }?.color
    }

    private func accountName(_ catalog: NewChatModel, provider: String) -> String {
        guard let chosen = catalog.choices[provider] else { return String(localized: "Automatic") }
        let entry = catalog.accounts?.accounts(of: provider).first { $0.id == chosen }
        return entry?.name(provider: AgentDirectory.shared.name(provider)) ?? chosen
    }

    private func pickerRow<Choices: View>(
        _ title: String, value: String, @ViewBuilder choices: () -> Choices
    ) -> some View {
        Menu {
            choices()
        } label: {
            PageRow(title: title) {
                PageValue(value: value)
            }
        }
        .buttonStyle(.plain)
    }
}

/// The agent a new chat talks to, each in the color of its account, and below it the accounts of the chosen one.
struct NewChatAgentPage: View {
    @Bindable var model: NowNewChatModel
    let project: JSONValue?
    let connected: Bool?

    var body: some View {
        PageList {
            if let agents = model.catalog?.agents {
                if agents.isEmpty {
                    PageNote(
                        text: String(
                            localized: "Install a CLI or add an account in Ruimte on the machine itself, under Agents.")
                    )
                }
                ForEach(agents, id: \.kind) { agent in
                    let kind = agent.kind
                    Button {
                        model.provider = kind
                    } label: {
                        PageRow(title: agent.name, subtitle: accounts(of: kind)) {
                            ProviderMark(provider: kind, accountColor: color(of: kind))
                        } trailing: {
                            if model.provider == kind {
                                LucideIcon(name: "check", size: 16).foregroundStyle(MobileStyle.text)
                            }
                        }
                    }
                    .buttonStyle(.plain)
                    .accessibilityAddTraits(model.provider == kind ? .isSelected : [])
                }
            } else if model.catalog?.problem == nil {
                MobileLoadingRow(
                    connected == true
                        ? String(localized: "Looking for agents") : String(localized: "Connecting to your machine"))
            }
            if let provider = model.provider, let catalog = model.catalog {
                NewChatAccountPicker(model: catalog, provider: provider, project: project)
                    .padding(.horizontal, PageMetrics.margin)
            }
        }
        .navigationTitle("Agent")
        .navigationBarTitleDisplayMode(.inline)
    }

    private func accounts(of provider: String) -> String {
        let entries = model.catalog?.accounts?.accounts(of: provider) ?? []
        let name = AgentDirectory.shared.name(provider)
        return entries.map { $0.name(provider: name) }.formatted(.list(type: .and))
    }

    private func color(of provider: String) -> String? {
        let entries = model.catalog?.accounts?.accounts(of: provider) ?? []
        let chosen = model.catalog?.choices[provider]
        return (entries.first { $0.id == chosen } ?? entries.first)?.color
    }
}
