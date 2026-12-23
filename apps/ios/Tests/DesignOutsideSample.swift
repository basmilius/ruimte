import Foundation
import RuimtePulsar

@testable import Ruimte

/// What the MacBook answers about its routines as the design draws them: the nightly usage report that ran last night
/// and failed while the machine slept the night before, a weekly digest and a release candidate check.
@MainActor enum DesignOutsideSample {
    static func answer(_ request: WireRequest, _ payload: JSONValue) -> JSONValue? {
        switch request {
        case .routineList:
            return .object([
                "routines": .array([nightly, digest, releaseCheck]), "revs": .object(["ruimte": .number(4)]),
                "timeZone": .string(TimeZone.current.identifier),
            ])
        default:
            return nil
        }
    }

    /// What a routine an agent proposed runs, in Full access and with a prompt longer than the screen.
    static let fullAccess: [String: JSONValue] = [
        "kind": .string("agent"),
        "prompt": .string(
            (1...30).map { "\($0). Read the changelog of the package and say what breaks when it is updated." }
                .joined(separator: "\n") + "\nThis line ends the prompt."),
        "provider": .string("claude"), "mode": .string("full-access"), "perRun": .string("new"),
        "selection": .object([
            "model": .string("claude-opus-5-6"), "options": .object(["effort": .string("high")]),
        ]),
        "picked": .object(["mentions": .array([.string("package.json")])]),
    ]

    private static let calendar = Calendar.current

    private static func milliseconds(_ date: Date) -> JSONValue {
        .number((date.timeIntervalSince1970 * 1000).rounded())
    }

    /// Today at `hour`, moved by `days`.
    private static func day(_ days: Int, at hour: Int) -> Date {
        let today = calendar.startOfDay(for: .now)
        let day = calendar.date(byAdding: .day, value: days, to: today) ?? today
        return calendar.date(byAdding: .hour, value: hour, to: day) ?? day
    }

    private static func entry(
        _ routine: [String: JSONValue], next: Date?, runs: [JSONValue] = [], artifact: Bool = false
    ) -> JSONValue {
        var entry: [String: JSONValue] = [
            "routine": .object(routine), "projectId": .string("ruimte"), "projectName": .string("Ruimte"),
            "shared": .bool(true), "local": .object(["account": .string("personal")]),
            "digest": .string("digest-\(routine["id"]?.stringValue ?? "")"), "approved": .bool(true),
            "next": next.map(milliseconds) ?? .null, "runs": .array(runs),
        ]
        if artifact { entry["artifactId"] = .string("usage-report") }
        return .object(entry)
    }

    private static func run(_ id: String, routine: String, due: Date, state: String, extra: [String: JSONValue] = [:])
        -> JSONValue
    {
        var run: [String: JSONValue] = [
            "runId": .string(id), "routineId": .string(routine), "projectId": .string("ruimte"),
            "kind": .string("scheduled"), "due": milliseconds(due), "at": milliseconds(due), "state": .string(state),
        ]
        run.merge(extra) { _, new in new }
        return .object(run)
    }

    private static var nightly: JSONValue {
        let today = day(0, at: 2)
        let tomorrow = day(1, at: 2)
        return entry(
            [
                "id": .string("nightly-usage"), "title": .string("Nightly usage report"), "kind": .string("agent"),
                "schedule": .object([
                    "kind": .string("weekly"), "days": .array((1...7).map { .number(Double($0)) }),
                    "time": .string("02:00"),
                ]),
                "outputKey": .string("usage-report"),
                "prompt": .string("Summarize yesterday's usage per account and post the report to Output."),
                "provider": .string("claude"), "mode": .string("auto"), "perRun": .string("new"),
            ],
            next: tomorrow,
            runs: [
                run(
                    "run-today", routine: "nightly-usage", due: today, state: "done",
                    extra: [
                        "chatId": .string("routine-chat-today"),
                        "endedAt": milliseconds(today.addingTimeInterval(180)),
                        "artifactId": .string("usage-report"), "versionNumber": .number(12),
                    ]),
                run(
                    "run-monday", routine: "nightly-usage", due: day(-1, at: 2), state: "failed",
                    extra: ["error": .string("The machine was asleep.")]),
            ], artifact: true)
    }

    private static var digest: JSONValue {
        entry(
            [
                "id": .string("weekly-digest"), "title": .string("Weekly digest"), "kind": .string("agent"),
                "schedule": .object([
                    "kind": .string("weekly"), "days": .array([.number(Double(weekday(of: .now)))]),
                    "time": .string("17:00"),
                ]),
                "outputKey": .string("weekly-digest"),
                "prompt": .string("Write a digest of what changed in Ruimte this week."),
                "provider": .string("claude"), "mode": .string("auto"), "perRun": .string("new"),
            ], next: day(0, at: 17))
    }

    private static var releaseCheck: JSONValue {
        entry(
            [
                "id": .string("release-candidate"), "title": .string("Release candidate check"),
                "kind": .string("launch"), "launchId": .string("release-check"),
                "schedule": .object([
                    "kind": .string("weekly"), "days": .array([.number(Double(weekday(of: day(3, at: 16))))]),
                    "time": .string("16:00"),
                ]),
                "outputKey": .string("release-check"),
            ], next: day(3, at: 16))
    }

    /// The routines' weekday: Monday is 1 and Sunday 7.
    private static func weekday(of date: Date) -> Int {
        (calendar.component(.weekday, from: date) + 5) % 7 + 1
    }
}
