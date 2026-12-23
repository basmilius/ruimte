/// What the app and the Notification Service extension both read or write on a notification. Each target compiles its
/// own copy, so a key written by one is the key the other looks for.
enum NotificationKeys {
    /// The sealed envelope the daemon's push carries.
    static let envelope = "ruimte"
    /// The node a notification belongs to, written once the extension opened the envelope.
    static let seenKey = "ruimte.seenKey"
    static let issuedAt = "ruimte.issuedAt"
    /// Where a tap on a notification the app posted itself leads.
    static let route = "ruimte.route"
}

enum NotificationCategory {
    static let approval = "ruimte.approval"
    static let approvalRemember = "ruimte.approval.remember"
    /// A finished turn of a chat, which takes a reply. A terminal's has no category, since only a person types there.
    static let turn = "ruimte.turn"
    /// The action that opens the app on the request, as a tap on the notification does.
    static let open = "ruimte.open"
    static let reply = "ruimte.reply"
}
