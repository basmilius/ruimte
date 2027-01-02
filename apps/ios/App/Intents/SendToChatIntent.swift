import AppIntents
import RuimteShared
import UIKit

struct SendToChatIntent: AppIntent {
    static let title: LocalizedStringResource = "Send to Chat"
    static let description = IntentDescription("Sends a message to a chat without opening Ruimte.")
    static let supportedModes: IntentModes = .background
    static let authenticationPolicy = IntentAuthenticationPolicy.requiresLocalDeviceAuthentication

    @Parameter(title: "Message", inputOptions: String.IntentInputOptions(multiline: true))
    var message: String

    @Parameter(title: "Chat")
    var chat: ChatEntity

    static var parameterSummary: some ParameterSummary { Summary("Send \(\.$message) to \(\.$chat)") }

    @MainActor func perform() async throws -> some IntentResult & ProvidesDialog {
        let text = message.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else { throw $message.needsValueError("What do you want to send?") }
        guard text.utf16.count <= MessageLimits.characters else { throw SendToChatError.tooLong }
        let background = UIApplication.shared.beginBackgroundTask(withName: "Ruimte send to chat")
        defer { if background != .invalid { UIApplication.shared.endBackgroundTask(background) } }
        let outcome = await ChatSender(runtime: NotificationAppDelegate.runtime).send(
            text, machineID: chat.machineID, chatID: chat.chatID, id: "shortcut-" + UUID().uuidString)
        switch outcome {
        case .sent: return .result(dialog: "Sent to \(chat.title).")
        case .drafted(let uncertain): throw uncertain ? SendToChatError.uncertain : SendToChatError.drafted
        case .lost: throw SendToChatError.lost
        }
    }
}

enum SendToChatError: Error, CustomLocalizedStringResourceConvertible {
    case tooLong
    case drafted
    case uncertain
    case lost

    var localizedStringResource: LocalizedStringResource {
        switch self {
        case .tooLong: "Messages can contain at most 120,000 characters."
        case .drafted: "Your message was not sent. It is a draft in the chat."
        case .uncertain: "Your message may not have arrived. It is a draft in the chat."
        case .lost: "Your message was not sent."
        }
    }
}
