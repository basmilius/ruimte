import RuimtePulsar
import RuimteShared
import RuimteTransport
import SwiftUI
import UIKit

/// Displays and edits a chat plan through `plan.apply`.
struct PlanSheet: View {
    let store: PlanStore
    let chatID: String
    let chatTitle: String
    /// The chat's model, read for whether its agent is at work, so an active step does not spin after the turn ended.
    let model: ChatModel
    @Environment(\.dismiss) private var dismiss
    @AppStorage("ruimte.plan.filter") private var filter: PlanFilter = .all
    @AppStorage("ruimte.plan.collapseDone") private var collapseDone = false
    @State private var selectedID: String?
    @State private var collapsed: Set<String> = []
    @State private var busy: Set<String> = []
    @State private var noteRequest: PlanNoteRequest?
    @State private var noteText = ""
    @State private var failure: String?
    @State private var activity = PlanActivityHold()
    /// Which of several active steps the next tap on the toolbar item shows.
    @State private var activityCursor = 0
    @State private var scrollRequest: PlanScrollRequest?
    @State private var highlightedID: String?
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    private var plans: [PlanDocument] { store.plans(for: chatID) }
    private var plan: PlanDocument? { plans.first { $0.id == selectedID } ?? plans.first }
    private var working: Bool { model.working }
    private var activeSteps: [PlanActivityHold.Step] {
        plan?.activeSteps.map { PlanActivityHold.Step(id: $0.id, title: $0.title) } ?? []
    }
    private var agentName: String {
        model.providers.first { $0.kind == model.info?.provider }?.name
            ?? String(localized: "The agent")
    }

    /// "Plan 2 of 3", counted from the oldest as the desktop picker does; empty for a chat with one plan.
    private var planPosition: String {
        guard plans.count > 1, let plan, let index = plans.firstIndex(where: { $0.id == plan.id }) else { return "" }
        return String(localized: "Plan \(plans.count - index) of \(plans.count)")
    }

    var body: some View {
        NavigationStack {
            Group {
                if let plan {
                    list(plan)
                } else {
                    ContentUnavailableView(
                        String(localized: "No plan"), lucideIcon: "check-check",
                        description: Text("This chat has no plan anymore."))
                }
            }
            .modifier(MobilePageSurface())
            // Where the plan stands among the chat's plans, or its title when it is the only one, over its kind.
            .navigationTitle(planPosition.isEmpty ? plan?.title ?? chatTitle : planPosition)
            .navigationSubtitle(plan.map(\.kindWord) ?? "")
            .navigationBarTitleDisplayMode(.inline)
            .modifier(PlanPicker(plans: plans, selection: Binding(get: { plan?.id ?? "" }, set: { selectedID = $0 })))
            .toolbar {
                if let shown = activity.shown {
                    ToolbarItem(placement: .topBarTrailing) { activityButton(shown) }
                }
                if let plan {
                    ToolbarItem(placement: .topBarTrailing) { viewMenu(plan) }
                }
                ToolbarSpacer(.fixed, placement: .topBarTrailing)
                ToolbarItem(placement: .topBarTrailing) { CloseButton { dismiss() } }
            }
            .alert(
                noteRequest?.state == nil ? "Note" : "What happened?",
                isPresented: $noteRequest.isPresent(),
                presenting: noteRequest
            ) { request in
                TextField("Note", text: $noteText, axis: .vertical)
                Button("Cancel", role: .cancel) { noteRequest = nil }
                Button(
                    request.state.map {
                        String(localized: "Mark as \(plan?.word(for: $0).lowercased() ?? $0.rawValue)")
                    }
                        ?? String(localized: "Save")
                ) {
                    saveNote(request)
                }
            } message: { request in
                Text(request.title)
            }
            .failureAlert("The plan did not change", $failure)
        }
        .onAppear {
            store.markSeen(chatID)
            // Pinned, so a plan the agent makes while the sheet is open does not take its place.
            if selectedID == nil { selectedID = plans.first?.id }
        }
        .onChange(of: store.unseen.contains(chatID)) { _, unseen in
            if unseen { store.markSeen(chatID) }
        }
        .onChange(of: PlanActivityHold.Shown(steps: activeSteps, working: working), initial: true) { _, input in
            activity.update(active: input.steps, working: input.working)
        }
    }

