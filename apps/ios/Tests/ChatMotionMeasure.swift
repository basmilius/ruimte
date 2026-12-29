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
    @MainActor func testAStreamedAnswer() async throws {
        try XCTSkipUnless(ProcessInfo.processInfo.environment["RUIMTE_CHAT_MOTION"] != nil)
        let presentation = ChatPresentation()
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
        let window = UIWindow.showing(controller, size: CGSize(width: 402, height: 874))
        defer { window.close() }
        try await Task.sleep(for: .seconds(2))
        let list = try XCTUnwrap(controller.view.descendant(of: ChatTimelineCollection.self))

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
    private var samples: [(at: Double, offset: Double)] = []

    init(_ list: ChatTimelineCollection) {
        self.list = list
        super.init()
        let link = CADisplayLink(target: self, selector: #selector(sample))
        link.add(to: .main, forMode: .common)
        self.link = link
    }

    func stop() { link?.invalidate() }

    @objc private func sample(_ link: CADisplayLink) { samples.append((link.timestamp, list.shownOffset)) }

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
            speed \(mean) pt/s, spread \(spread) pt/s, end \(samples.last?.offset ?? 0) of \(distance)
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
