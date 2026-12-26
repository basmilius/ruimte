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
    case reply(WatchAgent)
    case compose(WatchTarget, String)
    #if DEBUG
        case timings
    #endif
}

/// Where words go: the question of a request, or a chat.
enum WatchTarget: Hashable {
    case question(id: String, title: String)
    case chat(WatchAgent)

    var title: String {
        switch self {
        case .question(_, let title): title
        case .chat(let agent): agent.title
        }
    }

    var agent: WatchAgent? {
        guard case .chat(let agent) = self else { return nil }
        return agent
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
