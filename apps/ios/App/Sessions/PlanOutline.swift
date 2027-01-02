import Foundation
import Observation
import RuimtePulsar

/// `PlanStepState`, `PlanChecks` and `PlanKind` are generated from the wire schemas, so a switch over one needs no
/// default and stops compiling when the daemon learns a new word. The markers come with them.
extension PlanStepState {
    /// The states a person picks from; active is the agent's word for where it works.
    static let personStates: [PlanStepState] = [.open, .done, .warning, .info, .failed, .skipped, .blocked]
    static let testOutcomes: [PlanStepState] = [.done, .warning, .info, .failed, .skipped, .blocked]

    /// Outcomes that close a step without a failure, as `isFinishedOutcome` in `@adecore/plan`.
    var isFinished: Bool { self == .done || self == .skipped || self == .warning || self == .info }

    /// A note says what went wrong or what to read, so these ask for one before the state is sent.
    var asksForNote: Bool { self == .failed || self == .warning || self == .info }
}

/// Which steps the sheet lists; local to this phone, never part of the plan.
enum PlanFilter: String, CaseIterable, Sendable {
    case all, open, issues

    var label: String {
        switch self {
        case .all: String(localized: "All", comment: "Show every step of a plan")
        case .open: String(localized: "Open", comment: "Show the steps of a plan that are still open")
        case .issues: String(localized: "Issues", comment: "Show the steps of a plan that did not pass")
        }
    }

    func matches(_ leaves: [PlanStep]) -> Bool {
        switch self {
        case .all: true
        case .open: leaves.contains { [.open, .active, .blocked].contains($0.state) }
        case .issues: leaves.contains { [.failed, .blocked, .warning].contains($0.state) }
        }
    }
}

enum PlanRow: Identifiable, Equatable, Sendable {
    case section(PlanGroup, collapsed: Bool)
    case text(PlanText)
    case step(PlanStep, depth: Int, collapsed: Bool)

    var id: String {
        switch self {
        case .section(let group, _): group.id
        case .text(let text): text.id
        case .step(let step, _, _): step.id
        }
    }
}

struct PlanStep: Identifiable, Equatable, Sendable {
    let id: String
    let title: String
    let description: String?
    let checks: PlanChecks?
    /// Only a leaf stores a state; a parent's follows from its children.
    let storedState: PlanStepState?
    let by: PlanActor?
    let at: String?
    let note: String?
    let unlocked: Bool
    let steps: [PlanStep]

    var isParent: Bool { !steps.isEmpty }

    /// The same rules as `deriveState` in `@adecore/plan`, so the phone and the desktop show one state.
    var state: PlanStepState {
        guard isParent else { return storedState ?? .open }
        let states = steps.map(\.state)
        if states.contains(.failed) { return .failed }
        if states.contains(.blocked) { return .blocked }
        // A warning bubbles up so a parent does not look clean; info is only worth reading on the step itself.
        if states.allSatisfy(\.isFinished) { return states.contains(.warning) ? .warning : .done }
        if states.contains(where: { [.active, .done, .warning, .info].contains($0) }) { return .active }
        return .open
    }

    var leaves: [PlanStep] { isParent ? steps.flatMap(\.leaves) : [self] }

    /// A collapsed parent still shows where the agent works.
    var hasActiveLeaf: Bool { leaves.contains { $0.state == .active } }

    var progress: PlanProgress { PlanProgress(leaves: leaves) }

    var toggled: PlanStepState { state == .done ? .open : .done }

    init(_ stored: StoredPlanStep) {
        id = stored.id
        title = stored.title
        description = stored.description
        checks = stored.checks
        storedState = stored.state
        by = stored.by
        at = stored.at
        note = stored.note
        unlocked = stored.unlocked == true
        steps = (stored.steps ?? []).map(PlanStep.init)
    }
}

struct PlanText: Identifiable, Equatable, Sendable {
    let id: String
    let title: String
    let description: String?

