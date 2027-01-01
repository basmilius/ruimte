import AppKit
import ApplicationServices
import ComputerUseCore
import VirtualDisplay

/// One screen without a panel that the agents share, for windows that have to stay visible while the person is on
/// another Space. It exists only while a window stands on it, and takes only a window the agent opened itself or one
/// the person sent there. A window goes home once its agent's session ends or the person wants it.
@MainActor
final class AgentScreen {
    enum Problem: String {
        case unsupported
        /// Without "Displays have separate Spaces" every screen changes Space at once, so this one would not help.
        case sharedSpaces = "shared-spaces"
    }

    private struct Guest {
        let agent: String
        let window: HeldElement
        let moved: MovedWindow
        /// On its way home, or still owed the way when its app did not take it.
        var leaving = false
    }

    private struct Physical: Equatable {
        let id: CGDirectDisplayID
        let bounds: CGRect
        let pixelsWide: Int
    }

    private static let code = "agent-screen"
    private static let name = "Ruimte Agents"
    /// Long enough that a second window right after the first one left finds the screen still there.
    private static let linger: Duration = .seconds(3)
    private static let retry: Duration = .seconds(5)

    private let path: String
    private let windows: WindowKeeper
    private var display: VirtualDisplay?
    private var opening: Task<Void, any Error>?
    private var closing: Task<Void, Never>?
    private var retrying: Task<Void, Never>?
    private var guests: [CGWindowID: Guest] = [:]
    /// The apps an agent started, whose later windows follow the first.
    private var started: [pid_t: String] = [:]
    /// The started apps with a new window on its way to being shown.
    private var awaited: Set<pid_t> = []
    /// What an earlier run left on disk and could not put back yet.
    private var owed: [MovedWindow]
    private var observers: [NSObjectProtocol] = []

    init(path: String, windows: WindowKeeper) {
        self.path = path
        self.windows = windows
        owed = MovedWindow.load(from: path)
        observers = [
            NotificationCenter.default.addObserver(forName: NSApplication.didChangeScreenParametersNotification, object: nil, queue: .main) { [weak self] _ in
                MainActor.assumeIsolated {
                    self?.screensChanged()
                }
            },
            NSWorkspace.shared.notificationCenter.addObserver(forName: NSWorkspace.didTerminateApplicationNotification, object: nil, queue: .main) { [weak self] notification in
                let pid = (notification.userInfo?[NSWorkspace.applicationUserInfoKey] as? NSRunningApplication)?.processIdentifier
                MainActor.assumeIsolated {
                    self?.forget(pid)
                }
            },
        ]
    }

    var problem: Problem? {
        guard VirtualDisplay.isSupported else {
            return .unsupported
        }
        return NSScreen.screensHaveSeparateSpaces ? nil : .sharedSpaces
    }

    var report: [String: Any] {
        var report: [String: Any] = ["available": problem == nil]
        report["problem"] = problem?.rawValue
        return report
    }

    func holds(_ window: CGWindowID) -> Bool {
        guests[window]?.leaving == false
    }

    // MARK: - Going there

    /// Takes every window of an app the agent started, now and later. Throws when one that is there now did not go.
    func follow(_ pid: pid_t, for agent: String) async throws {
        if let problem {
            throw Self.refusal(problem)
        }
        // Known before it is followed, so the windows that are there now move under this call and not beside it.
        await windows.watch(pid)
        started[pid] = agent
        try await take(windowsOf: pid)
    }

    /// The app has a window the keeper had not seen.
    func windowAppeared(in pid: pid_t) {
        guard started[pid] != nil, awaited.insert(pid).inserted else {
            return
        }
        Task {
            defer {
                awaited.remove(pid)
            }
            // The app may name a window before it shows it, and only one that shows can move.
            for _ in 0..<10 where started[pid] != nil {
                do {
                    try await take(windowsOf: pid)
                } catch {
                    NSLog("Ruimte Computer Use: a new window stayed off the agents' screen: \(error)")
                    return
                }
                try? await Task.sleep(for: .milliseconds(200))
            }
        }
    }

