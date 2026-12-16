import RuimtePulsar
import RuimteShared
import SwiftUI

struct ScheduledDestination: View {
    let runtime: AppRuntime
    let model: ScheduledModel
    let route: ScheduledRoute
    let open: (ScheduledRoute) -> Void

    var body: some View {
        switch route {
        case .routine(let target):
            RoutineDetailPage(runtime: runtime, model: model, target: target, open: open)
        case .run(let target):
            RoutineRunPage(runtime: runtime, target: target)
        }
    }
}

/// One routine: what it is and when it runs, its prompt, its runs newest first, and Run now with Pause or Resume at the
/// bottom. Making and changing a routine, and approving one, happen on the machine; removing one is in the menu.
struct RoutineDetailPage: View {
    let runtime: AppRuntime
    let model: ScheduledModel
    let target: RoutineTarget
    let open: (ScheduledRoute) -> Void
    @State private var confirmingRun = false
    @State private var confirmingRemove = false
    @State private var working = false
    @State private var notice: RoutineNotice?
    @Environment(\.dismiss) private var dismiss

    private var feed: ScheduledFeed? { model.feed(target.machineID) }
    private var entry: RoutineEntry? { model.entry(target) }
    private var machineName: String { feed?.session.machine.name ?? String(localized: "your machine") }
    private var connected: Bool { feed?.session.connected == true }

    var body: some View {
        PageList {
            if let entry {
                definition(entry)
                if let note = note(entry) {
                    PageNote(text: note)
                }
                instruction(entry)
                PageGroup(String(localized: "Runs")) {
                    if entry.runs.isEmpty {
                        PageNote(text: String(localized: "It has not run yet."))
                    }
                    ForEach(entry.runs) { run in runRow(entry, run) }
                }
            }
        }
        .pageBottomBar {
            if let entry { actions(entry) }
        }
        .toolbar {
            if let entry {
                ToolbarItem(placement: .topBarTrailing) {
                    Menu {
                        Button(String(localized: "Remove"), lucideIcon: "trash", role: .destructive) {
                            confirmingRemove = true
                        }
                        .disabled(!connected || working || entry.runs.first?.active == true)
                    } label: {
                        Image(lucide: "ellipsis").accessibilityLabel("More")
                    }
                    .accessibilityIdentifier("routine.menu")
                }
            }
        }
        .alert(String(localized: "Remove this routine?"), isPresented: $confirmingRemove) {
            Button(String(localized: "Remove"), role: .destructive) { remove() }
            Button(String(localized: "Cancel"), role: .cancel) {}
        } message: {
            Text("It no longer runs on \(machineName). What it delivered stays in Output.")
        }
        .overlay {
            if entry == nil {
                if feed?.answers == true || feed == nil {
                    ContentUnavailableView(
                        String(localized: "This routine was removed"), lucideIcon: "calendar-x",
                        description: Text("It is no longer on \(machineName)."))
                } else {
                    MobileLoadingRow(String(localized: "Connecting to your machine"))
                }
            }
        }
        .navigationTitle(entry?.title ?? String(localized: "Routine"))
        .navigationSubtitle(
            entry.map {
                String(localized: "Routine · \($0.projectName)", comment: "Under a routine's title: its project")
            } ?? ""
        )
        .navigationBarTitleDisplayMode(.inline)
        .refreshable { await feed?.refresh() }
        .onAppear { model.appear(runtime: runtime) }
        .onDisappear { model.disappear() }
        .alert(String(localized: "Run this routine now?"), isPresented: $confirmingRun) {
            Button(String(localized: "Run now")) { runNow() }
            Button(String(localized: "Cancel"), role: .cancel) {}
        } message: {
            Text("It starts on \(machineName) right away, and what it delivers lands in Output.")
        }
        .routineNotice($notice)
    }

    /// What the routine is, as labeled rows: its kind, when it repeats, its mode and account, its machine and its next run.
    @ViewBuilder private func definition(_ entry: RoutineEntry) -> some View {
        PageGroup(String(localized: "Definition"), topSpace: MobileSpacing.small) {
            field(String(localized: "Kind"), value: entry.routine.kindName)
            field(String(localized: "Repeat"), value: entry.schedule.words(timeZone: feed?.timeZone))
            if case .agent(let routine) = entry.routine {
                field(String(localized: "Mode"), value: ChatRuntimeMode.label(routine.mode))
                accountRow(provider: routine.provider, account: entry.local.account)
            }
            if case .launch(let routine) = entry.routine {
                field(String(localized: "Launch"), value: routine.launchId)
            }
            field(String(localized: "Runs on"), value: machineName)
            if let next = entry.nextDate, entry.pausedAt == nil {
                field(String(localized: "Next run"), value: nextWords(next))
            }
        }
    }

