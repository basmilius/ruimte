import Observation
import RuimtePulsar
import RuimteTransport
import SwiftUI

/// One launch in the editor, saved with the rest of the list against the rev it was read at. A save by a person
/// approves on this machine what it adds or changes, which the sheet says.
@MainActor @Observable final class LaunchEditorModel {
    let store: ProjectLaunches
    let draftID: String
    private(set) var drafts: [LaunchDraft]
    private(set) var baseRev: Int
    var root = ""
    var sub = ""
    private(set) var tried = false
    private(set) var busy = false
    private(set) var failure: String?
    private(set) var conflict = false

    init(store: ProjectLaunches, launchID: String?) {
        self.store = store
        let document = store.document ?? LaunchBook()
        var drafts = document.launches.map(LaunchEditing.draft(of:))
        let editing: String
        if let launchID, drafts.contains(where: { $0.id == launchID }) {
            editing = launchID
        } else {
            let fresh = LaunchEditing.newDraft(id: "new:\(UUID().uuidString)")
            drafts.append(fresh)
            editing = fresh.id
        }
        draftID = editing
        self.drafts = drafts
        baseRev = document.rev
        placeFolder()
    }

    var draft: LaunchDraft {
        get { drafts.first { $0.id == draftID } ?? LaunchEditing.newDraft(id: draftID) }
        set {
            guard let index = drafts.firstIndex(where: { $0.id == draftID }) else { return }
            drafts[index] = newValue
        }
    }

    var isNew: Bool { draft.fresh && !isGone }

    /// The launch was deleted elsewhere, which starting over finds out.
    var isGone: Bool { !drafts.contains { $0.id == draftID } }

    /// A root the checkouts no longer list still reads as itself until the person picks another.
    var roots: [String] {
        let known = LaunchEditing.folderRoots(store.repos)
        return known.contains(root) ? known : known + [root]
    }

    var candidates: [LaunchDraft] { drafts.filter { $0.kind != .group && $0.id != draftID } }

    var problem: (id: String, problem: LaunchDraftProblem)? { LaunchEditing.problem(drafts) }

    func moveFolder() {
        draft.cwd = LaunchEditing.joinFolder(root: root, sub: sub)
    }

    func toggle(member: String, on: Bool) {
        draft.members = on ? draft.members + [member] : draft.members.filter { $0 != member }
    }

    func addVariable() { draft.env.append(LaunchEditing.emptyRow(after: draft.env)) }

    func removeVariable(_ id: Int) { draft.env.removeAll { $0.id == id } }

    func save() async -> Bool {
        tried = true
        guard problem == nil, !busy else { return false }
        busy = true
        defer { busy = false }
        failure = nil
        conflict = false
        do {
            try await store.save(
                LaunchEditing.saved(drafts), baseRev: baseRev,
                imported: LaunchEditing.importedIDs(drafts, existing: store.document?.launches ?? []))
            return true
        } catch {
            conflict = error as? LaunchSaveFailure == .conflict
            failure = LaunchesText.reason(error)
        }
        return false
    }

    /// The latest the machine sent, with what this sheet edits laid over it again: a new launch stays new, and an
    /// existing one is read again as it stands now.
    func startOver() {
        let document = store.document ?? LaunchBook()
        var fresh = document.launches.map(LaunchEditing.draft(of:))
        if isNew { fresh.append(draft) }
        drafts = fresh
        baseRev = document.rev
        placeFolder()
        failure = nil
        conflict = false
        tried = false
    }

    private func placeFolder() {
        (root, sub) = LaunchEditing.splitFolder(draft.cwd, roots: LaunchEditing.folderRoots(store.repos))
    }
}

struct LaunchEditorSheet: View {
    @State private var model: LaunchEditorModel
    @Environment(\.dismiss) private var dismiss

    init(store: ProjectLaunches, launchID: String?) {
        _model = State(initialValue: LaunchEditorModel(store: store, launchID: launchID))
    }