    private func take(windowsOf pid: pid_t) async throws {
        for (number, element) in windows.open(of: pid) where guests[number] == nil {
            guard let agent = started[pid] else {
                return
            }
            try await host(element, number: number, pid: pid, for: agent)
        }
    }

    func host(_ element: AXUIElement, number: CGWindowID, pid: pid_t, for agent: String) async throws {
        if let problem {
            throw Self.refusal(problem)
        }
        guard guests[number] == nil else {
            return
        }
        guard let window = WindowCapture.window(id: number, pid: pid) else {
            throw AgentError("the window is gone", code: Self.code)
        }
        guard AX.attribute(element, "AXFullScreen") as? Bool != true, AX.attribute(element, kAXMinimizedAttribute) as? Bool != true else {
            throw AgentError("a full screen or minimized window stays where it is", code: Self.code)
        }
        let launchedAt = NSRunningApplication(processIdentifier: pid)?.launchDate
        let moved = MovedWindow(pid: pid, number: number, launchedAt: launchedAt, frame: window.frame)
        // Taken before the first wait, so a second call for the same window leaves it to this one.
        guests[number] = Guest(agent: agent, window: HeldElement(element: element), moved: moved)
        do {
            try save()
            try await open()
            guard holds(number) else {
                throw CancellationError()
            }
            let others = guests.keys.filter { $0 != number }.compactMap { WindowCapture.window(id: $0, pid: guests[$0]?.moved.pid ?? 0)?.frame }
            guard let room = visibleFrame else {
                throw AgentError("macOS took the agents' screen away", code: Self.code)
            }
            await Self.move(HeldElement(element: element), to: AgentScreenPlan.place(window.frame.size, among: others, on: room), resizing: !room.size.fits(window.frame.size))
            let arrived = await arrived(number, pid: pid)
            guard holds(number) else {
                // Its session ended on the way, and the window may have moved after it was put back.
                let screens = physicalScreens().map(\.bounds)
                let window = HeldElement(element: element)
                _ = await AX.offMain { Self.put(window, back: moved, on: screens) }
                throw CancellationError()
            }
            guard arrived else {
                throw AgentError("the app did not let its window go to the agents' screen", code: Self.code)
            }
        } catch {
            // Its session may have ended meanwhile, and then the window is on its way already.
            if holds(number) {
                await bringHome([number])
            }
            closeIfEmpty()
            throw error
        }
    }

    private func arrived(_ number: CGWindowID, pid: pid_t) async -> Bool {
        for _ in 0..<20 {
            if let bounds, let window = WindowCapture.window(id: number, pid: pid), window.onScreen, bounds.contains(window.frame.center) {
                return true
            }
            try? await Task.sleep(for: .milliseconds(50))
        }
        return false
    }

    // MARK: - Going home

    /// The agent is done, or the person wants its windows: they go back to where they stood.
    func sendHome(of agent: String) async {
        started = started.filter { $0.value != agent }
        await bringHome(guests.filter { $0.value.agent == agent }.map(\.key))
    }

    func sendAllHome() async {
        started.removeAll()
        await bringHome(Array(guests.keys))
    }

    /// The helper quits, so nothing may wait. What an app does not take stays on disk for the next run.
    func leaveNow() {
        started.removeAll()
        let screens = physicalScreens().map(\.bounds)
        for (number, guest) in guests where Self.put(guest.window, back: guest.moved, on: screens) {
            guests[number] = nil
        }
        try? save()
        display?.close()
        display = nil
    }

    private func bringHome(_ numbers: [CGWindowID]) async {
        for number in numbers {
            guests[number]?.leaving = true
        }
        for number in numbers {
            guard let guest = guests[number] else {
                continue
            }
            let screens = physicalScreens().map(\.bounds)
            let gone = WindowCapture.window(id: number, pid: guest.moved.pid) == nil
            let isHome = await AX.offMain { gone || Self.put(guest.window, back: guest.moved, on: screens) }
            if isHome {
                guests[number] = nil
            }
        }
        do {
            try save()
        } catch {
            NSLog("Ruimte Computer Use: could not write \(path): \(error)")
        }
        if guests.values.contains(where: \.leaving) {
            retryLater()
        }
        closeIfEmpty()
    }

