import RuimtePulsar
import RuimteTransport
import SwiftUI

/// Forks a chat after a turn with the same choices as the desktop dialog.
struct ChatForkSheet: View {
    let model: ChatModel
    let turnID: String
    let originalTitle: String
    /// Whether the chat is a node or a view in the project; nil where this screen does not know the project.
    let origin: ChatForkShape?
    let forked: (String) -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var title = ""
    @State private var shape: ChatForkShape = .node
    /// Nil while the machine is asked; a machine that cannot say offers no worktree.
    @State private var folder: JSONValue?
    @State private var folderProblem: String?
    @State private var inWorktree = true
    @State private var branch: String?
    @State private var filesAfterTurn = true
    @State private var provider: String?
    @State private var modelSlug: String?
    @State private var busy = false
    @State private var failure: String?

    private var info: ChatInfo? { model.presentation.info }
    private var point: ChatForkPoint? {
        ChatForking.point(
            items: model.presentation.values, turnID: turnID, counted: model.history.cursor == nil)
    }
    private var refusal: String? { model.presentation.forkRefusal(turnID: turnID) }
    private var shapes: [ChatForkShape] { ChatForking.shapes(origin: origin) }
    private var repository: Bool { folder?["repository"]?.boolValue == true }
    private var worktree: Bool { repository && inWorktree }
    private var branchName: String { branch ?? folder?["branch"]?.stringValue ?? "" }
    private var branchProblem: String? {
        worktree
            ? ChatForking.branchRefusal(
                branchName, taken: folder?.list("branches").compactMap(\.stringValue) ?? []) : nil
    }
    private var canRestoreFiles: Bool { folder?["filesAfterTurn"]?.boolValue == true }
    private var originalProvider: String { info?.provider ?? "" }
    private var chosenProvider: String { provider ?? originalProvider }
    private var pickable: [ProviderInfo] {
        model.providers.filter { ChatForking.canFork($0) && $0.installed && $0.capabilities.chat }
    }
    private func models(of kind: String) -> [ProviderModel] {
        pickable.first { $0.kind == kind }?.models ?? []
    }
    private var chosenModel: String { modelSlug ?? info?.selection.model ?? "" }
    private var ready: Bool {
        refusal == nil && point != nil && folder != nil && branchProblem == nil
            && !title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    var body: some View {
        NavigationStack {
            PageList {
                PageGroup {
                    PageRow(title: String(localized: "From")) {
                        EmptyView()
                    } trailing: {
                        Text(verbatim: point?.turn ?? String(localized: "Not in the conversation"))
                    }
                    PageRow(title: String(localized: "Name")) {
                        EmptyView()
                    } trailing: {
                        TextField("Name", text: $title)
                            .multilineTextAlignment(.trailing)
                            .onChange(of: title) { _, value in
                                if value.count > ChatForking.titleMax {
                                    title = String(value.prefix(ChatForking.titleMax))
                                }
                            }
                            .accessibilityIdentifier("fork.title")
                    }
                    if shapes.count > 1 {
                        pickerRow(String(localized: "Fork into"), value: shape.label) {
                            Picker("Fork into", selection: $shape) {
                                ForEach(shapes) { Text($0.label).tag($0) }
                            }
                        }
                    }
                    if !pickable.isEmpty {
                        cliRows
                    }
                    folderRows
                }
                PageNote(text: notes)
                if let folderProblem {
                    SessionErrorBanner(message: folderProblem) { Task { await askFolder() } }.pageListLoose()
                }
                if let refusal {
                    PageNote(text: refusal + ".")
                }
                if let failure {
                    PageNote(text: failure).foregroundStyle(MobileStyle.statusError)
                }
                Button {
                    Task { await submit() }
                } label: {
                    if busy {
                        MobileLoadingRow(String(localized: "Forking"))
                    } else {
                        Text("Fork")
                    }
                }
                .buttonStyle(MobileCapsuleButtonStyle(prominent: true, size: .large))
                .disabled(!ready || busy)
                .padding(.horizontal, MobileSpacing.medium)
                .padding(.vertical, MobileSpacing.small)
                .pageListLoose()
                .accessibilityIdentifier("fork.submit")
            }
            .navigationTitle("Fork conversation")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) { CloseButton { dismiss() } }
            }
            .interactiveDismissDisabled(busy)
        }
        .onAppear {
            guard title.isEmpty else { return }
            title = String(
                String(localized: "\(originalTitle) (fork)", comment: "The title a fork starts with").prefix(
                    ChatForking.titleMax))
            shape = shapes.first ?? .node
        }
        .task { await askFolder() }
    }

    @ViewBuilder private var cliRows: some View {
        pickerRow(
            String(localized: "Continue with"), value: pickable.first { $0.kind == chosenProvider }?.name ?? ""
        ) {
            Picker(
                "Continue with",
                selection: Binding(
                    get: { chosenProvider },
                    set: { kind in
                        provider = kind
                        modelSlug = defaultModel(for: kind)
                    })
            ) {
                ForEach(pickable, id: \.kind) { entry in
                    Text(entry.name).tag(entry.kind)
                }
            }
        }
        let options = models(of: chosenProvider)
        if !options.isEmpty {
            pickerRow(String(localized: "Model"), value: options.first { $0.slug == chosenModel }?.name ?? "") {
                Picker("Model", selection: Binding(get: { chosenModel }, set: { modelSlug = $0 })) {
                    ForEach(options, id: \.slug) { option in
                        Text(option.name).tag(option.slug)
                    }
                }
            }
        }
    }

    @ViewBuilder private var folderRows: some View {
        if folder == nil {
            MobileLoadingRow(String(localized: "Looking at the folder…"))
                .padding(.horizontal, PageMetrics.margin)
                .frame(maxWidth: .infinity, minHeight: PageMetrics.compactRow, alignment: .leading)
        } else if repository {
            toggleRow(String(localized: "Own worktree"), isOn: $inWorktree)
            if inWorktree {
                PageRow(title: String(localized: "Branch"), subtitle: branchProblem) {
                    EmptyView()
                } trailing: {
                    TextField("Branch", text: Binding(get: { branchName }, set: { branch = $0 }))
                        .font(.subheadline.monospaced())
                        .multilineTextAlignment(.trailing)
                        .textInputAutocapitalization(.never).autocorrectionDisabled()
                        .accessibilityIdentifier("fork.branch")
                }
                toggleRow(
                    point?.last ?? true
                        ? String(localized: "Take uncommitted files along")
                        : String(localized: "Undo the work after this turn"),
                    isOn: Binding(get: { filesAfterTurn && canRestoreFiles }, set: { filesAfterTurn = $0 })
                )
                .disabled(!canRestoreFiles)
            }
        }
    }

    /// What the fork does with its place and its files, as the desktop dialog says it under its fields.
    private var notes: String {
        let place =
            shape == .view
            ? origin == .node
                ? String(
                    localized:
                        "A new chat view continues from there, right after its canvas. Ruimte sends nothing until you write the first message."
                )
                : String(
                    localized:
                        "A new chat view continues from there, right after the original. Ruimte sends nothing until you write the first message."
                )
            : String(
                localized:
                    "A new chat node continues from there, beside the original. Ruimte sends nothing until you write the first message."
            )
        var lines = [place]
        if chosenProvider != originalProvider && !pickable.isEmpty {
            lines.append(
                String(
                    localized:
                        "The new agent gets the last part of the conversation as text. It can read the rest in the original."
                ))
        }
        if folder != nil {
            lines.append(folderNote)
        }
        return lines.filter { !$0.isEmpty }.joined(separator: " ")
    }

    private var folderNote: String {
        if folderProblem != nil {
            let place = String(localized: "Could not read the folder, so the fork works in the same folder.")
            let files = String(
                localized: "The files stay as they are now. The agent knows they changed after this turn.")
            return point?.last == false ? "\(place) \(files)" : place
        }
        if !repository {
            return point?.last == false
                ? String(
                    localized:
                        "Not a git repository, so the fork works in the same folder. The files stay as they are now. The agent knows they changed after this turn."
                )
                : String(localized: "Not a git repository, so the fork works in the same folder.")
        }
        if !inWorktree {
            return point?.last == false
                ? String(localized: "The files stay as they are now. The agent knows they changed after this turn.")
                : ""
        }
        if !canRestoreFiles {
            return String(
                localized:
                    "The files of this turn are no longer in the repository, so the worktree starts from the latest commit."
            )
        }
        return filesAfterTurn
            ? String(
                localized:
                    "The worktree starts from the files as they were after this turn. The original keeps its own.")
            : String(localized: "The worktree starts from the latest commit, without uncommitted work.")
    }

    private func toggleRow(_ title: String, isOn: Binding<Bool>) -> some View {
        PageRow(title: title) {
            EmptyView()
        } trailing: {
            Toggle(title, isOn: isOn).labelsHidden()
        }
    }

    /// A row whose value opens a menu of choices, as the design's rows with a value and a chevron.
    private func pickerRow(_ title: String, value: String, @ViewBuilder picker: () -> some View) -> some View {
        Menu {
            picker()
        } label: {
            PageRow(title: title) {
                EmptyView()
            } trailing: {
                PageValue(value: value)
            }
        }
        .buttonStyle(.plain)
    }

    /// The newest pick for a CLI when that model is still offered, else what the machine calls its default.
    private func defaultModel(for kind: String) -> String? {
        let offered = models(of: kind).map(\.slug)
        if kind == originalProvider, let current = info?.selection.model { return current }
        if let remembered = ChatPreferences.shared.selections[kind]?["model"]?.stringValue,
            offered.contains(remembered)
        {
            return remembered
        }
        return pickable.first { $0.kind == kind }?.defaultModel ?? offered.first
    }

    private func selection(provider kind: String, model slug: String) -> JSONValue {
        if kind == originalProvider, info?.selection.model == slug {
            return model.selection
        }
        if let remembered = ChatPreferences.shared.selections[kind], remembered["model"]?.stringValue == slug {
            return remembered
        }
        return .object(["model": .string(slug), "options": .object([:])])
    }

    private func askFolder() async {
        folder = nil
        folderProblem = nil
        do {
            folder = try await model.client.request(
                .chatForkInfo, payload: .object(["chatId": .string(model.chatID), "turnId": .string(turnID)]))
        } catch is CancellationError {
        } catch {
            folderProblem = error.localizedDescription
            folder = .object(["repository": .bool(false), "branches": .array([]), "filesAfterTurn": .bool(false)])
        }
    }

    private func submit() async {
        guard ready, !busy else { return }
        busy = true
        failure = nil
        defer { busy = false }
        let original = (provider: originalProvider, selection: model.selection)
        let chosen = (
            provider: chosenProvider,
            selection: chosenModel.isEmpty ? JSONValue.null : selection(provider: chosenProvider, model: chosenModel)
        )
        let payload = ChatForking.payload(
            chatID: model.chatID, turnID: turnID, title: title, shape: shapes.isEmpty ? nil : shape, origin: origin,
            worktree: worktree ? (branchName, filesAfterTurn && canRestoreFiles) : nil,
            original: original, chosen: chosen)
        do {
            let result = try await model.client.request(.chatFork, payload: payload)
            dismiss()
            forked(result.text("nodeId"))
        } catch {
            failure = error.localizedDescription
        }
    }
}
