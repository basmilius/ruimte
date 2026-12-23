import Foundation
import Observation

/// Where an intent, a control or a quick action asks the app to go. The intent runs in the app's process, maybe before
/// a window stands there, so the request waits for the first window that can take it.
@MainActor @Observable final class AppDoor {
    enum Place: Equatable {
        case voice
        /// With a project, the chat starts there unless the person picks another place.
        case newChat(ProjectEntity?)
        case needsYou
        case project(ProjectEntity)
    }

    struct Request: Equatable {
        let place: Place
        let at: Date
    }

    static let shared = AppDoor()
    /// A request older than this belongs to a moment that passed, such as one made before signing in.
    static let waitsFor: TimeInterval = 60

    private(set) var request: Request?

    func open(_ place: Place, at date: Date = .now) { request = Request(place: place, at: date) }

    /// Hands the request to one window.
    func take(now: Date = .now) -> Place? {
        defer { request = nil }
        guard let request, now.timeIntervalSince(request.at) < Self.waitsFor else { return nil }
        return request.place
    }
}
