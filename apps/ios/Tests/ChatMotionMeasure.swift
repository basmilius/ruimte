import Darwin
import RuimtePulsar
import RuimteTransport
import SwiftUI
import UIKit
import XCTest

@testable import Ruimte

/// How evenly a streamed answer moves and what it costs the main thread, in real time. Asserts nothing, and runs only
/// when `RUIMTE_CHAT_MOTION` is set (`TEST_RUNNER_RUIMTE_CHAT_MOTION` through `xcodebuild`).
final class ChatMotionMeasure: XCTestCase {
    /// How long it takes until the list is drawn at its new end, from the moment something comes in.
    @MainActor func testTheTimeToTheEnd() async throws {
        let (presentation, list, window) = try await chat()
        defer { window.close() }
        var text = ""
        func answer(_ more: String) {
            text += more
            presentation.upsert(Self.reply(text, streaming: true).chatItem, textOnly: true)
        }
        func settles(_ name: String, _ change: () -> Void) async throws {
            let recorder = MotionRecorder(list)
            let from = list.geometry.bottom
            let began = CACurrentMediaTime()
            change()
            try await Task.sleep(for: .seconds(1.2))
            recorder.stop()
            print("CHAT-END \(name): \(recorder.settled(since: began, from: from))")
        }
        answer("The first words. ")
        try await Task.sleep(for: .seconds(1))
        try await settles("sentence") { answer(Self.paragraphs[0] + "\n\n") }
        try await settles("table") { answer(Self.blocks[2] + "\n\n") }
        try await settles("code") { answer(Self.blocks[1] + "\n\n") }
        // As a model writes prose, 160 characters a second.
        let prose = Array(repeating: Self.paragraphs[1], count: 5).joined(separator: "\n\n")
        let steady = MotionRecorder(list)
        for start in stride(from: 0, to: prose.count, by: 8) {
            answer(String(prose.dropFirst(start).prefix(8)))
            try await Task.sleep(for: .milliseconds(50))
        }
        steady.stop()
        print(
            "CHAT-END steady stream: at most \(steady.behind.points) pt behind and \(steady.behind.seconds * 1000) ms")
        try await Task.sleep(for: .seconds(1))
        try await settles("tool row") {
            presentation.upsert(ChatWire.item("call", "tool", at: 5, ["name": .string("Bash")]).chatItem)
        }
        try await settles("own message") {
            presentation.upsert(ChatWire.item("sent", "user", at: 6, ["text": .string("And the cache?")]).chatItem)
        }
        presentation.upsert(
            ChatWire.item("next", "assistant", at: 7, ["text": .string("Yes. "), "streaming": .bool(true)]).chatItem)
        try await Task.sleep(for: .seconds(1))
        let burst = String(Array(repeating: Self.paragraphs[1], count: 10).joined(separator: "\n\n").prefix(2000))
        try await settles("burst of \(burst.count) characters") {
            presentation.upsert(
                ChatWire.item(
                    "next", "assistant", at: 7, ["text": .string("Yes. " + burst), "streaming": .bool(true)]
                ).chatItem, textOnly: true)
        }
    }

    /// How an answer that comes in one piece is written, and whether that holds a frame up.
    @MainActor func testLumps() async throws {
        let (presentation, list, window) = try await chat()
        defer { window.close() }
        let markdown = (0..<4).flatMap { _ in Self.paragraphs + Self.blocks }.joined(separator: "\n\n")
        let prose = Array(repeating: Self.paragraphs[1], count: 14).joined(separator: "\n\n")
        var place = 5.0
        func answer(_ id: String, _ text: Substring, streaming: Bool, textOnly: Bool = false) {
            presentation.upsert(
                ChatWire.item(
                    id, "assistant", at: place, ["text": .string(String(text)), "streaming": .bool(streaming)]
                ).chatItem, textOnly: textOnly)
        }
        func written(_ name: String, _ change: (String) async throws -> Void) async throws {
            place += 1
            let id = "lump-\(place)"
            let recorder = MotionRecorder(list)
            recorder.pacer = { presentation.entries.first { $0.id == id }?.items.first?.pacer }
            let began = CACurrentMediaTime()
            let cpu = mainThreadSeconds()
            try await change(id)
            try await Task.sleep(for: .seconds(1.5))
            recorder.stop()
            print(
                "CHAT-LUMP \(name): \(recorder.lump(since: began)), main thread \(Int((mainThreadSeconds() - cpu) * 1000)) ms"
            )
            try await Task.sleep(for: .seconds(0.5))
        }
        for round in 1...2 {
            for count in [200, 600, 2000, 2700] {
                try await written("\(count) of prose, done, \(round)") {
                    answer($0, prose.prefix(count), streaming: false)
                }
            }
            try await written("2000 of markdown, done, \(round)") {
                answer($0, markdown.prefix(2000), streaming: false)
            }
            try await written("0, 2090 after 12 ms, 694 in 2.2 s, \(round)") { id in
                answer(id, "", streaming: true)
                try await Task.sleep(for: .milliseconds(12))
                answer(id, markdown.prefix(2090), streaming: true, textOnly: true)
                for delta in 1...22 {
                    try await Task.sleep(for: .milliseconds(100))
                    answer(id, markdown.prefix(2090 + 694 * delta / 22), streaming: delta < 22, textOnly: delta < 22)
                }
            }
        }
    }

