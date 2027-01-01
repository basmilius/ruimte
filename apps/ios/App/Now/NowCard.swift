import RuimtePulsar
import RuimteShared
import SwiftUI

/// A session or routine run waiting on a person, as a card of its own, in Home and the Needs you sheet. A request of a
/// chat is answered on the card, one at a time; its header opens the chat, as does every card without a request it can
/// answer here.
struct NowCard: View {
    let now: NowModel
    let entry: ProjectViewEntry
    /// A question shows Open beside its choices and a field for an answer of its own under them, in place of Other…,
    /// as the Needs you sheet answers it.
    var answerField = false
    /// The card a person came for, outlined, as a notification lands on it.
    var highlighted = false
    /// The project whose icon stands before the name in place of its name, as Home shows every agent.
    var project: HomeEntryProject?
    /// Whose card it is on Home, where a sub-agent that asks stands at the agent it works for.
    var wait: HomeWait?
    /// Held by the page, since a launch that starts outlives its card.
    let followUp: LaunchFollowUp
    /// Nil for a chat of Home, which opens nowhere, so everything it asks is answered on the card.
    let open: (() -> Void)?
    @FocusState private var replyFocused: Bool

    /// The agent the card names; what is answered and opened stays `entry`.
    private var named: ProjectViewEntry { wait?.root ?? entry }
    private var request: NowRequest? { now.request(of: entry) }
    private var key: String { NowAnswers.key(entry, request) }
    private var draft: Binding<NowRequestDraft> {
        Binding(get: { now.answers.drafts[key] ?? NowRequestDraft() }, set: { now.answers.drafts[key] = $0 })
    }
    private var sending: Bool { now.answers.sending.contains(key) }
    private var connected: Bool { now.connected(entry.target.machineID) }
    private var enabled: Bool { connected && !sending }

    /// Its project, and a waiting child agent where that is what waits.
    static func subtitle(_ entry: ProjectViewEntry) -> String {
        guard entry.waitingSubagent != nil else { return entry.projectName }
        let child = String(localized: "Sub-agent waiting", comment: "A child agent waits on a person")
        return "\(entry.projectName) · \(child)"
    }

    /// Which sub-agent waits, by the title of the task it was given, where the card stands for its parent.
    static func childLine(_ entry: ProjectViewEntry) -> String? {
        entry.waitingSubagent.map { childLine(task: $0.title) }
    }

    private static func childLine(task: String) -> String {
        String(localized: "Sub-agent: \(task)", comment: "%@ is the title of the task a child agent works on")
    }

    var body: some View {
        MobileRequestCard(
            symbol: named.iconName, kind: named.kind, provider: named.agent?.provider,
            title: named.title, subtitle: Self.subtitle(entry), line: line, account: now.account(of: named),
            time: entry.waitingSince.map { MobileTime.since(Date(timeIntervalSince1970: $0 / 1000)) },
            highlighted: highlighted,
            openHint: openHint,
            open: open
        ) {
            if !named.ofHome, let task = now.task(for: named.target) { TaskMark(task: task) }
        } content: {
            if !askerFollows { asker }
            if let request {
                switch request.kind {
                case .approval(let approval): approvalBody(request, approval)
                case .questions: questionBody(request)
                }
                moreWait
                MobileRequestProblem(error: now.answers.problems[key], connected: connected, font: .caption)
            } else if case .card(let card) = now.ask(of: entry), let session = now.session(entry.target.machineID) {
                // A new identity per card, so nothing typed for one secret is ever offered to the next.
                cardBody(card, session: session).id(card.id).labelStyle(MobileButtonLabelStyle())
                moreWait
            } else if let held = entry.heldTasks, let session = now.session(entry.target.machineID) {
                HeldTasksCard(
                    held: held, chat: HeldTasksChat(session: session, chatID: entry.target.itemID),
                    connected: connected)
            } else {
                MobileRequestHeadline(
                    text: entry.isChat
                        ? String(localized: "Waiting for your answer")
                        : String(localized: "Waiting for you in the terminal"))
            }
        }
        .onChange(of: entry.asks.map(\.id), initial: true) { now.hold(entry) }
    }

    private var line: MobileRequestLine? {
        project.map { MobileRequestLine(project: $0.badge(size: HomeRowMetrics.icon), glyph: ViewGlyph(entry: named)) }
    }

    /// Whether the line of the asking sub-agent stands under a question instead of over the whole request.
    private var askerFollows: Bool {
        guard project != nil, let request else { return false }
        if case .approval = request.kind { return request.lead != nil }
        return true
    }

    @ViewBuilder private var asker: some View {
        if let line = wait?.asks.map(Self.childLine(task:)) ?? Self.childLine(entry) {
            Label(line, lucideIcon: "bot").font(.caption).foregroundStyle(MobileStyle.muted).lineLimit(2)
        }
    }

    private var openHint: String {
        switch entry.kind {
        case "chat", "design": String(localized: "Opens the chat")
        case "launch": String(localized: "Opens the launches")
        default: String(localized: "Opens the terminal")
        }
    }