    /// An app that hangs or a locked Mac takes no window back now, and the screen stays until it does.
    private func retryLater() {
        guard retrying == nil else {
            return
        }
        retrying = Task {
            try? await Task.sleep(for: Self.retry)
            retrying = nil
            await bringHome(guests.filter(\.value.leaving).map(\.key))
        }
    }

    /// Puts back what an earlier run left behind. macOS moved those windows to some screen when that run ended.
    func recover() async {
        guard !owed.isEmpty, AXIsProcessTrusted() else {
            return
        }
        let left = owed
        owed = []
        let screens = physicalScreens().map(\.bounds)
        for moved in left {
            guard let app = NSRunningApplication(processIdentifier: moved.pid), !app.isTerminated, moved.isFrom(launchedAt: app.launchDate),
                  await AX.answers(moved.pid) else {
                continue
            }
            await windows.watch(moved.pid)
            if let window = windows.element(moved.number, of: moved.pid) {
                let held = HeldElement(element: window)
                _ = await AX.offMain { Self.put(held, back: moved, on: screens) }
            }
        }
        try? save()
    }

    private func forget(_ pid: pid_t?) {
        guard let pid else {
            return
        }
        started[pid] = nil
        let gone = guests.filter { $0.value.moved.pid == pid }.map(\.key)
        guard !gone.isEmpty else {
            return
        }
        for number in gone {
            guests[number] = nil
        }
        try? save()
        closeIfEmpty()
    }

    private func save() throws {
        try MovedWindow.save(owed + guests.values.map(\.moved), to: path)
    }

    // MARK: - The screen

    private var bounds: CGRect? {
        display.flatMap { CGDisplayIsOnline($0.displayID) != 0 ? CGDisplayBounds($0.displayID) : nil }
    }

    /// Without the menu bar macOS draws there.
    private var visibleFrame: CGRect? {
        guard let display, let bounds else {
            return nil
        }
        guard let screen = Self.screen(of: display.displayID) else {
            return bounds
        }
        let top = screen.frame.maxY - screen.visibleFrame.maxY
        return CGRect(x: bounds.minX, y: bounds.minY + top, width: bounds.width, height: bounds.height - top)
    }

    private static func screen(of display: CGDirectDisplayID) -> NSScreen? {
        NSScreen.screens.first { ($0.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? NSNumber)?.uint32Value == display }
    }

    private func open() async throws {
        closing?.cancel()
        closing = nil
        if let opening {
            return try await opening.value
        }
        guard bounds == nil else {
            return
        }
        let task = Task {
            try await create()
        }
        opening = task
        defer {
            opening = nil
        }
        try await task.value
    }

    private func create() async throws {
        let before = physicalScreens()
        guard let origin = AgentScreenPlan.origin(beside: before.map(\.bounds)),
              let made = VirtualDisplay(name: Self.name, width: UInt32(AgentScreenPlan.size.width), height: UInt32(AgentScreenPlan.size.height)) else {
            throw Self.refusal(.unsupported)
        }
        display = made
        let id = made.displayID
        // NSScreen follows a moment after the window server.
        guard await Self.until({ CGDisplayIsOnline(id) != 0 && Self.screen(of: id) != nil }),
              Self.arrange(id, at: origin, keeping: before),
              await Self.until({ CGDisplayBounds(id).origin == origin && CGDisplayMirrorsDisplay(id) == kCGNullDirectDisplay }),
              physicalScreens() == before else {
            made.close()
            display = nil
            // macOS restores the screens itself once the display is gone; this is for when it did not.
            if await !Self.until({ CGDisplayIsOnline(id) == 0 && self.physicalScreens() == before }) {
                _ = Self.arrange(nil, at: .zero, keeping: before)
            }
            throw AgentError("macOS did not take the agents' screen", code: Self.code)
        }
    }

