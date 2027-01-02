import Foundation
import RuimtePulsar
import RuimteShared
import RuimteTransport
import SwiftUI

/// Numbers as a block shows them. A tone, never the renderer, says whether a change is good.
enum UiFormat {
    static func number(_ value: Double) -> String { Format.rounded(value, decimals: 2) }

    /// A percent sign hugs the number; every other unit stands apart from it.
    static func withUnit(_ text: String, _ unit: String?) -> String {
        guard let unit, !unit.isEmpty else { return text }
        return unit == "%" ? text + unit : "\(text) \(unit)"
    }

    static func moment(milliseconds: Double) -> Date { Date(timeIntervalSince1970: milliseconds / 1000) }

    static func domain(_ address: String) -> String {
        guard let host = URL(string: address)?.host() else { return address }
        return host.hasPrefix("www.") ? String(host.dropFirst(4)) : host
    }

    static func baseName(_ path: String) -> String {
        var trimmed = path
        while trimmed.hasSuffix("/") { trimmed.removeLast() }
        return trimmed.split(separator: "/").last.map(String.init) ?? path
    }
}

enum UiTextLimit {
    /// The longest start of `text` within `limit` UTF-16 units, which is how the interpreter counts a TextField's
    /// characters, without cutting a character in two.
    static func clamp(_ text: String, to limit: Int) -> String {
        guard text.utf16.count > limit else { return text }
        var kept = ""
        var used = 0
        for character in text {
            let units = String(character).utf16.count
            if used + units > limit { break }
            kept.append(character)
            used += units
        }
        return kept
    }
}

/// The moment an Event's `at` names, read as `parseUiEventTime` in `@adecore/intelligent-ui` does.
struct UiEventTime: Equatable {
    enum Kind: Equatable { case time, date, dateTime }

    let kind: Kind
    let date: Date
    /// No offset was given: `date` holds the parts as written in UTC and is written in UTC, so no zone or clock
    /// change moves them. Otherwise it is a real instant, written in the reader's zone.
    let written: Bool
    /// A lone time that wrote seconds shows them; a date-time shows its minutes only.
    let seconds: Bool

    private static let pattern = try! NSRegularExpression(
        pattern:
            #"^(?:([0-9]{2}):([0-9]{2})(?::([0-9]{2})(?:\.[0-9]{1,9})?)?|([0-9]{4})-([0-9]{2})-([0-9]{2})(?:T([0-9]{2}):([0-9]{2})(?::([0-9]{2})(?:\.[0-9]{1,9})?)?(Z|[+-][0-9]{2}:[0-9]{2})?)?)\z"#
    )