    private func field(_ title: String, value: String) -> some View {
        PageRow(title: title) {
            EmptyView()
        } trailing: {
            Text(verbatim: value).lineLimit(1)
        }
    }

    /// An agent's prompt or a command, in a card of its own, since neither fits a row.
    @ViewBuilder private func instruction(_ entry: RoutineEntry) -> some View {
        let shown: (title: String, text: String, code: Bool)? =
            switch entry.routine {
            case .agent(let routine): (String(localized: "Prompt"), routine.prompt, false)
            case .command(let routine): (String(localized: "Command"), routine.command, true)
            case .launch: nil
            }
        if let shown {
            VStack(alignment: .leading, spacing: 6) {
                Text(verbatim: shown.title).font(.footnote.weight(.semibold)).foregroundStyle(MobileStyle.muted)
                Text(verbatim: shown.text)
                    .font(shown.code ? .callout.monospaced() : .callout)
                    .foregroundStyle(MobileStyle.text)
                    .textSelection(.enabled)
                    .fixedSize(horizontal: false, vertical: true)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(MobileSpacing.large)
            .background(MobileStyle.panel, in: RoundedRectangle(cornerRadius: MobileMetrics.cardRadius))
            .overlay(RoundedRectangle(cornerRadius: MobileMetrics.cardRadius).strokeBorder(MobileStyle.hairline))
            .padding(.horizontal, MobileSpacing.large)
            .padding(.top, MobileSpacing.medium)
            .pageListLoose()
        }
    }

    /// The account a routine runs on: its provider's mark in the account's color and the account's name, or the
    /// provider's default account when it names none.
    private func accountRow(provider: String, account: String?) -> some View {
        let lines = feed.map { MachineLimits.card($0.session.usageWidget).lines } ?? []
        let line = lines.first { $0.kind == provider && $0.accountID == account }
        let name = line?.name ?? account ?? String(localized: "Automatic")
        return PageRow(title: String(localized: "Account")) {
            EmptyView()
        } trailing: {
            HStack(spacing: 6) {
                ProviderMark(provider: provider, accountColor: line?.color, size: 16)
                Text(verbatim: name).lineLimit(1)
            }
        }
    }

    /// Why the routine does not run as its definition says, or nil while it does.
    private func note(_ entry: RoutineEntry) -> String? {
        if let pausedAt = entry.pausedAt {
            return String(localized: "Paused since \(Format.moment(pausedAt))")
        }
        if !entry.approved {
            return String(
                localized: "Approve it on \(machineName) before it runs.", comment: "%@ is the name of a machine")
        }
        if entry.waitingRun != nil {
            return String(localized: "A run waits for you. The next one is skipped until you answer.")
        }
        if entry.nextDate == nil {
            return String(localized: "Nothing more is scheduled.")
        }
        return nil
    }

    /// Today and tomorrow by name and a time, further off its day as well.
    private func nextWords(_ date: Date) -> String {
        let calendar = Calendar.current
        if calendar.isDateInToday(date) {
            return String(localized: "Today \(Format.clock(date))", comment: "%@ is a time")
        }
        if calendar.isDateInTomorrow(date) {
            return String(localized: "Tomorrow \(Format.clock(date))", comment: "%@ is a time")
        }
        return Format.weekdayClock(date)
    }

    @ViewBuilder private func actions(_ entry: RoutineEntry) -> some View {
        Group {
            Button {
                confirmingRun = true
            } label: {
                Label(String(localized: "Run now"), lucideIcon: "play")
            }
            .disabled(!entry.approved || entry.runs.first?.active == true)
            .accessibilityIdentifier("routine.runNow")
            Spacer(minLength: 0)
            if entry.pausedAt != nil {
                Button {
                    act { try await feed?.resume(entry) }
                } label: {
                    Label(String(localized: "Resume"), lucideIcon: "play")
                }
                .accessibilityIdentifier("routine.resume")
            } else {
                Button {
                    act { try await feed?.pause(entry) }
                } label: {
                    Label(String(localized: "Pause"), lucideIcon: "pause")
                }
                .accessibilityIdentifier("routine.pause")
            }
        }
        .disabled(!connected || working)
    }

    @ViewBuilder private func runRow(_ entry: RoutineEntry, _ run: RoutineRun) -> some View {
        let label = PageRow(title: runMoment(run.dueDate), subtitle: run.words()) {
            MobileStatusGlyph(tone: tone(run), symbol: run.icon).frame(width: PageMetrics.glyph)
                .accessibilityHidden(true)
        } trailing: {
            if run.chatId != nil { PageChevron() }
        }
        if let chatID = run.chatId {
            Button {
                open(
                    .run(
                        RoutineRunTarget(
                            machineID: target.machineID, chatID: chatID, title: entry.title, due: run.dueDate)))
            } label: {
                label
            }
            .buttonStyle(.plain)
            .accessibilityElement(children: .combine)
            .accessibilityHint("Opens the run")
        } else {
            label.accessibilityElement(children: .combine)
        }
    }

    /// When a run was due: today by name, this week by its weekday, earlier by its date.
    private func runMoment(_ date: Date) -> String {
        let calendar = Calendar.current
        if calendar.isDateInToday(date) {
            return String(localized: "Today \(Format.clock(date))", comment: "%@ is a time")
        }
        if let days = calendar.dateComponents([.day], from: date, to: .now).day, days < 6 {
            return Format.weekdayClock(date)
        }
        return Format.dayClock(date)
    }

    private func remove() {
        guard let entry else { return }
        act {
            try await feed?.remove(entry)
            dismiss()
        }
    }

    private func tone(_ run: RoutineRun) -> MobileTone {
        switch run.state {
        case .needsYou, .limit: .waiting
        case .starting, .running: .working
        case .done: .done
        case .failed: .error
        case .skipped: .idle
        }
    }

    private func runNow() {
        guard let entry else { return }
        act {
            let outcome = try await feed?.runNow(entry)
            if outcome == .held {
                notice = RoutineNotice(
                    title: String(localized: "Not started"),
                    message: String(localized: "Approve this routine on \(machineName) first."))
            } else if outcome == .busy {
                notice = RoutineNotice(
                    title: String(localized: "Not started"),
                    message: String(localized: "Its previous run is still going or waits for you."))
            }
        }
    }

    private func act(_ work: @escaping () async throws -> Void) {
        working = true
        Task {
            do {
                try await work()
            } catch {
                notice = .failure(error)
            }
            working = false
        }
    }
}

struct RoutineNotice {
    let title: String
    let message: String

