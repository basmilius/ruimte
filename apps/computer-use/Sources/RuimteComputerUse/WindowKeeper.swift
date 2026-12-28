import AppKit
import ApplicationServices
import ComputerUseCore

/// An element on its way between threads. Accessibility takes calls from any of them.
struct HeldElement: @unchecked Sendable {
    let element: AXUIElement
}

extension AX {
    /// Performs an action away from the main thread: a press that opens a modal answers only after the messaging
    /// timeout, and the other agents work on meanwhile.
    @MainActor
    static func perform(_ element: AXUIElement, _ action: String) async -> AXError {
        let held = HeldElement(element: element)
        return await offMain { AXUIElementPerformAction(held.element, action as CFString) }
    }

    /// Whether the app answers at all. False only after the whole messaging timeout, since an app that is still
    /// starting refuses at once with the same error.
    static func answers(_ pid: pid_t) async -> Bool {
        await offMain {
            let started = ContinuousClock.now
            var role: CFTypeRef?
            let result = AXUIElementCopyAttributeValue(AXUIElementCreateApplication(pid), kAXRoleAttribute as CFString, &role)
            return result != .cannotComplete || ContinuousClock.now - started < timedOut
        }
    }

    /// How long an unanswered call must have lasted to count as a timeout; the messaging timeout is 1.5 seconds.
    static let timedOut: Duration = .seconds(1)

    static func offMain<Value: Sendable>(_ work: @escaping @Sendable () -> Value) async -> Value {
        await withCheckedContinuation { continuation in
            DispatchQueue.global(qos: .userInitiated).async {
                continuation.resume(returning: work())
            }
        }
    }
}

/// The windows of the apps agents work in, kept by number from the moment they appear. Accessibility stops listing a
/// window once its Space is hidden, while an element taken before goes on answering.
@MainActor
final class WindowKeeper {
    private struct Watched {
        var windows: [CGWindowID: AXUIElement] = [:]
        let observer: AXObserver?
    }

    /// A window an app made gets a low number, and an app that never read out its windows has none to find.
    private nonisolated static let searchedElements: UInt64 = 1000

    /// An app made or showed a window that was not here yet.
    var onAppear: ((pid_t) -> Void)?
    private var watched: [pid_t: Watched] = [:]
    private var observers: [NSObjectProtocol] = []

    init() {
        let center = NSWorkspace.shared.notificationCenter
        observers = [
            center.addObserver(forName: NSWorkspace.didTerminateApplicationNotification, object: nil, queue: .main) { [weak self] notification in
                let pid = (notification.userInfo?[NSWorkspace.applicationUserInfoKey] as? NSRunningApplication)?.processIdentifier
                MainActor.assumeIsolated {
                    self?.forget(pid)
                }
            },
            center.addObserver(forName: NSWorkspace.activeSpaceDidChangeNotification, object: nil, queue: .main) { [weak self] _ in
                MainActor.assumeIsolated {
                    self?.readAll()
                }
            },
        ]
    }

    /// Starts keeping an app's windows; the first time it also looks for those on a hidden Space.
    func watch(_ pid: pid_t) async {
        guard watched[pid] == nil else {
            return
        }
        watched[pid] = Watched(observer: observe(pid))
        await read(pid, searching: true)
    }

    /// The windows of an app on a hidden Space that still answer, in the order the window server lists them.
    func hidden(of pid: pid_t) -> [AXUIElement] {
        guard let windows = watched[pid]?.windows, !windows.isEmpty else {
            return []
        }
        return WindowCapture.stack(includingOtherSpaces: true)
            .filter { $0.pid == pid && $0.layer == 0 && !$0.onScreen && $0.alpha > 0 }
            .compactMap { windows[$0.id] }
            .filter { AX.role($0) == kAXWindowRole && AX.attribute($0, kAXMinimizedAttribute) as? Bool == false }
    }

    /// Keeps a window somebody was handed, which on a hidden Space is the only way to learn of it.
    func keep(_ window: AXUIElement, of pid: pid_t) {
        guard watched[pid] != nil, AX.role(window) == kAXWindowRole, let number = PrivateAPI.windowNumber(of: window),
              watched[pid]?.windows.updateValue(window, forKey: number) == nil else {
            return
        }
        onAppear?(pid)
    }

