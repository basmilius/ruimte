import Observation
import RuimtePulsar
import RuimteTransport
import SwiftUI

/// One unmerged file as the phone works on it: the three versions git holds in its index split into
/// stretches, the shape the result is written back in, and the digest of what stood on disk when it was
/// read. A resolution is written over exactly that digest.
struct GitConflictFile: Equatable, Sendable {
    let path: String
    let kind: GitConflictKind
    let blocks: [MergeBlock]
    let shape: MergeTextShape
    private(set) var hash: String
    /// Set when there is nothing to merge line by line: the file is a choice between whole sides.
    let whole: Bool

    init(answer: GitConflictDetail) {
        path = answer.path
        kind = answer.kind
        let base = answer.base
        let ours = answer.ours
        let theirs = answer.theirs
        whole = kind != .text || ours == nil || theirs == nil
        blocks =
            whole
            ? []
            : ThreeWayMerge.splitBlocks(
                base: ThreeWayMerge.splitLines(base ?? ""), ours: ThreeWayMerge.splitLines(ours ?? ""),
                theirs: ThreeWayMerge.splitLines(theirs ?? ""))
        // Our side decides the shape: the result goes on the branch the checkout is on.
        shape = ThreeWayMerge.shapeOf(ours ?? theirs ?? base ?? "")
        hash = answer.hash
    }

    var conflictIndexes: [Int] { blocks.indices.filter { blocks[$0].kind == .conflict } }

    /// Whether git still holds the same versions, which a save in an editor leaves alone.
    func sameBlocks(as other: GitConflictFile) -> Bool {
        blocks.count == other.blocks.count
            && zip(blocks, other.blocks).allSatisfy {
                $0.kind == $1.kind && ThreeWayMerge.fingerprint($0) == ThreeWayMerge.fingerprint($1)
            }
    }

    /// The same file with the digest of a later read, for a write that refused while the versions stayed.
    func reread(hash newHash: String) -> GitConflictFile {
        var copy = self
        copy.hash = newHash
        return copy
    }
}

struct GitBlockAnswer: Equatable {
    var lines: [String]
    /// A proposal stays a proposal until it is written, and reads as one so a person checks it first.
    var byAgent = false
}

/// The work on one file so far. Nothing here is written until the person marks the file resolved.
struct GitConflictDraft: Equatable {
    var answers: [Int: GitBlockAnswer] = [:]

    /// What one stretch stands at: its answer, what merges by itself, or our side while it waits.
    func lines(of index: Int, in file: GitConflictFile) -> [String] {
        guard file.blocks.indices.contains(index) else { return [] }
        let block = file.blocks[index]
        return answers[index]?.lines ?? ThreeWayMerge.autoLines(block) ?? block.ours
    }

    func lines(in file: GitConflictFile) -> [String] {
        file.blocks.indices.flatMap { lines(of: $0, in: file) }
    }

    func content(of file: GitConflictFile) -> String {
        let merged = lines(in: file)
        // The desktop editor holds an empty file and a single empty line as the same text.
        return ThreeWayMerge.joinLines(merged == [""] ? [] : merged, shape: file.shape)
    }

    func open(in file: GitConflictFile) -> [Int] {
        file.conflictIndexes.filter { answers[$0] == nil }
    }

    /// The open conflicts nobody would think twice about, each with what the wand makes of it.
    func wandable(in file: GitConflictFile) -> [(index: Int, lines: [String])] {
        open(in: file).compactMap { index in ThreeWayMerge.wandLines(file.blocks[index]).map { (index, $0) } }
    }

    /// The work carried over to the same file read again. While git holds the same versions the draft
    /// stays whole; otherwise only an answered conflict whose stretch is still the same one comes along.
    func carried(from before: GitConflictFile, to after: GitConflictFile) -> GitConflictDraft {
        if before.sameBlocks(as: after) { return self }
        var free = after.conflictIndexes.map { ($0, ThreeWayMerge.fingerprint(after.blocks[$0])) }
        var next = GitConflictDraft()
        for index in answers.keys.sorted() where before.blocks.indices.contains(index) {
            let block = before.blocks[index]
            guard block.kind == .conflict, let answer = answers[index] else { continue }
            let print = ThreeWayMerge.fingerprint(block)
            if let match = free.firstIndex(where: { $0.1 == print }) {
                next.answers[free[match].0] = answer
                free.remove(at: match)
            }
        }
        return next
    }