    private static let utc: Calendar = {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "UTC")!
        return calendar
    }()

    /// Nil when `at` is no `HH:MM[:SS]`, `YYYY-MM-DD` or date-time with an optional offset, or names a day or a time
    /// that does not exist.
    init?(_ at: String) {
        let range = NSRange(at.startIndex..., in: at)
        guard let match = Self.pattern.firstMatch(in: at, range: range) else { return nil }
        func part(_ index: Int) -> Int? {
            Range(match.range(at: index), in: at).flatMap { Int(at[$0]) }
        }
        func validClock(_ hour: Int, _ minute: Int, _ second: Int) -> Bool {
            hour <= 23 && minute <= 59 && second <= 59
        }
        let calendar = Self.utc
        if let hour = part(1), let minute = part(2) {
            let second = part(3) ?? 0
            guard validClock(hour, minute, second),
                let date = calendar.date(
                    from: DateComponents(year: 2000, month: 1, day: 1, hour: hour, minute: minute, second: second))
            else { return nil }
            self.init(kind: .time, date: date, written: true, seconds: part(3) != nil)
            return
        }
        // The desktop reads a year under 100 as 19xx, which then differs from the one written.
        guard let year = part(4), year >= 100, let month = part(5), let day = part(6),
            let calendarDay = calendar.date(from: DateComponents(year: year, month: month, day: day)),
            calendar.dateComponents([.year, .month, .day], from: calendarDay)
                == DateComponents(year: year, month: month, day: day)
        else { return nil }
        guard let hour = part(7), let minute = part(8) else {
            self.init(kind: .date, date: calendarDay, written: true, seconds: false)
            return
        }
        let second = part(9) ?? 0
        guard validClock(hour, minute, second),
            let instant = calendar.date(
                from: DateComponents(
                    year: year, month: month, day: day, hour: hour, minute: minute, second: second))
        else { return nil }
        guard let zone = Range(match.range(at: 10), in: at).map({ String(at[$0]) }) else {
            self.init(kind: .dateTime, date: instant, written: true, seconds: false)
            return
        }
        guard let offset = Self.offsetMinutes(zone) else { return nil }
        self.init(
            kind: .dateTime, date: instant.addingTimeInterval(-Double(offset) * 60), written: false, seconds: false)
    }

    private init(kind: Kind, date: Date, written: Bool, seconds: Bool) {
        self.kind = kind
        self.date = date
        self.written = written
        self.seconds = seconds
    }

    /// The minutes east of UTC that `Z` or `+02:00` stand for, or nil for an offset no zone has: -12:00 to +14:00.
    private static func offsetMinutes(_ zone: String) -> Int? {
        if zone == "Z" { return 0 }
        guard let hours = Int(zone.dropFirst().prefix(2)), let minutes = Int(zone.suffix(2)) else { return nil }
        let offset = (zone.first == "-" ? -1 : 1) * (hours * 60 + minutes)
        return minutes > 59 || offset < -12 * 60 || offset > 14 * 60 ? nil : offset
    }

    /// What the row shows: a time as the region's clock, a date or date-time with its year once it is not this one.
    /// Text that names no moment stays as written.
    static func text(_ at: String, now: Date = .now, in locale: FormatLocale = .current) -> String {
        guard let moment = Self(at) else { return at }
        return moment.text(now: now, in: locale)
    }

    func text(now: Date = .now, in locale: FormatLocale = .current) -> String {
        var zoned = locale
        if written { zoned.timeZone = TimeZone(identifier: "UTC")! }
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = zoned.timeZone
        var reader = Calendar(identifier: .gregorian)
        reader.timeZone = locale.timeZone
        let withYear = calendar.component(.year, from: date) != reader.component(.year, from: now)
        switch kind {
        case .time: return seconds ? Format.clockSeconds(date, in: zoned) : Format.clock(date, in: zoned)
        case .date: return withYear ? Format.dayWithYear(date, in: zoned) : Format.day(date, in: zoned)
        case .dateTime:
            return withYear ? Format.dayClockWithYear(date, in: zoned) : Format.dayClock(date, in: zoned)
        }
    }
}

struct UiTableColumn: Equatable {
    enum Kind: String { case text, number, bytes, duration, date, file, tag, percent }

    let key: String
    let title: String
    let unit: String?
    let kind: Kind
    /// The tone of a tag cell, by the text it shows.
    var tones: [String: UiTone] = [:]
    /// Yes, partly and no as marks.
    var check = false

    var numeric: Bool { [.number, .bytes, .duration, .percent].contains(kind) }

    static let rowsShown = 50
    /// The Column children whose key some row has, each key once. A table without columns takes the keys of its
    /// rows, as numbers when every value there is one. Empty when nothing is usable, which draws the fallback.
    static func of(_ table: UiNode) -> [Self] {
        let rows = table.props["rows"]?.arrayValue?.compactMap(\.objectValue) ?? []
        let declared = table.children(of: "Column")
        if !declared.isEmpty {
            var seen: Set<String> = []
            return declared.compactMap { column in
                guard let key = column.string("key"), !seen.contains(key),
                    rows.isEmpty || rows.contains(where: { $0[key] != nil })
                else { return nil }
                seen.insert(key)
                return Self(
                    key: key, title: column.string("title") ?? key, unit: column.string("unit"),
                    kind: column.string("as").flatMap(Kind.init(rawValue:)) ?? .text,
                    tones: (column.props["tones"]?.objectValue ?? [:]).compactMapValues {
                        $0.stringValue.flatMap(UiTone.init(rawValue:))
                    }, check: column.bool("check") == true)
            }
        }
        var keys: [String] = []
        // A row's keys reach the app without the order the agent wrote them in, so a derived table sorts them.
        // The note already stands under the first cell of its row.
        let note = table.string("note")
        for row in rows {
            for key in row.keys.sorted() where !keys.contains(key) && key != note { keys.append(key) }
        }
        return keys.map { key in
            let values = rows.compactMap { $0[key] }.filter { $0 != .null }
            let numeric = !values.isEmpty && values.allSatisfy { $0.numberValue?.isFinite == true }
            return Self(key: key, title: key, unit: nil, kind: numeric ? .number : .text)
        }
    }
}

