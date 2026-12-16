import Charts
import RuimtePulsar
import RuimteShared
import RuimteTransport
import SwiftUI

struct UsageMachine: Identifiable {
    let id: String
    let name: String
    let client: any MachineRequesting
}

/// The desktop's usage page: a period, money or tokens, a bar per day stacked per CLI with the six tiles under it,
/// the breakdown per model, project or day, then the plan limits and where the numbers came from.
struct MachineUsagePage: View {
    @State private var client: any MachineRequesting
    @State private var machineName: String?
    let machines: [UsageMachine]
    @State private var state = RemotePageState()
    @State private var summary: UsageSummary?
    @State private var limitReads: UsageLimitsModel
    private var limits: UsageLimits? { limitReads.limits }
    private var accounts: ProviderAccountList? { limitReads.accounts }
    @State private var breakdown = UsageBreakdown.models
    @State private var selected: Date?
    /// One account whose usage the page shows; nil for every account together.
    @State private var account: String?
    @AppStorage("ruimte.ios.usage.period") private var period = UsagePeriod.week
    /// Empty until a person picks one, so the region decides until then.
    @AppStorage("ruimte.ios.usage.metric") private var chosenMetric = ""
    @Environment(\.locale) private var locale

    /// `account` opens the page on that one account.
    init(
        client: any MachineRequesting, machineName: String? = nil, machines: [UsageMachine] = [],
        account: String? = nil
    ) {
        _client = State(initialValue: client)
        _limitReads = State(initialValue: UsageLimitsModel(client: client))
        _machineName = State(initialValue: machineName)
        _account = State(initialValue: account)
        self.machines = machines
    }

