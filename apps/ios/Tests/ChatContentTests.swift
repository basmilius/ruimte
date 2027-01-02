import XCTest

@testable import Ruimte

final class ChatContentTests: XCTestCase {
    func testNestedListsTasksAndMultilineQuotesRetainTheirStructure() {
        let blocks = MarkdownBlock.parse("- [x] Parent\n  continuation\n  - Child\n\n> First\n>\n> Second")
        XCTAssertEqual(blocks.count, 2)
        XCTAssertEqual(blocks[0].kind, .list)
        XCTAssertEqual(blocks[0].checked, true)
        XCTAssertEqual(blocks[0].children[0].text, "Parent\ncontinuation")
        XCTAssertEqual(blocks[0].children[1].kind, .list)
        XCTAssertEqual(blocks[0].children[1].children[0].text, "Child")
        XCTAssertEqual(blocks[1].kind, .quote)
        XCTAssertEqual(blocks[1].children.map(\.text), ["First", "Second"])
    }

    func testFenceRequiresMatchingMarkerAndLength() {
        let blocks = MarkdownBlock.parse("````swift\nlet first = 1\n```\n~~~\nlet last = 2\n````")
        XCTAssertEqual(blocks.count, 1)
        XCTAssertEqual(blocks[0].kind, .code("swift"))
        XCTAssertEqual(blocks[0].text, "let first = 1\n```\n~~~\nlet last = 2")
    }

    func testEscapedAndCodePipesDoNotSplitTableCells() {
        let blocks = MarkdownBlock.parse("| Command | Value |\n| --- | --- |\n| `a|b` | a\\|b |")
        XCTAssertEqual(blocks[0].rows, [["Command", "Value"], ["`a|b`", "a\\|b"]])
    }

