import AppKit
import ApplicationServices
import ComputerUseCore

extension Agent {
    /// One element whole, where a state cuts its text.
    func read(_ app: NSRunningApplication, _ request: Request) async throws -> [String: Any] {
        guard let index = request.element else {
            throw AgentError("read needs element N")
        }
        try checkSession(request)
        let element = try snapshot(for: app).element(index)
        guard let info = ElementInfo.read(element) else {
            throw AgentError("element \(index) is gone; run `cu state` again")
        }
        begin(app, request, window: actionWindow(app, request))
        defer {
            overlay.finishAction()
        }
        overlay.show(ActionLook(state: .look, target: targetName(element, app)))
        var result: [String: Any] = ["app": Targets.descriptor(app), "element": index, "role": info.roleName]
        let texts: [(String, String?)] = [
            ("title", info.title), ("value", info.value), ("description", info.description),
            ("placeholder", info.placeholder), ("identifier", info.identifier),
        ]
        for (key, text) in texts {
            if let text {
                result[key] = text
            }
        }
        if let frame = info.frame {
            result["frame"] = ["x": Double(frame.minX), "y": Double(frame.minY), "width": Double(frame.width), "height": Double(frame.height)]
        }
        return result
    }

    /// Reads the app again and again until the condition holds or the time is up, looking at its window
    /// throughout, and answers with the state at the end either way.
    func wait(_ app: NSRunningApplication, _ request: Request) async throws -> [String: Any] {
        let condition = try WaitCondition(request)
        let timeout = min(max(request.timeout ?? WaitCondition.defaultTimeout, 0), WaitCondition.maxTimeout)
        try checkSession(request)
        var watched: AXUIElement?
        if case let .value(index, _) = condition {
            watched = try snapshot(for: app).element(index)
        }
        let watchedWindow = snapshots[app.processIdentifier]?.window
        begin(app, request, window: actionWindow(app, request))
        defer {
            overlay.finishAction()
        }
        overlay.show(ActionLook(state: .look, target: Targets.name(app)))
        let clock = ContinuousClock()
        let started = clock.now
        let deadline = started + .seconds(timeout)
        let met: Bool
        if let watched {
            let result = try await ValueWait.run(
                deadline: deadline,
                interval: .milliseconds(250),
                observe: { AXValueWait.observe(watched, pid: app.processIdentifier, wake: $0) },
                read: {
                    try checkSession(request)
                    try checkRead(app, window: watchedWindow)
                    return AX.describe(AX.attribute(watched, kAXValueAttribute))
                },
                matches: { condition.holds(nil, value: $0) }
            )
            met = result.met
        } else {
            while true {
                try checkSession(request)
                // A poll of an app that hangs would hold up every agent, and tells nothing.
                let answers = await AX.answers(app.processIdentifier)
                let elements = !answers ? nil : walkKeyWindow(app, expected: watchedWindow, maxElements: Self.searchLimit)?.elements
                if condition.holds(elements, value: nil) {
                    met = true
                    break
                }
                if clock.now >= deadline {
                    met = false
                    break
                }
                try await clock.sleep(until: min(deadline, clock.now + .milliseconds(250)))
            }
        }
        try checkSession(request)
        let waited = clock.now - started
        var result: [String: Any] = [
            "app": Targets.descriptor(app),
            "met": met,
            "condition": condition.summary,
            "waited": (waited / .milliseconds(100)).rounded() / 10,
        ]
        do {
            result["state"] = try await buildState(app, request, expected: watchedWindow)
        } catch let error as AgentError {
            result["state"] = ["error": error.message]
        }
        return result
    }
}
