import Foundation
import Testing

@testable import RuimteShared

private let updated = Date(timeIntervalSince1970: 1_790_000_000)

@Test func widgetDataSaysItsAgeOnlyOnceItIsAnHourOld() {
    #expect(WidgetAge.label(updatedAt: updated, at: updated.addingTimeInterval(3599)) == nil)
    #expect(WidgetAge.label(updatedAt: updated, at: updated.addingTimeInterval(-60)) == nil)
    let old = updated.addingTimeInterval(2 * 3600 + 60)
    #expect(WidgetAge.label(updatedAt: updated, at: old) == Format.ago(milliseconds: 2 * 3_600_000))
}

@Test func widgetRedrawsEachHourItsAgeChanges() {
    let fresh = WidgetAge.moments(updatedAt: updated, after: updated)
    #expect(fresh.count == 24)
    #expect(fresh.first == updated.addingTimeInterval(3600))
    let later = WidgetAge.moments(updatedAt: updated, after: updated.addingTimeInterval(5400))
    #expect(later.first == updated.addingTimeInterval(7200))
}