    private func list(_ plan: PlanDocument) -> some View {
        let context = PlanRowContext(
            plan: plan, working: working, agentName: agentName, busy: busy, highlightedID: highlightedID,
            toggle: { id in
                if collapsed.contains(id) { collapsed.remove(id) } else { collapsed.insert(id) }
            },
            set: { step, state in
                if state.asksForNote {
                    ask(step, state: state)
                } else {
                    apply(plan, step: step, [PlanOps.set([step.id], state)])
                }
            },
            note: { ask($0, state: nil) },
            unlock: { apply(plan, step: $0, [PlanOps.unlock([$0.id])]) })
        let rows = plan.rows(filter: filter, collapseDone: collapseDone, collapsed: collapsed)
        return ScrollViewReader { reader in
            List {
                PlanHeader(plan: plan, filter: $filter).planRowChrome()
                if rows.isEmpty {
                    Text(emptyText)
                        .font(.footnote)
                        .foregroundStyle(MobileStyle.muted)
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 24)
                        .planRowChrome()
                }
                ForEach(Array(rows.enumerated()), id: \.element.id) { index, row in
                    switch row {
                    case .section(let group, let isCollapsed):
                        PlanSectionRow(group: group, collapsed: isCollapsed) { context.toggle(group.id) }
                            .planRowChrome()
                    case .text(let text):
                        PlanTextRow(text: text).planRowChrome()
                    case .step(let step, let depth, let isCollapsed):
                        PlanStepRow(step: step, depth: depth, collapsed: isCollapsed, context: context)
                            // A section ends without a line under its last step.
                            .listRowSeparator(Self.endsRun(rows, at: index) ? .hidden : .visible, edges: .bottom)
                    }
                }
                Color.clear.frame(height: 12).planRowChrome()
            }
            .listStyle(.plain)
            .scrollContentBackground(.hidden)
            .environment(\.defaultMinListRowHeight, 0)
            .onChange(of: scrollRequest) { _, request in
                guard let request else { return }
                withAnimation(reduceMotion ? nil : .default) { reader.scrollTo(request.id, anchor: .center) }
            }
        }
    }

    /// Whether the step at `index` is the last of a run of steps, before a section, a text or the end.
    private static func endsRun(_ rows: [PlanRow], at index: Int) -> Bool {
        guard index + 1 < rows.count else { return true }
        if case .step = rows[index + 1] { return false }
        return true
    }

    /// The ring or pause of the step the agent is on, kept out of the header so the header never moves with progress.
    private func activityButton(_ shown: PlanActivityHold.Shown) -> some View {
        let next = shown.steps[activityCursor % shown.steps.count]
        return Button {
            reveal(next.id)
            activityCursor = (activityCursor + 1) % shown.steps.count
        } label: {
            PlanActiveMark(working: shown.working, size: 20)
        }
        .accessibilityLabel(shown.working ? "Working on \(next.title)" : "\(agentName) stopped at \(next.title)")
        .accessibilityHint("Shows the step in the list")
    }

    private func reveal(_ id: String) {
        guard let plan, let reveal = plan.reveal(id, filter: filter, collapseDone: collapseDone, collapsed: collapsed)
        else { return }
        filter = reveal.filter
        collapseDone = reveal.collapseDone
        collapsed = reveal.collapsed
        // The request lands after the unfolded rows are in the list, so the reader finds the row.
        let serial = (scrollRequest?.serial ?? 0) + 1
        Task { @MainActor in
            scrollRequest = PlanScrollRequest(id: id, serial: serial)
            highlightedID = id
            try? await Task.sleep(for: .seconds(1.2))
            guard scrollRequest?.serial == serial else { return }
            withAnimation(reduceMotion ? nil : .easeOut(duration: 0.4)) { highlightedID = nil }
        }
    }

    /// The view choices the desktop keeps in its overflow menu, how much is folded, beside copying and sending the
    /// results; which steps show is the bar over the list.
    private func viewMenu(_ plan: PlanDocument) -> some View {
        Menu {
            Section {
                Toggle("Collapse done", isOn: $collapseDone)
                Button(String(localized: "Expand all"), lucideIcon: "chevrons-up-down") {
                    collapsed = []
                    // Collapse done would keep finished groups folded, and all has to mean all.
                    collapseDone = false
                }
                Button(String(localized: "Collapse all"), lucideIcon: "chevrons-down-up") {
                    collapsed = plan.foldableIDs
                }
            }
            Button(String(localized: "Copy as Markdown"), lucideIcon: "copy") {
                UIPasteboard.general.string = plan.markdown
            }
            Button(String(localized: "Send results to chat"), lucideIcon: "send") { sendResults(plan) }
                .disabled(plan.resultsText == nil)
        } label: {
            Image(lucide: "ellipsis")
        }
        .accessibilityLabel("Plan actions")
    }

    /// Back to the chat with the steps that did not pass in its draft, which the person sends.
    private func sendResults(_ plan: PlanDocument) {
        guard let text = plan.resultsText else { return }
        model.offerDraft(text)
        dismiss()
    }

    private var emptyText: String {
        switch filter {
        case .issues: String(localized: "No issues.")
        case .open: String(localized: "Nothing open.")
        case .all: String(localized: "No steps yet.")
        }
    }

    private func ask(_ step: PlanStep, state: PlanStepState?) {
        noteText = step.note ?? ""
        noteRequest = PlanNoteRequest(step: step, state: state)
    }

    private func saveNote(_ request: PlanNoteRequest) {
        guard let plan else { return }
        let text = PlanOps.fittingNote(noteText)
        noteRequest = nil
        if let state = request.state {
            apply(plan, step: request.step, [PlanOps.set([request.step.id], state, note: text)])
        } else {
            apply(plan, step: request.step, [PlanOps.note(request.step.id, text)])
        }
    }

    private func apply(_ plan: PlanDocument, step: PlanStep, _ ops: [JSONValue]) {
        busy.insert(step.id)
        Task {
            defer { busy.remove(step.id) }
            do {
                try await store.apply(chatID: chatID, planID: plan.id, ops: ops)
            } catch {
                failure = error.localizedDescription
            }
        }
    }
}

