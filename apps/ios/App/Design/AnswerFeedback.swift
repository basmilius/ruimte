import UIKit

/// What a person feels once the machine said whether their answer landed. Played by hand and not with
/// `sensoryFeedback`, since the card that was answered is gone by then.
enum AnswerFeedback {
    case success
    case error

    @MainActor static func play(_ feedback: AnswerFeedback) {
        UINotificationFeedbackGenerator().notificationOccurred(feedback == .success ? .success : .error)
    }
}
