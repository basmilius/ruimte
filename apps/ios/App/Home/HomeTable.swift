import RuimteIntelligentUI
import RuimtePulsar
import SwiftUI

/// How Home reads a table, by the rules of `table-cells.ts` in the desktop: readable heads, the state of a row in its
/// tone, and the number of a pull request as the name it is.
enum HomeTableRules {
    /// Rows shown before a person asks for all of them. A card is as tall as its table.
    static let rowsShown = 20
    /// What a row carries for its link and its project, which nobody reads as a column.
    private static let carried: Set<String> = ["url", "projectId"]
    private static let initials: Set<String> = ["ci", "cli", "cpu", "id", "pr", "url"]
    /// The states the sources of Home answer with, so a card whose agent named no tones still tells them apart.
    private static let stateTones: [String: UiTone] = [
        "waiting": .warning, "working": .info, "running": .info, "failed": .danger, "passed": .success,
    ]

    /// A key as a head reads it: `resetsAt` becomes "Resets at".
    static func head(of key: String) -> String {
        let words = key.replacing(/([a-z0-9])([A-Z])/) { "\($0.1) \($0.2)" }
            .split { $0.isWhitespace || $0 == "_" || $0 == "-" }
            .map { initials.contains($0.lowercased()) ? $0.uppercased() : $0.lowercased() }
        let text = words.joined(separator: " ")
        guard let first = text.first else { return key }
        return first.uppercased() + text.dropFirst()
    }

    static func columns(of node: UiNode, rows: [[String: JSONValue]]) -> [UiTableColumn] {
        let declared = !node.children(of: "Column").isEmpty
        let linked = rows.contains { link(of: $0) != nil }
        return UiTableColumn.of(node).filter { declared || !carried.contains($0.key) }.map { column in
            let state = column.key == "state" && (column.kind == .text || column.kind == .tag)
            return UiTableColumn(
                key: column.key, title: column.title == column.key ? head(of: column.key) : column.title,
                unit: column.unit,
                kind: linked && column.key == "number" ? .text : state ? .tag : column.kind,
                tones: state && column.tones.isEmpty ? stateTones : column.tones, check: column.check)
        }
    }

    /// The web page a row is about.
    static func link(of row: [String: JSONValue]) -> URL? {
        row["url"]?.stringValue.flatMap(UiLinkDestination.externalURL)
    }

    /// The column that takes the room the others leave: the title or the name of a row, else the text column with the
    /// most to say. Nil for a table without words.
    static func widest(_ columns: [UiTableColumn], rows: [[String: JSONValue]]) -> String? {
        let texts = columns.filter { $0.kind == .text && !$0.check }.map(\.key)
        if let named = ["title", "name"].first(where: texts.contains) { return named }
        func longest(_ key: String) -> Int { rows.map { ($0[key].map(UiTableCell.textOf) ?? "").count }.max() ?? 0 }
        return texts.enumerated().max { left, right in
            (longest(left.element), -left.offset) < (longest(right.element), -right.offset)
        }?.element
    }

    static func cell(_ row: [String: JSONValue], column: UiTableColumn) -> UiTableCell {
        if column.key == "number", column.kind == .text, let number = row["number"]?.numberValue, link(of: row) != nil {
            return .text("#\(Int(number))")
        }
        return UiTableCell.of(row[column.key], column: column)
    }
}

extension EnvironmentValues {
    /// Set on a card of Home, whose tables are Home's own.
    @Entry var uiOnHome = false
}

/// A table on a card of Home: one line per row, in line with the title of the card and as tall as its rows. A row that
/// names a web page opens it. It scrolls sideways only where the columns do not fit.
struct HomeTableView: View {
    let node: UiNode
    let context: UiRenderContext
    @State private var widths: [String: CGFloat] = [:]
    @State private var width: CGFloat = 0
    @State private var browsing: URL?

    private static let gap: CGFloat = 16
    private static let narrowest: CGFloat = 150
    private var sortKey: String { "table-sort:\(node.id)" }