    var body: some View {
        NavigationStack {
            MobileForm {
                if model.isGone {
                    ContentUnavailableView(String(localized: "This launch was removed"), lucideIcon: "rocket")
                } else {
                    form
                }
            }
            .navigationTitle(model.isNew ? "New launch" : "Edit launch")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                // Swiping the sheet away leaves the launch as it was, as the design has no Cancel.
                ToolbarItem(placement: .confirmationAction) {
                    Button("Done") {
                        if model.isGone {
                            dismiss()
                        } else {
                            Task { if await model.save() { dismiss() } }
                        }
                    }
                    .disabled(model.busy)
                }
            }
        }
    }

    @ViewBuilder private var form: some View {
        let shown = model.tried ? model.problem : nil
        if let failure = model.failure {
            Section {
                Label(failure, lucideIcon: "triangle-alert").foregroundStyle(MobileStyle.statusError)
                if model.conflict {
                    Button("Start over") { model.startOver() }
                }
            }
        }
        if let shown, shown.id != model.draftID {
            Section {
                Text(
                    "\(model.drafts.first { $0.id == shown.id }?.name ?? String(localized: "Another launch")): \(shown.problem.message)"
                )
                .foregroundStyle(MobileStyle.statusError)
            }
        }
        Section {
            Picker("Kind", selection: $model.draft.kind) {
                Text("Service").tag(LaunchConfigKind.service)
                Text("Task").tag(LaunchConfigKind.task)
                Text("Group").tag(LaunchConfigKind.group)
            }
            .pickerStyle(.segmented)
            .listRowBackground(Color.clear)
            .listRowInsets(EdgeInsets(top: 0, leading: MobileSpacing.small, bottom: 0, trailing: MobileSpacing.small))
        }
        Section {
            Self.field("Name") {
                TextField("Name", text: $model.draft.name)
            }
        } footer: {
            VStack(alignment: .leading, spacing: 4) {
                if let shown, shown.id == model.draftID, shown.problem == .name {
                    Text(shown.problem.message).foregroundStyle(MobileStyle.statusError)
                }
                Text(Self.kindHint(model.draft.kind))
            }
        }
        if model.draft.kind == .group {
            members(shown)
        } else {
            run(shown)
        }
        Section {
            Toggle(isOn: $model.draft.autostart) {
                VStack(alignment: .leading, spacing: 2) {
                    Text("Launch when the project opens")
                    Text("Once approved on this machine.").font(.caption).foregroundStyle(MobileStyle.muted)
                }
            }
            Toggle(isOn: $model.draft.shared) {
                VStack(alignment: .leading, spacing: 2) {
                    Text("Share with team")
                    Text(
                        "Shared launches are committed with the project. Keep secrets out of the environment above."
                    )
                    .font(.caption).foregroundStyle(MobileStyle.muted)
                }
            }
        } header: {
            MobileSectionTitle("When")
        } footer: {
            VStack(alignment: .leading, spacing: 4) {
                if model.draft.shared && model.draft.hasOverlay {
                    Text("This machine uses its own folder or variables for this launch. They stay as they are.")
                }
                Text("Saving a launch approves its command on this machine.")
            }
        }
    }

    @ViewBuilder private func members(_ shown: (id: String, problem: LaunchDraftProblem)?) -> some View {
        Section {
            if model.candidates.isEmpty {
                Text("Add a service or a task first.").foregroundStyle(MobileStyle.muted)
            }
            ForEach(model.candidates) { candidate in
                Toggle(
                    candidate.name.isEmpty ? String(localized: "Untitled") : candidate.name,
                    isOn: Binding(
                        get: { model.draft.members.contains(candidate.id) },
                        set: { model.toggle(member: candidate.id, on: $0) }))
            }
        } header: {
            MobileSectionTitle("Launches")
        } footer: {
            if let shown, shown.id == model.draftID, shown.problem == .members {
                Text(shown.problem.message).foregroundStyle(MobileStyle.statusError)
            }
        }
    }

    @ViewBuilder private func run(_ shown: (id: String, problem: LaunchDraftProblem)?) -> some View {
        Section {
            Picker("Directory", selection: $model.root) {
                ForEach(model.roots, id: \.self) { root in
                    Text(root.isEmpty ? String(localized: "Project folder") : root).tag(root)
                }
            }
            .onChange(of: model.root) { model.moveFolder() }
            Self.field("Subfolder") {
                TextField("Subfolder", text: $model.sub, prompt: Text(verbatim: "."))
                    .font(.callout.monospaced()).textInputAutocapitalization(.never).autocorrectionDisabled()
                    .onChange(of: model.sub) { model.moveFolder() }
            }
            Self.field("Command") {
                TextField("Command", text: $model.draft.command, axis: .vertical)
                    .font(.callout.monospaced()).textInputAutocapitalization(.never).autocorrectionDisabled()
                    .lineLimit(1...6)
            }
            if model.draft.kind == .service {
                Self.field("Address") {
                    TextField("Address", text: $model.draft.url, prompt: Text(verbatim: "localhost:8000"))
                        .font(.callout.monospaced()).textInputAutocapitalization(.never).autocorrectionDisabled()
                        .keyboardType(.URL)
                }
            }
        } footer: {
            if let shown, shown.id == model.draftID, shown.problem == .command {
                Text(shown.problem.message).foregroundStyle(MobileStyle.statusError)
            }
        }
        MobileSection("Environment") {
            ForEach($model.draft.env) { $row in
                HStack {
                    TextField("Name", text: $row.key).frame(maxWidth: 160)
                    TextField("Value", text: $row.value).multilineTextAlignment(.trailing)
                        .foregroundStyle(MobileStyle.muted)
                    Button(String(localized: "Remove \(row.key)"), lucideIcon: "x") { model.removeVariable(row.id) }
                        .labelStyle(.iconOnly).buttonStyle(.mobileIcon)
                }
                .font(.callout.monospaced()).textInputAutocapitalization(.never).autocorrectionDisabled()
            }
            Button(String(localized: "Add variable"), lucideIcon: "plus") { model.addVariable() }
        }
    }

    /// A row with its label on the left and what a person types on the right, as the design's form rows read.
    private static func field(_ title: LocalizedStringKey, @ViewBuilder content: () -> some View) -> some View {
        LabeledContent(title) {
            content().multilineTextAlignment(.trailing).foregroundStyle(MobileStyle.muted)
        }
    }

    private static func kindHint(_ kind: LaunchConfigKind) -> String {
        switch kind {
        case .task: String(localized: "Runs until done, like tests or a build.")
        case .group: String(localized: "Starts the checked launches together.")
        case .service:
            String(
                localized:
                    "Keeps running, like a web server. With an address, it counts as running once the port answers.")
        }
    }
}

