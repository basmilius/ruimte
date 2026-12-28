import RuimtePulsar
import RuimteTransport
import SwiftUI

/// One step of the to-do list an agent keeps for itself.
struct ChatTodo: Equatable {
    enum State { case open, active, done }

    let text: String
    let state: State
}

/// The one list of a turn, as its last update left it. The rules are those of `chat/logic/todos.ts` in
/// `@adecore/agents-react`.
struct ChatTodoList: Equatable {
    let id: String
    let todos: [ChatTodo]
    /// Whether the turn still runs, so the step the agent is on spins.
    let running: Bool

    var done: Int { todos.filter { $0.state == .done }.count }
    /// A finished list closes with its turn, and one with steps left stays open.
    var closes: Bool { !running && done == todos.count }
    /// A key per way it opens by itself, so what a person did to the open list never opens the finished one.
    var toggleID: String { closes ? "todos-\(id)" : "todos-\(id):open" }

    /// The list a call wrote, empty when it cleared the list; nil for any other call.
    static func todos(of tool: ChatToolItem) -> [ChatTodo]? {
        guard tool.name == "TodoWrite", let written = tool.input["todos"]?.arrayValue else { return nil }
        let todos = written.compactMap { entry -> ChatTodo? in
            guard let text = entry["content"]?.stringValue,
                !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
            else { return nil }
            let state: ChatTodo.State =
                switch entry["status"]?.stringValue {
                case "in_progress": .active
                case "completed": .done
                default: .open
                }
            return ChatTodo(text: text, state: state)
        }
        return todos.isEmpty && !written.isEmpty ? nil : todos
    }

    struct Short: Equatable {
        /// How many finished steps are folded into one line.
        var done: Int
        var shown: [ChatTodo]
        /// How many later steps are folded into one line.
        var more: Int
    }

    // A list up to this long shows whole.
    private static let wholeLength = 8
    // How many of the steps that are left a longer list shows.
    private static let shownAhead = 3

    /// A long list around the step the agent is on; nil for one that shows whole.
    var short: Short? {
        let left = todos.indices.filter { todos[$0].state != .done }
        guard todos.count > Self.wholeLength, !left.isEmpty else { return nil }
        let active = left.filter { todos[$0].state == .active }
        let next = left.filter { todos[$0].state == .open }.prefix(max(0, Self.shownAhead - active.count))
        let ahead = Set(active + next)
        // A fold takes a line itself, so it never stands for one step alone.
        let more = left.count - ahead.count > 1 ? left.count - ahead.count : 0
        let folded = done > 1 ? done : 0
        let shown = todos.indices.filter {
            todos[$0].state == .done ? folded == 0 : more == 0 || ahead.contains($0)
        }
        return Short(done: folded, shown: shown.map { todos[$0] }, more: more)
    }
}

/// The to-do list of a turn as a card that follows every change.
struct ChatTodosRow: View {
    let list: ChatTodoList
    let presentation: ChatPresentation
    /// Whether a person asked for the steps a long list folds away.
    @State private var whole = false

    var body: some View {
        let expanded = presentation.expandedGroups.contains(list.toggleID) == list.closes
        VStack(alignment: .leading, spacing: 0) {
            ChatExpansionButton(expanding: !expanded) {
                presentation.toggleGroup(list.toggleID)
            } label: {
                HStack(spacing: 8) {
                    Image(lucide: "list-todo", size: 14)
                    Text("To-do").fontWeight(.medium).foregroundStyle(MobileStyle.text)
                    Text("\(list.done) of \(list.todos.count) done", comment: "Steps of an agent's to-do list")
                    Spacer(minLength: 0)
                    Image(lucide: expanded ? "chevron-down" : "chevron-right", size: 12)
                        .foregroundStyle(MobileStyle.faint)
                }
                .font(.footnote).monospacedDigit().lineLimit(1).foregroundStyle(MobileStyle.muted)
                .padding(.horizontal, 12).frame(minHeight: 32).contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityValue(expanded ? "Expanded" : "Collapsed")
            if expanded { lines.padding(.bottom, 8) }
        }
        .background(MobileStyle.panel, in: RoundedRectangle(cornerRadius: 12))
        .clipShape(RoundedRectangle(cornerRadius: 12))
        .overlay { RoundedRectangle(cornerRadius: 12).strokeBorder(MobileStyle.border) }
    }

    private var lines: some View {
        let short = whole ? nil : list.short
        return VStack(alignment: .leading, spacing: 0) {
            if let short, short.done > 0 {
                fold(String(localized: "\(short.done) done", comment: "Finished steps folded into one line"))
            }
            ForEach(Array((short?.shown ?? list.todos).enumerated()), id: \.offset) { _, todo in line(todo) }
            if let short, short.more > 0 {
                fold(String(localized: "\(short.more) more", comment: "Later steps folded into one line"))
            }
        }
    }

    private func line(_ todo: ChatTodo) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 8) {
            mark(todo).frame(width: 14).centeredOnFirstLine(of: .footnote)
            Text(verbatim: todo.text)
                .foregroundStyle(todo.state == .done ? MobileStyle.muted : MobileStyle.text)
                .fixedSize(horizontal: false, vertical: true)
        }
        .font(.footnote)
        .padding(.horizontal, 12).padding(.vertical, 3)
        .accessibilityElement(children: .combine)
    }

    @ViewBuilder private func mark(_ todo: ChatTodo) -> some View {
        switch todo.state {
        case .open:
            Image(lucide: "circle", size: 14).foregroundStyle(MobileStyle.faint).accessibilityLabel("To do")
        case .active where list.running:
            Spinner(size: 14, label: String(localized: "In progress")).foregroundStyle(MobileStyle.accent)
        // A still ring would read as work, so a turn that stopped halfway shows a pause.
        case .active:
            Image(lucide: "circle-pause", size: 14).foregroundStyle(MobileStyle.muted)
                .accessibilityLabel("Stopped here")
        case .done:
            Image(lucide: "circle-check", size: 14).foregroundStyle(MobileStyle.positive).accessibilityLabel("Done")
        }
    }

    private func fold(_ text: String) -> some View {
        ChatExpansionButton(expanding: true) {
            whole = true
        } label: {
            HStack(spacing: 8) {
                Image(lucide: "chevron-right", size: 12).frame(width: 14)
                Text(verbatim: text)
                Spacer(minLength: 0)
            }
            .font(.footnote).monospacedDigit().foregroundStyle(MobileStyle.muted)
            .padding(.horizontal, 12).frame(minHeight: 28).contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }
}