    var body: some View {
        let rows = node.props["rows"]?.arrayValue?.compactMap(\.objectValue) ?? []
        let columns = HomeTableRules.columns(of: node, rows: rows)
        Group {
            if !rows.isEmpty && columns.isEmpty {
                UiFallbackPart(fallback: node.fallback, problem: .failed)
            } else if !rows.isEmpty {
                table(rows, columns: columns)
            } else if context.model.reading {
                UiSkeleton()
            } else {
                Text("Nothing here right now").foregroundStyle(MobileStyle.muted)
            }
        }
        .modifier(UiBrowserSheet(url: $browsing))
    }

    private func table(_ rows: [[String: JSONValue]], columns: [UiTableColumn]) -> some View {
        let wide = HomeTableRules.widest(columns, rows: rows)
        let all = context.local.flag("table:\(node.id)") == true
        let sort =
            UiTableSort.picked(context.local.pick(sortKey), columns: columns)
            ?? UiTableSort.of(node.string("sort"), columns: columns)
        let order =
            sort.flatMap { sort in
                columns.first { $0.key == sort.key }.map {
                    UiTableSort.order(rows, column: $0, descending: sort.descending)
                }
            } ?? Array(rows.indices)
        let shown = all ? order : Array(order.prefix(HomeTableRules.rowsShown))
        return VStack(alignment: .leading, spacing: MobileSpacing.small) {
            ScrollView(.horizontal) {
                VStack(alignment: .leading, spacing: 0) {
                    line { header(columns, wide: wide, sort: sort) }
                    MobileStyle.separator.frame(height: 1)
                    ForEach(shown, id: \.self) { index in
                        row(rows[index], at: index, columns: columns, wide: wide)
                        if index != shown.last { MobileStyle.separator.opacity(0.6).frame(height: 1) }
                    }
                    if let total = node.props["total"]?.objectValue {
                        MobileStyle.border.frame(height: 1)
                        line { cells(total, at: nil, columns: columns, wide: wide) }.fontWeight(.medium)
                    }
                }
                .frame(minWidth: width, alignment: .leading)
            }
            .scrollBounceBehavior(.basedOnSize, axes: .horizontal)
            .scrollIndicators(.hidden)
            .onGeometryChange(for: CGFloat.self, of: { $0.size.width }) { width = $0 }
            if !all && rows.count > HomeTableRules.rowsShown {
                Button(String(localized: "Show all \(UiFormat.number(Double(rows.count))) rows")) {
                    context.local.setFlag("table:\(node.id)", true)
                }
                .buttonStyle(.mobileCapsuleSmall)
                .frame(minHeight: 44)
            }
        }
    }

