import RuimteWatchLink
import RuimteWatchModel
import SwiftUI

/// The end of a chat, and words for it, dictated or typed. None is sent before it was read back.
struct ReplyPage: View {
    let target: WatchTarget
    @State private var reading: WatchModel.ChatReading?
    @Environment(WatchModel.self) private var model
    @Environment(WatchNavigation.self) private var navigation

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 4) {
                AgentLine(provider: target.agent?.provider, title: target.title).padding(.horizontal, 9)
                if model.stale {
                    StaleBanner().padding(.horizontal, 9)
                } else {
                    if let agent = target.agent { ChatEnd(agent: agent, reading: reading) { read() } }
                    SpeakRow(title: "Dictate", line: "Or type") { compose($0) }
                }
            }
            .padding(.horizontal, 3)
        }
        .navigationTitle("Chat")
        .task(id: model.phone == .reachable) {
            if model.phone == .reachable, reading == nil { await load() }
        }
    }

    private func read() {
        reading = nil
        Task { await load() }
    }

    private func load() async {
        guard let agent = target.agent else { return }
        let read = await model.readChat(agent)
        if !Task.isCancelled { reading = read }
    }

    private func compose(_ text: String) {
        model.dismissExchange()
        navigation.path.append(.compose(target, text))
    }
}

/// What the person asked last and what the agent said to it.
private struct ChatEnd: View {
    let agent: WatchAgent
    let reading: WatchModel.ChatReading?
    let retry: () -> Void
    @Environment(WatchModel.self) private var model

    private var showing: WatchExchange.State? {
        guard let exchange = model.exchange, exchange.act == .show, case .chat(let shown) = exchange.subject,
            shown.id == agent.id
        else { return nil }
        return exchange.state
    }

    var body: some View {
        switch reading {
        case nil: BusyBar(title: "Loading").padding(.vertical, 4)
        case .chat(let chat): content(chat)
        case .oldPhone:
            Text("Update Ruimte on your iPhone first.").font(.callout).padding(.horizontal, 9).padding(.vertical, 4)
        case .failed:
            Text("The chat did not load.").font(.callout).padding(.horizontal, 9).padding(.top, 4)
            Button(action: retry) { IconLabel("Try again", icon: "rotate-cw") }
                .buttonStyle(.watch()).padding(.bottom, 4)
        }
    }

    @ViewBuilder private func content(_ chat: WatchChat) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            if let asked = chat.asked {
                Text(Self.styled(asked)).font(.caption).foregroundStyle(WatchStyle.muted).lineLimit(3)
                    .accessibilityLabel(Text("You: \(asked)"))
            }
            if let answered = chat.answered {
                Text(Self.styled(answered)).font(.body).fixedSize(horizontal: false, vertical: true)
            }
            if chat.running {
                HStack(spacing: 6) {
                    Spinner(size: 14).foregroundStyle(WatchStyle.running)
                    Text("Working").font(.caption).foregroundStyle(WatchStyle.muted)
                }
                .accessibilityElement(children: .combine)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, 9).padding(.vertical, 4)
        if chat.shortened {
            switch showing {
            case .done: hint("Continue on your iPhone.")
            case .sending: BusyBar(title: "Sending").padding(.bottom, 4)
            case .failed, .unconfirmed:
                hint("Your iPhone did not answer.")
                showButton
            default: showButton
            }
        }
    }

    private func hint(_ text: LocalizedStringKey) -> some View {
        Text(text).font(.caption).foregroundStyle(WatchStyle.muted).padding(.horizontal, 9).padding(.bottom, 4)
    }

    private var showButton: some View {
        Button {
            Task { await model.show(agent) }
        } label: {
            IconLabel("Show on iPhone", icon: "smartphone")
        }
        .buttonStyle(.watch()).padding(.bottom, 4)
    }

    /// A link leads nowhere on a watch, so only its words stay.
    private static func styled(_ markdown: String) -> AttributedString {
        let options = AttributedString.MarkdownParsingOptions(interpretedSyntax: .inlineOnlyPreservingWhitespace)
        guard var text = try? AttributedString(markdown: markdown, options: options) else {
            return AttributedString(markdown)
        }
        text.link = nil
        return text
    }
}

/// The words once more, with Send.
struct ComposePage: View {
    let target: WatchTarget
    @State private var text: String
    @Environment(WatchModel.self) private var model
    @Environment(WatchNavigation.self) private var navigation

    init(target: WatchTarget, text: String) {
        self.target = target
        _text = State(initialValue: text)
    }

    /// Only the exchange of this page: a chat's, since an answer to a question ends on the page of its request.
    private var state: WatchExchange.State? {
        guard let exchange = model.exchange, exchange.act == .reply, case .chat(let agent) = exchange.subject,
            agent.id == target.agent?.id
        else { return nil }
        return exchange.state
    }

    /// The question these words answer while it cannot be answered, which would drop them on a Send.
    private var closed: WatchRequest? {
        guard case .question(let id, _) = target, let request = model.request(id), !model.canAnswer(request) else {
            return nil
        }
        return request
    }

    var body: some View {
        Group {
            switch state {
            case .done:
                MessagePage(
                    icon: "circle-check", tint: WatchStyle.done, title: "Sent", text: "The agent has your message.",
                    glow: .done)
            case .unconfirmed, .settling: UnconfirmedPage()
            default: draft
            }
        }
        .toolbarVisibility(state == .done ? .hidden : .automatic, for: .navigationBar)
        .task(id: state == .done) {
            guard state == .done else { return }
            do { try await Task.sleep(for: .seconds(1.8)) } catch { return }
            model.dismissExchange()
            navigation.home()
        }
    }

    private var draft: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 4) {
                if case .failed(let failure) = state {
                    Text("Not sent").font(.headline).foregroundStyle(WatchStyle.errorText)
                    Text(failure.text).font(.callout)
                }
                Text(verbatim: text).font(.title3.weight(.semibold))
                Text("Goes to \(target.title).").font(.caption2).foregroundStyle(WatchStyle.muted)
            }
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, WatchStyle.margin)
        }
        .bottomBar {
            if model.phone != .reachable {
                RetryButton()
            } else if state == .sending {
                BusyBar(title: "Sending")
            } else if let closed {
                RetryButton(machineID: closed.machineID)
            } else {
                TextFieldLink(prompt: Text("Dictate")) {
                    WatchIcon(name: "mic", size: 19)
                } onSubmit: {
                    text = $0
                }
                .buttonStyle(.watch(.round))
                .accessibilityLabel(Text("Say it again"))
                Button("Send", action: send).buttonStyle(.watch(.blue)).handGestureShortcut(.primaryAction)
            }
        }
        .containerBackground(.black, for: .navigation)
        .navigationTitle(target.agent == nil ? "Answer" : "Reply")
    }

    private func send() {
        switch target {
        case .question(let id, _):
            guard let request = model.request(id) else {
                navigation.path = [.request(id)]
                return
            }
            navigation.path = [.request(id)]
            Task { await model.answer(text, to: request) }
        case .chat:
            guard let agent = target.agent else { return }
            Task { await model.reply(text, to: agent) }
        }
    }
}