/// What one cell shows, decided before drawing so a value of the wrong kind never reaches a formatter.
enum UiTableCell: Equatable {
    case empty
    case text(String)
    case number(Double, UiTableColumn.Kind)
    /// Milliseconds since the epoch.
    case date(Double)
    case file(String)
    case tag(String)
    /// With what stands behind the mark, or empty.
    case check(UiTableMark, String)

    /// A duration is in milliseconds, a percent is the number before the sign and a date is milliseconds since the
    /// epoch or an ISO string.
    static func of(_ value: JSONValue?, column: UiTableColumn) -> Self {
        guard let value, value != .null, value != .string("") else { return .empty }
        if column.check {
            return UiTableMark.of(value).map { .check($0.mark, $0.text) } ?? .text(textOf(value))
        }
        switch column.kind {
        case .number, .bytes, .duration, .percent:
            if let number = numberOf(value) { return .number(number, column.kind) }
            return .text(textOf(value))
        case .date:
            if let number = value.numberValue, number.isFinite, abs(number) <= dateRange { return .date(number) }
            if let string = value.stringValue, let date = parseDate(string),
                abs(date.timeIntervalSince1970 * 1000) <= dateRange
            {
                return .date(date.timeIntervalSince1970 * 1000)
            }
            return .text(textOf(value))
        case .file:
            return value.stringValue.map(Self.file) ?? .text(textOf(value))
        case .tag:
            return .tag(textOf(value))
        case .text:
            return .text(textOf(value))
        }
    }

    /// The furthest a JavaScript Date reaches from the epoch either way, in milliseconds, as on the desktop.
    private static let dateRange = 8.64e15

    private static func numberOf(_ value: JSONValue) -> Double? {
        if let number = value.numberValue { return number.isFinite ? number : nil }
        if let string = value.stringValue?.trimmingCharacters(in: .whitespaces), !string.isEmpty,
            let number = Double(string), number.isFinite
        {
            return number
        }
        return nil
    }

    static func textOf(_ value: JSONValue) -> String {
        switch value {
        case .string(let string): return string
        case .number(let number):
            return number.rounded() == number && abs(number) < 1e15 ? String(Int64(number)) : String(number)
        case .bool(let bool): return bool ? "true" : "false"
        case .null: return "null"
        case .object, .array:
            return (try? value.encoded()).flatMap { String(data: $0, encoding: .utf8) } ?? ""
        }
    }

    private static func parseDate(_ string: String) -> Date? {
        ISO8601Parsing.date(string) ?? ISO8601Parsing.dateOnly.date(from: string)
    }

    /// The value of an Entry as a cell of its `as`, or nil where it stands as written: without a kind, and for text
    /// the kind cannot read.
    static func of(entry: UiNode) -> (cell: Self, column: UiTableColumn)? {
        guard let kind = entry.string("as").flatMap(UiTableColumn.Kind.init(rawValue:)), kind != .text else {
            return nil
        }
        let column = UiTableColumn(key: "value", title: entry.string("label") ?? "", unit: nil, kind: kind)
        let written = entry.label
        // A date in milliseconds arrives here as its digits, which a table would get as a number.
        let digits = kind == .date && written.wholeMatch(of: /[0-9]+/) != nil
        let cell = of(digits ? Double(written).map(JSONValue.number) : .string(written), column: column)
        switch cell {
        case .empty, .text: return nil
        default: return (cell, column)
        }
    }

    /// What the cell reads as, to a person and to VoiceOver.
    func text(column: UiTableColumn) -> String {
        switch self {
        case .empty: ""
        case .text(let text), .file(let text), .tag(let text): text
        case .check(let mark, let text): text.isEmpty ? mark.word : "\(mark.word), \(text)"
        case .number(let value, let kind):
            switch kind {
            case .bytes: Format.bytes(value)
            case .duration: Format.duration(milliseconds: value)
            case .percent: Format.percent(value)
            default: UiFormat.withUnit(UiFormat.number(value), column.unit)
            }
        case .date(let at): Format.moment(UiFormat.moment(milliseconds: at))
        }
    }
}

