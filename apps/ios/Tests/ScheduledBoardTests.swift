import Foundation
import RuimtePulsar
import RuimteShared
import Testing

@testable import Ruimte

@Suite @MainActor struct ScheduledBoardTests {
    /// Monday 26 October 2026, 14:20 UTC.
    private static let now = Date(timeIntervalSince1970: 1_793_024_400)

    private static let calendar = Calendar.gregorian(in: "UTC")

    private static let english = FormatLocale(
        region: Locale(identifier: "en_GB"), language: Locale(identifier: "en"), timeZone: TimeZone(identifier: "UTC")!)

    @Test func routinesFallUnderWhatAPersonNeedsToKnow() {
        let hour = 3_600.0
        let entries = [
            entry("tonight", next: Self.now.addingTimeInterval(8 * hour)),
            entry("morning", next: Self.now.addingTimeInterval(18 * hour)),
            entry("friday", next: Self.now.addingTimeInterval(4 * 24 * hour)),
            entry("evening", next: Self.now.addingTimeInterval(2 * hour)),
            entry("paused", next: nil, paused: true),
            entry("unapproved", next: nil, approved: false),
            entry("ended", next: nil),
            entry(
                "waiting", next: Self.now.addingTimeInterval(19 * hour),
                runs: [run("r2", state: "needs-you", chat: "chat-1"), run("r1", state: "done")]),
        ]
        let board = ScheduledBoard.build([input(entries)], now: Self.now, calendar: Self.calendar)
        #expect(board.needsYou.map(\.item.entry.id) == ["waiting"])
        #expect(board.needsYou.first?.run.chatId == "chat-1")
        #expect(board.today.map(\.entry.id) == ["evening", "tonight"])
        #expect(board.overnight.map(\.entry.id) == ["morning", "waiting"])
        #expect(board.later.map(\.entry.id) == ["friday"])
        #expect(board.held.map(\.entry.id) == ["paused", "unapproved"])
        #expect(board.ended.map(\.entry.id) == ["ended"])
        #expect(board.answered)
    }

    @Test func aOnceThatRanKeepsThePageFromBeingEmpty() {
        let board = ScheduledBoard.build(
            [input([entry("once", next: nil, runs: [run("r1", state: "done")])])], now: Self.now,
            calendar: Self.calendar)
        #expect(!board.isEmpty)
        #expect(agenda(board.ended, week: nil) == [0])
    }

    @Test func anEarlierWeekHoldsAllOfItsRuns() throws {
        let daily = entry(
            "daily", next: Self.now.addingTimeInterval(86_400),
            runs: (0...14).map { day in run("r\(day)", state: "done", daysAgo: day) })
        let items = ScheduledBoard.build([input([daily])], now: Self.now, calendar: Self.calendar).later
        let monday = Self.calendar.startOfDay(for: Self.now)
        func week(_ offset: Int) throws -> DateInterval {
            let start = try #require(Self.calendar.date(byAdding: .day, value: offset * 7, to: monday))
            return DateInterval(start: start, end: start.addingTimeInterval(7 * 86_400))
        }
        #expect(agenda(items, week: try week(-1)) == [-7, -6, -5, -4, -3, -2, -1])
        #expect(agenda(items, week: try week(-2)) == [-14, -13, -12, -11, -10, -9, -8])
        #expect(agenda(items, week: try week(0)) == [0, 1])
        #expect(agenda(items, week: nil) == [-7, -6, -5, -4, -3, -2, -1, 0, 1])
    }

    @Test func aNextRunFromAWeekOffNamesItsDate() {
        func words(_ days: Double) -> String {
            RoutineEntry.nextWords(
                Self.now.addingTimeInterval(days * 86_400), now: Self.now, calendar: Self.calendar, in: Self.english)
        }
        let time = "14:20"
        #expect(words(0) == String(localized: "Today \(time)"))
        #expect(words(1) == String(localized: "Tomorrow \(time)"))
        #expect(words(6) == "Sun 14:20")
        #expect(words(7) == "2 Nov at 14:20")
    }

