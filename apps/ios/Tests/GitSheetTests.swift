import RuimtePulsar
import RuimteTransport
import SwiftUI
import UIKit
import XCTest

@testable import Ruimte

@MainActor
final class GitSheetTests: XCTestCase {
    func testThePillNamesTheBranchOfOneRepositoryAndCountsSeveral() {
        XCTAssertEqual(GitPanel.pillTitle([GitWire.checkout("app", branch: "ios-redesign")]), "ios-redesign")
        XCTAssertEqual(GitPanel.pillTitle([GitWire.checkout("app", branch: nil, detached: true)]), "Detached HEAD")
        XCTAssertEqual(GitPanel.pillTitle([GitWire.checkout("app", branch: nil)]), "No commits")
        XCTAssertEqual(
            GitPanel.pillTitle([GitWire.checkout("one"), GitWire.checkout("two"), GitWire.checkout("three")]), "3 repos"
        )
    }

    func testABranchThatMovedOnBothSidesHasDiverged() {
        XCTAssertTrue(GitPanel.diverged(GitWire.checkout("api", ahead: 2, behind: 1)))
        XCTAssertFalse(GitPanel.diverged(GitWire.checkout("api", ahead: 2)))
        XCTAssertFalse(GitPanel.diverged(GitWire.checkout("api", behind: 2)))
        XCTAssertEqual(GitPanel.repositoryState(GitWire.checkout("api", ahead: 2, behind: 1)), "diverged")
        XCTAssertEqual(GitPanel.repositoryState(GitWire.checkout("api", ["unstaged", "staged"])), "2 changed")
        XCTAssertEqual(GitPanel.repositoryState(GitWire.checkout("api")), "clean")
    }

    func testAPullSendsItsSelectedStrategyToTheRepository() async throws {
        let machine = ScriptedMachine.gitSheet()
        let repositories = GitRepositories()
        let window = try host(
            GitDivergedRow(
                client: machine, repositories: repositories, checkout: GitWire.checkout("api", ahead: 2, behind: 1),
                named: false))
        defer {
            window.close()
        }
        XCTAssertTrue(machine.sent.isEmpty)
        let activated = await activate("Rebase", in: window)
        XCTAssertTrue(activated)
        await machine.waitForRequest(.gitAction)
        let pull = machine.sent.first { $0.type == .gitAction }
        XCTAssertEqual(pull?.payload["kind"], .string("pull"))
        XCTAssertEqual(pull?.payload["strategy"], .string("rebase"))
        XCTAssertEqual(pull?.payload["cwd"], .string("/work/api"))
    }

    func testConfirmingARebaseSendsTheTargetAndClearsTheQuestion() async {
        let machine = ScriptedMachine.gitSheet()
        let actions = GitBranchActions(repositories: GitRepositories(), path: "/work/api")
        let pending = GitConfirmation.rebase(cwd: "/work/api", onto: "main")
        XCTAssertEqual(pending.title, "Rebase onto main?")
        XCTAssertEqual(pending.confirmLabel, "Rebase")
        actions.confirmation = pending
        XCTAssertTrue(machine.sent.isEmpty)
        await actions.confirm(client: machine, pending)
        let rebase = machine.sent.first { $0.type == .gitAction }
        XCTAssertEqual(rebase?.payload["kind"], .string("rebase"))
        XCTAssertEqual(rebase?.payload["ref"], .string("main"))
        XCTAssertEqual(rebase?.payload["cwd"], .string("/work/api"))
        XCTAssertNil(actions.confirmation)
    }

    func testOnlyGitsOwnRefusalToDeleteAnUnmergedBranchEarnsASecondAsk() async {
        let machine = ScriptedMachine()
        let actions = GitBranchActions(repositories: GitRepositories(), path: "/work/api")
        let pending = GitConfirmation.deleteBranch(cwd: "/work/api", ref: "old", force: false)
        machine.refusals[.gitAction] = "git-failed"
        await actions.confirm(client: machine, pending)
        XCTAssertNil(actions.confirmation)
        machine.refusals[.gitAction] = "branch-not-merged"
        await actions.confirm(client: machine, pending)
        guard case .deleteBranch(_, "old", true)? = actions.confirmation else {
            return XCTFail("The forced delete was not asked")
        }
    }

