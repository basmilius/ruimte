import RuimteIntelligentUI
import RuimtePulsar
import RuimteShared
import SceneKit
import SwiftUI
import UIKit
import XCTest

@testable import Ruimte

final class IntelligentUIPresentationTests: XCTestCase {
    func testChoiceJumpKeepsExactSourceAndRejectsIncompleteOrigins() throws {
        let origin = choice(itemID: "item", blockID: "block", revision: "revision")
        let jump = try XCTUnwrap(UiChoiceJump(origin))
        XCTAssertEqual(jump.itemID, "item")
        XCTAssertEqual(jump.blockID, "block")
        XCTAssertEqual(jump.revision, "revision")
        XCTAssertNotEqual(jump.nonce, UiChoiceJump(origin)?.nonce)
        XCTAssertNil(UiChoiceJump(choice(itemID: "item", blockID: "", revision: "")))
        XCTAssertNil(UiChoiceJump(choice(itemID: "", blockID: "block", revision: "revision")))
        XCTAssertNil(UiChoiceJump(choice(itemID: "item", blockID: "", revision: "revision")))
        XCTAssertNil(UiChoiceJump(choice(itemID: "item", blockID: "block", revision: "")))
    }

    func testTheRendererOnlyNamesComponentsTheCatalogHas() {
        XCTAssertTrue(UiCatalog.literalParents.isSubset(of: UiCatalog.components))
        XCTAssertTrue(UiCatalog.chips.subtracting(["Ref"]).isSubset(of: UiCatalogData.links))
        XCTAssertTrue(UiCatalog.chips.isSubset(of: UiCatalog.components))
    }

