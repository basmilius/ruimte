import RuimtePulsar
import RuimteShared
import RuimteTransport
import XCTest

@testable import Ruimte

/// Whose work a worktree holds, where it stands in the list and what its tests say.
@MainActor final class WorktreeEntryTests: XCTestCase {
    private let attention = AttentionStore(client: ScriptedMachine())
    private let tasks = TaskStore(client: ScriptedMachine())

    private func chat(_ id: String, _ fields: [String: JSONValue]) {
        attention.receive(chat: id, info: ChatWire.info(["chatId": .string(id)].merging(fields) { $1 }).chatInfo)
    }

    private func turns(_ count: Double) -> JSONValue {
        .object([
            "contextTokens": .number(0), "contextWindow": .null, "costUsd": .number(0), "turns": .number(count),
        ])
    }

    private func agents(_ views: [JSONValue] = []) -> [ProjectAgent] {
        ProjectAgents.all(
            views: ProjectWire.stored(views), tasks: tasks, projectID: "p", attention: attention)
    }

    private func view(_ id: String, _ name: String, cwd: String) -> JSONValue {
        .object([
            "id": .string(id), "kind": .string("chat"), "name": .string(name),
            "node": .object(["cwd": .string(cwd), "provider": .string("claude")]),
        ])
    }

    private func worktree(
        node: String? = nil, operation: String? = nil, tests: WorktreeTests? = nil, missing: Bool = false
    ) -> GitWorktree {
        GitWorktree(
            path: "/wt/lexer", branch: "lexer", nodeId: node, missing: missing,
            work: WorktreeWork(changed: 0, untracked: 0, ahead: 0, operation: operation), tests: tests)
    }

    private func result(
        exit: Int64 = 0, changed: Bool = false, since: Int64? = nil, ended: Double = 0
    ) -> WorktreeTestsResult {
        WorktreeTestsResult(
            launchId: "l", name: "Unit", exitCode: exit, endedAt: ended, commit: "0123456789", changed: changed,
            commitsSince: since)
    }

    func testAHiddenAgentIsFoundByItsTaskAndTheFolderOfItsChat() {
        tasks.put(TaskWire.task("t1", parent: "main", child: "hidden", status: "done", settled: 9))
        chat("hidden", ["cwd": .string("/wt/lexer/apps"), "provider": .string("codex"), "usage": turns(2)])
        let entry = WorktreeEntry(worktree(), agents: agents([view("main", "Shopping list", cwd: "/work")]))
        XCTAssertEqual(entry.title, "Task t1")
        XCTAssertEqual(entry.agent?.openedBy, "main")
        XCTAssertEqual(entry.agent?.provider, "codex")
        XCTAssertEqual(entry.group, .finished)
        XCTAssertEqual(entry.since, 9)
    }

    func testAFolderNextToTheWorktreeIsNotInIt() {
        let entry = WorktreeEntry(worktree(), agents: agents([view("a", "Other", cwd: "/wt/lexer-2")]))
        XCTAssertEqual(entry.title, "lexer")
        XCTAssertEqual(entry.group, .noAgent)
    }

    func testTheAgentThatWaitsStandsFirstAndSaysOnWhat() {
        let views = [view("a", "Busy", cwd: "/wt/lexer"), view("b", "Asking", cwd: "/wt/lexer")]
        chat("a", ["status": .string("running")])
        chat(
            "b",
            [
                "status": .string("needs-you"),
                "requests": .array([
                    .object([
                        "requestId": .string("r"), "itemId": .string("i"), "kind": .string("question"),
                        "createdAt": .number(1),
                    ]),
                    .object([
                        "requestId": .string("s"), "itemId": .string("j"), "kind": .string("approval"),
                        "createdAt": .number(2),
                    ]),
                ]),
            ])
        let entry = WorktreeEntry(worktree(node: "a"), agents: agents(views))
        XCTAssertEqual(entry.title, "Asking, Busy")
        XCTAssertEqual(entry.group, .needsYou)
        XCTAssertEqual(entry.wait, .approval)
        XCTAssertTrue(entry.isWorking)
    }

    func testAChatWaitsForAChildThatStandsElsewhere() {
        tasks.put(TaskWire.task(parent: "a", child: "c"))
        chat("a", ["cwd": .string("/wt/lexer"), "usage": turns(1)])
        chat("c", ["cwd": .string("/wt/other"), "status": .string("needs-you")])
        let all = agents([view("a", "Parent", cwd: "/wt/lexer")])
        XCTAssertEqual(WorktreeEntry(worktree(), agents: all).wait, .other)

        chat("c", ["cwd": .string("/wt/lexer"), "status": .string("needs-you")])
        let together = agents([view("a", "Parent", cwd: "/wt/lexer")])
        XCTAssertEqual(WorktreeEntry(worktree(), agents: together).agent?.id, "c")
    }

