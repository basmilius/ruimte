import RuimtePulsar
import XCTest

@testable import Ruimte

@MainActor
final class ProjectFilesTests: XCTestCase {
    private func change(_ path: String, _ state: String, _ status: String) -> JSONValue {
        .object([
            "path": .string(path), "state": .string(state), "status": .string(status), "added": .number(0),
            "deleted": .number(0), "binary": .bool(false),
        ])
    }

    func testARowCarriesTheLetterOfItsChangeAndAFolderOneForWhatChangedUnderIt() {
        let checkout = GitCheckout(
            path: "/work/app", label: "app", kind: .root,
            status: GitWire.status([
                "root": .string("/work/app"),
                "files": .array([
                    change("src/transport/pool.ts", "staged", "M"),
                    change("src/transport/pool.ts", "unstaged", "M"),
                    change("src/List.tsx", "untracked", "?"),
                    change("src/old.ts", "unstaged", "D"),
                    change("src/merge.ts", "conflicted", "UU"),
                    change("assets/", "untracked", "?"),
                ]),
            ]))
        let marks = GitFileMarks([checkout])
        XCTAssertEqual(marks.mark(path: "/work/app/src/transport/pool.ts", directory: false), "M")
        XCTAssertEqual(marks.mark(path: "/work/app/src/List.tsx", directory: false), "A")
        XCTAssertEqual(marks.mark(path: "/work/app/src/old.ts", directory: false), "D")
        XCTAssertEqual(marks.mark(path: "/work/app/src/merge.ts", directory: false), "!")
        XCTAssertEqual(marks.mark(path: "/work/app/src/transport", directory: true), "M")
        XCTAssertEqual(marks.mark(path: "/work/app/src", directory: true), "M")
        XCTAssertEqual(marks.mark(path: "/work/app/assets", directory: true), "A")
        XCTAssertEqual(marks.mark(path: "/work/app/assets/hero.png", directory: false), "A")
        XCTAssertNil(marks.mark(path: "/work/app/src/main.tsx", directory: false))
        XCTAssertNil(marks.mark(path: "/work/app/docs", directory: true))
    }

    func testAStagedAdditionWithLaterEditsReadsAsNew() {
        let checkout = GitCheckout(
            path: "/w", label: "w", kind: .root,
            status: GitWire.status([
                "root": .string("/w"),
                "files": .array([change("a.ts", "unstaged", "M"), change("a.ts", "staged", "A")]),
            ]))
        XCTAssertEqual(GitFileMarks([checkout]).mark(path: "/w/a.ts", directory: false), "A")
    }

    func testTheChangesOfAFileInASubmoduleAreAskedOfTheSubmodule() {
        let checkouts = [
            GitCheckout(path: "/work/app", label: "app", kind: .root),
            GitCheckout(path: "/work/app/vendor/lib", label: "vendor/lib", kind: .submodule),
        ]
        let nested = GitDiffTarget(file: "/work/app/vendor/lib/a.ts", in: checkouts)
        XCTAssertEqual(nested?.cwd, "/work/app/vendor/lib")
        XCTAssertEqual(nested?.path, "a.ts")
        let beside = GitDiffTarget(file: "/work/app/vendor/library.ts", in: checkouts)
        XCTAssertEqual(beside?.cwd, "/work/app")
        XCTAssertEqual(beside?.path, "vendor/library.ts")
        XCTAssertNil(GitDiffTarget(file: "/work/other/a.ts", in: checkouts))
    }

    func testTheDiffMarksAddedChangedAndRemovedLinesByTheirNumberInTheFile() {
        let diff = """
            diff --git a/pool.ts b/pool.ts
            --- a/pool.ts
            +++ b/pool.ts
            @@ -1,5 +1,6 @@
             import { a } from './a'
            -for (let i = 0; i < 10; i++) reconnect()
            +export const backoff = createBackoff({ max: 5 })
            +backoff.start()
             const b = 1
            -const c = 2
             const d = 3
            @@ -20,2 +21,3 @@
             end()
            +done()
             close()

            """
        let marks = FileLineChanges.parse(diff)
        XCTAssertEqual(marks[2], .modified)
        XCTAssertEqual(marks[3], .added)
        XCTAssertNil(marks[4])
        XCTAssertEqual(marks[5], .deleted)
        XCTAssertEqual(marks[22], .added)
        XCTAssertEqual(marks.count, 4)
    }

