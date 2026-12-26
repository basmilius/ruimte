import Testing

@testable import RuimteShared

@Test func aMessageAtItsLimitsHasNoProblem() {
    #expect(MessageLimits.attachmentProblem(count: MessageLimits.files, bytes: MessageLimits.bytes) == nil)
    #expect(MessageLimits.textProblem(String(repeating: "a", count: MessageLimits.characters)) == nil)
}

@Test func aMessageOverALimitNamesIt() {
    #expect(
        MessageLimits.attachmentProblem(count: MessageLimits.files + 1, bytes: MessageLimits.bytes + 1)
            == "Choose up to 8 files per message.")
    #expect(
        MessageLimits.attachmentProblem(count: 1, bytes: MessageLimits.bytes + 1)
            == "At most 10 MiB in total per message.")
    // The machine counts UTF-16 units, and this emoji takes two.
    #expect(
        MessageLimits.textProblem(String(repeating: "👍", count: MessageLimits.characters / 2 + 1))
            == "Messages can contain at most 120,000 characters.")
}
