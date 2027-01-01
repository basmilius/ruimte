import Foundation
import RuimteWatchLink

/// One answer a person gave, from the tap until its outcome is known. There is never more than one.
public struct WatchExchange: Equatable, Sendable {
    public enum Subject: Equatable, Sendable {
        case request(WatchRequest)
        case chat(WatchAgent)

        public var machineID: String {
            switch self {
            case .request(let request): request.machineID
            case .chat(let agent): agent.machineID
            }
        }
    }

    public enum Act: Equatable, Sendable {
        case allow
        case deny
        case answer
        case reply
        case show
    }

    public enum State: Equatable, Sendable {
        case sending
        case done
        /// Nothing was done, and the agent still waits.
        case failed(Failure)
        /// No answer came back, so it may have been done. Only a new read settles it.
        case unconfirmed
        /// That read is under way.
        case settling
        case answeredElsewhere
        case changed
    }

    public enum Failure: Equatable, Sendable {
        case phone
        case machineOffline
        case tooLate
        case refused
        case signedOut
        case oldPhone
    }

    public let commandID: String
    public let subject: Subject
    public let act: Act
    public internal(set) var state: State

    public var underWay: Bool { state == .sending || state == .settling }
}
