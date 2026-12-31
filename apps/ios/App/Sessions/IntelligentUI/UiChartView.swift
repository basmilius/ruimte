import Charts
import SwiftUI

/// Up to six series of at most sixty rows, in the chart colors from the accent on. The chart draws only once its
/// node closed and holds its height until then; it grows once, unless a person asked for less motion. What it
/// leaves out or draws otherwise is said under it, with every value a press away. VoiceOver hears one sentence with
/// the main point and finds every value in the chart details and the value list.
struct UiChartView: View {
    let node: UiNode
    let context: UiRenderContext
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var grown = false
    @ScaledMetric(relativeTo: .footnote) private var rowHeight: CGFloat = 28
    @ScaledMetric(relativeTo: .footnote) private var stackedRowHeight: CGFloat = 32
    @ScaledMetric(relativeTo: .footnote) private var plotHeight: CGFloat = 160
    @ScaledMetric(relativeTo: .footnote) private var axisHeight: CGFloat = 20
    /// How far the top value of an upright axis reaches over the plot, which its line runs through.
    @ScaledMetric(relativeTo: .caption) private var topValueReach: CGFloat = 6

    /// The tone a chart gives a series, by its key.
    private var tones: [String: UiTone] {
        (node.props["tones"]?.objectValue ?? [:]).compactMapValues { $0.stringValue.flatMap(UiTone.init(rawValue:)) }
    }

    /// A series wears its tone where the chart names one, and otherwise the palette color of its place.
    private func colors(_ chart: UiChartData) -> [Color] {
        let tones = tones
        return chart.series.enumerated().map { index, series in
            tones[series.key].map(UiToneStyle.color) ?? UiChartPalette.colors[index]
        }
    }

    var body: some View {
        if !node.complete {
            RoundedRectangle(cornerRadius: UiTileStyle.radius).fill(UiTileStyle.tile)
                .frame(height: height(node.string("kind") ?? "bar", rows: node.props["data"]?.arrayValue?.count ?? 1))
                .accessibilityHidden(true)
        } else if let chart = UiChartData(node) {
            let unit = node.string("unit")
            let horizontal = chart.kind == "hbar" || chart.kind == "stacked"
            let target = target(chart, unit: unit)
            let values = Self.summary(chart, unit: unit)
            let summary = target.map { String(localized: "\(values), with a line at \($0.label)") } ?? values
            let title = node.string("title") ?? ""
            VStack(alignment: .leading, spacing: 10) {
                let aside = horizontal ? target : nil
                let headed = !title.isEmpty || named(chart) || aside != nil
                if headed {
                    UiFlowLayout(spacing: 12) {
                        if !title.isEmpty {
                            Text(title).fontWeight(.medium).foregroundStyle(MobileStyle.text)
                                .accessibilityAddTraits(.isHeader)
                        }
                        legend(chart, target: aside)
                    }
                }
                plot(chart, kind: chart.kind, unit: unit, target: target)
                    .frame(height: height(chart.kind, rows: chart.labels.count, series: chart.series.count))
                    .padding(.top, headed || horizontal ? 0 : topValueReach)
                    .accessibilityElement(children: .ignore)
                    .accessibilityLabel(summary)
                    .accessibilityChartDescriptor(
                        UiChartDescriptor(
                            chart: chart, unit: unit, summary: summary, tones: tones,
                            line: chart.kind == "line" || chart.kind == "area")
                    )
                    .modifier(UiChartValues(values: chart.values, unit: unit))
                notes(chart, unit: unit)
            }
            .onAppear {
                guard !grown else { return }
                withAnimation(reduceMotion ? nil : .easeOut(duration: 0.4)) { grown = true }
            }
        } else {
            UiFallbackPart(fallback: node.fallback, problem: .failed)
        }
    }

    private func target(_ chart: UiChartData, unit: String?) -> (value: Double, label: String)? {
        guard let value = chart.target else { return nil }
        let label = node.string("targetLabel") ?? ""
        return (value, label.isEmpty ? UiFormat.withUnit(UiFormat.number(value), unit) : label)
    }