enum UiTableMark: String {
    case yes, partly, no

    /// Yes, partly or no, also as a boolean, with the words behind it. Nil for anything else, such as "unknown".
    static func of(_ value: JSONValue) -> (mark: Self, text: String)? {
        if let bool = value.boolValue { return (bool ? .yes : .no, "") }
        guard
            let match = value.stringValue?.wholeMatch(
                of: /\s*(yes|partly|no)\s*(?:[:,]\s*(.*?)\s*)?/.ignoresCase().dotMatchesNewlines()),
            let mark = Self(rawValue: match.1.lowercased())
        else { return nil }
        return (mark, match.2.map(String.init) ?? "")
    }

    var order: Int {
        switch self {
        case .yes: 2
        case .partly: 1
        case .no: 0
        }
    }

    var word: String {
        switch self {
        case .yes: String(localized: "Yes")
        case .partly: String(localized: "Partly")
        case .no: String(localized: "No")
        }
    }

    var icon: String {
        switch self {
        case .yes: "check"
        case .partly: "circle-dashed"
        case .no: "x"
        }
    }

    var color: Color {
        switch self {
        case .yes: MobileStyle.positive
        case .partly: MobileStyle.statusNeedsYou
        case .no: MobileStyle.muted
        }
    }
}

/// The order of a table: one of its columns, the largest first when `descending`.
struct UiTableSort: Equatable {
    let key: String
    let descending: Bool

    /// What `sort` on a Table asks for: a column key, with ` desc` behind it for the largest first. Nil for a key the
    /// table draws no column of.
    static func of(_ sort: String?, columns: [UiTableColumn]) -> Self? {
        guard let written = sort?.trimmingCharacters(in: .whitespacesAndNewlines) else { return nil }
        func drawn(_ key: String) -> Bool { columns.contains { $0.key == key } }
        // A key that itself ends in a direction is that key.
        if drawn(written) { return Self(key: written, descending: false) }
        guard let match = written.wholeMatch(of: /(.*?)\s+(asc|desc)/.ignoresCase()), drawn(String(match.1)) else {
            return nil
        }
        return Self(key: String(match.1), descending: match.2.lowercased() == "desc")
    }

    /// The order a person picked, kept as its direction and its key; nil once the table draws no such column.
    static func picked(_ stored: String?, columns: [UiTableColumn]) -> Self? {
        guard let stored, let split = stored.firstIndex(of: "\n") else { return nil }
        let key = String(stored[stored.index(after: split)...])
        guard columns.contains(where: { $0.key == key }) else { return nil }
        return Self(key: key, descending: stored[..<split] == "desc")
    }

    var pick: String { "\(descending ? "desc" : "asc")\n\(key)" }

    private enum Value {
        case number(Double)
        case text(String)

        init?(_ cell: UiTableCell) {
            switch cell {
            case .empty: return nil
            case .number(let value, _), .date(let value): self = .number(value)
            case .check(let mark, _): self = .number(Double(mark.order))
            case .text(let text), .file(let text), .tag(let text): self = .text(text)
            }
        }
    }

    /// The places of `rows` in the order of one column, so a row keeps the index live readings address it by.
    /// Numbers and dates order by value and text by the reader's language. In either direction a number stands
    /// before text and an empty cell last, and equal rows keep their order.
    static func order(_ rows: [[String: JSONValue]], column: UiTableColumn, descending: Bool) -> [Int] {
        let values = rows.map { Value(UiTableCell.of($0[column.key], column: column)) }
        func ascends(_ left: Int, _ right: Int) -> Bool {
            let ordered: ComparisonResult
            switch (values[left], values[right]) {
            case (nil, nil): ordered = .orderedSame
            case (nil, _): return false
            case (_, nil): return true
            case (.number, .text): return true
            case (.text, .number): return false
            case (.number(let first), .number(let second)):
                ordered = first == second ? .orderedSame : first < second ? .orderedAscending : .orderedDescending
            case (.text(let first), .text(let second)):
                ordered = first.compare(
                    second, options: [.caseInsensitive, .diacriticInsensitive, .numeric], locale: .current)
            }
            if ordered == .orderedSame { return left < right }
            return (ordered == .orderedAscending) != descending
        }
        return rows.indices.sorted(by: ascends)
    }
}