    /// The draft after the whole file was written by hand, put back into stretches the way the desktop's
    /// editor keeps them: every stretch keeps its place through the edit, a conflict whose lines changed
    /// is answered, and one nobody touched stays open. Lines typed on the edge of a conflict go to the
    /// conflict, since that is what they were written against.
    func editedWhole(_ edited: [String], in file: GitConflictFile) -> GitConflictDraft {
        let before = file.blocks.indices.map { lines(of: $0, in: file) }
        let changes = ThreeWayMerge.diffLines(before.flatMap { $0 }, edited)
        var bounds = [0]
        var at = 0
        for index in file.blocks.indices.dropLast() {
            at += before[index].count
            let toEarlier = file.blocks[index].kind == .conflict || file.blocks[index + 1].kind != .conflict
            bounds.append(
                min(max(Self.map(at, through: changes, toEarlier: toEarlier), bounds[bounds.count - 1]), edited.count))
        }
        bounds.append(edited.count)
        var next = GitConflictDraft()
        for (index, block) in file.blocks.enumerated() {
            let now = Array(edited[bounds[index]..<max(bounds[index], bounds[index + 1])])
            let previous = answers[index]
            if now == before[index] {
                next.answers[index] = previous
            } else if block.kind == .conflict || now != (ThreeWayMerge.autoLines(block) ?? block.ours) {
                next.answers[index] = GitBlockAnswer(lines: now)
            }
        }
        return next
    }

    /// Where a line boundary of the old text lands in the edited one. Lines that replace or join the
    /// boundary go to the stretch before it when `toEarlier`, else to the one after.
    private static func map(_ position: Int, through changes: [MergeChange], toEarlier: Bool) -> Int {
        var offset = 0
        for change in changes {
            if change.baseStart > position { break }
            if change.baseEnd < position {
                offset = change.otherEnd - change.baseEnd
                continue
            }
            if change.baseStart == change.baseEnd { return toEarlier ? change.otherEnd : change.otherStart }
            if position == change.baseStart { return change.otherStart }
            if position == change.baseEnd { return change.otherEnd }
            return toEarlier ? change.otherEnd : change.otherStart
        }
        return position + offset
    }

    /// Proposals put in where nobody answered yet: what a person wrote stays as they left it.
    mutating func propose(_ proposals: [(index: Int, lines: [String])]) {
        for proposal in proposals where answers[proposal.index]?.byAgent != false {
            answers[proposal.index] = GitBlockAnswer(lines: proposal.lines, byAgent: true)
        }
    }
}

enum GitConflictModel {
    /// The proposals that still fit the file in front of us. An answer whose fingerprint does not match
    /// was written for another version of the stretch and is dropped rather than put somewhere it was
    /// never meant.
    static func usable(_ file: GitConflictFile, answers: [GitResolveAiBlock]) -> [(index: Int, lines: [String])] {
        answers.compactMap { answer in
            let index = Int(answer.index)
            guard file.blocks.indices.contains(index), file.blocks[index].kind == .conflict,
                ThreeWayMerge.fingerprint(file.blocks[index]) == answer.fingerprint
            else { return nil }
            return (index, answer.lines)
        }
    }

    /// A stretch as a person typed it: no text is no lines, and every break is a line of its own.
    static func editedLines(_ text: String) -> [String] {
        text.isEmpty ? [] : text.components(separatedBy: "\n")
    }

    static func title(_ operation: String?) -> String {
        switch operation {
        case "merge": String(localized: "Resolve merge")
        case "rebase": String(localized: "Resolve rebase")
        case "cherry-pick": String(localized: "Resolve cherry-pick")
        case "revert": String(localized: "Resolve revert")
        default: String(localized: "Resolve conflicts")
        }
    }