    func testAnOlderMachinesUnmergedRefusalStillEarnsASecondAsk() async {
        let machine = ScriptedMachine()
        let actions = GitBranchActions(repositories: GitRepositories(), path: "/work/api")
        machine.answers[.gitAction] = { _ in
            throw MachineClientError.server(code: "git-failed", message: "error: the branch 'old' is not fully merged")
        }
        await actions.confirm(client: machine, .deleteBranch(cwd: "/work/api", ref: "old", force: false))
        guard case .deleteBranch(_, "old", true)? = actions.confirmation else {
            return XCTFail("The forced delete was not asked")
        }
    }

    private func host<Content: View>(_ content: Content) throws -> UIWindow {
        try NativePresentationProbe.enableAccessibility()
        return UIWindow.showing(UIHostingController(rootView: content), size: CGSize(width: 402, height: 874))
    }

    private func activate(_ label: String, in window: UIWindow) async -> Bool {
        for _ in 0..<120 {
            await displayFrames()
            for element in NativePresentationProbe.elements(in: window) {
                if element.accessibilityLabel == label, element.accessibilityActivate() { return true }
            }
        }
        return false
    }

    func testAHaltedCheckoutSaysWhatWaits() {
        let halted = GitWire.checkout("app", ["conflicted", "conflicted", "staged"], operation: "rebase")
        XCTAssertEqual(GitHaltedText.title(halted), "A rebase waits on you")
    }

    func testWriteWithTheAgentFillsTheMessageFromTheStagedDiff() async {
        let machine = ScriptedMachine.gitSheet()
        let repositories = GitRepositories()
        let model = GitCommitModel(repositories: repositories)
        await model.write(client: machine)
        XCTAssertTrue(machine.sent.isEmpty, "Nothing is staged in a folder with no repository to write from")

        let staged = await GitSheetRepositories.with([GitWire.checkout("app", ["staged"])])
        let ready = GitCommitModel(repositories: staged)
        addTeardownBlock { await AgentDirectory.shared.reset() }
        XCTAssertEqual(ready.providerName, "an agent")
        await ready.loadProvider(client: machine)
        XCTAssertEqual(ready.providerName, "Claude Code")
        await ready.write(client: machine)
        XCTAssertEqual(ready.subject, "Share one backoff")
        XCTAssertEqual(ready.body, "Caps retries at 5.")
        let asked = machine.sent.first { $0.type == .gitSuggestMessage }
        XCTAssertEqual(asked?.payload["cwd"], .string("/work/app"))
        XCTAssertEqual(asked?.payload["provider"], .string("claude"))
    }

    func testStoppingTheAgentThatWritesTheMessageShowsNoProblem() async {
        let machine = ScriptedMachine()
        machine.refusals[.gitSuggestMessage] = "git-failed"
        let repositories = await GitSheetRepositories.with([GitWire.checkout("app", ["staged"])])
        let model = GitCommitModel(repositories: repositories)
        machine.hold(.gitSuggestMessage)
        let writing = Task { await model.write(client: machine) }
        await machine.waitForRequest(.gitSuggestMessage)
        await model.write(client: machine)
        machine.release(.gitSuggestMessage)
        await writing.value
        XCTAssertNil(repositories.problem)
        XCTAssertFalse(model.writing)
        XCTAssertEqual(machine.requests, [.gitSuggestMessage, .gitCancel])
        XCTAssertEqual(machine.sent[1].payload["actionId"], machine.sent[0].payload["actionId"])

        await model.write(client: machine)
        XCTAssertNotNil(repositories.problem, "A run nobody stopped still says why it failed")
    }

    func testAnAmendIsNotPushedAndCountsOnlyWhileThereIsOneCommitToRewrite() async {
        let machine = ScriptedMachine([
            .gitCapabilities: { _ in
                .object(["gh": .bool(false), "messageProvider": .null, "amend": .bool(true)])
            }
        ])
        let one = GitCommitModel(repositories: await GitSheetRepositories.with([GitWire.checkout("app", ["unstaged"])]))
        await one.loadProvider(client: machine)
        one.subject = "Share one backoff"
        XCTAssertTrue(one.canPush)
        XCTAssertTrue(one.stagesAll)
        await one.setAmending(true, client: machine)
        XCTAssertTrue(one.ready)
        XCTAssertFalse(one.canPush)
        XCTAssertFalse(one.stagesAll)
        XCTAssertTrue(one.files.isEmpty)

        let two = GitCommitModel(
            repositories: await GitSheetRepositories.with([
                GitWire.checkout("one", ["staged"]), GitWire.checkout("two", ["staged"]),
            ]))
        await two.loadProvider(client: machine)
        two.subject = "Share one backoff"
        await two.setAmending(true, client: machine)
        XCTAssertFalse(two.amendsNow)
        XCTAssertTrue(two.canPush)
        XCTAssertFalse(two.canWrite, "Two staged repositories have no one diff to write from")
    }