/// What a Stat shows beside its label. A value in words stands as written and compares with nothing.
struct UiStatFigure: Equatable {
    let value: String
    /// A unit that stands apart from its number and smaller. A percent sign hugs the number inside `value`.
    let unit: String?
    /// The change and what it changed from, or only the latter where nothing changed.
    let change: String?

    /// Nil for a Stat without a value, which draws its fallback.
    init?(_ node: UiNode) {
        guard let number = node.number("value") else {
            guard let words = node.string("value") else { return nil }
            value = words
            unit = nil
            change = nil
            return
        }
        let written = node.string("unit")
        let apart = written.map { !$0.isEmpty && $0 != "%" } == true
        value = apart ? UiFormat.number(number) : UiFormat.withUnit(UiFormat.number(number), written)
        unit = apart ? written : nil
        guard let previous = node.number("previous") else {
            change = nil
            return
        }
        let difference = number - previous
        let from = UiFormat.number(previous)
        let by = (difference > 0 ? "+" : "-") + UiFormat.number(abs(difference))
        change =
            difference == 0 ? String(localized: "from \(from)") : String(localized: "\(by) from \(from)")
    }
}

/// The course of a Stat as points in a unit square, on a scale of its own; one that never moves is a level line.
enum UiTrend {
    static func points(_ values: [Double]) -> [CGPoint] {
        guard values.count >= 2, let low = values.min(), let high = values.max() else { return [] }
        let span = high - low
        return values.enumerated().map { index, value in
            CGPoint(x: Double(index) / Double(values.count - 1), y: span == 0 ? 0.5 : 1 - (value - low) / span)
        }
    }
}

enum UiNumberInput {
    /// What a person typed as a number, or nil for text that is none or lies outside the field's range. A comma
    /// reads as the decimal mark, which is what a decimal pad types in most regions.
    static func parse(_ text: String, min: Double?, max: Double?) -> Double? {
        let written = text.trimmingCharacters(in: .whitespaces).replacingOccurrences(of: ",", with: ".")
        guard let value = Double(written), value.isFinite, min.map({ value >= $0 }) ?? true,
            max.map({ value <= $0 }) ?? true
        else { return nil }
        return value
    }

    /// One step up or down from `value`, kept inside the range.
    static func stepped(_ value: Double, by step: Double, min: Double?, max: Double?) -> Double {
        Swift.max(min ?? -.infinity, Swift.min(max ?? .infinity, value + step))
    }
}

/// The formatters are made once, since a timeline parses a date per row. Foundation documents them as thread-safe,
/// which the SDK does not mark as `Sendable`.
enum ISO8601Parsing {
    nonisolated(unsafe) static let fractional = formatter([.withInternetDateTime, .withFractionalSeconds])
    nonisolated(unsafe) static let whole = formatter([.withInternetDateTime])
    nonisolated(unsafe) static let dateOnly = formatter([.withFullDate])

    static func date(_ string: String) -> Date? {
        fractional.date(from: string) ?? whole.date(from: string)
    }

    private static func formatter(_ options: ISO8601DateFormatter.Options) -> ISO8601DateFormatter {
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = options
        return formatter
    }
}

/// The series a chart can draw: every key besides `label` with a finite number in some row, the first six.
struct UiChartData: Equatable {
    struct Series: Equatable {
        let key: String
        /// One per label, nil where a row has no number for this series.
        let values: [Double?]
    }

    /// Every row and every numeric series of a chart's data, whatever a drawing can hold.
    struct Values: Equatable {
        let labels: [String]
        let series: [Series]
    }

    static let maxSeries = 6
    static let maxRows = 60

