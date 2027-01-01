import Foundation
import RuimtePulsar
import RuimteTransport
import Testing

@testable import Ruimte

@Suite(.serialized) @MainActor struct OutputTests {
    private static let now = Date(timeIntervalSince1970: 1_792_000_000)

    private static let calendar = Calendar.gregorian(in: "UTC")

    @Test func theListRunsNewestFirstUnderTodayThisWeekAndEarlier() {
        let today = Self.calendar.startOfDay(for: Self.now)
        let items = [
            item("old", at: today.addingTimeInterval(-10 * 86_400)),
            item("morning", at: today.addingTimeInterval(3_600)),
            item("monday", at: today.addingTimeInterval(-5 * 86_400)),
            item("evening", at: today.addingTimeInterval(7_200)),
            item("edge", at: today.addingTimeInterval(-6 * 86_400)),
            item("before", at: today.addingTimeInterval(-6 * 86_400 - 1)),
        ]
        let groups = OutputGroup.groups(items, now: Self.now, calendar: Self.calendar)
        #expect(groups.map(\.period) == [.today, .week, .earlier])
        #expect(
            groups.map { $0.items.map(\.id) } == [["evening", "morning"], ["monday", "edge"], ["before", "old"]])
    }

    @Test func aKindThisVersionDoesNotKnowDrawsAsAnExport() {
        #expect(OutputKind.drawn("report") == "report")
        #expect(OutputKind.drawn("dataset") == "export")
        #expect(OutputKind.icon("dataset") == OutputKind.icon("export"))
    }

    @Test func theListReadsTheProjectAndReadsAgainWhenOneOfItsItemsChanges() async {
        let machine = OutputMachineFake(items: [Self.summary("a", title: "Morning summary")])
        let store = ProjectOutput(client: machine, projectID: "p1")
        store.start()
        await waitForNativeState { store.items?.count == 1 }
        #expect(machine.requests.first == .artifactWatch)
        #expect(machine.listed == 1)

        machine.items.append(Self.summary("b", title: "E2E report"))
        machine.emit(.object(["artifactId": .string("b"), "projectId": .string("other")]))
        machine.emit(.object(["artifactId": .string("b"), "projectId": .string("p1")]))
        await waitForNativeState { store.items?.count == 2 }
        #expect(machine.listed == 2)
        #expect(store.items?.last?.title == "E2E report")
        #expect(store.items?.first?.versionCount == 3)
        store.stop()
    }

    @Test func aDroppedLinkSaysTheMachineIsNotReachableAndAReconnectWatchesAndReadsAgain() async {
        let machine = OutputMachineFake(items: [Self.summary("a", title: "Morning summary")])
        let store = ProjectOutput(client: machine, projectID: "p1")
        store.start()
        await waitForNativeState { store.items != nil }
        machine.connection(false)
        #expect(!store.reachable)
        machine.connection(true)
        await machine.lists.wait(for: 2)
        #expect(machine.requests.filter { $0 == .artifactWatch }.count == 2)
        await waitForNativeState { store.reachable }
        store.stop()
    }

    @Test func aReadTheLinkDroppedUnderIsNotReachableRatherThanAnError() async {
        let machine = OutputMachineFake(items: [])
        machine.failure = .disconnected
        let store = ProjectOutput(client: machine, projectID: "p1")
        await store.load()
        #expect(!store.reachable)
        #expect(store.problem == nil)
        machine.failure = .server(code: "internal", message: "Broken")
        await store.load()
        #expect(store.problem == "Broken")
        machine.failure = nil
        await store.load()
        #expect(store.reachable)
        #expect(store.items == [])
    }

    @Test func anItemShowsItsLatestVersionUntilAnotherIsPickedAndGoesWhenRemoved() async {
        let machine = OutputMachineFake(items: [])
        let model = OutputItemModel(client: machine, artifactID: "a")
        model.start()
        await waitForNativeState { model.loaded }
        #expect(model.version?.number == 3)
        #expect(model.title == "Morning summary")
        model.selectedID = "v1"
        #expect(model.version?.number == 1)
        model.selectedID = "gone"
        #expect(model.version == nil)

        machine.emit(.object(["artifactId": .string("a"), "projectId": .string("p1"), "removed": .bool(true)]))
        #expect(model.gone)
        model.stop()
    }

    @Test func anItemTheMachineNoLongerKnowsIsGone() async {
        let machine = OutputMachineFake(items: [])
        machine.failure = .server(code: "not-found", message: "Not found")
        let model = OutputItemModel(client: machine, artifactID: "a")
        await model.load()
        #expect(model.gone)
        #expect(model.problem == nil)
    }

    @Test func theMakerIsYouOrTheModelTheAgentRanByItsCatalogName() async {
        let machine = OutputMachineFake(items: [])
        let model = OutputItemModel(client: machine, artifactID: "a")
        await model.load()
        #expect(model.maker(Self.provenance(maker: "person")) == String(localized: "You"))
        #expect(model.maker(Self.provenance(maker: "agent")) == String(localized: "Agent"))
        #expect(model.maker(Self.provenance(maker: "agent", agent: "claude")) == "Claude Code")
        #expect(model.maker(Self.provenance(maker: "agent", agent: "claude", model: "opus")) == "Claude Opus 5.5")
        #expect(model.maker(Self.provenance(maker: "agent", agent: "codex", model: "gpt-5-5")) == "GPT 5.5")
    }

    @Test func aVersionIsLabeledByItsNumberAndMoment() {
        let version = Self.version("v3", number: 3, at: 0).outputVersion
        #expect(version.label.hasPrefix("v3, "))
    }

    @Test func theChatIsNamedAsTheProjectNamesIt() {
        let views: [JSONValue] = [
            .object(["id": .string("chat-1"), "kind": .string("chat"), "name": .string("Release")]),
            .object([
                "id": .string("canvas"), "kind": .string("canvas"),
                "nodes": .array([
                    .object(["id": .string("chat-2"), "kind": .string("chat"), "title": .string("Nightly")])
                ]),
            ]),
        ]
        #expect(OutputContext.chatName(ProjectWire.stored(views), chatID: "chat-1") == "Release")
        #expect(OutputContext.chatName(ProjectWire.stored(views), chatID: "chat-2") == "Nightly")
        #expect(OutputContext.chatName(ProjectWire.stored(views), chatID: "chat-3") == nil)
    }

    @Test func aVersionOpensOnItsOneFileItsImagesOrTheListOfItsFiles() {
        #expect(OutputLayout(Self.files(["app.zip"]), kind: "build") == .file(0))
        #expect(OutputLayout(Self.files(["a.png", "b.jpg"]), kind: "screenshots") == .images)
        #expect(OutputLayout(Self.files(["report.md", "data.json"]), kind: "report") == .file(0))
        #expect(OutputLayout(Self.files(["data.json", "report.md"]), kind: "report") == .file(1))
        #expect(OutputLayout(Self.files(["appendix.md", "assets/a.png", "report.md"]), kind: "report") == .file(2))
        #expect(OutputLayout(Self.files(["weekly.md", "README.md"]), kind: "report") == .file(0))
        #expect(OutputLayout(Self.files(["README.md", "dashboard.html"]), kind: "page") == .file(1))
        #expect(OutputLayout(Self.files(["data.json", "table.csv"]), kind: "report") == .list)
        #expect(OutputLayout(Self.files(["a.png"]), kind: "image") == .images)
        #expect(OutputLayout(Self.files(["CHANGELOG.md", "app.zip"]), kind: "build") == .list)
    }

    @Test func theFilesStandInTheirFoldersWithTheOnesAtTheTopFirst() {
        let folders = OutputFolder.folders(Self.files(["src/a.ts", "app.bin", "assets/b.png", "src/c.ts"]).files)
        #expect(folders.map(\.path) == ["", "assets", "src"])
        #expect(folders.map(\.files) == [[1], [2], [0, 3]])
    }

    @Test func noFileOfAZipLeavesItsFolderOrTakesThePlaceOfAnother() {
        let files = Self.files(["../../evil.sh", "docs/a.md", "docs/A.md", "/top.txt"]).files
        #expect(OutputFiles.places(files) == ["evil.sh", "docs/a.md", "docs/A (2).md", "top.txt"])
    }

    @Test func theNamesInAZipAreTheOnesTheDesktopGives() {
        let names = [
            "..\\..\\evil.cmd", "C:/reports/result.csv", "logs/12:30?.txt", "data", "data/a.md", "docs", "Docs/a.md",
            "a??.txt", "a_.txt", "aux.txt", "com1/auxiliary.md",
        ]
        #expect(
            OutputFiles.places(Self.files(names).files) == [
                "evil.cmd", "result.csv", "logs/12_30_.txt", "data (2)", "data/a.md", "docs (2)", "Docs/a.md",
                "a_ (2).txt", "a_.txt", "_aux.txt", "_com1/auxiliary.md",
            ])
    }

    @Test func aZipIsNamedAfterItsTitleAndVersion() {
        #expect(OutputFiles.zipName(title: "Atlas 2.4: a/b", version: Self.files(["a.txt"])) == "Atlas 2.4 a b v2.zip")
        #expect(OutputFiles.zipName(title: "..", version: Self.files(["a.txt"])).hasSuffix(" v2.zip"))
        let long = OutputFiles.zipName(title: String(repeating: "報", count: 200), version: Self.files(["a.txt"]))
        #expect(long == String(repeating: "報", count: 66) + " v2.zip")
    }

    @Test func aVersionIsWrittenAsOneZipWithEveryFileInIt() async throws {
        let version = Self.files(["a.txt", "docs/b.txt"])
        var read: [Int] = []
        let url = try await OutputArchive.write(version, name: "Atlas v2.zip") { index, place in
            read.append(index)
            try Data("file \(index)".utf8).write(to: place)
        }
        let zip = try Data(contentsOf: url)
        #expect(read == [0, 1])
        #expect(url.lastPathComponent == "Atlas v2.zip")
        #expect(zip.starts(with: Data("PK".utf8)))
        #expect(zip.range(of: Data("Atlas v2/a.txt".utf8)) != nil)
        #expect(zip.range(of: Data("Atlas v2/docs/b.txt".utf8)) != nil)
    }

    @Test func aZipThatFailsHalfwayLeavesNothingOnThePhone() async {
        var work: URL?
        await #expect(throws: MachineClientError.self) {
            _ = try await OutputArchive.write(Self.files(["a.txt", "b.txt"]), name: "Halfway v2.zip") { index, place in
                work = place.deletingLastPathComponent().deletingLastPathComponent()
                guard index == 0 else { throw MachineClientError.server(code: "not-found", message: "Not found") }
                try Data("a".utf8).write(to: place)
            }
        }
        #expect(work.map { FileManager.default.fileExists(atPath: $0.path()) } == false)
    }

    @Test func oneShareLeavesTheFilesOfAnotherAloneUntilTheyAreOld() async throws {
        let later = Date.now.addingTimeInterval(7_200)
        let first = try await OutputExport.make(UUID().uuidString) { work in
            let file = work.appending(path: "a")
            try Data("a".utf8).write(to: file)
            // Another window shares while this one is still being made, however long that takes.
            _ = try await OutputExport.make(UUID().uuidString, now: later) { $0 }
            return file
        }
        _ = try await OutputExport.make(UUID().uuidString) { $0 }
        #expect(FileManager.default.fileExists(atPath: first.path()))
        _ = try await OutputExport.make(UUID().uuidString, now: later) { $0 }
        #expect(!FileManager.default.fileExists(atPath: first.path()))
    }

    @Test func aShareThatIsAskedForAgainIsMadeOnce() async throws {
        let key = UUID().uuidString
        var builds = 0
        let build: @MainActor (URL) async throws -> URL = { work in
            builds += 1
            await Task.yield()
            return work
        }
        async let one = OutputExport.make(key, build)
        async let two = OutputExport.make(key, build)
        let (first, second) = try await (one, two)
        let third = try await OutputExport.make(key, build)
        #expect(first == second && second == third)
        #expect(builds == 1)
    }

    @Test func aShareEveryoneLeftStopsAndLeavesNothing() async throws {
        let key = UUID().uuidString
        let (started, start) = AsyncStream.makeStream(of: URL.self)
        let share = Task {
            try await OutputExport.make(key) { work in
                start.yield(work)
                while true {
                    try Task.checkCancellation()
                    await Task.yield()
                }
            }
        }
        var arrived = started.makeAsyncIterator()
        let work = try #require(await arrived.next())
        share.cancel()
        await #expect(throws: CancellationError.self) { _ = try await share.value }
        #expect(!FileManager.default.fileExists(atPath: work.path()))
    }

    @Test func longTextIsCutAtItsLinesAndInsideOneTooLong() {
        #expect(OutputPlainText.blocks("ab\ncd\nef", size: 5) == ["ab", "cd\nef"])
        #expect(OutputPlainText.blocks("abcdefg", size: 3) == ["abc", "def", "g"])
    }

    private static func files(_ names: [String]) -> OutputVersion {
        let mimes = [
            "md": "text/markdown", "html": "text/html", "png": "image/png", "jpg": "image/jpeg",
            "json": "application/json",
        ]
        return OutputWire.version(
            "v2", number: 2,
            files: names.map { name in
                let ending = (name as NSString).pathExtension
                return OutputWire.file(name, mime: mimes[ending] ?? "application/octet-stream")
            }
        ).outputVersion
    }

    private func item(_ id: String, at date: Date) -> OutputItem {
        Self.summary(id, title: id, at: date.timeIntervalSince1970 * 1000).outputItem
    }

    static func provenance(maker: String, agent: String? = nil, model: String? = nil) -> OutputProvenance {
        OutputWire.provenance(maker: maker, agent: agent, model: model).outputProvenance
    }

    static func version(_ id: String, number: Int, at: Double) -> JSONValue {
        OutputWire.version(id, number: number, at: at)
    }

    static func summary(_ id: String, title: String, at: Double = 1_792_000_000_000) -> JSONValue {
        OutputWire.summary(id, title: title, at: at)
    }
}

