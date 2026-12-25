import RuimtePulsar
import RuimteShared
import SwiftUI

/// A session waiting on a person, as a card of its own, on Now and for a routine run on Scheduled. A chat's oldest
/// request is answered on the card; its header opens the chat, as does every card without a request it can answer here.
struct NowCard: View {
    let now: NowModel
    let entry: ProjectViewEntry
    /// Where it stands and how long it waits, or for a routine run, when it was due.
    let subtitle: String
    let connected: Bool
    let task: AgentTask?
    /// A question shows Open beside its choices and a field for an answer of its own under them, in place of Other…,
    /// as the Needs you sheet answers it.
    var answerField = false
    /// The card a person came for, outlined, as a notification lands on it.
    var highlighted = false
    let open: () -> Void
    @FocusState private var replyFocused: Bool

    private var request: NowRequest? { entry.kind == "chat" ? entry.requests.first : nil }
    private var key: String {
        NowAnswers.key(machineID: entry.target.machineID, requestID: request?.requestID ?? "")
    }
    private var draft: Binding<NowRequestDraft> {
        Binding(get: { now.answers.drafts[key] ?? NowRequestDraft() }, set: { now.answers.drafts[key] = $0 })
    }
    private var sending: Bool { now.answers.sending.contains(key) }
    private var enabled: Bool { connected && !sending }

    /// Its project, and a waiting child agent where that is what waits.
    static func subtitle(_ entry: ProjectViewEntry) -> String {
        guard entry.status != .needsYou, entry.waitingChild?.reason == .person else { return entry.place }
        let child = String(localized: "Sub-agent waiting", comment: "A child agent waits on a person")
        return "\(entry.place) · \(child)"
    }

    /// Which sub-agent waits, by the title of the task it was given, where the card stands for its parent.
    static func childLine(_ entry: ProjectViewEntry) -> String? {
        guard entry.status != .needsYou, let child = entry.waitingChild, child.reason == .person else { return nil }
        return String(
            localized: "Sub-agent: \(child.title)", comment: "%@ is the title of the task a child agent works on")
    }

    var body: some View {
        MobileRequestCard(
            symbol: entry.iconName, kind: entry.kind, provider: entry.agent?.provider,
            title: entry.title, subtitle: subtitle, account: now.account(of: entry),
            time: entry.waitingSince.map { MobileTime.since(Date(timeIntervalSince1970: $0 / 1000)) },
            highlighted: highlighted,
            openHint: entry.kind == "chat"
                ? String(localized: "Opens the chat") : String(localized: "Opens the terminal"),
            open: open
        ) {
            if let task { TaskMark(task: task) }
        } content: {
            if let line = Self.childLine(entry) {
                Label(line, lucideIcon: "bot").font(.caption).foregroundStyle(MobileStyle.muted).lineLimit(2)
            }
            if let request {
                switch request.kind {
                case .approval(let approval): approvalBody(request, approval)
                case .questions: questionBody(request)
                }
                if entry.requests.count > 1 {
                    Text("\(entry.requests.count - 1) more requests wait")
                        .font(.caption).foregroundStyle(MobileStyle.muted)
                }
                if let problem = now.answers.problems[key] {
                    Text(problem).font(.caption).foregroundStyle(MobileStyle.statusError)
                        .accessibilityLabel("Could not send. \(problem)")
                }
                if !connected {
                    Label(String(localized: "Not connected"), lucideIcon: "wifi-off").font(.caption)
                        .foregroundStyle(MobileStyle.muted)
                }
            } else {
                MobileRequestHeadline(
                    text: entry.kind == "chat"
                        ? String(localized: "Waiting for your answer")
                        : String(localized: "Waiting for you in the terminal"))
            }
        }
    }

    /// The approval itself, with Deny, Reply where the CLI passes a reason on, and Allow.
    @ViewBuilder private func approvalBody(_ request: NowRequest, _ approval: NowRequest.Approval) -> some View {
        if let lead = request.lead {
            // The end of a path is its file name, so it is never cut.
            MobileRequestHeadline(text: lead, maxLines: approval.diff == nil ? 4 : nil)
        }
        if let reason = approval.reason {
            Text(verbatim: reason).font(.caption).foregroundStyle(MobileStyle.muted)
                .fixedSize(horizontal: false, vertical: true)
        }
        if let diff = approval.diff {
            MobileRequestCode(text: diff, diff: true, missing: approval.missing, open: open)
        } else if let command = approval.command {
            MobileRequestCode(text: command, missing: approval.missing, open: open)
        }
        if draft.wrappedValue.replying {
            replyField(String(localized: "Tell the agent what to do instead")) {
                send { await now.approve(entry, request, decision: .deny, message: draft.wrappedValue.reply) }
            }
        } else {
            let reply: (() -> Void)? = entry.repliesWithMessage ? { startReply() } : nil
            MobilePermissionActions(
                sending: sending,
                deny: { send { await now.approve(entry, request, decision: .deny) } },
                reply: reply,
                allow: { send { await now.approve(entry, request, decision: .allow) } },
                open: open
            )
            .disabled(!enabled)
        }
    }