    /// What a checkout is in the middle of, as the line under it says: "merging feat/menu".
    static func ongoing(_ operation: String, theirs: String) -> String {
        switch operation {
        case "rebase": String(localized: "rebasing onto \(theirs)")
        case "cherry-pick": String(localized: "cherry-picking \(theirs)")
        case "revert": String(localized: "reverting \(theirs)")
        default: String(localized: "merging \(theirs)")
        }
    }

    /// The line under Conflicts: "Merging feat/menu", once the session knows what comes in.
    @MainActor static func subtitle(_ session: GitConflictSession) -> String? {
        guard let operation = session.operation, session.loaded else { return nil }
        let line = ongoing(operation, theirs: session.theirs)
        return line.prefix(1).uppercased() + line.dropFirst()
    }

    static func continueLabel(_ operation: String) -> String {
        switch operation {
        case "rebase": String(localized: "Continue rebase")
        case "cherry-pick": String(localized: "Finish cherry-pick")
        case "revert": String(localized: "Finish revert")
        default: String(localized: "Finish merge")
        }
    }

    static func abortLabel(_ operation: String) -> String {
        switch operation {
        case "rebase": String(localized: "Abort rebase")
        case "cherry-pick": String(localized: "Abort cherry-pick")
        case "revert": String(localized: "Abort revert")
        default: String(localized: "Abort merge")
        }
    }

    static func wholeDetail(kind: GitConflictKind, ours: String, theirs: String) -> String {
        switch kind {
        case .binary: String(localized: "This file is not text. Keep one side whole or drop it.")
        case .deletedByThem:
            String(localized: "\(theirs) deleted this file while it changed on \(ours).", comment: "Both are git refs")
        case .deletedByUs:
            String(localized: "\(ours) deleted this file while it changed on \(theirs).", comment: "Both are git refs")
        case .submodule: String(localized: "Submodule. Pick the commit of one side.")
        case .text: String(localized: "Pick a side for this file.")
        }
    }

    static func blockLabel(_ kind: MergeBlockKind) -> String {
        switch kind {
        case .stable: String(localized: "Unchanged")
        case .ours: String(localized: "Changed on our side")
        case .theirs: String(localized: "Changed on their side")
        case .both: String(localized: "The same change on both sides")
        case .conflict: String(localized: "Conflict")
        }
    }
}

/// Every file a checkout waiting halfway holds, and what a person made of each so far. It outlives the
/// pages that draw it, so walking from one file to the next and back lands on the same half-finished work.
@MainActor @Observable final class GitConflictSession {
    struct Entry: Equatable, Identifiable {
        let path: String
        let kind: GitConflictKind
        var id: String { path }
    }

    /// The agent run that answers files now, so the page can say where it is and stop it.
    struct AgentRun: Equatable {
        let actionId: String
        let done: Int
        let total: Int
        let path: String
    }

    let cwd: String
    private(set) var operation: String?
    private(set) var ours = "ours"
    private(set) var theirs = "theirs"
    private(set) var entries: [Entry] = []
    private(set) var loaded = false
    private(set) var files: [String: GitConflictFile] = [:]
    private(set) var drafts: [String: GitConflictDraft] = [:]
    private(set) var agentRun: AgentRun?
    /// The action id of the run a person stopped, which the machine reports as one that failed.
    @ObservationIgnored private var stoppedRun: String?
    var problem: String?
    var note: String?
    var busy = false
    var progress: String?

    init(cwd: String) {
        self.cwd = cwd
    }

    func draft(_ path: String) -> GitConflictDraft { drafts[path] ?? GitConflictDraft() }

    /// How many conflicts of a file still wait on a person, or nil for a file not read yet.
    func openCount(_ path: String) -> Int? {
        guard let file = files[path], !file.whole else { return nil }
        return draft(path).open(in: file).count
    }

    var ready: [String] { entries.map(\.path).filter { openCount($0) == 0 } }