    func testADiscardThatFailedIsNotAnEmptyOne() async {
        let machine = ScriptedMachine([.gitDiscard: { _ in .object(["stash": .null]) }])
        let repositories = await GitSheetRepositories.with([GitWire.checkout("app", ["unstaged"])])
        let empty = await repositories.discard(client: machine, cwd: "/work/app", path: "0.ts")
        XCTAssertEqual(empty, GitDiscardResult(stash: nil))
        machine.refusals[.gitDiscard] = "git-failed"
        let refused = await repositories.discard(client: machine, cwd: "/work/app", path: "0.ts")
        XCTAssertNil(refused)
        XCTAssertNotNil(repositories.problem)
    }

    func testStagingWhileAnotherActionRunsSaysItDidNothing() async {
        let machine = ScriptedMachine()
        let repositories = await GitSheetRepositories.with([GitWire.checkout("app", ["unstaged"])])
        repositories.busy = true
        let skipped = await repositories.stage(client: machine, cwd: "/work/app", paths: ["0.ts"], staged: true)
        XCTAssertFalse(skipped)
        repositories.busy = false
        let done = await repositories.stage(client: machine, cwd: "/work/app", paths: ["0.ts"], staged: true)
        XCTAssertTrue(done)
    }

    func testAFolderOfChangesLiesUnderItsRepositoryHoweverDeepThatStands() throws {
        let checkout = GitWire.checkout("libs/core", ["unstaged"])
        let folder = try XCTUnwrap(GitChangeTree.folder(key: "libs/core/src", in: checkout, named: true))
        XCTAssertEqual(folder.absolute, "/work/libs/core/src")
        XCTAssertEqual(folder.relative, "src")
        XCTAssertNil(GitChangeTree.folder(key: "libs/core", in: checkout, named: true))
        XCTAssertNil(GitChangeTree.folder(key: "libs", in: checkout, named: true))
        XCTAssertEqual(GitChangeTree.folder(key: "src/api", in: checkout, named: false)?.relative, "src/api")
    }

    func testAFileOpenedAgainstTheLastCommitCanStillBeComparedWithTheBaseBranch() {
        var target = GitDiffTarget(cwd: "/work/app", path: "a.ts", staged: false, commit: nil, base: "HEAD")
        XCTAssertEqual(target.comparison, "Against the working tree")
        XCTAssertEqual(target.request(showWhitespace: true)["base"], .string("HEAD"))
        target.againstBase = true
        XCTAssertEqual(target.comparison, "Against the base branch")
        XCTAssertEqual(target.request(showWhitespace: true)["scope"], .string("base"))
        XCTAssertNil(target.request(showWhitespace: true)["base"])
    }

    func testEveryStatusThatLandsSendsTheHistoryBackToTheMachine() async {
        let machine = ScriptedMachine.gitSheet()
        let repositories = await GitSheetRepositories.with([GitWire.checkout("app", ["staged"])])
        let opened = repositories.revision
        let model = GitCommitModel(repositories: repositories)
        model.subject = "Share one backoff"
        _ = await model.commit(client: machine, push: false)
        XCTAssertGreaterThan(repositories.revision, opened)
        let committed = repositories.revision
        await repositories.act(client: machine, cwd: "/work/app", kind: "pull")
        XCTAssertGreaterThan(repositories.revision, committed)
    }

    func testAPageOfAnOlderLogIsDroppedOnceTheLogWasReadAgain() async {
        let machine = GitLogMachine()
        let history = GitHistoryModel()
        let sources = [GitWire.checkout("app")]
        await history.load(client: machine, sources: sources)
        XCTAssertEqual(history.merged.rows.map(\.commit.hash), ["old"])
        machine.beforeNextPage = {
            machine.newest = "new"
            await history.load(client: machine, sources: sources)
        }
        await history.loadMore(client: machine)
        XCTAssertEqual(history.merged.rows.map(\.commit.hash), ["new"])
        XCTAssertFalse(history.paging)

        machine.beforeNextPage = nil
        await history.loadMore(client: machine)
        XCTAssertEqual(history.merged.rows.map(\.commit.hash), ["new", "older"])
    }

