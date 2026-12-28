/// What a link to a machine went through, for a crash report. Never a payload, an address or a machine's name.
public enum LinkProblem: Equatable, Sendable {
    /// A link that was open closed without this phone letting it go.
    case dropped
    case timeout(request: String)
    /// The machine runs another wire version than this app.
    case refused(mismatch: ProtocolMismatch)
}

/// The values `protocolMismatch` in `packages/contracts` names.
public enum ProtocolMismatch: String, Sendable {
    case daemonOlder = "daemon-older"
    case daemonNewer = "daemon-newer"
}

/// A step a link to a machine took, as a breadcrumb under a later report. Fixed words only, like a problem.
public enum LinkMoment: String, Sendable {
    case connecting
    case opened
    case closed
    case released
    /// Just before a direct link's peer connection is closed, which waits on WebRTC's own threads.
    case closingPeer = "closing-peer"
}

/// Where the transport hands its problems. The package reports nowhere itself; the app sets the reporter once.
public enum LinkProblems {
    private static let reporter = Listener<LinkProblem>()
    private static let trail = Listener<LinkMoment>()

    public static func setTrail(_ note: @escaping @Sendable (LinkMoment) -> Void) {
        trail.set(note)
    }

    static func note(_ moment: LinkMoment) {
        trail.hear(moment)
    }

    /// Takes the place of the reporter within a task, so tests that run side by side each hear their own.
    @TaskLocal static var observer: (@Sendable (LinkProblem) -> Void)?

    public static func setReporter(_ report: @escaping @Sendable (LinkProblem) -> Void) {
        reporter.set(report)
    }

    static func report(_ problem: LinkProblem) {
        if let observer {
            observer(problem)
            return
        }
        reporter.hear(problem)
    }
}
