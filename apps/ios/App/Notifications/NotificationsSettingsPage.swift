import RuimtePulsar
import SwiftUI
import UIKit

/// What this phone is notified of: the kinds of notifications, the Live Activity and a choice per project. Every
/// machine is told with `push.subscribe`.
struct NotificationsSettingsPage: View {
    let runtime: AppRuntime
    @Bindable var coordinator: NotificationCoordinator
    let projects: UnifiedProjects

    var body: some View {
        PageList {
            PageGap()
            PageGroup {
                SettingToggle(
                    title: String(localized: "Notifications"),
                    isOn: Binding(
                        get: { coordinator.enabled },
                        set: { value in
                            Task { if value { await coordinator.enable() } else { await coordinator.disable() } }
                        })
                )
                .disabled(coordinator.busy)
            }
            PageNote(text: String(localized: "Get notified on this iPhone while Ruimte is closed."))
            if let problem = coordinator.problem {
                PageNote(text: problem, color: MobileStyle.statusError)
                Button {
                    Task { await coordinator.synchronize() }
                } label: {
                    PageRow(title: String(localized: "Try again")) { EmptyView() }
                }
                .buttonStyle(.plain)
                .pageListLoose()
            }
            if coordinator.enabled {
                kinds
                quietHours
                sound
            }
            if coordinator.supportsActivities {
                PageGroup(String(localized: "Live Activity")) {
                    SettingToggle(title: String(localized: "While agents work"), isOn: $coordinator.activities)
                }
                PageNote(
                    text: coordinator.enabled
                        ? String(localized: "Shows which agents work and which need you.")
                        : String(
                            localized:
                                "Shows which agents work and which need you. Without notifications, it only updates while Ruimte is open."
                        ))
            }
            PageGap(height: 10)
            Button {
                if let url = URL(string: UIApplication.openNotificationSettingsURLString) {
                    UIApplication.shared.open(url)
                }
            } label: {
                PageRow(title: String(localized: "Notification settings in iOS")) {
                    EmptyView()
                } trailing: {
                    PageLeaves()
                }
            }
            .buttonStyle(.plain)
            .pageListLoose()
        }
        .navigationTitle("Notifications and sounds")
        .navigationBarTitleDisplayMode(.inline)
        .task {
            await coordinator.restore()
            await coordinator.readPreferences()
        }
    }

    private var kinds: some View {
        PageGroup(String(localized: "Notify me about")) {
            kind(.needsYou, String(localized: "An agent needs you"))
            SettingToggle(
                title: String(localized: "Approval requests"), dependent: true, isOn: $coordinator.approvals
            )
            .disabled(!coordinator.preferences.notify.contains(.needsYou))
            kind(.turn, String(localized: "A turn finishes"))
            kind(.process, String(localized: "A process misbehaves"))
            if !projects.open.isEmpty {
                SettingLink(
                    title: String(localized: "Per project"),
                    value: chosenProjects == 0
                        ? nil
                        : String(
                            localized: "\(chosenProjects) projects",
                            comment: "Projects with a notification choice of their own")
                ) {
                    NotificationProjectsPage(runtime: runtime, coordinator: coordinator, projects: projects)
                }
            }
        }
    }

    private var sound: some View {
        PageGroup(String(localized: "Sound")) {
            SettingLink(title: String(localized: "Sound pack"), value: SoundPackNames.title(NotificationSounds.pack)) {
                SoundPackPage()
            }
            Button {
                NotificationSample.show()
            } label: {
                PageRow(title: String(localized: "Send a test notification")) { EmptyView() }
            }
            .buttonStyle(.plain)
        }
    }

    /// Hours in which no machine pushes to this phone. They follow this phone's clock and time zone.
    @ViewBuilder private var quietHours: some View {
        PageGroup(String(localized: "Quiet hours")) {
            SettingToggle(title: String(localized: "Keep quiet in these hours"), isOn: quietBinding(\.on))
            if coordinator.preferences.quiet.on {
                HStack(spacing: 6) {
                    ForEach(1...7, id: \.self) { day in
                        dayChip(day)
                    }
                }
                .padding(.horizontal, PageMetrics.margin)
                .padding(.vertical, 9)
                .alignmentGuide(.listRowSeparatorLeading) { _ in PageMetrics.margin }
                .alignmentGuide(.listRowSeparatorTrailing) { $0[.trailing] - PageMetrics.margin }
                .accessibilityElement(children: .contain)
                .accessibilityLabel(String(localized: "Days"))
                time(String(localized: "From"), \.start)
                time(String(localized: "Until"), \.end)
            }
        }
        PageNote(text: String(localized: "Agents keep working. Afterward, you get what still waits."))
        if coordinator.preferences.quiet.on, !outdatedMachines.isEmpty {
            PageNote(
                text: String(
                    localized:
                        "\(outdatedMachines.joined(separator: ", ")) needs an update to hold alerts in quiet hours."
                ), color: MobileStyle.statusNeedsYou)
        }
    }

