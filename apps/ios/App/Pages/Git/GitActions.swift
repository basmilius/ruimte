import RuimtePulsar
import RuimteTransport
import SwiftUI

enum GitConfirmation {
    case discard(cwd: String, path: String)
    case forcePush(cwd: String)
    case deleteBranch(cwd: String, ref: String, force: Bool)
    case checkout(cwd: String, ref: String)
    case rebase(cwd: String, onto: String)

    var title: String {
        switch self {
        case .discard(_, let path): String(localized: "Discard changes in \((path as NSString).lastPathComponent)?")
        case .forcePush: String(localized: "Force push branch?")
        case .deleteBranch(_, let ref, let force):
            force ? String(localized: "Delete \(ref) anyway?") : String(localized: "Delete \(ref)?")
        case .checkout(_, let ref): String(localized: "Switch to \(ref)?")
        case .rebase(_, let onto): String(localized: "Rebase onto \(onto)?")
        }
    }

    var detail: String {
        switch self {
        case .discard: String(localized: "The file goes back to what it was, and git keeps a stash to undo it with.")
        case .forcePush:
            String(
                localized:
                    "Overwrites the remote branch, so commits only the remote has are lost. Stops if someone pushed since the last fetch."
            )
        case .deleteBranch(_, _, let force):
            force
                ? String(localized: "This branch has not been merged anywhere. Its commits are only reachable by hash.")
                : String(localized: "Removes the branch here. The remote keeps its own.")
        case .checkout: String(localized: "Stashes the changes in the working tree first, so nothing is lost.")
        case .rebase:
            String(
                localized:
                    "Rewrites your commits on top of that branch. A pushed branch then needs a force push. A conflict pauses the rebase for you to resolve or abort."
            )
        }
    }

    var confirmLabel: String {
        switch self {
        case .discard: String(localized: "Discard")
        case .forcePush: String(localized: "Force push")
        case .deleteBranch: String(localized: "Delete")
        case .checkout: String(localized: "Switch", comment: "Button that checks out a git branch")
        case .rebase: String(localized: "Rebase")
        }
    }
}

extension GitRepositories {
    /// One action on one repository. The lines git writes while it runs land in `progress`, so a slow
    /// push says where it is instead of freezing a button.
    @discardableResult func act(
        client: any MachineRequesting, cwd: String, kind: String, extra: [String: JSONValue] = [:]
    ) async -> GitActionResult? {
        guard !busy else { return nil }
        busy = true
        defer { busy = false }
        let outcome = await perform(client: client, cwd: cwd, kind: kind, extra: extra)
        if case .failure(let error) = outcome {
            problem = error.localizedDescription
            refusal = gitRefusalCode(error)
        } else {
            problem = nil
            refusal = nil
        }
        await refresh(client: client, cwd: cwd)
        return try? outcome.get()
    }

    func actAll(client: any MachineRequesting, kind: String) async {
        await actEach(client: client, targets: checkouts.map { ($0, kind) })
    }

    /// Every repository in order, never two at once: a folder of nine pushes over one link.
    func actEach(client: any MachineRequesting, targets: [(checkout: GitCheckout, kind: String)]) async {
        guard !busy, !targets.isEmpty else { return }
        busy = true
        defer { busy = false }
        await performEach(client: client, targets: targets, extra: [:], counted: true)
        step = nil
        await refreshAll(client: client)
    }

    /// One message over every repository that has something staged: one commit each, the same words.
    func commit(
        client: any MachineRequesting, targets: [GitCheckout], subject: String, body: String, stageAll: Bool,
        push: Bool, amend: Bool = false
    ) async -> Bool {
        guard !busy, !targets.isEmpty else { return false }
        busy = true
        defer {
            busy = false
            step = nil
        }
        var extra: [String: JSONValue] = [
            "subject": .string(subject), "body": .string(body), "stageAll": .bool(stageAll),
        ]
        if amend { extra["amend"] = .bool(true) }
        let succeeded = await performEach(
            client: client, targets: targets.map { ($0, push ? "commit-push" : "commit") }, extra: extra,
            counted: false)
        await refreshAll(client: client)
        return succeeded
    }

