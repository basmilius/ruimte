import Observation
import RuimtePulsar
import RuimteTransport
import SwiftUI

/// The agents of every machine that answered, for the models a new chat may start with.
@MainActor @Observable final class NewChatsModel {
    private var providers: [String: [ProviderInfo]] = [:]

    func load(machineID: String, client: any MachineRequesting) async {
        // A machine that cannot say leaves the agents of the others; the page says so while none answered.
        guard let list = try? await AgentCatalog.load(client) else { return }
        providers[machineID] = list
    }

    func agents(machineIDs: [String]) -> [MachineAgentsModel.Agent] {
        Self.merged(machineIDs.compactMap { providers[$0] })
    }

    /// Every agent that chats once, with the models of all machines: a machine on an older version may lack some.
    static func merged(_ lists: [[ProviderInfo]]) -> [MachineAgentsModel.Agent] {
        var agents: [MachineAgentsModel.Agent] = []
        for agent in lists.flatMap({ MachineAgentsModel.agents(providers: $0, accounts: nil) })
        where agent.chat && !agent.models.isEmpty {
            guard let index = agents.firstIndex(where: { $0.kind == agent.kind }) else {
                agents.append(agent)
                continue
            }
            let known = Set(agents[index].models.map(\.slug))
            agents[index].models += agent.models.filter { !known.contains($0.slug) }
        }
        return agents
    }
}

/// How the chats this device starts begin, on every machine: their permissions and the model per agent.
struct NewChatsPage: View {
    let runtime: AppRuntime
    @State private var model = NewChatsModel()
    private let preferences = ChatPreferences.shared

    var body: some View {
        let agents = model.agents(machineIDs: runtime.machines.map(\.id))
        PageList {
            PageGap()
            PageGroup {
                SettingMenu(
                    title: String(localized: "Permissions"), options: ChatRuntimeMode.all,
                    label: ChatRuntimeMode.label,
                    selection: Binding(
                        get: { preferences.runtimeMode }, set: { preferences.rememberRuntimeMode($0) }))
            }
            PageGroup(String(localized: "Model")) {
                ForEach(agents) { modelMenu($0) }
                if agents.isEmpty {
                    PageNote(text: String(localized: "Models show once one of your machines answers."))
                }
            }
            PageNote(text: String(localized: "The chats this iPhone starts use these, on every machine."))
        }
        .background {
            ForEach(runtime.machines, id: \.id) { machine in
                NewChatsReader(session: runtime.session(for: machine), model: model)
            }
        }
        .navigationTitle("New chats")
        .navigationBarTitleDisplayMode(.inline)
    }

    private func modelMenu(_ agent: MachineAgentsModel.Agent) -> some View {
        SettingMenu(
            title: agent.name, options: agent.models.map(\.slug), label: { ModelName.of($0, in: agent.models) },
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
            ProviderMark(provider: agent.kind, size: MobileMetrics.statusGlyph)
                .frame(width: MobileMetrics.statusColumn)
                .accessibilityHidden(true)
        }
    }
}

/// Holds the link to one machine while the page shows, and reads its agents on every new one.
private struct NewChatsReader: View {
    let session: SharedMachineSession
    let model: NewChatsModel
    @State private var lease: MachineNavigationLease?

    var body: some View {
        Color.clear
            .task { if lease == nil { lease = MachineNavigationLease(session) } }
            .task(id: session.generation) {
                guard session.connected else { return }
                await model.load(machineID: session.machine.id, client: session.rpc)
            }
    }
}