    /// Bars that lie down take their height from the rows, with the values of the axis under them.
    private func height(_ kind: String, rows: Int, series: Int = 1) -> CGFloat {
        let count = CGFloat(min(max(1, rows), UiChartData.maxRows))
        return switch kind {
        case "hbar": count * rowHeight * max(1, CGFloat(series) * 0.6) + axisHeight
        case "stacked": count * stackedRowHeight + axisHeight
        default: plotHeight
        }
    }

    /// What the drawing leaves out or draws otherwise, in words, and every value behind a button when it left some out.
    @ViewBuilder private func notes(_ chart: UiChartData, unit: String?) -> some View {
        let requested = node.string("kind") ?? "bar"
        let lines =
            (chart.truncated
                ? [
                    String(
                        localized:
                            "Showing \(UiFormat.number(Double(chart.labels.count))) of \(UiFormat.number(Double(chart.total))) rows."
                    )
                ] : [])
            + (chart.omitted.isEmpty
                ? []
                : [
                    String(localized: "\(chart.omitted.joined(separator: ", ")) not shown.")
                ])
            + (requested == "stacked" && chart.kind != "stacked"
                ? [String(localized: "Negative values cannot stack. Series shown side by side.")] : [])
        if !lines.isEmpty {
            VStack(alignment: .leading, spacing: 2) {
                ForEach(lines, id: \.self) { Text($0) }
            }
            .font(.caption).foregroundStyle(MobileStyle.muted)
        }
        if chart.truncated || !chart.omitted.isEmpty {
            let shown = context.local.flag("chart:\(node.id)") == true
            Button(shown ? String(localized: "Hide values") : String(localized: "Show all values")) {
                context.local.setFlag("chart:\(node.id)", !shown)
            }
            .buttonStyle(.mobileCapsuleSmall)
            .frame(minHeight: 44)
            if shown { UiChartValuesTable(values: chart.values, unit: unit) }
        }
    }

    private func plot(
        _ chart: UiChartData, kind: String, unit: String?, target: (value: Double, label: String)?
    ) -> some View {
        let scale = grown || reduceMotion ? 1.0 : 0.0
        let horizontal = kind == "hbar" || kind == "stacked"
        return Chart {
            ForEach(chart.points) { point in
                let value = point.value * scale
                switch kind {
                case "hbar":
                    BarMark(x: .value("Value", value), y: .value("Label", point.row))
                        .foregroundStyle(by: .value("Series", point.series))
                        .position(by: .value("Series", point.series))
                        .cornerRadius(3)
                case "stacked":
                    BarMark(x: .value("Value", value), y: .value("Label", point.row))
                        .foregroundStyle(by: .value("Series", point.series))
                case "line", "area":
                    if kind == "area" {
                        // Unstacked, so each series stands on the zero line as it does on the desktop.
                        AreaMark(
                            x: .value("Label", point.row), y: .value("Value", value),
                            series: .value("Series", point.series), stacking: .unstacked
                        )
                        .foregroundStyle(by: .value("Series", point.series))
                        .interpolationMethod(.monotone).opacity(0.16)
                    }
                    LineMark(x: .value("Label", point.row), y: .value("Value", value))
                        .foregroundStyle(by: .value("Series", point.series))
                        .interpolationMethod(.monotone)
                    if chart.labels.count <= 30 {
                        PointMark(x: .value("Label", point.row), y: .value("Value", value))
                            .foregroundStyle(by: .value("Series", point.series)).symbolSize(16)
                    }
                default:
                    BarMark(x: .value("Label", point.row), y: .value("Value", value))
                        .foregroundStyle(by: .value("Series", point.series))
                        .position(by: .value("Series", point.series))
                        .cornerRadius(3)
                }
            }
            if let target {
                let dashes = StrokeStyle(lineWidth: 1, dash: [4, 4])
                if horizontal {
                    RuleMark(x: .value("Target", target.value)).lineStyle(dashes).foregroundStyle(MobileStyle.muted)
                } else {
                    RuleMark(y: .value("Target", target.value)).lineStyle(dashes).foregroundStyle(MobileStyle.muted)
                        .annotation(
                            position: .top, alignment: .trailing, spacing: 2,
                            overflowResolution: .init(x: .fit(to: .chart), y: .fit(to: .chart))
                        ) {
                            Text(target.label).font(.caption).foregroundStyle(MobileStyle.text)
                                .padding(.horizontal, 2).background(MobileStyle.surface.opacity(0.8))
                        }
                }
            }
        }
        .chartForegroundStyleScale(domain: chart.series.map(\.key), range: colors(chart))
        .chartLegend(.hidden)
        .modifier(UiChartScale(horizontal: horizontal, domain: chart.domain, rows: chart.rows))
        .chartXAxis {
            if horizontal { valueMarks(unit: unit) } else { labelMarks(chart) }
        }
        .chartYAxis {
            if horizontal { labelMarks(chart) } else { valueMarks(unit: unit) }
        }
    }

