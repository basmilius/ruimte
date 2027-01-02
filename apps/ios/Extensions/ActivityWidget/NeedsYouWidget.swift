import LucideSwift
import RuimtePulsar
import RuimteShared
import SwiftUI
import WidgetKit

/// How many agents work over every machine and in how many projects, beside how many wait on you.
struct NeedsYouCountWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: NeedsYouWidgetStore.countKind, provider: NeedsYouTimeline()) { entry in
            NeedsYouCountView(entry: entry).onWidgetGlass()
        }
        .configurationDisplayName("Working")
        .description("How many agents are working, and how many wait for you.")
        .supportedFamilies([.systemSmall])
    }
}

/// What waits on you, each row opening its chat or terminal, and on the Lock Screen how many wait and the first of them.
struct NeedsYouListWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: NeedsYouWidgetStore.listKind, provider: NeedsYouTimeline()) { entry in
            NeedsYouWidgetView(entry: entry)
        }
        .configurationDisplayName("Needs you list")
        .description("The agents that wait for you. Tap one to open it.")
        .supportedFamilies([
            .systemMedium, .systemLarge, .accessoryCircular, .accessoryRectangular, .accessoryInline,
        ])
    }
}

struct NeedsYouEntry: TimelineEntry {
    let date: Date
    /// Nil until the app has written one.
    let snapshot: NeedsYouWidgetSnapshot?
    /// The request whose Allow was tapped once.
    var confirming: String?

    /// Whether only the app can tell if anything waits: it wrote nothing yet, or found nothing before every machine was
    /// read.
    var needsApp: Bool { snapshot.map { $0.items.isEmpty && !$0.nothingWaits } ?? true }

    static var sample: NeedsYouEntry {
        NeedsYouEntry(
            date: .now,
            snapshot: NeedsYouWidgetSnapshot(
                items: [
                    NeedsYouWidgetItem(
                        machineID: "sample", projectID: "recipes", nodeID: "a", target: "chat",
                        title: "Refactor reconnect loop", projectName: "Recept Maker", detail: "Wants to edit a file"),
                    NeedsYouWidgetItem(
                        machineID: "sample", projectID: "portfolio", nodeID: "b", target: "chat",
                        title: "Case study draft", projectName: "Portfolio", detail: "Asks a question"),
                ], workingByMachine: ["sample": ["recipes": 2, "portfolio": 1]],
                workingSince: ["sample": ["c": .now.addingTimeInterval(-754)]], updatedAt: .now))
    }
}

/// Only the app knows when something changes, and it reloads the widgets when it writes. Between two writes only the age
/// of the data changes.
struct NeedsYouTimeline: TimelineProvider {
    func placeholder(in context: Context) -> NeedsYouEntry { .sample }

    func getSnapshot(in context: Context, completion: @escaping (NeedsYouEntry) -> Void) {
        let snapshot = NeedsYouWidgetStore.snapshot()
        completion(
            context.isPreview && snapshot == nil
                ? .sample
                : NeedsYouEntry(
                    date: .now, snapshot: snapshot, confirming: NeedsYouWidgetStore.confirming()?.requestID))
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<NeedsYouEntry>) -> Void) {
        let now = Date.now
        let snapshot = NeedsYouWidgetStore.snapshot()
        let confirming = NeedsYouWidgetStore.confirming(at: now)
        let moments =
            [now] + (snapshot.map { WidgetAge.moments(updatedAt: $0.updatedAt, after: now) } ?? [])
            + (confirming.map { [$0.until] } ?? [])
        let entries = moments.sorted().map { date in
            NeedsYouEntry(
                date: date, snapshot: snapshot,
                confirming: confirming.flatMap { date < $0.until ? $0.requestID : nil })
        }
        completion(Timeline(entries: entries, policy: .atEnd))
    }
}

private struct NeedsYouColors {
    let scheme: ColorScheme

    var needsYou: Color { RuimteColors.statusNeedsYou.color(in: scheme) }
    var working: Color { RuimteColors.statusRunning.color(in: scheme) }
    var muted: Color { GlassWidgets.muted(RuimteColors.muted.color(in: scheme)) }
    var text: Color { RuimteColors.text.color(in: scheme) }
    var ground: Color { RuimteColors.surface.color(in: scheme) }
}

/// How long an agent works, which the system counts on by itself without a new timeline.
struct WorkingTime: View {
    let since: Date

    var body: some View {
        // A timer claims all the width there is, so it is pressed against the end of its row.
        Text(timerInterval: since...Date.distantFuture, countsDown: false)
            .monospacedDigit().multilineTextAlignment(.trailing)
    }
}

