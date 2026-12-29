import RuimteIntelligentUI
import RuimtePulsar
import RuimteShared
import SwiftUI

struct UiStatsView: View {
    let node: UiNode
    let context: UiRenderContext

    var body: some View {
        UiCells(minimum: 128) {
            ForEach(node.children.filter { !$0.isText }) { child in
                UiNodeView(node: child, parent: node.type, context: context).uiCell(vertical: 10)
            }
        }
    }
}

/// The sign says which way a value went; only a tone says whether that is good. The change and what it changed from
/// stand under the value. A value in words stands as written and compares with nothing.
struct UiStatView: View {
    let node: UiNode
    /// The live read that last changed the value, which lights it once.
    var lit: Int? = nil

    var body: some View {
        if let figure = UiStatFigure(node) {
            VStack(alignment: .leading, spacing: 2) {
                Text(node.string("label") ?? "").font(.caption).foregroundStyle(MobileStyle.muted)
                HStack(alignment: .firstTextBaseline, spacing: 6) {
                    Text(figure.value)
                        .font(.title3.weight(.semibold)).modifier(UiLit(read: lit, base: MobileStyle.text))
                        .monospacedDigit().lineLimit(1).minimumScaleFactor(0.7)
                    if let unit = figure.unit {
                        Text(unit).font(.caption).foregroundStyle(MobileStyle.muted).lineLimit(1)
                    }
                }
                if let change = figure.change {
                    Text(change).font(.caption).monospacedDigit()
                        .foregroundStyle(UiToneStyle.color(node.tone ?? .neutral))
                }
                if let trend = trend {
                    UiTrendLine(points: UiTrend.points(trend))
                        .stroke(
                            node.tone.map(UiToneStyle.color) ?? MobileStyle.accent,
                            style: StrokeStyle(lineWidth: 2, lineCap: .round, lineJoin: .round)
                        )
                        .frame(maxWidth: 128).frame(height: 20).padding(.top, 4)
                        .accessibilityElement()
                        .accessibilityLabel(
                            String(localized: "Trend from \(reading(trend[0])) to \(reading(trend[trend.count - 1]))"))
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .accessibilityElement(children: .combine)
        } else {
            UiFallbackPart(fallback: node.fallback, problem: .failed)
        }
    }

    private var trend: [Double]? {
        guard let values = node.props["trend"]?.arrayValue?.compactMap(\.numberValue), values.count >= 2,
            values.allSatisfy(\.isFinite)
        else { return nil }
        return values
    }

    private func reading(_ value: Double) -> String {
        UiFormat.withUnit(UiFormat.number(value), node.string("unit"))
    }
}

/// One line through the points of `UiTrend`, with room above and below so its round ends are not cut.
private struct UiTrendLine: Shape {
    let points: [CGPoint]

    func path(in rect: CGRect) -> Path {
        let inset = rect.insetBy(dx: 1, dy: 2)
        var path = Path()
        for (index, point) in points.enumerated() {
            let place = CGPoint(x: inset.minX + point.x * inset.width, y: inset.minY + point.y * inset.height)
            if index == 0 { path.move(to: place) } else { path.addLine(to: place) }
        }
        return path
    }
}

extension EnvironmentValues {
    /// Set by an EntityList that draws cells, whose entries stand under their labels.
    @Entry fileprivate var uiEntityTiles = false
}

/// Cells up to four entries and a list from five, unless `layout` says which.
struct UiEntityListView: View {
    let node: UiNode
    let context: UiRenderContext

    private static let tiledUpTo = 4

    var body: some View {
        let entries = node.children.filter { !$0.isText }
        if node.string("layout").map({ $0 == "tiles" }) ?? (node.children(of: "Entry").count <= Self.tiledUpTo) {
            UiCells(minimum: 140) {
                ForEach(entries) { entry in
                    UiNodeView(node: entry, parent: node.type, context: context).uiCell()
                }
            }
            .environment(\.uiEntityTiles, true)
        } else {
            VStack(alignment: .leading, spacing: 6) {
                ForEach(entries) { entry in UiNodeView(node: entry, parent: node.type, context: context) }
            }
            .uiPartPadding().uiFlush()
        }
    }
}

/// A labeled fact. With `as` its value is drawn as a table cell of that kind; text the kind cannot read stays as
/// written.
struct UiEntryView: View {
    let node: UiNode
    let context: UiRenderContext
    @Environment(\.uiEntityTiles) private var tiled

    var body: some View {
        Group {
            if tiled {
                VStack(alignment: .leading, spacing: 2) {
                    Text(node.string("label") ?? "").font(.caption).foregroundStyle(MobileStyle.muted)
                    value.fontWeight(.medium).foregroundStyle(MobileStyle.text).textSelection(.enabled)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            } else {
                HStack(alignment: .firstTextBaseline, spacing: 12) {
                    Text(node.string("label") ?? "").foregroundStyle(MobileStyle.muted)
                        .frame(width: 104, alignment: .leading)
                    value.foregroundStyle(MobileStyle.text).textSelection(.enabled)
                        .frame(maxWidth: .infinity, alignment: .leading)
                }
            }
        }
        .accessibilityElement(children: .combine)
    }

    @ViewBuilder private var value: some View {
        if let typed = UiTableCell.of(entry: node) {
            UiCellContent(cell: typed.cell, column: typed.column)
        } else {
            UiNodesView(nodes: node.children, parent: node.type, context: context)
        }
    }
}

struct UiCellContent: View {
    let cell: UiTableCell
    let column: UiTableColumn

    var body: some View {
        switch cell {
        case .empty: Text(verbatim: "")
        // Beside marks, words that are none of the three say that nobody knows.
        case .text(let text): column.check ? Text(text).foregroundStyle(MobileStyle.muted) : Text(text)
        case .check(let mark, let text):
            HStack(alignment: .firstTextBaseline, spacing: 6) {
                Image(lucide: mark.icon, size: 14).foregroundStyle(mark.color).uiOnFirstLine()
                    .accessibilityLabel(mark.word)
                if !text.isEmpty { Text(text).foregroundStyle(MobileStyle.muted) }
            }
        case .number, .date: Text(cell.text(column: column)).monospacedDigit()
        // A path in a cell has no node the daemon can resolve, so it never opens and stays text.
        case .file(let path):
            Text(path).font(.system(.caption, design: .monospaced))
        case .tag(let text): UiPill(text: text, tone: column.tones[text] ?? .neutral)
        }
    }
}

/// Rows under a head that stays in place, scrolling inside 320 points and sideways when wider than the card. Rows
/// arrive one by one while the block streams, without animation; past fifty a person asks for the rest. A head
/// sorts by its column, from the order `sort` asked for until a person picks one. A note stands under the first cell of
/// its row, and the total stays the last row whatever the order.
struct UiTableView: View {
    let node: UiNode
    let context: UiRenderContext
    @State private var widths: [String: CGFloat] = [:]
    @State private var width: CGFloat = 0
    @State private var contentHeight: CGFloat = 0

    private var sortKey: String { "table-sort:\(node.id)" }

    var body: some View {
        let columns = UiTableColumn.of(node)
        if columns.isEmpty {
            UiFallbackPart(fallback: node.fallback, problem: .failed)
        } else {
            let rows = node.props["rows"]?.arrayValue?.compactMap(\.objectValue) ?? []
            let all = context.local.flag("table:\(node.id)") == true
            let sort = picked(columns) ?? UiTableSort.of(node.string("sort"), columns: columns)
            // A row keeps its place in `rows` whatever the order: live readings address it by that.
            let order =
                sort.flatMap { sort in
                    columns.first { $0.key == sort.key }.map {
                        UiTableSort.order(rows, column: $0, descending: sort.descending)
                    }
                } ?? Array(rows.indices)
            let shown = all ? order : Array(order.prefix(UiTableColumn.rowsShown))
            VStack(alignment: .leading, spacing: 8) {
                ScrollView([.horizontal, .vertical]) {
                    LazyVStack(alignment: .leading, spacing: 0, pinnedViews: [.sectionHeaders]) {
                        Section {
                            ForEach(Array(shown.enumerated()), id: \.element) { place, index in
                                row(
                                    rows[index], at: index, columns: columns, first: place == 0,
                                    note: node.string("note").flatMap { rows[index][$0] })
                            }
                            if let total = node.props["total"]?.objectValue {
                                row(total, at: nil, columns: columns, first: rows.isEmpty, note: nil)
                                    .fontWeight(.medium)
                            }
                        } header: {
                            header(columns, sort: sort)
                        }
                    }
                    .onGeometryChange(for: CGFloat.self, of: { $0.size.height }) { contentHeight = $0 }
                }
                .scrollBounceBehavior(.basedOnSize, axes: [.horizontal, .vertical])
                .onGeometryChange(for: CGFloat.self, of: { $0.size.width }) { width = $0 }
                .frame(height: min(320, max(36, contentHeight)))
                .clipped().padding(.vertical, -6)
                if !all && rows.count > UiTableColumn.rowsShown {
                    Button(String(localized: "Show all \(UiFormat.number(Double(rows.count))) rows")) {
                        context.local.setFlag("table:\(node.id)", true)
                    }
                    .buttonStyle(.mobileCapsuleSmall)
                    .frame(minHeight: 44)
                }
            }
        }
    }

    /// The order a person picked, kept as its direction and its key; nil once the table draws no such column.
    private func picked(_ columns: [UiTableColumn]) -> UiTableSort? {
        guard let stored = context.local.pick(sortKey), let split = stored.firstIndex(of: "\n") else { return nil }
        let key = String(stored[stored.index(after: split)...])
        guard columns.contains(where: { $0.key == key }) else { return nil }
        return UiTableSort(key: key, descending: stored[..<split] == "desc")
    }

    private func header(_ columns: [UiTableColumn], sort: UiTableSort?) -> some View {
        HStack(spacing: 0) {
            ForEach(columns, id: \.key) { column in
                let descending = sort?.key == column.key ? sort?.descending : nil
                Button {
                    context.local.setPick(sortKey, "\(descending == false ? "desc" : "asc")\n\(column.key)")
                } label: {
                    cell(
                        HStack(spacing: 4) {
                            // The arrow stands on the side away from the cells, so a title stays in line with its column.
                            if column.numeric { arrow(descending) }
                            Text(column.title).lineLimit(1)
                            if !column.numeric { arrow(descending) }
                        }, column: column, in: columns
                    )
                    .foregroundStyle(descending == nil ? MobileStyle.muted : MobileStyle.text)
                    .frame(minHeight: 36).contentShape(Rectangle())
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
        .background(UiTileStyle.inset)
    }

    @ViewBuilder private func arrow(_ descending: Bool?) -> some View {
        if let descending {
            Image(lucide: descending ? "arrow-down" : "arrow-up", size: 12).accessibilityHidden(true)
        }
    }

    /// `position` is the place of the row in `rows`, which live readings address it by; the total has none.
    private func row(
        _ row: [String: JSONValue], at position: Int?, columns: [UiTableColumn], first: Bool, note: JSONValue?
    ) -> some View {
        let cells = columns.map { UiTableCell.of(row[$0.key], column: $0) }
        let said = note.flatMap { $0.stringValue ?? $0.numberValue.map { UiTableCell.textOf(.number($0)) } } ?? ""
        return HStack(alignment: .firstTextBaseline, spacing: 0) {
            ForEach(Array(columns.enumerated()), id: \.element.key) { index, column in
                let lit = position.flatMap {
                    context.model.lit[UiBlockModel.litKey(nodeID: node.id, row: $0, column: column.key)]
                }
                cell(
                    VStack(alignment: .leading, spacing: 0) {
                        UiCellContent(cell: cells[index], column: column)
                            .modifier(UiLit(read: lit, base: MobileStyle.text))
                        if index == 0 && !said.isEmpty {
                            Text(said).font(.caption).foregroundStyle(MobileStyle.muted)
                        }
                    }, column: column, in: columns)
            }
        }
        .frame(minHeight: 32)
        .overlay(alignment: .top) { MobileStyle.border.frame(height: 1).opacity(first ? 0 : 1) }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(
            (zip(columns, cells).map { "\($0.title): \($1.text(column: $0))" } + (said.isEmpty ? [] : [said]))
                .joined(separator: ", "))
    }

    /// Every cell of a column takes the width of the widest one measured so far, so the head lines up with the rows. The
    /// first and the last column stand in line with what is above and under the table, and what a narrow table leaves of
    /// the card is shared out over its columns.
    private func cell(_ content: some View, column: UiTableColumn, in columns: [UiTableColumn]) -> some View {
        let taken = columns.reduce(CGFloat(columns.count - 1) * 16) { $0 + (widths[$1.key] ?? 0) }
        let spare = max(0, width - taken) / CGFloat(columns.count)
        return
            content
            .frame(maxWidth: 240, alignment: column.numeric ? .trailing : .leading)
            .fixedSize(horizontal: true, vertical: false)
            .onGeometryChange(for: CGFloat.self, of: { $0.size.width }) { width in
                if width > widths[column.key] ?? 0 { widths[column.key] = width }
            }
            .frame(width: widths[column.key].map { $0 + spare }, alignment: column.numeric ? .trailing : .leading)
            .padding(.leading, column.key == columns.first?.key ? 0 : 8)
            .padding(.trailing, column.key == columns.last?.key ? 0 : 8)
            .padding(.vertical, 6)
    }
}