extension PlanOps {
    /// The start of a note the machine takes. Its limit counts code points, of which one emoji may hold several.
    static func fittingNote(_ text: String) -> String {
        var left = noteLimit
        return String(
            text.trimmingCharacters(in: .whitespacesAndNewlines).prefix { character in
                left -= character.unicodeScalars.count
                return left >= 0
            })
    }
}

/// A serial, so a second tap on the same step scrolls again.
private struct PlanScrollRequest: Equatable {
    let id: String
    let serial: Int
}

private struct PlanNoteRequest {
    let step: PlanStep
    /// A failed, warning or info step asks for its note before the state is sent, so both land in one rev.
    let state: PlanStepState?
    var title: String { step.title }
}

/// A picker in the title menu, only for a chat with more than one plan.
private struct PlanPicker: ViewModifier {
    let plans: [PlanDocument]
    @Binding var selection: String

    func body(content: Content) -> some View {
        if plans.count > 1 {
            content.toolbarTitleMenu {
                Picker("Plan", selection: $selection) {
                    ForEach(plans) { plan in
                        Text(plan.title).badge(plan.progress.label).tag(plan.id)
                    }
                }
            }
        } else {
            content
        }
    }
}

/// One column per row, a caret for a group and a mark for a step, so a step right under a section lines up with the
/// section's caret and a child's column sits under its parent's title.
private enum PlanTree {
    static let leading = PageMetrics.margin
    static let column: CGFloat = 20
    static let gap: CGFloat = 12
    static let indent: CGFloat = column + gap
}

extension View {
    /// Rows draw their own spacing and background, as the desktop panel does, instead of the grouped list look.
    fileprivate func planRowChrome() -> some View {
        listRowInsets(EdgeInsets())
            .listRowSeparator(.hidden)
            .listRowBackground(Color.clear)
    }
}

@MainActor
private struct PlanRowContext {
    let plan: PlanDocument
    let working: Bool
    let agentName: String
    let busy: Set<String>
    let highlightedID: String?
    let toggle: (String) -> Void
    let set: (PlanStep, PlanStepState) -> Void
    let note: (PlanStep) -> Void
    let unlock: (PlanStep) -> Void
}

