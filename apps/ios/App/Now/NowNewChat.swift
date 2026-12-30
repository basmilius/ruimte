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
            problem = nil
        }
    }
    /// The project the chat starts in; nil is the machine's Chats.
    var projectID: String? {
        didSet {
            guard projectID != oldValue else { return }
            projectWorkspace = nil
            problem = nil
        }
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
                // The sheet shows the catalog's problem too, and that one would outlive a change of project.
                problem = catalog.problem
                catalog.problem = nil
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
        do {
            try await workspace.addNow(id) { $0.setting("views", .array($0.list("views") + [view])) }
        } catch {
            problem = error.localizedDescription
            return nil
        }
        AppUsage.count(.chatStarted)
        return ProjectViewTarget(machineID: machineID, projectID: projectID, viewID: id, itemID: id)
    }

    /// Sends the first message to a chat just started. One the machine did not take stays in the chat's draft, so
    /// nothing typed is lost and the chat opens all the same.
    func send(_ text: String, to target: ProjectViewTarget, on session: SharedMachineSession) async {
        let message = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !message.isEmpty else { return }
        let workspace = MobileWorkspace(session: session, projectID: target.projectID)
        workspace.start()
        defer { workspace.stop() }
        do {
            _ = await waitUntil(timeout: .seconds(15)) { workspace.item(target.itemID) != nil }
            if let item = workspace.item(target.itemID) { try await workspace.ensureSession(item) }
            _ = try await session.rpc.request(
                .chatSend, payload: .object(["chatId": .string(target.itemID), "text": .string(message)]))
            AppUsage.count(.messageSent)
        } catch {
            // A second copy in the draft would be sent again once the first did arrive.
            guard !ChatModel.mayHaveArrived(error) else { return }
            let draft = ChatComposition(machineID: target.machineID, chatID: target.itemID)
            draft.text = message
            await draft.flush()
        }
    }
}

struct NowNewChatSheet: View {
    let runtime: AppRuntime
    let now: NowModel
    let opened: (ProjectViewTarget) -> Void
    @State private var model: NowNewChatModel
    @State private var lease: MachineNavigationLease?
    @State private var message = ""
    @State private var choosingAgent = false
    @Environment(\.dismiss) private var dismiss
    @Environment(\.movedOn) private var movedOn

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
                // A button that pushes, since a link in a list draws a second chevron beside the row's own.
                Button {
                    choosingAgent = true
                } label: {
                    PageRow(title: String(localized: "Chat with")) {
                        EmptyView()
                    } trailing: {
                        HStack(spacing: 6) {
                            if let provider = model.provider, let catalog = model.catalog {
                                ProviderMark(provider: provider, accountColor: accountColor, size: 16)
                                Text(verbatim: accountName(catalog, provider: provider)).lineLimit(1)
                            }
                            PageChevron()
                        }
                    }
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("now.newChat.agent")
                if let problem = model.problem ?? model.catalog?.problem {
                    PageNote(text: problem).foregroundStyle(MobileStyle.statusError)
                }
            }
            .safeAreaInset(edge: .bottom) { composer }
            .navigationDestination(isPresented: $choosingAgent) {
                NewChatAgentPage(model: model, project: model.projectDocument, connected: session?.connected)
            }
            .navigationTitle("New chat")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) { CloseButton { dismiss() } }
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

    private var startable: Bool {
        !model.starting && model.provider != nil && session?.connected == true
            && model.provider.flatMap { model.catalog?.refusal(provider: $0, project: model.projectDocument) } == nil
    }

    /// The first message, which starts the chat and opens it. Sent empty, it opens the chat to write in there.
    private var composer: some View {
        HStack(alignment: .bottom, spacing: MobileSpacing.small) {
            TextField(String(localized: "Message the agent…"), text: $message, axis: .vertical)
                .lineLimit(1...6)
                .font(.body)
                .padding(.vertical, 10)
                .accessibilityIdentifier("now.newChat.message")
            Button(action: start) {
                Group {
                    if model.starting {
                        ProgressView().controlSize(.small)
                    } else {
                        Image(lucide: "arrow-up", size: 18)
                    }
                }
                .foregroundStyle(startable ? MobileStyle.onAccent : MobileStyle.muted)
                .frame(width: 34, height: 34)
                .background(startable ? MobileStyle.accent : MobileStyle.fill, in: .circle)
            }
            .buttonStyle(.plain)
            .disabled(!startable)
            .padding(.bottom, 5)
            .accessibilityLabel(message.isEmpty ? Text("Start chat") : Text("Send"))
            .accessibilityIdentifier("now.newChat.start")
        }
        .padding(.leading, MobileSpacing.large)
        .padding(.trailing, 6)
        .glassEffect(.regular, in: RoundedRectangle(cornerRadius: 22))
        .padding(.horizontal, MobileSpacing.medium)
        .padding(.bottom, MobileSpacing.small)
    }

    private func start() {
        movedOn()
        guard let session else { return }
        let text = message
        Task {
            guard let target = await model.start(session) else { return }
            await model.send(text, to: target, on: session)
            dismiss()
            opened(target)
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
        guard let chosen = catalog.choices[provider] else {
            return String(localized: "Automatic · \(AgentDirectory.shared.name(provider))")
        }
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
                EmptyView()
            } trailing: {
                PageValue(value: value)
            }
        }
        .buttonStyle(.plain)
    }
}