    init(_ stored: StoredPlanText) {
        id = stored.id
        title = stored.title
        description = stored.description
    }
}

enum PlanEntry: Identifiable, Equatable, Sendable {
    case text(PlanText)
    case step(PlanStep)

    var id: String {
        switch self {
        case .text(let text): text.id
        case .step(let step): step.id
        }
    }

    init(_ stored: StoredPlanSectionItem) {
        switch stored {
        case .text(let text): self = .text(PlanText(text))
        case .step(let step): self = .step(PlanStep(step))
        }
    }
}

/// A section of a list: a category of the plan, or a run of items at the top of the plan outside any category,
/// which has no title.
struct PlanGroup: Identifiable, Equatable, Sendable {
    let id: String
    let title: String?
    let description: String?
    let entries: [PlanEntry]

    var steps: [PlanStep] {
        entries.compactMap {
            if case .step(let step) = $0 { return step }
            return nil
        }
    }

    var progress: PlanProgress { PlanProgress(leaves: steps.flatMap(\.leaves)) }
}

/// Counts over leaf steps only, as `planProgress` in `@adecore/plan` does: a parent is its children.
struct PlanProgress: Equatable, Sendable {
    var total = 0
    var counts: [PlanStepState: Int] = [:]

    init(leaves: [PlanStep]) {
        total = leaves.count
        for leaf in leaves { counts[leaf.state, default: 0] += 1 }
    }

    func count(_ state: PlanStepState) -> Int { counts[state] ?? 0 }

    var finished: Int { count(.done) + count(.failed) + count(.skipped) + count(.warning) + count(.info) }

    var fraction: Double { total == 0 ? 0 : Double(finished) / Double(total) }

    var label: String { "\(finished)/\(total)" }
}

struct PlanDocument: Identifiable, Equatable, Sendable {
    let id: String
    let rev: Int
    let createdAt: String
    let title: String
    let kind: PlanKind
    let summary: String?
    let status: String?
    let checks: PlanChecks
    let groups: [PlanGroup]

    init(_ stored: StoredPlan) {
        id = stored.id
        rev = Int(stored.rev)
        createdAt = stored.createdAt
        title = stored.meta.title
        kind = stored.meta.kind
        summary = stored.meta.summary.flatMap { $0.isEmpty ? nil : $0 }
        status = stored.meta.status.flatMap { $0.isEmpty ? nil : $0 }
        checks = stored.meta.checks
        var groups: [PlanGroup] = []
        var loose: [PlanEntry] = []
        let closeLoose = {
            guard let first = loose.first else { return }
            groups.append(PlanGroup(id: "top-\(first.id)", title: nil, description: nil, entries: loose))
            loose = []
        }
        for item in stored.items {
            switch item {
            case .section(let section):
                closeLoose()
                groups.append(
                    PlanGroup(
                        id: section.id, title: section.title, description: section.description,
                        entries: section.items.map(PlanEntry.init)))
            case .text(let text): loose.append(.text(PlanText(text)))
            case .step(let step): loose.append(.step(PlanStep(step)))
            }
        }
        closeLoose()
        self.groups = groups
    }

    var steps: [PlanStep] { groups.flatMap(\.steps) }

    var progress: PlanProgress { PlanProgress(leaves: steps.flatMap(\.leaves)) }

    var activeSteps: [PlanStep] { steps.flatMap(\.leaves).filter { $0.state == .active } }

    /// Unlocked wins over everything: a person lifted the lock and no one puts it back.
    func effectiveChecks(_ step: PlanStep) -> PlanChecks { step.unlocked ? .anyone : (step.checks ?? checks) }

    /// Whether a person may set the state. The machine decides; this only keeps a locked step from offering taps it
    /// would refuse.
    func personMaySet(_ step: PlanStep) -> Bool { !step.isParent && effectiveChecks(step) != .agent }