    func testANewFileIsAddedFromItsFirstLine() {
        let marks = FileLineChanges.parse("@@ -0,0 +1,2 @@\n+one\n+two\n")
        XCTAssertEqual(marks, [1: .added, 2: .added])
    }

    func testLinesTakenFromTheEndMarkTheLastLineThatIsLeft() {
        let marks = FileLineChanges.parse("@@ -1,3 +1,1 @@\n keep\n-gone\n-also gone\n")
        XCTAssertEqual(marks, [1: .deleted])
    }

    func testAFileWithWindowsLineEndingsHasOneColoredRowPerLine() {
        let text = "one\r\ntwo\r\n\r\nfour"
        XCTAssertEqual(FileLinesView.lines(text), ["one", "two", "", "four"])
        XCTAssertEqual(
            FileLinesView.split(AttributedString(text)).map { String($0.characters) }, ["one", "two", "", "four"])
        XCTAssertEqual(
            FileLinesView.split(AttributedString("one\ntwo")).map { String($0.characters) }, ["one", "two"])
    }

    func testADiffOfAFileWithWindowsLineEndingsMarksTheSameLines() {
        XCTAssertEqual(FileLineChanges.parse("@@ -1,3 +1,3 @@\n a\r\n-b\r\n+B\r\n c\r\n"), [2: .modified])
        XCTAssertEqual(FileLineChanges.parse("@@ -1,2 +1,1 @@\n keep\r\n-gone\r\n"), [1: .deleted])
    }

    func testTheFilesOfAWindowsMachineCarryTheirMarksAndMentions() async {
        XCTAssertEqual(FilesMention.relative(folder: "C:\\proj", path: "C:\\proj\\src\\a.ts"), "src/a.ts")
        XCTAssertNil(FilesMention.relative(folder: "C:\\proj", path: "C:\\project\\a.ts"))

        let checkout = GitCheckout(
            path: "C:\\proj", label: "proj", kind: .root,
            status: GitWire.status([
                "root": .string("C:\\proj"),
                "files": .array([change("src/a.ts", "unstaged", "M"), change("assets/", "untracked", "?")]),
            ]))
        let marks = GitFileMarks([checkout])
        XCTAssertEqual(marks.mark(path: "C:\\proj\\src\\a.ts", directory: false), "M")
        XCTAssertEqual(marks.mark(path: "C:\\proj\\src", directory: true), "M")
        XCTAssertEqual(marks.mark(path: "C:\\proj\\assets\\hero.png", directory: false), "A")
        XCTAssertNil(marks.mark(path: "C:\\proj", directory: true))
        XCTAssertEqual(GitDiffTarget(file: "C:\\proj\\src\\a.ts", in: [checkout])?.path, "src/a.ts")

        let machine = ScriptedMachine.files()
        await FileChangeMarksModel().load(client: machine, path: "C:\\proj\\src\\a.ts")
        XCTAssertEqual(machine.sent.first?.payload["cwd"], .string("C:\\proj\\src"))
    }

    func testAFileOpenedFromTheProjectReadsItsChangesAgainstTheLastCommit() async {
        let machine = ScriptedMachine.files()
        let model = FileChangeMarksModel()
        await model.load(client: machine, path: "/work/app/src/pool.ts")
        XCTAssertEqual(model.change(at: 2), .modified)
        XCTAssertEqual(model.diff?.scope, "base")
        XCTAssertEqual(model.diff?.base, "HEAD")
        let asked = machine.sent.first { $0.type == .gitDiff }
        XCTAssertEqual(asked?.payload["path"], .string("src/pool.ts"))
        XCTAssertEqual(asked?.payload["cwd"], .string("/work/app"))

        await model.load(client: machine, path: "/work/app/src/List.tsx")
        XCTAssertEqual(model.change(at: 40), .added)
        XCTAssertEqual(model.diff?.scope, "worktree")

        await model.load(client: machine, path: "/work/app/src/main.tsx")
        XCTAssertTrue(model.isEmpty)
        XCTAssertNil(model.diff)
    }

