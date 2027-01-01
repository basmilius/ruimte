import RuimtePulsar
import RuimteTransport
import SwiftUI
import XCTest

@testable import Ruimte

@MainActor final class ChatLinkTests: XCTestCase {
    func testAnAddressAloneNamesThePullRequestOrTheIssue() throws {
        let pull = try XCTUnwrap(ChatRepoLink("https://github.com/sam/weather-station/pull/222/files"))
        XCTAssertTrue(pull.pull)
        XCTAssertEqual(pull.label, "weather-station#222")
        let issue = try XCTUnwrap(ChatRepoLink("https://github.com/sam/weather-station/issues/218#issuecomment-1"))
        XCTAssertFalse(issue.pull)
        XCTAssertEqual(issue.label, "weather-station#218")
        for url in [
            "https://github.com/sam/weather-station", "https://github.com/sam/weather-station/pull/new",
            "https://github.com/sam/weather-station/pull/222/../../../../other/page",
            "https://github.com.example.com/sam/weather-station/pull/222",
            "https://example.com/github.com/sam/weather-station/pull/222", "#222", "not an address",
        ] {
            XCTAssertNil(ChatRepoLink(url), url)
        }
    }

    func testAChipKeepsOnlyTheWordsThatSayMoreThanItsNumber() throws {
        let link = try XCTUnwrap(ChatRepoLink("https://github.com/sam/weather-station/pull/222"))
        for text in [
            "#222", "PR #222", "222", "PR 222", "pull request 222", "weather-station #222", "sam/weather-station#222",
            "https://github.com/sam/weather-station/pull/222", " ",
        ] {
            XCTAssertNil(link.words(text), text)
        }
        XCTAssertEqual(link.words("the retry fix"), "the retry fix")
        XCTAssertEqual(link.words("#1"), "#1")
        XCTAssertEqual(link.words("PR 1222"), "PR 1222")
    }

    func testAGitHubLinkReadsAsAChipThatStillOpensItsAddress() {
        let url = "https://github.com/sam/weather-station/pull/222"
        for (text, chip) in [
            ("See [`#222`](\(url)).", "weather-station#222"), ("See \(url) now", "weather-station#222"),
            ("See [the retry fix](\(url)).", "the retry fix weather-station#222"),
        ] {
            let marked = ChatInlineMarks.marked(
                MarkdownInline.parse(text), font: .body, mentions: [], skills: [], cwd: "/work")
            let pills = marked.runs[ChatPillAttribute.self].filter { $0.0 != nil }
            XCTAssertEqual(pills.count, 1, text)
            XCTAssertEqual(
                pills.first.map { String(marked[$0.1].characters).filter { $0 != ChatInlineMarks.padding } }, chip)
            XCTAssertTrue(marked.runs.contains { $0.link?.absoluteString == url }, text)
        }
    }

    func testOnlyAHashTheMachineKnowsIsALink() {
        let source = MarkdownInline.parse("Fixed in `30e7316e3`, not in `aaaa1111`, `1234567` or `deadbeef`.")
        XCTAssertEqual(ChatCommitLinks.hashes(in: source), ["30e7316e3", "aaaa1111"])
        let marked = ChatInlineMarks.marked(
            source, font: .body, mentions: [], skills: [], cwd: "/work", commits: ["30e7316e3"])
        let links = marked.runs.compactMap(\.link)
        XCTAssertEqual(links.compactMap(ChatCommitLinks.hash(from:)), ["30e7316e3"])
    }

    func testCodeInsideALinkKeepsTheAddressOfTheLink() {
        for text in ["30e7316e3", "README.md"] {
            let source = MarkdownInline.parse("See [`\(text)`](https://example.com/page).")
            XCTAssertEqual(ChatCommitLinks.hashes(in: source), [])
            let marked = ChatInlineMarks.marked(
                source, font: .body, mentions: [], skills: [], cwd: "/work", commits: ["30e7316e3"])
            XCTAssertEqual(
                Set(marked.runs.compactMap(\.link).map(\.absoluteString)), ["https://example.com/page"], text)
        }
    }

    func testLinksSideBySideKeepTheirOwnAddress() {
        let source = MarkdownInline.parse(
            "[`30e7316e3`](https://example.com/1)[`aaaa1111`](https://example.com/2)`README.md`")
        XCTAssertEqual(ChatCommitLinks.hashes(in: source), [])
        let marked = ChatInlineMarks.marked(source, font: .body, mentions: [], skills: [], cwd: "/work")
        let links = marked.runs[\.link].compactMap { $0.0?.absoluteString }
        XCTAssertEqual(links.prefix(2), ["https://example.com/1", "https://example.com/2"])
        XCTAssertEqual(links.count, 3)
    }