/// Working: how many agents work and in how many projects, with the hand and how many wait on you in its corner.
struct NeedsYouCountView: View {
    let entry: NeedsYouEntry
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        let colors = NeedsYouColors(scheme: scheme)
        let waiting = entry.snapshot?.items.count ?? 0
        VStack(alignment: .leading, spacing: 4) {
            HStack(spacing: 6) {
                Text("Working").font(.subheadline.weight(.semibold)).foregroundStyle(colors.muted).lineLimit(1)
                    .minimumScaleFactor(0.7)
                Spacer(minLength: 4)
                if waiting > 0 {
                    HStack(spacing: 3) {
                        LucideIcon(.hand, size: 13)
                        Text("\(waiting)").font(.subheadline.weight(.semibold)).monospacedDigit()
                    }
                    .foregroundStyle(colors.needsYou)
                    .accessibilityLabel(Text("\(waiting) need you"))
                }
            }
            Spacer(minLength: 0)
            if let snapshot = entry.snapshot {
                Text("\(snapshot.working)").font(.system(size: 44, weight: .semibold, design: .rounded))
                    .monospacedDigit()
                if let projects = snapshot.workingProjects, snapshot.working > 0 {
                    HStack(spacing: 4) {
                        Text(projects == 1 ? "in 1 project" : "in \(projects) projects").layoutPriority(1)
                        Spacer(minLength: 0)
                        if let since = snapshot.longestSince { WorkingTime(since: since) }
                    }
                    .font(.subheadline).foregroundStyle(colors.muted).lineLimit(1).minimumScaleFactor(0.7)
                }
            } else {
                Text("Open Ruimte to see what waits for you.").font(.caption).foregroundStyle(colors.muted)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
        .accessibilityElement(children: .combine)
        .widgetURL(NeedsYouWidgetSnapshot.nowURL)
        .widgetGround { colors.ground }
    }
}

struct NeedsYouWidgetView: View {
    let entry: NeedsYouEntry
    @Environment(\.widgetFamily) private var family

    var body: some View {
        switch family {
        case .accessoryCircular, .accessoryRectangular, .accessoryInline:
            NeedsYouAccessoryView(entry: entry, family: family)
        default: NeedsYouListView(entry: entry).onWidgetGlass()
        }
    }
}

/// Needs you on the Lock Screen, where the system draws it in one color. How many wait stays readable on a locked phone;
/// what they are about hides with the rest of a person's private content.
struct NeedsYouAccessoryView: View {
    let entry: NeedsYouEntry
    let family: WidgetFamily

    private var items: [NeedsYouWidgetItem] { entry.snapshot?.items ?? [] }
    private var age: String? {
        entry.snapshot.flatMap { WidgetAge.label(updatedAt: $0.updatedAt, at: entry.date) }
    }
    private var headline: String {
        if entry.needsApp { return "Ruimte" }
        if items.isEmpty { return String(localized: "Nothing needs you.") }
        return String(localized: "\(items.count) need you")
    }

    var body: some View {
        content
            .widgetURL(
                family == .accessoryRectangular
                    ? items.first?.url ?? NeedsYouWidgetSnapshot.nowURL : NeedsYouWidgetSnapshot.nowURL
            )
            .containerBackground(.clear, for: .widget)
    }

    @ViewBuilder private var content: some View {
        switch family {
        case .accessoryInline:
            Text(verbatim: [headline, age].compactMap { $0 }.joined(separator: " · "))
        case .accessoryCircular: circular
        default: rectangular
        }
    }