    func testAMentionNamesThePathUnderTheProjectFolderOnly() {
        XCTAssertEqual(FilesMention.relative(folder: "/work/app", path: "/work/app/src/App.tsx"), "src/App.tsx")
        XCTAssertEqual(FilesMention.relative(folder: "/work/app/", path: "/work/app/src/"), "src")
        XCTAssertNil(FilesMention.relative(folder: "/work/app", path: "/work/app"))
        XCTAssertNil(FilesMention.relative(folder: "/work/app", path: "/work/application/a.ts"))
    }

    func testTheChatOpenedLastComesFirst() {
        let views: [JSONValue] = [
            .object(["id": .string("one"), "kind": .string("chat"), "name": .string("Refactor")]),
            .object([
                "id": .string("main"), "kind": .string("canvas"),
                "nodes": .array([.object(["id": .string("node"), "kind": .string("chat"), "title": .string("Review")])]
                ),
            ]),
            .object(["id": .string("two"), "kind": .string("chat"), "name": .string("Shopping list")]),
        ]
        let chats = FilesMention.chats(in: ProjectWire.stored(views), current: "two")
        XCTAssertEqual(chats.map(\.title), ["Shopping list", "Refactor", "Review"])
        XCTAssertEqual(chats.map(\.current), [true, false, false])
    }

    func testAMentionLandsInTheDraftOnScreenOrTheSavedOne() async throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: root) }
        let open = ChatComposition(machineID: "machine", chatID: "open", root: root)
        open.text = "Look at"
        await ChatDraftInbox.mention("src/App.tsx", machineID: "machine", chatID: "open", root: root)
        XCTAssertEqual(open.text, "Look at @src/App.tsx ")
        XCTAssertEqual(open.mentions, ["src/App.tsx"])

        await ChatDraftInbox.mention("src/List.tsx", machineID: "machine", chatID: "closed", root: root)
        let saved = try ChatDraftFiles(machineID: "machine", chatID: "closed", root: root).read()
        XCTAssertEqual(saved?.text, "@src/List.tsx ")
        XCTAssertEqual(saved?.mentions, ["src/List.tsx"])
    }

    func testFindInFilesGroupsTheHitsPerFileAndCutsTheLineAtTheHit() {
        let matches = [
            FsGrepMatch(
                path: "src/a.ts", line: 3, column: 6, length: 7, text: "const backoff = 1", before: [], after: []),
            FsGrepMatch(path: "src/b.ts", line: 1, column: 0, length: 7, text: "backoff()", before: [], after: []),
            FsGrepMatch(path: "src/a.ts", line: 9, column: 2, length: 7, text: "🙂 backoff", before: [], after: []),
        ]
        let groups = FileGrepModel.group(matches)
        XCTAssertEqual(groups.map(\.path), ["src/a.ts", "src/b.ts"])
        XCTAssertEqual(groups[0].hits.map(\.line), [3, 9])
        XCTAssertEqual(groups[0].hits[0].parts.match, "backoff")
        XCTAssertEqual(groups[0].hits[0].parts.before, "const ")
        XCTAssertEqual(groups[0].hits[1].parts.before, "🙂")
        XCTAssertEqual(groups[0].hits[1].parts.match, " backof")
    }

    func testFindInFilesSendsTheQueryWithItsOptions() async {
        let machine = ScriptedMachine.files()
        let model = FileGrepModel(cwd: "/work/app")
        model.query = "  backoff "
        model.wholeWord = true
        await model.search(client: machine)
        let asked = machine.sent.first { $0.type == .fsGrep }
        XCTAssertEqual(asked?.payload["query"], .string("backoff"))
        XCTAssertEqual(asked?.payload["wholeWord"], .bool(true))
        XCTAssertNil(asked?.payload["regex"])
        XCTAssertEqual(model.groups.count, 1)
        XCTAssertEqual(model.answered, "backoff")

        model.query = ""
        await model.search(client: machine)
        XCTAssertTrue(model.groups.isEmpty)
        XCTAssertNil(model.answered)
    }

    func testAnOvertakenSearchInFilesEndsOnTheMachine() async throws {
        let machine = ScriptedMachine.files()
        machine.answers[.fsGrep] = { _ in throw CancellationError() }
        machine.features = [.fsGrepCancel]
        let model = FileGrepModel(cwd: "/work/app")
        model.query = "backoff"
        await model.search(client: machine)
        await machine.waitForRequest(.fsGrepCancel)
        let searchID = try XCTUnwrap(machine.sent.first { $0.type == .fsGrep }?.payload["searchId"])
        XCTAssertEqual(machine.sent.last?.payload, .object(["searchId": searchID]))
        XCTAssertNil(model.problem)
    }

    func testAMachineThatCannotStopASearchIsNotAskedTo() async {
        let machine = ScriptedMachine.files()
        machine.answers[.fsGrep] = { _ in throw CancellationError() }
        let model = FileGrepModel(cwd: "/work/app")
        model.query = "backoff"
        await model.search(client: machine)
        await Task.yield()
        XCTAssertEqual(machine.requests, [.fsGrep])
    }

    func testAnEditIsWrittenOverTheVersionItWasReadAt() async {
        let machine = ScriptedMachine.files()
        let edit = FileEditModel()
        edit.begin(text: "one", mtime: 1000)
        edit.text = "two"
        let saved = await edit.save(client: machine, path: "/work/app/a.ts")
        XCTAssertTrue(saved)
        XCTAssertFalse(edit.editing)
        let write = machine.sent.first { $0.type == .fsWrite }
        XCTAssertEqual(write?.payload["expectedMtime"], .number(1000))
        XCTAssertEqual(write?.payload["text"], .string("two"))
        XCTAssertEqual(edit.mtime, 2000)
    }

    func testTextTypedWhileSavingStaysAnUnsavedEdit() async {
        let edit = FileEditModel()
        let machine = ScriptedMachine.files(whileWriting: { edit.text = "three" })
        edit.begin(text: "one", mtime: 1000)
        edit.text = "two"
        let saved = await edit.save(client: machine, path: "/work/app/a.ts")
        XCTAssertTrue(saved)
        XCTAssertEqual(machine.sent.first { $0.type == .fsWrite }?.payload["text"], .string("two"))
        XCTAssertTrue(edit.editing)
        XCTAssertTrue(edit.changed)
        XCTAssertEqual(edit.text, "three")
        XCTAssertEqual(edit.mtime, 2000)
    }

    func testAFileThatMovedRefusesTheEditAndKeepsIt() async {
        let machine = ScriptedMachine.files()
        machine.refusals[.fsWrite] = "stale"
        let edit = FileEditModel()
        edit.begin(text: "one", mtime: 1000)
        edit.text = "two"
        let saved = await edit.save(client: machine, path: "/work/app/a.ts")
        XCTAssertFalse(saved)
        XCTAssertTrue(edit.stale)
        XCTAssertTrue(edit.editing)
        XCTAssertEqual(edit.text, "two")
    }
}

