import RuimtePulsar
import RuimteShared
import RuimteTransport
import SwiftUI

/// The end of what a background command wrote, as `chat.backgroundOutput` answers it.
struct ChatBackgroundOutput: Equatable {
    let output: String
    /// Every byte the command wrote; `output` holds only its end when `truncated`.
    let size: Int64
    let truncated: Bool
    let ended: Bool

    init?(_ result: JSONValue) {
        guard let output = result["output"]?.stringValue, let size = result["size"]?.numberValue else { return nil }
        self.output = output
        self.size = Int64(size)
        truncated = result["truncated"]?.boolValue ?? false
        ended = result["ended"]?.boolValue ?? false
    }

    /// What a terminal would leave of each line after its carriage returns, so a progress bar reads as one line, as
    /// `chat/logic/carriage-returns.ts` in `@adecore/agents-react` settles it.
    static func settled(_ text: String) -> String {
        guard text.unicodeScalars.contains("\r") else { return text }
        // Swift reads "\r\n" as one character, so it becomes a plain break before the lines split.
        return text.replacingOccurrences(of: "\r\n", with: "\n")
            .split(separator: "\n", omittingEmptySubsequences: false)
            .map { line in String(line.split(separator: "\r", omittingEmptySubsequences: false).last ?? "") }
            .joined(separator: "\n")
    }

    /// Only a machine that lists the request reads a command's output.
    @MainActor static func offered(_ client: any MachineRequesting) -> Bool {
        (client as? MachineFeatures)?.answers(.chatBackgroundOutput) == true
    }
}

/// Which background command the chat screen shows in a sheet.
struct ChatBackgroundRoute: Identifiable {
    let task: ChatInfoBackgroundItem
    var id: String { task.id }
}

/// A background command opened from the chip over the composer: its whole command, how long it runs and the end of
/// its output, read every second while it runs and once more after it ended. Nothing it reads is kept or logged.
struct ChatBackgroundOutputSheet: View {
    let model: ChatModel
    let task: ChatInfoBackgroundItem
    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.dismiss) private var dismiss
    @State private var answer: ChatBackgroundOutput?
    @State private var failure: String?

    private var running: Bool { model.info?.background?.contains { $0.id == task.id } == true }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 12) {
                    if let command = task.command, !command.isEmpty {
                        HStack(alignment: .top, spacing: 8) {
                            Text(command)
                                .font(.system(.footnote, design: .monospaced)).foregroundStyle(MobileStyle.muted)
                                .textSelection(.enabled)
                                .frame(maxWidth: .infinity, alignment: .leading)
                            Button {
                                UIPasteboard.general.string = command
                            } label: {
                                Image(lucide: "copy", size: 16)
                            }
                            .accessibilityLabel(String(localized: "Copy command"))
                        }
                        .padding(10)
                        .background(MobileStyle.panel, in: RoundedRectangle(cornerRadius: 10))
                    }
                    if let answer, answer.truncated {
                        Text(
                            "Showing the last \(mobileByteCount(Double(answer.output.utf8.count))) of \(mobileByteCount(Double(answer.size)))",
                            comment: "Both are sizes, of the part shown and of the whole output"
                        )
                        .font(.footnote).foregroundStyle(MobileStyle.faint)
                    }
                    output
                    if let failure {
                        Text(failure).font(.footnote).foregroundStyle(MobileStyle.statusError)
                    }
                }
                .padding(16)
            }
            .defaultScrollAnchor(.bottom)
            .defaultScrollAnchor(.bottom, for: .sizeChanges)
            .navigationTitle(
                ChatBackground.name(id: task.id, description: task.description, command: task.command, kind: task.kind)
            )
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(String(localized: "Done")) { dismiss() }
                }
                ToolbarItem(placement: .primaryAction) {
                    if running {
                        Button(String(localized: "Stop"), role: .destructive) {
                            Task { await stop() }
                        }
                    } else {
                        Text("Ended").font(.footnote).foregroundStyle(MobileStyle.faint)
                    }
                }
                ToolbarItem(placement: .status) {
                    if running {
                        TimelineView(.periodic(from: .now, by: 1)) { context in
                            Text(ChatBackground.time(id: task.id, startedAt: task.startedAt, now: context.date) ?? "")
                                .font(.footnote.monospacedDigit()).foregroundStyle(MobileStyle.faint)
                        }
                    }
                }
            }
        }
        .task(id: running) { await follow() }
    }

    @ViewBuilder private var output: some View {
        let text = answer.map { ChatBackgroundOutput.settled($0.output) }
        Group {
            if let text, !text.isEmpty {
                Text(
                    ChatAnsi.attributed(
                        ChatAnsi.parse(text).tokens, dark: colorScheme == .dark, base: MobileStyle.text,
                        ground: MobileStyle.panel)
                )
                .textSelection(.enabled)
            } else if answer != nil {
                Text("No output yet").foregroundStyle(MobileStyle.faint)
            } else {
                ProgressView()
            }
        }
        .font(.system(.caption, design: .monospaced))
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(12)
        .background(MobileStyle.panel, in: RoundedRectangle(cornerRadius: 10))
        .overlay { RoundedRectangle(cornerRadius: 10).strokeBorder(MobileStyle.border) }
    }

    /// The CLI's own report takes the task off the list, which ends the reads after one more.
    private func stop() async {
        do {
            _ = try await model.client.request(.chatStopTask, payload: model.target(["taskId": .string(task.id)]))
        } catch {
            failure = error.localizedDescription
        }
    }

    /// Each answer replaces the last; a failed read keeps it and says why, and a refusal that would only repeat ends
    /// the reads.
    private func follow() async {
        while !Task.isCancelled {
            var again = running
            do {
                let result = try await model.client.request(
                    .chatBackgroundOutput, payload: model.target(["taskId": .string(task.id)]))
                if let read = ChatBackgroundOutput(result) {
                    answer = read
                    failure = nil
                    again = again && !read.ended
                }
            } catch {
                failure = error.localizedDescription
                if case .server(let code, _) = error as? MachineClientError,
                    ["chat-unsupported", "task-not-found"].contains(code)
                {
                    again = false
                }
            }
            guard again else { return }
            try? await Task.sleep(for: .seconds(1))
        }
    }
}
