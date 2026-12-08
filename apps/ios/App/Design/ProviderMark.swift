import RuimteShared
import SwiftUI

/// A CLI's mark, always in the color of the account it runs on: the account's own accent, or for an account without
/// one the CLI's color, as the composer's model pill tints it. A CLI without a mark here gets the generic agent icon.
struct ProviderMark: View {
    let provider: String
    /// The account's accent id, nil for an account without one.
    var accountColor: String?
    var size: CGFloat = 18
    /// The account's color where it is known already as a color, as a chat's model pill has it.
    var tint: Color?

    var body: some View {
        Group {
            if let asset = Self.assets[provider] {
                Image(asset).renderingMode(.template).resizable().scaledToFit()
            } else {
                Image(lucide: "bot", size: size)
            }
        }
        .frame(width: size, height: size)
        .foregroundStyle(tint ?? Self.tint(provider: provider, accountColor: accountColor))
        .accessibilityLabel(AgentDirectory.shared.name(provider))
    }

    static func tint(provider: String, accountColor: String?) -> Color {
        RuimteColors.nodeAccent(accountColor) ?? brand(provider)
    }

    static func brand(_ provider: String) -> Color {
        switch provider {
        case "claude": MobileStyle.chartClaude
        case "anthropic-claude-api": MobileStyle.chartClaudeApi
        case "codex": MobileStyle.chartCodex
        case "copilot": MobileStyle.chartCopilot
        case "nanogpt": MobileStyle.chartNanogpt
        case "grok": MobileStyle.chartGrok
        case "antigravity": MobileStyle.chartAntigravity
        default: MobileStyle.muted
        }
    }

    // The Claude API's mark keeps its even-odd holes in its SVG, so the label shows through.
    private static let assets = [
        "claude": "ClaudeMark",
        "anthropic-claude-api": "ClaudeApiMark",
        "codex": "CodexMark",
        "copilot": "CopilotMark",
        "grok": "GrokMark",
        "antigravity": "AntigravityMark",
        "nanogpt": "NanoGPTMark",
    ]
}