extension ScriptedMachine {
    /// `/work/app` with one edited and one new file. `whileWriting` runs while `fs.write` is unanswered, as a person
    /// typing during the save.
    fileprivate static func files(whileWriting: @escaping () -> Void = {}) -> ScriptedMachine {
        ScriptedMachine([
            .gitStatus: { _ in
                GitWire.json(
                    GitWire.status([
                        "root": .string("/work/app"),
                        "files": .array([
                            GitWire.file("src/pool.ts", "unstaged"), GitWire.file("src/List.tsx", "untracked"),
                        ]),
                    ]))
            },
            .gitDiff: { _ in
                .object([
                    "path": .string("src/pool.ts"), "diff": .string("@@ -1,2 +1,2 @@\n a\n-b\n+B\n"),
                    "added": .number(1), "deleted": .number(1), "binary": .bool(false),
                ])
            },
            .fsGrep: { _ in
                .object([
                    "matches": .array([
                        .object([
                            "path": .string("a.ts"), "line": .number(1), "column": .number(0), "length": .number(7),
                            "text": .string("backoff"), "before": .array([]), "after": .array([]),
                        ])
                    ]),
                    "files": .number(1), "truncated": .bool(false),
                ])
            },
            .fsWrite: { _ in
                whileWriting()
                return .object(["size": .number(3), "mtime": .number(2000)])
            },
        ])
    }
}
