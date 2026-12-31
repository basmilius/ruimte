import Foundation
import Observation
import RuimtePulsar
import SwiftUI

/// The last question of Home and what became of it.
struct HomeExchange: Equatable {
    /// The message that asked it.
    let id: String
    let question: String
    /// The person asked something before it in the same chat.
    let follows: Bool
    let answered: Bool
    /// The turn ended on an error, or on nothing after one.
    let failed: Bool
    /// The words are more than the start of a change of the page, so they may show while the turn runs.
    let tells: Bool
    /// The agent wrote the page, and its words only say so.
    let changesPage: Bool
    /// It placed cards and wrote none, which the machine may have taken back when the turn ended.
    let onlyPlaced: Bool

    /// A reply to a change says that it is done in a sentence or two; a longer one answers something as well.
    private static let shortReply = 280
    /// An agent often says what it is about to do before it writes the page.
    private static let opening = 140

    /// Nil for a chat nobody asked anything.
    init?(items: [ChatItem]) {
        var answer: ChatAssistantItem?
        var failed = false
        var wrote: Bool?
        var filled = false
        var asked: ChatUserItem?
        var follows = false
        for item in items.reversed() {
            switch item {
            case .user(let message):
                if asked == nil { asked = message } else { follows = true }
            case .assistant(let said)
            where asked == nil && answer == nil && said.parentToolUseId.present == nil
                && said.text.contains { !$0.isWhitespace }:
                answer = said
            // Words that came after an error say that the agent went on.
            case .note(let note) where asked == nil && answer == nil && note.level == .error: failed = true
            // A card whose last write was refused says again what it said before, so the words tell what went wrong.
            case .tool(let tool) where asked == nil && Self.writesPage(tool.name):
                if wrote == nil { wrote = tool.state != .error }
                if tool.state != .error && !tool.name.hasSuffix("home_layout") { filled = true }
            default: break
            }
            if follows { break }
        }
        guard let asked else { return nil }
        id = asked.id
        question = asked.text.trimmingCharacters(in: .whitespacesAndNewlines)
        self.follows = follows
        answered = answer != nil
        self.failed = failed
        let blocks = answer?.ui?.isEmpty == false
        let length = answer?.text.utf8.count ?? 0
        tells = blocks || length > Self.opening
        changesPage = wrote == true && !blocks && length <= Self.shortReply
        onlyPlaced = !filled
    }

    /// How the id of every message that has this answer kept starts. The slash ends the id of the exchange, which may be
    /// the start of another one.
    private var keepMark: String { "home-keep-\(id)/" }

    /// The id for one message that has this answer kept. Each has its own, since the machine sends nothing for an id it
    /// answered before, also when that message was taken out of the queue.
    func newKeepID() -> String { keepMark + UUID().uuidString }

    /// Whether the message that has this answer kept is still in the queue of the chat.
    func keepWaits(in queue: [ChatInfoQueueItem]?) -> Bool {
        queue?.contains { $0.requestId?.hasPrefix(keepMark) == true } == true
    }

    /// Every CLI puts the server in front of the name of a tool in a way of its own.
    private static func writesPage(_ name: String) -> Bool {
        name.range(of: "(^|[^a-z])home_(layout|fill|card)$", options: .regularExpression) != nil
    }
}

/// What the chat of the last question says of it.
struct HomeReading: Equatable {
    let exchange: HomeExchange?
    let working: Bool
    let keepWaits: Bool
    /// The chat is read again as Home comes back, and what stood there stays until it was.
    let unread: Bool
    /// The machine answered the attach on this link, so the turn and the queue are those of now.
    let attached: Bool

    @MainActor init(_ model: ChatModel) {
        exchange = HomeExchange(items: model.items)
        working = model.working
        keepWaits = exchange?.keepWaits(in: model.info?.queue) == true
        unread = exchange == nil && model.info == nil
        // Only `loading` is observed, and it changes along with every attach.
        attached = !model.loading && model.isAttached
    }

    /// Whether `answer` is still the last one, with nothing on its way after it.
    func keeps(_ answer: HomeExchange) -> Bool {
        attached && !working && !keepWaits && exchange?.id == answer.id
    }
}

/// How the last question of Home stands: a line while nobody knows whether an answer or a change comes, the answer
/// over or beside the page, a line with the question once it was put away, or a line that says the page changed.
enum HomeAnswerView {
    case none, working, open, folded, updated
}

@MainActor @Observable
final class HomeAnswer {
    private enum Put: Equatable { case open, folded, closed }

    private(set) var exchange: HomeExchange?
    private(set) var working = false
    /// The machine took the message that has this answer kept and did not start on it yet.
    private(set) var keepWaits = false
    /// The chat was read on this link. What is shown may be from before, without the turn or the queue of now.
    private(set) var attached = false
    private var put: (id: String, how: Put)?
    /// The question that ran while Home showed, so its end is news.
    private var followed: String?
    @ObservationIgnored private let defaults: UserDefaults
    @ObservationIgnored private let key: String

    init(machineID: String, defaults: UserDefaults = .standard) {
        self.defaults = defaults
        key = "ruimte.ios.home.closedAnswer.\(machineID)"
        put = defaults.string(forKey: key).map { ($0, .closed) }
    }

