import Foundation
import Testing

@testable import RuimteShared

/// `FormatPortTests` holds every function `@adecore/ui/format` has. These are the phone's own: a time to the second and
/// a moment by its weekday.
struct FormatTests {
    private let zone = TimeZone(identifier: "Europe/Amsterdam")!

    private func region(_ region: String) -> FormatLocale {
        FormatLocale(region: Locale(identifier: region), language: Locale(identifier: "en"), timeZone: zone)
    }

    @Test func aTimeToTheSecondCountsToTwentyFourOrSaysAMWhereTheRegionDoes() {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = zone
        let at = calendar.date(from: DateComponents(year: 2026, month: 9, day: 19, hour: 8, minute: 5, second: 9))!
        #expect(Format.clockSeconds(at, in: region("nl_NL")) == "08:05:09")
        #expect(Format.clockSeconds(at, in: region("en_US")) == "08:05:09 AM")
    }

    @Test func aTimeInRunningTextHasNoLeadingZero() {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = zone
        let at = calendar.date(from: DateComponents(year: 2026, month: 9, day: 19, hour: 8, minute: 5))!
        #expect(Format.moment(at, now: at, in: region("en_US"), padded: false) == "8:05 AM")
        #expect(Format.moment(at, now: at, in: region("en_US")) == "08:05 AM")
        #expect(Format.moment(at, now: at, in: region("nl_NL"), padded: false) == "8:05")
    }

    @Test func aMomentAheadNamesItsWeekdayUntilThatWouldReadAsTheComingOne() {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = zone
        let now = calendar.date(from: DateComponents(year: 2026, month: 9, day: 19, hour: 8, minute: 5))!
        let day = 86_400.0
        #expect(Format.weekMoment(now.addingTimeInterval(3_600), now: now, in: region("nl_NL")) == "09:05")
        #expect(Format.weekMoment(now.addingTimeInterval(5 * day), now: now, in: region("nl_NL")) == "Thu 08:05")
        let next = now.addingTimeInterval(6 * day)
        #expect(
            Format.weekMoment(next, now: now, in: region("nl_NL")) == Format.dayClock(next, in: region("nl_NL")))
    }
}
