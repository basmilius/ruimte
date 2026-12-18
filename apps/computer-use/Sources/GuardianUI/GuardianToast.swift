import SwiftUI

public struct GuardianToast: View {
    private let dutch: Bool
    private let stopped: Bool

    public init(dutch: Bool, stopped: Bool) {
        self.dutch = dutch
        self.stopped = stopped
    }

    private var title: String {
        if stopped {
            return dutch ? "Sessie gestopt" : "Session stopped"
        }
        return dutch ? "Jij hebt de controle" : "You have control"
    }

    public var body: some View {
        Text(title)
            .font(.system(size: 15, weight: .semibold))
            .foregroundStyle(.white)
            .padding(.horizontal, 18)
            .frame(height: 40)
            .background(Color(red: 0.078, green: 0.078, blue: 0.094).opacity(0.78), in: Capsule())
            .overlay(Capsule().strokeBorder(.white.opacity(0.18)))
            .shadow(color: .black.opacity(0.2), radius: 24, y: 8)
            .allowsHitTesting(false)
    }
}
