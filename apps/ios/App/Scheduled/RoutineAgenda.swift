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
    /// The runs of the last week and the next run of every routine, a section per day in the order of the days.
    static func days(_ items: [ScheduledItem], now: Date, calendar: Calendar = .current) -> [(Date, [RoutineAgendaRun])]
    {
        let since = calendar.date(byAdding: .day, value: -7, to: calendar.startOfDay(for: now)) ?? now
        var runs: [RoutineAgendaRun] = []
        for item in items {
            for run in item.entry.runs where run.dueDate >= since {
                runs.append(RoutineAgendaRun(item: item, run: run, at: run.dueDate))
            }
            if let next = item.entry.nextDate, item.entry.pausedAt == nil {
                runs.append(RoutineAgendaRun(item: item, run: nil, at: next))
            }
        }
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

    private var items: [ScheduledItem] {
        var seen = Set<String>()
        return (board.needsYou.map(\.item) + board.today + board.overnight + board.later + board.held)
            .filter { seen.insert($0.id).inserted && (filter?.holds($0) ?? true) }
    }

    var body: some View {
        let items = items
        ForEach(RoutineAgenda.days(items, now: date), id: \.0) { day, runs in
            PageSection(heading(day))
            ForEach(runs) { agendaRun in
                row(agendaRun)
            }
        }
        let paused = items.filter { $0.entry.isHeld }
        if !paused.isEmpty {
            PageSection(String(localized: "Paused"))
            ForEach(paused) { item in
                Button {
                    open(.routine(item.target))
                } label: {
                    PageRow(title: item.entry.title, subtitle: item.place(namesMachine: namesMachines)) {
                        PageGlyph(icon: "pause", color: MobileStyle.faint)
                    }
                }
                .buttonStyle(.plain)
            }
        }
    }

    private func heading(_ day: Date) -> String {
        let name = Format.weekdayDay(day)
        return Format.isSameDay(day, date) ? String(localized: "Today · \(name)") : name
    }

    private func row(_ agendaRun: RoutineAgendaRun) -> some View {
        let glyph = RoutineAgenda.glyph(agendaRun.run)
        let place = agendaRun.item.place(namesMachine: namesMachines)
        let state = agendaRun.run.map { $0.words(now: date) } ?? String(localized: "Upcoming")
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
            PageRow(title: agendaRun.item.entry.title, subtitle: "\(place) · \(state)") {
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