    private var metric: UsageMetric { UsageMetric(rawValue: chosenMetric) ?? .preferred(locale) }
    private var report: UsageReport? { summary.map { UsageReport($0, offers: AgentDirectory.shared.offers) } }
    private var money: UsageMoneyFormatter {
        UsageMoneyFormatter(locale: locale, rate: summary?.rate, currency: metric.currency ?? "USD")
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                filters
                Picker("Period", selection: $period) {
                    ForEach(UsagePeriod.allCases) { Text($0.label).tag($0) }
                }
                .pickerStyle(.segmented)
                RemotePageStatus(state: state) { Task { await load() } }
                if let report {
                    headline(report)
                    providerRows(report)
                    chart(report)
                    tiles(report)
                    breakdownCard(report)
                }
                limitCards
                provenance
            }
            .padding(.horizontal, MobileSpacing.margin)
            .padding(.bottom, MobileSpacing.xLarge)
        }
        .modifier(MobilePageSurface())
        .navigationTitle("Usage")
        .navigationSubtitle(machineName ?? "")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                Button {
                    Task { await load() }
                } label: {
                    Image(lucide: "refresh-cw").accessibilityLabel("Scan again")
                }
                .disabled(state.loading)
            }
        }
        .refreshable { await load() }
        .task(id: "\(period.rawValue) \(account ?? "") \(ObjectIdentifier(client))") {
            let client = client
            await RemotePageLifecycle.run(
                client: client, events: [.usageChanged, .usageLimitsChanged, .accountsChanged],
                watch: { LiveWatch(start: .usageSubscribe, stop: .usageUnsubscribe) }, load: load)
        }
    }

    /// The machine, the account and what the page counts in, as pills above the period.
    private var filters: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: MobileSpacing.small) {
                if machines.count > 1 {
                    Menu {
                        ForEach(machines) { machine in
                            Button(machine.name) { switchTo(machine) }
                        }
                    } label: {
                        HStack(spacing: 6) {
                            LucideIcon(name: "laptop", size: 15)
                            Text(verbatim: machineName ?? "")
                            LucideIcon(name: "chevron-down", size: 14).foregroundStyle(MobileStyle.muted)
                        }
                    }
                    .buttonStyle(MobileCapsuleButtonStyle())
                }
                accountMenu
                Menu {
                    Picker("Count in", selection: Binding(get: { metric }, set: { chosenMetric = $0.rawValue })) {
                        ForEach(UsageMetric.allCases) { Text(Self.metricName($0)).tag($0) }
                    }
                } label: {
                    HStack(spacing: 6) {
                        Text(verbatim: Self.metricName(metric))
                        LucideIcon(name: "chevron-down", size: 14).foregroundStyle(MobileStyle.muted)
                    }
                }
                .buttonStyle(MobileCapsuleButtonStyle())
            }
        }
        .scrollClipDisabled()
    }

    /// Cost in a currency, or tokens, as the pill names what the page counts in.
    private static func metricName(_ metric: UsageMetric) -> String {
        metric == .tokens ? String(localized: "Tokens") : String(localized: "Cost in \(metric.label)")
    }

    /// The total per CLI, which is also the legend of the chart under it.
    private func providerRows(_ report: UsageReport) -> some View {
        VStack(spacing: 0) {
            ForEach(report.providers) { provider in
                HStack(spacing: MobileSpacing.medium) {
                    UsageProviderMark(provider: provider.provider, size: 22)
                    Text(Self.label(provider.provider)).font(.callout)
                    Spacer(minLength: 8)
                    Text(verbatim: "\(format(value(provider.amount))) · \(Format.tokens(provider.amount.tokens.total))")
                        .font(.subheadline).foregroundStyle(MobileStyle.muted).monospacedDigit()
                }
                .frame(minHeight: PageMetrics.compactRow)
                if provider.id != report.providers.last?.id {
                    Divider().overlay(MobileStyle.separator).padding(.leading, 34)
                }
            }
        }
    }

    /// All accounts, or one: the provider's mark in the account's color and the account's name.
    @ViewBuilder private var accountMenu: some View {
        let entries = (accounts?.entries ?? []).filter { AgentDirectory.shared.offers($0.kind) }
        if entries.count > 1 {
            let picked = entries.first { $0.id == account }
            Menu {
                Button(String(localized: "All accounts")) { account = nil }
                ForEach(entries, id: \.id) { entry in
                    Button {
                        account = entry.id
                    } label: {
                        Label {
                            Text(verbatim: entry.name(provider: Self.label(entry.kind)))
                        } icon: {
                            ProviderMark(provider: entry.kind, accountColor: entry.color, size: 16)
                        }
                    }
                }
            } label: {
                HStack(spacing: 6) {
                    if let picked {
                        ProviderMark(provider: picked.kind, accountColor: picked.color, size: 16)
                        Text(verbatim: picked.name(provider: Self.label(picked.kind)))
                    } else {
                        Text("All accounts")
                    }
                    LucideIcon(name: "chevron-down", size: 14).foregroundStyle(MobileStyle.muted)
                }
            }
            .buttonStyle(MobileCapsuleButtonStyle())
            .accessibilityIdentifier("usage.account")
        }
    }

    private func switchTo(_ machine: UsageMachine) {
        guard machine.client !== client else { return }
        account = nil
        client = machine.client
        machineName = machine.name
        state = RemotePageState()
        summary = nil
        limitReads.use(machine.client)
        selected = nil
    }

    private func format(_ value: Double) -> String {
        metric == .tokens ? Format.tokens(value) : money.string(amount: value)
    }

    private func value(_ amount: UsageAmount) -> Double {
        metric == .tokens ? amount.tokens.total : money.amount(usd: amount.costUsd)
    }

    private func headline(_ report: UsageReport) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(format(value(report.total)))
                .font(.largeTitle.weight(.bold)).monospacedDigit().lineLimit(1).minimumScaleFactor(0.6)
            Text(
                "\(Format.number(report.sessions)) sessions · \(Format.number(report.total.tokens.calls)) calls · at API rates"
            )
            .font(.subheadline).foregroundStyle(MobileStyle.muted)
        }
    }

    private func chart(_ report: UsageReport) -> some View {
        let unit: Calendar.Component = report.hourly ? .hour : .day
        let focus = selected.flatMap { date in report.slots.first { Self.same(date, $0.date, unit: unit) } }
        return VStack(alignment: .leading, spacing: 10) {
            Chart {
                ForEach(report.slots) { slot in
                    ForEach(report.stacked, id: \.self) { provider in
                        BarMark(
                            x: .value("Slot", slot.date, unit: unit),
                            y: .value("Amount", slot.byProvider[provider].map(value) ?? 0)
                        )
                        .foregroundStyle(by: .value("CLI", Self.label(provider)))
                        .opacity(focus == nil || focus?.id == slot.id ? 1 : 0.45)
                    }
                }
                if let focus {
                    RuleMark(x: .value("Slot", focus.date, unit: unit))
                        .foregroundStyle(.clear)
                        .annotation(position: .top, overflowResolution: .init(x: .fit(to: .chart), y: .disabled)) {
                            slotDetail(focus, report: report)
                        }
                }
            }
            .chartForegroundStyleScale(
                domain: report.stacked.map(Self.label), range: report.stacked.map(Self.color)
            )
            .chartLegend(.hidden)
            .chartXSelection(value: $selected)
            .chartYAxis {
                AxisMarks { mark in
                    AxisGridLine()
                    AxisValueLabel {
                        if let amount = mark.as(Double.self) { Text(format(amount)) }
                    }
                }
            }
            .frame(height: 170)
            .accessibilityLabel(
                metric == .tokens ? (unit == .hour ? "Tokens per hour" : "Tokens per day") : "Cost per day")
        }
        .padding(.vertical, MobileSpacing.small)
    }

    private func slotDetail(_ slot: UsageReport.Slot, report: UsageReport) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(report.hourly ? Format.clock(slot.date) : Format.weekdayDay(slot.date))
                .font(.caption.weight(.semibold))
            ForEach(report.stacked, id: \.self) { provider in
                HStack(spacing: 4) {
                    Circle().fill(Self.color(provider)).frame(width: 6, height: 6)
                    Text("\(Self.label(provider)) \(format(slot.byProvider[provider].map(value) ?? 0))")
                }
                .font(.caption2).monospacedDigit()
            }
        }
        .padding(8)
        .glassEffect(.regular, in: RoundedRectangle(cornerRadius: 12))
    }

    private func tiles(_ report: UsageReport) -> some View {
        let tokens = report.total.tokens
        let tiles: [(String, String)] = [
            (String(localized: "Processed", comment: "Tokens processed"), Format.tokens(tokens.total)),
            (
                String(localized: "Uncached input", comment: "Input tokens read without a cache"),
                Format.tokens(tokens.input)
            ),
            (
                String(localized: "Cached input", comment: "Input tokens read from a cache"),
                Format.tokens(tokens.cacheRead)
            ),
            (String(localized: "Cache writes"), Format.tokens(tokens.cacheWrite)),
            (String(localized: "Output", comment: "Output tokens"), Format.tokens(tokens.output)),
            (String(localized: "Cache savings"), money.string(usd: report.cacheSavingsUsd)),
        ]
        return LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 8), count: 2), spacing: 8) {
            ForEach(tiles, id: \.0) { tile in
                VStack(alignment: .leading, spacing: 4) {
                    Text(tile.0).font(.footnote).foregroundStyle(MobileStyle.muted).lineLimit(1)
                    Text(tile.1).font(.title3.weight(.semibold)).monospacedDigit().lineLimit(1)
                        .minimumScaleFactor(0.7)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.vertical, 2)
                .mobileCard(padding: 0)
                .accessibilityElement(children: .combine)
            }
        }
    }

    private func breakdownCard(_ report: UsageReport) -> some View {
        let rows = report.rows(breakdown, metric: metric)
        let top = rows.map { $0.value(metric) }.max() ?? 0
        return VStack(alignment: .leading, spacing: 12) {
            Text("Breakdown").font(.footnote.weight(.semibold)).foregroundStyle(MobileStyle.muted)
            Picker("Breakdown", selection: $breakdown) {
                ForEach(UsageBreakdown.allCases) { Text($0.label).tag($0) }
            }
            .pickerStyle(.segmented)
            if rows.isEmpty {
                Text("No usage in this period.").font(.callout).foregroundStyle(MobileStyle.muted)
            }
            ForEach(rows) { row in
                breakdownRow(row, report: report, top: top)
            }
            if report.unpriced && breakdown == .models {
                Text("Some models have no known price and are left out of the cost.")
                    .font(.caption).foregroundStyle(MobileStyle.muted)
            }
        }
        .padding(.top, MobileSpacing.small)
    }

    private func breakdownRow(_ row: UsageReport.Row, report: UsageReport, top: Double) -> some View {
        let amount =
            metric == .tokens
            ? Format.tokens(row.tokens) : row.costUsd.map { money.string(usd: $0) } ?? String(localized: "No price")
        let share = report.share(row, metric: metric)
        let title =
            breakdown == .day ? (UsageReport.date(row.title).map { Format.weekdayDay($0) } ?? row.title) : row.title
        let detail = breakdown == .projects ? row.detail : String(localized: "\(Format.number(row.calls)) calls")
        return VStack(alignment: .leading, spacing: 6) {
            HStack(alignment: .top, spacing: 8) {
                VStack(alignment: .leading, spacing: 2) {
                    HStack(spacing: 6) {
                        if let provider = row.provider {
                            UsageProviderMark(provider: provider, size: 14).accessibilityHidden(true)
                        }
                        Text(title).font(.callout).lineLimit(1)
                    }
                    Text(detail).font(.footnote).foregroundStyle(MobileStyle.muted).lineLimit(1)
                        .truncationMode(.middle)
                }
                Spacer(minLength: 8)
                VStack(alignment: .trailing, spacing: 2) {
                    Text(amount).font(.callout).monospacedDigit()
                    if let share {
                        Text(Format.percent((share * 100).rounded())).font(.footnote).foregroundStyle(MobileStyle.muted)
                            .monospacedDigit()
                    }
                }
            }
            ShareBar(
                fraction: top > 0 ? row.value(metric) / top : 0,
                color: row.provider.map(Self.color) ?? MobileStyle.accent)
        }
        .accessibilityElement(children: .combine)
    }

    @ViewBuilder private var limitCards: some View {
        let sections = UsageLimitSection.sections(limits: limits, accounts: accounts)
            .filter { AgentDirectory.shared.offers($0.kind) }
        HStack {
            Text("Limits").font(.subheadline.weight(.semibold))
            Spacer()
            Button(
                limitReads.reading ? String(localized: "Reading limits") : String(localized: "Read limits again"),
                lucideIcon: "list-restart"
            ) {
                Task { await limitReads.refresh() }
            }
            .font(.footnote)
            .disabled(limitReads.reading || !limitReads.connected)
        }
        .padding(.top, MobileSpacing.small)
        if !limitReads.connected {
            Text("Connect to this machine to read limits.").font(.caption).foregroundStyle(MobileStyle.muted)
        }
        if let problem = limitReads.problem {
            Text(problem).font(.caption).foregroundStyle(MobileStyle.statusError)
        }
        if !sections.isEmpty {
            Text(
                "The mark shows where usage would be at an even pace. Past the mark, you use it up faster than it resets."
            )
            .font(.footnote).foregroundStyle(MobileStyle.muted)
            .fixedSize(horizontal: false, vertical: true)
        }
        ForEach(sections) { section in
            VStack(alignment: .leading, spacing: 12) {
                HStack(spacing: 8) {
                    ProviderMark(provider: section.kind, accountColor: section.color, size: 20)
                    VStack(alignment: .leading, spacing: 1) {
                        Text(verbatim: section.name).font(.callout.weight(.semibold))
                        Text(verbatim: Self.cardLine(section)).font(.footnote).foregroundStyle(MobileStyle.muted)
                    }
                    Spacer()
                }
                if section.quiet == nil, let entry = section.entry { UsageLimitProvenance(entry: entry) }
                limitRows(section)
            }
            .modifier(UsageCard())
        }
    }

    @ViewBuilder private func limitRows(_ section: UsageLimitSection) -> some View {
        switch section.quiet {
        case .signedOut:
            EmptyView()
        case .notRead(let message):
            Text(message ?? String(localized: "Not read yet. Its limits appear once the machine has read them."))
                .font(.callout).foregroundStyle(MobileStyle.muted)
        case nil:
            if let provider = section.entry {
                if let unavailable = provider.unavailable {
                    Text(unavailable.message ?? unavailable.reason.rawValue).font(.callout)
                        .foregroundStyle(MobileStyle.muted)
                }
                ForEach(provider.windows, id: \.id) { window in
                    LimitBar(
                        label: window.label, used: window.used,
                        resetsAt: window.resetsAt.map { Date(timeIntervalSince1970: Double($0) / 1000) },
                        duration: window.durationMs.map { Double($0) / 1000 })
                }
            }
        }
    }

    @ViewBuilder private var provenance: some View {
        if let summary {
            let scan = summary.scan
            let scanned = Date(timeIntervalSince1970: scan.at / 1000)
            let files = Int(scan.files)
            let prices =
                summary.pricing.fetchedAt.map {
                    String(localized: "Prices of \(Format.day(Date(timeIntervalSince1970: $0 / 1000)))")
                } ?? String(localized: "Bundled prices")
            let rate =
                money.currencyCode == "EUR"
                ? money.rateDate.flatMap { UsageReport.date($0) }.map {
                    String(
                        localized: " · EUR at the ECB rate of \(Format.day($0))",
                        comment: "Appended to the usage provenance line; %@ is a date")
                } ?? "" : ""
            VStack(spacing: 6) {
                if scan.failed {
                    Text("The latest scan failed. These are the last totals.").foregroundStyle(
                        MobileStyle.statusNeedsYou)
                }
                if metric == .euro, let explanation = money.explanation, money.currencyCode == "USD" {
                    Text(explanation)
                }
                Text(
                    "Scanned \(Format.clock(scanned)), \(Format.number(Double(files))) files · \(prices)\(rate)",
                    comment: "A time, a file count, where the prices came from, then an optional currency note"
                )
            }
            .font(.caption).foregroundStyle(MobileStyle.muted).multilineTextAlignment(.center)
            .frame(maxWidth: .infinity)
            .padding(.top, 6)
        }
    }

    static func color(_ provider: String) -> Color {
        switch provider {
        case "claude": MobileStyle.chartClaude
        case "anthropic-claude-api": MobileStyle.chartClaudeApi
        case "codex": MobileStyle.chartCodex
        case "copilot": MobileStyle.chartCopilot
        case "nanogpt": MobileStyle.chartNanogpt
        case "grok": MobileStyle.chartGrok
        case "antigravity": MobileStyle.chartAntigravity
        default: MobileStyle.muted
        }
    }

    /// Under an account's name: its provider and plan and when it was read, or that it is not logged in.
    static func cardLine(_ section: UsageLimitSection, now: Date = .now) -> String {
        if case .signedOut = section.quiet {
            return "\(label(section.kind)) · \(String(localized: "not logged in on this machine"))"
        }
        let updated = section.entry.flatMap { entry -> String? in
            guard let age = UsageLimitSection.age(entry, now: now.timeIntervalSince1970 * 1000) else { return nil }
            let when = age < 60_000 ? String(localized: "just now") : Format.ago(milliseconds: age)
            return String(localized: "updated \(when)")
        }
        return [label(section.kind), section.entry?.plan?.capitalized, updated].compactMap { $0 }
            .joined(separator: " · ")
    }

    /// The name the desktop's usage page gives a provider (`PROVIDER_LABELS`), for one only a newer machine reads too.
    static func label(_ provider: String) -> String {
        labels[provider] ?? usageProviderName(provider)
    }

    private static let labels = [
        "claude": "Claude Code", "codex": "Codex", "nanogpt": "NanoGPT", "grok": "Grok", "copilot": "GitHub Copilot",
        "anthropic-claude-api": "Claude API", "antigravity": "Antigravity",
    ]

    private static func same(_ left: Date, _ right: Date, unit: Calendar.Component) -> Bool {
        Calendar.current.isDate(left, equalTo: right, toGranularity: unit)
    }

    private func load() async {
        let client = client
        var payload = period.payload()
        if let account { payload = payload.setting("accounts", .array([.string(account)])) }
        await state.read(loaded: summary != nil) { stillTheLatest in
            let result = try await client.request(.usageSummary, payload: payload)
                .decoded(as: UsageSummary.self)
            guard self.client === client, !Task.isCancelled else { throw CancellationError() }
            await limitReads.load()
            try stillTheLatest()
            summary = result
        }
    }
}

