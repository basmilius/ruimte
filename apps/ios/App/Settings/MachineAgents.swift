import Observation
import RuimtePulsar
import RuimteTransport
import SwiftUI

/// A switch of the machine that `endpoint.setIdentity` takes beside the name and icon. The case is the field's name, and
/// reading it through `keyPath` keeps a renamed field from building.
enum EndpointSwitch: String, CaseIterable {
    case resumeAtReset, agentsDeleteAnyView, reachOpenProjects, visualReplies

    var keyPath: KeyPath<EndpointInfo, Bool?> {
        switch self {
        case .resumeAtReset: \.resumeAtReset
        case .agentsDeleteAnyView: \.agentsDeleteAnyView
        case .reachOpenProjects: \.reachOpenProjects
        case .visualReplies: \.visualReplies
        }
    }
}

/// The accounts and defaults of the installed CLIs on one machine, only to read: accounts are managed in Ruimte on
/// the Mac.
@MainActor @Observable final class MachineAgentsModel {
    struct Agent: Identifiable, Equatable {
        let kind: String
        let name: String
        let version: String?
        let chat: Bool
        let models: [ProviderModel]
        let defaultModel: String?
        var accounts: [Account]
        var id: String { kind }
    }

    struct Account: Identifiable, Equatable {
        let id: String
        let name: String
        let state: String?
        let detail: String
    }

    let client: any MachineRequesting
    let state = RemotePageState()
    private(set) var agents: [Agent] = []
    private var providers: [ProviderInfo] = []
    private(set) var snapshot: AccountsSnapshot?
    private(set) var endpoint: EndpointInfo?
    /// Nil for a machine without the helper app.
    private(set) var computer: JSONValue?

    init(client: any MachineRequesting) {
        self.client = client
    }

    func load() async {
        guard !state.busy else { return }
        await state.read(loaded: !agents.isEmpty) { stillTheLatest in
            let providers = try await AgentCatalog.load(client)
            var accounts = snapshot
            var endpoint: EndpointInfo?
            var failure: (any Error)?
            do {
                accounts = try await client.request(.accountsList).decoded(as: AccountsSnapshot.self)
            } catch { failure = error }
            do {
                endpoint = try await client.request(.endpointInfo).decoded(as: EndpointInfo.self)
            } catch { failure = failure ?? error }
            let computer = try? await client.request(.computerStatus)
            try stillTheLatest()
            self.providers = providers
            snapshot = accounts
            agents = Self.agents(providers: providers, accounts: accounts)
            if let endpoint { self.endpoint = endpoint }
            self.computer = computer?["present"] == .bool(true) ? computer : nil
            if let failure { throw failure }
        }
    }

    /// Turns a switch the machine keeps in `endpoint.json`, leaving its name and icon as they stand.
    func set(_ setting: EndpointSwitch, _ value: Bool) async {
        guard let endpoint else { return }
        await state.perform {
            self.endpoint = try await client.request(
                .endpointSetIdentity, payload: Self.identityPayload(endpoint: endpoint, setting: setting, value: value)
            ).decoded(as: EndpointInfo.self)
        }
    }

    /// A machine nobody named answers to its own default, and sending that name back would make it a chosen one.
    static func identityPayload(endpoint: EndpointInfo, setting: EndpointSwitch, value: Bool) -> JSONValue {
        let icon = endpoint.icon.present.flatMap { try? JSONValue(encoding: $0) }
        return .object([
            "name": endpoint.nameSource == .chosen ? .string(endpoint.label) : .null,
            "icon": icon ?? .null,
            setting.rawValue: .bool(value),
        ])
    }

