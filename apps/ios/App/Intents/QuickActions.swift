import UIKit

/// The actions under the app's icon, which `project.yml` declares.
enum QuickAction: String {
    case voice = "app.ruimte.mobile.voice"
    case newChat = "app.ruimte.mobile.new-chat"
    case needsYou = "app.ruimte.mobile.needs-you"

    var place: AppDoor.Place {
        switch self {
        case .voice: .voice
        case .newChat: .newChat(nil)
        case .needsYou: .needsYou
        }
    }

    @MainActor @discardableResult static func perform(_ item: UIApplicationShortcutItem) -> Bool {
        guard let action = QuickAction(rawValue: item.type) else { return false }
        AppDoor.shared.open(action.place)
        return true
    }
}

extension NotificationAppDelegate {
    /// SwiftUI has no door for a quick action, so each window gets a delegate that takes it. The one that launched the
    /// app comes in here instead.
    @objc(application:configurationForConnectingSceneSession:options:)
    func application(
        _ application: UIApplication, configurationForConnecting session: UISceneSession,
        options: UIScene.ConnectionOptions
    ) -> UISceneConfiguration {
        if let item = options.shortcutItem { QuickAction.perform(item) }
        let configuration = UISceneConfiguration(name: nil, sessionRole: session.role)
        configuration.delegateClass = QuickActionSceneDelegate.self
        return configuration
    }
}

final class QuickActionSceneDelegate: NSObject, UIWindowSceneDelegate {
    func windowScene(_ windowScene: UIWindowScene, performActionFor item: UIApplicationShortcutItem) async -> Bool {
        QuickAction.perform(item)
    }
}
