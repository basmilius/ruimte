import Testing

@testable import RuimteShared

@Test func aNoteReadsItsOldPaperBeforeItsAccentAndTheDefaultWithoutEither() {
    #expect(
        ["yellow", "green", "blue", "pink", "gray"].map { RuimteColors.notePaper(accent: nil, color: $0) } == [
            "yellow", "green", "blue", "pink", "neutral",
        ])
    #expect(RuimteColors.notePaper(accent: "red", color: "green") == "green")
    #expect(RuimteColors.notePaper(accent: "teal", color: "chartreuse") == "teal")
    #expect(RuimteColors.notePaper(accent: "#ff0000", color: nil) == nil)
    #expect(RuimteColors.notePaper(accent: "", color: "") == nil)
    for accent in RuimteColors.nodeAccentNames {
        #expect(RuimteColors.notePaper(accent: accent, color: nil) == accent)
    }
}

/// `note-paper.test.ts` in the client holds the colors of these papers to the desktop's.
@Test func everyAccentHasAPaperAndANoteWithoutOneIsYellow() {
    #expect(RuimteColors.nodeAccentNames.count == 17)
    #expect(Set(RuimteColors.nodeAccentNames) == Set(RuimteColors.nodeAccents.keys))
    #expect(Set(RuimteColors.notePapers.keys) == Set(RuimteColors.nodeAccentNames + ["neutral"]))
    #expect(RuimteColors.notePaperToken(accent: nil, color: nil) == RuimteColors.notePapers["yellow"])
}
