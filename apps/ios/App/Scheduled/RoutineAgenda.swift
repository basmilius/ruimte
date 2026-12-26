import RuimtePulsar
import RuimteShared
import SwiftUI

/// One run on the agenda of routines: one that ran, or the next one a routine has planned.
struct RoutineAgendaRun: Identifiable {
    let item: ScheduledItem
    let run: RoutineRun?
    let at: Date

    var id: String { "\(item.id):\(run?.id ?? "next")" }
}

enum RoutineAgenda {
    /// The runs and the next run of every routine, a section per day in the order of the days: those of `week`, or
    /// without one the last seven days and everything ahead.
    static func days(
        _ items: [ScheduledItem], week: DateInterval?, now: Date, calendar: Calendar = .current
    ) -> [(Date, [RoutineAgendaRun])] {
        let since = week?.start ?? calendar.date(byAdding: .day, value: -7, to: calendar.startOfDay(for: now)) ?? now
        let until = week?.end ?? .distantFuture
        var runs: [RoutineAgendaRun] = []
        for item in items {
            for run in item.entry.runs {
                runs.append(RoutineAgendaRun(item: item, run: run, at: run.dueDate))
            }
            if let next = item.entry.nextDate, item.entry.pausedAt == nil {
                runs.append(RoutineAgendaRun(item: item, run: nil, at: next))
            }
        }
        runs.removeAll { $0.at < since || $0.at >= until }
        let grouped = Dictionary(grouping: runs) { calendar.startOfDay(for: $0.at) }
        return grouped.keys.sorted().map { day in (day, grouped[day, default: []].sorted { $0.at < $1.at }) }
    }

    /// The glyph a run's state wears; its color is the whole of what it says.
    static func glyph(_ run: RoutineRun?) -> (icon: String, color: Color, tone: MobileTone?) {
        guard let run else { return ("clock", MobileStyle.muted, nil) }
        switch run.state {
        case .done: return ("circle-check", MobileStyle.statusIdle, nil)
        case .needsYou: return ("hand", MobileStyle.statusNeedsYou, nil)
        case .starting, .running: return ("", MobileStyle.statusRunning, .working)
        case .failed: return ("circle-x", MobileStyle.statusError, nil)
        case .limit, .skipped: return ("gauge", MobileStyle.faint, nil)
        }
    }
}

/// Every routine's runs as rows, a section per day. The state stands only in the color of the glyph.
struct RoutineAgendaList: View {
    let board: ScheduledBoard
    let date: Date
    let namesMachines: Bool
    let open: (ScheduledRoute) -> Void
    var filter: RoutineFilter?
    @State private var byWeek = true
    @State private var week = 0
    /// A project picked on this page, or the one its pill opened it for until a person clears it.
    @State private var picked: RoutineFilter?
    @State private var cleared = false

    private var shown: RoutineFilter? { cleared ? picked : (picked ?? filter) }

    private var all: [ScheduledItem] {
        var seen = Set<String>()
        return (board.needsYou.map(\.item) + board.today + board.overnight + board.later + board.held + board.ended)
            .filter { seen.insert($0.id).inserted }
    }

    private var weekStart: Date {
        let calendar = Calendar.current
        let start = calendar.dateInterval(of: .weekOfYear, for: date)?.start ?? calendar.startOfDay(for: date)
        return calendar.date(byAdding: .weekOfYear, value: week, to: start) ?? start
    }

    var body: some View {
        let items = all.filter { shown?.holds($0) ?? true }
        header(all)
        let waiting = items.filter(\.entry.waitsForApproval)
        if !waiting.isEmpty {
            PageGroup(String(localized: "Needs approval")) {
                ForEach(waiting) { item in
                    still(item, icon: "hand", color: MobileStyle.statusNeedsYou)
                }
            }
        }
        let start = weekStart
        let end = Calendar.current.date(byAdding: .day, value: 7, to: start) ?? start
        let span = byWeek ? DateInterval(start: start, end: end) : nil
        ForEach(RoutineAgenda.days(items, week: span, now: date), id: \.0) { day, runs in
            PageGroup(heading(day)) {
                ForEach(runs) { agendaRun in
                    row(agendaRun)
                }
            }
        }
        let paused = items.filter { $0.entry.isHeld && !$0.entry.waitsForApproval && !$0.entry.isDeclined }
        if !paused.isEmpty {
            PageGroup(String(localized: "Paused")) {
                ForEach(paused) { item in still(item, icon: "pause", color: MobileStyle.faint) }
            }
        }
        let ended = board.ended.filter { shown?.holds($0) ?? true }
        if !ended.isEmpty {
            PageGroup(String(localized: "Not scheduled")) {
                ForEach(ended) { item in still(item, icon: "calendar-check", color: MobileStyle.faint) }
            }
        }
        let declined = items.filter(\.entry.isDeclined)
        if !declined.isEmpty {
            PageGroup(String(localized: "Declined")) {
                ForEach(declined) { item in still(item, icon: "ban", color: MobileStyle.faint) }
            }
        }
    }