    @Test func aMachineWithoutRoutinesIsNamedAndListsNothing() {
        let older = ScheduledMachineInput(
            machineID: "old", machineName: "Studio", answers: false, entries: [])
        let unreached = ScheduledMachineInput(
            machineID: "far", machineName: "Laptop", answers: nil, entries: [])
        let board = ScheduledBoard.build([older, unreached], now: Self.now, calendar: Self.calendar)
        #expect(board.outdated == ["Studio"])
        #expect(!board.answered)
        #expect(board.isEmpty)
    }

    @Test func aScheduleReadsInWords() {
        func words(_ json: JSONValue) -> String { json.routineSchedule.words(timeZone: nil, in: Self.english) }
        let clock = "08:30"
        #expect(words(RoutineWire.weekly([1, 2, 3, 4, 5, 6, 7])) == String(localized: "Daily at \(clock)"))
        #expect(words(RoutineWire.weekly([1, 2, 3, 4, 5])) == String(localized: "Weekdays at \(clock)"))
        #expect(words(RoutineWire.weekly([7, 6])) == String(localized: "Weekends at \(clock)"))
        let days = "Mon, Thu"
        #expect(words(RoutineWire.weekly([4, 1])) == String(localized: "\(days) at \(clock)"))
        let day = "Mon 26 Oct"
        let time = "22:00"
        #expect(words(RoutineWire.once(date: "2026-10-26", time: "22:00")) == String(localized: "Once, \(day) \(time)"))
    }

    @Test func aCronShowsItsExpression() {
        let expression = "0 9 * * 1-5"
        let schedule = RoutineWire.cron(expression).routineSchedule
        #expect(schedule == .cron(RoutineCronSchedule(expression: expression)))
        #expect(schedule.words(timeZone: nil, in: Self.english) == String(localized: "Cron \(expression)"))
        #expect(schedule.words(timeZone: nil, in: Self.english) == "Cron 0 9 * * 1-5")
    }

