import AppIntents
import RuimteShared

/// What the buttons of the Needs you widget do. The app sets the handler, since only its process reaches a machine.
@MainActor enum WaitingAnswers {
    struct Answer: Sendable {
        let machineID: String
        let chatID: String
        let requestID: String
        let allow: Bool
    }

    static var handler: (@MainActor (Answer) async -> Void)?

    static func give(_ answer: Answer) async { await handler?(answer) }
}

/// The first tap on Allow, which only asks for the second, so a stray tap on the Home Screen allows nothing.
struct AskToAllowIntent: AppIntent {
    static let title: LocalizedStringResource = "Ask before allowing"
    static let isDiscoverable = false

    /// Nil takes the question back.
    @Parameter(title: "Request") var requestID: String?

    init() {}
    init(requestID: String?) { self.requestID = requestID }

    func perform() async throws -> some IntentResult {
        NeedsYouWidgetStore.confirm(requestID)
        return .result()
    }
}

/// A `LiveActivityIntent` because the system runs one in the app's process, also from a widget.
struct AnswerWaitIntent: LiveActivityIntent {
    static let title: LocalizedStringResource = "Answer a request"
    static let isDiscoverable = false
    static let authenticationPolicy = IntentAuthenticationPolicy.requiresLocalDeviceAuthentication

    @Parameter(title: "Machine") var machineID: String
    @Parameter(title: "Chat") var chatID: String
    @Parameter(title: "Request") var requestID: String
    @Parameter(title: "Allow") var allow: Bool

    init() {}
    init(machineID: String, chatID: String, requestID: String, allow: Bool) {
        self.machineID = machineID
        self.chatID = chatID
        self.requestID = requestID
        self.allow = allow
    }

    func perform() async throws -> some IntentResult {
        await WaitingAnswers.give(
            .init(machineID: machineID, chatID: chatID, requestID: requestID, allow: allow))
        return .result()
    }
}