/// One window of a plan: how much is used, in amber from 70% and red from 90%, a mark where an even pace would stand
/// now, and when it resets.
struct LimitBar: View {
    let label: String
    let used: Double
    let resetsAt: Date?
    /// How long the window runs, which places the mark; nil leaves it out.
    var duration: TimeInterval?

    private var color: Color {
        used >= 0.9 ? MobileStyle.statusError : used >= 0.7 ? MobileStyle.statusNeedsYou : MobileStyle.text
    }

    var body: some View {
        TimelineView(.periodic(from: .now, by: 60)) { context in
            VStack(alignment: .leading, spacing: 6) {
                HStack {
                    Text(label).font(.subheadline)
                    Spacer()
                    Text("\(Format.percent((used * 100).rounded())) used")
                        .font(.subheadline)
                        .foregroundStyle(used >= 0.7 ? color : MobileStyle.muted)
                        .monospacedDigit()
                }
                ShareBar(fraction: used, color: color, height: 6)
                    .overlay(alignment: .leading) {
                        if let pace = Self.pace(resetsAt: resetsAt, duration: duration, now: context.date) {
                            GeometryReader { proxy in
                                Rectangle().fill(MobileStyle.muted).frame(width: 2, height: 14)
                                    .offset(x: proxy.size.width * pace - 1, y: -4)
                            }
                        }
                    }
                if let resetsAt {
                    Text(
                        "Resets \(LimitBar.reset(resetsAt, now: context.date)) · \(Format.elapsedShort(milliseconds: max(0, resetsAt.timeIntervalSince(context.date)) * 1000))"
                    )
                    .font(.footnote).foregroundStyle(MobileStyle.muted).monospacedDigit()
                }
            }
        }
        .accessibilityElement(children: .combine)
    }