    func mayUnlock(_ step: PlanStep) -> Bool { !step.isParent && effectiveChecks(step) == .agent }

    /// "6 of 11 run, 5 passed, 1 failed" for a test plan, "6 of 11 done" for a steps plan.
    var progressSummary: String {
        let progress = progress
        let warnings = progress.count(.warning)
        var parts: [String]
        var extras: [(PlanStepState, (Int) -> String)]
        if kind == .test {
            parts = [
                String(localized: "\(progress.finished) of \(progress.total) run"),
                String(localized: "\(progress.count(.done)) passed"),
            ]
            extras = [
                (.warning, { String(localized: "\($0) warnings") }),
                (.info, { String(localized: "\($0) info", comment: "Count of test plan steps marked info") }),
            ]
        } else {
            // In a steps plan a warning or info is still done; the extras say which of the done steps to read.
            let done = progress.count(.done) + warnings + progress.count(.info)
            parts = [String(localized: "\(done) of \(progress.total) done")]
            extras = [
                (.warning, { String(localized: "\($0) with warnings") }),
                (.info, { String(localized: "\($0) with info") }),
            ]
        }
        extras += [
            (.failed, { String(localized: "\($0) failed") }), (.skipped, { String(localized: "\($0) skipped") }),
            (.blocked, { String(localized: "\($0) blocked") }),
        ]
        for (state, phrase) in extras where progress.count(state) > 0 {
            parts.append(phrase(progress.count(state)))
        }
        return parts.joined(separator: ", ")
    }

    /// The same words as `stateLabel` in the desktop client: a test is passed, not done.
    func word(for state: PlanStepState) -> String {
        switch state {
        case .open: kind == .test ? String(localized: "Not run") : String(localized: "Open", comment: "A plan step")
        case .active: kind == .test ? String(localized: "Running") : String(localized: "Active")
        case .done: kind == .test ? String(localized: "Passed") : String(localized: "Done")
        case .failed: String(localized: "Failed")
        case .skipped: String(localized: "Skipped")
        case .blocked: String(localized: "Blocked")
        case .warning: String(localized: "Warning")
        case .info: String(localized: "Info")
        }
    }

    /// Every section and parent step, what Collapse all folds.
    var foldableIDs: Set<String> {
        func parents(_ step: PlanStep) -> [String] { step.isParent ? [step.id] + step.steps.flatMap(parents) : [] }
        return Set(groups.filter { $0.title != nil }.map(\.id) + steps.flatMap(parents))
    }

    /// The plan as the rows the sheet draws, in document order, with folds and the filter applied, as `planRows` in
    /// the desktop client.
    func rows(filter: PlanFilter, collapseDone: Bool, collapsed: Set<String>) -> [PlanRow] {
        var rows: [PlanRow] = []
        func folded(_ id: String, _ leaves: [PlanStep]) -> Bool {
            collapsed.contains(id) || (collapseDone && !leaves.isEmpty && leaves.allSatisfy { $0.state.isFinished })
        }
        func add(_ step: PlanStep, depth: Int) {
            guard filter.matches(step.leaves) else { return }
            let isCollapsed = step.isParent && folded(step.id, step.leaves)
            rows.append(.step(step, depth: depth, collapsed: isCollapsed))
            guard step.isParent && !isCollapsed else { return }
            for child in step.steps { add(child, depth: depth + 1) }
        }
        for group in groups {
            let leaves = group.steps.flatMap(\.leaves)
            if group.title != nil {
                guard filter.matches(leaves) else { continue }
                let isCollapsed = folded(group.id, leaves)
                rows.append(.section(group, collapsed: isCollapsed))
                if isCollapsed { continue }
            }
            for entry in group.entries {
                switch entry {
                case .text(let text): if filter == .all { rows.append(.text(text)) }
                case .step(let step): add(step, depth: 0)
                }
            }
        }
        return rows
    }

