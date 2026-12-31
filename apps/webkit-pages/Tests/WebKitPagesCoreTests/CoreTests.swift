import Foundation
import Testing
@testable import WebKitPagesCore

@Test func aKeyKeepsItsPlaceAndItsCharacter() {
    #expect(KeyCodes.code("KeyA") == 0)
    #expect(KeyCodes.code("ArrowUp") == 126)
    #expect(KeyCodes.code("") == nil)
    #expect(KeyCodes.text(of: "a") == "a")
    #expect(KeyCodes.text(of: "F") == "F")
    #expect(KeyCodes.text(of: "F1") == "\u{f704}")
    #expect(KeyCodes.text(of: "Enter") == "\r")
}

@Test func everyWayToWriteThisMachineIsRefusedOnThePortAndNoOther() throws {
    let rules = try #require(try JSONSerialization.jsonObject(with: Data(PortRules.json(refusing: [4210]).utf8)) as? [[String: Any]])
    let filters = rules.compactMap { ($0["trigger"] as? [String: Any])?["url-filter"] as? String }
    let blocked = { (url: String) in filters.contains { url.range(of: $0, options: .regularExpression) != nil } }
    for url in ["http://localhost:4210/", "ws://127.0.0.1:4210/a", "http://[::1]:4210/", "http://me@localhost.:4210/?a", "http://127.1.2.3:4210/"] {
        #expect(blocked(url), "\(url)")
    }
    for url in ["http://localhost:42100/", "http://localhost:3000/?at=localhost:4210/", "https://example.com:4210/"] {
        #expect(!blocked(url), "\(url)")
    }
}

@Test func noPortsStillGiveAListThatCompiles() {
    #expect(PortRules.json(refusing: []).contains("ruimte-none"))
}