    /// How far through its window an even pace would be now, from 0 to 1.
    static func pace(resetsAt: Date?, duration: TimeInterval?, now: Date) -> Double? {
        guard let resetsAt, let duration, duration > 0 else { return nil }
        return min(1, max(0, 1 - resetsAt.timeIntervalSince(now) / duration))
    }

    /// A reset today is a time, any later one carries its weekday, as the desktop's limits list writes it.
    static func reset(_ date: Date, now: Date = Date()) -> String {
        Format.isSameDay(date, now) ? Format.clock(date) : Format.weekdayClock(date)
    }
}

/// A provider's logo in its chart color, as the desktop's `ChartLogo` draws it. A provider without a logo here, such as
/// one only a newer machine knows, gets a dot in its color instead of another provider's mark.
struct UsageProviderMark: View {
    let provider: String
    var size: CGFloat = 12

    var body: some View {
        Group {
            if let asset = Self.assets[provider] {
                Image(asset).renderingMode(.template).resizable().scaledToFit()
                    .frame(width: size, height: size)
            } else {
                Circle().frame(width: size / 2, height: size / 2).frame(width: size, height: size)
            }
        }
        .foregroundStyle(MachineUsagePage.color(provider))
        .accessibilityHidden(true)
    }

    private static let assets = [
        "claude": "ClaudeMark", "anthropic-claude-api": "ClaudeApiMark", "codex": "CodexMark",
        "copilot": "CopilotMark", "nanogpt": "NanoGPTMark", "grok": "GrokMark", "antigravity": "AntigravityMark",
    ]
}

