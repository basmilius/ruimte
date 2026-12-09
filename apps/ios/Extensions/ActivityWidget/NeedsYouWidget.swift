import LucideSwift
import RuimtePulsar
import RuimteShared
import SwiftUI
import WidgetKit

/// How many agents work over every machine and in how many projects, beside how many wait on you.
struct NeedsYouCountWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: NeedsYouWidgetStore.countKind, provider: NeedsYouTimeline()) { entry in
            NeedsYouCountView(entry: entry)
        }
        .configurationDisplayName("Working")
        .description("How many agents are working, and how many wait for you.")
        .supportedFamilies([.systemSmall])
    }
}

/// What waits on you, each row opening its chat or terminal.
struct NeedsYouListWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: NeedsYouWidgetStore.listKind, provider: NeedsYouTimeline()) { entry in
            NeedsYouListView(entry: entry)
        }
        .configurationDisplayName("Needs you list")
        .description("The agents that wait for you. Tap one to open it.")
        .supportedFamilies([.systemMedium, .systemLarge])
    }
}

struct NeedsYouEntry: TimelineEntry {
    let date: Date
    /// Nil until the app has written one.
    let snapshot: NeedsYouWidgetSnapshot?

    static var sample: NeedsYouEntry {
        NeedsYouEntry(
            date: .now,
            snapshot: NeedsYouWidgetSnapshot(
                items: [
                    NeedsYouWidgetItem(
                        machineID: "sample", projectID: "recipes", nodeID: "a", target: "chat",
                        title: "Refactor reconnect loop", projectName: "Recept Maker", detail: "Edit pool.ts"),
                    NeedsYouWidgetItem(
                        machineID: "sample", projectID: "portfolio", nodeID: "b", target: "chat",
                        title: "Case study draft", projectName: "Portfolio", detail: "Asks a question"),
                ], working: 3))
    }
}

/// Only the app knows when something changes, and it reloads the widgets when it writes.
struct NeedsYouTimeline: TimelineProvider {
    func placeholder(in context: Context) -> NeedsYouEntry { .sample }

    func getSnapshot(in context: Context, completion: @escaping (NeedsYouEntry) -> Void) {
        let snapshot = NeedsYouWidgetStore.snapshot()
        completion(context.isPreview && snapshot == nil ? .sample : NeedsYouEntry(date: .now, snapshot: snapshot))
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<NeedsYouEntry>) -> Void) {
        completion(
            Timeline(entries: [NeedsYouEntry(date: .now, snapshot: NeedsYouWidgetStore.snapshot())], policy: .never))
    }
}

private struct NeedsYouColors {
    let scheme: ColorScheme

    var needsYou: Color { RuimteColors.statusNeedsYou.color(in: scheme) }
    var working: Color { RuimteColors.statusRunning.color(in: scheme) }
    var muted: Color { RuimteColors.muted.color(in: scheme) }
    var text: Color { RuimteColors.text.color(in: scheme) }
    var ground: Color { RuimteColors.surface.color(in: scheme) }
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
                Text("Working").font(.subheadline.weight(.semibold)).foregroundStyle(colors.muted)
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
                    Text(projects == 1 ? "in 1 project" : "in \(projects) projects").font(.subheadline)
                        .foregroundStyle(colors.muted)
                }
            } else {
                Text("Open Ruimte to see what waits for you.").font(.caption).foregroundStyle(colors.muted)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
        .accessibilityElement(children: .combine)
        .widgetURL(NeedsYouWidgetSnapshot.nowURL)
        .containerBackground(colors.ground, for: .widget)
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
            if entry.snapshot == nil {
                message(String(localized: "Open Ruimte to see what waits for you."), colors: colors)
            } else if items.isEmpty {
                message(String(localized: "Nothing needs you."), colors: colors)
            } else {
                ForEach(items.prefix(family == .systemLarge ? 6 : 2)) { item in
                    Link(destination: item.url ?? NeedsYouWidgetSnapshot.nowURL) { row(item, colors: colors) }
                }
                Spacer(minLength: 0)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .widgetURL(NeedsYouWidgetSnapshot.nowURL)
        .containerBackground(colors.ground, for: .widget)
    }

    private func row(_ item: NeedsYouWidgetItem, colors: NeedsYouColors) -> some View {
        HStack(alignment: .top, spacing: 10) {
            LucideIcon(.hand, size: 16).foregroundStyle(colors.needsYou).padding(.top, 1)
            VStack(alignment: .leading, spacing: 1) {
                Text(item.title).font(.subheadline).foregroundStyle(colors.text).lineLimit(1)
                Text(verbatim: "\(item.projectName) · \(item.detail)").font(.caption).foregroundStyle(colors.muted)
                    .lineLimit(1)
            }
            Spacer(minLength: 0)
        }
        .accessibilityElement(children: .combine)
    }

    private func message(_ text: String, colors: NeedsYouColors) -> some View {
        Text(text).font(.caption).foregroundStyle(colors.muted)
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }
}