/// Which steps show, how far the plan is, and what the agent said of it.
private struct PlanHeader: View {
    let plan: PlanDocument
    @Binding var filter: PlanFilter

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Picker("Show", selection: $filter) {
                ForEach(PlanFilter.allCases, id: \.self) { Text($0.label).tag($0) }
            }
            .pickerStyle(.segmented)
            .padding(.bottom, 4)
            VStack(alignment: .leading, spacing: 4) {
                Text(plan.progressSummary.components(separatedBy: ", ").joined(separator: " · "))
                    .font(.subheadline)
                    .foregroundStyle(MobileStyle.muted)
                    .monospacedDigit()
                if let summary = plan.summary {
                    Text(MarkdownInline.parse(summary)).font(.footnote).foregroundStyle(MobileStyle.muted)
                }
                if let status = plan.status {
                    Text(status).font(.footnote).foregroundStyle(MobileStyle.text)
                }
            }
            .accessibilityElement(children: .combine)
            PlanProgressBar(progress: plan.progress)
        }
        .padding(.horizontal, PageMetrics.margin)
        .padding(.top, 4)
        .padding(.bottom, 6)
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

extension PlanDocument {
    /// What kind of plan this is, under its title.
    var kindWord: String { kind == .test ? String(localized: "Test plan") : String(localized: "Steps") }
}

/// The text color for done or passed, as the design's meter, amber for a warning, blue for info, red for failed and
/// gray for skipped or blocked, over a sunken track.
private struct PlanProgressBar: View {
    let progress: PlanProgress

    var body: some View {
        GeometryReader { proxy in
            HStack(spacing: 0) {
                segment(progress.count(.done), MobileStyle.text, proxy.size.width)
                segment(progress.count(.warning), MobileStyle.statusNeedsYou, proxy.size.width)
                segment(progress.count(.info), MobileStyle.statusRunning, proxy.size.width)
                segment(progress.count(.failed), MobileStyle.statusError, proxy.size.width)
                segment(progress.count(.skipped) + progress.count(.blocked), MobileStyle.faint, proxy.size.width)
            }
        }
        .frame(height: 4)
        .background(MobileStyle.fill)
        .clipShape(Capsule())
        .accessibilityHidden(true)
    }

    private func segment(_ count: Int, _ color: Color, _ width: CGFloat) -> some View {
        color.frame(width: progress.total == 0 ? 0 : (width * CGFloat(count) / CGFloat(progress.total)).rounded())
    }
}

private struct PlanSectionRow: View {
    let group: PlanGroup
    let collapsed: Bool
    let toggle: () -> Void
    @ScaledMetric(relativeTo: .subheadline) private var caretSize: CGFloat = 14
    @ScaledMetric(relativeTo: .subheadline) private var lineHeight: CGFloat = 20

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            // The caret sits tighter to its title than a step's mark, as the design's section rows do.
            HStack(alignment: .top, spacing: 6) {
                Image(lucide: collapsed ? "chevron-right" : "chevron-down", size: caretSize)
                    .foregroundStyle(MobileStyle.faint)
                    .frame(width: caretSize, height: lineHeight)
                Text(group.title ?? "")
                    .font(.callout.weight(.semibold))
                    .foregroundStyle(MobileStyle.text)
                    .frame(maxWidth: .infinity, alignment: .leading)
                if !group.steps.isEmpty {
                    Text("\(group.progress.finished) of \(group.progress.total)")
                        .font(.footnote)
                        .foregroundStyle(MobileStyle.muted)
                        .monospacedDigit()
                        .frame(minHeight: lineHeight)
                        .fixedSize()
                }
            }
            if !collapsed, let description = group.description, !description.isEmpty {
                Text(MarkdownInline.parse(description))
                    .font(.footnote)
                    .foregroundStyle(MobileStyle.muted)
                    .padding(.leading, PlanTree.indent)
            }
        }
        .padding(.leading, PlanTree.leading)
        .padding(.trailing, PageMetrics.margin)
        .padding(.top, 18)
        .padding(.bottom, 6)
        .contentShape(Rectangle())
        .onTapGesture(perform: toggle)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits([.isHeader, .isButton])
        .accessibilityValue(collapsed ? "Collapsed" : "Expanded")
        .accessibilityAction(.default, toggle)
    }
}

private struct PlanTextRow: View {
    let text: PlanText

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(text.title).font(.subheadline.weight(.medium)).foregroundStyle(MobileStyle.text)
            if let description = text.description, !description.isEmpty {
                Text(MarkdownInline.parse(description)).font(.footnote).foregroundStyle(MobileStyle.muted)
            }
        }
        .padding(.leading, 12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .overlay(alignment: .leading) { Rectangle().fill(MobileStyle.border).frame(width: 2) }
        .padding(.horizontal, 16)
        .padding(.vertical, 8)
        .accessibilityElement(children: .combine)
    }
}