    func testAPageThatDidNotComeSaysWhyAndCanBeAskedForAgain() async {
        let machine = GitLogMachine()
        let history = GitHistoryModel()
        await history.load(client: machine, sources: [GitWire.checkout("app")])
        machine.beforeNextPage = { throw URLError(.timedOut) }
        await history.loadMore(client: machine)
        XCTAssertEqual(history.pagingProblem, URLError(.timedOut).localizedDescription)
        XCTAssertTrue(history.merged.more)

        machine.beforeNextPage = nil
        await history.loadMore(client: machine)
        XCTAssertNil(history.pagingProblem)
        XCTAssertEqual(history.merged.rows.map(\.commit.hash), ["old", "older"])
    }

    func testBranchesThatCouldNotBeReadSayWhyAndKeepWhatWasThere() async {
        let answer: JSONValue = .object([
            "refs": .array([
                .object([
                    "name": .string("main"), "kind": .string("local"), "current": .bool(true),
                    "isDefault": .bool(true), "at": .number(1),
                ])
            ]),
            "current": .string("main"), "stashes": .array([]),
        ])
        let machine = ScriptedMachine([.gitRefs: { _ in answer }])
        let refs = GitRefsState()
        await refs.load(client: machine, cwd: "/work/app")
        XCTAssertEqual(refs.branches.map(\.name), ["main"])
        XCTAssertNil(refs.problem)
        machine.refusals[.gitRefs] = "git-failed"
        await refs.load(client: machine, cwd: "/work/app")
        XCTAssertNotNil(refs.problem)
        XCTAssertEqual(refs.branches.map(\.name), ["main"])
    }

    func testCommitAndPushIsOneActionPerRepositoryWithTheSameWords() async {
        let machine = ScriptedMachine.gitSheet()
        let repositories = await GitSheetRepositories.with([
            GitWire.checkout("one", ["staged"]), GitWire.checkout("two", ["staged"]),
        ])
        let model = GitCommitModel(repositories: repositories)
        XCTAssertEqual(model.files.map(\.file.path), ["0.ts", "0.ts"])
        XCTAssertEqual(Set(model.files.map(\.id)).count, 2, "The same path in two repositories is two rows")
        model.subject = "Share one backoff"
        let line = await model.commit(client: machine, push: true)
        XCTAssertEqual(line, "Committed and pushed in 2 repositories.")
        let commits = machine.sent.filter { $0.type == .gitAction }
        XCTAssertEqual(commits.map { $0.payload["cwd"] }, [.string("/work/one"), .string("/work/two")])
        XCTAssertTrue(commits.allSatisfy { $0.payload["kind"] == .string("commit-push") })
        XCTAssertTrue(commits.allSatisfy { $0.payload["subject"] == .string("Share one backoff") })
        XCTAssertEqual(model.subject, "")
    }

    func testPushAllNamesTheRepositoryWhosePushFailedAfterAnotherOneLanded() async {
        let machine = ScriptedMachine([
            .gitAction: { payload in
                if payload["cwd"] == .string("/work/one") {
                    throw MachineClientError.server(code: "git-failed", message: "rejected")
                }
                return .object(["actionId": .string("a1"), "summary": .string("Done."), "output": .string("")])
            },
            .gitStatus: { _ in GitWire.json(GitWire.status([:])) },
        ])
        let repositories = await GitSheetRepositories.with([
            GitWire.checkout("one", ahead: 1), GitWire.checkout("two", ahead: 1),
        ])
        await repositories.pushAll(client: machine)
        let pushes = machine.sent.filter { $0.type == .gitAction }
        XCTAssertEqual(pushes.map { $0.payload["cwd"] }, [.string("/work/one"), .string("/work/two")])
        XCTAssertEqual(repositories.problem, "one: rejected")
        XCTAssertFalse(repositories.busy)
    }

    func testAWorktreeSaysWhoWorksInIt() {
        let views = ProjectWire.stored([
            .object([
                "id": .string("main"), "kind": .string("canvas"),
                "nodes": .array([
                    .object(["id": .string("a"), "kind": .string("chat"), "cwd": .string("/wt/redesign")]),
                    .object(["id": .string("b"), "kind": .string("chat"), "cwd": .string("/wt/redesign/apps")]),
                    .object(["id": .string("c"), "kind": .string("terminal"), "cwd": .string("/work/app")]),
                    .object([
                        "id": .string("g"), "kind": .string("group"), "title": .string("Login"),
                        "worktree": .object(["path": .string("/wt/login"), "branch": .string("login")]),
                    ]),
                ]),
            ]),
            .object([
                "id": .string("t"), "kind": .string("terminal"), "node": .object(["cwd": .string("/wt/redesign")]),
            ]),
        ])
        XCTAssertEqual(GitWorktreeOccupants.line(in: views, path: "/wt/redesign"), "2 chats and 1 terminal work here")
        XCTAssertEqual(GitWorktreeOccupants.line(in: views, path: "/wt/login"), "bound to Login")
        XCTAssertNil(GitWorktreeOccupants.line(in: views, path: "/wt/redesign-2"))
    }