    /// Whether a piece of an answer costs more the longer the answer is, by the main thread time of each quarter. Build
    /// with `SWIFT_OPTIMIZATION_LEVEL=-O`, or the app's own code weighs more than it does for a person.
    @MainActor func testTheCostOfALongerAnswer() async throws {
        func prose(_ count: Int) -> [String] { (0..<count).map { Self.paragraphs[$0 % 2] } }
        for (name, blocks) in [
            ("8 paragraphs", prose(8)), ("40 paragraphs", prose(40)), ("100 paragraphs", prose(100)),
            ("table and code", prose(4) + Self.blocks + prose(8)),
        ] {
            let (presentation, _, window) = try await chat()
            defer { window.close() }
            let characters = Array(blocks.joined(separator: "\n\n"))
            let pieces = stride(from: 24, through: characters.count, by: 24).map { String(characters[..<$0]) }
            var costs: [Double] = []
            for quarter in 0..<4 {
                let part = pieces[pieces.count * quarter / 4..<pieces.count * (quarter + 1) / 4]
                let cpu = mainThreadSeconds()
                for piece in part {
                    presentation.upsert(Self.reply(piece, streaming: true).chatItem, textOnly: true)
                    try await Task.sleep(for: .milliseconds(66))
                }
                costs.append((mainThreadSeconds() - cpu) / Double(part.count) * 1000)
            }
            print("CHAT-COST \(name): \(costs.map { String(format: "%.1f", $0) }.joined(separator: ", ")) ms per piece")
        }
    }

    @MainActor func testAStreamedAnswer() async throws {
        let (presentation, list, window) = try await chat()
        defer { window.close() }
        let answer = (0..<3).flatMap { _ in Self.paragraphs + Self.blocks }.joined(separator: "\n\n")
        var random = SplitMix(state: 7)
        let recorder = MotionRecorder(list)
        let began = CACurrentMediaTime()
        let cpu = mainThreadSeconds()
        var sent = answer.startIndex
        while sent < answer.endIndex {
            // Bursts as a model writes them: a few characters up to a sentence, with uneven waits between them.
            sent =
                answer.index(sent, offsetBy: Int.random(in: 6...70, using: &random), limitedBy: answer.endIndex)
                ?? answer.endIndex
            presentation.upsert(
                Self.reply(String(answer[..<sent]), streaming: sent < answer.endIndex).chatItem, textOnly: true)
            try await Task.sleep(for: .milliseconds(Int.random(in: 40...420, using: &random)))
        }
        let streamed = CACurrentMediaTime() - began
        let spent = mainThreadSeconds() - cpu
        try await Task.sleep(for: .seconds(2))
        recorder.stop()
        print(recorder.report(seconds: streamed, mainThread: spent, distance: list.geometry.bottom))
    }

