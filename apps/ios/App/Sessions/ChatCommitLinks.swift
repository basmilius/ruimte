import Foundation
import RuimtePulsar
import RuimteTransport
import SwiftUI

/// A commit the machine has, for a hash an agent wrote down.
struct ChatFoundCommit: Equatable {
    let sha: String
    let subject: String
    /// The checkout that has it.
    let cwd: String
}

/// The commits a chat's replies name in inline code, as `commit-links.ts` of the desktop finds them: the hashes of one
/// pass over the screen go in one request, and a hash becomes a link once the machine knows it.
@MainActor @Observable final class ChatCommitLinks {
    private var found: [Question: ChatFoundCommit] = [:]
    /// Set when a commit that was tapped is gone from the machine.
    var gone = false
    @ObservationIgnored private var askedAt: [Question: Date] = [:]
    /// The requests under way, for a test to wait on.
    @ObservationIgnored private(set) var reading: Task<Void, Never>?
    @ObservationIgnored private var waiting: [Place: Set<String>] = [:]
    @ObservationIgnored private let now: () -> Date

    /// Most hashes the machine takes in one request.
    private static let batch = 100
    /// A hash that named nothing may name a commit later, such as one a fetch brings in.
    private static let askAgain: TimeInterval = 60

    private struct Place: Hashable {
        let cwd: String
        let folder: String?
    }

    /// A hash may name a commit in one place and nothing, or another commit, in the next.
    private struct Question: Hashable {
        let hash: String
        let place: Place
    }

    init(now: @escaping () -> Date = { .now }) {
        self.now = now
    }

    /// Whether inline code reads as an abbreviated or whole hash. A number or a word of these letters alone is hardly
    /// ever a commit, and each hash is a question to the machine.
    nonisolated static func isHash(_ text: String) -> Bool {
        text.wholeMatch(of: /(?=.*[a-f])(?=.*[0-9])[0-9a-f]{7,40}/) != nil
    }

    /// The hashes in inline code that is no link yet.
    nonisolated static func hashes(in text: AttributedString) -> [String] {
        text.runs[\.inlinePresentationIntent, \.link].filter { $0.0?.contains(.code) == true && $0.1 == nil }
            .map { String(text[$0.2].characters) }.filter(isHash)
    }

    nonisolated static func url(_ hash: String) -> URL? { URL(string: "ruimte-commit:\(hash)") }

    nonisolated static func hash(from url: URL) -> String? {
        guard url.scheme == "ruimte-commit" else { return nil }
        return String(url.absoluteString.dropFirst("ruimte-commit:".count))
    }

    func commit(_ hash: String, cwd: String, folder: String?) -> ChatFoundCommit? {
        found[Question(hash: hash, place: Place(cwd: cwd, folder: folder))]
    }

    func look(for hashes: [String], cwd: String, folder: String?, client: any MachineRequesting) {
        guard !cwd.isEmpty, client.machineAnswers(.gitFindCommits) else { return }
        let time = now()
        let place = Place(cwd: cwd, folder: folder)
        let wanted = hashes.filter { hash in
            let question = Question(hash: hash, place: place)
            return found[question] == nil
                && askedAt[question].map { time.timeIntervalSince($0) >= Self.askAgain } != false
        }
        guard !wanted.isEmpty else { return }
        for hash in wanted { askedAt[Question(hash: hash, place: place)] = time }
        let first = waiting.isEmpty
        waiting[place, default: []].formUnion(wanted)
        if first { reading = Task { await flush(client) } }
    }

    /// The commit behind a tapped hash where the machine has it now, since the worktree it was found in may be gone. A
    /// machine that does not answer says nothing about the commit, so that opens where it was.
    func open(_ hash: String, cwd: String, folder: String?, client: any MachineRequesting) async -> ChatFoundCommit? {
        let question = Question(hash: hash, place: Place(cwd: cwd, folder: folder))
        guard let known = found[question] else { return nil }
        // By its full name, since a short one may fit another commit by now.
        guard let answer = await find([known.sha], in: question.place, client: client) else {
            return known
        }
        guard let commit = answer[known.sha] else {
            found[question] = nil
            askedAt[question] = now()
            gone = true
            return nil
        }
        found[question] = commit
        return commit
    }

    private func flush(_ client: any MachineRequesting) async {
        let batches = waiting
        waiting = [:]
        for (place, hashes) in batches {
            let all = hashes.sorted()
            for start in stride(from: 0, to: all.count, by: Self.batch) {
                let part = Array(all[start..<min(start + Self.batch, all.count)])
                guard let commits = await find(part, in: place, client: client) else {
                    for hash in part { askedAt[Question(hash: hash, place: place)] = nil }
                    continue
                }
                for (hash, commit) in commits { found[Question(hash: hash, place: place)] = commit }
            }
        }
    }

    /// The commits the machine has among these hashes, by the hash as it was asked, or nil when it did not answer.
    private func find(
        _ hashes: [String], in place: Place, client: any MachineRequesting
    ) async -> [String: ChatFoundCommit]? {
        guard client.machineAnswers(.gitFindCommits) else { return nil }
        var payload: [String: JSONValue] = [
            "cwd": .string(place.cwd), "hashes": .array(hashes.map(JSONValue.string)),
        ]
        if let folder = place.folder { payload["folder"] = .string(folder) }
        guard let answer = try? await client.request(.gitFindCommits, payload: .object(payload)) else { return nil }
        var commits: [String: ChatFoundCommit] = [:]
        for commit in answer["commits"]?.arrayValue ?? [] {
            guard let hash = commit["hash"]?.stringValue, let sha = commit["sha"]?.stringValue,
                let cwd = commit["cwd"]?.stringValue
            else { continue }
            commits[hash] = ChatFoundCommit(sha: sha, subject: commit["subject"]?.stringValue ?? "", cwd: cwd)
        }
        return commits
    }
}