    func testAGroupTitleBecomesABranchNameGitAccepts() {
        XCTAssertEqual(GitWorktreeBinding.branchName(fromTitle: "Shopping list"), "shopping-list")
        XCTAssertEqual(GitWorktreeBinding.branchName(fromTitle: "  Fix: login / redirect!  "), "fix-login-/-redirect")
        XCTAssertEqual(GitWorktreeBinding.branchName(fromTitle: "🙂"), "work")
        for (title, expected) in [
            ("a..b", "a-b"), ("foo.lock", "foo-lock"), (".hidden//branch/", "hidden/branch"),
            ("///", "work"), ("topic/.lock", "topic/lock"), ("/-/-branch", "branch"),
            ("/-.a", "a"), (".-.a", "a"), ("/-/-.a", "a"), ("feature/-name", "feature/-name"),
        ] {
            XCTAssertEqual(GitWorktreeBinding.branchName(fromTitle: title), expected, title)
        }
    }

    func testBindingSetsAndClearsTheWorktreeOfOneGroupOnly() {
        let document = JSONValue.object([
            "views": .array([
                .object([
                    "id": .string("main"), "kind": .string("canvas"),
                    "nodes": .array([
                        .object(["id": .string("g"), "kind": .string("group"), "title": .string("Shopping list")]),
                        .object(["id": .string("n"), "kind": .string("note"), "title": .string("Note")]),
                    ]),
                ])
            ])
        ])
        let groups = GitWorktreeBinding.groups(in: ProjectWire.stored(document.list("views")))
        XCTAssertEqual(groups.map(\.title), ["Shopping list"])
        XCTAssertNil(groups[0].worktree)
        let bound = GitWorktreeBinding.bind(
            document, viewID: "main", groupID: "g", worktree: (path: "/wt/shopping-list", branch: "shopping-list"))
        let nodes = bound.list("views")[0].list("nodes")
        XCTAssertEqual(nodes[0]["worktree"]?["path"], .string("/wt/shopping-list"))
        XCTAssertNil(nodes[1]["worktree"])
        XCTAssertEqual(
            GitWorktreeBinding.groups(in: ProjectWire.stored(bound.list("views")))[0].worktree?.branch, "shopping-list")
        let unbound = GitWorktreeBinding.bind(bound, viewID: "main", groupID: "g", worktree: nil)
        XCTAssertNil(unbound.list("views")[0].list("nodes")[0]["worktree"])
    }

    func testBindingAGroupMakesTheWorktreeInTheProjectFolderAndWritesItOnTheGroup() async {
        let runtime = AppRuntime(connections: MachineConnections(monitorPaths: false))
        defer { runtime.connections.disconnectAll() }
        let session = SharedMachineSession.test(runtime: runtime)
        let wire = GitBindingWire()
        session.rpc = wire.client
        defer { wire.client.shutdown() }
        let workspace = MobileWorkspace(
            session: session, projectID: "project",
            summary: ProjectRowWire.summary("project", folder: "/work/project").projectSummary)
        await workspace.edit { _ in
            .object([
                "name": .string("Project"), "color": .string("#155dfc"),
                "views": .array([
                    .object([
                        "id": .string("main"), "kind": .string("canvas"),
                        "name": .string("Main"), "texts": .array([]), "edges": .array([]), "layouts": .array([]),
                        "nodes": .array([
                            .object([
                                "id": .string("g"), "kind": .string("group"), "title": .string("Shopping list"),
                                "x": .number(0), "y": .number(0), "w": .number(320), "h": .number(200),
                            ])
                        ]),
                    ])
                ]),
            ])
        }
        let model = GitWorktreeBindModel(workspace: workspace)
        XCTAssertEqual(model.branch, "shopping-list")
        let machine = ScriptedMachine.gitSheet()
        let bound = await model.bind(client: machine)
        XCTAssertTrue(bound)
        let added = machine.sent.first { $0.type == .gitWorktreeAdd }
        XCTAssertEqual(added?.payload["branch"], .string("shopping-list"))
        XCTAssertEqual(added?.payload["projectId"], .string("project"))
        XCTAssertEqual(added?.payload["repo"], .string("/work/project"))
        XCTAssertEqual(
            workspace.views[0].list("nodes")[0]["worktree"],
            .object(["path": .string("/wt/shopping-list"), "branch": .string("shopping-list")]))
        XCTAssertEqual(wire.saves.count, 2)
        XCTAssertEqual(wire.saves.last?["projectId"], .string("project"))
        XCTAssertEqual(wire.saves.last?["baseRev"], .number(1))
        XCTAssertEqual(
            wire.saves.last?["content"]?["views"]?.arrayValue?.first?["nodes"]?.arrayValue?.first?["worktree"],
            .object(["path": .string("/wt/shopping-list"), "branch": .string("shopping-list")]))
        XCTAssertEqual(workspace.document["rev"], .number(2))
        XCTAssertNil(workspace.problem)
    }
}

