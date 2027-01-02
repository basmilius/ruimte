import RuimtePulsar
import RuimteTransport
import SwiftUI

/// What a patch needs to take comments: the review they belong to and the file, as the diff names it.
struct PatchCommenting: Equatable {
    let review: DiffReviews.Key
    let path: String
}

/// A comment under the lines it is about, with what became of those lines and the ways to change or drop it.
struct DiffCommentCard: View {
    let review: DiffReviews.Key
    let comment: DiffComment
    let startLine: Int
    let standing: DiffCommentRules.Standing
    @State private var removing = false

    var body: some View {
        VStack(alignment: .leading, spacing: MobileSpacing.small) {
            Text(verbatim: comment.label(startLine: startLine)).font(.caption.monospaced())
                .foregroundStyle(MobileStyle.muted)
            Text(verbatim: comment.text).font(.subheadline).foregroundStyle(MobileStyle.text)
                .fixedSize(horizontal: false, vertical: true)
            if let note {
                Label(note, lucideIcon: "rotate-ccw-clock", iconSize: 14).font(.caption)
                    .foregroundStyle(standing == .changed ? MobileStyle.statusNeedsYou : MobileStyle.muted)
            }
            HStack(spacing: MobileSpacing.small) {
                Button("Edit") { DiffReviews.shared.edit(review, comment) }
                Button("Remove", role: .destructive) { removing = true }
            }
            .buttonStyle(.mobileCapsuleSmall)
        }
        .padding(MobileSpacing.medium)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(MobileStyle.panel, in: RoundedRectangle(cornerRadius: 14))
        .overlay { RoundedRectangle(cornerRadius: 14).strokeBorder(MobileStyle.border) }
        .padding(.horizontal, MobileSpacing.medium)
        .padding(.vertical, MobileSpacing.small)
        // As wide as the screen and in view, however far the lines around it are scrolled aside.
        .containerRelativeFrame(.horizontal)
        .visualEffect { content, proxy in
            content.offset(x: max(0, proxy.bounds(of: .scrollView)?.minX ?? 0))
        }
        .alert("Remove this comment?", isPresented: $removing) {
            Button("Remove", role: .destructive) { DiffReviews.shared.remove(review, [comment.id]) }
            Button("Cancel", role: .cancel) {}
        }
    }

    private var note: String? {
        switch standing {
        case .same: nil
        case .changed: String(localized: "These lines changed after you wrote this.")
        case .absent: String(localized: "These lines are no longer in this diff.")
        }
    }
}

/// The comments on files a diff no longer shows, which would otherwise wait out of sight.
struct DiffOrphanComments: View {
    let review: DiffReviews.Key
    let shown: Set<String>

    var body: some View {
        ForEach(DiffReviews.shared.comments(review).filter { !shown.contains($0.path) }) { comment in
            DiffCommentCard(
                review: review, comment: comment, startLine: comment.lines.startLine, standing: .absent)
        }
    }
}

/// The card a comment is written on, over the keyboard, so the lines stay in view and another one can be picked.
private struct DiffCommentEditor: View {
    let review: DiffReviews.Key
    let draft: DiffCommentDraft
    @State private var discarding = false
    @FocusState private var focused: Bool

    private var name: String {
        DiffComment(path: draft.path, lines: draft.lines, text: "").label(startLine: draft.lines.startLine)
    }

    var body: some View {
        VStack(alignment: .leading, spacing: MobileSpacing.small) {
            HStack {
                Text("Comment on \(name)").font(.footnote.weight(.semibold)).foregroundStyle(MobileStyle.muted)
                    .lineLimit(1).truncationMode(.middle)
                Spacer(minLength: MobileSpacing.small)
                CloseButton {
                    if draft.isEmpty || draft.editing != nil && draft.text == original {
                        DiffReviews.shared.cancel(review)
                    } else {
                        discarding = true
                    }
                }
                .labelStyle(.iconOnly)
            }
            TextField(
                "What should change here?",
                text: Binding(get: { draft.text }, set: { DiffReviews.shared.type(review, $0) }), axis: .vertical
            )
            .lineLimit(1...6).focused($focused)
            HStack {
                Spacer(minLength: 0)
                Button(draft.editing == nil ? String(localized: "Add comment") : String(localized: "Save")) {
                    if DiffReviews.shared.save(review) { focused = false }
                }
                .buttonStyle(.mobileCapsuleSmallProminent)
                .disabled(draft.isEmpty)
            }
        }
        .modifier(DiffCommentPanel())
        .onAppear { if draft.editing != nil { focused = true } }
        .alert("Discard this comment?", isPresented: $discarding) {
            Button("Discard", role: .destructive) { DiffReviews.shared.cancel(review) }
            Button("Cancel", role: .cancel) {}
        }
    }