    /// One question answered on the card: a choice goes at once, several picked go with Send, and Reply types an answer
    /// of its own. A request with more questions is answered in the chat.
    @ViewBuilder private func questionBody(_ request: NowRequest) -> some View {
        if let question = request.inlineQuestion {
            MobileRequestHeadline(text: question.text)
            if answerField && !question.multiSelect {
                HStack(alignment: .top, spacing: MobileSpacing.small) {
                    MobileFlow {
                        ForEach(question.choices, id: \.label) { choice in
                            MobileChoiceButton(label: choice.label, hint: choice.description) {
                                guard let answers = draft.wrappedValue.answer(question, choice: choice.label) else {
                                    return
                                }
                                send { await now.answer(entry, request, with: answers) }
                            }
                        }
                    }
                    Spacer(minLength: 0)
                    Button("Open", action: open).buttonStyle(.mobileCapsule)
                }
                .disabled(!enabled)
                answerRow(question, request)
            } else if draft.wrappedValue.replying || question.choices.isEmpty {
                replyField(String(localized: "Your answer")) {
                    guard let answers = draft.wrappedValue.answer(question) else { return }
                    send { await now.answer(entry, request, with: answers) }
                }
            } else {
                MobileFlow {
                    ForEach(question.choices, id: \.label) { choice in
                        MobileChoiceButton(
                            label: choice.label,
                            picked: question.multiSelect && draft.wrappedValue.selected.contains(choice.label),
                            hint: choice.description
                        ) {
                            if question.multiSelect {
                                draft.wrappedValue.toggle(choice.label)
                            } else if let answers = draft.wrappedValue.answer(question, choice: choice.label) {
                                send { await now.answer(entry, request, with: answers) }
                            }
                        }
                    }
                    Button("Other…", action: startReply).buttonStyle(.mobileCapsule)
                }
                .disabled(!enabled)
                if question.multiSelect {
                    HStack {
                        Spacer(minLength: 0)
                        MobileSendButton(title: String(localized: "Send"), sending: sending) {
                            guard let answers = draft.wrappedValue.answer(question) else { return }
                            send { await now.answer(entry, request, with: answers) }
                        }
                        .disabled(!enabled || draft.wrappedValue.answer(question) == nil)
                    }
                }
            }
        } else {
            MobileRequestHeadline(text: request.headline)
            Button("Answer in the chat", action: open).buttonStyle(.mobileCapsule)
        }
    }

    private func replyField(_ prompt: String, send: @escaping () -> Void) -> some View {
        VStack(alignment: .trailing, spacing: MobileSpacing.small) {
            TextField(prompt, text: draft.reply, axis: .vertical)
                .lineLimit(1...5).focused($replyFocused)
                .font(.subheadline).padding(.horizontal, MobileSpacing.medium).padding(.vertical, 10)
                .background(MobileStyle.subtleFill, in: RoundedRectangle(cornerRadius: MobileMetrics.tileRadius))
                .onAppear { replyFocused = true }
            HStack(spacing: MobileSpacing.small) {
                Button("Cancel") {
                    draft.wrappedValue.replying = false
                    replyFocused = false
                }
                .buttonStyle(.mobileCapsule)
                MobileSendButton(title: String(localized: "Send"), sending: sending) {
                    replyFocused = false
                    send()
                }
                .disabled(!enabled || draft.wrappedValue.reply.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            }
        }
    }

    /// An answer of one's own, sent from the keyboard or the arrow that shows once something is typed.
    private func answerRow(_ question: NowRequest.Question, _ request: NowRequest) -> some View {
        let typed = draft.wrappedValue.reply.trimmingCharacters(in: .whitespacesAndNewlines)
        let submit = {
            guard !typed.isEmpty else { return }
            replyFocused = false
            send { await now.answer(entry, request, with: [question.id: typed]) }
        }
        return HStack(spacing: MobileSpacing.small) {
            TextField(String(localized: "Your answer"), text: draft.reply)
                .focused($replyFocused)
                .submitLabel(.send)
                .onSubmit(submit)
                .font(.subheadline)
            if !typed.isEmpty {
                Button(action: submit) {
                    Image(lucide: "arrow-up", size: 16)
                        .foregroundStyle(MobileStyle.onAccent)
                        .frame(width: 28, height: 28)
                        .background(MobileStyle.accent, in: .circle)
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Send")
            }
        }
        .padding(.leading, MobileSpacing.medium)
        .padding(.trailing, 6)
        .frame(minHeight: 40)
        .background(MobileStyle.subtleFill, in: RoundedRectangle(cornerRadius: MobileMetrics.tileRadius))
        .disabled(!enabled)
    }

    private func startReply() { draft.wrappedValue.replying = true }

    private func send(_ action: @escaping @MainActor () async -> Void) {
        Task { await action() }
    }
}

/// The snooze choices with the moment each one ends, and a way to end a snooze that stands.
struct SnoozeMenu: View {
    let until: Date?
    let snooze: (Date) -> Void
    let wake: () -> Void

    var body: some View {
        Menu {
            let now = Date.now
            ForEach(SnoozeChoice.allCases) { choice in
                let date = choice.until(from: now)
                Button {
                    snooze(date)
                } label: {
                    Text(choice.title)
                    Text(SnoozeChoice.moment(date, from: now))
                }
            }
            if until != nil {
                Divider()
                Button(String(localized: "End snooze"), lucideIcon: "alarm-clock-off", action: wake)
            }
        } label: {
            Label(
                until.map { String(localized: "Snoozed until \(SnoozeChoice.moment($0, from: .now))") }
                    ?? String(localized: "Snooze"),
                lucideIcon: "alarm-clock")
        }
    }
}
