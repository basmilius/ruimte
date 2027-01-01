import AppIntents
import LucideSwift
import RuimtePulsar
import RuimteShared
import SwiftUI
import WidgetKit

struct UsageWidget: Widget {
    var body: some WidgetConfiguration {
        usageConfiguration(
            provider: nil, intent: UsageWidgetIntent.self, name: "Usage",
            description: "Usage limits and today's cost of one machine.")
    }
}

struct ClaudeUsageWidget: Widget {
    var body: some WidgetConfiguration {
        usageConfiguration(
            provider: "claude", intent: ClaudeUsageWidgetIntent.self, name: "Claude usage",
            description: "Claude limits and today's cost of one machine.")
    }
}

struct CodexUsageWidget: Widget {
    var body: some WidgetConfiguration {
        usageConfiguration(
            provider: "codex", intent: CodexUsageWidgetIntent.self, name: "Codex usage",
            description: "Codex limits and today's cost of one machine.")
    }
}

/// The usage of one machine, over every provider or, given one, over that provider alone. WidgetKit on iOS 27.2 trapped
/// on a second widget that shared the first one's intent and built its name, so each brings its own intent and literal.
@MainActor private func usageConfiguration<Intent: UsageConfigurationIntent>(
    provider: String?, intent: Intent.Type, name: LocalizedStringKey, description: LocalizedStringKey
) -> some WidgetConfiguration {
    AppIntentConfiguration(
        kind: UsageWidgetStore.kind(provider: provider), intent: intent, provider: UsageTimeline<Intent>()
    ) { entry in
        UsageWidgetView(entry: entry, provider: provider)
    }
    .configurationDisplayName(name)
    .description(description)
    .supportedFamilies([.systemSmall, .systemMedium, .accessoryCircular, .accessoryRectangular])
}

protocol UsageConfigurationIntent: WidgetConfigurationIntent {
    var machine: UsageMachineEntity? { get }
    var account: UsageAccountEntity? { get }
}

struct UsageWidgetIntent: UsageConfigurationIntent {
    static let title: LocalizedStringResource = "Usage"
    static let description = IntentDescription("Usage limits and today's cost of one machine.")

    @Parameter(title: "Machine") var machine: UsageMachineEntity?
    @Parameter(title: "Account") var account: UsageAccountEntity?
}

struct ClaudeUsageWidgetIntent: UsageConfigurationIntent {
    static let title: LocalizedStringResource = "Claude usage"
    static let description = IntentDescription("Claude limits and today's cost of one machine.")

    @Parameter(title: "Machine") var machine: UsageMachineEntity?
    @Parameter(title: "Account") var account: UsageAccountEntity?
}

struct CodexUsageWidgetIntent: UsageConfigurationIntent {
    static let title: LocalizedStringResource = "Codex usage"
    static let description = IntentDescription("Codex limits and today's cost of one machine.")

    @Parameter(title: "Machine") var machine: UsageMachineEntity?
    @Parameter(title: "Account") var account: UsageAccountEntity?
}

struct UsageMachineEntity: AppEntity {
    static let typeDisplayRepresentation: TypeDisplayRepresentation = "Machine"
    static let defaultQuery = UsageMachineQuery()
    let id: String
    let name: String

    var displayRepresentation: DisplayRepresentation { DisplayRepresentation(title: "\(name)") }

    init(_ machine: UsageWidgetMachine) {
        id = machine.id
        name = machine.name
    }
}

struct UsageMachineQuery: EntityQuery {
    func entities(for identifiers: [String]) async throws -> [UsageMachineEntity] {
        UsageWidgetStore.machines().filter { identifiers.contains($0.id) }.map(UsageMachineEntity.init)
    }

    func suggestedEntities() async throws -> [UsageMachineEntity] {
        UsageWidgetStore.machines().map(UsageMachineEntity.init)
    }

    func defaultResult() async -> UsageMachineEntity? {
        UsageWidgetStore.machines().first.map(UsageMachineEntity.init)
    }
}

