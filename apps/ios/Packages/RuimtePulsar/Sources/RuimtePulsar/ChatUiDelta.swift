import Foundation

public enum ChatUiDelta {
    /// The item with the delta's text appended. Only a reply, a thought and a tool call's output stream, as the
    /// daemon's `appendText` writes them; every other item comes back as it was.
    public static func apply(_ delta: ChatDeltaEvent, to item: ChatItem) -> ChatItem {
        switch item {
        case .assistant(let reply):
            let text = reply.text + delta.text
            // Daemon offsets use JavaScript UTF-16 units; a delayed preview must not replace a newer one.
            let preview = reply.streaming && delta.textLength == Int64(text.utf16.count) ? delta.ui : nil
            return .assistant(
                ChatAssistantItem(
                    id: reply.id, createdAt: reply.createdAt, turnId: reply.turnId, kind: reply.kind,
                    ui: preview ?? reply.ui, uiAnswers: reply.uiAnswers, uiQueries: delta.uiQueries ?? reply.uiQueries,
                    phase: reply.phase, text: text, streaming: reply.streaming,
                    parentToolUseId: reply.parentToolUseId))
        case .thinking(let thought):
            return .thinking(
                ChatThinkingItem(
                    id: thought.id, createdAt: thought.createdAt, turnId: thought.turnId, kind: thought.kind,
                    text: thought.text + delta.text, streaming: thought.streaming, endedAt: thought.endedAt))
        case .tool(let tool):
            let progress = tool.progress
            return .tool(
                ChatToolItem(
                    id: tool.id, createdAt: tool.createdAt, turnId: tool.turnId, kind: tool.kind,
                    toolUseId: tool.toolUseId, name: tool.name, input: tool.input, output: tool.output,
                    state: tool.state, parentToolUseId: tool.parentToolUseId,
                    progress: ChatToolItemProgress(
                        startedAt: progress?.startedAt, description: progress?.description,
                        output: appendToolOutput(delta.text, to: progress?.output)),
                    changes: tool.changes, workflow: tool.workflow))
        default:
            return item
        }
    }

    /// `output` with `text` after it, cut to its last `WireConstants.toolOutputTail` UTF-16 units and never inside a
    /// surrogate pair, as `appendToolOutput` in ADE CORE cuts it on the machine and the desktop.
    static func appendToolOutput(_ text: String, to output: String?) -> String {
        let whole = (output ?? "") + text
        let surplus = whole.utf16.count - WireConstants.toolOutputTail
        guard surplus > 0 else { return whole }
        let start = whole.utf16.index(whole.startIndex, offsetBy: surplus)
        guard start.samePosition(in: whole.unicodeScalars) == nil else { return String(whole[start...]) }
        return String(whole[whole.utf16.index(after: start)...])
    }
}
