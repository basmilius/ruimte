import Foundation

/// How a widget that never connects says its data is old. Fresh data says nothing.
public enum WidgetAge {
    public static let old: TimeInterval = 60 * 60

    /// "2h ago" once the data is an hour old, otherwise nil.
    public static func label(updatedAt: Date, at date: Date, in locale: FormatLocale = .current) -> String? {
        let age = date.timeIntervalSince(updatedAt)
        return age >= old ? Format.ago(milliseconds: age * 1000, in: locale) : nil
    }

    /// The moments the label changes over the next day, at which a widget draws itself again.
    public static func moments(updatedAt: Date, after now: Date) -> [Date] {
        let next = Int(max(0, now.timeIntervalSince(updatedAt)) / old) + 1
        return (next..<next + 24).map { updatedAt.addingTimeInterval(Double($0) * old) }.filter { $0 > now }
    }
}