    /// One action per repository in order. A repository that fails does not stop the run, so `problem` says at the
    /// end which ones did. `counted` names the repository in `step` even when it is the only one.
    @discardableResult private func performEach(
        client: any MachineRequesting, targets: [(checkout: GitCheckout, kind: String)], extra: [String: JSONValue],
        counted: Bool
    ) async -> Bool {
        var failed: [String] = []
        for (index, entry) in targets.enumerated() {
            let target = entry.checkout
            step = counted || targets.count > 1 ? "\(target.label) (\(index + 1)/\(targets.count))" : nil
            if case .failure(let error) = await perform(
                client: client, cwd: target.path, kind: entry.kind, extra: extra)
            {
                failed.append("\(target.label): \(error.localizedDescription)")
            }
        }
        problem = failed.isEmpty ? nil : failed.joined(separator: "\n")
        return failed.isEmpty
    }

    /// True once the machine did it; false when it refused or another action was running.
    @discardableResult func stage(
        client: any MachineRequesting, cwd: String, paths: [String], staged: Bool
    ) async -> Bool {
        guard !busy, !paths.isEmpty else { return false }
        busy = true
        defer { busy = false }
        var done = false
        do {
            _ = try await client.request(
                .gitStage,
                payload: .object([
                    "cwd": .string(cwd), "paths": .array(paths.map { .string($0) }), "staged": .bool(staged),
                ]))
            done = true
            problem = nil
        } catch {
            problem = error.localizedDescription
        }
        await refresh(client: client, cwd: cwd)
        return done
    }

    /// A box that is not wholly checked stages everything it holds; a checked one takes it all out.
    func toggleStaged(client: any MachineRequesting, entries: [GitChangeEntry]) async {
        let staged = GitCheck.of(entries) != .on
        for (cwd, files) in Dictionary(grouping: entries, by: \.checkout.path) {
            await stage(client: client, cwd: cwd, paths: files.map(\.path), staged: staged)
        }
    }

    /// Fast-forwards the branch, or brings in a diverged one by `strategy`, "merge" or "rebase".
    func pull(client: any MachineRequesting, cwd: String, strategy: String? = nil) async {
        await act(
            client: client, cwd: cwd, kind: "pull", extra: strategy.map { ["strategy": .string($0)] } ?? [:])
    }

    /// Throws away what a file holds, behind the stash git keeps to undo it with. An answer without a stash found
    /// nothing to throw away; nil means the machine refused or another action was running.
    func discard(client: any MachineRequesting, cwd: String, path: String) async -> GitDiscardResult? {
        guard !busy else { return nil }
        busy = true
        defer { busy = false }
        var answer: GitDiscardResult?
        do {
            answer = try await client.request(
                .gitDiscard, payload: .object(["cwd": .string(cwd), "paths": .array([.string(path)])])
            ).decoded(as: GitDiscardResult.self)
            problem = nil
        } catch {
            problem = error.localizedDescription
        }
        await refresh(client: client, cwd: cwd)
        return answer
    }

    private func perform(
        client: any MachineRequesting, cwd: String, kind: String, extra: [String: JSONValue]
    ) async -> Result<GitActionResult, any Error> {
        let actionId = UUID().uuidString
        let cancel = client.gitProgress(actionId: actionId) { [weak self] in self?.progress = $0 }
        defer {
            cancel()
            progress = nil
        }
        let fields: [String: JSONValue] = ["cwd": .string(cwd), "actionId": .string(actionId), "kind": .string(kind)]
            .merging(extra) { $1 }
        do {
            return .success(
                try await client.request(.gitAction, payload: .object(fields)).decoded(as: GitActionResult.self))
        } catch {
            return .failure(error)
        }
    }
}

extension MachineRequesting {
    /// The lines git writes while one action runs, or nil for a phase without words. Returns what ends it.
    func gitProgress(actionId: String, _ onLine: @escaping @MainActor @Sendable (String?) -> Void) -> () -> Void {
        subscribe(.gitProgress) { payload in
            guard let event = try? payload.decoded(as: GitProgressEvent.self), event.actionId == actionId else {
                return
            }
            onLine(event.line.isEmpty ? nil : event.line)
        }
    }
}

/// The code of a git refusal. A machine from before 0.31 sends `git-failed` with git's own words for a branch it will
/// not delete unmerged and a merge over a changed file, so those words still say which one it was.
func gitRefusalCode(_ error: any Error) -> MachineErrorCode? {
    let code = error.machineCode
    guard code == .gitFailed else { return code }
    let message = error.localizedDescription
    if message.contains("not fully merged") { return .branchNotMerged }
    if message.range(of: "would be overwritten by merge", options: .caseInsensitive) != nil
        || message.range(of: "commit your changes or stash them", options: .caseInsensitive) != nil
    {
        return .mergeWouldOverwrite
    }
    return code
}