    func testAHashIsAskedAgainOnceTheProjectIsKnown() async {
        let machine = CommitMachine()
        let links = ChatCommitLinks()
        for folder in [nil, "/work", "/work"] {
            links.look(for: ["aaaa1111"], cwd: "/work", folder: folder, client: machine)
            await links.reading?.value
        }
        XCTAssertEqual(machine.asked, [["aaaa1111"], ["aaaa1111"]])
    }

    func testACommitFoundInOnePlaceIsNoLinkInAnother() async {
        let machine = CommitMachine()
        let links = ChatCommitLinks()
        links.look(for: ["30e7316e3"], cwd: "/work", folder: nil, client: machine)
        await links.reading?.value
        XCTAssertNotNil(links.commit("30e7316e3", cwd: "/work", folder: nil))
        XCTAssertNil(links.commit("30e7316e3", cwd: "/other", folder: nil))
        links.look(for: ["30e7316e3"], cwd: "/other", folder: nil, client: machine)
        await links.reading?.value
        XCTAssertEqual(machine.asked.count, 2)
    }

    func testHashesOfOnePassGoInOneRequestAndAreAskedAgainAfterAMinute() async {
        var time = Date(timeIntervalSince1970: 1_000)
        let machine = CommitMachine()
        let links = ChatCommitLinks(now: { time })
        links.look(for: ["30e7316e3"], cwd: "/work", folder: "/work", client: machine)
        links.look(for: ["aaaa1111", "30e7316e3"], cwd: "/work", folder: "/work", client: machine)
        await links.reading?.value
        XCTAssertEqual(machine.asked, [["30e7316e3", "aaaa1111"]])
        XCTAssertEqual(links.commit("30e7316e3", cwd: "/work", folder: "/work")?.subject, "Keep the order")

        links.look(for: ["aaaa1111", "30e7316e3"], cwd: "/work", folder: "/work", client: machine)
        await links.reading?.value
        XCTAssertEqual(machine.asked.count, 1)
        time += 60
        links.look(for: ["aaaa1111", "30e7316e3"], cwd: "/work", folder: "/work", client: machine)
        await links.reading?.value
        XCTAssertEqual(machine.asked.last, ["aaaa1111"])
    }

    func testAMachineThatDoesNotNameTheRequestIsNotAsked() async {
        let machine = CommitMachine()
        machine.knows = false
        let links = ChatCommitLinks()
        links.look(for: ["30e7316e3"], cwd: "/work", folder: nil, client: machine)
        await links.reading?.value
        XCTAssertEqual(machine.asked, [])
    }

    func testATappedCommitOpensWhereTheMachineHasItNow() async {
        let machine = CommitMachine()
        let links = ChatCommitLinks()
        links.look(for: ["30e7316e3"], cwd: "/work", folder: nil, client: machine)
        await links.reading?.value

        machine.place = "/moved"
        var commit = await links.open("30e7316e3", cwd: "/work", folder: nil, client: machine)
        XCTAssertEqual(commit?.cwd, "/moved")
        XCTAssertEqual(machine.asked.last, [CommitMachine.sha])

        machine.fails = true
        commit = await links.open("30e7316e3", cwd: "/work", folder: nil, client: machine)
        XCTAssertEqual(commit?.cwd, "/moved")
        XCTAssertFalse(links.gone)

        machine.knows = false
        let asked = machine.asked.count
        commit = await links.open("30e7316e3", cwd: "/work", folder: nil, client: machine)
        XCTAssertEqual(commit?.cwd, "/moved", "A machine that no longer knows the request says nothing either")
        XCTAssertEqual(machine.asked.count, asked)
        machine.knows = true

        machine.fails = false
        machine.place = nil
        commit = await links.open("30e7316e3", cwd: "/work", folder: nil, client: machine)
        XCTAssertNil(commit)
        XCTAssertTrue(links.gone)
        XCTAssertNil(links.commit("30e7316e3", cwd: "/work", folder: nil))
    }
}

@MainActor private final class CommitMachine: MachineRequesting, MachineFeatures {
    static let sha = "30e7316e3" + String(repeating: "a", count: 31)
    var asked: [[String]] = []
    var knows = true
    var fails = false
    /// The checkout that has the commit, or nil once it is gone.
    var place: String? = "/work"

    func answers(_ type: WireRequest) -> Bool { knows && type == .gitFindCommits }

    func request(_ type: WireRequest, payload: JSONValue) async throws -> JSONValue {
        let hashes = payload["hashes"]?.arrayValue?.compactMap(\.stringValue) ?? []
        asked.append(hashes)
        if fails { throw MachineClientError.disconnected }
        let found = hashes.filter { Self.sha.hasPrefix($0) && place != nil }
        return .object([
            "commits": .array(
                found.map {
                    .object([
                        "hash": .string($0), "sha": .string(Self.sha), "subject": .string("Keep the order"),
                        "cwd": .string(place ?? ""),
                    ])
                })
        ])
    }

    func subscribe(_ event: WireEvent, handler: @escaping @MainActor @Sendable (JSONValue) -> Void) -> () -> Void { {} }
}