    private func valueMarks(unit: String?) -> some AxisContent {
        AxisMarks(values: .automatic(desiredCount: 4)) { value in
            AxisGridLine().foregroundStyle(MobileStyle.border)
            AxisValueLabel {
                if let number = value.as(Double.self) {
                    Text(UiFormat.withUnit(UiFormat.number(number), unit)).font(.caption)
                        .foregroundStyle(MobileStyle.faint)
                }
            }
        }
    }

    private func labelMarks(_ chart: UiChartData) -> some AxisContent {
        AxisMarks { value in
            if let row = value.as(String.self), let index = chart.rows.firstIndex(of: row) {
                AxisValueLabel(chart.labels[index]).font(.caption).foregroundStyle(MobileStyle.faint)
            }
        }
    }

    /// Whether the legend names the series; one without a tone needs no name.
    private func named(_ chart: UiChartData) -> Bool {
        let tones = tones
        return chart.series.count > 1 || chart.series.contains { tones[$0.key] != nil }
    }

    /// A series with a tone shows the tone's icon in place of its square, so the tone is never its color alone.
    /// A target stands here where the plot has no room to write beside its line.
    @ViewBuilder private func legend(_ chart: UiChartData, target: (value: Double, label: String)?) -> some View {
        let colors = colors(chart)
        let tones = tones
        ForEach(Array((named(chart) ? chart.series : []).enumerated()), id: \.element.key) { index, series in
            HStack(spacing: 6) {
                if let tone = tones[series.key] {
                    Image(lucide: tone.icon, size: 12).foregroundStyle(colors[index])
                } else {
                    RoundedRectangle(cornerRadius: 2).fill(colors[index]).frame(width: 8, height: 8)
                }
                Text(series.key).font(.caption).foregroundStyle(MobileStyle.muted)
            }
            .accessibilityHidden(true)
        }
        if let target {
            HStack(spacing: 6) {
                Line().stroke(MobileStyle.muted, style: StrokeStyle(lineWidth: 1, dash: [3, 3]))
                    .frame(width: 1, height: 12)
                Text(target.label).font(.caption).foregroundStyle(MobileStyle.muted)
            }
            .accessibilityHidden(true)
        }
    }

    private struct Line: Shape {
        func path(in rect: CGRect) -> Path {
            Path { path in
                path.move(to: CGPoint(x: rect.midX, y: rect.minY))
                path.addLine(to: CGPoint(x: rect.midX, y: rect.maxY))
            }
        }
    }

    /// One sentence with the main point, which VoiceOver reads in place of the drawing.
    private static func summary(_ chart: UiChartData, unit: String?) -> String {
        guard let top = chart.top else { return String(localized: "Values") }
        let value = UiFormat.withUnit(UiFormat.number(top.value), unit)
        return chart.series.count > 1
            ? String(
                localized: "\(chart.values.labels.count) categories, highest \(top.series) for \(top.label) at \(value)"
            )
            : String(localized: "\(chart.values.labels.count) values, highest \(top.label) at \(value)")
    }
}

extension UiChartData {
    /// A value at its row. Labels may repeat or be empty, so a mark stands at the key of its row and never at its label,
    /// where the marks of two rows would stack.
    struct Point: Identifiable {
        let id: String
        let row: String
        let series: String
        let value: Double
    }

    /// The key of each row, in the order the chart draws them.
    var rows: [String] { labels.indices.map(String.init) }

    var points: [Point] {
        series.flatMap { series in
            zip(rows, series.values).compactMap { row, value in
                value.map { Point(id: "\(series.key)\n\(row)", row: row, series: series.key, value: $0) }
            }
        }
    }

