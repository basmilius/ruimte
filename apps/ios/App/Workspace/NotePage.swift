import Observation
import SwiftUI

/// A note of a canvas being edited. It remembers the text it started from, so a version written meanwhile is never
/// replaced without a person's choice.
@MainActor @Observable final class NoteEdit {
    let workspace: MobileWorkspace
    let nodeID: String
    /// Nil while the note is only read.
    private(set) var draft: TextDraft?
    private(set) var saving = false
    /// The note changed since the edit started, and a person has to choose which version stays.
    var clashes = false
    @ObservationIgnored private let keeper: TextDraftKeeper

    init(workspace: MobileWorkspace, nodeID: String, keeper: TextDraftKeeper = TextDraftKeeper()) {
        self.workspace = workspace
        self.nodeID = nodeID
        self.keeper = keeper
    }

    var saved: String? { workspace.item(nodeID)?.body }

    var text: String {
        get { draft?.text ?? "" }
        set {
            draft?.text = newValue
            keeper.changed(unsaved)
        }
    }

    private var unsaved: TextDraft? { draft.flatMap { $0.text == $0.original ? nil : $0 } }

    /// Opens the edit this note was left with.
    func restore() async {
        let place = UnsavedWork.Place(
            machineID: workspace.session.machine.id, area: .note, key: "\(workspace.projectID)\u{0}\(nodeID)")
        let kept = await keeper.restore(place)
        guard draft == nil, let kept else { return }
        if kept.text == saved {
            keeper.keep(nil)
        } else {
            draft = kept
        }
    }

    func begin() {
        let text = saved ?? ""
        draft = TextDraft(text: text, original: text)
    }

    func cancel() {
        draft = nil
        keeper.keep(nil)
    }

    func leave() { keeper.keep(unsaved) }

    func save(replacing: Bool = false) async {
        guard let draft, !saving else { return }
        guard draft.text != draft.original else { return cancel() }
        if !replacing, let saved, saved != draft.original, saved != draft.text {
            clashes = true
            return
        }
        guard let canvas = workspace.views.first(where: { $0.list("nodes").contains { $0.stableID == nodeID } })
        else { return }
        saving = true
        defer { saving = false }
        let outcome = await workspace.updateView(canvas.stableID) { view in
            view.setting(
                "nodes",
                .array(
                    view.list("nodes").map {
                        $0.stableID == nodeID ? $0.setting("body", .string(draft.text)) : $0
                    }))
        }
        if outcome.isKept { cancel() }
    }
}

struct NotePage: View {
    /// What the note says until the project is open.
    let preview: String
    @State private var edit: NoteEdit
    @Environment(\.scenePhase) private var scenePhase

    init(workspace: MobileWorkspace, nodeID: String, preview: String) {
        self.preview = preview
        _edit = State(initialValue: NoteEdit(workspace: workspace, nodeID: nodeID))
    }

    private var shown: String { edit.saved ?? preview }

    var body: some View {
        Group {
            if edit.draft != nil {
                TextEditor(text: $edit.text).disabled(edit.saving).padding()
            } else {
                ScrollView {
                    Text((try? AttributedString(markdown: shown)) ?? AttributedString(shown)).frame(
                        maxWidth: .infinity, alignment: .leading
                    ).padding().textSelection(.enabled)
                }
            }
        }
        .toolbar {
            if edit.draft != nil {
                ToolbarItem(placement: .topBarTrailing) {
                    Button("Cancel") { edit.cancel() }.disabled(edit.saving)
                }
                ToolbarItem(placement: .topBarTrailing) {
                    Button("Save") { Task { await edit.save() } }.disabled(edit.saving)
                }
            } else {
                ToolbarItem(placement: .topBarTrailing) {
                    Button("Edit") { edit.begin() }.disabled(!edit.workspace.ready)
                }
            }
        }
        .alert("This note changed while you were editing", isPresented: $edit.clashes) {
            Button("Save my version", role: .destructive) { Task { await edit.save(replacing: true) } }
            Button("Use the other version") { edit.cancel() }
            Button("Keep editing", role: .cancel) {}
        } message: {
            Text("Saving your version replaces the other one.")
        }
        .task(id: edit.workspace.ready) {
            if edit.workspace.ready { await edit.restore() }
        }
        .onDisappear { edit.leave() }
        .onChange(of: scenePhase) { _, phase in
            if phase != .active { edit.leave() }
        }
    }
}
