import SwiftUI

/// The last step of the first run: an example of a notification and of the Live Activity, then what they bring, before
/// the system asks. Either answer ends the step, and the app opens on the Inbox.
struct NotificationStepPage: View {
    @Bindable var coordinator: NotificationCoordinator
    let onboarding: Onboarding

    private var activities: Bool { coordinator.supportsActivities }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 40) {
                VStack(spacing: MobileSpacing.large) {
                    ExampleNotification()
                    if activities {
                        ExampleActivity()
                    }
                }
                .accessibilityElement(children: .ignore)
                .accessibilityLabel("Example: Release notes in Ruimte wants to run bun run check.")
                VStack(alignment: .leading, spacing: 12) {
                    Text("Hear when an agent needs you")
                        .font(.title.weight(.bold))
                        .accessibilityAddTraits(.isHeader)
                    Text(
                        activities
                            ? "A notification when an agent asks something, and a Live Activity while agents work. Quiet while you sit at your Mac."
                            : "A notification when an agent asks something. Quiet while you sit at your Mac."
                    )
                    .font(.body)
                    .foregroundStyle(MobileStyle.muted)
                }
            }
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: 480, alignment: .leading)
            .frame(maxWidth: .infinity)
            .padding(.horizontal, 24)
            .padding(.top, 96)
            .padding(.bottom, 24)
        }
        .scrollBounceBehavior(.basedOnSize)
        .safeAreaInset(edge: .bottom) { actions }
        .background(MobileStyle.surface)
        .accessibilityIdentifier("onboarding.notifications")
    }

    private var actions: some View {
        VStack(spacing: 12) {
            Button(action: turnOn) {
                HStack(spacing: 8) {
                    if coordinator.busy {
                        ProgressView()
                    }
                    Text("Turn on notifications")
                }
            }
            .buttonStyle(.mobileCapsuleLarge)
            .disabled(coordinator.busy)
            .accessibilityIdentifier("onboarding.notifications.enable")
            Button("Not now") { onboarding.finish() }
                .buttonStyle(MobileCapsuleButtonStyle(size: .large))
                .disabled(coordinator.busy)
                .accessibilityIdentifier("onboarding.notifications.skip")
        }
        .frame(maxWidth: 480)
        .padding(.horizontal, 20)
        .padding(.bottom, 8)
    }

    private func turnOn() {
        Task {
            await coordinator.enable()
            onboarding.finish()
        }
    }
}

private struct ExampleNotification: View {
    var body: some View {
        HStack(spacing: 12) {
            AppIconImage(size: 38, lifted: false)
            VStack(alignment: .leading, spacing: 2) {
                HStack(alignment: .firstTextBaseline) {
                    Text(verbatim: "Release notes · Ruimte").fontWeight(.semibold).lineLimit(1)
                    Spacer(minLength: 8)
                    Text("now", comment: "Time of a notification that just arrived")
                        .font(.caption).foregroundStyle(MobileStyle.faint)
                }
                Text("Wants to run bun run check").foregroundStyle(MobileStyle.text.opacity(0.8)).lineLimit(1)
            }
            .font(.subheadline)
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 12)
        .background(MobileStyle.panel, in: .rect(cornerRadius: 22))
        .overlay(RoundedRectangle(cornerRadius: 22).strokeBorder(MobileStyle.hairline))
    }
}

/// The Live Activity as the lock screen shows it: the app, what waits on you, and what works.
private struct ExampleActivity: View {
    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack {
                Text(verbatim: "Ruimte").fontWeight(.semibold)
                Spacer(minLength: 8)
                Text("1 needs you").foregroundStyle(MobileStyle.statusNeedsYou)
            }
            HStack(spacing: 10) {
                Spinner(size: 16).foregroundStyle(MobileStyle.statusRunning)
                Text("3 working").foregroundStyle(MobileStyle.text.opacity(0.8))
            }
        }
        .font(.subheadline)
        .lineLimit(1)
        .padding(.horizontal, 16)
    }
}