    /// The installed CLIs, each with its accounts in the machine's order and what they read as now.
    static func agents(providers: [ProviderInfo], accounts: AccountsSnapshot?) -> [Agent] {
        let list = accounts.map(ProviderAccountList.init)
        let statuses = Dictionary(
            (accounts?.statuses ?? []).map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
        return providers.filter(\.installed).map { provider in
            let kind = provider.kind
            let entries = list?.accounts(of: kind) ?? []
            let agentName = provider.name
            return Agent(
                kind: kind, name: agentName,
                version: provider.version, chat: provider.capabilities.chat,
                models: provider.models.filter { !$0.legacy },
                defaultModel: provider.defaultModel,
                accounts: entries.map { entry in
                    let state = entry.enabled ? entry.state : "disabled"
                    return Account(
                        id: entry.id, name: entry.name(provider: agentName), state: state,
                        detail: detail(state: state, status: statuses[entry.id]))
                })
        }
    }

    /// What an account reads as in one line: its plan and email once signed in, else why it cannot run.
    static func detail(state: String?, status: AccountStatus?) -> String {
        detail(state: state, plan: status?.plan, email: status?.email, message: status?.message)
    }

    static func detail(state: String?, plan: String? = nil, email: String? = nil, message: String? = nil) -> String {
        switch state {
        case "ready":
            let parts = [plan, email].compactMap { $0 }
                .filter { !$0.isEmpty }
            return parts.isEmpty ? String(localized: "Logged in") : parts.joined(separator: " · ")
        case "signed-out": return String(localized: "Not logged in")
        case "disabled": return String(localized: "Off", comment: "An agent account that is turned off")
        case "checking", nil: return String(localized: "Checking")
        case "folder-missing": return String(localized: "Its folder is missing")
        case "not-found": return String(localized: "Not installed")
        default: return message ?? String(localized: "Unavailable")
        }
    }
}

/// The installed CLIs of a machine, each opening its accounts, then the defaults of the chats this phone starts, and
/// the switches and Computer Use of the machine itself. Accounts are only read here.
struct MachineAgentsPage: View {
    let session: SharedMachineSession
    @State private var model: MachineAgentsModel
    private let preferences = ChatPreferences.shared

    init(session: SharedMachineSession) {
        self.session = session
        _model = State(initialValue: MachineAgentsModel(client: session.rpc))
    }

    var body: some View {
        MobileForm {
            RemotePageStatus(state: model.state) { Task { await model.load() } }
            if !model.state.loading || !model.agents.isEmpty {
                installed
                defaults
                onThisMachine
            }
        }
        .navigationTitle("Agents")
        .navigationSubtitle(session.machine.name)
        .navigationBarTitleDisplayMode(.inline)
        .task {
            await RemotePageLifecycle.run(
                client: session.rpc, events: [.endpointChanged, .accountsChanged], load: model.load)
        }
    }

    @ViewBuilder private var installed: some View {
        Section {
            ForEach(model.agents) { agent in
                NavigationLink {
                    MachineAgentPage(session: session, model: model, agent: agent)
                } label: {
                    HStack(spacing: MobileSpacing.medium) {
                        ProviderMark(provider: agent.kind, size: MobileMetrics.statusGlyph)
                            .frame(width: MobileMetrics.statusColumn)
                            .accessibilityHidden(true)
                        VStack(alignment: .leading, spacing: 2) {
                            Text(agent.name)
                            Text(agentSubtitle(agent)).font(.caption).foregroundStyle(MobileStyle.muted).lineLimit(1)
                        }
                    }
                }
            }
            if model.agents.isEmpty {
                Text("No agent CLI on this machine.").foregroundStyle(MobileStyle.muted)
            }
        } header: {
            MobileSectionTitle("Installed")
        } footer: {
            Text("Add, rename, sign in and remove accounts in Ruimte on the Mac.")
        }
    }

    private func agentSubtitle(_ agent: MachineAgentsModel.Agent) -> String {
        var parts = [agent.version].compactMap { $0 }
        if agent.accounts.count == 1, let account = agent.accounts.first { parts.append(account.detail) }
        if agent.accounts.count > 1 { parts.append(String(localized: "\(agent.accounts.count) accounts")) }
        return parts.joined(separator: " · ")
    }

