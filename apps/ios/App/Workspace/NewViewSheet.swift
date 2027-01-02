import RuimtePulsar
import RuimteTransport
import SwiftUI

/// What New view made, for the project's page to take up once the sheet is gone.
enum NewViewResult: Equatable {
    case view(String)
    /// A view that asks for what it shows, its address, before it opens.
    case ask(JSONValue)
    case heading(JSONValue)
    case file
}

/// The views New view makes, as the desktop makes them: named after what they are until a session or a person names
/// them.
enum NewViewFactory {
    static func base(_ kind: String) -> String {
        switch kind {
        case "canvas": "Canvas"
        case "chat": "AI Chat"
        case "subheader": "Section"
        default: kind.capitalized
        }
    }

    static func freeName(_ views: [JSONValue], base: String) -> String {
        freeName(taken: Set(views.compactMap { $0["name"]?.stringValue }), base: base)
    }

    static func freeName(taken: Set<String>, base: String) -> String {
        guard taken.contains(base) else { return base }
        var counter = 2
        while taken.contains("\(base) \(counter)") { counter += 1 }
        return "\(base) \(counter)"
    }

    /// The node of a chat that runs one CLI, on `account` where one is named, wherever that chat stands.
    static func chatNode(provider: String, account: String?) -> [String: JSONValue] {
        var node: [String: JSONValue] = ["provider": .string(provider), "providerFixed": .bool(true)]
        if let account { node["account"] = .string(account) }
        return node
    }

    /// A new view of `kind`. A chat with `agent` runs that CLI and is named after it, on `account` where one is named.
    static func view(
        kind: String, agent: (kind: String, name: String)? = nil, account: String? = nil, existing: [JSONValue] = []
    ) -> JSONValue {
        var item: [String: JSONValue] = ["id": .string(kind + "-" + UUID().uuidString), "kind": .string(kind)]
        switch kind {
        case "separator": break
        case "chat":
            item["name"] = .string(agent?.name ?? freeName(existing, base: base(kind)))
            item["node"] = .object(agent.map { chatNode(provider: $0.kind, account: account) } ?? [:])
        case "terminal":
            item["name"] = .string(freeName(existing, base: base(kind)))
            item["node"] = .object([:])
        case "canvas":
            item["name"] = .string(freeName(existing, base: base(kind)))
            for key in ["nodes", "texts", "edges", "layouts"] { item[key] = .array([]) }
        case "browser":
            item["name"] = .string(freeName(existing, base: base(kind)))
            item["url"] = .string("")
        default:
            item["name"] = .string(freeName(existing, base: base(kind)))
        }
        return .object(item)
    }

    static func result(for item: JSONValue) -> NewViewResult? {
        switch item.text("kind") {
        case "separator": nil
        case "subheader": .heading(item)
        case "browser": .ask(item)
        default: .view(item.stableID)
        }
    }
}

/// New view as tiles of its kinds, one name field and one button, which makes the view and opens it. A browser asks
/// for its address once it is made, a subheader without a name for its words; a file view starts from a file picked
/// in the project's files. A chat or design asks for the account first when its agent has more than one that can start.
struct NewViewSheet: View {
    let workspace: MobileWorkspace
    let made: (NewViewResult) -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var catalog: NewChatModel
    @State private var saving = false
    @State private var kind = "chat"
    @State private var name = ""
    @State private var agentKind: String?
    @State private var choosingAccount = false

    init(workspace: MobileWorkspace, made: @escaping (NewViewResult) -> Void) {
        self.workspace = workspace
        self.made = made
        _catalog = State(initialValue: NewChatModel(client: workspace.client, machineID: workspace.session.machine.id))
    }

    /// A design keeps its pages in the project folder, and a machine before designs would not know its folder.
    private var designOffered: Bool {
        !workspace.isScratch && workspace.client.machineAnswers(.artifactSaveFolder) && catalog.agents?.isEmpty == false
    }

    /// The desktop's kinds in the design's order, with a file and a separator after them.
    private var kinds: [String] {
        ["chat", "canvas", "terminal", "drawing", "diagram"] + (designOffered ? ["design"] : [])
            + ["browser", "file", "subheader", "separator"]
    }

