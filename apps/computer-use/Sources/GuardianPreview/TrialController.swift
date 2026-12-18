import AppKit
import ComputerUseCore
import GuardianUI
import SwiftUI

enum TrialLanguage: String, Decodable {
    case en, nl

    static func preferred() -> Self {
        struct Settings: Decodable {
            let language: String
        }
        let home = Home.resolve(explicit: nil, environment: ProcessInfo.processInfo.environment, development: true, userHome: NSHomeDirectory())
        let url = URL(fileURLWithPath: home.directory).appendingPathComponent("settings.json")
        let settings = (try? Data(contentsOf: url)).flatMap { try? JSONDecoder().decode(Settings.self, from: $0) }
        let language = settings?.language ?? Locale.preferredLanguages.first ?? "en"
        return language.split(separator: "-").first == "nl" ? .nl : .en
    }

    func text(_ english: String, _ dutch: String) -> String {
        self == .nl ? dutch : english
    }
}

final class SampleField: NSTextField {
    private(set) var writes = 0
    var accepting = false

    func reset() {
        writes = 0
        stringValue = ""
        accepting = true
    }

    override func setAccessibilityValue(_ accessibilityValue: Any?) {
        guard accepting, let value = accessibilityValue as? String, GuardianTrial.values.contains(value) else {
            return
        }
        stringValue = value
        writes += 1
    }
}

@MainActor
final class TrialController: ObservableObject {
    @Published var language = TrialLanguage.preferred()
    @Published var allDisplays = false
    @Published var designOnly = true
    @Published private(set) var viewingDesign = false
    @Published private(set) var trial = GuardianTrial()
    @Published private(set) var needsAccessibility = false
    @Published private(set) var requestingAccess = false
    @Published private(set) var launchFailed = false
    let field = SampleField()
    private lazy var presentation = GuardianPresentation(status: presentationStatus) { [weak self] in self?.action($0) }
    @Published private var clock = SessionControl()
    @Published private var elapsed = 0
    private var tick: Task<Void, Never>?
    private var helper: TrialHelper?
    private var work: Task<Void, Never>?
    private var timeout: Task<Void, Never>?
    private var monitor: Any?

    init() {
        field.setAccessibilityIdentifier(GuardianTrial.field)
        field.refusesFirstResponder = true
        field.alignment = .center
        let workspace = NSWorkspace.shared.notificationCenter
        let events: [(NotificationCenter, Notification.Name)] = [
            (workspace, NSWorkspace.sessionDidResignActiveNotification),
            (workspace, NSWorkspace.willSleepNotification),
            (workspace, NSWorkspace.screensDidSleepNotification),
            (workspace, NSWorkspace.activeSpaceDidChangeNotification),
            (DistributedNotificationCenter.default(), Notification.Name("com.apple.screenIsLocked")),
            (.default, NSApplication.didResignActiveNotification),
            (.default, NSApplication.willTerminateNotification)
        ]
        for (center, name) in events {
            center.addObserver(forName: name, object: nil, queue: .main) { [weak self] _ in
                MainActor.assumeIsolated { self?.stop() }
            }
        }
    }

    var presentationStatus: GuardianStatus {
        let step: String
        if !clock.isActive {
            step = language.text("Test is off", "De proef staat uit")
        } else if designOnly {
            step = language.text("Previewing the full-screen view", "Voorbeeld van de schermvullende weergave")
        } else if trial.count < GuardianTrial.values.count {
            let value = GuardianTrial.values[trial.count]
            step = language.text("Checking the test field with \(value)", "Controleert het testveld met \(value)")
        } else {
            step = language.text("Done", "Klaar")
        }
        return GuardianStatus(dutch: language == .nl, step: step, elapsed: SessionControl.clock(Double(elapsed)),
                              paused: clock.mode == .paused, waiting: false)
    }