    static func failure(_ error: any Error) -> Self {
        Self(title: String(localized: "Could not do that"), message: error.localizedDescription)
    }
}

extension View {
    func routineNotice(_ notice: Binding<RoutineNotice?>) -> some View {
        alert(notice.wrappedValue?.title ?? "", isPresented: notice.isPresent(), presenting: notice.wrappedValue) {
            _ in
            Button(String(localized: "OK")) {}
        } message: { notice in
            Text(notice.message)
        }
    }
}

/// A run of a routine, opened as the chat it ran in, where a question is answered as in any other chat. The chat is
/// on no canvas, so it opens on its machine alone.
struct RoutineRunPage: View {
    let runtime: AppRuntime
    let target: RoutineRunTarget
    @State private var lease: MachineNavigationLease?
    @State private var session: SharedMachineSession?

    init(runtime: AppRuntime, target: RoutineRunTarget) {
        self.runtime = runtime
        self.target = target
        _session = State(initialValue: runtime.session(machineID: target.machineID))
    }

    var body: some View {
        Group {
            if let session {
                ChatScreen(
                    client: session.rpc, chatID: target.chatID, title: target.title, session: session,
                    subtitle: String(
                        localized: "Routine run · \(Format.moment(target.due))",
                        comment: "%@ is when the run was due"))
            } else {
                ContentUnavailableView.machineUnavailable.modifier(MobilePageSurface())
            }
        }
        .task {
            guard lease == nil, let shared = runtime.session(machineID: target.machineID) else { return }
            lease = MachineNavigationLease(shared)
            await shared.markSeen(target.chatID)
        }
    }
}