    func testTheGroupsStandInTheOrderOfTheDesktop() {
        let failed = WorktreeTests(result: result(exit: 1, ended: 5))
        chat("a", ["usage": turns(1), "cwd": .string("/wt/lexer")])
        let done = agents([view("a", "Done", cwd: "/wt/lexer")])
        XCTAssertEqual(WorktreeEntry(worktree(), agents: done).group, .finished)
        XCTAssertEqual(WorktreeEntry(worktree(tests: failed), agents: done).group, .failed)
        XCTAssertEqual(WorktreeEntry(worktree(tests: failed), agents: done).since, 5)
        XCTAssertEqual(WorktreeEntry(worktree(operation: "merge", tests: failed), agents: done).group, .needsYou)

        chat("a", ["status": .string("running"), "cwd": .string("/wt/lexer")])
        let busy = agents([view("a", "Busy", cwd: "/wt/lexer")])
        XCTAssertEqual(WorktreeEntry(worktree(), agents: busy).group, .working)
        XCTAssertEqual(WorktreeEntry(worktree(operation: "merge"), agents: busy).group, .working)

        chat("a", ["cwd": .string("/wt/lexer")])
        let new = agents([view("a", "New", cwd: "/wt/lexer")])
        XCTAssertEqual(WorktreeEntry(worktree(), agents: new).group, .noAgent)

        let groups = WorktreeEntry.grouped([worktree(), worktree(operation: "merge")], agents: [])
        XCTAssertEqual(groups.map(\.group), [.needsYou, .noAgent])
    }

    func testAPersonWritesToTheFirstOpenerThatTakesWork() {
        tasks.put(TaskWire.task("t1", parent: "main", child: "mid", status: "cancelled"))
        tasks.put(TaskWire.task("t2", parent: "mid", child: "leaf", status: "cancelled"))
        chat("mid", [:])
        chat("leaf", [:])
        let all = agents([view("main", "Main", cwd: "/work")])
        XCTAssertEqual(ProjectAgents.writtenTo("leaf", among: all)?.id, "main")
        XCTAssertNil(ProjectAgents.writtenTo("leaf", among: agents()))
    }

    func testTheSizeCountsFilesCommitsAndWhatIsLoose() {
        let size = WorktreeSize(files: 12, added: 3, deleted: 1)
        let full = GitWorktree(
            path: "/wt", branch: "b", work: WorktreeWork(changed: 1, untracked: 1, ahead: 5), size: size)
        XCTAssertEqual(full.sizeSentence, "12 files in 5 commits, 2 not committed")
        let clean = GitWorktree(path: "/wt", branch: "b", size: WorktreeSize(files: 1, added: 1, deleted: 0))
        XCTAssertEqual(clean.sizeSentence, "1 file")
        XCTAssertNil(GitWorktree(path: "/wt", branch: "b").sizeSentence)
    }

    func testTheTestsReadAsOnTheDesktop() {
        let now = Date(timeIntervalSince1970: 3 * 60)
        let english = FormatLocale(region: Locale(identifier: "en_US"), language: Locale(identifier: "en"))
        let read = { (tests: WorktreeTests) in WorktreeTestsReading(tests, now: now, locale: english) }

        XCTAssertEqual(read(WorktreeTests()).tone, .none)
        XCTAssertEqual(read(WorktreeTests()).text, "Not tested")

        let passed = read(WorktreeTests(result: result()))
        XCTAssertEqual(passed.tone, .passed)
        XCTAssertEqual(passed.text, "Unit passed on 0123456")
        XCTAssertEqual(passed.detail?.hasSuffix("Nothing changed since."), true)

        let failed = read(WorktreeTests(result: result(exit: 2, changed: true, since: 1)))
        XCTAssertEqual(failed.tone, .failed)
        XCTAssertEqual(failed.text, "Unit failed 1 commit ago")
        XCTAssertEqual(failed.detail?.hasPrefix("Exit code 2, "), true)

        let old = read(WorktreeTests(result: result(changed: true)))
        XCTAssertEqual(old.tone, .old)
        XCTAssertEqual(old.text, "Files changed since Unit passed")
        XCTAssertEqual(old.detail?.hasSuffix("The newest work is not tested."), true)

        let pending = { WorktreeTestsPending(state: $0, launchId: "l", name: "Unit") }
        let running = read(WorktreeTests(pending: pending(.running), result: result(exit: 1)))
        XCTAssertEqual(running.tone, .running)
        XCTAssertEqual(running.text, "Running Unit")
        XCTAssertEqual(running.detail, "Before that: Unit failed on 0123456")
        XCTAssertEqual(read(WorktreeTests(pending: pending(.waiting))).text, "Waiting to run Unit")
        XCTAssertEqual(read(WorktreeTests(pending: pending(.approval))).tone, .approval)
    }

    func testAMergeStopsWhoWorksAndWhoIsOpenInAWorktreeThatGoes() {
        let busy = ProjectAgent(id: "a", title: "Busy", working: true, live: true)
        let idle = ProjectAgent(id: "b", title: "Idle", live: true)
        XCTAssertEqual(
            GitWorktreeStopping([busy, idle], remove: true).line(ended: 0),
            "Busy is still working. Merging stops it first.")
        XCTAssertEqual(
            GitWorktreeStopping([busy], remove: true).line(ended: 1),
            "Busy is still working. Merging stops it first, with 1 agent it opened.")
        XCTAssertTrue(GitWorktreeStopping([idle], remove: true).stops)
        XCTAssertFalse(GitWorktreeStopping([idle], remove: false).stops)
        XCTAssertNil(GitWorktreeStopping([idle], remove: false).line(ended: 0))
        XCTAssertEqual(GitWorktreeText.mergeButton(stops: false, testsFailed: false), "Merge")
        XCTAssertEqual(GitWorktreeText.mergeButton(stops: false, testsFailed: true), "Merge anyway")
        XCTAssertEqual(GitWorktreeText.mergeButton(stops: true, testsFailed: true), "Stop and merge anyway")
    }

    func testEveryStateOfTheTestsHasAnIcon() {
        for tone in WorktreeTestsReading.Tone.allCases {
            XCTAssertNotNil(LucideNames.icon(named: tone.icon), tone.icon)
        }
    }
}
