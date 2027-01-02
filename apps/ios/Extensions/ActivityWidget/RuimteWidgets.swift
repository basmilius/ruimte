import RuimteShared
import SwiftUI
import WidgetKit

@main struct RuimteWidgets: WidgetBundle {
    init() {
        // The system asks for the widgets right after this, so the style has to be in place by then.
        _ = GlassWidgets.isAvailable
    }

    var body: some Widget {
        RuimteActivityWidget()
        VoiceActivityWidget()
        UsageWidget()
        ClaudeUsageWidget()
        CodexUsageWidget()
        NeedsYouCountWidget()
        NeedsYouListWidget()
        ProjectWidget()
        RuimteControls().body
    }
}
