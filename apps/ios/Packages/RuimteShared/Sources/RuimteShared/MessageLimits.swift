/// What one message to a chat holds at most, for the composer and for the share extension that fills a draft.
public enum MessageLimits {
    public static let files = 8
    public static let bytes = 10 * 1024 * 1024
    public static let characters = 120_000
    /// Longer text goes along as a file.
    public static let inlineTextBytes = 32 * 1024
}
