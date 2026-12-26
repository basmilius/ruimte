import RuimtePulsar
import RuimteTransport
import SwiftUI

/// Adding to a canvas as tiles of the kinds of node, with what a kind needs under them and one button. The node lands
/// in the middle of what the canvas shows and comes back selected.
struct CanvasAddSheet: View {
    let workspace: MobileWorkspace
    let viewID: String
    /// The middle of what the canvas shows, in canvas coordinates; nil lands it beside the nodes.
    let center: CGPoint?
    let added: (String) -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var kind: String
    @State private var name = ""
    @State private var detail = ""
    @State private var catalog: NewChatModel
    @State private var agentKind: String?
    @State private var choosingAccount = false
    @State private var saving = false

    init(
        workspace: MobileWorkspace, viewID: String, kind: String = "chat", center: CGPoint?,
        added: @escaping (String) -> Void
    ) {
        self.workspace = workspace
        self.viewID = viewID
        self.center = center
        self.added = added
        _kind = State(initialValue: kind)
        _catalog = State(initialValue: NewChatModel(client: workspace.client, machineID: workspace.session.machine.id))
    }

    /// A chat whose model is chosen in the chat itself runs no agent picked here.
    private var choosesInChat: Bool { agentKind == "" }
    private var agent: ProviderInfo? {
        choosesInChat ? nil : catalog.agents?.first { $0.kind == agentKind } ?? catalog.agents?.first
    }
    private var canvasName: String { workspace.view(viewID).text("name", fallback: String(localized: "Canvas")) }
    private var needsDetail: Bool { (kind == "browser" || kind == "file") && detail.isEmpty }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 10) {
                    LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 8), count: 4), spacing: 8) {
                        ForEach(ProjectKinds.addNode, id: \.self) { tileKind in
                            ProjectKindTile(kind: tileKind, picked: kind == tileKind, minHeight: 72) {
                                kind = tileKind
                                detail = ""
                            }
                            .font(.footnote).lineLimit(1).minimumScaleFactor(0.8)
                            .accessibilityIdentifier("canvasAdd.\(tileKind)")
                        }
                    }
                    if kind == "chat" {
                        ChatAgentRow(
                            agents: catalog.agents, agent: agent, machine: workspace.session.machine.name,
                            selection: $agentKind, withoutAgent: String(localized: "Choose a model in the chat"))
                    }
                    field(String(localized: "\(ProjectKinds.label(kind)) name"), text: $name)
                    switch kind {
                    case "browser":
                        field("https://", text: $detail).keyboardType(.URL)
                    case "file":
                        field(String(localized: "Path on the machine"), text: $detail)
                    case "note":
                        TextField(String(localized: "Note"), text: $detail, axis: .vertical)
                            .lineLimit(3...8)
                            .padding(14)
                            .background(MobileStyle.fill, in: .rect(cornerRadius: 14))
                    default:
                        EmptyView()
                    }
                    Button(String(localized: "Add to \(canvasName)"), action: add)
                        .buttonStyle(MobileCapsuleButtonStyle(prominent: true, size: .large))
                        .disabled(
                            saving || !workspace.session.connected || needsDetail
                                || (kind == "chat" && agent == nil && !choosesInChat)
                        )
                        .accessibilityIdentifier("canvasAdd.add")
                    if let problem = catalog.problem ?? workspace.problem {
                        Text(problem).font(.footnote).foregroundStyle(MobileStyle.statusError)
                    }
                }
                .padding(.horizontal, 16).padding(.bottom, 24)
            }
            .disabled(saving)
            .modifier(MobilePageSurface())
            .navigationTitle(String(localized: "Add to \(canvasName)"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) { CloseButton { dismiss() } }
            }
        }
        .presentationDetents([.medium, .large])
        .task {
            await RemotePageLifecycle.run(client: workspace.client, events: [.accountsChanged], load: catalog.load)
        }
        .mobileSheet(isPresented: $choosingAccount) {
            if let agent {
                NewChatAccountSheet(
                    model: catalog, provider: agent.kind, project: workspace.document,
                    connected: workspace.session.connected, starting: saving,
                    start: { insert(chat: agent.kind) }, close: { choosingAccount = false })
            }
        }
    }

    private func field(_ prompt: String, text: Binding<String>) -> some View {
        TextField(prompt, text: text)
            .textInputAutocapitalization(.never).autocorrectionDisabled()
            .submitLabel(.done)
            .padding(.horizontal, 14)
            .frame(minHeight: 48)
            .background(MobileStyle.fill, in: .rect(cornerRadius: 14))
    }

    private func add() {
        switch kind {
        case "chat":
            guard let agent else {
                if choosesInChat { insert() }
                return
            }
            if catalog.needsAccountChoice(provider: agent.kind, project: workspace.document) {
                choosingAccount = true
            } else {
                insert(chat: agent.kind)
            }
        case "group":
            insert(["memberIds": .array([]), "membersListed": .bool(true)])
        case "note":
            insert(["body": .string(detail)])
        case "browser":
            insert(["url": .string(detail)])
        case "file":
            insert(["path": .string(detail)])
        default:
            insert()
        }
    }

    private func insert(chat provider: String) {
        saving = true
        Task {
            defer { saving = false }
            do {
                let account = try await catalog.prepare(provider: provider, project: workspace.document)
                catalog.problem = nil
                choosingAccount = false
                let outcome = await place(
                    NewViewFactory.chatNode(provider: provider, account: account),
                    title: AgentDirectory.shared.name(provider))
                if outcome == .saved { AppUsage.count(.chatStarted) }
            } catch {
                catalog.problem = error.localizedDescription
            }
        }
    }

    private func insert(_ extra: [String: JSONValue] = [:]) {
        saving = true
        Task {
            defer { saving = false }
            await place(extra, title: ProjectKinds.label(kind))
        }
    }

    @discardableResult private func place(_ extra: [String: JSONValue], title: String) async -> EditOutcome {
        let typed = name.trimmingCharacters(in: .whitespacesAndNewlines)
        let id = kind + "-" + UUID().uuidString
        var fields = extra
        fields["id"] = .string(id)
        let outcome = await workspace.updateView(viewID) { [kind, center] view in
            let node = newCanvasNode(
                kind: kind, title: typed.isEmpty ? title : typed, named: !typed.isEmpty, after: view.list("nodes"),
                extra: fields, center: center)
            return view.setting("nodes", .array(view.list("nodes") + [node]))
        }
        // The node only stands on the canvas now; its session starts once a person opens it.
        if outcome.isKept {
            added(id)
            dismiss()
        }
        return outcome
    }
}