    @ViewBuilder private var moreWait: some View {
        let more = entry.asks.count - 1
        if more > 0 {
            Text("\(more) more requests wait").font(.caption).foregroundStyle(MobileStyle.muted)
        }
    }

    @ViewBuilder private func cardBody(_ card: WaitingCard, session: SharedMachineSession) -> some View {
        switch card {
        case .proposal(let proposal):
            ProposalAnswerCard(
                store: session.proposals, card: proposal, client: session.rpc, connected: connected,
                followUp: followUp, docked: false)
        case .secret(let request):
            SecretAnswerCard(store: session.proposals, request: request, client: session.rpc, connected: connected)
        }
    }

    /// The approval itself, with Deny, Reply where the CLI passes a reason on, and Allow.
    @ViewBuilder private func approvalBody(_ request: NowRequest, _ approval: NowRequest.Approval) -> some View {
        if let lead = request.lead {
            // The end of a path is its file name, so it is never cut.
            MobileRequestHeadline(text: lead, maxLines: approval.diff == nil ? 4 : nil)
            if askerFollows { asker }
        }
        if let reason = approval.reason {
            Text(verbatim: reason).font(.caption).foregroundStyle(MobileStyle.muted)
                .fixedSize(horizontal: false, vertical: true)
        }
        if let diff = approval.diff {
            MobileRequestCode(text: diff, diff: true, missing: approval.missing(inChat: open != nil), open: open)
        } else if let command = approval.command {
            MobileRequestCode(text: command, missing: approval.missing(inChat: open != nil), open: open)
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
    /// of its own. A request with more questions is answered in the chat, or one after another where none opens.
    @ViewBuilder private func questionBody(_ request: NowRequest) -> some View {
        if let question = question(of: request) {
            if request.questions.count > 1 {
                Text("\(draft.wrappedValue.given.count + 1) of \(request.questions.count)")
                    .font(.caption).monospacedDigit().foregroundStyle(MobileStyle.muted)
            }
            MobileRequestHeadline(text: question.text)
            if askerFollows { asker }
            if answerField && !question.multiSelect {
                HStack(alignment: .top, spacing: MobileSpacing.small) {
                    UiFlowLayout(spacing: MobileSpacing.small) {
                        ForEach(question.choices, id: \.label) { choice in
                            MobileChoiceButton(label: choice.label, hint: choice.description) {
                                answer(request, draft.wrappedValue.answer(question, choice: choice.label))
                            }
                        }
                    }
                    Spacer(minLength: 0)
                    if let open { Button("Open", action: open).buttonStyle(.mobileCapsule) }
                }
                .disabled(!enabled)
                answerRow(question, request)
            } else if draft.wrappedValue.replying || question.choices.isEmpty {
                replyField(String(localized: "Your answer")) {
                    answer(request, draft.wrappedValue.answer(question))
                }
            } else {
                UiFlowLayout(spacing: MobileSpacing.small) {
                    ForEach(question.choices, id: \.label) { choice in
                        MobileChoiceButton(
                            label: choice.label,
                            picked: question.multiSelect && draft.wrappedValue.selected.contains(choice.label),
                            hint: choice.description
                        ) {
                            if question.multiSelect {
                                draft.wrappedValue.toggle(choice.label)
                            } else {
                                answer(request, draft.wrappedValue.answer(question, choice: choice.label))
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
                            answer(request, draft.wrappedValue.answer(question))
                        }
                        .disabled(!enabled || draft.wrappedValue.answer(question) == nil)
                    }
                }
            }
        } else {
            MobileRequestHeadline(text: request.headline)
            if askerFollows { asker }
            if let open { Button("Answer in the chat", action: open).buttonStyle(.mobileCapsule) }
        }
    }

    private func question(of request: NowRequest) -> NowRequest.Question? {
        guard open == nil else { return request.inlineQuestion }
        return request.questions.first { draft.wrappedValue.given[$0.id] == nil }
    }

    private func answer(_ request: NowRequest, _ answers: [String: String]?) {
        guard let answers, let all = draft.wrappedValue.take(answers, of: request) else { return }
        send { await now.answer(entry, request, with: all) }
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
            answer(request, [question.id: typed])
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

/// The snooze choices as menu items, each with the moment it ends.
struct SnoozeChoices: View {
    let snooze: (Date) -> Void

    var body: some View {
        let now = Date.now
        ForEach(SnoozeChoice.allCases) { choice in
            let until = choice.until(from: now)
            Button {
                snooze(until)
            } label: {
                Text(choice.title)
                Text(SnoozeChoice.moment(until, from: now))
            }
        }
    }
}

/// The snooze choices, and a way to end a snooze that stands.
struct SnoozeMenu: View {
    let until: Date?
    let snooze: (Date) -> Void
    let wake: () -> Void

    var body: some View {
        Menu {
            SnoozeChoices(snooze: snooze)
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