private struct PlanStepRow: View {
    let step: PlanStep
    let depth: Int
    let collapsed: Bool
    let context: PlanRowContext
    @ScaledMetric(relativeTo: .subheadline) private var markSize: CGFloat = 18
    @ScaledMetric(relativeTo: .subheadline) private var caretSize: CGFloat = 14
    @ScaledMetric(relativeTo: .subheadline) private var lineHeight: CGFloat = 20
    @ScaledMetric(relativeTo: .caption) private var smallIcon: CGFloat = 13

    private var plan: PlanDocument { context.plan }
    private var locked: Bool { plan.mayUnlock(step) }
    private var maySet: Bool { plan.personMaySet(step) && !context.busy.contains(step.id) }
    private var stopped: Bool { !step.isParent && step.state == .active && !context.working }
    private var working: Bool { !step.isParent && step.state == .active && context.working }

    var body: some View {
        HStack(alignment: .top, spacing: PlanTree.gap) {
            Group {
                if step.isParent {
                    Image(lucide: collapsed ? "chevron-right" : "chevron-down", size: caretSize)
                        .foregroundStyle(MobileStyle.faint)
                } else {
                    mark
                }
            }
            .frame(width: PlanTree.column, height: lineHeight)
            VStack(alignment: .leading, spacing: 2) {
                Text(step.title)
                    .font(.callout)
                    .foregroundStyle(MobileStyle.text)
                if stopped {
                    Text("\(context.agentName) stopped here").font(.caption).foregroundStyle(MobileStyle.muted)
                }
                if let description = step.description, !description.isEmpty {
                    Text(MarkdownInline.parse(description)).font(.footnote).foregroundStyle(MobileStyle.muted)
                }
                if let note = step.note, !note.isEmpty {
                    Text(note)
                        .font(.caption)
                        .foregroundStyle(step.state == .failed ? MobileStyle.statusError : MobileStyle.muted)
                        .onTapGesture { context.note(step) }
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .alignmentGuide(.listRowSeparatorLeading) { $0[.leading] }
            aside.frame(minHeight: lineHeight).fixedSize()
        }
        .padding(.leading, PlanTree.leading + CGFloat(depth) * PlanTree.indent)
        .padding(.trailing, PageMetrics.margin)
        .padding(.vertical, 14)
        .contentShape(Rectangle())
        .onTapGesture {
            if step.isParent { context.toggle(step.id) }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(step.title)
        .accessibilityValue(accessibilityValue)
        .modifier(PlanStepAccessibilityActions(step: step, context: context, collapsed: collapsed, maySet: maySet))
        .listRowInsets(EdgeInsets())
        // The hairline between two steps from where the title starts; a section's row hides the one above it.
        .listRowSeparatorTint(MobileStyle.separator)
        .listRowBackground(rowBackground)
        .swipeActions(edge: .leading, allowsFullSwipe: true) {
            if plan.kind == .test && maySet {
                Button(String(localized: "Passed"), lucideIcon: "circle-check") { context.set(step, .done) }.tint(
                    MobileStyle.positive)
                Button(String(localized: "Info"), lucideIcon: "info") { context.set(step, .info) }.tint(
                    MobileStyle.swipeQuiet)
            }
        }
        .swipeActions(edge: .trailing, allowsFullSwipe: false) {
            if plan.kind == .test && maySet {
                Button(String(localized: "Failed"), lucideIcon: "circle-x") { context.set(step, .failed) }.tint(
                    MobileStyle.swipeDestructive)
                Button(String(localized: "Warning"), lucideIcon: "triangle-alert") { context.set(step, .warning) }
                    .tint(MobileStyle.statusNeedsYou)
                Button(String(localized: "Skipped"), lucideIcon: "circle-minus") { context.set(step, .skipped) }.tint(
                    MobileStyle.swipeQuiet)
            }
        }
        .contextMenu { menu }
    }

    /// Only a step just revealed lights up; the one the agent works on says so with its ring alone, as the design has it.
    private var rowBackground: Color {
        context.highlightedID == step.id ? MobileStyle.accent.opacity(0.2) : Color.clear
    }

    @ViewBuilder private var mark: some View {
        if maySet && plan.kind == .steps {
            Button {
                context.set(step, step.toggled)
            } label: {
                glyph.contentShape(Rectangle().inset(by: -10))
            }
            .buttonStyle(.borderless)
        } else if maySet {
            Menu {
                Picker("Outcome", selection: stateBinding) {
                    ForEach(PlanStepState.testOutcomes, id: \.self) { state in
                        Label(plan.word(for: state), lucideIcon: PlanMark.icon(state)).tag(state)
                    }
                }
                .pickerStyle(.inline)
            } label: {
                glyph.contentShape(Rectangle().inset(by: -10))
            }
            .buttonStyle(.borderless)
        } else {
            glyph
        }
    }

    private var glyph: some View {
        PlanMark(state: step.state, working: context.working, size: markSize)
    }

    private var stateBinding: Binding<PlanStepState> {
        Binding(get: { step.state }, set: { context.set(step, $0) })
    }

    @ViewBuilder private var aside: some View {
        if step.isParent {
            HStack(spacing: 4) {
                if step.hasActiveLeaf { PlanActiveMark(working: context.working, size: smallIcon) }
                Text(step.progress.label).monospacedDigit()
            }
            .font(.caption)
            .foregroundStyle(MobileStyle.muted)
        } else {
            HStack(spacing: 4) {
                if step.by == .person, step.state != .open {
                    Text(
                        [String(localized: "you", comment: "Who set a plan step: the person"), time].compactMap { $0 }
                            .joined(separator: " · "))
                }
                if locked { Image(lucide: "lock", size: smallIcon) }
            }
            .font(.caption)
            .foregroundStyle(MobileStyle.faint)
        }
    }

    /// Mark as, the note and Unlock, then the copies, as the design's menu of a step has them.
    @ViewBuilder private var menu: some View {
        if let info = menuInfo {
            Section(info) { stepActions }
        } else {
            Section { stepActions }
        }
        Section {
            Button(String(localized: "Copy"), lucideIcon: "copy") {
                UIPasteboard.general.string = plan.markdown(for: step)
            }
            Button(String(localized: "Copy plan as Markdown"), lucideIcon: "copy") {
                UIPasteboard.general.string = plan.markdown
            }
        }
    }

    @ViewBuilder private var stepActions: some View {
        if maySet {
            Menu {
                Picker("Status", selection: stateBinding) {
                    ForEach(PlanStepState.personStates, id: \.self) { state in
                        Label(plan.word(for: state), lucideIcon: PlanMark.icon(state)).tag(state)
                    }
                }
                .pickerStyle(.inline)
            } label: {
                Label(String(localized: "Mark as"), lucideIcon: "list-checks")
            }
        }
        Button(
            step.note == nil ? String(localized: "Add note") : String(localized: "Edit note"),
            lucideIcon: "sticky-note"
        ) { context.note(step) }
        .disabled(context.busy.contains(step.id))
        if plan.mayUnlock(step) {
            Button(String(localized: "Unlock"), lucideIcon: "lock-open") { context.unlock(step) }
        }
    }

    /// Who set the step and whether only the agent checks it, which the desktop keeps in the lock's tooltip.
    private var menuInfo: String? {
        var lines: [String] = []
        if locked { lines.append(String(localized: "Only \(context.agentName) checks this step")) }
        if let setBy { lines.append(setBy) }
        return lines.isEmpty ? nil : lines.joined(separator: "\n")
    }

    private var setBy: String? {
        guard let by = step.by, step.state != .open else { return nil }
        let who =
            by == .person ? String(localized: "you", comment: "Who set a plan step: the person") : context.agentName
        return time.map { String(localized: "Set by \(who) at \($0)") } ?? String(localized: "Set by \(who)")
    }

    private var time: String? {
        guard let at = step.at, let date = ISO8601Parsing.date(at) else { return nil }
        return Format.moment(date)
    }

    private var accessibilityValue: String {
        var parts: [String] = []
        if step.isParent {
            parts.append(String(localized: "\(step.progress.finished) of \(step.progress.total)"))
            parts.append(collapsed ? String(localized: "Collapsed") : String(localized: "Expanded"))
        } else {
            parts.append(
                stopped ? String(localized: "\(context.agentName) stopped here") : plan.word(for: step.state))
        }
        if let note = step.note, !note.isEmpty { parts.append(String(localized: "Note: \(note)")) }
        if let menuInfo { parts.append(menuInfo.replacingOccurrences(of: "\n", with: ", ")) }
        return parts.joined(separator: ", ")
    }
}

/// With the row read as one element, the mark's tap and the menu's choices come back as named actions.
private struct PlanStepAccessibilityActions: ViewModifier {
    let step: PlanStep
    let context: PlanRowContext
    let collapsed: Bool
    let maySet: Bool

    func body(content: Content) -> some View {
        let plan = context.plan
        content
            .accessibilityActions {
                if step.isParent {
                    Button(collapsed ? "Expand" : "Collapse") { context.toggle(step.id) }
                }
                if maySet {
                    let choices = plan.kind == .steps ? [step.toggled] : PlanStepState.personStates
                    ForEach(choices.filter { $0 != step.state }, id: \.self) { state in
                        Button("Mark as \(plan.word(for: state).lowercased())") { context.set(step, state) }
                    }
                }
                Button(step.note == nil ? "Add note" : "Edit note") { context.note(step) }
                if plan.mayUnlock(step) {
                    Button("Unlock") { context.unlock(step) }
                }
            }
    }
}

/// The Lucide circles of the desktop panel, in the same tones.
private struct PlanMark: View {
    let state: PlanStepState
    let working: Bool
    let size: CGFloat

    static func icon(_ state: PlanStepState) -> String {
        switch state {
        case .open: "circle"
        case .active: "loader-circle"
        case .done: "circle-check"
        case .failed: "circle-x"
        case .skipped: "circle-minus"
        case .blocked: "circle-alert"
        case .warning: "triangle-alert"
        case .info: "info"
        }
    }

    var body: some View {
        switch state {
        case .active: PlanActiveMark(working: working, size: size)
        case .open, .skipped: Image(lucide: Self.icon(state), size: size).foregroundStyle(MobileStyle.faint)
        case .done: Image(lucide: Self.icon(state), size: size).foregroundStyle(MobileStyle.positive)
        case .failed: Image(lucide: Self.icon(state), size: size).foregroundStyle(MobileStyle.statusError)
        case .blocked, .warning:
            Image(lucide: Self.icon(state), size: size).foregroundStyle(MobileStyle.statusNeedsYou)
        case .info: Image(lucide: Self.icon(state), size: size).foregroundStyle(MobileStyle.statusRunning)
        }
    }
}

/// A turning ring while the chat's agent works and a pause once it stopped: a step stays active after a turn ends,
/// and a ring there would claim work that is not happening.
private struct PlanActiveMark: View {
    let working: Bool
    let size: CGFloat

    var body: some View {
        if working {
            PlanSpinner(size: size).foregroundStyle(MobileStyle.accent)
        } else {
            Image(lucide: "circle-pause", size: size).foregroundStyle(MobileStyle.muted)
        }
    }
}

/// Reduce Motion keeps the ring still.
private struct PlanSpinner: View {
    let size: CGFloat
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        Rectangle().fill(.foreground)
            .mask { PlanRing(size: size, still: reduceMotion) }
            .frame(width: size, height: size)
    }
}

private struct PlanRing: UIViewRepresentable {
    let size: CGFloat
    let still: Bool

    func makeUIView(context: Context) -> PlanRingView { PlanRingView() }

    func updateUIView(_ view: PlanRingView, context: Context) {
        view.size = size
        view.still = still
    }
}

private final class PlanRingView: LoopingLayersView {
    var size: CGFloat = 0 {
        didSet {
            guard size != oldValue else { return }
            ring.image = UIImage.lucide("loader-circle", size: size)
            setNeedsLayout()
        }
    }
    private let ring = UIImageView()

    override init(frame: CGRect) {
        super.init(frame: frame)
        ring.tintColor = .black
        addSubview(ring)
    }

    override func place() {
        ring.bounds = CGRect(x: 0, y: 0, width: size, height: size)
        ring.center = CGPoint(x: bounds.midX, y: bounds.midY)
    }

    override func loop() {
        let turn = CABasicAnimation(keyPath: "transform.rotation.z")
        turn.fromValue = 0
        turn.toValue = 2 * Double.pi
        turn.loops(every: 1, frames: 60)
        ring.layer.add(turn, forKey: "turn")
    }
}
