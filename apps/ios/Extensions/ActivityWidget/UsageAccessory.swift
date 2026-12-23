import RuimteShared
import SwiftUI
import WidgetKit

/// Usage on the Lock Screen: one limit as a gauge, or the session and weekly limits as two bars. The system draws it in
/// one color, so it takes nothing from the theme of the Home Screen widgets.
struct UsageAccessoryView: View {
    let entry: UsageEntry
    let provider: String?
    @Environment(\.widgetFamily) private var family

    private var session: UsageWidgetRow? { row("session") }
    private var weekly: UsageWidgetRow? { row("weekly") }
    private var age: String? {
        entry.snapshot.flatMap { WidgetAge.label(updatedAt: $0.updatedAt, at: entry.date) }
    }

    var body: some View {
        Group {
            if family == .accessoryCircular { circular } else { rectangular }
        }
        .containerBackground(.clear, for: .widget)
    }

    @ViewBuilder private var circular: some View {
        if let row = session ?? weekly {
            Gauge(value: min(max(row.used, 0), 1)) {
                Text(age ?? row.label).minimumScaleFactor(0.5)
            } currentValueLabel: {
                Text(percent(row)).minimumScaleFactor(0.6)
            }
            .gaugeStyle(.accessoryCircular)
            .widgetAccentable()
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(
                Text(verbatim: [row.label, percent(row), age].compactMap { $0 }.joined(separator: ", ")))
        } else {
            ZStack {
                AccessoryWidgetBackground()
                Image(systemName: "gauge.with.dots.needle.33percent").font(.title3)
            }
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("No usage limits reported.")
        }
    }

    @ViewBuilder private var rectangular: some View {
        let rows = [session, weekly].compactMap { $0 }
        if rows.isEmpty {
            Text("No usage limits reported.").font(.caption).frame(maxWidth: .infinity, alignment: .leading)
        } else {
            VStack(alignment: .leading, spacing: 2) {
                HStack(spacing: 4) {
                    Text(verbatim: entry.machine?.name ?? "").fontWeight(.semibold).lineLimit(1).privacySensitive()
                    Spacer(minLength: 0)
                    if let age { Text(verbatim: age).foregroundStyle(.secondary).lineLimit(1).layoutPriority(1) }
                }
                ForEach(rows) { row in
                    HStack(spacing: 6) {
                        Text(row.label).lineLimit(1)
                        ProgressView(value: min(max(row.used, 0), 1)).widgetAccentable()
                        Text(percent(row)).monospacedDigit()
                    }
                    .accessibilityElement(children: .combine)
                }
            }
            .font(.caption)
        }
    }

    private func percent(_ row: UsageWidgetRow) -> String { Format.percent((row.used * 100).rounded()) }

    private func row(_ kind: String) -> UsageWidgetRow? {
        entry.snapshot?.rows(kind: kind, limit: 1, provider: provider, account: entry.account, at: entry.date).first
    }
}
