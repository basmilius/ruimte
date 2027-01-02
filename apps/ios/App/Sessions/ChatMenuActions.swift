import Foundation

extension ChatModel {
    /// Puts text in the draft for the person to send, after what they already wrote, as the desktop's plan panel
    /// offers a plan's results.
    func offerDraft(_ text: String) {
        let current = draft.trimmingCharacters(in: .whitespacesAndNewlines)
        draft = current.isEmpty ? text : draft + "\n\n" + text
        composition.selection = NSRange(location: (draft as NSString).length, length: 0)
    }
}
