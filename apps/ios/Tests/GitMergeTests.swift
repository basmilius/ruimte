import XCTest

@testable import Ruimte

/// `AdecorePortTests` holds the merge to a fixture that is written again with every `@adecore/merge`. A machine answers
/// `git.resolveAi` by fingerprint, so the ones written out here have to stay what machines from 0.18.0 on send.
final class GitMergeTests: XCTestCase {
    private func summary(_ blocks: [MergeBlock]) -> [String] {
        blocks.map {
            "\($0.kind.rawValue) \($0.base.count) \($0.ours.count) \($0.theirs.count) \(ThreeWayMerge.fingerprint($0))"
        }
    }

    func testAFingerprintStaysWhatAMachineSends() {
        XCTAssertEqual(
            summary(
                ThreeWayMerge.splitBlocks(
                    base: ["a", "b", "c"], ours: ["a", "ours", "c"], theirs: ["a", "theirs", "c"])),
            ["stable 1 1 1 26cf67bf", "conflict 1 1 1 a0cfec7f", "stable 1 1 1 2f4023ff"])
        XCTAssertEqual(
            summary(ThreeWayMerge.splitBlocks(base: ["a"], ours: ["é", "日本"], theirs: ["😀"])),
            ["conflict 1 2 1 d9b90e82"])
        XCTAssertEqual(ThreeWayMerge.splitBlocks(base: [], ours: [], theirs: []), [])
        XCTAssertEqual(
            summary(
                ThreeWayMerge.splitBlocks(
                    base: ["x", "y", "z", "w", "v"], ours: ["x", "y2", "z", "w", "v", "u"],
                    theirs: ["q", "x", "y3", "z", "w"])),
            [
                "theirs 0 0 1 47a5f7f0", "stable 1 1 1 20b8223f", "conflict 1 1 1 2270a7a0", "stable 2 2 2 13b42c0b",
                "theirs 1 1 0 25114263", "ours 0 1 0 22f7b9e0",
            ])
    }

    func testBothSidesOfAConflictStandInTheOrderAPersonPicks() {
        let blocks = ThreeWayMerge.splitBlocks(
            base: ["a", "b"], ours: ["a", "ours", "b"], theirs: ["a", "theirs", "b"])
        XCTAssertEqual(ThreeWayMerge.bothLines(blocks[1], oursFirst: true), ["ours", "theirs"])
        XCTAssertEqual(ThreeWayMerge.bothLines(blocks[1], oursFirst: false), ["theirs", "ours"])
    }
}