    /// A kind an agent runs, which asks which one.
    private var needsAgent: Bool { kind == "chat" || kind == "design" }
    /// A file starts from one picked in the project's files and a separator has no words, so neither takes a name.
    private var takesName: Bool { kind != "file" && kind != "separator" }
    private var agent: ProviderInfo? {
        catalog.agents?.first { $0.kind == agentKind } ?? catalog.agents?.first
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 10) {
                    LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 8), count: 3), spacing: 8) {
                        ForEach(kinds, id: \.self) { tileKind in
                            ProjectKindTile(kind: tileKind, picked: kind == tileKind, minHeight: 80) { kind = tileKind }
                                .font(.subheadline)
                                .accessibilityIdentifier("newView.\(tileKind)")
                        }
                    }
                    if needsAgent {
                        ChatAgentRow(
                            agents: catalog.agents, agent: agent, machine: workspace.session.machine.name,
                            selection: $agentKind
                        )
                        .accessibilityIdentifier("newView.agent")
                    }
                    if takesName {
                        TextField(
                            String(localized: "\(ProjectKinds.label(kind)) name"), text: $name
                        )
                        .submitLabel(.done)
                        .onSubmit(add)
                        .padding(.horizontal, 14)
                        .frame(minHeight: 48)
                        .background(MobileStyle.fill, in: .rect(cornerRadius: 14))
                    }
                    Button(String(localized: "Add to \(workspace.title)"), action: add)
                        .buttonStyle(MobileCapsuleButtonStyle(prominent: true, size: .large))
                        .disabled(needsAgent && agent == nil)
                        .accessibilityIdentifier("newView.add")
                    if let problem = catalog.problem ?? workspace.problem {
                        Text(problem).font(.footnote).foregroundStyle(MobileStyle.statusError)
                    }
                }
                .padding(.horizontal, 16).padding(.bottom, 24)
            }
            .disabled(saving || !workspace.ready)
            .modifier(MobilePageSurface())
            .navigationTitle("New view")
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
                    start: { start(agent) }, close: { choosingAccount = false })
            }
        }
    }

    private func add() {
        switch kind {
        case "file": pickFile()
        case "design", "chat":
            guard let agent else { return }
            if catalog.needsAccountChoice(provider: agent.kind, project: workspace.document) {
                choosingAccount = true
            } else {
                start(agent)
            }
        default: create(kind)
        }
    }

    /// A chat or design on the account picked, else the one Automatic names; a known refusal leaves no view behind.
    private func start(_ agent: ProviderInfo) {
        saving = true
        Task {
            defer { saving = false }
            let account: String?
            do {
                account = try await catalog.prepare(provider: agent.kind, project: workspace.document)
            } catch {
                catalog.problem = error.localizedDescription
                return
            }
            catalog.problem = nil
            choosingAccount = false
            if kind == "design" {
                await createDesign(agent, account: account)
            } else {
                await create("chat", agent: agent, account: account)
            }
        }
    }

    private func create(_ kind: String) {
        saving = true
        Task {
            defer { saving = false }
            await create(kind, agent: nil, account: nil)
        }
    }

    private func create(_ kind: String, agent: ProviderInfo?, account: String?) async {
        let typed = name.trimmingCharacters(in: .whitespacesAndNewlines)
        var item = NewViewFactory.view(
            kind: kind, agent: agent.map { ($0.kind, $0.name) }, account: account, existing: workspace.views)
        if !typed.isEmpty {
            item = item.setting("name", .string(typed)).setting("titleSource", .string("user"))
        }
        let outcome = await workspace.edit { $0.setting("views", .array($0.list("views") + [item])) }
        guard outcome.isKept else { return }
        if kind == "chat", outcome == .saved { AppUsage.count(.chatStarted) }
        // A subheader named here is done; one without words asks for them as before.
        if outcome.opens(kind), let result = NewViewFactory.result(for: item), !(kind == "subheader" && !typed.isEmpty)
        {
            made(result)
        }
        dismiss()
    }

    /// A design named "Design" until that is taken, keeping its pages in a folder no other design has, on disk or in
    /// the project, so a new design never opens on another's files.
    private func createDesign(_ agent: ProviderInfo, account: String?) async {
        // Read before the document, since the list may change while the disk answers.
        var onDisk: [String] = []
        for folder in DesignFiles.folders {
            let listed = try? await workspace.client.request(
                .fsList,
                payload: .object([
                    "path": .string(workspace.folder + "/" + folder), "depth": .number(1), "hidden": .bool(true),
                ])
            ).decoded(as: FsListResult.self)
            onDisk += (listed?.entries ?? []).filter { $0.kind == .directory }.map(\.name)
        }
        let typed = name.trimmingCharacters(in: .whitespacesAndNewlines)
        let title = typed.isEmpty ? DesignFiles.freeName(workspace.views) : typed
        let item = DesignFiles.view(
            agent: agent.kind, name: title,
            path: DesignFiles.freeFolder(workspace.views, name: title, onDisk: onDisk), account: account)
        let outcome = await workspace.edit { $0.setting("views", .array($0.list("views") + [item])) }
        guard outcome.isKept else { return }
        if outcome.opens("design") {
            AppUsage.count(.chatStarted)
            made(.view(item.stableID))
        }
        dismiss()
    }

    private func pickFile() {
        made(.file)
        dismiss()
    }
}

