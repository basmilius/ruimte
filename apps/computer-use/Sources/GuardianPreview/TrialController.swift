import AppKit
import ComputerUseCore
import GuardianTrialHost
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

    func reset(accepting: Bool = true) {
        writes = 0
        stringValue = ""
        self.accepting = accepting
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
    enum Mode { case preview, computerUse, authorization, macLock }
    @Published var mode = Mode.preview
    var designOnly: Bool { mode == .preview }
    var verifying: Bool { trial.verificationState == .pending }
    var needsVerification: Bool { (mode == .authorization || mode == .macLock) && trial.verificationState != .verified }
    @Published private(set) var lockCheck: GuardianLockCheck?
    var checkingLock: Bool { lockCheck?.active == true }
    private static let locked = Notification.Name("com.apple.screenIsLocked")
    private static let unlocked = Notification.Name("com.apple.screenIsUnlocked")
    private var authorization: GuardianAuthorizationHost?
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
            (DistributedNotificationCenter.default(), Self.locked),
            (DistributedNotificationCenter.default(), Self.unlocked),
            (.default, NSApplication.didChangeScreenParametersNotification),
            (.default, NSApplication.didResignActiveNotification),
            (.default, NSApplication.willTerminateNotification)
        ]
        for (center, name) in events {
            center.addObserver(forName: name, object: nil, queue: .main) { [weak self] _ in
                MainActor.assumeIsolated {
                    if let self, self.checkingLock {
                        self.observeLockCheck(name)
                        return
                    }
                    // The system prompt can take focus. Returning from it never starts a test.
                    if name == NSApplication.didResignActiveNotification && self?.verifying == true { return }
                    // Guardian checks the actual displays, including while it hides the Dock.
                    if name == NSApplication.didChangeScreenParametersNotification && self?.presentation.visible == true { return }
                    self?.stop()
                }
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

    func changeMode() {
        stop()
        lockCheck = nil
        needsAccessibility = false
        launchFailed = false
        trial = GuardianTrial()
        field.reset(accepting: false)
    }

    func optIn(_ enabled: Bool) {
        if enabled {
            guard !checkingLock else { return }
            lockCheck = nil
            trial.optIn(true)
        } else {
            stop()
        }
    }

    func requestAccessibility() {
        guard !requestingAccess, trial.id == nil, !viewingDesign, !checkingLock else { return }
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

    private func verify() {
        guard let attempt = trial.requestVerification(now: .now) else { return }
        let host = GuardianAuthorizationHost()
        authorization = host
        expireVerification(attempt, after: GuardianTrial.verificationLimit)
        let started = host.verify(language == .nl) { [weak self, weak host] approved in
            MainActor.assumeIsolated {
                guard let self, let host, self.authorization === host else { return }
                self.trial.resolve(attempt, approved: approved, now: .now)
                self.cancelVerification()
                if self.trial.verificationState == .verified {
                    self.expireVerification(attempt, after: GuardianTrial.startLimit)
                }
            }
        }
        if !started {
            trial.resolve(attempt, approved: nil, now: .now)
            cancelVerification()
        }
    }

    private func expireVerification(_ attempt: UUID, after delay: Duration) {
        timeout = Task {
            do {
                try await Task.sleep(for: delay)
            } catch {
                return
            }
            guard !Task.isCancelled else { return }
            trial.expire(attempt, now: .now)
            cancelVerification()
        }
    }

    private func cancelVerification() {
        timeout?.cancel()
        timeout = nil
        authorization?.cancel()
        authorization = nil
    }

    func start() {
        guard NSApp.isActive, !requestingAccess, !viewingDesign, !checkingLock, trial.id == nil, trial.allowed else {
            return
        }
        needsAccessibility = false
        launchFailed = false
        if needsVerification {
            verify()
            return
        }
        if mode == .macLock {
            startLockCheck()
            return
        }
        let run = designOnly ? nil : trial.begin(now: .now, verified: mode == .authorization)
        guard designOnly || run != nil else { return }
        cancelVerification()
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
        guard let run else { return }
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

    private func startLockCheck() {
        guard let check = GuardianLockCheck(consuming: &trial, now: .now) else { return }
        cancelVerification()
        field.reset(accepting: false)
        lockCheck = check
        timeout = Task {
            do {
                try await Task.sleep(for: GuardianLockCheck.limit)
            } catch {
                return
            }
            guard lockCheck?.id == check.id, checkingLock else { return }
            stop()
        }
        work = Task {
            guard lockCheck?.id == check.id, checkingLock else { return }
            do {
                let child = try TrialHelper()
                helper = child
                try await child.inspect()
                try Task.checkCancellation()
                let report = try await child.lockReport()
                record(report, for: check.id)
            } catch {
                guard lockCheck?.id == check.id, checkingLock else { return }
                needsAccessibility = (error as? AgentError)?.code == "accessibility"
                launchFailed = (error as? AgentError)?.code == "missing-helper"
                record(.interrupted, for: check.id)
            }
        }
    }

    private func observeLockCheck(_ name: Notification.Name) {
        guard let check = lockCheck else { return }
        switch name {
        case Self.locked: lockCheck?.receive(.locked, now: .now)
        case Self.unlocked: lockCheck?.receive(.unlocked, now: .now)
        case NSWorkspace.sessionDidResignActiveNotification, NSWorkspace.willSleepNotification, NSApplication.willTerminateNotification:
            stop()
            return
        default:
            // Locking can change focus, Space and display power before the lock signal arrives.
            if check.stage == .preparing { stop() }
            return
        }
        guard checkingLock else {
            cleanUp()
            return
        }
        guard check.stage == .locked, lockCheck?.stage == .checking, let helper else { return }
        work = Task {
            let report = try? await helper.reportAfterUnlock()
            record(report ?? .interrupted, for: check.id)
        }
    }

    private func record(_ report: GuardianLockReport, for id: UUID) {
        guard lockCheck?.id == id, checkingLock else { return }
        lockCheck?.report(report, unchanged: field.writes == 0 && field.stringValue.isEmpty, now: .now)
        if !checkingLock { cleanUp() }
    }

    func stop() {
        lockCheck?.cancel(now: .now)
        trial.optIn(false)
        cleanUp()
    }

    private func cleanUp() {
        viewingDesign = false
        field.accepting = false
        work?.cancel()
        work = nil
        cancelVerification()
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