    /// Places the display and names every other one's own place with it, so macOS moves none of them.
    private static func arrange(_ id: CGDirectDisplayID?, at origin: CGPoint, keeping screens: [Physical]) -> Bool {
        var configuration: CGDisplayConfigRef?
        guard CGBeginDisplayConfiguration(&configuration) == .success, let configuration else {
            return false
        }
        if let id {
            CGConfigureDisplayMirrorOfDisplay(configuration, id, kCGNullDirectDisplay)
            CGConfigureDisplayOrigin(configuration, id, Int32(origin.x), Int32(origin.y))
        }
        for screen in screens {
            CGConfigureDisplayOrigin(configuration, screen.id, Int32(screen.bounds.minX), Int32(screen.bounds.minY))
        }
        return CGCompleteDisplayConfiguration(configuration, .forSession) == .success
    }

    private static func until(_ holds: () -> Bool) async -> Bool {
        for _ in 0..<60 {
            if holds() {
                return true
            }
            try? await Task.sleep(for: .milliseconds(50))
        }
        return holds()
    }

    private func physicalScreens() -> [Physical] {
        var count: UInt32 = 0
        var ids = [CGDirectDisplayID](repeating: 0, count: 16)
        CGGetActiveDisplayList(UInt32(ids.count), &ids, &count)
        // The main screen comes first in the list, and it is the one that a homeless window goes to.
        return ids.prefix(Int(count)).filter { $0 != display?.displayID }.map {
            Physical(id: $0, bounds: CGDisplayBounds($0), pixelsWide: CGDisplayPixelsWide($0))
        }
    }

    private func screensChanged() {
        guard opening == nil, let display else {
            return
        }
        guard bounds != nil, problem == nil, CGDisplayMirrorsDisplay(display.displayID) == kCGNullDirectDisplay else {
            Task {
                await sendAllHome()
            }
            return
        }
        // A real screen came, went or moved, so the corner this one hangs from is elsewhere.
        let screens = physicalScreens()
        if let origin = AgentScreenPlan.origin(beside: screens.map(\.bounds)), bounds?.origin != origin {
            _ = Self.arrange(display.displayID, at: origin, keeping: screens)
        }
    }

    private func closeIfEmpty() {
        guard guests.isEmpty, display != nil else {
            return
        }
        closing?.cancel()
        closing = Task {
            try? await Task.sleep(for: Self.linger)
            guard !Task.isCancelled, guests.isEmpty, opening == nil else {
                return
            }
            display?.close()
            display = nil
        }
    }

    // MARK: - Moving a window

    private static func move(_ window: HeldElement, to frame: CGRect, resizing: Bool) async {
        _ = await AX.offMain { set(window, to: frame, resizing: resizing) }
    }

    private nonisolated static func put(_ window: HeldElement, back moved: MovedWindow, on screens: [CGRect]) -> Bool {
        let home = AgentScreenPlan.home(for: moved.frame, on: screens)
        return set(window, to: home, resizing: AX.frame(window.element)?.size != home.size)
    }

    /// False when the app did not take the place.
    private nonisolated static func set(_ window: HeldElement, to frame: CGRect, resizing: Bool) -> Bool {
        var origin = frame.origin
        var size = frame.size
        guard let position = AXValueCreate(.cgPoint, &origin), let extent = AXValueCreate(.cgSize, &size) else {
            return false
        }
        let placed = AXUIElementSetAttributeValue(window.element, kAXPositionAttribute as CFString, position)
        guard placed == .success else {
            return false
        }
        if resizing {
            AXUIElementSetAttributeValue(window.element, kAXSizeAttribute as CFString, extent)
            // An app keeps a window that grew within its screen by moving it.
            AXUIElementSetAttributeValue(window.element, kAXPositionAttribute as CFString, position)
        }
        return true
    }

    private static func refusal(_ problem: Problem) -> AgentError {
        switch problem {
        case .unsupported:
            AgentError("this macOS makes no screen for agents", code: code)
        case .sharedSpaces:
            AgentError("the agents' screen needs \"Displays have separate Spaces\" in System Settings, Desktop & Dock", code: code)
        }
    }
}

private extension CGSize {
    func fits(_ other: CGSize) -> Bool {
        other.width <= width && other.height <= height
    }
}
