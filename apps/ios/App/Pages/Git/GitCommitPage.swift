import Observation
import RuimtePulsar
import RuimteTransport
import SwiftUI

/// What is committed and what it is called. The staged files say where it lands, so a message typed here commits
/// every repository that has something staged, and two staged at once are two commits with the same words.
/// Nothing staged while a single repository has changes is the commit that stages it first.
@MainActor @Observable final class GitCommitModel {
    let repositories: GitRepositories
    var subject = ""
    var body = ""
    /// The CLI that writes a message on this machine; nil hides Write with it.
    private(set) var provider: String?
    private(set) var writing = false
    private var writingID: String?
    /// An older machine makes a new commit of an amend it does not know, so Amend shows only where it says it can.
    private(set) var canAmend = false
    private(set) var amending = false

    init(repositories: GitRepositories) {
        self.repositories = repositories
    }

    var plan: (targets: [GitCheckout], stageAll: Bool) { GitPanel.commitTargets(repositories.checkouts) }
    var amendTarget: GitCheckout? { canAmend ? GitPanel.amendTarget(repositories.checkouts) : nil }
    /// Amend stays on while the staging leaves no single commit to rewrite, and counts for nothing until it does again.
    var amendsNow: Bool { amending && amendTarget != nil }
    var ready: Bool {
        !subject.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && (amendsNow || !plan.targets.isEmpty)
            && !repositories.busy && !writing
    }

    /// An amended commit is pushed on its own, as the desktop leaves it.
    var canPush: Bool { ready && !amendsNow }

    /// Empty fields start from the last commit's message, since an amend replaces all of it. A machine from before
    /// `withBody` does not say that there is more than a subject, so there they stay empty.
    func setAmending(_ on: Bool, client: any MachineRequesting) async {
        amending = on
        guard on, let target = amendTarget, subject.isEmpty, body.isEmpty else { return }
        let answer = try? await client.request(
            .gitLog, payload: .object(["cwd": .string(target.path), "limit": .number(1), "withBody": .bool(true)])
        ).decoded(as: GitLogResult.self)
        guard amending, subject.isEmpty, body.isEmpty, let last = answer?.commits.first, let rest = last.body else {
            return
        }
        subject = last.subject
        body = rest
    }
    /// A message is written from one repository's staged diff; over two there is no one diff to read.
    var writeFrom: String? { plan.targets.count == 1 ? plan.targets[0].path : nil }
    /// Whether a tap on Write does something: it starts a message, or stops the one being written.
    var canWrite: Bool { writing || (!repositories.busy && writeFrom != nil) }
    /// An amend never stages anything itself.
    var stagesAll: Bool { plan.stageAll && !amendsNow }
    var providerName: String {
        provider.map { AgentDirectory.shared.name($0) } ?? String(localized: "an agent")
    }

    /// A file that goes in, with the repository it goes into. Two repositories can each hold the same relative path,
    /// and with everything staged one path can be listed both staged and unstaged.
    struct CommitFile: Identifiable {
        let checkout: GitCheckout
        let file: GitStatusFile

        var id: String { "\(checkout.path)\u{0}\(file.state.rawValue)\u{0}\(file.path)" }
    }

    var files: [CommitFile] {
        let stagesAll = stagesAll
        return plan.targets.flatMap { target in
            target.files.filter { stagesAll || $0.state == .staged }.map { CommitFile(checkout: target, file: $0) }
        }
    }

    func loadProvider(client: any MachineRequesting) async {
        guard let probe = repositories.checkouts.first?.path else { return }
        let answer = try? await client.request(.gitCapabilities, payload: .object(["cwd": .string(probe)]))
            .decoded(as: GitCapabilitiesResult.self)
        provider = answer?.messageProvider
        canAmend = answer?.amend == true
        // The machine's own name for the CLI, in case nothing else has asked for the list yet.
        if provider != nil { _ = try? await AgentCatalog.load(client) }
    }

    /// Asks the machine's CLI for a message over the staged diff; asked again while it writes, it stops.
    func write(client: any MachineRequesting) async {
        if writing {
            if let running = writingID {
                writingID = nil
                _ = try? await client.request(.gitCancel, payload: .object(["actionId": .string(running)]))
            }
            return
        }
        guard let cwd = writeFrom else { return }
        let actionID = UUID().uuidString
        writingID = actionID
        writing = true
        defer {
            writing = false
            writingID = nil
        }
        var payload: [String: JSONValue] = ["cwd": .string(cwd), "actionId": .string(actionID)]
        if let provider { payload["provider"] = .string(provider) }
        do {
            let suggestion = try await client.request(.gitSuggestMessage, payload: .object(payload))
                .decoded(as: GitSuggestMessageResult.self)
            guard writingID == actionID else { return }
            subject = suggestion.subject
            body = suggestion.body
            repositories.problem = nil
        } catch is CancellationError {
        } catch {
            // The machine reports a stopped agent as one that failed.
            guard writingID == actionID else { return }
            repositories.problem = error.localizedDescription
        }
    }

    /// Commits, and pushes when asked; the line it returns is what the sheet says afterwards.
    func commit(client: any MachineRequesting, push: Bool) async -> String? {
        if amendsNow, let target = amendTarget {
            let ok = await repositories.commit(
                client: client, targets: [target], subject: subject, body: body, stageAll: false, push: false,
                amend: true)
            guard ok else { return nil }
            subject = ""
            body = ""
            amending = false
            return String(localized: "Amended the last commit in \(target.label).")
        }
        let targets = plan.targets
        let ok = await repositories.commit(
            client: client, targets: targets, subject: subject, body: body, stageAll: plan.stageAll, push: push)
        guard ok else { return nil }
        subject = ""
        body = ""
        if targets.count == 1 {
            let label = targets[0].label
            return push
                ? String(localized: "Committed and pushed in \(label).") : String(localized: "Committed in \(label).")
        }
        return push
            ? String(localized: "Committed and pushed in \(targets.count) repositories.")
            : String(localized: "Committed in \(targets.count) repositories.")
    }
}

