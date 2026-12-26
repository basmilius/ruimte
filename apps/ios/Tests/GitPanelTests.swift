import RuimtePulsar
import SwiftUI
import XCTest

@testable import Ruimte

final class GitPanelTests: XCTestCase {
    func testAnAmendRewritesTheOneRepositoryWithSomethingStagedOrTheOnlyOne() {
        let staged = GitWire.checkout("app", ["staged"])
        let changed = GitWire.checkout("lib", ["unstaged"])
        XCTAssertEqual(GitPanel.amendTarget([staged, changed])?.label, "app")
        XCTAssertNil(GitPanel.amendTarget([staged, GitWire.checkout("web", ["staged"])]))
        // Nothing staged anywhere: only a lone repository's last commit, which an amend may reword.
        XCTAssertEqual(GitPanel.amendTarget([GitWire.checkout("app", [])])?.label, "app")
        XCTAssertNil(GitPanel.amendTarget([changed, GitWire.checkout("web", [])]))
    }

    func testTheUntrackedFolderARepositoryShowsUpAsInTheOneAboveItIsDropped() {
        let before = GitWire.status([
            "files": .array([GitWire.file("inner/", "untracked"), GitWire.file("a.ts", "unstaged")])
        ])
        let after = GitPanel.withoutNestedRepos(before, root: "/work/app", others: ["/work/app", "/work/app/inner"])
        XCTAssertEqual(after.files.map(\.path), ["a.ts"])
    }

    func testATrackedChangeAtThatPathStaysBecauseThatIsWhatASubmoduleGitlinkIs() {
        let before = GitWire.status(["files": .array([GitWire.file("inner", "unstaged")])])
        let after = GitPanel.withoutNestedRepos(before, root: "/work/app", others: ["/work/app", "/work/app/inner"])
        XCTAssertEqual(after.files.map(\.path), ["inner"])
    }

    func testACheckoutWithNothingInsideItKeepsTheStatusItWasGiven() {
        let before = GitWire.status(["files": .array([GitWire.file("a.ts", "untracked")])])
        XCTAssertEqual(
            GitPanel.withoutNestedRepos(before, root: "/work/app/inner", others: ["/work/app", "/work/app/inner"]),
            before)
    }

    func testEveryRepositoryWithSomethingStagedTakesTheCommit() {
        let plan = GitPanel.commitTargets([
            GitWire.checkout("one", ["staged"]), GitWire.checkout("two", ["unstaged"]),
            GitWire.checkout("three", ["staged", "unstaged"]),
        ])
        XCTAssertEqual(plan.targets.map(\.label), ["one", "three"])
        XCTAssertFalse(plan.stageAll)
    }

    func testASingleRepositoryWithNothingStagedIsTheCommitThatStagesFirst() {
        let plan = GitPanel.commitTargets([GitWire.checkout("one", ["unstaged"])])
        XCTAssertEqual(plan.targets.map(\.label), ["one"])
        XCTAssertTrue(plan.stageAll)
    }

    func testTwoRepositoriesWithNothingStagedHaveNoCommitToMakeYet() {
        XCTAssertTrue(
            GitPanel.commitTargets([GitWire.checkout("one", ["unstaged"]), GitWire.checkout("two", ["untracked"])])
                .targets.isEmpty)
        XCTAssertTrue(GitPanel.commitTargets([GitWire.checkout("one", [])]).targets.isEmpty)
    }

    func testAPushMovesOnlyWhatIsAheadAndPublishesABranchGitHasNeverSeen() {
        let entries = GitPanel.pushable([
            GitWire.checkout("one", [], ahead: 2), GitWire.checkout("two", []),
            GitWire.checkout("three", [], upstream: nil),
        ])
        XCTAssertEqual(
            entries.map { ($0.checkout.label, $0.kind) }.map { "\($0.0):\($0.1)" }, ["one:push", "three:publish"])
    }

    private func log(_ repo: String, _ ats: [Double], cursor: String?) -> GitLoadedLog {
        GitLoadedLog(
            cwd: "/work/\(repo)", repo: repo,
            commits: ats.map {
                GitCommit(
                    hash: "\(repo)-\($0)", shortHash: repo, subject: "s", author: "Ada", at: Int64($0), refs: [])
            }, cursor: cursor)
    }