    @ViewBuilder private var defaults: some View {
        Section {
            Picker(
                "Permissions",
                selection: Binding(
                    get: { preferences.runtimeMode }, set: { preferences.rememberRuntimeMode($0) })
            ) {
                ForEach(ChatRuntimeMode.all, id: \.self) { mode in
                    Text(ChatRuntimeMode.label(mode)).tag(mode)
                }
            }
            .pickerStyle(.menu)
            ForEach(model.agents.filter { $0.chat && !$0.models.isEmpty }) { agent in
                modelPicker(agent)
            }
        } header: {
            MobileSectionTitle("Defaults")
        } footer: {
            Text("The chats this iPhone starts use these, on every machine.")
        }
    }

    private func modelPicker(_ agent: MachineAgentsModel.Agent) -> some View {
        Picker(
            "\(agent.name) model",
            selection: Binding(
                get: {
                    preferences.selections[agent.kind]?["model"]?.stringValue ?? agent.defaultModel
                        ?? agent.models.first?.slug ?? ""
                },
                set: { slug in
                    preferences.rememberSelection(
                        .object(["model": .string(slug), "options": .object([:])]), provider: agent.kind)
                })
        ) {
            ForEach(agent.models.map(\.slug), id: \.self) { slug in
                Text(ModelName.of(slug, in: agent.models)).tag(slug)
            }
        }
        .pickerStyle(.menu)
    }

    private func endpointBinding(_ setting: EndpointSwitch) -> Binding<Bool> {
        Binding(
            get: { model.endpoint?[keyPath: setting.keyPath] ?? false },
            set: { value in Task { await model.set(setting, value) } })
    }

    private var hasSwitches: Bool {
        EndpointSwitch.allCases.contains { model.endpoint?[keyPath: $0.keyPath] != nil }
    }

    @ViewBuilder private var onThisMachine: some View {
        if hasSwitches || model.computer != nil {
            Section {
                switches
                if let computer = model.computer {
                    LabeledContent {
                        Text(computerState(computer))
                    } label: {
                        Label(String(localized: "Computer Use"), lucideIcon: "mouse-pointer-2")
                    }
                }
            } header: {
                MobileSectionTitle("On this machine")
            } footer: {
                if model.computer != nil {
                    Text("Turn on Computer Use and let an agent into an app on the machine itself.")
                }
            }
        }
    }

    @ViewBuilder private var switches: some View {
        if model.endpoint?.resumeAtReset != nil {
            Toggle("Chats resume after a limit", isOn: endpointBinding(.resumeAtReset))
                .disabled(model.state.busy)
        }
        if model.endpoint?.agentsDeleteAnyView != nil {
            Toggle("Agents may delete any view or node", isOn: endpointBinding(.agentsDeleteAnyView))
                .disabled(model.state.busy)
        }
        if model.endpoint?.reachOpenProjects != nil {
            Toggle("Agents may reach all open projects", isOn: endpointBinding(.reachOpenProjects))
                .disabled(model.state.busy)
        }
        if model.endpoint?.visualReplies != nil {
            Toggle(isOn: endpointBinding(.visualReplies)) {
                Text("Visual replies")
                Text(
                    "Agents may show a chart, table or mockup above a reply. Off, they answer in text. Existing visuals stay."
                )
            }
            .disabled(model.state.busy)
        }
    }

    private func computerState(_ computer: JSONValue) -> String {
        guard computer["enabled"] == .bool(true) else {
            return String(localized: "Off", comment: "Computer Use is turned off")
        }
        if computer["running"] != .bool(true) { return String(localized: "On, not running") }
        if computer["accessibility"] == .bool(false) || computer["screenRecording"] == .bool(false) {
            return String(localized: "Needs permission")
        }
        return String(localized: "On", comment: "Computer Use is turned on")
    }
}
