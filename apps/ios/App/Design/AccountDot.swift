import RuimteShared
import SwiftUI

/// The dot an account of a CLI wears, in its node accent. An account without one takes the app's accent.
struct AccountDot: View {
    let color: String?

    var body: some View {
        Circle()
            .fill(RuimteColors.nodeAccent(color) ?? MobileStyle.accent)
            .frame(width: 8, height: 8)
            .accessibilityHidden(true)
    }
}