    /// The view choices that bring a step into the list: its sections and parents unfolded, and the filter or Collapse
    /// done given up only when they still hide it. Nil when the plan has no such step.
    func reveal(_ id: String, filter: PlanFilter, collapseDone: Bool, collapsed: Set<String>) -> PlanReveal? {
        func ancestors(_ step: PlanStep) -> [String]? {
            if step.id == id { return [] }
            for child in step.steps {
                if let path = ancestors(child) { return [step.id] + path }
            }
            return nil
        }
        guard
            let path = groups.lazy.compactMap({ group in
                group.steps.lazy.compactMap(ancestors).first.map { group.title == nil ? $0 : [group.id] + $0 }
            }).first
        else { return nil }
        var result = PlanReveal(filter: filter, collapseDone: collapseDone, collapsed: collapsed.subtracting(path))
        func shows() -> Bool {
            rows(filter: result.filter, collapseDone: result.collapseDone, collapsed: result.collapsed)
                .contains { $0.id == id }
        }
        if !shows() { result.filter = .all }
        if !shows() { result.collapseDone = false }
        return result
    }

    /// The plan as a GFM task list, as `planToMarkdown` in `@adecore/plan` writes it: ids, who set a state and the
    /// locks stay out.
    var markdown: String {
        var blocks = ["# \(PlanCopyText.oneLine(title))"]
        if let summary { blocks.append(PlanCopyText.escapeText(summary)) }
        func stepLines(_ step: PlanStep, depth: Int) -> [String] {
            let indent = String(repeating: "    ", count: depth)
            let inner = indent + "    "
            var lines = ["\(indent)- \(step.state.marker) \(PlanCopyText.oneLine(step.title))"]
            if let description = step.description, !description.isEmpty {
                lines += PlanCopyText.escapeText(description).components(separatedBy: "\n")
                    .map { $0.isEmpty ? "" : inner + $0 }
            }
            lines += PlanCopyText.noteLines(step, indent: inner)
            return lines + step.steps.flatMap { stepLines($0, depth: depth + 1) }
        }
        func entryBlocks(_ entries: [PlanEntry]) -> [String] {
            var result: [String] = []
            var list: [String] = []
            for entry in entries {
                switch entry {
                case .step(let step):
                    list += stepLines(step, depth: 0)
                case .text(let text):
                    if !list.isEmpty { result.append(list.joined(separator: "\n")) }
                    list = []
                    var lines = (text.description ?? "").components(separatedBy: "\n")
                    // The reader trims what follows the title, so an indented first line goes under it.
                    let indented = lines[0].unicodeScalars.first.map(JSText.isSpace) == true
                    let first = indented ? "" : lines.removeFirst()
                    result.append(
                        ([
                            "> **\(PlanCopyText.escapeBold(PlanCopyText.oneLine(text.title)))**"
                                + (first.isEmpty ? "" : " \(first)")
                        ]
                            + lines.map { "> \(PlanCopyText.escapeQuoted($0))" })
                            .joined(separator: "\n"))
                }
            }
            if !list.isEmpty { result.append(list.joined(separator: "\n")) }
            return result
        }
        var inSection = false
        for group in groups {
            if let sectionTitle = group.title {
                blocks.append("## \(PlanCopyText.oneLine(sectionTitle))")
                if let description = group.description, !description.isEmpty {
                    blocks.append(PlanCopyText.escapeText(description))
                }
                inSection = true
            } else if inSection {
                // Only a rule brings the items after a section back to the top of the plan.
                blocks.append("---")
                inSection = false
            }
            blocks += entryBlocks(group.entries)
        }
        return blocks.joined(separator: "\n\n") + "\n"
    }