    func load(client: any MachineRequesting) async {
        do {
            let answer = try await client.request(.gitConflicts, payload: .object(["cwd": .string(cwd)]))
                .decoded(as: GitConflictsResult.self)
            operation = answer.operation?.rawValue
            ours = answer.ours
            theirs = answer.theirs
            entries = answer.files.map { Entry(path: $0.path, kind: $0.kind) }
            let listed = Set(entries.map(\.path))
            files = files.filter { listed.contains($0.key) }
            drafts = drafts.filter { listed.contains($0.key) }
        } catch is CancellationError {
            return
        } catch {
            problem = error.localizedDescription
        }
        loaded = true
    }

    func open(client: any MachineRequesting, path: String) async {
        guard files[path] == nil else { return }
        do {
            files[path] = try await read(client: client, path: path)
        } catch is CancellationError {
        } catch {
            problem = error.localizedDescription
        }
    }

    func answer(_ path: String, block: Int, lines: [String]) {
        drafts[path, default: GitConflictDraft()].answers[block] = GitBlockAnswer(lines: lines)
    }

    func editWhole(_ path: String, text: String) {
        guard let file = files[path] else { return }
        drafts[path] = draft(path).editedWhole(GitConflictModel.editedLines(text), in: file)
    }

    func clear(_ path: String, block: Int) {
        drafts[path, default: GitConflictDraft()].answers[block] = nil
    }

    func wand(_ path: String) {
        guard let file = files[path] else { return }
        var draft = draft(path)
        for entry in draft.wandable(in: file) {
            draft.answers[entry.index] = GitBlockAnswer(lines: entry.lines)
        }
        drafts[path] = draft
    }

    /// The files written as they stand, each over the version it was read at, and staged. A file that
    /// moved on disk since refuses; it is read again so the next try is not refused for the same reason,
    /// and the answers that still fit stay.
    @discardableResult func save(client: any MachineRequesting, paths: [String]) async -> Bool {
        guard !busy else { return false }
        busy = true
        defer { busy = false }
        for path in paths {
            guard let file = files[path] else { continue }
            let content = draft(path).content(of: file)
            do {
                _ = try await client.request(
                    .gitResolve,
                    payload: .object([
                        "cwd": .string(cwd), "path": .string(path), "content": .string(content),
                        "hash": .string(file.hash),
                    ]))
                files[path] = nil
                drafts[path] = nil
            } catch {
                problem = error.localizedDescription
                await reread(client: client, path: path)
                await load(client: client)
                return false
            }
        }
        problem = nil
        note =
            paths.count == 1
            ? String(localized: "Marked \((paths[0] as NSString).lastPathComponent) resolved.")
            : String(localized: "Marked \(paths.count) files resolved.")
        await load(client: client)
        return true
    }

    /// One side of a file nobody merges line by line, or the file taken out.
    @discardableResult func take(client: any MachineRequesting, path: String, side: String) async -> Bool {
        guard !busy else { return false }
        busy = true
        defer { busy = false }
        var payload: [String: JSONValue] = ["cwd": .string(cwd), "path": .string(path), "take": .string(side)]
        if let hash = files[path]?.hash { payload["hash"] = .string(hash) }
        do {
            _ = try await client.request(.gitResolve, payload: .object(payload))
            files[path] = nil
            drafts[path] = nil
            problem = nil
            await load(client: client)
            return true
        } catch {
            problem = error.localizedDescription
            if files[path] != nil { await reread(client: client, path: path) }
            return false
        }
    }