    func testTheLogsOfSeveralRepositoriesReadAsOneHistoryNewestFirst() {
        let merged = GitPanel.mergeLogs([log("one", [500, 400], cursor: nil), log("two", [450, 300], cursor: nil)])
        XCTAssertEqual(merged.rows.map(\.at), [500, 450, 400, 300])
        XCTAssertEqual(merged.rows.map(\.repo), ["one", "two", "one", "two"])
        XCTAssertFalse(merged.more)
    }

    func testRowsALaterPageCouldStillSlipAboveWaitForThatPage() {
        // `one` has more to give below 400, so nothing older than 400 can be placed yet.
        let merged = GitPanel.mergeLogs([log("one", [500, 400], cursor: "2"), log("two", [450, 300], cursor: nil)])
        XCTAssertEqual(merged.rows.map(\.at), [500, 450, 400])
        XCTAssertTrue(merged.more)
    }

    func testAHistoryReadsADayAtATime() throws {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = try XCTUnwrap(TimeZone(identifier: "UTC"))
        // Noon on a Tuesday; the commits are from this morning, last night and a week before.
        let now = Date(timeIntervalSince1970: 1_765_281_600)
        let hour = 3_600.0
        let at = [
            now.timeIntervalSince1970 - 2 * hour, now.timeIntervalSince1970 - 20 * hour,
            now.timeIntervalSince1970 - 170 * hour,
        ]
        let rows = GitPanel.mergeLogs([log("one", at, cursor: nil)]).rows
        let days = GitPanel.historyDays(rows, now: now, calendar: calendar)
        XCTAssertEqual(days.map(\.rows.count), [1, 1, 1])
        XCTAssertEqual(days.prefix(2).map(\.title), ["Today", "Yesterday"])
        XCTAssertEqual(GitPanel.historyTime(at[0], now: now, calendar: calendar), "2h")
        XCTAssertNotEqual(GitPanel.historyTime(at[1], now: now, calendar: calendar), "20h")
    }

    func testALineThatStartsLikeAFileHeaderIsStillAChange() {
        let lines = GitPatch.lines(
            """
            diff --git a/q.sql b/q.sql
            index 1111111..2222222 100644
            --- a/q.sql
            +++ b/q.sql
            @@ -1,3 +1,3 @@
             select 1;
            --- old comment
            +++count;
             select 2;

            """)
        XCTAssertEqual(lines.map(\.kind), [.meta, .meta, .meta, .meta, .hunk, .context, .removed, .added, .context])
        XCTAssertEqual(lines[6], GitPatchLine(kind: .removed, text: "-- old comment", old: 2))
        XCTAssertEqual(lines[7], GitPatchLine(kind: .added, text: "++count;", new: 2))
        XCTAssertEqual(lines[8], GitPatchLine(kind: .context, text: "select 2;", old: 3, new: 3))
    }

    func testAMissingFinalNewlineIsNoLineOfTheFile() {
        let lines = GitPatch.lines(
            "@@ -1 +1 @@\n-old\n\\ No newline at end of file\n+new\n\\ No newline at end of file\n")
        XCTAssertEqual(
            Array(lines.dropFirst()),
            [GitPatchLine(kind: .removed, text: "old", old: 1), GitPatchLine(kind: .added, text: "new", new: 1)])
    }

    @MainActor func testALongLineFarBelowTheVisibleRowsOfAPatchStillScrollsSideways() async throws {
        let diff = (["@@ -1,300 +1,301 @@"] + Array(repeating: " short", count: 300) + [ChatDiffViewTests.long])
            .joined(separator: "\n")
        let scrollView = try await ChatDiffViewTests.horizontalScrollView(
            in: ScrollView([.horizontal, .vertical]) { GitPatchView(diff: diff) }.frame(width: 300, height: 200))
        XCTAssertGreaterThan(scrollView.contentSize.width, scrollView.bounds.width + 100)
    }
}
