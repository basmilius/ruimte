import Observation
import RuimtePulsar
import RuimteShared
import RuimteTransport
import SwiftUI

/// The history of one or more checkouts, read a page at a time and merged newest first.
@MainActor @Observable final class GitHistoryModel {
    private(set) var logs: [GitLoadedLog] = []
    private(set) var loading = true
    private(set) var paging = false
    var problem: String?
    /// Why the next page did not come, beside the button that asks for it again.
    private(set) var pagingProblem: String?

    static let page = 30
    /// The most commits a machine answers with at once.
    private static let limit = 200

    /// Counts the loads that started, so one that a newer one overtook writes nothing.
    @ObservationIgnored private var loads = 0
    /// Counts the loads that landed, so a further page of the log they replaced is dropped.
    @ObservationIgnored private var landed = 0

    var merged: (rows: [GitLogRow], more: Bool) { GitPanel.mergeLogs(logs) }

    /// Reads the log from the top, as far down as it was already on screen.
    func load(client: any MachineRequesting, sources: [GitCheckout]) async {
        loads += 1
        let attempt = loads
        loading = logs.isEmpty
        defer { if attempt == loads { loading = false } }
        let depths = Dictionary(uniqueKeysWithValues: logs.map { ($0.cwd, $0.commits.count) })
        var loaded: [GitLoadedLog] = []
        var failures = 0
        for checkout in sources {
            let depth = min(max(Self.page, depths[checkout.path] ?? 0), Self.limit)
            do {
                let answer = try await client.request(
                    .gitLog, payload: .object(["cwd": .string(checkout.path), "limit": .number(Double(depth))])
                ).decoded(as: GitLogResult.self)
                loaded.append(
                    GitLoadedLog(
                        cwd: checkout.path, repo: checkout.label, commits: answer.commits, cursor: answer.cursor))
            } catch is CancellationError {
                return
            } catch {
                failures += 1
            }
        }
        guard attempt == loads, !Task.isCancelled else { return }
        landed += 1
        // Only a folder where not one repository answered has nothing to say but the failure.
        problem = failures > 0 && loaded.isEmpty ? String(localized: "Could not read the history.") : nil
        pagingProblem = nil
        logs = loaded
    }

    /// The next page of every repository that still has one, which is one step down the whole log.
    func loadMore(client: any MachineRequesting) async {
        guard !paging else { return }
        paging = true
        defer { paging = false }
        let read = landed
        var failure: String?
        var next: [GitLoadedLog] = []
        for log in logs {
            guard let cursor = log.cursor else {
                next.append(log)
                continue
            }
            var updated = log
            do {
                let answer = try await client.request(
                    .gitLog,
                    payload: .object([
                        "cwd": .string(log.cwd), "limit": .number(Double(Self.page)), "cursor": .string(cursor),
                    ])
                ).decoded(as: GitLogResult.self)
                updated.commits += answer.commits
                updated.cursor = answer.cursor
            } catch is CancellationError {
                return
            } catch {
                failure = error.localizedDescription
            }
            next.append(updated)
        }
        guard read == landed else { return }
        pagingProblem = failure
        logs = next
    }
}

/// The rows of a history, for the foot of the git sheet and the history page of one repository. A row
/// opens the whole commit's diff.
struct GitHistoryRows: View {
    let client: any MachineRequesting
    let history: GitHistoryModel
    let named: Bool
    let reload: () -> Void
    let onOpen: (GitDiffTarget) -> Void