    func testAnEscapedPipeInCodeLosesItsBackslash() {
        let blocks = MarkdownBlock.parse(
            #"""
            | Type | Path |
            | --- | --- |
            | `string \| null` | `C:\` |
            """#)
        XCTAssertEqual(blocks[0].rows, [["Type", "Path"], ["`string | null`", #"`C:\`"#]])
    }

    func testATableNeedsADividerWithAsManyCellsAsItsHeader() {
        let blocks = MarkdownBlock.parse("Pick A | B\n---\nDone")
        XCTAssertEqual(blocks.map(\.kind), [.paragraph, .rule, .paragraph])
        XCTAssertEqual(blocks[0].text, "Pick A | B")
        XCTAssertEqual(MarkdownBlock.parse("A | B\n--- | ---\n1 | 2").map(\.kind), [.table])
    }

    func testCodeBetweenThreeBackticksOnOneLineOpensNoBlock() {
        let text = "Run this:\n\n```npm install```\n\nThen open the app."
        let blocks = MarkdownBlock.parse(text)
        XCTAssertEqual(blocks.map(\.kind), [.paragraph, .paragraph, .paragraph])
        XCTAssertEqual(blocks[1].text, "```npm install```")
        XCTAssertEqual(MarkdownSegments.settled(text), ["Run this:\n\n", "```npm install```\n\n"])
        XCTAssertEqual(MarkdownBlock.parse("~~~a`b\ncode\n~~~").map(\.kind), [.code("a`b")])
    }

    func testEveryPictureOfAParagraphStandsBetweenItsText() {
        XCTAssertEqual(
            MarkdownPiece.split("![before](a.png) ![after](b.png)", cwd: "/p"),
            [.file(path: "/p/a.png", name: "before"), .file(path: "/p/b.png", name: "after")])
        XCTAssertEqual(
            MarkdownPiece.split("![a](a.png)\n![b](shots/b (1).png)", cwd: "/p"),
            [.file(path: "/p/a.png", name: "a"), .file(path: "/p/shots/b (1).png", name: "b")])
        XCTAssertEqual(
            MarkdownPiece.split("![logo](https://x.dev/logo.png) See [docs](https://y.dev)", cwd: "/p"),
            [.web(URL(string: "https://x.dev/logo.png")!, name: "logo"), .text("See [docs](https://y.dev)")])
        XCTAssertEqual(
            MarkdownPiece.split("Now **![shot](a.png)** done", cwd: "/p"),
            [.text("Now"), .file(path: "/p/a.png", name: "shot"), .text("done")])
    }

    func testAPictureInCodeALinkOrBehindABackslashStaysText() {
        for text in [
            "No picture here ", "`![a](a.png)`", "``![a](a.png) ` ``", "[![badge](b.svg)](https://ci.dev)",
            #"\![a](a.png)"#, "![a](#section)", "![a](a.p",
        ] {
            XCTAssertEqual(MarkdownPiece.split(text, cwd: "/p"), [.text(text)])
        }
        XCTAssertEqual(MarkdownPiece.split("![a](a.png)", cwd: nil), [.text("![a](a.png)")])
    }

    func testSettledBlocksPreserveLooseListsAndUnfinishedFences() {
        let text = "First\n\n- One\n\n- Two\n\n```swift\nlet value = 1\n\n"
        let segments = MarkdownSegments.split(text)
        XCTAssertEqual(segments.joined(), text)
        XCTAssertEqual(MarkdownSegments.settled(text), ["First\n\n- One\n\n- Two\n\n"])
        XCTAssertEqual(MarkdownSegments.settled("An unfinished paragraph\n\n"), [])
    }

    func testTheEmptyLinesUnderACardAreNoBlockOfTheirOwn() {
        XCTAssertEqual(MarkdownSegments.split("\n\nFirst\n\nSecond"), ["First\n\n", "Second"])
        XCTAssertEqual(MarkdownSegments.settled("\n\nFirst"), [])
    }

    func testTheOpenEndOfAWrittenTextReadsAsWhatItBecomes() async {
        for (written, read) in [
            ("against the **forty ", "against the **forty** "), ("the *content ", "the *content* "),
            ("in `fixtures and ", "in `fixtures and` "), ("a ~~gone ", "a ~~gone~~ "), ("says [which ", "says which "),
            ("**all of [this ", "**all of this** "), ("says [which file](https://exam", "says which file"),
            ("and **", "and "), ("**done** and [a](b) and `c * d` ", "**done** and [a](b) and `c * d` "),
            ("2 * 3 and snake_case and a\\*b ", "2 * 3 and snake_case and a\\*b "), ("a [x] and ", "a [x] and "),
        ] {
            XCTAssertEqual(MarkdownOpenEnd.closed(written), read)
        }
        let cache = MarkdownBlockCache()
        func texts(_ text: String, open: Bool = true) async -> [String] {
            await cache.parse(text, open: open).map(\.text)
        }
        let table = await texts("Before\n\n| Step | Be")
        XCTAssertEqual(table, ["Before"])
        let headed = await texts("Before\n\n| Step | Before |\n")
        XCTAssertEqual(headed, ["Before"])
        let divided = await texts("Before\n\n| Step | Before |\n| --- ")
        XCTAssertEqual(divided, ["Before"])
        let done = await texts("Before\n\n| Step | **Be", open: false)
        XCTAssertEqual(done, ["Before", "| Step | **Be"])
        let earlier = await texts("A **lone mark\n\nand **more")
        XCTAssertEqual(earlier, ["A **lone mark", "and **more**"])
        let item = await cache.parse("- One\n- **Two ", open: true)
        XCTAssertEqual(item.last?.children.map(\.text), ["**Two** "])
        let cell = await cache.parse("| a |\n| --- |\n| **b", open: true)
        XCTAssertEqual(cell.last?.rows, [["a"], ["**b**"]])
    }

    func testSettledSectionTitlesWaitForTheChunkUnderThem() {
        XCTAssertEqual(MarkdownSegments.settled("Intro\n\n# Plan\n\n## Setup\n\nInstall it"), ["Intro\n\n"])
        XCTAssertEqual(
            MarkdownSegments.settled("Intro\n\n## Setup\n\nInstall it.\n\nNext"),
            ["Intro\n\n", "## Setup\n\n", "Install it.\n\n"])
        XCTAssertEqual(MarkdownSegments.settled("Intro\n## Setup\n\nInstall"), ["Intro\n"])
        XCTAssertEqual(MarkdownSegments.settled("**Risk by area:**\n\n| a |\n|---|\n"), [])
        XCTAssertEqual(MarkdownSegments.settled("**Note:** read this.\n\nNext"), ["**Note:** read this.\n\n"])
        XCTAssertEqual(MarkdownSegments.settled("Intro\n**Setup**\n\nInstall"), ["Intro\n**Setup**\n\n"])
        XCTAssertEqual(MarkdownSegments.settled("## Code\n\n```swift\nlet a = 1\n\n"), [])
    }

    func testCachedParsingUpdatesTheOpenBlockAndHandlesReplacement() async {
        let cache = MarkdownBlockCache()
        let first = await cache.parse("# Title\n\nFirst")
        let second = await cache.parse("# Title\n\nFirst and second")
        XCTAssertEqual(first[0], second[0])
        XCTAssertEqual(second[1].text, "First and second")
        let replaced = await cache.parse("Replacement")
        XCTAssertEqual(replaced.map(\.text), ["Replacement"])
    }

    func testWindowsLineEndingsReadAsAnyOther() async {
        let source =
            "# Title\n\nFirst\nline\n\n- One\n- Two\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n```sh\nmake\n```\n\n> Quote\n\n"
            + "See [guide][ref].\n\n[ref]: https://example.com"
        let windows = source.replacingOccurrences(of: "\n", with: "\r\n")
        XCTAssertEqual(MarkdownBlock.parse(windows), MarkdownBlock.parse(source))
        XCTAssertEqual(MarkdownInline.references(windows), MarkdownInline.references(source))
        let blocks = await MarkdownBlockCache().parse(windows)
        XCTAssertEqual(blocks, MarkdownBlock.parse(source))
        XCTAssertEqual(MarkdownSegments.settled("One\r\n\r\nTwo\r\n\r\nThree"), ["One\n\n", "Two\n\n"])
    }

    func testFileReferencesResolveOnTheMachineAndKeepLineNumbers() {
        XCTAssertEqual(
            ChatFileReference.parse("src/App.swift:42:7", cwd: "/project"),
            ChatFileReference(path: "/project/src/App.swift", line: 42))
        XCTAssertEqual(
            ChatFileReference.parse("../README.md#L12", cwd: "/project/src"),
            ChatFileReference(path: "/project/README.md", line: 12))
        XCTAssertEqual(
            ChatFileReference.parse("file:///project/My%20File.swift", cwd: "/elsewhere", explicit: true)?.path,
            "/project/My File.swift")
        XCTAssertNil(ChatFileReference.parse("https://example.com/App.swift", cwd: "/project", explicit: true))
        XCTAssertNil(ChatFileReference.parse("~/App.swift", cwd: "/project"))
        XCTAssertNil(ChatFileReference.parse("App.swift", cwd: ""))
        XCTAssertNil(ChatFileReference.parse("someFunction()", cwd: "/project"))
        let encoded = ChatFileReference.url("100%20.md")!
        XCTAssertEqual(
            ChatFileReference.parse(encoded.absoluteString, cwd: "/project", explicit: true)?.path, "/project/100%20.md"
        )
        XCTAssertNil(ChatFileReference.parse("#section", cwd: "/project", explicit: true))
    }

    func testALinkToAFileBesideTheChatKeepsItsLineThoughItsNameReadsAsAScheme() throws {
        func link(_ text: String) throws -> ChatFileReference? {
            ChatFileReference.link(try XCTUnwrap(URL(string: text)), cwd: "/project")
        }
        XCTAssertEqual(try link("App.swift:12"), ChatFileReference(path: "/project/App.swift", line: 12))
        XCTAssertEqual(try link("Makefile:3:7"), ChatFileReference(path: "/project/Makefile", line: 3))
        XCTAssertEqual(try link("src/App.swift:12"), ChatFileReference(path: "/project/src/App.swift", line: 12))
        XCTAssertEqual(try link("file:///project/App.swift"), ChatFileReference(path: "/project/App.swift", line: nil))
        XCTAssertNil(try link("tel:112"))
        XCTAssertNil(try link("javascript:alert(1)"))
        XCTAssertNil(try link("ftp://example.com/App.swift:12"))
    }

    func testAReplyStrippedOfItsMarkdownKeepsItsLines() {
        XCTAssertEqual(
            ChatThought.stripMarkdown("First **para**.\n\nSecond para.\n\n- one\n- two\n\n```sh\ncode\n```"),
            "First para.\n\nSecond para.\n\n- one\n- two\n\ncode")
    }

    func testReferenceDefinitionsResolveLinksWithoutBecomingParagraphs() {
        let source = "See [guide][ref].\n\n[ref]: https://example.com"
        let blocks = MarkdownBlock.parse(source)
        XCTAssertEqual(blocks.count, 1)
        let text = MarkdownInline.parse(blocks[0].text, references: MarkdownInline.references(source))
        XCTAssertEqual(String(text.characters), "See guide.")
        XCTAssertEqual(text.runs.compactMap(\.link), [URL(string: "https://example.com")!])
    }

    func testInlineCodeAndPillsStandASizeBelowTheTextAroundThem() {
        XCTAssertEqual(ChatInlineFonts.style(of: nil), .body)
        XCTAssertEqual(ChatInlineFonts.style(of: .headline), .body)
        XCTAssertEqual(ChatInlineFonts.style(of: MarkdownHeading.font(1)), .title3)
        XCTAssertNil(ChatInlineFonts.style(of: .system(size: 14)))
        XCTAssertEqual(ChatInlineFonts.code(around: nil), .system(.subheadline, design: .monospaced))
        XCTAssertEqual(ChatInlineFonts.code(around: .footnote), .system(.caption2, design: .monospaced))
        XCTAssertEqual(ChatInlineFonts.code(around: MarkdownHeading.font(1)), .system(.body, design: .monospaced))
        XCTAssertEqual(ChatInlineFonts.chip(around: .body), .system(.footnote, weight: .medium))
        XCTAssertEqual(ChatInlineFonts.chip(around: .subheadline), .system(.caption, weight: .medium))
    }

    func testPicksAndInlineCodeBecomePaddedPillsButCodeAndAddressesStayAsTheyAre() {
        let source = MarkdownInline.parse("Read @a.ts with $review, not `@a.ts` or me@a.ts.", references: "")
        let marked = ChatInlineMarks.marked(source, font: nil, mentions: ["a.ts"], skills: ["review"], cwd: nil)
        let pills = marked.runs[ChatPillAttribute.self].compactMap { pill, range in
            pill.map { ($0.kind, String(marked[range].characters)) }
        }
        let pad = String(ChatInlineMarks.padding)
        XCTAssertEqual(pills.map(\.0), [.file("a.ts"), .skill, .code])
        XCTAssertEqual(pills.map(\.1), [pad + "@a.ts" + pad, pad + "$review" + pad, pad + "@a.ts" + pad])
        XCTAssertEqual(
            String(marked.characters),
            "Read \(pad)@a.ts\(pad) with \(pad)$review\(pad), not \(pad)@a.ts\(pad) or me@a.ts.")
        XCTAssertEqual(ChatPill(kind: .skill, id: 0).icon, "zap")
        XCTAssertEqual(ChatPill(kind: .file("src/"), id: 0).icon, "folder")
        XCTAssertNil(ChatPill(kind: .code, id: 0).icon)
    }

    func testTheLabelsOfAttachedFilesReadAsPillsOutsideCodeAndLinks() {
        let markdown = "See [Image #2] by [File #1], not `[Image #1]`, \\[Image #1], [Image #3] or [x [File #1]](y)."
        let marked = ChatInlineMarks.marked(
            MarkdownInline.parse(markdown, references: ""), font: nil, mentions: [], skills: [], cwd: nil,
            labels: (ChatAttachmentLabels(images: 2, files: 1), markdown))
        let pills = marked.runs[ChatPillAttribute.self].compactMap { pill, range in
            pill.map { ($0.kind, String(marked[range].characters)) }
        }
        let pad = String(ChatInlineMarks.padding)
        XCTAssertEqual(pills.map(\.0), [.attachment(image: true, n: 2), .attachment(image: false, n: 1), .code])
        XCTAssertEqual(pills.map(\.1), [pad + "Image 2" + pad, pad + "File 1" + pad, pad + "[Image #1]" + pad])
        XCTAssertTrue(String(marked.characters).contains(", [Image #1], [Image #3] or "))
        XCTAssertEqual(ChatPill(kind: .attachment(image: true, n: 2), id: 0).icon, "image")
        XCTAssertEqual(ChatPill(kind: .attachment(image: false, n: 1), id: 0).icon, "file")
    }

    func testAMessageCountsItsPicturesApartFromItsOtherFiles() {
        let labels = ChatAttachmentLabels(images: 1, files: 2)
        XCTAssertEqual(labels.labels(in: "[File #2] [Image #2]", source: "[File #2] [Image #2]").map(\.n), [2])
        XCTAssertTrue(ChatAttachmentLabels.isPicture(" IMAGE/HEIC"))
        XCTAssertFalse(ChatAttachmentLabels.isPicture("application/pdf"))
    }

    func testListItemsStayTogetherAsOneGroup() {
        let groups = MarkdownBlock.grouped(MarkdownBlock.parse("Intro\n\n- One\n- Two\n\n1. Three\n\nOutro"))
        XCTAssertEqual(groups.map(\.count), [1, 3, 1])
    }

    @MainActor func testAReferenceBesideTheTextReadsItsCurrentNameOrSaysItWent() {
        let lookup = ChatReferenceLookup(
            items: [ChatReferable(id: "chat-1", name: "Release plan", kind: "chat", group: .views)], known: true)
        XCTAssertEqual(ChatReferenceChip.look("chat-1", chat: true, lookup: lookup).title, "Release plan")
        XCTAssertTrue(ChatReferenceChip.look("chat-1", chat: true, lookup: lookup).opens)
        XCTAssertEqual(ChatReferenceChip.look("chat-2", chat: true, lookup: lookup).title, "Not in this project")
        XCTAssertTrue(ChatReferenceChip.look("chat-2", chat: true, lookup: lookup).gone)
        XCTAssertEqual(ChatReferenceChip.look("chat-1", chat: true, lookup: ChatReferenceLookup()).title, "Chat")
    }

    func testAPickedReferenceIsANeutralChipThatOpensUnderItsCurrentName() {
        let source = MarkdownInline.parse("Look at #Sketch and `#Sketch`.", references: "")
        let lookup = ChatReferenceLookup(
            items: [ChatReferable(id: "sketch", name: "Sketch", kind: "drawing", group: .views)], known: true)
        let marked = ChatInlineMarks.marked(
            source, font: nil, mentions: [], skills: [], cwd: nil,
            references: ChatInlineReferences(
                picked: [ChatDraftReference(id: "sketch", title: "Sketch")], lookup: lookup))
        let pills = marked.runs[ChatPillAttribute.self].compactMap { pill, _ in pill?.kind }
        XCTAssertEqual(pills, [.reference("pen-tool"), .code])
        XCTAssertEqual(marked.runs[\.link].compactMap(\.0).first, ChatReferables.url("sketch"))
        XCTAssertEqual(ChatPill(kind: .reference("pen-tool"), id: 0).icon, "pen-tool")
    }

    func testAReplyNamesAViewByExactlyItsNameAndTheLongestNameWins() {
        let items = [
            ChatReferable(id: "q3", name: "Research Q3", kind: "chat", group: .views),
            ChatReferable(id: "research", name: "Research", kind: "note", group: .canvas),
            ChatReferable(id: "twin-a", name: "Twin", kind: "note", group: .canvas),
            ChatReferable(id: "twin-b", name: "Twin", kind: "chat", group: .views),
        ]
        let text = "See #Research Q3, (#Research) and a#Research, #Twin and #research."
        let found = ChatReferables.namedRanges(in: text, items: items, referenced: []).map(\.value)
        XCTAssertEqual(found, ["q3", "research"])
        XCTAssertEqual(
            ChatReferables.namedRanges(in: "#Twin", items: items, referenced: ["twin-b"]).map(\.value), ["twin-b"])
        XCTAssertEqual(
            ChatReferables.namedRanges(in: "#Twin", items: items, referenced: ["twin-b", "twin-a"]).map(\.value),
            ["twin-a"])
    }

    func testAModelInTheNameOfAViewIsPartOfItsOneChip() {
        let name = "Try @model:claude/opus today"
        let lookup = ChatReferenceLookup(
            items: [ChatReferable(id: "try", name: name, kind: "note", group: .canvas)], known: true)
        for text in ["See #\(name).", "See [it](#try)."] {
            let marked = ChatInlineMarks.marked(
                MarkdownInline.parse(text, references: ""), font: nil, mentions: [], skills: [], cwd: nil,
                references: ChatInlineReferences(named: true, lookup: lookup))
            let pad = String(ChatInlineMarks.padding)
            XCTAssertEqual(String(marked.characters), "See \(pad)#\(name)\(pad).")
            XCTAssertEqual(marked.runs[ChatPillAttribute.self].compactMap { $0.0?.kind }, [.reference("sticky-note")])
        }
    }

    func testAReplyLinksToAnIdUnderItsCurrentNameAndAnUnknownIdKeepsOnlyItsWords() {
        let lookup = ChatReferenceLookup(
            items: [
                ChatReferable(id: "chat-a", name: "General", kind: "chat", group: .views),
                ChatReferable(id: "chat-b", name: "General", kind: "chat", group: .views),
                ChatReferable(id: "chat-c", name: "New name", kind: "chat", group: .views),
            ], referenced: [ChatThreadReference(id: "chat-a", at: 1)], known: true)
        let source = MarkdownInline.parse(
            "[General](#chat-b), [Old](#chat-c), [Gone](#chat-d) and `[General](#chat-b)`", references: "")
        let marked = ChatInlineMarks.marked(
            source, font: nil, mentions: [], skills: [], cwd: nil,
            references: ChatInlineReferences(named: true, lookup: lookup))
        XCTAssertEqual(
            marked.runs[\.link].compactMap(\.0),
            [ChatReferables.url("chat-b"), ChatReferables.url("chat-c")].compactMap { $0 })
        let plain = String(marked.characters)
        XCTAssertTrue(plain.contains("#New name"))
        XCTAssertFalse(plain.contains("Old"))
        XCTAssertTrue(plain.contains("Gone"))
        XCTAssertEqual(
            Set(marked.runs[ChatPillAttribute.self].compactMap { $0.0?.id }).count, 3,
            "two references and the code span")
    }

    func testASentMessageReadsItsReferencesUnderTheirCurrentNames() {
        let current = [
            ChatDraftReference(id: "plan", title: "Roadmap"), ChatDraftReference(id: "long", title: "Plan B"),
        ]
        XCTAssertEqual(
            ChatDraftSyntax.renaming(
                "Read #Plan and #Plan B, not `#Plan`", from: ["plan": "Plan", "long": "Plan B"], to: current),
            "Read #Roadmap and #Plan B, not `#Plan`")
    }

    func testASentMessageKeepsTwoReferencesOfOneNameApart() {
        let sent = ["first": "Plan", "second": "Plan 2"]
        let read = { (names: [String]) -> (text: String, ids: [String]) in
            let current = ChatDraftSyntax.respelled(
                [ChatDraftReference(id: "first", title: names[0]), ChatDraftReference(id: "second", title: names[1])],
                sent: sent)
            let text = ChatDraftSyntax.renaming("Compare #Plan with #Plan 2", from: sent, to: current)
            return (text, ChatDraftSyntax.presentReferences(in: text, references: current))
        }
        XCTAssertEqual(read(["Plan", "Plan"]).text, "Compare #Plan with #Plan 2")
        XCTAssertEqual(read(["Plan", "Plan"]).ids, ["first", "second"])
        XCTAssertEqual(read(["Plan", "Roadmap"]).text, "Compare #Plan with #Roadmap")
        // Renamed to one name since.
        XCTAssertEqual(read(["Roadmap", "Roadmap"]).text, "Compare #Roadmap with #Plan 2")
        XCTAssertEqual(read(["Roadmap", "Roadmap"]).ids, ["first", "second"])
    }

    func testASentMessageFollowsNamesThatMovedToAnotherView() {
        let sent = ["first": "Plan", "second": "Next"]
        let current = ChatDraftSyntax.respelled(
            [ChatDraftReference(id: "first", title: "Next"), ChatDraftReference(id: "second", title: "Plan 2")],
            sent: sent)
        let text = ChatDraftSyntax.renaming("Finish #Plan 2 weeks before #Next", from: sent, to: current)
        XCTAssertEqual(text, "Finish #Next 2 weeks before #Plan 2")
        XCTAssertEqual(ChatDraftSyntax.presentReferences(in: text, references: current), ["first", "second"])
    }

    func testANameKeptFromTheMessageGivesWayToACurrentOne() {
        let sent = ["first": "Plan", "second": "Plan 2", "third": "Notes"]
        let titles = { (names: [String]) -> [String] in
            ChatDraftSyntax.respelled(
                zip(["first", "second", "third"], names).map { ChatDraftReference(id: $0, title: $1) }, sent: sent
            ).map(\.title)
        }
        XCTAssertEqual(titles(["Roadmap", "Roadmap", "Plan"]), ["Roadmap", "Plan 2", "Plan"])
        XCTAssertEqual(titles(["Roadmap", "Roadmap", "Plan 2"]), ["Roadmap", "Roadmap 2", "Plan 2"])
        // The one the message already calls by the shared name keeps it, whatever the order.
        XCTAssertEqual(titles(["Notes", "Next", "Notes"]), ["Plan", "Next", "Notes"])
    }
}
