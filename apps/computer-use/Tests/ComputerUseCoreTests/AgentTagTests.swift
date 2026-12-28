import Testing

@testable import ComputerUseCore

/// The same table is in the client's `accent-contrast.test.ts`: a project's color wears the same words on both sides.
private let inkTable: [(color: String, ink: String)] = [
    ("#155dfc", "#ffffff"),
    ("#7c74ff", "#18181b"),
    ("#f5b83d", "#18181b"),
    ("#e5484d", "#18181b"),
    ("#30a46c", "#18181b"),
    ("#8e4ec6", "#ffffff"),
    ("#000000", "#ffffff"),
    ("#ffffff", "#18181b"),
    ("#767676", "#ffffff"),
]

@Test func inkFollowsTheTableOfTheClient() throws {
    for row in inkTable {
        let color = try #require(ProjectColor(hex: row.color))
        #expect(color.ink == ProjectColor(hex: row.ink), "\(row.color)")
    }
}

@Test func inkStaysLegibleOnEveryColor() {
    var least = Double.infinity
    for red in stride(from: UInt32(0), through: 255, by: 15) {
        for green in stride(from: UInt32(0), through: 255, by: 15) {
            for blue in stride(from: UInt32(0), through: 255, by: 15) {
                let color = ProjectColor(rgb: red << 16 | green << 8 | blue)
                least = min(least, color.contrast(with: color.ink))
            }
        }
    }
    #expect(least >= 4.2)
}

@Test func aColorIsSixHexDigits() {
    for hex in ["", "155dfc", "#15f", "#155dfg", "#155dfc0", "#+55dfc"] {
        #expect(ProjectColor(hex: hex) == nil, "\(hex)")
    }
}

@Test func aSecondAgentWithTheSameNameIsNumbered() {
    let tags = ["Mail", nil, "Mail", "Mail", nil].map { AgentTag(name: $0) }
    #expect(AgentTag.names(of: tags, unnamed: "Agent") == ["Mail", "Agent", "Mail 2", "Mail 3", "Agent 2"])
}

@Test func aRequestWithoutNameOrColorKeepsTheTag() {
    var request = Request(command: "state")
    #expect(request.tag == nil)
    request.name = ""
    request.color = "blue"
    #expect(request.tag == AgentTag(name: nil, color: .standard))
}