    private var original: String? {
        DiffReviews.shared.comments(review).first { $0.id == draft.editing }?.text
    }
}

private struct DiffCommentPanel: ViewModifier {
    func body(content: Content) -> some View {
        content
            .padding(MobileSpacing.medium)
            .background(MobileStyle.panel, in: RoundedRectangle(cornerRadius: 18))
            .overlay { RoundedRectangle(cornerRadius: 18).strokeBorder(MobileStyle.border) }
            .padding(.horizontal, MobileSpacing.medium)
            .padding(.vertical, MobileSpacing.small)
    }
}

/// What waits to be sent and where it goes. Like every text for a chat it goes to the draft as one message, and the
/// person sends it.
private struct DiffCommentWaiting: View {
    let count: Int
    let files: Int
    let target: DiffCommentTargets.Target?
    let sending: Bool
    let removeAll: () -> Void
    let choose: () -> Void
    let send: (DiffCommentTargets.Target) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: MobileSpacing.small) {
            HStack(alignment: .top, spacing: MobileSpacing.small) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(
                        files == 1
                            ? "\(count) comments not sent yet" : "\(count) comments in \(files) files not sent yet"
                    )
                    .font(.subheadline)
                    if let target {
                        Text(
                            target.chat.id == target.goesTo.id
                                ? "Goes to the draft in \(target.chat.title)"
                                : "Goes to the draft in \(target.goesTo.title), which opened \(target.chat.title)"
                        )
                        .font(.footnote).foregroundStyle(MobileStyle.muted).lineLimit(2)
                    }
                }
                Spacer(minLength: 0)
                Button(role: .destructive, action: removeAll) {
                    Label(String(localized: "Remove all"), lucideIcon: "trash", iconSize: 18)
                        .labelStyle(.iconOnly).foregroundStyle(MobileStyle.statusError)
                        .frame(width: 44, height: 32, alignment: .trailing).contentShape(Rectangle())
                }
                .buttonStyle(.plain).disabled(sending)
            }
            // Side by side while they fit, else one under the other.
            ViewThatFits(in: .horizontal) {
                HStack(spacing: MobileSpacing.small) { buttons }
                VStack(alignment: .leading, spacing: MobileSpacing.small) { buttons }
            }
            .disabled(sending)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .modifier(DiffCommentPanel())
    }

    @ViewBuilder private var buttons: some View {
        if let target {
            Button("Another chat", action: choose).buttonStyle(.mobileCapsuleSmall)
            Button("Add to draft") { send(target) }.buttonStyle(.mobileCapsuleSmallProminent)
        } else {
            Button("Choose a chat", action: choose).buttonStyle(.mobileCapsuleSmallProminent)
        }
    }
}

/// The chats a review can go to: those that work in the worktree of the diff first, then the rest of the project.
private struct DiffCommentChooser: View {
    let targets: DiffCommentTargets
    let project: String
    let pick: (DiffCommentTargets.Target) -> Void
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            PageList {
                if !targets.here.isEmpty {
                    PageGroup(String(localized: "Works here")) { rows(targets.here) }
                }
                if !targets.others.isEmpty {
                    PageGroup(
                        targets.here.isEmpty
                            ? String(localized: "Chats in \(project)", comment: "%@ is a project")
                            : String(localized: "Other chats in \(project)", comment: "%@ is a project")
                    ) { rows(targets.others) }
                }
                if targets.here.isEmpty && targets.others.isEmpty {
                    ContentUnavailableView(String(localized: "No chats"), lucideIcon: "message-square")
                        .pageListLoose()
                }
                PageNote(text: String(localized: "The comments go to the draft of that chat. You send them yourself."))
            }
            .navigationTitle("Choose a chat")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { CloseButton { dismiss() } } }
        }
        .presentationDetents([.medium, .large])
    }

    private func rows(_ targets: [DiffCommentTargets.Target]) -> some View {
        ForEach(targets) { target in
            Button {
                pick(target)
            } label: {
                PageRow(
                    title: target.chat.title,
                    subtitle: target.chat.id == target.goesTo.id
                        ? nil
                        : String(localized: "Goes to the draft in \(target.goesTo.title)", comment: "%@ is a chat")
                ) {
                    WorktreeMark(provider: target.chat.provider, missing: false)
                }
            }
            .buttonStyle(.plain)
        }
    }
}