    /// A routine that has no next run, which leads to its page.
    private func still(_ item: ScheduledItem, icon: String, color: Color) -> some View {
        Button {
            open(.routine(item.target))
        } label: {
            PageRow(title: item.entry.title, subtitle: item.place(namesMachine: namesMachines)) {
                PageGlyph(icon: icon, color: color)
            } trailing: {
                PageChevron()
            }
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("routines.held.\(item.entry.id)")
    }

    /// Week or List, the week shown, and which project's routines.
    @ViewBuilder private func header(_ items: [ScheduledItem]) -> some View {
        VStack(alignment: .leading, spacing: MobileSpacing.small) {
            HStack(spacing: MobileSpacing.small) {
                Picker("Show", selection: $byWeek) {
                    Text("Week").tag(true)
                    Text("List").tag(false)
                }
                .pickerStyle(.segmented)
                .frame(width: 150)
                Spacer(minLength: 0)
                if byWeek {
                    Button {
                        week -= 1
                    } label: {
                        LucideIcon(name: "chevron-left", size: 16)
                    }
                    .accessibilityLabel(Text("Previous week"))
                    Text("Week \(Calendar.current.component(.weekOfYear, from: weekStart))")
                        .font(.subheadline.weight(.semibold))
                        .onTapGesture { week = 0 }
                    Button {
                        week += 1
                    } label: {
                        LucideIcon(name: "chevron-right", size: 16)
                    }
                    .accessibilityLabel(Text("Next week"))
                }
            }
            .buttonStyle(MobileCapsuleButtonStyle(size: .small))
            projectChip(items)
        }
        .padding(.horizontal, MobileSpacing.large)
        .padding(.vertical, MobileSpacing.xSmall)
        .pageListLoose()
    }

    @ViewBuilder private func projectChip(_ items: [ScheduledItem]) -> some View {
        if let shown {
            Button {
                picked = nil
                cleared = true
            } label: {
                HStack(spacing: 6) {
                    Text(verbatim: shown.name)
                    LucideIcon(name: "x", size: 14).foregroundStyle(MobileStyle.muted)
                }
            }
            .buttonStyle(MobileCapsuleButtonStyle(size: .small))
            .accessibilityHint(Text("Shows the routines of every project"))
        } else {
            let projects = Dictionary(grouping: items) { "\($0.machineID):\($0.entry.projectId)" }.values
                .compactMap(\.first)
                .map {
                    RoutineFilter(machineID: $0.machineID, projectID: $0.entry.projectId, name: $0.entry.projectName)
                }
                .sorted { $0.name.localizedStandardCompare($1.name) == .orderedAscending }
            Menu {
                ForEach(projects, id: \.self) { project in
                    Button(project.name) { picked = project }
                }
            } label: {
                HStack(spacing: 6) {
                    Text("All projects")
                    LucideIcon(name: "chevron-down", size: 14).foregroundStyle(MobileStyle.muted)
                }
            }
            .buttonStyle(MobileCapsuleButtonStyle(size: .small))
        }
    }

    private func heading(_ day: Date) -> String {
        Format.isSameDay(day, date) ? String(localized: "Today") : Format.weekdayDay(day)
    }

    private func row(_ agendaRun: RoutineAgendaRun) -> some View {
        let glyph = RoutineAgenda.glyph(agendaRun.run)
        // Within one project the project goes without saying; a planned run says nothing more than where.
        let place = shown == nil ? agendaRun.item.place(namesMachine: namesMachines) : nil
        let state = agendaRun.run.map { $0.words(now: date) } ?? agendaRun.item.entry.routine.runs
        let subtitle = [place, state].compactMap { $0 }.joined(separator: " · ")
        return Button {
            if let chatID = agendaRun.run?.chatId {
                open(
                    .run(
                        RoutineRunTarget(
                            machineID: agendaRun.item.machineID, chatID: chatID, title: agendaRun.item.entry.title,
                            due: agendaRun.at)))
            } else {
                open(.routine(agendaRun.item.target))
            }
        } label: {
            PageRow(title: agendaRun.item.entry.title, subtitle: subtitle) {
                if let tone = glyph.tone {
                    MobileStatusGlyph(tone: tone)
                } else {
                    PageGlyph(icon: glyph.icon, color: glyph.color)
                }
            } trailing: {
                Text(verbatim: Format.clock(agendaRun.at)).monospacedDigit()
            }
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("routines.run.\(agendaRun.id)")
    }
}