    var view: HomeAnswerView {
        guard let exchange else { return .none }
        let put = put?.id == exchange.id ? put?.how : nil
        let news = followed == exchange.id
        if put == .open { return .open }
        if put == .closed { return working ? .working : .none }
        if exchange.changesPage && !exchange.failed && (working || !exchange.onlyPlaced) {
            return working ? .working : news ? .updated : .none
        }
        // One that follows on an answer waits where that one stood.
        if working && !exchange.follows && !exchange.failed && !exchange.tells { return .working }
        if !working && !exchange.answered && !exchange.failed { return .none }
        return put == nil && news ? .open : .folded
    }

    var opens: Bool { view == .open }

    func see(_ exchange: HomeExchange?, working: Bool, keepWaits: Bool = false) {
        if working, let id = exchange?.id, followed != id { followed = id }
        if self.exchange != exchange { self.exchange = exchange }
        if self.working != working { self.working = working }
        if self.keepWaits != keepWaits { self.keepWaits = keepWaits }
    }

    func see(_ reading: HomeReading) {
        if attached != reading.attached { attached = reading.attached }
        if !reading.unread { see(reading.exchange, working: reading.working, keepWaits: reading.keepWaits) }
    }

    func open() { set(.open) }

    func fold() { set(.folded) }

    /// Only the last question of a machine has an answer here, so one id is all a restart has to know.
    func close() {
        set(.closed)
        defaults.set(exchange?.id, forKey: key)
    }

    /// An answer that comes while the person is elsewhere waits for them as a line.
    func leave() { if !opens && put?.id != exchange?.id { fold() } }

    private func set(_ how: Put) { if let exchange { put = (exchange.id, how) } }
}

extension ChatModel {
    /// A long answer fills the page a chat opens with, and its question is in one before it.
    var missesQuestion: Bool {
        connected && !loading && history.cursor != nil && !items.contains { $0.userItem != nil }
    }

    func loadQuestion() async {
        while missesQuestion, !Task.isCancelled, await loadOlderNow() {}
    }
}

/// Follows the chat of the last question. In a view of its own, since its items change with every word.
struct HomeAnswerReader: View {
    let model: ChatModel
    let answer: HomeAnswer

    var body: some View {
        Color.clear
            .onChange(of: HomeReading(model), initial: true) { _, reading in answer.see(reading) }
            .task(id: model.missesQuestion) { await model.loadQuestion() }
            .task(id: answer.view) {
                guard answer.view == .updated else { return }
                try? await Task.sleep(for: .seconds(6))
                if !Task.isCancelled { answer.close() }
            }
            .accessibilityHidden(true)
    }
}

/// What a line about the last question says, over the prompt box or in the tab bar.
struct HomeAnswerWords: View {
    let view: HomeAnswerView

    var body: some View {
        HStack(spacing: MobileSpacing.small) {
            if view == .updated {
                Image(lucide: "check", size: 15).foregroundStyle(MobileStyle.accent)
                Text("Home is updated")
            } else {
                MobileStateMark(tone: .working)
                Text("Working…").foregroundStyle(MobileStyle.muted)
            }
        }
        .font(.subheadline).lineLimit(1)
        .accessibilityElement(children: .combine)
    }
}

struct HomeStopButton: View {
    let store: HomeStore

    var body: some View {
        Button {
            Task { await store.stopAnswer() }
        } label: {
            Image(lucide: "square", size: 14)
        }
        .buttonStyle(.mobileIcon)
        .accessibilityLabel("Stop")
    }
}

/// The line over the prompt box, while the answer itself is away.
struct HomeAnswerLine: View {
    let store: HomeStore
    /// The tab bar says already that the agent works or that the page changed.
    let inTabBar: Bool
    @Environment(\.movedOn) private var movedOn

    private var answer: HomeAnswer { store.kept.answer }

    var body: some View {
        switch answer.view {
        case .none, .open: EmptyView()
        case .working, .updated:
            if !inTabBar {
                line {
                    HomeAnswerWords(view: answer.view).frame(maxWidth: .infinity, alignment: .leading)
                    if answer.view == .working { HomeStopButton(store: store) }
                }
            }
        case .folded:
            line {
                Button {
                    movedOn()
                    answer.open()
                } label: {
                    HStack(spacing: MobileSpacing.small) {
                        if answer.working { MobileStateMark(tone: .working) }
                        Text(verbatim: answer.exchange?.question ?? "").font(.subheadline).lineLimit(1)
                    }
                    .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityHint("Opens the answer")
                Button {
                    answer.close()
                } label: {
                    Image(lucide: "x", size: 14)
                }
                .buttonStyle(.mobileIcon)
                .accessibilityLabel("Dismiss")
            }
        }
    }

    private func line(@ViewBuilder content: () -> some View) -> some View {
        HStack(spacing: 0, content: content)
            .frame(minHeight: 44)
            .padding(.leading, 18).padding(.trailing, 2)
            .glassEffect(.regular, in: .rect(cornerRadius: 22))
            .padding(.bottom, MobileSpacing.small)
            .accessibilityElement(children: .contain)
            .accessibilityIdentifier("home.answer")
    }
}