    /// The files answered by the CLI on the machine. A proposal lands as an answer a person can read,
    /// change or clear; it is written only when they mark the file resolved.
    func ask(client: any MachineRequesting, paths: [String]) async {
        guard !busy else { return }
        busy = true
        defer {
            busy = false
            agentRun = nil
        }
        let actionId = UUID().uuidString
        var answered = 0
        var notes: [String] = []
        do {
            for (index, path) in paths.enumerated() {
                agentRun = AgentRun(actionId: actionId, done: index, total: paths.count, path: path)
                if files[path] == nil { files[path] = try await read(client: client, path: path) }
                if stoppedRun == actionId { return }
                guard let file = files[path], !file.whole else { continue }
                let result = try await client.request(
                    .gitResolveAi,
                    payload: .object(["cwd": .string(cwd), "path": .string(path), "actionId": .string(actionId)])
                ).decoded(as: GitResolveAiResult.self)
                let usable = GitConflictModel.usable(file, answers: result.blocks)
                drafts[path, default: GitConflictDraft()].propose(usable)
                answered += usable.count
                if let line = result.note, !line.isEmpty { notes.append(line) }
            }
            problem = nil
            let summary =
                answered == 0
                ? String(localized: "The agent left every conflict to you.")
                : String(localized: "An agent proposed answers for \(answered) conflicts.")
            note = ([summary] + notes).joined(separator: "\n")
        } catch is CancellationError {
        } catch {
            if stoppedRun != actionId { problem = error.localizedDescription }
        }
    }

    func cancelAgent(client: any MachineRequesting) async {
        guard let run = agentRun else { return }
        stoppedRun = run.actionId
        _ = try? await client.request(.gitCancel, payload: .object(["actionId": .string(run.actionId)]))
    }

    /// Finishing or taking back the operation that waits. True once nothing waits in the checkout any more.
    @discardableResult func finish(client: any MachineRequesting, action: String) async -> Bool {
        guard !busy else { return false }
        busy = true
        defer {
            busy = false
            progress = nil
        }
        if !loaded { await load(client: client) }
        let actionId = UUID().uuidString
        let cancel = client.subscribe(.gitProgress) { [weak self] payload in
            guard let event = try? payload.decoded(as: GitProgressEvent.self), event.actionId == actionId else {
                return
            }
            self?.progress = event.line.isEmpty ? nil : event.line
        }
        defer { cancel() }
        let waiting = operation ?? "merge"
        do {
            let result = try await client.request(
                .gitOperation,
                payload: .object(["cwd": .string(cwd), "actionId": .string(actionId), "action": .string(action)])
            ).decoded(as: GitActionResult.self)
            let left = result.conflicts?.count ?? 0
            files = [:]
            drafts = [:]
            problem = nil
            if action == "abort" {
                note = Self.takenBack(waiting)
            } else if left > 0 {
                note = String(localized: "\(left) files conflict in the next commit.")
            } else {
                note = Self.finished(waiting)
            }
            await load(client: client)
            return left == 0
        } catch {
            problem = error.localizedDescription
            return false
        }
    }

    private static func takenBack(_ operation: String) -> String {
        switch operation {
        case "merge": String(localized: "Aborted the merge.")
        case "rebase": String(localized: "Aborted the rebase.")
        case "cherry-pick": String(localized: "Aborted the cherry-pick.")
        case "revert": String(localized: "Aborted the revert.")
        default: String(localized: "Aborted the operation.")
        }
    }

    private static func finished(_ operation: String) -> String {
        switch operation {
        case "merge": String(localized: "The merge is finished.")
        case "rebase": String(localized: "The rebase is finished.")
        case "cherry-pick": String(localized: "The cherry-pick is finished.")
        case "revert": String(localized: "The revert is finished.")
        default: String(localized: "The operation is finished.")
        }
    }

    /// The split runs off the main actor: a long file with many changes takes a moment to walk.
    private func read(client: any MachineRequesting, path: String) async throws -> GitConflictFile {
        let answer = try await client.request(
            .gitConflict, payload: .object(["cwd": .string(cwd), "path": .string(path)])
        ).decoded(as: GitConflictDetail.self)
        return await Task.detached { GitConflictFile(answer: answer) }.value
    }

    /// A file read again after a refusal, so the next write goes over what stands on disk now.
    private func reread(client: any MachineRequesting, path: String) async {
        guard let before = files[path], let after = try? await read(client: client, path: path) else { return }
        if before.sameBlocks(as: after) {
            files[path] = before.reread(hash: after.hash)
        } else {
            files[path] = after
            drafts[path] = draft(path).carried(from: before, to: after)
            note = String(
                localized: "The file changed on the machine. Ruimte read it again and kept the answers that still fit.")
        }
    }
}
