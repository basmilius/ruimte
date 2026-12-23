import RuimteTransport
@preconcurrency import UserNotifications

/// The buttons under a notification, per category.
enum NotificationActions {
    static func categories() -> Set<UNNotificationCategory> {
        let open = UNNotificationAction(
            identifier: NotificationCategory.open, title: String(localized: "Open in Ruimte"), options: [.foreground],
            icon: UNNotificationActionIcon(systemImageName: "arrow.up.right"))
        let deny = decision(.deny, String(localized: "Deny"), "xmark")
        let allow = decision(.allow, String(localized: "Allow"), "checkmark")
        let always = decision(.allowAlways, String(localized: "Always allow"), "checkmark.circle")
        let reply = UNTextInputNotificationAction(
            identifier: NotificationCategory.reply, title: String(localized: "Reply"),
            options: [.authenticationRequired],
            icon: UNNotificationActionIcon(systemImageName: "arrowshape.turn.up.left"),
            textInputButtonTitle: String(localized: "Send"), textInputPlaceholder: String(localized: "Message"))
        // Double Tap on an Apple Watch runs the first action that is not destructive, and the watch leaves out one that
        // opens the app. So Deny stands before Allow and is not marked destructive, or the gesture would allow.
        return [
            category(NotificationCategory.approval, [open, deny, allow]),
            category(NotificationCategory.approvalRemember, [open, deny, allow, always]),
            category(NotificationCategory.turn, [reply]),
        ]
    }

    private static func category(_ identifier: String, _ actions: [UNNotificationAction]) -> UNNotificationCategory {
        UNNotificationCategory(identifier: identifier, actions: actions, intentIdentifiers: [])
    }

    private static func decision(
        _ decision: NotificationDecision, _ title: String, _ symbol: String
    ) -> UNNotificationAction {
        UNNotificationAction(
            identifier: decision.actionIdentifier, title: title, options: [.authenticationRequired],
            icon: UNNotificationActionIcon(systemImageName: symbol))
    }
}
