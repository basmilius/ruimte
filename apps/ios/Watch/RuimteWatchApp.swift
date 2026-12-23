import RuimteWatchLink
import RuimteWatchModel
import SwiftUI
import UserNotifications

@main
struct RuimteWatchApp: App {
    /// The notification center holds its delegate weakly.
    private static let notifications = WatchNotifications()

    @State private var phone: PhoneLink
    @State private var model: WatchModel
    @State private var navigation = WatchNavigation()

    init() {
        let phone = PhoneLink()
        _phone = State(initialValue: phone)
        #if DEBUG
            let log: WatchTimingLog? = WatchTimingLog()
            if let sample = WatchSample.requested {
                let navigation = WatchNavigation()
                _model = State(initialValue: sample.model())
                navigation.path = sample.path
                _navigation = State(initialValue: navigation)
                phone.skip()
                return
            }
        #else
            let log: WatchTimingLog? = nil
        #endif
        let model = WatchModel(channel: phone, store: SnapshotFile(), log: log)
        _model = State(initialValue: model)
        phone.connect(model)
        Self.notifications.model = model
        UNUserNotificationCenter.current().delegate = Self.notifications
    }

    var body: some Scene {
        WindowGroup {
            WatchRoot(ready: phone.ready)
                .environment(model)
                .environment(navigation)
        }
    }
}

enum WatchRoute: Hashable {
    case list
    case request(String)
    /// What VoiceOver and AssistiveTouch get in place of the hold.
    case confirm(String)
    case reply(WatchTarget)
    case compose(WatchTarget, String)
    #if DEBUG
        case timings
    #endif
    #if VOICE_RTC
        case voiceProbe
    #endif
}

/// Where words go: the question of a request, or a chat.
enum WatchTarget: Hashable {
    case question(id: String, title: String)
    case chat(machineID: String, chatID: String, title: String, provider: String?)

    var title: String {
        switch self {
        case .question(_, let title), .chat(_, _, let title, _): title
        }
    }

    init(_ agent: WatchAgent, chatID: String) {
        self = .chat(machineID: agent.machineID, chatID: chatID, title: agent.title, provider: agent.provider)
    }

    var agent: WatchAgent? {
        guard case .chat(let machineID, let chatID, let title, let provider) = self else { return nil }
        return WatchAgent(
            machineID: machineID, nodeID: chatID, title: title, project: "", provider: provider, chatID: chatID)
    }
}

@MainActor @Observable
final class WatchNavigation {
    enum Page: Hashable {
        case request(String)
        case nothing
        case working
        case finished
    }

    var path: [WatchRoute] = []
    var page: Page?

    func home() { path = [] }
}