    @MainActor private func chat() async throws -> (ChatPresentation, ChatTimelineCollection, UIWindow) {
        try XCTSkipUnless(ProcessInfo.processInfo.environment["RUIMTE_CHAT_MOTION"] != nil)
        let presentation = ChatPresentation()
        presentation.ownThread = true
        presentation.replace(
            [
                ChatWire.item("before", "user", turn: "t0", at: 1, ["text": .string("How does the list settle?")]),
                ChatWire.item(
                    "earlier", "assistant", turn: "t0", at: 2,
                    ["text": .string(Array(repeating: Self.paragraphs[0], count: 6).joined(separator: "\n\n"))]),
                ChatWire.item("asked", "user", at: 3, ["text": .string("What did you change?")]),
                Self.reply("", streaming: true),
            ].map(\.chatItem), info: ChatWire.info(["activeTurnId": .string("t1")]).chatInfo)
        let controller = UIHostingController(
            rootView: ChatTimeline(
                presentation: presentation, client: SilentMachineClient(), chatID: "chat", topInset: 100,
                bottomInset: 120
            )
            .environment(\.scenePhase, .active))
        // The app behind it draws a page of its own on the main thread.
        for case let scene as UIWindowScene in UIApplication.shared.connectedScenes {
            for other in scene.windows { other.rootViewController = nil }
        }
        let window = UIWindow.showing(controller, size: CGSize(width: 402, height: 874))
        try await Task.sleep(for: .seconds(2))
        return (presentation, try XCTUnwrap(controller.view.descendant(of: ChatTimelineCollection.self)), window)
    }

    private static func reply(_ text: String, streaming: Bool) -> JSONValue {
        ChatWire.item("answer", "assistant", at: 4, ["text": .string(text), "streaming": .bool(streaming)])
    }

    private func mainThreadSeconds() -> Double {
        var info = thread_basic_info()
        var count = mach_msg_type_number_t(MemoryLayout<thread_basic_info>.size / MemoryLayout<integer_t>.size)
        let thread = mach_thread_self()
        defer { mach_port_deallocate(mach_task_self_, thread) }
        _ = withUnsafeMutablePointer(to: &info) {
            $0.withMemoryRebound(to: integer_t.self, capacity: Int(count)) {
                thread_info(thread, thread_flavor_t(THREAD_BASIC_INFO), $0, &count)
            }
        }
        return Double(info.user_time.seconds + info.system_time.seconds)
            + Double(info.user_time.microseconds + info.system_time.microseconds) / 1_000_000
    }

    private static let paragraphs = [
        "The parser reads one token ahead, so a nested list no longer closes its parent. I checked it against the **forty samples** in `fixtures/lists` and they all pass.",
        "The slow part was the sort. It ran on every keystroke over the whole list, while only the rows that changed need a new place. A failed read now says which file it was, and the cache keys on the *content* of a file.",
    ]
    private static let blocks = [
        "## What moved\n\n- The queue holds *one* entry per file\n- A stopped run clears its own entry\n- The log names the run it belongs to",
        "```ts\nexport function settle(rows: readonly Row[]): Row[] {\n    const kept = rows.filter((row) => !row.changed);\n\n    return merge(kept, rows);\n}\n```",
        "| Step | Before | After |\n| --- | ---: | ---: |\n| Read | 42 ms | 11 ms |\n| Sort | 118 ms | 9 ms |",
    ]
}

@MainActor private final class SilentMachineClient: MachineRequesting {
    func request(_ type: WireRequest, payload: JSONValue) async throws -> JSONValue { .object([:]) }
    func subscribe(_ event: WireEvent, handler: @escaping @MainActor @Sendable (JSONValue) -> Void) -> () -> Void { {} }
}

private struct SplitMix: RandomNumberGenerator {
    var state: UInt64

    mutating func next() -> UInt64 {
        state &+= 0x9E37_79B9_7F4A_7C15
        var mixed = (state ^ (state >> 30)) &* 0xBF58_476D_1CE4_E5B9
        mixed = (mixed ^ (mixed >> 27)) &* 0x94D0_49BB_1331_11EB
        return mixed ^ (mixed >> 31)
    }
}

/// The offset of the list on every frame.
@MainActor private final class MotionRecorder: NSObject {
    private let list: ChatTimelineCollection
    private var link: CADisplayLink?
    private var samples: [(at: Double, offset: Double, end: Double)] = []
    /// What writes the answer that is measured, and what it had on screen on every frame.
    var pacer: (() -> ChatPacer?)?
    private var shown: [(at: Double, count: Int, isBehind: Bool)] = []