/// The commit, pushed inside the git sheet rather than a sheet of its own.
struct GitCommitPage: View {
    let client: any MachineRequesting
    let model: GitCommitModel
    let onDone: (String) -> Void
    @State private var diff: GitDiffTarget?
    @Environment(\.dismiss) private var dismiss

    private var repositories: GitRepositories { model.repositories }

    var body: some View {
        @Bindable var model = model
        MobileList {
            if repositories.busy {
                GitBusyRow(text: repositories.step ?? repositories.progress ?? String(localized: "Committing"))
            }
            if let problem = repositories.problem {
                Label(problem, lucideIcon: "triangle-alert").foregroundStyle(MobileStyle.statusError)
            }
            Section {
                VStack(alignment: .leading, spacing: 10) {
                    TextField("Summary", text: $model.subject, axis: .vertical)
                        .font(.body.weight(.semibold)).lineLimit(1...3)
                    TextField("Description (optional)", text: $model.body, axis: .vertical)
                        .font(.callout).foregroundStyle(MobileStyle.muted).lineLimit(3...10)
                }
                .mobileCard()
                if model.provider != nil {
                    Button {
                        Task { await model.write(client: client) }
                    } label: {
                        HStack(spacing: 8) {
                            if model.writing {
                                Spinner(size: 14, label: String(localized: "Writing the message"))
                                Text("Writing the message")
                            } else {
                                Image(lucide: "sparkles", size: 16)
                                Text("Write with \(model.providerName)")
                            }
                        }
                        .font(.callout).foregroundStyle(MobileStyle.accent)
                    }
                    .buttonStyle(.plain)
                    .disabled(!model.canWrite)
                    .accessibilityHint(model.writing ? "Stops writing" : "")
                    if model.writeFrom == nil && !model.plan.targets.isEmpty {
                        Text("A message is written from one repository at a time.")
                            .font(.caption).foregroundStyle(MobileStyle.muted)
                    }
                }
                if model.amendTarget != nil {
                    Toggle(
                        String(localized: "Amend"),
                        isOn: Binding(
                            get: { model.amending },
                            set: { amending in Task { await model.setAmending(amending, client: client) } })
                    )
                    .accessibilityHint(Text("Change the last commit instead of making a new one"))
                }
            }
            if !model.amendsNow || !model.files.isEmpty {
                Section {
                    if model.plan.targets.isEmpty {
                        Text("Stage changes first.").foregroundStyle(MobileStyle.muted)
                    }
                    ForEach(model.files) { entry in
                        fileRow(entry.checkout, entry.file)
                    }
                } header: {
                    MobileSectionTitle(model.stagesAll ? "Everything that changed" : "Staged").font(.footnote)
                        .foregroundStyle(MobileStyle.muted).textCase(nil)
                }
            }
        }
        .navigationTitle(title)
        .navigationBarTitleDisplayMode(.inline)
        .navigationDestination(item: $diff) { target in GitDiffPage(client: client, target: target) }
        .safeAreaInset(edge: .bottom, spacing: 0) {
            GitBottomBar {
                GitBarButton(title: String(localized: "Commit and push")) { Task { await commit(push: true) } }
                    .disabled(!model.canPush)
                GitBarButton(
                    title: model.amendsNow
                        ? String(localized: "Amend")
                        : model.stagesAll
                            ? String(localized: "Stage all and commit")
                            : String(localized: "Commit", comment: "Git commit button"),
                    prominent: false
                ) {
                    Task { await commit(push: false) }
                }.disabled(!model.ready)
            }
        }
        .task { await model.loadProvider(client: client) }
    }

    private var title: String {
        guard repositories.named, !model.plan.targets.isEmpty else {
            return String(localized: "Commit", comment: "Git commit button")
        }
        let labels = model.plan.targets.map(\.label).joined(separator: ", ")
        return String(localized: "Commit in \(labels)", comment: "%@ lists repositories")
    }

    private func fileRow(_ checkout: GitCheckout, _ file: GitStatusFile) -> some View {
        Button {
            diff = GitDiffTarget(cwd: checkout.path, path: file.path, staged: file.state == .staged, commit: nil)
        } label: {
            HStack(spacing: 10) {
                VStack(alignment: .leading, spacing: 3) {
                    Text((file.path as NSString).lastPathComponent).lineLimit(1)
                    Text(repositories.named ? "\(checkout.label) · \(file.path)" : file.path)
                        .font(.caption).foregroundStyle(MobileStyle.muted).lineLimit(1).truncationMode(.head)
                }
                Spacer(minLength: 8)
                GitLineCounts(file: file)
            }.modifier(MobileSidebarLabel(disclosure: true))
        }
        .modifier(MobileSidebarRow())
    }

    private func commit(push: Bool) async {
        guard let line = await model.commit(client: client, push: push) else { return }
        onDone(line)
        dismiss()
    }
}

struct GitLineCounts: View {
    let file: GitStatusFile

    var body: some View {
        if file.binary {
            Text("binary").font(.caption).foregroundStyle(MobileStyle.muted)
        } else {
            HStack(spacing: 6) {
                if file.added > 0 { Text("+\(file.added)").foregroundStyle(MobileStyle.positive) }
                if file.deleted > 0 { Text("−\(file.deleted)").foregroundStyle(MobileStyle.statusError) }
            }
            .font(.caption.monospacedDigit())
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("\(file.added) added, \(file.deleted) removed")
        }
    }
}