/// An account of a CLI on one machine, as the machine last reported its limits. Absent, a widget shows the default
/// account of every CLI.
struct UsageAccountEntity: AppEntity {
    static let typeDisplayRepresentation: TypeDisplayRepresentation = "Account"
    static let defaultQuery = UsageAccountQuery()
    /// `<machine id>:<account id>`; an account id holds no colon, so the last one splits them.
    let id: String
    let label: String
    let kind: String

    var machineID: String { String(id[..<(id.lastIndex(of: ":") ?? id.endIndex)]) }
    var accountID: String { id.lastIndex(of: ":").map { String(id[id.index(after: $0)...]) } ?? id }

    var displayRepresentation: DisplayRepresentation {
        DisplayRepresentation(title: "\(label)", subtitle: "\(usageProviderName(kind))")
    }

    init(machineID: String, provider: UsageWidgetSnapshot.Provider) {
        id = "\(machineID):\(provider.accountID)"
        label = provider.account?.label ?? usageProviderName(provider.kind)
        kind = provider.kind
    }
}

/// The accounts of the machine the widget is set to, of its one CLI when it has one. Each widget has its own intent,
/// so the query depends on the machine of whichever one asks.
struct UsageAccountQuery: EntityQuery {
    @IntentParameterDependency<UsageWidgetIntent>(\.$machine) var every
    @IntentParameterDependency<ClaudeUsageWidgetIntent>(\.$machine) var claude
    @IntentParameterDependency<CodexUsageWidgetIntent>(\.$machine) var codex

    func entities(for identifiers: [String]) async throws -> [UsageAccountEntity] {
        UsageWidgetStore.machines().flatMap { accounts(machineID: $0.id, provider: nil) }
            .filter { identifiers.contains($0.id) }
    }

    func suggestedEntities() async throws -> [UsageAccountEntity] {
        let chosen = every?.machine ?? claude?.machine ?? codex?.machine
        guard let machineID = chosen?.id ?? UsageWidgetStore.machines().first?.id else { return [] }
        return accounts(machineID: machineID, provider: claude != nil ? "claude" : codex != nil ? "codex" : nil)
    }

    /// A provider without an account has nothing to choose.
    private func accounts(machineID: String, provider: String?) -> [UsageAccountEntity] {
        (UsageWidgetStore.snapshot(machineID: machineID)?.providers ?? [])
            .filter { $0.account != nil && (provider == nil || $0.kind == provider) }
            .map { UsageAccountEntity(machineID: machineID, provider: $0) }
    }
}

struct UsageEntry: TimelineEntry {
    let date: Date
    let machine: UsageWidgetMachine?
    let snapshot: UsageWidgetSnapshot?
    /// The account the widget was set to; nil shows the default account of every CLI.
    var account: String? = nil

    static var sample: UsageEntry {
        let now = Date.now
        return UsageEntry(
            date: now, machine: UsageWidgetMachine(id: "sample", name: "MacBook Pro"),
            snapshot: UsageWidgetSnapshot(
                providers: [
                    .init(
                        kind: "claude",
                        windows: [
                            .init(kind: "session", label: "Session", used: 0.42, resetsAt: nil),
                            .init(kind: "weekly", label: "Weekly", used: 0.71, resetsAt: nil),
                            .init(kind: "weekly", label: "Weekly · Opus", used: 0.18, resetsAt: nil),
                        ]),
                    .init(kind: "codex", windows: [.init(kind: "weekly", label: "Weekly", used: 0.35, resetsAt: nil)]),
                ], updatedAt: now,
                cost: .init(
                    day: UsageWidgetSnapshot.day(of: now), usd: 15.44, usdByProvider: ["claude": 12.34, "codex": 3.1],
                    rate: nil, fetchedAt: now)))
    }
}

struct UsageTimeline<Intent: UsageConfigurationIntent>: AppIntentTimelineProvider {
    func placeholder(in context: Context) -> UsageEntry { .sample }

    func snapshot(for configuration: Intent, in context: Context) async -> UsageEntry {
        let current = entry(for: configuration, at: .now)
        return context.isPreview && current.snapshot == nil ? .sample : current
    }