    let labels: [String]
    let series: [Series]
    /// What it is drawn as: stacked data with a negative value stands side by side as bars.
    let kind: String
    /// The value a line is drawn at. Stacked bars start at zero, so a line below it has no place among them.
    let target: Double?
    /// The range the axis covers, from zero or below it, never empty.
    let min: Double
    let max: Double
    /// That range with its ends rounded, as the axis draws it.
    let domain: ClosedRange<Double>
    let truncated: Bool
    /// The rows of the data, drawn or not.
    let total: Int
    /// The numeric series past the first six, which only the values hold.
    let omitted: [String]
    let values: Values

    /// Nil when there is no row or no series, or when the numbers are too large to scale, which draws the fallback.
    init?(_ chart: UiNode) {
        let data = chart.props["data"]?.arrayValue?.compactMap(\.objectValue) ?? []
        let rows = Array(data.prefix(Self.maxRows))
        let keys = Self.numericKeys(rows)
        guard !rows.isEmpty, !keys.isEmpty else { return nil }
        let drawn = Self.values(rows, keys: Array(keys.prefix(Self.maxSeries)))
        let negative = drawn.series.contains { $0.values.contains { ($0 ?? 0) < 0 } }
        let requested = chart.string("kind") ?? "bar"
        let kind = requested == "stacked" && negative ? "bar" : requested
        let extents: [Double] =
            kind == "stacked"
            ? drawn.labels.indices.map { index in drawn.series.reduce(0) { $0 + ($1.values[index] ?? 0) } }
            : drawn.series.flatMap { $0.values.compactMap { $0 } }
        // The range reaches the target, so its line is always in the plot.
        let target = chart.number("target").flatMap { kind == "stacked" && $0 < 0 ? nil : $0 }
        let low = Swift.min(0, target ?? 0, extents.min() ?? 0)
        let high = Swift.max(0, target ?? 0, extents.max() ?? 0)
        guard let domain = Self.range(low, high) else { return nil }
        self.domain = domain
        labels = drawn.labels
        series = drawn.series
        self.kind = kind
        self.target = target
        min = low
        max = high == low ? low + 1 : high
        truncated = data.count > rows.count
        total = data.count
        let all = Self.numericKeys(data)
        omitted = all.filter { key in !drawn.series.contains { $0.key == key } }
        values = Self.values(data, keys: all)
    }

    /// The rounded ends of a value axis, or nil when no drawing can scale to them: the span has to be finite and above
    /// zero, and so does one over it, which rules out a subnormal span as well.
    static func range(_ low: Double, _ high: Double) -> ClosedRange<Double>? {
        let bottom = low < 0 ? -niceCeiling(-low) : 0
        let top = high > 0 ? niceCeiling(high) : bottom == 0 ? 1 : 0
        let span = top - bottom
        return span > 0 && span.isFinite && (1 / span).isFinite ? bottom...top : nil
    }

    /// A round number at or above `value`, for the end of an axis: 1, 2, 2.5 or 5 times a power of ten.
    static func niceCeiling(_ value: Double) -> Double {
        guard value > 0 else { return 0 }
        let power = pow(10, floor(log10(value)))
        return ([1, 2, 2.5, 5, 10].first { $0 * power >= value } ?? 10) * power
    }

    // A row's keys reach the app without the order the agent wrote them in, so each row's keys are sorted.
    private static func numericKeys(_ rows: [[String: JSONValue]]) -> [String] {
        var keys: [String] = []
        for row in rows {
            for key in row.keys.sorted()
            where key != "label" && !keys.contains(key) && row[key]?.numberValue?.isFinite == true {
                keys.append(key)
            }
        }
        return keys
    }

    private static func values(_ rows: [[String: JSONValue]], keys: [String]) -> Values {
        Values(
            labels: rows.map { row in
                if let string = row["label"]?.stringValue { return string }
                if let number = row["label"]?.numberValue { return UiTableCell.textOf(.number(number)) }
                return ""
            },
            series: keys.map { key in
                Series(key: key, values: rows.map { $0[key]?.numberValue.flatMap { $0.isFinite ? $0 : nil } })
            })
    }

    /// The highest value of all the data, drawn or not, and where it stands, which a screen reader hears as the main point.
    var top: (label: String, series: String, value: Double)? {
        var best: (label: String, series: String, value: Double)?
        for entry in values.series {
            for (index, value) in entry.values.enumerated() {
                if let value, best == nil || value > best!.value {
                    best = (values.labels[index], entry.key, value)
                }
            }
        }
        return best
    }
}