/// The comments of a diff page: the card one is written on, what waits under it, and the way to a chat.
struct DiffCommentLayer: ViewModifier {
    let review: DiffReviews.Key
    let project: FilesProject
    @State private var worktree: GitWorktree?
    @State private var choosing = false
    @State private var removing = false
    @State private var sending = false
    @State private var problem: String?
    @State private var opened: ProjectAgent?
    @Environment(\.movedOn) private var movedOn

    private var workspace: MobileWorkspace { project.workspace }
    private var comments: [DiffComment] { DiffReviews.shared.comments(review) }

    func body(content: Content) -> some View {
        let targets = DiffCommentTargets(agents: workspace.agents, cwd: review.cwd, worktree: worktree)
        content
            .safeAreaInset(edge: .bottom, spacing: 0) {
                if let draft = DiffReviews.shared.draft(review) {
                    DiffCommentEditor(review: review, draft: draft)
                        .id(draft.editing)
                } else if !comments.isEmpty {
                    DiffCommentWaiting(
                        count: comments.count, files: Set(comments.map(\.path)).count, target: targets.own,
                        sending: sending, removeAll: { removing = true }, choose: { choosing = true },
                        send: { target in Task { await send(to: target) } })
                }
            }
            .mobileSheet(isPresented: $choosing) {
                DiffCommentChooser(targets: targets, project: workspace.title) { target in
                    choosing = false
                    Task { await send(to: target) }
                }
            }
            .navigationDestination(item: $opened) { agent in
                ChatScreen(
                    client: workspace.client, chatID: agent.id, title: agent.title, isPrepared: true,
                    workspace: workspace)
            }
            .alert("Remove all comments?", isPresented: $removing) {
                Button("Remove all", role: .destructive) {
                    DiffReviews.shared.remove(review, Set(comments.map(\.id)))
                }
                Button("Cancel", role: .cancel) {}
            } message: {
                Text("\(comments.count) comments are not sent yet.")
            }
            .alert(
                "Could not add the comments to the draft", isPresented: $problem.isPresent(), presenting: problem
            ) { _ in
                Button("OK", role: .cancel) {}
            } message: {
                Text(verbatim: $0)
            }
            .task(id: comments.isEmpty) { if !comments.isEmpty { await findWorktree() } }
            .onDisappear { DiffReviews.shared.leave(review) }
    }

    /// The worktree the diff is of, which names the chat it was made for.
    private func findWorktree() async {
        guard review.cwd != workspace.folder,
            let answer = try? await workspace.client.request(
                .gitWorktreeList, payload: .object(["repo": .string(review.cwd)])
            ).decoded(as: WorktreeListResult.self)
        else { return }
        worktree = answer.worktrees.first {
            MachinePath(inferring: $0.path).isBelow(review.cwd, root: $0.path)
        }
    }

    /// Puts the comments in the draft and brings that chat into view, where the person reads and sends them.
    private func send(to target: DiffCommentTargets.Target) async {
        guard !sending else { return }
        movedOn()
        sending = true
        defer { sending = false }
        let sent = comments
        let folder =
            review.cwd == workspace.folder
            ? nil : FilesMention.relative(folder: workspace.folder, path: review.cwd) ?? review.cwd
        do {
            try await ChatDraftInbox.add(
                block: target.preface + DiffComment.message(sent, folder: folder, commit: review.commit),
                machineID: review.machineID, chatID: target.goesTo.id)
        } catch {
            problem = error.localizedDescription
            return
        }
        DiffReviews.shared.remove(review, Set(sent.map(\.id)))
        if workspace.canOpen(target.goesTo.id), let openView = project.openView {
            openView(target.goesTo.id)
        } else {
            opened = target.goesTo
        }
    }
}