    func timeline(for configuration: Intent, in context: Context) async -> Timeline<UsageEntry> {
        let now = Date.now
        let current = entry(for: configuration, at: now)
        // A window that resets, a day that turns or data that ages changes what the widget says, whether the app runs or not.
        let resets = current.snapshot?.providers.flatMap(\.windows).compactMap(\.resetsAt) ?? []
        let midnight = Calendar.current.date(byAdding: .day, value: 1, to: Calendar.current.startOfDay(for: now))
        let ages = current.snapshot.map { WidgetAge.moments(updatedAt: $0.updatedAt, after: now) } ?? []
        let moments = Set(resets + ages + [midnight].compactMap { $0 }).filter { $0 > now }.sorted().prefix(24)
        let later = moments.map {
            UsageEntry(date: $0, machine: current.machine, snapshot: current.snapshot, account: current.account)
        }
        return Timeline(entries: [current] + later, policy: .atEnd)
    }

    private func entry(for configuration: Intent, at date: Date) -> UsageEntry {
        let machines = UsageWidgetStore.machines()
        let id = configuration.machine?.id ?? machines.first?.id
        let machine = machines.first { $0.id == id }
        // An account picked on another machine than the one the widget shows now says nothing about this one.
        let account = configuration.account.flatMap { $0.machineID == machine?.id ? $0.accountID : nil }
        return UsageEntry(
            date: date, machine: machine, snapshot: machine.flatMap { UsageWidgetStore.snapshot(machineID: $0.id) },
            account: account)
    }
}

struct UsageWidgetView: View {
    let entry: UsageEntry
    let provider: String?
    @Environment(\.widgetFamily) private var family
    @Environment(\.locale) private var locale

    var body: some View {
        if family == .accessoryCircular || family == .accessoryRectangular {
            UsageAccessoryView(entry: entry, provider: provider)
        } else {
            let theme = UsageTheme(provider: provider)
            content
                .fontDesign(theme.fontDesign)
                .environment(\.usageTheme, theme)
                .onWidgetGlass()
                .widgetGround { UsageBackdrop(theme: theme) }
        }
    }

    @ViewBuilder private var content: some View {
        if let machine = entry.machine {
            VStack(alignment: .leading, spacing: 10) {
                header(machine)
                if let snapshot = entry.snapshot {
                    if family == .systemMedium { medium(snapshot) } else { small(snapshot) }
                    Spacer(minLength: 0)
                    if let cost = snapshot.todayUSD(provider: provider, account: entry.account, at: entry.date) {
                        HStack(alignment: .firstTextBaseline) {
                            Text("Today").font(.caption).foregroundStyle(GlassWidgets.muted(.secondary))
                            Spacer(minLength: 4)
                            Text(UsageMoneyFormatter(locale: locale, storedRate: snapshot.cost?.rate).string(usd: cost))
                                .font(.headline).monospacedDigit().lineLimit(1).minimumScaleFactor(0.8)
                        }
                    }
                } else {
                    message(String(localized: "Open Ruimte while this machine is online to load its usage."))
                }
            }
        } else {
            message(String(localized: "Open Ruimte and choose a machine for this widget."))
        }
    }

    @ViewBuilder private func small(_ snapshot: UsageWidgetSnapshot) -> some View {
        let weeklies = rows(snapshot, kind: "weekly", limit: 2)
        if weeklies.isEmpty {
            message(String(localized: "No weekly limit reported."))
        } else {
            ForEach(weeklies) { UsageBarRow(row: $0, marked: provider == nil) }
        }
    }