    @Test func anIntervalReadsItsDaysStepAndWindow() {
        func words(_ days: [Int], _ every: Int) -> String {
            RoutineWire.interval(days, every: every).routineSchedule.words(timeZone: nil, in: Self.english)
        }
        let start = "09:00"
        let end = "17:00"
        func expected(_ days: String, _ step: String) -> String {
            String(localized: "\(days), \(step) from \(start) to \(end)")
        }
        let minutes = 30
        let hours = 2
        #expect(words([1, 2, 3, 4, 5], 60) == expected(String(localized: "Weekdays"), String(localized: "every hour")))
        #expect(
            words([1, 2, 3, 4, 5, 6, 7], minutes)
                == expected(String(localized: "Daily"), String(localized: "every \(minutes) minutes")))
        #expect(words([3, 1], 120) == expected("Mon, Wed", String(localized: "every \(hours) hours")))
    }

    @Test func anEntryReadsWhatTheMachineKeepsOfIt() {
        let entry = RoutineWire.entry(
            "deps", title: "Dependency check", projectName: "adecore", pausedAt: 1_792_000_000_000,
            runs: [RoutineWire.run("r1", state: "done", due: 1_792_000_000_000, version: 3)]
        ).routineEntry
        #expect(entry.isHeld)
        #expect(entry.nextDate == nil)
        #expect(entry.runs.first?.versionNumber == 3)
        #expect(entry.runs.first?.chatId == nil)
        #expect(entry.waitingRun == nil)
    }

    @Test func aRunStandsOnHomeWhileItGoesOnAndItsFailureUntilSomebodyLooks() throws {
        let suite = "routine-failures-\(UUID().uuidString)"
        let defaults = try #require(UserDefaults(suiteName: suite))
        defer { defaults.removePersistentDomain(forName: suite) }
        let failed = entry("failed", next: nil, runs: [run("f1", state: "failed")])
        let entries = [
            entry("waits", next: nil, runs: [run("w1", state: "needs-you", chat: "chat-w")]),
            entry("runs", next: nil, runs: [run("r1", state: "running", chat: "chat-r")]),
            entry("limited", next: nil, runs: [run("l1", state: "limit", chat: "chat-l")]),
            entry("fine", next: nil, runs: [run("d1", state: "done"), run("d0", state: "failed")]),
        ]
        let failures = RoutineFailures(defaults: defaults)
        let now = NowModel()
        func board(_ entries: [RoutineEntry]) -> NowBoard {
            let routines = ScheduledBoard.build([input(entries)], now: Self.now, calendar: Self.calendar)
            return now.board(with: routines, failures: failures)
        }

        failures.start(machineID: "mac", entries: entries + [failed])
        let first = board(entries + [failed])
        #expect(first.needsYou.map(\.target.itemID) == ["chat-w"])
        #expect(first.working.map(\.target.itemID) == ["chat-r"])
        #expect(first.paused.map(\.target.itemID) == ["chat-l"])
        #expect(first.failed.isEmpty)
        // The machine finds no node of a project behind the chat of a run, and refuses to snooze it.
        #expect((first.needsYou + first.working + first.paused).filter(\.canSnooze).isEmpty)

        // A command's run has no chat, so its row leads to the routine.
        let again = entry("failed", next: nil, runs: [run("f2", state: "failed"), run("f1", state: "failed")])
        let row = try #require(board(entries + [again]).failed.first)
        let target = RoutineTarget(machineID: "mac", projectID: again.projectId, routineID: "failed")
        #expect(row.run?.route == .routine(target))
        #expect(!row.canSnooze)
        failures.markSeen(machineID: "mac", entry: again)
        #expect(board(entries + [again]).failed.isEmpty)
        let restarted = RoutineFailures(defaults: defaults)
        #expect(restarted.openRun(machineID: "mac", entry: again) == nil)
        #expect(restarted.openRun(machineID: "mac", entry: failed)?.runId == "f1")
    }

    @Test func aRunWhoseChatAlreadyStandsOnTheBoardIsNotListedTwice() throws {
        let item = ScheduledItem(machineID: "mac", machineName: "Mac", entry: entry("runs", next: nil))
        let running = try run("r1", state: "running", chat: "chat-r").decoded(as: RoutineRun.self)
        let row = ProjectViewEntry(run: running, of: item)
        let board = NowBoard().adding([row])
        #expect(board.working == [row])
        #expect(board.adding([row]).working == [row])
    }

    private func input(_ entries: [RoutineEntry]) -> ScheduledMachineInput {
        ScheduledMachineInput(machineID: "mac", machineName: "Mac", answers: true, entries: entries)
    }

    private func run(_ id: String, state: String, chat: String? = nil, daysAgo: Int = 0) -> JSONValue {
        RoutineWire.run(
            id, state: state, due: (Self.now.timeIntervalSince1970 - Double(daysAgo) * 86_400) * 1000, chat: chat)
    }

    /// The days the agenda has a section for, counted from today.
    private func agenda(_ items: [ScheduledItem], week: DateInterval?) -> [Int] {
        let today = Self.calendar.startOfDay(for: Self.now)
        return RoutineAgenda.days(items, week: week, now: Self.now, calendar: Self.calendar).map { day, _ in
            Int(day.timeIntervalSince(today) / 86_400)
        }
    }

    private func entry(
        _ id: String, next: Date?, paused: Bool = false, approved: Bool = true, runs: [JSONValue] = []
    ) -> RoutineEntry {
        RoutineWire.entry(
            id, approved: approved, pausedAt: paused ? Self.now.timeIntervalSince1970 * 1000 : nil,
            next: next.map { $0.timeIntervalSince1970 * 1000 }, runs: runs
        ).routineEntry
    }
}
