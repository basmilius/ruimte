import RuimtePulsar
import RuimteTransport
import XCTest

@testable import Ruimte

/// Comments on the lines of a diff: what they are about, what became of those lines, and what a chat gets.
@MainActor final class DiffCommentTests: XCTestCase {
    private let review = DiffReviews.Key(machineID: "machine", cwd: "/wt/cart", commit: nil)

    private func rows(_ hunks: String) -> [DiffRow] {
        DiffCommentRules.rows(GitPatch.lines("--- a/cart.ts\n+++ b/cart.ts\n\(hunks)"))
    }

    private var small: [DiffRow] { rows("@@ -4,3 +4,4 @@\n keep\n-old\n+fresh\n+more\n tail\n") }

    private func lines(_ value: JSONValue) throws -> CommentedLines {
        let texts = { (key: String) in value[key]?.arrayValue?.compactMap(\.stringValue) }
        return CommentedLines(
            side: try XCTUnwrap(CommentedLines.Side(rawValue: value.text("side"))),
            startLine: Int(value.number("startLine")), endLine: Int(value.number("endLine")),
            lines: texts("lines") ?? [], patch: texts("patch"), above: texts("above") ?? [],
            below: texts("below") ?? [])
    }

    func testAStretchOfLinesIsWhatTheDesktopMakesOfItAndStandsWhereItDoes() throws {
        let ports = try jsonFixture("ports")
        let patches = try XCTUnwrap(ports["diffPatches"]?.objectValue).mapValues {
            DiffCommentRules.rows(GitPatch.lines($0.stringValue ?? ""))
        }
        let cases = try XCTUnwrap(ports["diffComments"]?.arrayValue)
        XCTAssertGreaterThan(cases.count, 30)
        for entry in cases {
            let name = entry.text("patch")
            let (from, to) = (Int(entry.number("from")), Int(entry.number("to")))
            let comment = try XCTUnwrap(
                DiffCommentRules.commented(try XCTUnwrap(patches[name]), from: from, to: to))
            XCTAssertEqual(comment, try lines(try XCTUnwrap(entry["comment"])), "\(name) \(from) to \(to)")
            for (other, stands) in try XCTUnwrap(entry["stands"]?.objectValue) {
                let rows = try XCTUnwrap(patches[other])
                XCTAssertEqual(
                    "line \(DiffCommentRules.currentStart(rows, comment)), row \(DiffCommentRules.row(rows, comment))",
                    stands.stringValue, "\(name) \(from) to \(to) in \(other)")
            }
        }
    }

    func testTheMessageIsTheDesktops() throws {
        for entry in try XCTUnwrap(try jsonFixture("ports")["diffMessages"]?.arrayValue) {
            let comments = try entry.list("comments").map {
                DiffComment(path: $0.text("path"), lines: try lines($0), text: $0.text("text"))
            }
            XCTAssertEqual(
                DiffComment.message(
                    comments, folder: entry["folder"]?.stringValue, commit: entry["commit"]?.stringValue),
                entry.text("message"))
        }
    }

    func testACommentSaysWhenItsLinesChangedAndFollowsThemWhenTheyMoved() throws {
        let comment = try XCTUnwrap(DiffCommentRules.commented(small, from: 2, to: 2))
        XCTAssertEqual(DiffCommentRules.standing(small, comment), .same)

        let moved = rows("@@ -4,3 +4,5 @@\n keep\n-old\n+added\n+fresh\n+more\n tail\n")
        XCTAssertEqual(DiffCommentRules.standing(moved, comment), .same)
        XCTAssertEqual(DiffCommentRules.currentStart(moved, comment), 6)

        let changed = rows("@@ -4,3 +4,4 @@\n keep\n-old\n+other\n+more\n tail\n")
        XCTAssertEqual(DiffCommentRules.standing(changed, comment), .changed)
        XCTAssertEqual(DiffCommentRules.standing(rows("@@ -90 +90 @@\n-a\n+b\n"), comment), .absent)
        XCTAssertEqual(DiffCommentRules.standing([], comment), .absent)
    }

    func testAStretchOverHiddenLinesStaysTheSameWhileItsEndsDo() throws {
        let far = rows("@@ -9,2 +9,2 @@\n line 9\n+ten\n@@ -29,2 +29,2 @@\n line 29\n+thirty\n")
        let comment = try XCTUnwrap(DiffCommentRules.commented(far, from: 1, to: 2))
        XCTAssertEqual(DiffCommentRules.standing(far, comment), .same)
    }

