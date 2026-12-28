import AppIntents
import SwiftUI
import WidgetKit

/// For Control Center, the Lock Screen and the Action button. A control takes a system symbol only.
struct RuimteControls: WidgetBundle {
    var body: some Widget {
        VoiceControl()
        NewChatControl()
        NeedsYouControl()
    }
}

struct VoiceControl: ControlWidget {
    var body: some ControlWidgetConfiguration {
        StaticControlConfiguration(kind: "app.ruimte.control.voice") {
            ControlWidgetButton(action: StartVoiceIntent()) { Label("Voice", systemImage: "mic") }
        }
        .displayName("Voice")
        .description("Start a conversation with Voice.")
    }
}

struct NewChatControl: ControlWidget {
    var body: some ControlWidgetConfiguration {
        StaticControlConfiguration(kind: "app.ruimte.control.new-chat") {
            ControlWidgetButton(action: NewChatIntent()) { Label("New Chat", systemImage: "plus.message") }
        }
        .displayName("New Chat")
        .description("Start a chat.")
    }
}

struct NeedsYouControl: ControlWidget {
    var body: some ControlWidgetConfiguration {
        StaticControlConfiguration(kind: "app.ruimte.control.needs-you") {
            ControlWidgetButton(action: OpenNeedsYouIntent()) { Label("Needs You", systemImage: "bell.badge") }
        }
        .displayName("Needs You")
        .description("See the agents that wait for you.")
    }
}