/// What the machine found in the project, each with the command it becomes; nothing is saved until the import, which
/// approves none of them: the first run asks.
struct LaunchImportSheet: View {
    let store: ProjectLaunches
    @State private var offered: [LaunchSuggestion]?
    @State private var failed = false
    @State private var skipped: Set<String> = []
    @State private var share = false
    @State private var busy = false
    @State private var failure: String?
    @Environment(\.dismiss) private var dismiss

    private var picked: [LaunchSuggestion] {
        (offered ?? []).filter { $0.unsupported == nil && !skipped.contains($0.id) }
    }

    var body: some View {
        NavigationStack {
            MobileForm {
                Section {
                    Text(
                        "Ruimte saves nothing until you import. Before a launch first runs, this machine asks for your approval."
                    )
                    .font(.caption).foregroundStyle(MobileStyle.muted)
                    if let failure {
                        Label(failure, lucideIcon: "triangle-alert").foregroundStyle(MobileStyle.statusError)
                    }
                }
                if let offered {
                    if failed {
                        Text("Could not search the project.").foregroundStyle(MobileStyle.muted)
                    } else if offered.isEmpty {
                        Text("Nothing to import.").foregroundStyle(MobileStyle.muted)
                    } else {
                        Section {
                            ForEach(offered) { suggestion in suggestionRow(suggestion) }
                        }
                        Section {
                            Toggle("Share with team", isOn: $share)
                        }
                    }
                } else {
                    MobileLoadingRow(String(localized: "Looking for run configurations and scripts"))
                }
            }
            .navigationTitle("Import launches")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { CloseButton { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Import \(picked.count)") { Task { await importPicked() } }
                        .disabled(busy || picked.isEmpty)
                }
            }
            .task {
                let found = await store.detect()
                failed = found == nil
                offered = LaunchEditing.newSuggestions(found ?? [], existing: store.document?.launches ?? [])
            }
        }
    }

    private func suggestionRow(_ suggestion: LaunchSuggestion) -> some View {
        let launch = suggestion.launch
        return Toggle(
            isOn: Binding(
                get: { suggestion.unsupported == nil && !skipped.contains(suggestion.id) },
                set: { on in
                    if on { skipped.remove(suggestion.id) } else { skipped.insert(suggestion.id) }
                })
        ) {
            VStack(alignment: .leading, spacing: 2) {
                HStack(spacing: 6) {
                    Text(launch.name)
                    Text(LaunchEditing.source(suggestion)).font(.caption).foregroundStyle(MobileStyle.muted).lineLimit(
                        1)
                }
                if let command = launch.command {
                    Text((launch.cwd.map { "\($0) $ " } ?? "") + command).font(.caption.monospaced())
                        .foregroundStyle(MobileStyle.muted).lineLimit(2)
                }
                if let reason = suggestion.unsupported {
                    Text("Not supported: \(reason)").font(.caption).foregroundStyle(MobileStyle.muted)
                } else if suggestion.isPrivate {
                    Text("Stays on this machine. Its path is outside the project.").font(.caption)
                        .foregroundStyle(MobileStyle.muted)
                }
            }
        }
        .disabled(suggestion.unsupported != nil)
    }

    private func importPicked() async {
        guard let document = store.document else { return }
        busy = true
        defer { busy = false }
        failure = nil
        do {
            let imported = try LaunchEditing.imported(picked, share: share, existing: document.launches)
            try await store.save(
                document.launches.map(\.raw) + imported.map(\.entry), baseRev: document.rev,
                imported: imported.map(\.id))
            dismiss()
        } catch {
            failure = LaunchesText.reason(error)
        }
    }
}