    var body: some View {
        let merged = history.merged
        if let problem = history.problem {
            VStack(alignment: .leading, spacing: 12) {
                Label(problem, lucideIcon: "triangle-alert").foregroundStyle(MobileStyle.statusError)
                Button("Try again", action: reload)
            }.padding(.vertical, 8)
        }
        if history.loading {
            MobileLoadingRow(String(localized: "Loading")).frame(maxWidth: .infinity).padding()
        } else if merged.rows.isEmpty && history.problem == nil {
            ContentUnavailableView(String(localized: "No commits yet"), lucideIcon: "git-commit-horizontal")
        }
        // A TimelineView would fold the rows into one row of the list; the history reads again on every change.
        let now = Date.now
        ForEach(GitPanel.historyDays(merged.rows, now: now)) { day in
            PageSection(title: day.title, topSpace: MobileSpacing.small) { EmptyView() }.pageListRows()
            ForEach(day.rows) { row in
                commitRow(row, now: now)
            }
        }
        if merged.more {
            VStack(spacing: MobileSpacing.small) {
                if let problem = history.pagingProblem, !history.paging {
                    Label(problem, lucideIcon: "triangle-alert").font(.caption).foregroundStyle(MobileStyle.statusError)
                }
                if history.paging {
                    Spinner(size: 14, label: String(localized: "Loading more commits")).foregroundStyle(
                        MobileStyle.muted)
                } else {
                    Button("Load more") { Task { await history.loadMore(client: client) } }
                }
            }.frame(maxWidth: .infinity)
        }
    }

    /// The author's initial, the subject on one line, the branch that points at it, and when; the hash is a long
    /// press away.
    private func commitRow(_ row: GitLogRow, now: Date) -> some View {
        let target = GitDiffTarget(cwd: row.cwd, path: nil, staged: false, commit: row.commit.hash)
        return Button {
            onOpen(target)
        } label: {
            PageRow(title: row.commit.subject, subtitle: named ? row.repo : nil) {
                Text(verbatim: String(row.commit.author.prefix(1)).uppercased())
                    .font(.caption2.weight(.bold))
                    .foregroundStyle(MobileStyle.muted)
                    .frame(width: 22, height: 22)
                    .background(MobileStyle.fill, in: .circle)
                    .frame(width: PageMetrics.glyph)
                    .accessibilityLabel(row.commit.author)
            } trailing: {
                HStack(spacing: MobileSpacing.small) {
                    if let branch = row.commit.refs.first {
                        GitRefChip(name: branch, pushed: row.commit.remoteRefs?.isEmpty == false)
                    }
                    Text(verbatim: GitPanel.historyTime(row.at, now: now))
                }
            }
        }
        .buttonStyle(.plain)
        .markedBeside(target)
        .pageListRows()
        .contextMenu {
            Button(String(localized: "Copy hash"), lucideIcon: "copy") {
                UIPasteboard.general.string = row.commit.hash
            }
            Button(String(localized: "Copy subject"), lucideIcon: "copy") {
                UIPasteboard.general.string = row.commit.subject
            }
        }
    }
}

/// A branch on a commit, with a cloud once the remote has it too.
struct GitRefChip: View {
    let name: String
    let pushed: Bool

    var body: some View {
        HStack(spacing: 4) {
            if pushed {
                LucideIcon(name: "cloud", size: 11).accessibilityLabel("On the remote")
            }
            Text(verbatim: name).font(.caption.monospaced()).lineLimit(1)
        }
        .foregroundStyle(MobileStyle.muted)
        .padding(.horizontal, 7)
        .padding(.vertical, 2)
        .background(MobileStyle.fill, in: .capsule)
    }
}

struct GitLogPage: View {
    let client: any MachineRequesting
    let repositories: GitRepositories
    let only: String
    @State private var history = GitHistoryModel()
    @State private var diff: GitDiffTarget?

    private var sources: [GitCheckout] { repositories.checkouts.filter { $0.path == only } }

    var body: some View {
        PageList {
            GitHistoryRows(
                client: client, history: history, named: false,
                reload: { Task { await history.load(client: client, sources: sources) } },
                onOpen: { diff = $0 })
        }
        .navigationTitle(repositories.checkout(only)?.label ?? String(localized: "History"))
        .navigationBarTitleDisplayMode(.inline)
        .contentDestination(item: $diff) { target in GitDiffPage(client: client, target: target) }
        .task(id: repositories.revision) { await history.load(client: client, sources: sources) }
        .refreshable { await history.load(client: client, sources: sources) }
    }
}