    func testATapPicksALineAnotherStretchesItAndASecondLetsGo() {
        let reviews = DiffReviews()
        reviews.pick(review, path: "cart.ts", rows: small, at: 3)
        XCTAssertEqual(reviews.draft(review)?.lines.startLine, 6)

        reviews.type(review, "Why?")
        reviews.pick(review, path: "cart.ts", rows: small, at: 0)
        XCTAssertEqual(reviews.draft(review)?.lines.startLine, 4)
        XCTAssertEqual(reviews.draft(review)?.lines.endLine, 6)
        XCTAssertEqual(reviews.draft(review)?.text, "Why?")
        reviews.pick(review, path: "cart.ts", rows: small, at: 4)
        XCTAssertEqual(reviews.draft(review)?.lines.startLine, 6)

        reviews.cancel(review)
        reviews.pick(review, path: "cart.ts", rows: small, at: 1)
        reviews.pick(review, path: "cart.ts", rows: small, at: 1)
        XCTAssertNil(reviews.draft(review))
    }

    func testCommentsWaitWhileTheDiffIsClosedAndAnEmptyCardDoesNot() throws {
        let reviews = DiffReviews()
        reviews.pick(review, path: "cart.ts", rows: small, at: 2)
        reviews.type(review, "  ")
        XCTAssertFalse(reviews.save(review))
        reviews.type(review, " Rename this. ")
        XCTAssertTrue(reviews.save(review))
        reviews.pick(review, path: "cart.ts", rows: small, at: 3)
        reviews.leave(review)
        XCTAssertNil(reviews.draft(review))
        let comment = try XCTUnwrap(reviews.comments(review).first)
        XCTAssertEqual(comment.text, "Rename this.")

        reviews.edit(review, comment)
        reviews.pick(review, path: "cart.ts", rows: small, at: 0)
        reviews.type(review, "Rename it back.")
        reviews.leave(review)
        reviews.save(review)
        XCTAssertEqual(reviews.comments(review).map(\.text), ["Rename it back."])
        XCTAssertEqual(reviews.comments(review).map(\.lines), [comment.lines])
        XCTAssertTrue(reviews.comments(DiffReviews.Key(machineID: "machine", cwd: "/wt/cart", commit: "a")).isEmpty)

        reviews.remove(review, [comment.id])
        XCTAssertTrue(reviews.comments(review).isEmpty)
    }

    func testAReviewGoesToTheChatOfItsWorktreeOrTheOneThatOpenedIt() {
        let main = ProjectAgent(id: "main", title: "Main")
        let done = ProjectAgent(
            id: "done", title: "Done", cwd: "/wt/cart", openedBy: "main", takesWork: false, turns: 1)
        let shell = ProjectAgent(id: "shell", title: "Shell", kind: .terminal, cwd: "/wt/cart")
        let away = ProjectAgent(id: "away", title: "Away", cwd: "/wt/x", openedBy: "main")
        let made = GitWorktree(path: "/wt/cart", branch: "cart", nodeId: "done")
        let targets = DiffCommentTargets(agents: [main, done, shell, away], cwd: "/wt/cart", worktree: made)
        XCTAssertEqual(targets.own?.chat.id, "done")
        XCTAssertEqual(targets.own?.goesTo.id, "main")
        XCTAssertEqual(targets.own?.preface, "About the work of the agent \"Done\":\n\n")
        XCTAssertEqual(targets.here.map(\.id), ["done"])
        XCTAssertEqual(targets.others.map(\.id), ["main"])

        let project = DiffCommentTargets(agents: [main], cwd: "/work", worktree: nil)
        XCTAssertNil(project.own)
        XCTAssertEqual(project.others.map(\.id), ["main"])

        let two = ["a", "b"].map { ProjectAgent(id: $0, title: $0, cwd: "/wt/cart") }
        let open = GitWorktree(path: "/wt/cart", branch: "cart")
        XCTAssertNil(DiffCommentTargets(agents: two, cwd: "/wt/cart", worktree: open).own)
        XCTAssertEqual(DiffCommentTargets(agents: [two[1]], cwd: "/wt/cart", worktree: open).own?.id, "b")
    }

    func testABlockGoesUnderWhatWasTypedAndNotIntoAMessageBeingEdited() async throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: root) }
        let open = ChatComposition(machineID: "machine", chatID: "block", root: root)
        open.text = "Look at\n"
        try await ChatDraftInbox.add(block: "Comments", machineID: "machine", chatID: "block", root: root)
        XCTAssertEqual(open.text, "Look at\n\nComments\n\n")

        try await ChatDraftInbox.add(block: "Comments", machineID: "machine", chatID: "closed-block", root: root)
        let saved = try ChatDraftFiles(machineID: "machine", chatID: "closed-block", root: root).read()
        XCTAssertEqual(saved?.text, "Comments\n\n")

        open.deliveryUncertain = true
        do {
            try await ChatDraftInbox.add(block: "More", machineID: "machine", chatID: "block", root: root)
            XCTFail("A message that may have gone out took a block")
        } catch {
            XCTAssertEqual(open.text, "Look at\n\nComments\n\n")
        }
    }
}
