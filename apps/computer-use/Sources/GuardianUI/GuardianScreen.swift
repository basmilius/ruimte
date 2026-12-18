import Accessibility
import AppKit
import SwiftUI

public struct GuardianScreen: View {
    private let screen: NSScreen?
    private let dutch: Bool
    private let step: String
    private let elapsed: String
    private let paused: Bool
    private let waiting: Bool
    private let fullScreen: Bool
    private let takeOver: () -> Void
    private let stop: () -> Void
    private let togglePause: () -> Void

    public init(
        screen: NSScreen?, dutch: Bool, step: String, elapsed: String,
        paused: Bool, waiting: Bool, fullScreen: Bool,
        takeOver: @escaping () -> Void, stop: @escaping () -> Void, togglePause: @escaping () -> Void
    ) {
        self.screen = screen
        self.dutch = dutch
        self.step = step
        self.elapsed = elapsed
        self.paused = paused
        self.waiting = waiting
        self.fullScreen = fullScreen
        self.takeOver = takeOver
        self.stop = stop
        self.togglePause = togglePause
    }

    private var activity: String {
        if paused {
            return dutch ? "Gepauzeerd" : "Paused"
        }
        if !step.isEmpty {
            return step
        }
        if waiting {
            return dutch ? "Wacht op jou" : "Needs you"
        }
        return dutch ? "Bedenkt de volgende stap" : "Deciding what to do next"
    }

    private var pauseAction: String {
        if paused {
            return dutch ? "Hervat met ⌥ Spatie" : "Resume with ⌥ Space"
        }
        return dutch ? "Pauzeer met ⌥ Spatie" : "Pause with ⌥ Space"
    }

    public var body: some View {
        GeometryReader { bounds in
            let compact = !fullScreen || bounds.size.height < 500 || bounds.size.width < 630
            let inset = fullScreen ? screen?.safeAreaInsets.top ?? 0 : 0
            let shift: CGFloat = compact ? 46 : 36
            ZStack(alignment: .bottom) {
                GuardianWallpaper(screen: screen, shift: shift)
                header(compact: compact, short: bounds.size.height - 2 * inset < 230)
                    .padding(.horizontal, compact ? 16 : 32)
                    .padding(.top, inset)
                    .padding(.bottom, 2 * shift + inset)
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                HStack(spacing: 12) {
                    GuardianButton(title: dutch ? "Overnemen" : "Take over", primary: true, compact: compact, action: takeOver)
                    GuardianButton(title: dutch ? "Sessie stoppen" : "Stop session", primary: false, compact: compact, action: stop)
                }
                .padding(.horizontal, 12)
                .padding(.bottom, compact ? 50 : 72)
                unlocked
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(compact ? 12 : 24)
            }
        }
        .foregroundStyle(.white)
        .clipped()
        .onChange(of: activity, initial: true) {
            // VoiceOver should hear each new step once, even with multiple panels.
            if fullScreen, screen == NSScreen.screens.first {
                AccessibilityNotification.Announcement(activity).post()
            }
        }
    }

    private func header(compact: Bool, short: Bool) -> some View {
        let iconSize: CGFloat = compact ? 52 : 88
        return VStack(spacing: 0) {
            if !short {
                Image(nsImage: NSApp.applicationIconImage)
                    .resizable()
                    .frame(width: iconSize, height: iconSize)
                    .shadow(color: .black.opacity(0.35), radius: 32, y: 12)
                    .padding(.bottom, compact ? 10 : 28)
                    .accessibilityHidden(true)
            }
            Text(dutch ? "Ruimte gebruikt je Mac" : "Ruimte is using your Mac")
                .font(.system(size: compact ? 26 : 40, weight: .semibold))
                .tracking(-0.4)
                .lineLimit(1)
                .minimumScaleFactor(0.7)
                .frame(height: compact ? 32 : 48)
                .shadow(color: .black.opacity(0.25), radius: 12, y: 1)
                .accessibilityAddTraits(.isHeader)
            Button(action: togglePause) {
                HStack(spacing: 8) {
                    GuardianActivity(paused: paused, waiting: waiting)
                    Text(verbatim: activity)
                        .truncationMode(.tail)
                    if paused || !elapsed.isEmpty {
                        Text("·").foregroundStyle(.white.opacity(0.5))
                        Text(verbatim: paused ? pauseAction : elapsed).fixedSize()
                    }
                }
                .lineLimit(1)
                .font(.system(size: compact ? 14 : 17))
                .foregroundStyle(.white.opacity(0.88))
                .frame(height: 22)
                .contentShape(Rectangle())
                .shadow(color: .black.opacity(0.25), radius: 8, y: 1)
            }
            .buttonStyle(.plain)
            .help(pauseAction)
            .accessibilityLabel(activity)
            .accessibilityValue(paused ? "" : elapsed)
            .accessibilityHint(pauseAction)
            .frame(maxWidth: 720)
            .padding(.top, compact ? 6 : 14)
        }
    }

    private var unlocked: some View {
        Label(dutch ? "Mac ontgrendeld" : "Mac unlocked", systemImage: "lock.open")
            .font(.system(size: 12, weight: .semibold))
            .foregroundStyle(.white.opacity(0.95))
            .padding(.horizontal, 12)
            .frame(height: 28)
            .background(Color(red: 0.055, green: 0.055, blue: 0.071).opacity(0.55), in: Capsule())
            .overlay(Capsule().strokeBorder(.white.opacity(0.32), style: StrokeStyle(lineWidth: 1, dash: [3, 3])))
    }
}