    /// The labels with the number of the row behind one that repeats or is empty, since the axis VoiceOver plays tells
    /// its categories apart by name alone.
    var spokenLabels: [String] {
        labels.enumerated().map { index, label in
            if label.isEmpty { return "\(index + 1)" }
            return labels.count { $0 == label } > 1 ? "\(label) \(index + 1)" : label
        }
    }
}

/// The colors of a chart's series and of the parts of a bar, from the accent on.
enum UiChartPalette {
    static let colors: [Color] = [
        MobileStyle.accent, MobileStyle.chart2, MobileStyle.chart3, MobileStyle.chart4, MobileStyle.chart5,
        MobileStyle.chart6,
    ]
}

private struct UiChartScale: ViewModifier {
    let horizontal: Bool
    let domain: ClosedRange<Double>
    let rows: [String]

    func body(content: Content) -> some View {
        if horizontal {
            content.chartXScale(domain: domain).chartYScale(domain: rows)
        } else {
            content.chartYScale(domain: domain).chartXScale(domain: rows)
        }
    }
}

/// Every row's values as custom content, the list VoiceOver offers under More Content, drawn or not.
private struct UiChartValues: ViewModifier {
    let values: UiChartData.Values
    let unit: String?

    func body(content: Content) -> some View {
        values.labels.indices.reduce(AnyView(content)) { view, index in
            let texts = values.series.compactMap { series in
                series.values[index].map {
                    let value = UiFormat.withUnit(UiFormat.number($0), unit)
                    return values.series.count > 1 ? "\(series.key) \(value)" : value
                }
            }
            return AnyView(
                view.accessibilityCustomContent(
                    Text(verbatim: values.labels[index]), Text(verbatim: texts.joined(separator: ", "))))
        }
    }
}

/// Every number of the data as rows under the chart, once a person asks for them.
private struct UiChartValuesTable: View {
    let values: UiChartData.Values
    let unit: String?

    var body: some View {
        ScrollView(.horizontal) {
            Grid(alignment: .leading, horizontalSpacing: 16, verticalSpacing: 8) {
                GridRow {
                    Text(verbatim: "")
                    ForEach(values.series, id: \.key) { series in
                        Text(series.key).font(.footnote.weight(.medium)).foregroundStyle(MobileStyle.muted)
                            .gridColumnAlignment(.trailing)
                    }
                }
                .accessibilityAddTraits(.isHeader)
                ForEach(values.labels.indices, id: \.self) { index in
                    GridRow {
                        Text(values.labels[index]).foregroundStyle(MobileStyle.muted).lineLimit(3)
                            .frame(maxWidth: 200, alignment: .leading)
                        ForEach(values.series, id: \.key) { series in
                            Text(series.values[index].map { UiFormat.withUnit(UiFormat.number($0), unit) } ?? "")
                                .monospacedDigit().foregroundStyle(MobileStyle.text)
                        }
                    }
                    .font(.footnote)
                }
            }
            .padding(10)
        }
        .scrollBounceBehavior(.basedOnSize, axes: .horizontal)
        .clipShape(RoundedRectangle(cornerRadius: 12))
        .overlay { RoundedRectangle(cornerRadius: 12).strokeBorder(MobileStyle.border) }
    }
}

private struct UiChartDescriptor: AXChartDescriptorRepresentable {
    let chart: UiChartData
    let unit: String?
    let summary: String
    /// A tone is said in a word behind the name of its series.
    let tones: [String: UiTone]
    let line: Bool

    func makeChartDescriptor() -> AXChartDescriptor {
        let unit = unit
        let names = chart.spokenLabels
        let labels = AXCategoricalDataAxisDescriptor(title: String(localized: "Label"), categoryOrder: names)
        let values = AXNumericDataAxisDescriptor(
            title: String(localized: "Values"), range: chart.min...chart.max, gridlinePositions: []
        ) { UiFormat.withUnit(UiFormat.number($0), unit) }
        let series = chart.series.map { series in
            AXDataSeriesDescriptor(
                name: [series.key, UiToneStyle.word(tones[series.key])].filter { !$0.isEmpty }
                    .joined(separator: ", "),
                isContinuous: line,
                dataPoints: series.values.enumerated().compactMap { index, value in
                    value.map { AXDataPoint(x: names[index], y: $0) }
                })
        }
        return AXChartDescriptor(
            title: summary, summary: nil, xAxis: labels, yAxis: values, additionalAxes: [], series: series)
    }
}
