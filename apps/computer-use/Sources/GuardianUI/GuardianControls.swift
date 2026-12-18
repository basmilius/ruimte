import ComputerUseCore
import Phantom
import SwiftUI

struct GuardianButton: View {
    let title: String
    let primary: Bool
    let compact: Bool
    let action: () -> Void
    @State private var hovered = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    private var foreground: Color {
        primary ? Color(cgColor: OverlayStyle.Ink.fill) : .white
    }

    private var fill: Color {
        if primary {
            return .white.opacity(hovered ? 1 : 0.94)
        }
        return Color(red: 0.078, green: 0.078, blue: 0.094).opacity(hovered ? 0.5 : 0.38)
    }

    var body: some View {
        Button(action: action) {
            ViewThatFits(in: .horizontal) {
                HStack(spacing: 10) {
                    Text(title)
                    HStack(spacing: 3) {
                        if primary {
                            key("⏎")
                        } else {
                            key("⌥")
                            key("esc")
                        }
                    }
                    .accessibilityHidden(true)
                }
                Text(title)
            }
            .font(.system(size: compact ? 14 : 15, weight: .semibold))
            .tracking(-0.1)
            .foregroundStyle(foreground)
            .lineLimit(1)
            .padding(.leading, compact ? 14 : 20)
            .padding(.trailing, compact ? 12 : 16)
            .frame(height: compact ? 38 : 44)
            .background(fill, in: Capsule())
            .overlay(RoundedRectangle(cornerRadius: compact ? 19 : 22, style: .circular).strokeBorder(.white.opacity(primary ? 0 : 0.22)))
            .contentShape(Capsule())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(title)
        .shadow(color: .black.opacity(primary ? 0.22 : 0), radius: 24, y: 8)
        .onHover { hovered = $0 }
        .animation(reduceMotion ? nil : .easeInOut(duration: 0.2), value: hovered)
    }

    private func key(_ symbol: String) -> some View {
        Text(verbatim: symbol)
            .font(.system(size: 13, weight: .medium))
            .foregroundStyle(foreground.opacity(primary ? 0.7 : 0.85))
            .padding(.horizontal, 5)
            .frame(minWidth: 22, minHeight: 22)
            .background(foreground.opacity(primary ? 0.08 : 0.14), in: RoundedRectangle(cornerRadius: 6))
    }
}

struct GuardianActivity: View {
    let paused: Bool
    let waiting: Bool
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    private var tone: PhantomTone {
        if paused {
            return .paused
        }
        return waiting ? .needs : .working
    }

    var body: some View {
        let still = reduceMotion
        Circle()
            .fill(Color(cgColor: OverlayStyle.color(tone)))
            .frame(width: 16, height: 16)
            .shadow(color: .black.opacity(0.32), radius: 1.3, y: 0.7)
            .overlay {
                if paused {
                    HStack(spacing: 1.2) {
                        Capsule().frame(width: 2.2, height: 7)
                        Capsule().frame(width: 2.2, height: 7)
                    }
                } else if waiting {
                    Circle().frame(width: 6, height: 6)
                        .keyframeAnimator(initialValue: 1.0, repeating: !still) { dot, scale in
                            dot.scaleEffect(still ? 1 : scale)
                        } keyframes: { _ in
                            CubicKeyframe(1.15, duration: 1.4)
                            CubicKeyframe(0.8, duration: 1.4)
                        }
                } else {
                    HStack(spacing: 0.7) {
                        ForEach(0..<3) { index in
                            Circle().frame(width: 2.6, height: 2.6)
                                .keyframeAnimator(initialValue: 0.0, repeating: !still) { dot, lift in
                                    dot.offset(y: still ? 0 : -1.6 * lift)
                                        .opacity(still ? 1 : 0.75 + lift * 0.25)
                                } keyframes: { _ in
                                    LinearKeyframe(0, duration: 0.1 + Double(index) * 0.2)
                                    CubicKeyframe(1, duration: 0.6)
                                    CubicKeyframe(0, duration: 0.6)
                                    LinearKeyframe(0, duration: 0.7 - Double(index) * 0.2)
                                }
                        }
                    }
                }
            }
            .foregroundStyle(.white)
            .accessibilityHidden(true)
    }
}