/// What the footer of a block that reads live data says about its last reading.
struct UiLiveStatus: Equatable {
    enum State: Equatable { case fresh, reading, failed, refused }

    let state: State
    /// What the block reads, by the names a person knows them by.
    let sources: [String]
    /// The oldest reading that succeeded; nil when nothing was read yet.
    let readAt: Date?
    /// The source that failed or was refused.
    let source: String?
    let reason: String?

    /// Nil for a block without queries. `order` names them as the block declares them. `lastReadAt` is when each
    /// query last read successfully, which a failed reading leaves standing.
    static func of(
        block: JSONValue, order: [String], readings: [String: JSONValue], reading: Bool,
        lastReadAt: [String: Double]
    ) -> Self? {
        let queries = block["queries"]?.objectValue ?? [:]
        guard !queries.isEmpty else { return nil }
        let names = order.filter { queries[$0] != nil }
        let failed = names.first { name in
            readings[name].map { $0["state"] != .string("fresh") } ?? false
        }
        let state: State =
            reading
            ? .reading
            : failed.flatMap { readings[$0]?["state"]?.stringValue == "refused" ? .refused : .failed } ?? .fresh
        return Self(
            state: state,
            sources: names.map { queries[$0]?["source"]?.stringValue ?? $0 },
            readAt: names.compactMap { lastReadAt[$0] }.min().map(UiFormat.moment(milliseconds:)),
            source: failed.map { queries[$0]?["source"]?.stringValue ?? $0 },
            reason: failed.flatMap { UiReason.text(readings[$0]) })
    }
}

/// Why a reading failed or a link stayed plain, in the person's language where this version knows the daemon's code,
/// and as the daemon wrote it for any other code.
enum UiReason {
    /// Why a choice did not go through. Words of a machine this version has no text for stay out, since they are
    /// written for an agent.
    static func choice(_ error: (any Error)?) -> String {
        if case .server(let code, _) = error as? MachineClientError {
            if code == "stale-read" { return String(localized: "This just changed. Look at it and try again.") }
            if let known = text(code: code, reason: nil) { return known }
        }
        return String(localized: "Could not send. Try again.")
    }

    static func text(_ reading: JSONValue?) -> String? {
        text(code: reading?["code"]?.stringValue, reason: reading?["reason"]?.stringValue)
    }

    static func text(code: String?, reason: String?) -> String? {
        switch code {
        case "access-unavailable": String(localized: "The chat that wrote this no longer has access.")
        case "block-stale": String(localized: "This block changed since it was drawn.")
        case "busy": String(localized: "Too many live blocks read at once.")
        case "diffs-unsupported": String(localized: "The machine does not show diffs in blocks.")
        case "home-unreadable": String(localized: "This machine could not read your Home.")
        case "link-unchecked": String(localized: "This link has to be checked again.")
        case "link-unsupported": String(localized: "This is not a link the machine can open.")
        case "links-unsupported": String(localized: "The machine does not open links from blocks.")
        case "no-unique-match": String(localized: "The source found no single match for that name.")
        case "outside-project": String(localized: "This is outside the project the agent wrote this in.")
        case "project-not-open": String(localized: "This project is not open on the machine.")
        case "project-required": String(localized: "This card does not belong to a project.")
        case "projects-not-reachable":
            String(
                localized:
                    "Turn on \"Agents may reach all open projects\" in the settings of this machine and try again.")
        case "query-undeclared": String(localized: "This block does not read that source.")
        case "refresh-limit": String(localized: "This source reads at most once every ten seconds.")
        case "result-too-large": String(localized: "What the source returned is too large.")
        case "scratch-unavailable":
            String(
                localized:
                    "This machine cannot keep chats outside a project, because Ruimte's folder is in a git repository.")
        case "snapshot-too-large": String(localized: "The first readings were too large to keep.")
        case "source-unregistered": String(localized: "The machine does not know this source.")
        case "stale-read": String(localized: "Read the source again before you choose.")
        case "target-unavailable": String(localized: "What this points to is no longer available.")
        case "timed-out": String(localized: "The source took too long to answer.")
        case "unreadable", "read-failed": String(localized: "Could not read the source.")
        default: reason
        }
    }
}