    private func line(@ViewBuilder _ cells: () -> some View) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: Self.gap, content: cells)
            .padding(.vertical, 9)
    }

    private func header(_ columns: [UiTableColumn], wide: String?, sort: UiTableSort?) -> some View {
        ForEach(columns, id: \.key) { column in
            let descending = sort?.key == column.key ? sort?.descending : nil
            Button {
                context.local.setPick(sortKey, UiTableSort(key: column.key, descending: descending == false).pick)
            } label: {
                sized(column, wide: wide, in: columns) {
                    HStack(spacing: 4) {
                        if column.numeric { arrow(descending) }
                        Text(column.title).lineLimit(1)
                        if !column.numeric { arrow(descending) }
                    }
                    .font(.caption)
                    .foregroundStyle(descending == nil ? MobileStyle.muted : MobileStyle.text)
                }
                .contentShape(Rectangle().inset(by: -9))
            }
            .buttonStyle(.plain)
            .accessibilityLabel(column.title)
            .accessibilityValue(
                descending.map { $0 ? String(localized: "Descending") : String(localized: "Ascending") } ?? ""
            )
            .accessibilityHint(String(localized: "Sorts the table by this column"))
            .accessibilityAddTraits(.isHeader)
        }
    }

    @ViewBuilder private func arrow(_ descending: Bool?) -> some View {
        if let descending {
            Image(lucide: descending ? "arrow-down" : "arrow-up", size: 12).accessibilityHidden(true)
        }
    }

    /// `position` is the place of the row in `rows`, which live readings address it by.
    @ViewBuilder private func row(
        _ row: [String: JSONValue], at position: Int, columns: [UiTableColumn], wide: String?
    ) -> some View {
        let read = columns.map { "\($0.title): \(HomeTableRules.cell(row, column: $0).text(column: $0))" }
        let said = note(of: row)
        let line = line { cells(row, at: position, columns: columns, wide: wide) }
            .accessibilityElement(children: .ignore)
            .accessibilityLabel((read + (said.isEmpty ? [] : [said])).joined(separator: ", "))
        if let url = HomeTableRules.link(of: row) {
            Button {
                browsing = url
            } label: {
                line.contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityAddTraits(.isLink)
        } else {
            line
        }
    }

    private func note(of row: [String: JSONValue]) -> String {
        guard let value = node.string("note").flatMap({ row[$0] }), value != .null else { return "" }
        return UiTableCell.textOf(value)
    }

    private func cells(
        _ row: [String: JSONValue], at position: Int?, columns: [UiTableColumn], wide: String?
    ) -> some View {
        ForEach(columns, id: \.key) { column in
            let lit = position.flatMap {
                context.model.lit[UiBlockModel.litKey(nodeID: node.id, row: $0, column: column.key)]
            }
            let leads = column.key == wide || column.numeric || column.key == "project"
            sized(column, wide: wide, in: columns) {
                VStack(alignment: .leading, spacing: 1) {
                    content(HomeTableRules.cell(row, column: column), column: column)
                        .lineLimit(column.key == wide ? 2 : 1)
                        .modifier(UiLit(read: lit, base: leads ? MobileStyle.text : MobileStyle.muted))
                    if position != nil, column.key == columns.first?.key, case let said = note(of: row), !said.isEmpty {
                        Text(said).font(.caption).foregroundStyle(MobileStyle.muted)
                    }
                }
            }
        }
    }

    @ViewBuilder private func content(_ cell: UiTableCell, column: UiTableColumn) -> some View {
        if case .tag(let text) = cell {
            let tone = column.tones[text] ?? .neutral
            // Only what asks for a person colors its word too.
            let calls = tone == .warning || tone == .danger
            HStack(spacing: 6) {
                Circle().fill(tone == .neutral ? MobileStyle.faint : UiToneStyle.color(tone)).frame(width: 7, height: 7)
                Text(text.prefix(1).uppercased() + text.dropFirst())
                    .foregroundStyle(calls ? UiToneStyle.color(tone) : MobileStyle.muted)
            }
        } else {
            UiCellContent(cell: cell, column: column)
        }
    }

    /// The widest cell measured so far sets the width of a column, and the wide one takes what is left of the card.
    private func sized(
        _ column: UiTableColumn, wide: String?, in columns: [UiTableColumn], @ViewBuilder content: () -> some View
    ) -> some View {
        let alignment: Alignment = column.numeric ? .trailing : .leading
        let taken = columns.reduce(CGFloat(columns.count - 1) * Self.gap) {
            $0 + ($1.key == wide ? 0 : widths[$1.key] ?? 0)
        }
        return Group {
            if column.key == wide {
                content()
                    .multilineTextAlignment(.leading)
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(width: max(Self.narrowest, width - taken), alignment: alignment)
            } else {
                content()
                    .frame(maxWidth: 180, alignment: alignment)
                    .fixedSize(horizontal: true, vertical: false)
                    .onGeometryChange(for: CGFloat.self, of: { $0.size.width }) { measured in
                        if measured > widths[column.key] ?? 0 { widths[column.key] = measured }
                    }
                    .frame(width: widths[column.key], alignment: alignment)
            }
        }
    }
}