/// Who a new chat talks to, as accounts: Automatic first, then every account of every agent, its name the title, the
/// provider's mark in its color before it and the provider with its plan under it. An agent without accounts stands
/// as itself.
struct NewChatAgentPage: View {
    @Bindable var model: NowNewChatModel
    let project: JSONValue?
    let connected: Bool?
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        PageList {
            if let agents = model.catalog?.agents, let catalog = model.catalog {
                if agents.isEmpty {
                    PageNote(
                        text: String(
                            localized: "Install a CLI or add an account in Ruimte on the machine itself, under Agents.")
                    )
                }
                if let provider = model.provider ?? agents.first?.kind {
                    PageGroup {
                        Button {
                            model.provider = provider
                            catalog.choose(nil, provider: provider)
                            dismiss()
                        } label: {
                            PageRow(
                                title: String(localized: "Automatic"),
                                subtitle: String(localized: "Follows the project, then the machine")
                            ) {
                                PageGlyph(icon: "sparkles")
                            } trailing: {
                                if catalog.choices[provider] == nil {
                                    LucideIcon(name: "check", size: 16).foregroundStyle(MobileStyle.text)
                                }
                            }
                        }
                        .buttonStyle(.plain)
                    }
                }
                PageGroup(model.provider ?? agents.first?.kind == nil ? nil : String(localized: "Accounts")) {
                    ForEach(agents, id: \.kind) { agent in
                        let entries = catalog.accounts?.accounts(of: agent.kind) ?? []
                        if entries.isEmpty {
                            choice(
                                title: agent.name, subtitle: nil, provider: agent.kind, color: nil,
                                picked: false, refusal: nil
                            ) {
                                catalog.choose(nil, provider: agent.kind)
                            }
                        }
                        ForEach(entries) { entry in
                            choice(
                                title: entry.name(provider: agent.name), subtitle: subtitle(agent.name, entry, catalog),
                                provider: agent.kind, color: entry.color,
                                picked: model.provider == agent.kind && catalog.choices[agent.kind] == entry.id,
                                refusal: catalog.unavailable(entry, project: project)
                            ) {
                                catalog.choose(entry.id, provider: agent.kind)
                            }
                        }
                    }
                }
            } else if model.catalog?.problem == nil {
                MobileLoadingRow(
                    connected == true
                        ? String(localized: "Looking for agents") : String(localized: "Connecting to your machine"))
            }
        }
        .navigationTitle(String(localized: "Chat with"))
        .navigationBarTitleDisplayMode(.inline)
    }

    private func subtitle(_ provider: String, _ entry: ProviderAccountEntry, _ catalog: NewChatModel) -> String {
        let limits = ProviderAccountList.limitsEntry(catalog.limits, account: entry.id)
        // The week of the whole account; a week of one model ("Weekly · Opus") says less about what is left.
        let week = limits?.windows.first { $0.kind == .weekly && !$0.label.contains(" · ") }.map { window in
            let reset = window.resetsAt.map { Double($0) / 1000 <= Date.now.timeIntervalSince1970 } ?? false
            return String(
                localized: "\(Int(((reset ? 0 : window.used) * 100).rounded()))% this week",
                comment: "How much of its weekly limit an account used")
        }
        let spent = catalog.isAtLimit(entry) ? String(localized: "At its usage limit") : nil
        return [provider, limits?.plan?.capitalized, week, spent].compactMap { $0 }.joined(separator: " · ")
    }

    private func choice(
        title: String, subtitle: String?, provider: String, color: String?, picked: Bool, refusal: String?,
        choose: @escaping () -> Void
    ) -> some View {
        Button {
            model.provider = provider
            choose()
            dismiss()
        } label: {
            PageRow(title: title, subtitle: refusal ?? subtitle, muted: refusal != nil) {
                ProviderMark(provider: provider, accountColor: color)
            } trailing: {
                if picked { LucideIcon(name: "check", size: 16).foregroundStyle(MobileStyle.text) }
            }
        }
        .buttonStyle(.plain)
        .disabled(refusal != nil)
        .accessibilityAddTraits(picked ? .isSelected : [])
    }
}