    @ViewBuilder private func medium(_ snapshot: UsageWidgetSnapshot) -> some View {
        let session = rows(snapshot, kind: "session", limit: 1).first
        let weeklies = rows(snapshot, kind: "weekly", limit: 3)
        if session == nil && weeklies.isEmpty {
            message(String(localized: "No usage limits reported."))
        } else {
            HStack(alignment: .center, spacing: 16) {
                if let session { UsageRing(row: session).padding(.top, 6) }
                VStack(alignment: .leading, spacing: 10) {
                    ForEach(weeklies) { UsageBarRow(row: $0, marked: provider == nil) }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            }
        }
    }

    private func header(_ machine: UsageWidgetMachine) -> some View {
        HStack(spacing: 6) {
            if let provider { ProviderMark(provider: provider, size: 12) }
            Text(machine.name).font(.caption.weight(.semibold)).lineLimit(1)
            Spacer(minLength: 4)
            if let updatedAt = entry.snapshot?.updatedAt {
                Text(updated(updatedAt)).font(.caption).foregroundStyle(GlassWidgets.muted(.secondary))
                    .monospacedDigit()
            }
        }
    }

    private func message(_ text: String) -> some View {
        Text(text).font(.caption).foregroundStyle(GlassWidgets.muted(.secondary))
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }

    private func updated(_ date: Date) -> String {
        Format.isSameDay(date, entry.date) ? Format.clock(date) : Format.day(date)
    }

    private func rows(_ snapshot: UsageWidgetSnapshot, kind: String, limit: Int) -> [UsageWidgetRow] {
        snapshot.rows(kind: kind, limit: limit, provider: provider, account: entry.account, at: entry.date)
    }
}

private struct UsageBarRow: View {
    let row: UsageWidgetRow
    let marked: Bool
    @Environment(\.usageTheme) private var theme

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack(spacing: 6) {
                if marked { ProviderMark(provider: row.provider, size: 12) }
                Text(row.title).foregroundStyle(GlassWidgets.muted(.secondary)).lineLimit(1)
                Spacer(minLength: 0)
                Text(row.percent).fontWeight(.semibold).monospacedDigit()
            }
            .font(.caption)
            if theme.segmented {
                SegmentedBar(fraction: row.fraction, tint: theme.tint(row.used))
            } else {
                ProgressView(value: row.fraction).tint(theme.tint(row.used))
            }
        }
        .accessibilityElement(children: .combine)
    }
}

private struct SegmentedBar: View {
    private static let segments = 20
    let fraction: Double
    let tint: Color

    var body: some View {
        let filled = Int((fraction * Double(Self.segments)).rounded())
        HStack(spacing: 2) {
            ForEach(0..<Self.segments, id: \.self) { index in
                Rectangle().fill(index < filled ? tint : tint.opacity(0.15))
            }
        }
        .frame(height: 5)
    }
}

private struct UsageRing: View {
    let row: UsageWidgetRow
    @Environment(\.usageTheme) private var theme

    var body: some View {
        ZStack {
            Circle().stroke(.quaternary, style: stroke)
            Circle()
                .trim(from: 0, to: row.fraction)
                .stroke(theme.tint(row.used), style: stroke)
                .rotationEffect(.degrees(-90))
            VStack(spacing: 0) {
                Text(row.percent).font(.headline).monospacedDigit()
                Text(row.label).font(.system(size: 10, design: theme.fontDesign)).foregroundStyle(
                    GlassWidgets.muted(.secondary)
                ).lineLimit(
                    1
                ).minimumScaleFactor(0.7)
            }
            .padding(.horizontal, 10)
        }
        .frame(width: 68, height: 68)
        .accessibilityElement(children: .combine)
    }

    private var stroke: StrokeStyle {
        theme.segmented ? StrokeStyle(lineWidth: 7, dash: [3, 2]) : StrokeStyle(lineWidth: 7, lineCap: .round)
    }
}

/// The provider's word mark from the desktop's `ProviderLogo`, in the theme's color. A provider without a mark here,
/// such as one only a newer machine knows, gets a generic icon instead of another provider's mark.
private struct ProviderMark: View {
    let provider: String
    let size: CGFloat
    @Environment(\.usageTheme) private var theme

    var body: some View {
        Group {
            if let mark = Self.assets[provider] {
                Image(mark)
                    .renderingMode(.template)
                    .resizable()
                    .scaledToFit()
            } else {
                LucideIcon(.bot, size: size)
            }
        }
        .frame(width: size, height: size)
        .foregroundStyle(theme.mark)
        .accessibilityLabel(provider == "anthropic-claude-api" ? "Claude API" : provider.capitalized)
    }

    // The Claude API's mark keeps its even-odd holes in its SVG, so the label shows through.
    private static let assets = ["claude": "ClaudeMark", "codex": "CodexMark", "anthropic-claude-api": "ClaudeApiMark"]
}