    func element(_ number: CGWindowID, of pid: pid_t) -> AXUIElement? {
        watched[pid]?.windows[number]
    }

    /// The windows and dialogs of an app by number, on whatever Space they opened.
    func open(of pid: pid_t) -> [(CGWindowID, AXUIElement)] {
        (watched[pid]?.windows ?? [:]).sorted { $0.key < $1.key }.filter { number, element in
            WindowCapture.window(id: number, pid: pid) != nil && AX.role(element) == kAXWindowRole
                && AX.attribute(element, kAXMinimizedAttribute) as? Bool == false
        }.map { ($0.key, $0.value) }
    }

    private func forget(_ pid: pid_t?) {
        guard let pid, let entry = watched.removeValue(forKey: pid), let observer = entry.observer else {
            return
        }
        CFRunLoopRemoveSource(CFRunLoopGetMain(), AXObserverGetRunLoopSource(observer), .commonModes)
    }

    private func readAll() {
        for pid in watched.keys {
            Task {
                await read(pid, searching: false)
            }
        }
    }

    private func read(_ pid: pid_t, searching: Bool) async {
        let known = Set(watched[pid]?.windows.keys.map { $0 } ?? [])
        let hidden = searching ? Self.hiddenNumbers(of: pid) : []
        let found = await AX.offMain { Self.windows(of: pid, hidden: hidden.subtracting(known)) }
        // A window that closed keeps its number in the table until the app quits; its element no longer answers.
        watched[pid]?.windows.merge(found.mapValues(\.element)) { _, new in new }
        if !known.isSuperset(of: found.keys) {
            onAppear?(pid)
        }
    }

    private static func hiddenNumbers(of pid: pid_t) -> Set<CGWindowID> {
        Set(WindowCapture.stack(includingOtherSpaces: true).filter {
            $0.pid == pid && $0.layer == 0 && !$0.onScreen && $0.frame.width > 50 && $0.frame.height > 50
        }.map(\.id))
    }

    private nonisolated static func windows(of pid: pid_t, hidden: Set<CGWindowID>) -> [CGWindowID: HeldElement] {
        var found: [CGWindowID: HeldElement] = [:]
        let listed = AX.attribute(AXUIElementCreateApplication(pid), kAXWindowsAttribute) as? [AXUIElement] ?? []
        for window in listed {
            if let number = PrivateAPI.windowNumber(of: window) {
                found[number] = HeldElement(element: window)
            }
        }
        var missing = hidden.subtracting(found.keys)
        for id in 0..<searchedElements where !missing.isEmpty {
            guard let element = PrivateAPI.element(id, of: pid) else {
                break
            }
            let started = ContinuousClock.now
            let role = AX.role(element)
            if role == kAXWindowRole, let number = PrivateAPI.windowNumber(of: element), missing.remove(number) != nil {
                found[number] = HeldElement(element: element)
            } else if role == nil, ContinuousClock.now - started > AX.timedOut {
                break
            }
        }
        return found
    }

    /// The keeper lives as long as the helper, so the unretained context cannot go away before a callback.
    private func observe(_ pid: pid_t) -> AXObserver? {
        var created: AXObserver?
        let status = AXObserverCreate(pid, { _, window, _, context in
            guard let context, let pid = AX.pid(window) else {
                return
            }
            let keeper = Unmanaged<WindowKeeper>.fromOpaque(context).takeUnretainedValue()
            let held = HeldElement(element: window)
            MainActor.assumeIsolated {
                // Named here also when it opened on a hidden Space, where the list of the app leaves it out.
                keeper.keep(held.element, of: pid)
                _ = Task {
                    await keeper.read(pid, searching: false)
                }
            }
        }, &created)
        guard status == .success, let observer = created else {
            return nil
        }
        let context = Unmanaged.passUnretained(self).toOpaque()
        let application = AXUIElementCreateApplication(pid)
        for name in [kAXWindowCreatedNotification, kAXFocusedWindowChangedNotification] {
            AXObserverAddNotification(observer, application, name as CFString, context)
        }
        CFRunLoopAddSource(CFRunLoopGetMain(), AXObserverGetRunLoopSource(observer), .commonModes)
        return observer
    }
}