    init(_ list: ChatTimelineCollection) {
        self.list = list
        super.init()
        let link = CADisplayLink(target: self, selector: #selector(sample))
        link.add(to: .main, forMode: .common)
        self.link = link
    }

    func stop() { link?.invalidate() }

    @objc private func sample(_ link: CADisplayLink) {
        let now = max(link.timestamp, CACurrentMediaTime())
        samples.append((now, list.shownOffset, list.geometry.bottom))
        if let pacer = pacer?() { shown.append((now, pacer.shown.utf8.count, pacer.isBehind)) }
    }

    func settled(since began: Double, from: Double) -> String {
        guard let end = samples.last?.end else { return "nothing" }
        let last = samples.lastIndex { abs($0.offset - end) > 2 } ?? -1
        let there = samples[min(last + 1, samples.count - 1)].at
        let moves = samples.first { abs($0.end - from) > 2 }
        return """
            at its end after \(Int((there - began) * 1000)) ms, \
            the new end there after \(moves.map { Int(($0.at - began) * 1000) } ?? 0) ms, \
            \(Int(end - from)) pt
            """
    }

    func lump(since began: Double) -> String {
        func after(_ time: Double?) -> Int { time.map { Int(($0 - began) * 1000) } ?? -1 }
        let first = shown.first { $0.count > 0 }
        let steps = zip(shown, shown.dropFirst()).filter { $1.count != $0.count }
        let end = samples.last?.end ?? 0
        let settled = samples.lastIndex { abs($0.offset - end) > 2 }.map { samples[min($0 + 1, samples.count - 1)].at }
        let gaps = zip(samples, samples.dropFirst()).map { $1.at - $0.at }
        return """
            first \(first?.count ?? 0) bytes after \(after(first?.at)) ms, \
            2000 after \(after(shown.first { $0.count >= 2000 }?.at)) ms, \
            all after \(after(steps.last?.1.at)) ms in \(steps.count + 1) steps, list at its end after \(after(settled)) ms, \
            longest frame \(Int((gaps.max() ?? 0) * 1000)) ms, frames over 25 ms \(gaps.filter { $0 > 0.025 }.count) \
            of \(gaps.count)
            """
    }

    /// The most the drawing is behind the end, and the longest it takes to get where the end was.
    var behind: (points: Double, seconds: Double) {
        var seconds = 0.0
        for (index, sample) in samples.enumerated() {
            guard let there = samples[index...].first(where: { $0.offset >= sample.end - 2 }) else { continue }
            seconds = max(seconds, there.at - sample.at)
        }
        return (samples.map { $0.end - $0.offset }.max() ?? 0, seconds)
    }

    func report(seconds: Double, mainThread: Double, distance: Double) -> String {
        let steps = zip(samples, samples.dropFirst()).map { abs($1.offset - $0.offset) }
        let moving = steps.filter { $0 > 0.01 }
        // The unevenness over a tenth of a second, which is what the eye follows, apart from the length of a frame.
        var speeds: [Double] = []
        var index = 0
        while index + 6 < samples.count {
            let elapsed = samples[index + 6].at - samples[index].at
            speeds.append((samples[index + 6].offset - samples[index].offset) / elapsed)
            index += 6
        }
        let mean = speeds.reduce(0, +) / Double(max(1, speeds.count))
        let spread = (speeds.reduce(0) { $0 + pow($1 - mean, 2) } / Double(max(1, speeds.count))).squareRoot()
        let late = zip(samples, samples.dropFirst()).filter { $1.at - $0.at > 0.025 }.count
        return """
            CHAT-MOTION streamed \(seconds) s, main thread \(mainThread / seconds * 1000) ms per second, \
            frames \(samples.count), late frames \(late), frames that move \(moving.count), \
            largest step \(steps.max() ?? 0) pt, steps over 4 pt \(steps.filter { $0 > 4 }.count), \
            backward steps \(zip(samples, samples.dropFirst()).filter { $1.offset < $0.offset - 0.5 }.count), \
            speed \(mean) pt/s, spread \(spread) pt/s, end \(samples.last?.offset ?? 0) of \(distance), \
            at most \(behind.points) pt behind and \(behind.seconds * 1000) ms
            """
    }
}

extension ChatTimelineCollection {
    /// The offset its rows are drawn at, where Core Animation may still be moving them.
    var shownOffset: CGFloat {
        guard let row = visibleCells.first?.layer, let drawn = row.presentation() else { return contentOffset.y }
        return contentOffset.y + row.position.y - drawn.position.y
    }
}