struct ShareBar: View {
    let fraction: Double
    let color: Color
    var height: CGFloat = 5

    var body: some View {
        GeometryReader { proxy in
            ZStack(alignment: .leading) {
                Capsule().fill(MobileStyle.border)
                Capsule().fill(color).frame(width: proxy.size.width * min(1, max(0, fraction)))
            }
        }
        .frame(height: height)
        .accessibilityHidden(true)
    }
}

struct UsageCard: ViewModifier {
    func body(content: Content) -> some View {
        content.mobileCard(padding: 0).padding(.vertical, MobileSpacing.small)
    }
}

struct UsageLimitProvenance: View {
    let entry: UsageLimitsProvider

    var body: some View {
        if !entry.windows.isEmpty, entry.unavailable == nil || entry.unavailable?.reason == .failed {
            TimelineView(.periodic(from: .now, by: 60)) { context in
                let age = UsageLimitSection.age(entry, now: context.date.timeIntervalSince1970 * 1000)
                VStack(alignment: .leading, spacing: 3) {
                    if entry.unavailable?.reason == .failed {
                        Text("Last known numbers")
                    }
                    if let age {
                        let when = age < 60_000 ? String(localized: "just now") : Format.ago(milliseconds: age)
                        if entry.source == .event {
                            Text("Last updated · From a turn · \(when)")
                        } else {
                            Text("Last updated · \(when)")
                        }
                        if age >= 600_000 { Text("May be out of date") }
                    } else {
                        Text("Update time unknown")
                    }
                }
                .font(.caption)
                .foregroundStyle((age ?? 0) >= 600_000 ? MobileStyle.statusNeedsYou : MobileStyle.muted)
            }
        }
    }
}