    func testACalloutRunsItsTitleIntoItsWords() throws {
        func lead(_ title: String) throws -> String? {
            UiCalloutView.lead(try node(#"{"id":"c","type":"Callout","props":{"title":"\#(title)"}}"#))
        }
        XCTAssertEqual(try lead("One thing left"), "One thing left.")
        XCTAssertEqual(try lead("Ready?"), "Ready?")
        XCTAssertNil(try lead(""))
    }

    /// Which parts a block has, what names it and whether a card stands around it, against the desktop's own function.
    func testABlockIsLaidOutAsOnTheDesktop() throws {
        let url = try XCTUnwrap(
            Bundle(for: Self.self).url(forResource: "intelligent-ui-presentation", withExtension: "json"))
        for fixture in try XCTUnwrap(JSONValue.decode(Data(contentsOf: url)).arrayValue) {
            let name = fixture["name"]?.stringValue ?? ""
            let layout = UiBlockLayout(UiNode.list(fixture["nodes"]?.arrayValue ?? []))
            let wanted = try XCTUnwrap(fixture["layout"], name)
            XCTAssertEqual(layout.summary?.id, wanted["summary"]?.stringValue, name)
            XCTAssertEqual(layout.main?.id, wanted["main"]?.stringValue, name)
            XCTAssertEqual(layout.named, wanted["named"]?.boolValue, name)
            XCTAssertEqual(layout.loose, wanted["loose"]?.boolValue, name)
            let parts = wanted["parts"]?.arrayValue ?? []
            XCTAssertEqual(
                layout.parts.map { $0.nodes.map(\.id) },
                parts.map { ($0["nodes"]?.arrayValue ?? []).compactMap(\.stringValue) }, name)
            XCTAssertEqual(layout.parts.map { "\($0.kind)" }, parts.map { $0["kind"]?.stringValue ?? "" }, name)
            // The rows of a Timeline reach the edges on the desktop only.
            let compared = layout.parts.indices.filter { layout.parts[$0].nodes.first?.type != "Timeline" }
            XCTAssertEqual(
                compared.map { layout.parts[$0].flush }, compared.map { parts[$0]["flush"]?.boolValue == true }, name)
        }
    }

    func testAChipCopiesTheHashOfACommitAndTheTitleOfANode() throws {
        let commit = try node(#"{"id":"c","type":"Commit","props":{"sha":"30e7316aa"}}"#)
        XCTAssertEqual(UiLinkFace(commit, label: "fix: a bug").copy.text, "30e7316aa")
        XCTAssertEqual(UiLinkFace(commit, label: "fix: a bug").full, "fix: a bug")
        let linked = try node(#"{"id":"n","type":"Node","props":{"id":"node-1"}}"#)
        XCTAssertEqual(UiLinkFace(linked, label: "Notes").copy.text, "Notes")
    }

    func testKeysStandInASentenceAndAnOpenDiffDoesNot() throws {
        XCTAssertTrue(UiCatalog.isInline(try node(#"{"id":"k","type":"Keys","props":{}}"#)))
        XCTAssertTrue(UiCatalog.isInline(try node(#"{"id":"d","type":"Diff","props":{"path":"a.ts"}}"#)))
        XCTAssertFalse(UiCatalog.isInline(try node(#"{"id":"d","type":"Diff","props":{"path":"a.ts","open":true}}"#)))
        XCTAssertFalse(UiCatalog.isInline(try node(#"{"id":"c","type":"Changes","props":{}}"#)))
    }

    func testANodeHasALinkTargetWhereTheCatalogLinksIt() throws {
        XCTAssertTrue(UiCatalog.hasLinkTarget(try node(#"{"id":"c","type":"Change","props":{"path":"a.ts"}}"#)))
        XCTAssertTrue(UiCatalog.hasLinkTarget(try node(#"{"id":"l","type":"Leaf","props":{"path":"a.ts"}}"#)))
        XCTAssertFalse(UiCatalog.hasLinkTarget(try node(#"{"id":"l","type":"Leaf","props":{}}"#)))
        XCTAssertTrue(UiCatalog.hasLinkTarget(try node(#"{"id":"b","type":"CodeBlock","props":{"file":"a.ts"}}"#)))
        XCTAssertFalse(UiCatalog.hasLinkTarget(try node(#"{"id":"b","type":"CodeBlock","props":{}}"#)))
        XCTAssertFalse(UiCatalog.hasLinkTarget(try node(#"{"id":"c","type":"Changes","props":{}}"#)))
        XCTAssertTrue(UiCatalog.hasLinkTarget(try node(#"{"id":"f","type":"Finding","props":{"path":"a.ts"}}"#)))
        XCTAssertFalse(UiCatalog.hasLinkTarget(try node(#"{"id":"r","type":"Ref","props":{"url":"https://a.b"}}"#)))
        let block = try node(#"{"id":"b","type":"CodeBlock","props":{"file":"src/total.ts","start":12}}"#)
        XCTAssertEqual(UiLinkFace(block, label: nil).full, "src/total.ts:12")
        XCTAssertEqual(UiLinkFace(block, label: nil).name, "total.ts")
    }

    @MainActor func testARefIsAChipOnlyWhenItsAddressOpens() throws {
        let block = JSONValue.object(["id": .string("b"), "complete": .bool(true)])
        let context = UiRenderContext(
            model: UiBlockModel(chatID: "chat", itemID: "item", block: block) { _, _ in .object([:]) },
            local: UiBlockLocal(), host: UiHost(), written: [], layout: UiBlockLayout([]), catalogVersion: 1)
        let state = { (url: String) in
            UiLinkState.of(
                try self.node(#"{"id":"r","type":"Ref","props":{"url":"\#(url)"}}"#), context: context)
        }
        XCTAssertEqual(try state("https://ruimte.app/docs"), .chip(label: nil))
        XCTAssertEqual(try state("javascript:alert(1)"), .plain(reason: nil))
        XCTAssertEqual(try state(""), .plain(reason: nil))
        XCTAssertEqual(try state("https://:8888/docs"), .plain(reason: nil))
    }

    @MainActor func testABlockThatMayNotAskKeepsTheInputsOfItsQueriesClosed() throws {
        let block = try JSONValue.decode(
            Data(
                #"""
                {"id":"b","revision":"1","complete":true,
                 "queries":{"$git":{"source":"git.status","args":{},"expression":{"kind":"object",
                    "fields":{"repo":{"kind":"reference","name":"$repo"}}}}},
                 "nodes":[
                    {"id":"repo","type":"Select","complete":true,"bindings":{"value":"$repo"}},
                    {"id":"name","type":"Input","complete":true,"bindings":{"value":"$name"}},
                    {"id":"set","type":"Button","complete":true,"expressions":{"action":{"kind":"call","name":"Set",
                        "args":[{"kind":"reference","name":"$repo"},{"kind":"literal","value":"b"}]}}},
                    {"id":"resetName","type":"Button","complete":true,"expressions":{"action":{"kind":"call",
                        "name":"Reset","args":[{"kind":"reference","name":"$name"}]}}},
                    {"id":"resetAll","type":"Button","complete":true,"expressions":{"action":{"kind":"call",
                        "name":"Reset","args":[]}}}]}
                """#.utf8))
        let context = { (asks: Bool) in
            var host = UiHost()
            host.asks = asks
            return UiRenderContext(
                model: UiBlockModel(chatID: "chat", itemID: "item", block: block) { _, _ in .object([:]) },
                local: UiBlockLocal(), host: host, written: [], layout: UiBlockLayout([]), catalogVersion: 1)
        }
        let input = { (id: String) in
            try self.node(#"{"id":"\#(id)","type":"Select","complete":true,"bindings":{"value":"a"}}"#)
        }
        let button = { (id: String) in try self.node(#"{"id":"\#(id)","type":"Button","complete":true}"#) }

        let closed = context(false)
        XCTAssertFalse(closed.editable(try input("repo")))
        XCTAssertTrue(closed.editable(try input("name")))
        XCTAssertFalse(closed.runnable(try button("set")))
        XCTAssertTrue(closed.runnable(try button("resetName")))
        XCTAssertFalse(closed.runnable(try button("resetAll")))
        XCTAssertFalse(closed.live)

        let open = context(true)
        XCTAssertTrue(open.editable(try input("repo")))
        XCTAssertTrue(open.runnable(try button("set")))
        XCTAssertTrue(open.runnable(try button("resetAll")))
        XCTAssertTrue(open.live)
    }

    func testKeyCapsPrintAsThePlatformDoes() {
        XCTAssertEqual(UiKeyCaps.caps("mod+K"), ["⌘", "K"])
        XCTAssertEqual(UiKeyCaps.caps("Mod + shift + p"), ["⇧", "⌘", "P"])
        XCTAssertEqual(UiKeyCaps.caps("ctrl+alt+shift+cmd+enter"), ["⌃", "⌥", "⇧", "⌘", "↩"])
        XCTAssertEqual(UiKeyCaps.caps("esc"), ["Esc"])
        XCTAssertEqual(UiKeyCaps.caps("mod++"), ["⌘", "+"])
        XCTAssertEqual(UiKeyCaps.caps("g+g"), ["g", "g"])
        XCTAssertEqual(UiKeyCaps.caps("mod+PageDown"), ["⌘", "PageDown"])
        XCTAssertEqual(UiKeyCaps.caps("f5"), ["F5"])
        XCTAssertEqual(UiKeyCaps.caps("  "), [])
        XCTAssertEqual(UiKeyCaps.spoken(["⇧", "⌘", "K"]), "Shift Command K")
    }

    private let patch = [
        "diff --git a/a.ts b/a.ts", "--- a/a.ts", "+++ b/a.ts", "@@ -1,3 +1,4 @@ function one() {", " keep", "-old",
        "+new", "+more", " tail", "@@ -20,2 +21,2 @@", " context", "-gone", "+back", "",
    ].joined(separator: "\n")

    func testAPatchIsCutToItsFirstLinesAndStillReadsAsAWholeOne() {
        XCTAssertEqual(UiPatch.clip(patch, limit: 200).patch, patch)
        XCTAssertFalse(UiPatch.clip(patch, limit: 8).clipped)
        let inside = UiPatch.clip(patch, limit: 3)
        XCTAssertTrue(inside.clipped)
        XCTAssertEqual(
            inside.patch.components(separatedBy: "\n"),
            [
                "diff --git a/a.ts b/a.ts", "--- a/a.ts", "+++ b/a.ts", "@@ -1,2 +1,2 @@ function one() {", " keep",
                "-old", "+new",
            ])
        let between = UiPatch.clip(patch, limit: 5)
        XCTAssertTrue(between.clipped)
        XCTAssertEqual(between.patch.components(separatedBy: "\n").last, " tail")
        XCTAssertTrue(between.patch.contains("@@ -1,3 +1,4 @@ function one() {"))
        XCTAssertFalse(between.patch.contains("@@ -20"))
        let added = ["@@ -5,2 +5,4 @@", "+one", "+two", " three", " four"].joined(separator: "\n")
        XCTAssertEqual(UiPatch.clip(added, limit: 2).patch.components(separatedBy: "\n").first, "@@ -4,0 +5,2 @@")
    }

    func testABlockAsksForItsFirstEightOpenDiffsThatClosed() throws {
        let diffs = (0..<10).map {
            #"{"id":"d\#($0)","type":"Diff","props":{"path":"a.ts","open":true},"complete":true}"#
        }
        let pane = try node(
            #"""
            {"id":"p","type":"Pane","props":{},"complete":true,"children":[
            {"id":"closed","type":"Diff","props":{"path":"a.ts"},"complete":true},
            {"id":"writing","type":"Diff","props":{"path":"a.ts","open":true},"complete":false},
            \#(diffs.joined(separator: ","))]}
            """#)
        XCTAssertEqual(UiOpenDiff.wanted([pane]), (0..<8).map { "d\($0)" })
    }

    func testAnOpenDiffShowsItsPatchOrWhyItStaysAChip() {
        XCTAssertEqual(UiOpenDiff.of(wanted: false, reading: .object(["state": .string("patch")])), .chip)
        XCTAssertEqual(UiOpenDiff.of(wanted: true, reading: nil), .reading)
        XCTAssertEqual(
            UiOpenDiff.of(wanted: true, reading: .object(["state": .string("patch"), "patch": .string(patch)])),
            .patch(patch, partial: false))
        XCTAssertEqual(
            UiOpenDiff.of(
                wanted: true,
                reading: .object(["state": .string("patch"), "patch": .string(patch), "truncated": .bool(true)])),
            .patch(patch, partial: true))
        let long = "@@ -1,300 +1,300 @@\n" + Array(repeating: " line", count: 300).joined(separator: "\n")
        guard
            case .patch(let cut, let partial) = UiOpenDiff.of(
                wanted: true, reading: .object(["state": .string("patch"), "patch": .string(long)]))
        else { return XCTFail("a long patch is still a patch") }
        XCTAssertTrue(partial)
        XCTAssertEqual(cut.components(separatedBy: "\n").count, UiOpenDiff.lines + 1)
        XCTAssertEqual(
            UiOpenDiff.of(
                wanted: true, reading: .object(["state": .string("refused"), "reason": .string("No such revision")])),
            .refused("No such revision"))
        XCTAssertEqual(
            UiOpenDiff.of(wanted: true, reading: .object(["state": .string("patch")])),
            .refused(String(localized: "Could not read this diff")))
    }

    func testAStatInWordsStandsAsWrittenAndANumberSplitsItsUnit() throws {
        let words = try XCTUnwrap(
            UiStatFigure(
                try node(#"{"id":"s","type":"Stat","props":{"label":"CI","value":"green","unit":"min","previous":3}}"#))
        )
        XCTAssertEqual(
            words, UiStatFigure(try node(#"{"id":"s","type":"Stat","props":{"label":"CI","value":"green"}}"#)))
        XCTAssertEqual(words.value, "green")
        XCTAssertNil(words.unit)
        XCTAssertNil(words.change)
        XCTAssertEqual(
            UiStatFigure(try node(#"{"id":"s","type":"Stat","props":{"label":"n","value":"42"}}"#))?.value, "42")
        XCTAssertNil(UiStatFigure(try node(#"{"id":"s","type":"Stat","props":{"label":"CI"}}"#)))
        let apart = try XCTUnwrap(
            UiStatFigure(
                try node(#"{"id":"s","type":"Stat","props":{"label":"CI","value":21,"unit":"min","previous":28}}"#)))
        XCTAssertEqual(apart.value, UiFormat.number(21))
        XCTAssertEqual(apart.unit, "min")
        XCTAssertEqual(apart.change, String(localized: "\("-7") from \("28")"))
        let hugging = try XCTUnwrap(
            UiStatFigure(
                try node(#"{"id":"s","type":"Stat","props":{"label":"Share","value":12,"unit":"%","previous":10}}"#)))
        XCTAssertEqual(hugging.value, UiFormat.number(12) + "%")
        XCTAssertNil(hugging.unit)
        XCTAssertEqual(hugging.change, String(localized: "\("+2") from \("10")"))
        let fromZero = try XCTUnwrap(
            UiStatFigure(try node(#"{"id":"s","type":"Stat","props":{"label":"New","value":4,"previous":0}}"#)))
        XCTAssertEqual(fromZero.change, String(localized: "\("+4") from \("0")"))
        let level = try XCTUnwrap(
            UiStatFigure(try node(#"{"id":"s","type":"Stat","props":{"label":"Same","value":4,"previous":4}}"#)))
        XCTAssertEqual(level.change, String(localized: "from \("4")"))
    }

    func testATrendIsDrawnOnAScaleOfItsOwn() {
        XCTAssertEqual(
            UiTrend.points([10, 30, 20]), [CGPoint(x: 0, y: 1), CGPoint(x: 0.5, y: 0), CGPoint(x: 1, y: 0.5)])
        XCTAssertEqual(UiTrend.points([5, 5]), [CGPoint(x: 0, y: 0.5), CGPoint(x: 1, y: 0.5)])
        XCTAssertEqual(UiTrend.points([5]), [])
    }

    func testATableSortsByAColumnAndKeepsEveryRowsPlace() throws {
        let table = try node(
            #"""
            {"id":"t","type":"Table","props":{"sort":"ms desc","rows":[
            {"job":"unit","ms":200,"state":"passed"},{"job":"Dom","ms":"n/a"},{"job":"build","ms":900,"state":"failed"},
            {"job":"apply"},{"job":"e2e 10","ms":200},{"job":"e2e 9","ms":50}]},"children":[
            {"id":"c1","type":"Column","props":{"key":"job"}},
            {"id":"c2","type":"Column","props":{"key":"ms","as":"duration"}},
            {"id":"c3","type":"Column","props":{"key":"state","as":"tag","tones":{"passed":"success","failed":"danger","odd":"loud"}}}]}
            """#)
        let columns = UiTableColumn.of(table)
        let rows = table.props["rows"]?.arrayValue?.compactMap(\.objectValue) ?? []
        XCTAssertEqual(columns[2].tones, ["passed": .success, "failed": .danger])
        XCTAssertEqual(UiTableSort.of("ms desc", columns: columns), UiTableSort(key: "ms", descending: true))
        XCTAssertEqual(UiTableSort.of(" job ", columns: columns), UiTableSort(key: "job", descending: false))
        XCTAssertEqual(UiTableSort.of("job ASC", columns: columns), UiTableSort(key: "job", descending: false))
        XCTAssertNil(UiTableSort.of("missing desc", columns: columns))
        XCTAssertNil(UiTableSort.of(nil, columns: columns))
        // A number stands before text and an empty cell last in either direction, and equal rows keep their order.
        XCTAssertEqual(UiTableSort.order(rows, column: columns[1], descending: true), [2, 0, 4, 5, 1, 3])
        XCTAssertEqual(UiTableSort.order(rows, column: columns[1], descending: false), [5, 0, 4, 2, 1, 3])
        XCTAssertEqual(UiTableSort.order(rows, column: columns[0], descending: false), [3, 2, 1, 5, 4, 0])
    }

    func testAPercentCellIsANumberAndAnEntryReadsItsKind() throws {
        let percent = UiTableColumn(key: "share", title: "Share", unit: nil, kind: .percent)
        XCTAssertTrue(percent.numeric)
        XCTAssertEqual(UiTableCell.of(.number(12.5), column: percent), .number(12.5, .percent))
        XCTAssertEqual(UiTableCell.of(.number(12.5), column: percent).text(column: percent), Format.percent(12.5))
        let text = #"{"id":"t","type":"$text","props":{"text":"262000"}}"#
        let duration = try XCTUnwrap(
            UiTableCell.of(
                entry: try node(
                    #"{"id":"e","type":"Entry","props":{"label":"ci","as":"duration"},"children":[\#(text)]}"#)))
        XCTAssertEqual(duration.cell, .number(262000, .duration))
        let date = try XCTUnwrap(
            UiTableCell.of(
                entry: try node(#"{"id":"e","type":"Entry","props":{"label":"at","as":"date"},"children":[\#(text)]}"#))
        )
        XCTAssertEqual(date.cell, .date(262000))
        XCTAssertNil(
            UiTableCell.of(entry: try node(#"{"id":"e","type":"Entry","props":{"label":"ci"},"children":[\#(text)]}"#)))
        let words = #"{"id":"t","type":"$text","props":{"text":"soon"}}"#
        XCTAssertNil(
            UiTableCell.of(
                entry: try node(
                    #"{"id":"e","type":"Entry","props":{"label":"ci","as":"bytes"},"children":[\#(words)]}"#)))
    }

    func testANumberFieldTakesOnlyANumberInsideItsRange() {
        XCTAssertEqual(UiNumberInput.parse(" 12 ", min: 1, max: 500), 12)
        XCTAssertEqual(UiNumberInput.parse("0,5", min: nil, max: nil), 0.5)
        XCTAssertEqual(UiNumberInput.parse("-3", min: nil, max: 0), -3)
        XCTAssertNil(UiNumberInput.parse("", min: nil, max: nil))
        XCTAssertNil(UiNumberInput.parse("12a", min: nil, max: nil))
        XCTAssertNil(UiNumberInput.parse("0", min: 1, max: 500))
        XCTAssertNil(UiNumberInput.parse("501", min: 1, max: 500))
        XCTAssertEqual(UiNumberInput.stepped(495, by: 10, min: 1, max: 500), 500)
        XCTAssertEqual(UiNumberInput.stepped(5, by: -10, min: 1, max: 500), 1)
        XCTAssertEqual(UiNumberInput.stepped(5, by: -10, min: nil, max: nil), -5)
    }

    func testCodeIsNumberedFromItsStartAndMarkedByThoseNumbers() throws {
        let lined = try XCTUnwrap(
            UiCodeBlockView.lines(try node(#"{"id":"c","type":"CodeBlock","props":{"start":98,"highlight":[99,100]}}"#))
        )
        XCTAssertEqual(lined.number(at: 0), 98)
        XCTAssertEqual((0..<3).map(lined.isMarked), [false, true, true])
        XCTAssertEqual(lined.digits(lines: 3), 3)
        let marked = try XCTUnwrap(
            UiCodeBlockView.lines(try node(#"{"id":"c","type":"CodeBlock","props":{"highlight":[2]}}"#)))
        XCTAssertEqual((0..<2).map(marked.isMarked), [false, true])
        XCTAssertNil(marked.digits(lines: 2))
        XCTAssertNil(UiCodeBlockView.lines(try node(#"{"id":"c","type":"CodeBlock","props":{"language":"ts"}}"#)))
        XCTAssertEqual(
            CodeLines.split(AttributedString("one\n\ntwo\n")).map { String($0.characters) }, ["one", "", "two", ""])
        XCTAssertEqual(UiCodeBlockView.language(ofFile: "src/Total.TS"), "ts")
        XCTAssertNil(UiCodeBlockView.language(ofFile: "Makefile"))
    }

    func testANodeChipShowsOnlyAStatusItKnows() {
        XCTAssertEqual(UiNodeStatus(rawValue: "needsYou"), .needsYou)
        XCTAssertNil(UiNodeStatus(rawValue: "paused"))
    }

    private func choice(itemID: String, blockID: String, revision: String) -> ChatUserItemUiChoice {
        ChatUserItemUiChoice(
            itemId: itemID, blockId: blockID, revision: revision, choiceId: "choice", label: "Yes", sourceAt: 0,
            older: false, at: 0)
    }

    private func node(_ json: String) throws -> UiNode {
        try XCTUnwrap(UiNode(JSONValue.decode(Data(json.utf8))))
    }

    /// A slider bound to `$count` and a summary that reads it, as the daemon compiles them.
    private let sliderBlock = #"""
        {"id":"b","catalogVersion":1,"start":0,"end":117,"complete":true,"defaults":{"$count":2},"queries":{},"revision":"r",
        "diagnostics":[],"fallback":"Count\nTotal 5","nodes":[
        {"id":"b:11","type":"Slider","props":{"min":0,"max":10},"expressions":{"value":{"kind":"reference","name":"$count"}},
        "bindings":{"value":"$count"},"complete":true,"fallback":"Count\n","start":11,"end":66,"children":[
        {"id":"b:52","type":"$text","props":{"text":"Count"},"expressions":{},"bindings":{},"children":[],"complete":true,"fallback":"Count","start":52,"end":57}]},
        {"id":"b:66","type":"Summary","props":{},"expressions":{},"bindings":{},"complete":true,"fallback":"Total\n","start":66,"end":117,"children":[
        {"id":"b:75","type":"$text","props":{"text":"Total "},"expressions":{},"bindings":{},"children":[],"complete":true,"fallback":"Total ","start":75,"end":81},
        {"id":"b:81","type":"$text","props":{},"expressions":{"text":{"kind":"reference","name":"$count"}},"bindings":{},"children":[],"complete":true,"fallback":"2","start":81,"end":107}]}]}
        """#

    func testWrittenTextIsProseAndAnExpressionStaysData() throws {
        let block = try JSONValue.decode(Data(sliderBlock.utf8))
        XCTAssertEqual(UiCatalog.writtenTexts(block["nodes"]?.arrayValue ?? []), ["b:52", "b:75"])
    }

    func testAComponentFromANewerDaemonFallsBackAloneBesideItsSiblings() throws {
        let calendar = try node(
            #"{"id":"m","type":"Calendar","props":{"days":[]},"fallback":"Mon\nTue"}"#)
        let flagged = try node(
            #"{"id":"n","type":"Calendar","props":{},"error":"unknown_component","fallback":"Mon\nTue"}"#)
        let sibling = try node(#"{"id":"s","type":"Summary","props":{}}"#)
        XCTAssertEqual(UiFallbackProblem.of(calendar, catalogVersion: 1), .unknown("Calendar"))
        XCTAssertEqual(UiFallbackProblem.of(flagged, catalogVersion: 1), .unknown("Calendar"))
        XCTAssertEqual(calendar.fallback, "Mon\nTue")
        XCTAssertNil(UiFallbackProblem.of(sibling, catalogVersion: 1))
        let unknown = try node(#"{"id":"x","type":"Gantt","props":{},"error":"unknown_component","fallback":"plan"}"#)
        let failed = try node(#"{"id":"y","type":"Stat","props":{},"error":"invalid_props","fallback":"Files"}"#)
        XCTAssertEqual(UiFallbackProblem.of(unknown, catalogVersion: 1), .unknown("Gantt"))
        XCTAssertEqual(UiFallbackProblem.of(failed, catalogVersion: 1), .failed)
        XCTAssertEqual(UiFallbackProblem.of(sibling, catalogVersion: 2), .unknown("Summary"))
    }

    func testACatalogComponentWithoutAViewHereShowsItsText() throws {
        let weather = try node(
            #"{"id":"w","type":"Weather","props":{"condition":"rain","temperature":12},"fallback":"Rain, 12°"}"#)
        XCTAssertEqual(UiFallbackProblem.of(weather, catalogVersion: 1), .unknown("Weather"))
        let project = try node(
            #"{"id":"p","type":"Project","props":{"id":"weather","name":"Weather"},"fallback":"Weather"}"#)
        XCTAssertEqual(UiFallbackProblem.of(project, catalogVersion: 1), .unknown("Project"))
        XCTAssertTrue(UiCatalog.undrawn.isSubset(of: UiCatalogData.components))
    }

    func testAWholeBlockReadsAsTextOnlyForItsOwnReasons() throws {
        let newer: JSONValue = .object(["catalogVersion": .number(2), "nodes": .array([])])
        XCTAssertEqual(UiBlockText.of(block: newer, evaluated: [], diagnostics: [], error: nil), .unreadable)
        let broken: JSONValue = .object([
            "catalogVersion": .number(1), "nodes": .array([]),
            "diagnostics": .array([.object(["code": .string("over_budget"), "message": .string("Too many nodes")])]),
        ])
        XCTAssertEqual(UiBlockText.of(block: broken, evaluated: [], diagnostics: [], error: nil), .tooLarge)
        let block = try JSONValue.decode(Data(sliderBlock.utf8))
        XCTAssertNil(UiBlockText.of(block: block, evaluated: [], diagnostics: [], error: nil))
        XCTAssertEqual(
            UiBlockText.of(
                block: block, evaluated: [],
                diagnostics: [
                    .object(["code": .string("budget_exceeded"), "message": .string("Runtime node limit")])
                ], error: nil), .tooLarge)
        let diagnostic = broken.setting(
            "diagnostics",
            .array([
                .object(["code": .string("invalid_syntax"), "message": .string("Missing closing tag")])
            ]))
        XCTAssertEqual(
            UiBlockText.of(block: diagnostic, evaluated: [], diagnostics: [], error: nil),
            .diagnostic("Missing closing tag"))
        XCTAssertEqual(
            UiBlockText.of(block: block, evaluated: [], diagnostics: [], error: "Evaluation failed"), .unreadable)
    }

    func testTableColumnsComeFromColumnsOrFromTheRows() throws {
        let declared = try node(
            #"{"id":"t","type":"Table","props":{"rows":[{"name":"a","time":1200}]},"children":[{"id":"c1","type":"Column","props":{"key":"name"}},{"id":"c2","type":"Column","props":{"key":"time","as":"duration"}},{"id":"c3","type":"Column","props":{"key":"missing"}}]}"#
        )
        let columns = UiTableColumn.of(declared)
        XCTAssertEqual(columns.map(\.key), ["name", "time"])
        XCTAssertEqual(UiTableCell.of(.number(1200), column: columns[1]), .number(1200, .duration))
        XCTAssertEqual(UiTableCell.of(.string("soon"), column: columns[1]), .text("soon"))
        let derived = UiTableColumn.of(try node(#"{"id":"t","type":"Table","props":{"rows":[{"b":1,"a":"x"}]}}"#))
        XCTAssertEqual(derived.map(\.kind), [.text, .number])
    }

    func testAMarkReadsAnExplanationOfMoreThanOneLine() {
        let mark = UiTableMark.of(.string("Partly: on the phone\nnot on the desktop\n"))
        XCTAssertEqual(mark?.mark, .partly)
        XCTAssertEqual(mark?.text, "on the phone\nnot on the desktop")
        XCTAssertNil(UiTableMark.of(.string("Partly\nnot on the desktop")))
    }

    func testChartsKeepSixSeriesAndSixtyRows() throws {
        let rows = (0..<70).map { #"{"label":"r\#($0)","a":1,"b":2,"c":3,"d":4,"e":5,"f":6,"g":7}"# }
        let chart = try XCTUnwrap(
            UiChartData(
                try node(#"{"id":"c","type":"Chart","props":{"kind":"bar","data":[\#(rows.joined(separator: ","))]}}"#))
        )
        XCTAssertEqual(chart.series.count, 6)
        XCTAssertEqual(chart.labels.count, 60)
        XCTAssertTrue(chart.truncated)
        XCTAssertEqual(chart.total, 70)
        XCTAssertEqual(chart.omitted, ["g"])
        XCTAssertEqual(chart.values.labels.count, 70)
        XCTAssertEqual(chart.values.series.count, 7)
        XCTAssertNil(UiChartData(try node(#"{"id":"c","type":"Chart","props":{"kind":"bar","data":[]}}"#)))
    }

    func testChartRowsWithTheSameOrNoLabelKeepAPlaceOfTheirOwn() throws {
        let chart = try XCTUnwrap(
            UiChartData(
                try node(
                    #"{"id":"c","type":"Chart","props":{"kind":"bar","data":[{"label":"Mon","runs":4},{"label":"Tue"},{"label":"Mon","runs":5},{"runs":1}]}}"#
                )))
        XCTAssertEqual(chart.rows, ["0", "1", "2", "3"])
        XCTAssertEqual(chart.points.map(\.row), ["0", "2", "3"])
        XCTAssertEqual(chart.points.map(\.value), [4, 5, 1])
        XCTAssertEqual(chart.spokenLabels, ["Mon 1", "Tue", "Mon 3", "4"])
    }

    func testATargetStackedBarsCannotShowLeavesTheirRangeAlone() throws {
        let chart = { (kind: String) in
            UiChartData(
                try self.node(
                    #"{"id":"c","type":"Chart","props":{"kind":"\#(kind)","target":-100,"data":[{"label":"Core","a":2,"b":6}]}}"#
                ))
        }
        let stacked = try XCTUnwrap(chart("stacked"))
        XCTAssertNil(stacked.target)
        XCTAssertEqual(stacked.min, 0)
        let bars = try XCTUnwrap(chart("bar"))
        XCTAssertEqual(bars.target, -100)
        XCTAssertEqual(bars.min, -100)
    }

    func testAChoiceOffersItselfOnlyWhenTheHostWouldSendIt() throws {
        func choice(_ children: String, complete: Bool = true, error: String? = nil) throws -> UiNode {
            let failed = error.map { #","error":"\#($0)""# } ?? ""
            return try node(
                #"{"id":"c","type":"Choice","props":{},"complete":\#(complete)\#(failed),"children":[\#(children)]}"#)
        }
        let text = { (value: String) in #"{"id":"t","type":"$text","props":{"text":"\#(value)"},"complete":true}"# }
        XCTAssertEqual(try choice(text(" Run   checks ")).choiceLabel, "Run checks")
        // What `uiChoiceLabel` makes of the characters JavaScript and Foundation do not agree on.
        for (written, sent) in [
            ("\u{FEFF}Run\u{FEFF}checks", "Run checks"), ("\u{200B}Run checks\u{200B}", "\u{200B}Run checks\u{200B}"),
            ("Run\u{85}checks", "Run\u{85}checks"),
        ] {
            let label = try choice(text(written)).choiceLabel
            XCTAssertEqual(label.map { Array($0.unicodeScalars) }, Array(sent.unicodeScalars))
        }
        XCTAssertNil(
            try choice(
                text("Run ") + "," + #"{"id":"e","type":"$text","props":{},"complete":true,"error":"unknown_variable"}"#
            ).choiceLabel)
        XCTAssertNil(try choice(text("  ")).choiceLabel)
        XCTAssertNil(try choice("").choiceLabel)
        XCTAssertNil(try choice(text("Run"), complete: false).choiceLabel)
        XCTAssertNil(try choice(text("Run"), error: "invalid_syntax").choiceLabel)
    }

    func testAScaleNeedsASpanItCanDivideBy() throws {
        let hbar = try XCTUnwrap(
            UiChartData(
                try node(
                    #"{"id":"c","type":"Chart","props":{"kind":"hbar","data":[{"label":"Core","value":-3}]}}"#)))
        XCTAssertEqual(hbar.kind, "hbar")
        XCTAssertEqual(UiChartData.range(hbar.min, hbar.max), -5...0)
        XCTAssertNil(UiChartData.range(0, .leastNonzeroMagnitude))
        XCTAssertNil(UiChartData.range(0, 1e-310))
        XCTAssertNotNil(UiChartData.range(0, 1e-300))
        XCTAssertNil(
            UiChartData(
                try node(#"{"id":"c","type":"Chart","props":{"kind":"bar","data":[{"label":"Tiny","value":5e-324}]}}"#))
        )
    }

    func testDerivedTablesKeepEveryColumnAndFarDatesStayText() throws {
        let derived = UiTableColumn.of(
            try node(
                #"{"id":"t","type":"Table","props":{"rows":[{"a":1,"b":2,"c":3,"d":4,"e":5,"f":6,"g":7,"h":8,"i":9}]}}"#
            ))
        XCTAssertEqual(derived.map(\.key), ["a", "b", "c", "d", "e", "f", "g", "h", "i"])
        let date = UiTableColumn(key: "at", title: "at", unit: nil, kind: .date)
        XCTAssertEqual(UiTableCell.of(.number(0), column: date), .date(0))
        XCTAssertEqual(UiTableCell.of(.number(1e20), column: date), .text(UiTableCell.textOf(.number(1e20))))
    }

    func testLiveStatusNamesTheSourceThatFailed() {
        let block: JSONValue = .object([
            "queries": .object([
                "$a": .object(["source": .string("git.status")]), "$b": .object(["source": .string("launch.status")]),
            ])
        ])
        let readings: [String: JSONValue] = [
            "$a": .object(["state": .string("fresh"), "readAt": .number(2_000)]),
            "$b": .object(["state": .string("failed"), "readAt": .number(3_000), "reason": .string("gone")]),
        ]
        let live = UiLiveStatus.of(
            block: block, order: ["$b", "$a"], readings: readings, reading: false, lastReadAt: ["$a": 2_000])
        XCTAssertEqual(live?.state, .failed)
        XCTAssertEqual(live?.source, "launch.status")
        XCTAssertEqual(live?.sources, ["launch.status", "git.status"])
        XCTAssertEqual(live?.readAt, Date(timeIntervalSince1970: 2))
        XCTAssertEqual(live?.reason, "gone")
    }

    func testAFailedReadKeepsTheTimeOfTheLastGoodOne() {
        let block: JSONValue = .object(["queries": .object(["$a": .object(["source": .string("git.status")])])])
        let readings: [String: JSONValue] = [
            "$a": .object(["state": .string("failed"), "readAt": .number(3_000), "code": .string("timed-out")])
        ]
        let live = UiLiveStatus.of(
            block: block, order: ["$a"], readings: readings, reading: false, lastReadAt: ["$a": 2_000])
        XCTAssertEqual(live?.state, .failed)
        XCTAssertEqual(live?.readAt, Date(timeIntervalSince1970: 2))
        XCTAssertEqual(live?.reason, String(localized: "The source took too long to answer."))
    }

    func testAKnownReasonCodeReadsInTheAppsWordsAndAnUnknownOneAsWritten() {
        XCTAssertEqual(
            UiReason.text(code: "timed-out", reason: "late"), String(localized: "The source took too long to answer."))
        XCTAssertEqual(UiReason.text(code: "from-a-newer-machine", reason: "As written"), "As written")
        XCTAssertNil(UiReason.text(code: nil, reason: nil))
    }

    private func reader(_ region: String = "nl_NL") -> FormatLocale {
        FormatLocale(
            region: Locale(identifier: region), language: Locale(identifier: "en"),
            timeZone: TimeZone(identifier: "Europe/Amsterdam")!)
    }

    func testAnEventTimeIsReadAsWrittenOrAsAnInstant() throws {
        let time = try XCTUnwrap(UiEventTime("14:05"))
        XCTAssertEqual(time.kind, .time)
        XCTAssertTrue(time.written)
        XCTAssertFalse(time.seconds)
        XCTAssertTrue(try XCTUnwrap(UiEventTime("15:41:55.123456789")).seconds)
        XCTAssertEqual(try XCTUnwrap(UiEventTime("2026-10-14")).kind, .date)
        XCTAssertEqual(try XCTUnwrap(UiEventTime("2026-10-14T14:05:30.250")).kind, .dateTime)
        XCTAssertFalse(try XCTUnwrap(UiEventTime("2026-10-14T14:05:30")).seconds)
        let offset = try XCTUnwrap(UiEventTime("2026-10-14T14:05:00+02:00"))
        XCTAssertFalse(offset.written)
        XCTAssertEqual(offset.date, ISO8601DateFormatter().date(from: "2026-10-14T12:05:00Z"))
        XCTAssertEqual(
            try XCTUnwrap(UiEventTime("2026-10-14T00:30:00-05:30")).date,
            ISO8601DateFormatter().date(from: "2026-10-14T06:00:00Z"))
        for good in ["-12:00", "+05:30", "+14:00"] {
            XCTAssertNotNil(UiEventTime("2026-10-14T12:00:00\(good)"), good)
        }
        for bad in ["-12:01", "-13:00", "+14:01", "+02:60", "+23:59"] {
            XCTAssertNil(UiEventTime("2026-10-14T12:00:00\(bad)"), bad)
        }
    }

    func testAnEventTimeThatNamesNoMomentIsNotRead() {
        for bad in [
            "", "2pm", "24:00", "14:60", "14:05:60", "14:05:3", "14:05:30.", "14:05:30Z", "9:05", "2026-02-30",
            "2026-13-01", "2026-10-14T25:00", "2026-10-14T14:05:61", "2026-10-14 14:05", "0050-01-01", "14:05Z",
            "14:05\n", "after lunch",
        ] {
            XCTAssertNil(UiEventTime(bad), bad)
        }
        XCTAssertNotNil(UiEventTime("2028-02-29"))
        XCTAssertNil(UiEventTime("2027-02-29"))
    }

    func testAnEventWritesItsTimeAsTheRegionDoesAndKeepsWhatItCannotRead() throws {
        let now = try XCTUnwrap(ISO8601DateFormatter().date(from: "2026-10-14T12:00:00Z"))
        func text(_ at: String, _ region: String = "nl_NL") -> String {
            UiEventTime.text(at, now: now, in: reader(region))
        }
        XCTAssertEqual(text("14:05"), "14:05")
        XCTAssertEqual(text("14:05", "en_US"), "02:05 PM")
        XCTAssertEqual(text("15:41:55"), "15:41:55")
        XCTAssertEqual(text("15:41:55.250"), "15:41:55")
        XCTAssertEqual(text("2026-03-02"), "2 Mar")
        XCTAssertEqual(text("2025-03-02"), "2 Mar 2025")
        XCTAssertEqual(text("2025-03-02T09:30"), "2 Mar 2025, 09:30")
        XCTAssertEqual(text("2027-06-01T12:00:00Z"), "1 Jun 2027, 14:00")
        // The clock change skips 02:30 in this zone; a time without an offset stays as written.
        XCTAssertEqual(text("2026-03-29T02:30"), "29 Mar, 02:30")
        XCTAssertEqual(text("after lunch"), "after lunch")
    }

    func testATextFieldIsCutAtItsLimitInTheUnitsTheInterpreterCounts() {
        XCTAssertEqual(UiTextLimit.clamp("Grace", to: 5), "Grace")
        XCTAssertEqual(UiTextLimit.clamp("Grace H", to: 5), "Grace")
        XCTAssertEqual(UiTextLimit.clamp("", to: 5), "")
        // An emoji is two units and a flag four; none is cut in half.
        XCTAssertEqual(UiTextLimit.clamp("ab😀c", to: 3), "ab")
        XCTAssertEqual(UiTextLimit.clamp("ab😀c", to: 4), "ab😀")
        XCTAssertEqual(UiTextLimit.clamp("🇳🇱🇳🇱", to: 6), "🇳🇱")
    }

    func testASelectNamesItselfByTheTextBesideItsOptions() throws {
        let select = try node(
            #"""
            {"id":"s","type":"Select","props":{"value":"a"},"children":[
            {"id":"s1","type":"Option","props":{"value":"a"},"children":[{"id":"t1","type":"$text","props":{"text":"Alpha"}}]},
            {"id":"t2","type":"$text","props":{"text":"  Pick a    mode "}}]}
            """#)
        XCTAssertEqual(select.ownLabel, "Pick a mode")
        XCTAssertEqual(select.label, "Alpha Pick a mode")
    }

    private func bytes(_ parts: [UInt8]...) -> Data { Data(parts.joined()) }

    private func littleEndian(_ value: UInt32) -> [UInt8] {
        (0..<4).map { UInt8(truncatingIfNeeded: value >> ($0 * 8)) }
    }

    private func zip(firstEntry name: String) -> Data {
        var header = [UInt8](repeating: 0, count: 30)
        header[0...3] = [0x50, 0x4b, 0x03, 0x04]
        header[26] = UInt8(name.utf8.count)
        return bytes(header, Array(name.utf8), [UInt8](repeating: 0, count: 16))
    }

    private func binaryStl(triangles: UInt32, header: String = "") -> Data {
        let title = Array(header.utf8) + [UInt8](repeating: 0, count: 80 - header.utf8.count)
        return bytes(title, littleEndian(triangles), [UInt8](repeating: 0, count: 50 * Int(triangles)))
    }

    private let triangle =
        "solid part\n facet normal 0 0 1\n  outer loop\n   vertex 0 0 0\n   vertex 10 0 0\n   vertex 0 10 0\n  endloop\n endfacet\nendsolid part\n"

    func testAModelIsToldByItsBytesAndNotItsName() {
        XCTAssertEqual(UiModelFormat.of(bytes(Array("glTF".utf8), littleEndian(2), littleEndian(12))), .gltfBinary)
        XCTAssertNil(UiModelFormat.of(bytes(Array("glTF".utf8), littleEndian(1), littleEndian(12))))
        XCTAssertEqual(UiModelFormat.of(zip(firstEntry: "Model.USDC")), .usdz)
        XCTAssertEqual(UiModelFormat.of(zip(firstEntry: "scene.usda")), .usdz)
        XCTAssertNil(UiModelFormat.of(zip(firstEntry: "readme.txt")))
        XCTAssertEqual(UiModelFormat.of(binaryStl(triangles: 2)), .stl)
        XCTAssertEqual(UiModelFormat.of(binaryStl(triangles: 1, header: "solid exported by a binary writer")), .stl)
        XCTAssertNil(UiModelFormat.of(binaryStl(triangles: 2).dropLast()))
        XCTAssertEqual(UiModelFormat.of(Data(("  \n" + triangle).utf8)), .stl)
        XCTAssertEqual(UiModelFormat.of(Data("solid\nendsolid\n".utf8)), .stl)
        XCTAssertNil(UiModelFormat.of(Data("solidity is a word\n".utf8)))
        XCTAssertNil(UiModelFormat.of(Data("solid but nothing else".utf8)))
        XCTAssertNil(UiModelFormat.of(Data()))
    }

    func testOnlyGltfGoesToTheWebViewer() {
        XCTAssertFalse(UiModelFormat.gltfBinary.opens)
        XCTAssertTrue(UiModelFormat.usdz.opens)
        XCTAssertTrue(UiModelFormat.stl.opens)
    }

    func testAnStlOpensFramedAndTurnedYUp() throws {
        let model = try XCTUnwrap(UiModelScene.open(Data(triangle.utf8), format: .stl))
        let distance = simd_length(model.camera.simdPosition)
        XCTAssertGreaterThan(distance, 0)
        XCTAssertTrue(distance.isFinite)
        let turned = try XCTUnwrap(
            model.scene.rootNode.childNodes(passingTest: { node, _ in node.geometry != nil }).first)
        let up = turned.convertVector(SCNVector3(0, 0, 1), to: nil)
        XCTAssertEqual(up.y, 1, accuracy: 1e-5)
        XCTAssertNil(UiModelScene.open(Data(triangle.utf8), format: .gltfBinary))
    }

    func testTheTemporaryFileGoesWithTheScene() throws {
        let folder = FileManager.default.temporaryDirectory.appending(path: "models", directoryHint: .isDirectory)
        let data = Data(triangle.replacingOccurrences(of: "part", with: UUID().uuidString).utf8)
        func files() throws -> Set<URL> {
            Set(
                try FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: nil)
                    .filter { (try? Data(contentsOf: $0)) == data })
        }
        var first = try XCTUnwrap(UiModelScene.open(data, format: .stl)) as UiModelScene?
        let firstFile = try XCTUnwrap(files().first)
        XCTAssertEqual(try files(), [firstFile])
        var second = try XCTUnwrap(UiModelScene.open(data, format: .stl)) as UiModelScene?
        let secondFile = try XCTUnwrap(files().subtracting([firstFile]).first)
        XCTAssertEqual(try files(), [firstFile, secondFile])
        withExtendedLifetime((first, second)) {}
        first = nil
        XCTAssertFalse(FileManager.default.fileExists(atPath: firstFile.path))
        XCTAssertTrue(FileManager.default.fileExists(atPath: secondFile.path))
        second = nil
        XCTAssertTrue(try files().isEmpty)
    }

    func testEveryEvaluatedFixtureComponentIsInTheAppsCatalog() throws {
        let url = try XCTUnwrap(
            Bundle(for: Self.self).url(forResource: "intelligent-ui-presentation", withExtension: "json"))
        let cases = try XCTUnwrap(JSONValue.decode(Data(contentsOf: url)).arrayValue)
        XCTAssertFalse(cases.isEmpty)
        var visited = 0
        for fixture in cases {
            let name = fixture["name"]?.stringValue ?? ""
            func visit(_ list: [UiNode]) {
                for node in list where node.error == nil && !node.isText {
                    visited += 1
                    XCTAssertTrue(
                        UiCatalog.components.contains(node.type) || name == "unknown component", "\(name) \(node.type)")
                    visit(node.children)
                }
            }
            visit(UiNode.list(fixture["nodes"]?.arrayValue ?? []))
        }
        XCTAssertGreaterThan(visited, 0)
    }

    /// Labels, table columns and chart data against the desktop's own functions, from fixtures the generator writes.
    func testTablesChartsAndLabelsMatchTheDesktop() throws {
        let url = try XCTUnwrap(
            Bundle(for: Self.self).url(forResource: "intelligent-ui-presentation", withExtension: "json"))
        let cases = try XCTUnwrap(JSONValue.decode(Data(contentsOf: url)).arrayValue)
        XCTAssertFalse(cases.isEmpty)
        for fixture in cases {
            let name = fixture["name"]?.stringValue ?? ""
            var nodes: [String: UiNode] = [:]
            func visit(_ list: [UiNode]) {
                for node in list {
                    nodes[node.id] = node
                    visit(node.children)
                }
            }
            visit(UiNode.list(fixture["nodes"]?.arrayValue ?? []))
            for (id, expected) in fixture["expected"]?.objectValue ?? [:] {
                let node = try XCTUnwrap(nodes[id], name)
                XCTAssertEqual(node.label, expected["label"]?.stringValue, "\(name) \(id)")
                if let columns = expected["columns"]?.arrayValue {
                    let actual = UiTableColumn.of(node)
                    let wanted = columns.map {
                        UiTableColumn(
                            key: $0["key"]?.stringValue ?? "", title: $0["title"]?.stringValue ?? "",
                            unit: $0["unit"]?.stringValue,
                            kind: UiTableColumn.Kind(rawValue: $0["as"]?.stringValue ?? "") ?? .text,
                            tones: ($0["tones"]?.objectValue ?? [:]).compactMapValues {
                                $0.stringValue.flatMap(UiTone.init(rawValue:))
                            }, check: $0["check"]?.boolValue == true)
                    }
                    if node.children(of: "Column").isEmpty {
                        // Derived columns follow the rows' key order on the desktop; that order does not reach the app.
                        XCTAssertEqual(actual.sorted { $0.key < $1.key }, wanted.sorted { $0.key < $1.key }, name)
                    } else {
                        XCTAssertEqual(actual, wanted, name)
                    }
                }
                if let marks = expected["marks"]?.arrayValue {
                    let column = try XCTUnwrap(UiTableColumn.of(node).first(where: \.check))
                    let rows = node.props["rows"]?.arrayValue?.compactMap(\.objectValue) ?? []
                    let wanted = marks.map { cell -> UiTableCell in
                        let text = cell["text"]?.stringValue ?? ""
                        return cell["mark"]?.stringValue.flatMap(UiTableMark.init(rawValue:)).map { .check($0, text) }
                            ?? .text(text)
                    }
                    XCTAssertEqual(rows.map { UiTableCell.of($0[column.key], column: column) }, wanted, name)
                }
                if let choiceLabel = expected["choiceLabel"] {
                    XCTAssertEqual(node.choiceLabel, choiceLabel.stringValue, "\(name) \(id)")
                }
                if let chart = expected["chart"] {
                    let actual = UiChartData(node)
                    guard let actual, chart != .null else {
                        XCTAssertEqual(actual == nil, chart == .null, name)
                        continue
                    }
                    XCTAssertEqual(actual.labels, chart["labels"]?.arrayValue?.compactMap(\.stringValue), name)
                    XCTAssertEqual(actual.min, chart["min"]?.numberValue, name)
                    XCTAssertEqual(actual.max, chart["max"]?.numberValue, name)
                    XCTAssertEqual(actual.truncated, chart["truncated"]?.boolValue, name)
                    XCTAssertEqual(actual.kind, chart["kind"]?.stringValue, name)
                    XCTAssertEqual(actual.total, chart["total"]?.numberValue.map { Int($0) }, name)
                    XCTAssertEqual(
                        Set(actual.omitted), Set(chart["omitted"]?.arrayValue?.compactMap(\.stringValue) ?? []), name)
                    var series: [String: [Double?]] = [:]
                    for entry in chart["series"]?.arrayValue ?? [] {
                        series[entry["key"]?.stringValue ?? ""] = (entry["values"]?.arrayValue ?? []).map(\.numberValue)
                    }
                    XCTAssertEqual(
                        Dictionary(uniqueKeysWithValues: actual.series.map { ($0.key, $0.values) }), series, name)
                }
            }
        }
    }

    @MainActor private func saveModel(
        list: @escaping @MainActor (String) throws -> JSONValue
    ) throws -> ImageSaveModel {
        let root: JSONValue = .object([
            "folder": .string("/work/ruimte"), "projectName": .string("ruimte"), "name": .string("rabbit.png"),
        ])
        return try ImageSaveModel(
            chatID: "c", attachmentID: "a", root: root,
            request: { _, payload in try list(payload["path"]?.stringValue ?? "") }, done: { _ in })
    }

    private func entries(_ names: [String], truncated: Bool = false) -> JSONValue {
        .object([
            "entries": .array(
                names.map {
                    .object([
                        "kind": .string("directory"), "name": .string($0), "path": .string("/work/ruimte/\($0)"),
                        "size": .null, "mtime": .number(0), "hidden": .bool(false), "ignored": .bool(false),
                    ])
                }),
            "path": .string("/work/ruimte"),
            "truncated": .bool(truncated),
        ])
    }

    @MainActor func testTheFolderPickerStartsAtTheProjectRootAndNestsWhatIsOpen() async throws {
        struct Unreadable: Error, LocalizedError { var errorDescription: String? { "denied" } }
        let model = try saveModel { path in
            switch path {
            case "/work/ruimte": return self.entries(["docs", "assets"], truncated: true)
            case "/work/ruimte/assets": return self.entries([])
            default: throw Unreadable()
            }
        }
        XCTAssertEqual(
            ImageSaveFolderTree.rows(of: model, expanded: [""]).map(\.kind),
            [.folder(directory: "", name: "ruimte", expandable: true)])
        await model.loadFolders()
        await model.loadFolders("assets")
        await model.loadFolders("docs")
        let rows = ImageSaveFolderTree.rows(of: model, expanded: ["", "assets", "docs"])
        XCTAssertEqual(
            rows.map(\.kind),
            [
                .folder(directory: "", name: "ruimte", expandable: true),
                .folder(directory: "assets", name: "assets", expandable: false),
                .folder(directory: "docs", name: "docs", expandable: true),
                .failed(directory: "docs", message: "denied"),
                .truncated,
            ])
        XCTAssertEqual(rows.map(\.depth), [0, 1, 1, 2, 1])
        XCTAssertEqual(ImageSaveFolderTree.rows(of: model, expanded: []).count, 1)
    }

    @MainActor func testTheSaveHintNamesThePathUnderTheProject() throws {
        let model = try saveModel { _ in self.entries([]) }
        XCTAssertEqual(ImageSaveFolderTree.hint(model), "ruimte/rabbit.png")
        model.selectDirectory("assets/art")
        XCTAssertEqual(ImageSaveFolderTree.hint(model), "ruimte/assets/art/rabbit.png")
    }
}
