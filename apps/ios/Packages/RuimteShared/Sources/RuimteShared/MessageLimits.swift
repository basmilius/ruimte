import Foundation
import RuimtePulsar

/// What one message to a chat holds at most, for the composer and for the share extension that fills a draft.
public enum MessageLimits {
    public static let files = WireConstants.chatAttachmentsMaxCount
    public static let bytes = WireConstants.chatAttachmentsMaxBytes
    public static let characters = 120_000
    /// Longer text goes along as a file.
    public static let inlineTextBytes = 32 * 1024

    public static func attachmentProblem(count: Int, bytes: Int) -> String? {
        if count > files { return String(localized: "Choose up to 8 files per message.", bundle: .module) }
        if bytes > Self.bytes { return String(localized: "At most 10 MiB in total per message.", bundle: .module) }
        return nil
    }

    public static func textProblem(_ text: String) -> String? {
        guard text.utf16.count > characters else { return nil }
        return String(localized: "Messages can contain at most 120,000 characters.", bundle: .module)
    }
}