    func action(_ action: GuardianPresentation.Action) {
        guard clock.isActive else { return }
        if action == .togglePause {
            clock.togglePause(at: ProcessInfo.processInfo.systemUptime)
            presentation.update(presentationStatus)
        } else {
            presentation.dismiss(action)
            stop()
        }
    }

    private func showPanels() {
        presentation.update(presentationStatus)
        presentation.show(keepKeyWindow: true)
    }

    func optIn(_ enabled: Bool) {
        if enabled {
            trial.optIn(true)
        } else {
            stop()
        }
    }

    func requestAccessibility() {
        guard !requestingAccess, trial.id == nil, !viewingDesign else { return }
        stop()
        requestingAccess = true
        launchFailed = false
        Task {
            defer { requestingAccess = false }
            do {
                let checker = try TrialHelper()
                defer { checker.stop() }
                try await checker.requestAccessibility()
            } catch {
                launchFailed = true
            }
        }
    }

    func start() {
        guard NSApp.isActive, !requestingAccess, !viewingDesign, trial.id == nil, trial.allowed else {
            return
        }
        needsAccessibility = false
        launchFailed = false
        elapsed = 0
        clock.begin(at: ProcessInfo.processInfo.systemUptime)
        tick = Task {
            while !Task.isCancelled {
                do {
                    try await Task.sleep(for: .milliseconds(250))
                } catch {
                    return
                }
                elapsed = Int(clock.elapsed(at: ProcessInfo.processInfo.systemUptime))
                if presentation.visible { presentation.update(presentationStatus) }
            }
        }
        monitor = NSEvent.addLocalMonitorForEvents(matching: .keyDown) { [weak self] event in
            guard let self, !self.presentation.visible else { return event }
            switch event.keyCode {
            case 53:
                self.stop()
            case 36, 76:
                self.action(.takeOver)
            case 49 where event.modifierFlags.contains(.option):
                if !event.isARepeat { self.action(.togglePause) }
            default:
                return event
            }
            return nil
        }
        timeout = Task {
            do {
                try await Task.sleep(for: GuardianTrial.limit)
            } catch {
                return
            }
            if let run = trial.id {
                trial.end(run, .expired)
            } else {
                trial.optIn(false)
            }
            cleanUp()
        }
        if designOnly {
            viewingDesign = true
            if allDisplays {
                showPanels()
            }
            return
        }
        guard let run = trial.begin(now: .now) else {
            cleanUp()
            return
        }
        field.reset()
        work = Task {
            guard trial.id == run else { return }
            do {
                let child = try TrialHelper()
                helper = child
                try await child.inspect()
                guard trial.id == run else { return }
                if allDisplays {
                    showPanels()
                }
                for value in GuardianTrial.values {
                    try await Task.sleep(for: .milliseconds(1500))
                    while clock.mode == .paused {
                        try await Task.sleep(for: .milliseconds(100))
                    }
                    guard trial.id == run else { return }
                    let readback = try await child.write(value)
                    guard trial.id == run else { return }
                    trial.confirm(run, writes: field.writes, actual: field.stringValue, readback: readback, now: .now)
                    if trial.id == nil {
                        cleanUp()
                        return
                    }
                }
            } catch {
                guard trial.id == run else { return }
                needsAccessibility = (error as? AgentError)?.code == "accessibility"
                launchFailed = (error as? AgentError)?.code == "missing-helper"
                trial.end(run, .failed)
                cleanUp()
            }
        }
    }

    func stop() {
        trial.optIn(false)
        cleanUp()
    }

    private func cleanUp() {
        viewingDesign = false
        field.accepting = false
        work?.cancel()
        work = nil
        timeout?.cancel()
        timeout = nil
        helper?.stop()
        helper = nil
        if let monitor {
            NSEvent.removeMonitor(monitor)
            self.monitor = nil
        }
        tick?.cancel()
        tick = nil
        clock.end(at: ProcessInfo.processInfo.systemUptime)
        presentation.dismiss()
        allDisplays = false
    }
}