@MainActor private final class OutputMachineFake: MachineRequesting {
    var items: [JSONValue]
    var failure: MachineClientError?
    private(set) var requests: [WireRequest] = []
    private(set) var listed = 0
    let lists = NativeArrival()
    private var observers: [@MainActor @Sendable (Bool) -> Void] = []
    private var handlers: [WireEvent: [@MainActor @Sendable (JSONValue) -> Void]] = [:]

    init(items: [JSONValue]) { self.items = items }

    func connection(_ connected: Bool) { for observer in observers { observer(connected) } }
    func emit(_ payload: JSONValue) { for handler in handlers[.artifactChanged] ?? [] { handler(payload) } }

    func request(_ type: WireRequest, payload: JSONValue) async throws -> JSONValue {
        requests.append(type)
        switch type {
        case .artifactList:
            listed += 1
            lists.record()
            if let failure { throw failure }
            return .object(["artifacts": .array(items)])
        case .artifactGet:
            if let failure { throw failure }
            return .object([
                "artifact": .object([
                    "artifactId": .string("a"), "projectId": .string("p1"), "projectName": .string("ruimte"),
                    "title": .string("Morning summary"), "kind": .string("report"), "createdAt": .number(0),
                ]),
                "versions": .array([
                    OutputTests.version("v3", number: 3, at: 3000), OutputTests.version("v2", number: 2, at: 2000),
                    OutputTests.version("v1", number: 1, at: 1000),
                ]),
                "chatPresent": .bool(true),
            ])
        case .providerList:
            return ProviderWire.list([
                ProviderWire.provider(
                    "claude", name: "Claude Code", models: [ProviderWire.model("opus", name: "Claude Opus 5.5")]),
                ProviderWire.provider("codex", name: "Codex"),
            ])
        default:
            return .object([:])
        }
    }

    func subscribe(_ event: WireEvent, handler: @escaping @MainActor @Sendable (JSONValue) -> Void) -> () -> Void {
        handlers[event, default: []].append(handler)
        return {}
    }

    func observeConnection(_ handler: @escaping @MainActor @Sendable (Bool) -> Void) -> () -> Void {
        observers.append(handler)
        handler(true)
        return {}
    }
}