    /// The steps that did not simply pass, as `resultsText` in the desktop client writes them for the chat's prompt;
    /// nil when there are none.
    var resultsText: String? {
        let leaves = steps.flatMap(\.leaves)
        let headings: [(PlanStepState, String)] = [
            (.failed, String(localized: "Failed")), (.blocked, String(localized: "Blocked")),
            (.warning, String(localized: "Warning")), (.info, String(localized: "Info")),
        ]
        let blocks = headings.compactMap { state, heading -> String? in
            let lines = leaves.filter { $0.state == state }.map { step in
                let note = step.note.flatMap { $0.isEmpty ? nil : $0.replacing(/\s*\n\s*/, with: " ") }
                return "- \(step.title)" + (note.map { ": \($0)" } ?? "")
            }
            return lines.isEmpty ? nil : ([heading + ":"] + lines).joined(separator: "\n")
        }
        guard !blocks.isEmpty else { return nil }
        return ([String(localized: "Results of the plan \"\(title)\":")] + blocks).joined(separator: "\n\n")
    }

    /// One step as a line of Markdown, as Copy in the desktop client writes it.
    func markdown(for step: PlanStep) -> String {
        PlanCopyText.stepLine(step) { word(for: $0).lowercased() }
    }

    /// Newest first, which is the plan a chat shows until a person picks another. A later place in the machine's
    /// list breaks a tie in `createdAt`.
    static func newestFirst(_ plans: [PlanDocument]) -> [PlanDocument] {
        plans.enumerated()
            .sorted {
                $0.element.createdAt == $1.element.createdAt
                    ? $0.offset > $1.offset : $0.element.createdAt > $1.element.createdAt
            }
            .map(\.element)
    }
}

/// The text rules of `planToMarkdown` and `stepToMarkdown` in `@adecore/plan`. A line the reader would take for markup
/// starts with a backslash, which the reader drops again.
enum PlanCopyText {
    private static func trimmedStart(_ line: String) -> String.UnicodeScalarView.SubSequence {
        line.unicodeScalars.drop(while: JSText.isSpace)
    }

    /// A heading, a rule, a list item, a quote or the escape itself at the start of a line.
    private static func isMarkup(_ line: String) -> Bool {
        let scalars = JSText.trimmed(line).unicodeScalars
        guard let first = scalars.first else { return false }
        if first == ">" || first == "\\" { return true }
        let next = scalars.dropFirst().first
        if first == "#" {
            let hashes = scalars.prefix { $0 == "#" }.count
            return hashes <= 6 && scalars.dropFirst(hashes).first.map(JSText.isSpace) == true
        }
        if first == "-" || first == "*" || first == "+", let next, JSText.isSpace(next) { return true }
        guard first == "-" || first == "*" || first == "_" else { return false }
        return scalars.count >= 3 && scalars.allSatisfy { $0 == first }
    }

    static func escapeLine(_ line: String) -> String { isMarkup(line) ? "\\" + line : line }

    /// The reader takes the indent of the first line as that of the whole text, so an indented first line is escaped
    /// too.
    static func escapeText(_ text: String) -> String {
        var scalars = text.components(separatedBy: "\n").map(escapeLine).joined(separator: "\n").unicodeScalars
        let content = scalars.firstIndex { !JSText.isSpace($0) } ?? scalars.endIndex
        let lineStart = scalars[..<content].lastIndex(of: "\n").map(scalars.index(after:)) ?? scalars.startIndex
        let indent = scalars[lineStart..<content]
        if content < scalars.endIndex, !indent.isEmpty, indent.allSatisfy({ $0 == " " || $0 == "\t" }) {
            scalars.insert("\\", at: lineStart)
        }
        return String(scalars)
    }