@MainActor private final class GitBindingWire {
    var saves: [JSONValue] = []
    lazy var client = MachineClient(send: { [weak self] text in try self?.receive(text) }, connected: true)

    private func receive(_ text: String) throws {
        let frame = try JSONValue.decode(Data(text.utf8))
        guard frame["type"] == .string(WireRequest.projectSave.rawValue), let payload = frame["payload"] else {
            throw MachineClientError.invalid("Unexpected worktree binding request")
        }
        saves.append(payload)
        let response: JSONValue = .object([
            "id": frame["id"]!, "ok": .bool(true), "result": .object(["rev": .number(Double(saves.count))]),
        ])
        client.receiveInOrder(String(decoding: try response.encoded(), as: UTF8.self))
    }
}

/// Repositories with checkouts read through the requests the sheet makes, as the watch would leave them.
@MainActor enum GitSheetRepositories {
    static func with(_ checkouts: [GitCheckout]) async -> GitRepositories {
        let repositories = GitRepositories()
        let machine = ScriptedMachine([
            .gitRepos: { _ in
                GitWire.repos(checkouts.map { GitWire.repo(path: $0.path, label: $0.label, kind: $0.kind) })
            },
            .gitStatus: { payload in
                GitWire.json(checkouts.first { $0.path == payload.text("cwd") }?.status)
            },
        ])
        await repositories.reload(client: machine, folder: "/work")
        return repositories
    }
}

/// A log of two pages with one commit each.
@MainActor private final class GitLogMachine: MachineRequesting {
    var newest = "old"
    /// Runs while the second page is unanswered, as a person refreshing during it.
    var beforeNextPage: (() async throws -> Void)?

    func request(_ type: WireRequest, payload: JSONValue) async throws -> JSONValue {
        guard payload["cursor"] != nil else { return page(newest, at: 2000, cursor: .string("1")) }
        try await beforeNextPage?()
        return page("older", at: 1000, cursor: .null)
    }

    private func page(_ hash: String, at: Double, cursor: JSONValue) -> JSONValue {
        .object([
            "commits": .array([
                .object([
                    "hash": .string(hash), "shortHash": .string(hash), "subject": .string(hash),
                    "author": .string("Ada"), "at": .number(at), "refs": .array([]),
                ])
            ]),
            "cursor": cursor,
        ])
    }

    func subscribe(_ event: WireEvent, handler: @escaping @MainActor @Sendable (JSONValue) -> Void) -> () -> Void { {} }
}

extension ScriptedMachine {
    /// A machine where every git action lands and an agent writes the commit message.
    fileprivate static func gitSheet() -> ScriptedMachine {
        ScriptedMachine([
            .gitCapabilities: { _ in .object(["gh": .bool(false), "messageProvider": .string("claude")]) },
            .providerList: { _ in ProviderWire.list([ProviderWire.provider("claude", name: "Claude Code")]) },
            .gitSuggestMessage: { _ in
                .object(["subject": .string("Share one backoff"), "body": .string("Caps retries at 5.")])
            },
            .gitWorktreeAdd: { _ in
                .object([
                    "worktree": .object(["path": .string("/wt/shopping-list"), "branch": .string("shopping-list")]),
                    "created": .bool(true),
                ])
            },
            .gitStatus: { _ in GitWire.json(GitWire.status([:])) },
            .gitAction: { _ in
                .object(["actionId": .string("a1"), "summary": .string("Done."), "output": .string("")])
            },
        ])
    }
}