    private var circular: some View {
        ZStack {
            AccessoryWidgetBackground()
            VStack(spacing: 0) {
                LucideIcon(.hand, size: 14).widgetAccentable()
                if !entry.needsApp {
                    Text(verbatim: "\(items.count)").font(.system(size: 20, weight: .semibold, design: .rounded))
                        .monospacedDigit().minimumScaleFactor(0.6)
                }
                if let age {
                    Text(verbatim: age).font(.system(size: 9)).lineLimit(1).minimumScaleFactor(0.6)
                        .padding(.horizontal, 6)
                }
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Text(verbatim: [headline, age].compactMap { $0 }.joined(separator: ", ")))
    }

    private var rectangular: some View {
        VStack(alignment: .leading, spacing: 1) {
            HStack(spacing: 4) {
                LucideIcon(.hand, size: 13).widgetAccentable()
                Text(verbatim: headline).font(.headline).lineLimit(1).minimumScaleFactor(0.8).widgetAccentable()
                Spacer(minLength: 0)
                if let age { Text(verbatim: age).font(.caption2).foregroundStyle(.secondary).lineLimit(1) }
            }
            if entry.needsApp {
                Text("Open Ruimte to see what waits for you.").font(.caption).lineLimit(2)
            } else if let item = items.first {
                Group {
                    Text(verbatim: item.title).font(.subheadline)
                    Text(verbatim: item.place).font(.caption).foregroundStyle(.secondary)
                }
                .lineLimit(1)
                .privacySensitive()
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
        .accessibilityElement(children: .combine)
    }
}

/// Needs you: what waits on you, each row its title and where it waits under it, opening its chat or terminal.
struct NeedsYouListView: View {
    let entry: NeedsYouEntry
    @Environment(\.colorScheme) private var scheme
    @Environment(\.widgetFamily) private var family

    var body: some View {
        let colors = NeedsYouColors(scheme: scheme)
        let items = entry.snapshot?.items ?? []
        if family == .systemMedium, let item = items.first, item.approval != nil {
            request(item, waiting: items.count, colors: colors)
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
                .widgetURL(NeedsYouWidgetSnapshot.nowURL)
                .widgetGround { colors.ground }
        } else {
            list(items, colors: colors)
        }
    }

    @ViewBuilder private func list(_ items: [NeedsYouWidgetItem], colors: NeedsYouColors) -> some View {
        // One request with buttons, which takes the room of two rows.
        let answerable = family == .systemLarge ? items.first { $0.approval != nil } : nil
        let shown = family == .systemLarge ? (answerable == nil ? 6 : 4) : 2
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 6) {
                Text("Needs you").font(.subheadline.weight(.semibold))
                Spacer(minLength: 4)
                if !items.isEmpty {
                    Text("\(items.count)").font(.caption.weight(.semibold)).monospacedDigit()
                        .foregroundStyle(colors.needsYou)
                        .frame(minWidth: 22, minHeight: 22)
                        .background(colors.needsYou.opacity(0.18), in: .circle)
                }
            }
            if entry.needsApp {
                message(String(localized: "Open Ruimte to see what waits for you."), colors: colors)
            } else if items.isEmpty {
                message(String(localized: "Nothing needs you."), colors: colors)
            } else {
                if let answerable { request(answerable, colors: colors) }
                ForEach(items.filter { $0.id != answerable?.id }.prefix(answerable == nil ? shown : shown - 1)) {
                    item in
                    Link(destination: item.url ?? NeedsYouWidgetSnapshot.nowURL) { row(item, colors: colors) }
                }
                Spacer(minLength: 0)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .widgetURL(NeedsYouWidgetSnapshot.nowURL)
        .widgetGround { colors.ground }
    }

    /// A request whole, with its answers under it. `waiting` is how many wait, where no header says it.
    private func request(_ item: NeedsYouWidgetItem, waiting: Int = 0, colors: NeedsYouColors) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Link(destination: item.url ?? NeedsYouWidgetSnapshot.nowURL) {
                VStack(alignment: .leading, spacing: 4) {
                    HStack(spacing: 8) {
                        LucideIcon(.hand, size: 16).foregroundStyle(colors.needsYou)
                        Text(item.title).font(.subheadline.weight(.semibold)).foregroundStyle(colors.text)
                            .lineLimit(1).privacySensitive()
                        Spacer(minLength: 0)
                        if waiting > 1 {
                            Text("\(waiting)").font(.caption.weight(.semibold)).monospacedDigit()
                                .foregroundStyle(colors.needsYou)
                        }
                    }
                    Text(verbatim: item.approval?.text ?? item.place).font(.caption).foregroundStyle(colors.muted)
                        .lineLimit(4).minimumScaleFactor(0.75).privacySensitive()
                }
            }
            if family == .systemMedium { Spacer(minLength: 0) }
            if let approval = item.approval { answers(approval, of: item, colors: colors) }
        }
    }

    @ViewBuilder private func answers(
        _ approval: PushWidgetApproval, of item: NeedsYouWidgetItem, colors: NeedsYouColors
    ) -> some View {
        let answer = { (allow: Bool) in
            AnswerWaitIntent(
                machineID: item.machineID, chatID: approval.nodeId, requestID: approval.requestId, allow: allow)
        }
        HStack(spacing: 8) {
            // The second tap stands on the other side, so a double tap on Allow takes it back.
            if entry.confirming == approval.requestId {
                Button(intent: answer(true)) {
                    label("Yes, allow", fill: colors.needsYou.opacity(0.45), colors: colors)
                }
                Button(intent: AskToAllowIntent(requestID: nil)) { label("Cancel", colors: colors) }
            } else {
                Button(intent: answer(false)) { label("Deny", colors: colors) }
                Button(intent: AskToAllowIntent(requestID: approval.requestId)) { label("Allow", colors: colors) }
            }
        }
        .buttonStyle(.plain)
    }

    private func label(_ title: LocalizedStringKey, fill: Color? = nil, colors: NeedsYouColors) -> some View {
        Text(title).font(.subheadline.weight(.semibold)).foregroundStyle(colors.text).lineLimit(1)
            .frame(maxWidth: .infinity, minHeight: 32)
            .background(fill ?? colors.text.opacity(0.16), in: .capsule)
            .contentShape(.capsule)
    }

    private func row(_ item: NeedsYouWidgetItem, colors: NeedsYouColors) -> some View {
        HStack(alignment: .top, spacing: 10) {
            LucideIcon(.hand, size: 16).foregroundStyle(colors.needsYou).padding(.top, 1)
            VStack(alignment: .leading, spacing: 1) {
                Text(item.title).font(.subheadline).foregroundStyle(colors.text).lineLimit(1)
                Text(verbatim: item.place).font(.caption).foregroundStyle(colors.muted).lineLimit(1)
            }
            .privacySensitive()
            Spacer(minLength: 0)
        }
        .accessibilityElement(children: .combine)
    }

    private func message(_ text: String, colors: NeedsYouColors) -> some View {
        Text(text).font(.caption).foregroundStyle(colors.muted)
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }
}