    /// Every break in a title and the space around it, as one space.
    static func oneLine(_ text: String) -> String {
        text.replacing(#/\s*[\r\n]\s*/#.matchingSemantics(.unicodeScalar), with: " ")
    }

    static func escapeBold(_ title: String) -> String {
        var result = ""
        for character in title.unicodeScalars {
            if character == "\\" || character == "*" { result.unicodeScalars.append("\\") }
            result.unicodeScalars.append(character)
        }
        return result
    }

    /// A later line of a text block that starts in bold would start a text block of its own.
    static func escapeQuoted(_ line: String) -> String {
        let scalars = trimmedStart(line)
        let bold = scalars.starts(with: "**".unicodeScalars)
        return bold || scalars.first == "\\" ? "\\" + line : line
    }

    static func noteLines(_ step: PlanStep, indent: String) -> [String] {
        (step.note?.components(separatedBy: "\n") ?? []).map { "\(indent)> \($0)" }
    }

    /// The box is checked for done only, and any other state but open is said in words after the title.
    static func stepLine(_ step: PlanStep, describe: (PlanStepState) -> String) -> String {
        let state = step.state
        let label = state == .open || state == .done ? "" : " (\(describe(state)))"
        return
            (["- \(state == .done ? "[x]" : "[ ]") \(oneLine(step.title))\(label)"] + noteLines(step, indent: "    "))
            .joined(separator: "\n")
    }
}

struct PlanReveal: Equatable, Sendable {
    var filter: PlanFilter
    var collapseDone: Bool
    var collapsed: Set<String>
}

/// Holds the last activity briefly so transient gaps between plan steps do not flicker.
@MainActor @Observable
final class PlanActivityHold {
    struct Step: Equatable, Sendable {
        let id: String
        let title: String
    }

    struct Shown: Equatable, Sendable {
        var steps: [Step]
        var working: Bool
    }

    typealias Cancel = @MainActor () -> Void
    typealias Schedule = @MainActor (Duration, @escaping @MainActor () -> Void) -> Cancel

    static let hold: Duration = .milliseconds(1500)

    static let sleeping: Schedule = { delay, action in
        let task = Task { @MainActor in
            try? await Task.sleep(for: delay)
            guard !Task.isCancelled else { return }
            action()
        }
        return { task.cancel() }
    }

    private(set) var shown: Shown?
    @ObservationIgnored private let schedule: Schedule
    @ObservationIgnored private var cancelHide: Cancel?
    @ObservationIgnored private var cancelPause: Cancel?

    init(schedule: @escaping Schedule = PlanActivityHold.sleeping) {
        self.schedule = schedule
    }

    func update(active: [Step], working: Bool) {
        if active.isEmpty {
            if shown != nil && cancelHide == nil {
                cancelHide = schedule(Self.hold) { [weak self] in
                    guard let self else { return }
                    cancelHide = nil
                    stopPause()
                    shown = nil
                }
            }
        } else {
            cancelHide?()
            cancelHide = nil
            if shown == nil {
                stopPause()
                shown = Shown(steps: active, working: working)
                return
            }
            shown?.steps = active
        }
        guard let current = shown else { return }
        if working {
            stopPause()
            shown?.working = true
        } else if current.working && cancelPause == nil {
            cancelPause = schedule(Self.hold) { [weak self] in
                guard let self else { return }
                cancelPause = nil
                shown?.working = false
            }
        }
    }

    private func stopPause() {
        cancelPause?()
        cancelPause = nil
    }
}

/// The operations a person sends in `plan.apply`; the structure of a plan is the agent's.
enum PlanOps {
    static func set(_ ids: [String], _ state: PlanStepState, note: String? = nil) -> JSONValue {
        var op: [String: JSONValue] = [
            "op": .string("set"), "ids": .array(ids.map(JSONValue.string)), "state": .string(state.rawValue),
        ]
        if let note, !note.isEmpty { op["note"] = .string(note) }
        return .object(op)
    }

    /// An empty text clears the note.
    static func note(_ id: String, _ text: String) -> JSONValue {
        .object(["op": .string("note"), "id": .string(id), "text": .string(text)])
    }

    static func unlock(_ ids: [String]) -> JSONValue {
        .object(["op": .string("unlock"), "ids": .array(ids.map(JSONValue.string))])
    }

    static let noteLimit = 500
}
