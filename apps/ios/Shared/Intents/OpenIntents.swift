import AppIntents

// The widget extension compiles these for its controls and never runs them: an intent that opens the app runs there.

struct StartVoiceIntent: AppIntent {
    static let title: LocalizedStringResource = "Start Voice"
    static let description = IntentDescription("Opens Ruimte and starts a conversation with Voice.")
    static let supportedModes: IntentModes = .foreground

    func perform() async throws -> some IntentResult {
        await AppDoor.shared.open(.voice)
        return .result()
    }
}

struct NewChatIntent: AppIntent {
    static let title: LocalizedStringResource = "New Chat"
    static let description = IntentDescription("Opens Ruimte to start a chat.")
    static let supportedModes: IntentModes = .foreground

    @Parameter(title: "Project")
    var project: ProjectEntity?

    static var parameterSummary: some ParameterSummary {
        When(\.$project, .hasAnyValue) {
            Summary("Start a chat in \(\.$project)")
        } otherwise: {
            Summary("Start a chat") { \.$project }
        }
    }

    func perform() async throws -> some IntentResult {
        await AppDoor.shared.open(.newChat(project))
        return .result()
    }
}

struct OpenNeedsYouIntent: AppIntent {
    static let title: LocalizedStringResource = "Open Needs You"
    static let description = IntentDescription("Opens Ruimte on the agents that wait for you.")
    static let supportedModes: IntentModes = .foreground

    func perform() async throws -> some IntentResult {
        await AppDoor.shared.open(.needsYou)
        return .result()
    }
}

struct OpenProjectIntent: AppIntent {
    static let title: LocalizedStringResource = "Open Project"
    static let description = IntentDescription("Opens a project in Ruimte.")
    static let supportedModes: IntentModes = .foreground

    @Parameter(title: "Project")
    var project: ProjectEntity

    static var parameterSummary: some ParameterSummary { Summary("Open \(\.$project)") }

    func perform() async throws -> some IntentResult {
        await AppDoor.shared.open(.project(project))
        return .result()
    }
}