    private func time(_ title: String, _ keyPath: WritableKeyPath<QuietHours, Int>) -> some View {
        PageRow(title: title) {
            EmptyView()
        } trailing: {
            DatePicker(title, selection: timeBinding(keyPath), displayedComponents: .hourAndMinute).labelsHidden()
        }
    }

    private var outdatedMachines: [String] {
        coordinator.machines.filter { coordinator.machinesWithoutQuietHours.contains($0.id) }.map(\.name)
    }

    private func quietBinding<Value>(_ keyPath: WritableKeyPath<QuietHours, Value>) -> Binding<Value> {
        Binding(
            get: { coordinator.preferences.quiet[keyPath: keyPath] },
            set: { coordinator.preferences.quiet[keyPath: keyPath] = $0 })
    }

    /// A time of day as the picker wants it, a date today whose clock is the minutes.
    private func timeBinding(_ keyPath: WritableKeyPath<QuietHours, Int>) -> Binding<Date> {
        Binding(
            get: {
                let minutes = coordinator.preferences.quiet[keyPath: keyPath]
                return Calendar.current.date(bySettingHour: minutes / 60, minute: minutes % 60, second: 0, of: Date())
                    ?? Date()
            },
            set: { date in
                let parts = Calendar.current.dateComponents([.hour, .minute], from: date)
                coordinator.preferences.quiet[keyPath: keyPath] = (parts.hour ?? 0) * 60 + (parts.minute ?? 0)
            })
    }

    private func dayChip(_ day: Int) -> some View {
        let listed = coordinator.preferences.quiet.days.contains(day)
        // ISO weekdays count from Monday and the calendar's symbols from Sunday.
        let name = Calendar.current.shortStandaloneWeekdaySymbols[day % 7]
        return Button {
            var days = coordinator.preferences.quiet.days
            if listed {
                // Hours on no day would be hours that are on and never quiet.
                if days.count > 1 { days.remove(day) }
            } else {
                days.insert(day)
            }
            coordinator.preferences.quiet.days = days
        } label: {
            Text(name)
                .font(.caption.weight(listed ? .semibold : .regular))
                .foregroundStyle(listed ? MobileStyle.surface : MobileStyle.muted)
                .lineLimit(1)
                .minimumScaleFactor(0.7)
                .frame(maxWidth: .infinity, minHeight: 32)
                .background(listed ? MobileStyle.text : MobileStyle.fill, in: .capsule)
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(listed ? .isSelected : [])
    }

    private func kind(_ kind: PushNotifyKind, _ title: String) -> some View {
        SettingToggle(
            title: title,
            isOn: Binding(
                get: { coordinator.preferences.notify.contains(kind) },
                set: { on in
                    if on {
                        coordinator.preferences.notify.insert(kind)
                    } else {
                        coordinator.preferences.notify.remove(kind)
                    }
                }))
    }

    /// The projects that notify otherwise than this phone does.
    private var chosenProjects: Int {
        coordinator.preferences.projects.values.reduce(0) { sum, machine in
            sum + machine.values.filter { $0 != .all }.count
        }
    }
}

/// Each open project's notifications: what this phone gets, only what needs a person, or none.
private struct NotificationProjectsPage: View {
    let runtime: AppRuntime
    @Bindable var coordinator: NotificationCoordinator
    let projects: UnifiedProjects

    var body: some View {
        PageList {
            PageGap()
            PageGroup {
                ForEach(projects.open) { row in
                    projectRow(row)
                }
            }
            PageNote(
                text: String(
                    localized:
                        "Default follows what you chose under Notify me about. Snoozed views stay quiet until their snooze ends, on every device."
                ))
        }
        .navigationTitle("Per project")
        .navigationBarTitleDisplayMode(.inline)
    }

    private func projectRow(_ row: UnifiedProjectRow) -> some View {
        let machineID = row.machine.id
        let projectID = row.id.projectID
        return SettingMenu(
            title: row.summary.name, subtitle: coordinator.machines.count > 1 ? row.machine.name : nil,
            options: ProjectNotifyChoice.allCases, label: { $0.label },
            selection: Binding(
                get: { coordinator.preferences.choice(machineID: machineID, projectID: projectID) },
                set: { coordinator.preferences.set($0, machineID: machineID, projectID: projectID) })
        ) {
            ProjectBadge(
                summary: row.summary, session: runtime.session(for: row.machine), size: PageMetrics.glyph, tile: false)
        }
    }
}
