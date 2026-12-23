import RuimteWatchLink
import RuimteWatchModel
import SwiftUI

/// Words for a chat: dictated, typed or one of three short ones. None is sent before it was read back.
struct ReplyPage: View {
    let target: WatchTarget
    @Environment(WatchModel.self) private var model
    @Environment(WatchNavigation.self) private var navigation

    private var phrases: [String] {
        [String(localized: "Go ahead"), String(localized: "Run the tests"), String(localized: "Stop and explain")]
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 4) {
                AgentLine(provider: target.agent?.provider, title: target.title).padding(.horizontal, 9)
                if model.stale {
                    StaleBanner().padding(.horizontal, 9)
                } else {
                    SpeakRow(title: "Dictate", line: "Or type") { compose($0) }
                    ForEach(phrases, id: \.self) { phrase in ChoiceRow(title: phrase) { compose(phrase) } }
                }
            }
            .padding(.horizontal, 3)
        }
        .navigationTitle("Reply")
    }

    private func compose(_ text: String) {
        model.dismissExchange()
        navigation.path.append(.compose(target, text))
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
        guard let exchange = model.exchange, case .chat(let agent) = exchange.subject,
            agent.id == target.agent?.id
        else { return nil }
        return exchange.state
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