/// One kind a sheet offers, as a tile that wears a border while it is the picked one.
struct ProjectKindTile: View {
    let kind: String
    let picked: Bool
    let minHeight: CGFloat
    let pick: () -> Void

    var body: some View {
        Button(action: pick) {
            VStack(spacing: 8) {
                LucideIcon(name: WorkspaceViewIcon.name(kind: kind, chosen: nil), size: 20)
                Text(ProjectKinds.label(kind))
            }
            .foregroundStyle(MobileStyle.text)
            .frame(maxWidth: .infinity, minHeight: minHeight)
            .background(picked ? MobileStyle.text.opacity(0.14) : MobileStyle.fill, in: .rect(cornerRadius: 16))
            .overlay {
                if picked { RoundedRectangle(cornerRadius: 16).strokeBorder(MobileStyle.text, lineWidth: 2) }
            }
            .contentShape(.rect(cornerRadius: 16))
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(picked ? .isSelected : [])
    }
}

/// Which agent a chat or design runs, as a row that opens the machine's agents.
struct ChatAgentRow: View {
    /// Nil until the machine named them.
    let agents: [ProviderInfo]?
    let agent: ProviderInfo?
    let machine: String
    @Binding var selection: String?
    /// The name of a last choice that picks no agent, tagged with an empty kind; nil offers none.
    var withoutAgent: String?

    var body: some View {
        if let agents, agents.isEmpty {
            Text("No chat agent is installed on \(machine).")
                .font(.footnote).foregroundStyle(MobileStyle.muted)
        } else if let agents {
            Menu {
                Picker(String(localized: "Chat with"), selection: $selection) {
                    ForEach(agents, id: \.kind) { agent in
                        Text(agent.name).tag(Optional(agent.kind))
                    }
                    if let withoutAgent { Text(withoutAgent).tag(Optional("")) }
                }
            } label: {
                HStack(spacing: 10) {
                    Text("Chat with").foregroundStyle(MobileStyle.text)
                    Spacer(minLength: 8)
                    if let agent { ProviderMark(provider: agent.kind, size: 16) }
                    Text(verbatim: agent?.name ?? withoutAgent ?? "").foregroundStyle(MobileStyle.muted)
                    Image(lucide: "chevrons-up-down", size: 14).foregroundStyle(MobileStyle.muted)
                }
                .font(.callout)
                .padding(.horizontal, 14)
                .frame(minHeight: 48)
                .background(MobileStyle.fill, in: .rect(cornerRadius: 14))
            }
        } else {
            MobileLoadingRow(String(localized: "Finding the agents on this machine"))
                .frame(maxWidth: .infinity, minHeight: 48)
        }
    }
}
