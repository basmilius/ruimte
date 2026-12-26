import RuimtePulsar
import UIKit
import XCTest

@testable import Ruimte

final class WorkspaceViewSectionsTests: XCTestCase {
    func testSeparatorsBecomeSectionsWithoutBlankRowsAndANamedOneStaysEmpty() {
        let views = [
            view("leading"), separator("named", "Work"), view("chat"),
            separator("empty", "  \n"), view("terminal"), separator("trailing", "Later"),
        ]
        let sections = WorkspaceViewSections.split(items(views))
        XCTAssertEqual(sections.map(\.id), [.leading, .divider("named"), .divider("empty"), .divider("trailing")])
        XCTAssertEqual(sections.map(\.title), [nil, "Work", nil, "Later"])
        XCTAssertEqual(sections.map { $0.items.map(\.id) }, [["leading"], ["chat"], ["terminal"], []])
        XCTAssertEqual(rowIDs(views), ["leading", "named", "chat", "empty", "terminal", "trailing"])
    }

    func testLinesWithNothingUnderThemLeaveNoRow() {
        XCTAssertEqual(
            rowIDs([separator("first"), separator("second", "Used"), view("chat"), separator("last")]),
            ["second", "chat"])
        // A line above the first view parts nothing.
        XCTAssertEqual(rowIDs([separator("line"), view("chat")]), ["chat"])
        XCTAssertTrue(rowIDs([separator("only")]).isEmpty)
    }

    func testSubheadersOpenASectionUnderTheirOwnTextAndKeepTheirSlot() throws {
        let views = [
            view("leading"), subheader("work", "Work"), view("a"), view("b"), separator("line"), view("terminal"),
        ]
        let sections = WorkspaceViewSections.split(items(views))
        XCTAssertEqual(sections.map(\.id), [.leading, .divider("work"), .divider("line")])
        XCTAssertEqual(sections.map(\.title), [nil, "Work", nil])
        XCTAssertEqual(sections.map { $0.items.map(\.id) }, [["leading"], ["a", "b"], ["terminal"]])
        let moved = try XCTUnwrap(move(views, from: [2], to: 4))
        XCTAssertEqual(moved.map(\.stableID), ["leading", "work", "b", "a", "line", "terminal"])
        XCTAssertEqual(moved[1], views[1])
    }

    func testAViewMovesIntoAnotherSectionAndBackIntoAnEmptyOne() throws {
        let views = [view("a"), subheader("work", "Work"), view("b"), separator("line"), view("c")]
        // Rows: a, work, b, line, c.
        XCTAssertEqual(move(views, from: [0], to: 2)?.map(\.stableID), ["work", "a", "b", "line", "c"])
        XCTAssertEqual(move(views, from: [4], to: 1)?.map(\.stableID), ["a", "c", "work", "b", "line"])
        let emptied = try XCTUnwrap(move(views, from: [2], to: 0))
        XCTAssertEqual(emptied.map(\.stableID), ["b", "a", "work", "line", "c"])
        XCTAssertEqual(rowIDs(emptied), ["b", "a", "work", "line", "c"])
        XCTAssertEqual(move(emptied, from: [0], to: 3)?.map(\.stableID), ["a", "work", "b", "line", "c"])
    }

    func testADropAboveAHeadingStaysInTheSectionOverALineThatShowsNoRow() {
        let views = [view("a"), view("b"), separator("line"), subheader("work", "Work"), view("c")]
        XCTAssertEqual(rowIDs(views), ["a", "b", "work", "c"])
        XCTAssertEqual(move(views, from: [0], to: 2)?.map(\.stableID), ["b", "a", "line", "work", "c"])
        // Nothing stands above the first row, so a view dropped there lands right over it.
        XCTAssertEqual(
            move([separator("line"), view("a"), view("b")], from: [1], to: 0)?.map(\.stableID), ["line", "b", "a"])
    }

    func testADividerMovesLikeAViewUnlessItWouldLeaveTheList() {
        let views = [view("a"), subheader("work", "Work"), view("b"), separator("line"), view("c")]
        XCTAssertEqual(move(views, from: [1], to: 3)?.map(\.stableID), ["a", "b", "work", "line", "c"])
        XCTAssertEqual(move(views, from: [1], to: 5)?.map(\.stableID), ["a", "b", "line", "c", "work"])
        XCTAssertEqual(move(views, from: [3], to: 2)?.map(\.stableID), ["a", "work", "line", "b", "c"])
        // At the top, right above another divider or at the end, a line parts nothing.
        XCTAssertNil(move(views, from: [3], to: 0))
        XCTAssertNil(move(views, from: [3], to: 1))
        XCTAssertNil(move(views, from: [3], to: 5))
    }

    func testMultipleRowsMoveInOriginalOrderAndDestinationUsesPreMoveIndices() throws {
        let views = [view("a"), view("b"), view("c"), view("d"), separator("tail")]
        XCTAssertEqual(move(views, from: [0, 2], to: 4)?.map(\.stableID), ["b", "d", "a", "c", "tail"])
        XCTAssertEqual(move(views, from: [1], to: 1)?.map(\.stableID), views.map(\.stableID))
    }

    func testReorderPreservesRemoteContentButRefusesChangedMembership() throws {
        let views = [view("a", "Remote title"), view("b"), separator("next"), view("remote")]
        let expected = rowIDs(views)
        let moved = try XCTUnwrap(WorkspaceViewSections.moving(views, expectedIDs: expected, from: [0], to: 2))
        XCTAssertEqual(moved[1].text("name"), "Remote title")
        XCTAssertEqual(moved.last, views.last)
        XCTAssertNil(
            WorkspaceViewSections.moving([view("inserted")] + views, expectedIDs: expected, from: [0], to: 2))
    }

    func testInvalidOffsetsAndDuplicateIDsMoveNothing() {
        let views = [view("a"), separator("work", "Work"), view("b")]
        XCTAssertNil(move(views, from: [3], to: 0))
        XCTAssertNil(move(views, from: [0], to: 4))
        XCTAssertNil(move(views + [view("a")], from: [0], to: 2))
    }

    @MainActor func testDesktopViewGlyphsAndChosenIconsHaveNativeLucideShapes() {
        let expected = [
            "canvas": "frame", "chat": "message-square", "terminal": "terminal", "browser": "globe",
            "drawing": "pen-tool", "diagram": "workflow", "file": "file-text", "database": "table",
            "unknown": "circle-question-mark",
            "separator": "minus", "subheader": "heading",
        ]
        for (kind, icon) in expected {
            let item = view(kind).setting("kind", .string(kind))
            XCTAssertEqual(WorkspaceViewIcon.name(for: item), icon)
            XCTAssertNotNil(LucideNames.icon(named: icon), "Missing Lucide shape \(icon)")
        }
        let chosen = view("chat").setting("icon", .object(["kind": .string("lucide"), "value": .string("rocket")]))
        XCTAssertEqual(WorkspaceViewIcon.name(for: chosen), "rocket")
        XCTAssertNotNil(LucideNames.icon(named: "rocket"))
        XCTAssertEqual(WorkspaceViewIcon.name(for: chosen.setting("kind", .string("unknown"))), "circle-question-mark")
    }

    func testAViewReadsItsImageOverItsSymbolAndARowWithoutAMarkCarriesNone() throws {
        let digest = String(repeating: "d", count: 64)
        let image = JSONValue.object([
            "light": .object(["digest": .string(digest), "ext": .string("png")]),
            "dark": .object(["digest": .string(String(repeating: "e", count: 64)), "ext": .string("svg")]),
        ])
        let rocket = JSONValue.object(["kind": .string("lucide"), "value": .string("rocket")])
        for kind in [
            "canvas", "chat", "terminal", "browser", "device", "drawing", "diagram", "file", "database", "artifact",
            "design",
        ] {
            let item = item(
                view(kind).setting("kind", .string(kind)).setting("icon", rocket).setting("iconImage", image))
            XCTAssertEqual(item.image?.light, ViewImage.Variant(digest: digest, ext: "png"), kind)
            XCTAssertEqual(item.image?.dark?.ext, "svg", kind)
            // The symbol stays underneath, for when the image goes.
            XCTAssertEqual(item.icon, "rocket", kind)
        }
        XCTAssertNil(item(view("plain")).image)
        XCTAssertNil(item(separator("line").setting("iconImage", image)).image)
        let unknown = ProjectItem(
            try JSONValue.object([
                "id": .string("holo"), "kind": .string("unknown"), "name": .string("Holo"),
                "raw": .object(["kind": .string("hologram"), "iconImage": image]),
            ])
            .decoded(as: StoredView.self))
        XCTAssertNil(unknown.image)
        let row = ProjectItem(
            try ProjectRowWire.sidebarView("row", kind: "chat").setting("image", image).decoded(
                as: ProjectSidebarView.self))
        XCTAssertEqual(row.image?.light.digest, digest)
        XCTAssertNil(
            ProjectItem(try ProjectRowWire.sidebarView("old", kind: "chat").decoded(as: ProjectSidebarView.self)).image)
    }

    func testARowFallsBackOnItsWholeChainUnderTheImage() {
        let image = JSONValue.object([
            "light": .object(["digest": .string(String(repeating: "a", count: 64)), "ext": .string("png")])
        ])
        let file = item(
            ProjectWire.view(.object(["id": .string("readme"), "kind": .string("file"), "path": .string("README.md")]))
                .setting("iconImage", image))
        XCTAssertEqual(ProjectRowIcon.ownMark(file, provider: nil), .file("README.md"))
        let chat = item(view("chat").setting("iconImage", image))
        XCTAssertEqual(ProjectRowIcon.ownMark(chat, provider: "codex"), .provider("codex"))
        XCTAssertEqual(ProjectRowIcon.ownMark(chat, provider: nil), .symbol("message-square"))
        let picked = item(
            view("chat").setting("iconImage", image)
                .setting("icon", .object(["kind": .string("lucide"), "value": .string("rocket")])))
        XCTAssertEqual(ProjectRowIcon.ownMark(picked, provider: "codex"), .symbol("rocket"))
        let place = ViewArtworkPlace(machineID: "mac", projectID: "app")
        XCTAssertEqual(file.artwork(in: place)?.viewID, "readme")
        XCTAssertNil(file.artwork(in: nil))
        XCTAssertNil(item(view("bare")).artwork(in: place))
        let row = SidebarShownView(project: UnifiedProjectRow.ID(machineID: "mac", projectID: "app"), item: chat)
        XCTAssertEqual(row.artwork, chat.artwork(in: place))
    }

    func testPickingOrClearingASymbolTakesTheImageAwayInTheSameChange() {
        let image = JSONValue.object([
            "light": .object(["digest": .string(String(repeating: "a", count: 64)), "ext": .string("png")])
        ])
        let worn = view("chat").setting("iconImage", image).setting("future", .bool(true))
        let picked = ViewSettings.choosing(symbol: "rocket", on: worn)
        XCTAssertNil(picked["iconImage"])
        XCTAssertEqual(picked["icon"], .object(["kind": .string("lucide"), "value": .string("rocket")]))
        XCTAssertEqual(picked["future"], .bool(true), "A key this app has no word for survives")
        XCTAssertEqual(WorkspaceViewIcon.name(for: picked), "rocket")
        XCTAssertNil(item(picked).image)
        let cleared = ViewSettings.choosing(symbol: nil, on: worn.setting("icon", picked["icon"]))
        XCTAssertNil(cleared["iconImage"])
        XCTAssertNil(cleared["icon"])
        XCTAssertEqual(WorkspaceViewIcon.name(for: cleared), "message-square")
    }

    func testImageControlsStayAwayFromAnOlderMachineAndFromRowsWithoutAMark() {
        XCTAssertTrue(ViewSettings.offersImage(item(view("chat")), machineTakesImages: true))
        XCTAssertFalse(ViewSettings.offersImage(item(view("chat")), machineTakesImages: false))
        XCTAssertFalse(ViewSettings.offersImage(item(separator("line")), machineTakesImages: true))
        XCTAssertFalse(ViewSettings.offersImage(item(subheader("work", "Work")), machineTakesImages: true))
        let unknown = ProjectItem(
            try! JSONValue.object([
                "id": .string("holo"), "kind": .string("unknown"), "name": .string("Holo"),
                "raw": .object(["kind": .string("hologram")]),
            ])
            .decoded(as: StoredView.self))
        XCTAssertFalse(ViewSettings.offersImage(unknown, machineTakesImages: true))
        let node = ProjectItem(
            try! ProjectWire.node(.object(["id": .string("n"), "kind": .string("chat")])).decoded(as: StoredNode.self))
        XCTAssertFalse(ViewSettings.offersImage(node, machineTakesImages: true))
    }

    func testAChatNobodyWroteInStaysInTheProjectWhileTheListedRowsMove() throws {
        let empty = view("new").setting("empty", .bool(true))
        let views = [view("a"), empty, view("c"), view("d")]
        let listed = { WorkspaceViewSections.isListed($0, selectedID: nil) }
        XCTAssertEqual(items(views).filter(listed).map(\.id), ["a", "c", "d"])
        XCTAssertTrue(WorkspaceViewSections.isListed(item(empty), selectedID: "new"))
        let moved = try XCTUnwrap(
            WorkspaceViewSections.moving(
                views, expectedIDs: ["a", "c", "d"], from: [2], to: 0, listed: listed))
        XCTAssertEqual(moved.map(\.stableID), ["d", "a", "new", "c"])
        XCTAssertEqual(moved[2], empty)
    }

    func testAHiddenViewIsNeverListedAndStaysInTheProject() throws {
        let canvas = ProjectWire.view(
            .object([
                "id": .string("peer"), "kind": .string("canvas"), "name": .string("MacBook Pro"), "hidden": .bool(true),
            ]))
        let inline = view("inline").setting("hidden", .bool(true))
        let views = [view("a"), canvas, view("b"), inline]
        let listed = { WorkspaceViewSections.isListed($0, selectedID: "peer") }
        XCTAssertEqual(items(views).filter(listed).map(\.id), ["a", "b"])
        XCTAssertFalse(WorkspaceViewSections.isListed(item(inline), selectedID: "inline"))
        let moved = try XCTUnwrap(
            WorkspaceViewSections.moving(
                views, expectedIDs: ["a", "b"], from: [1], to: 0, listed: listed))
        XCTAssertEqual(moved.map(\.stableID), ["b", "a", "peer", "inline"])
    }

    private func rowIDs(_ views: [JSONValue]) -> [String] { WorkspaceViewSections.rows(items(views)).map(\.id) }
    private func move(_ views: [JSONValue], from offsets: IndexSet, to destination: Int) -> [JSONValue]? {
        WorkspaceViewSections.moving(views, expectedIDs: rowIDs(views), from: offsets, to: destination)
    }

    private func items(_ views: [JSONValue]) -> [ProjectItem] { views.map(item) }
    private func item(_ view: JSONValue) -> ProjectItem { ProjectWire.item(view) }

    private func view(_ id: String, _ name: String? = nil) -> JSONValue {
        ProjectWire.view(.object(["id": .string(id), "kind": .string("chat"), "name": .string(name ?? id)]))
    }
    private func separator(_ id: String, _ name: String = "") -> JSONValue {
        ProjectWire.view(.object(["id": .string(id), "kind": .string("separator"), "name": .string(name)]))
    }
    private func subheader(_ id: String, _ name: String) -> JSONValue {
        ProjectWire.view(.object(["id": .string(id), "kind": .string("subheader"), "name": .string(name)]))
    }

    func testEveryIconGroupTheContractsNameHasALabel() {
        for group in WireVocabulary.projectIconGroups {
            XCTAssertNotNil(IconChoiceGrid.groupLabel(group.id), "No label for the icon group \(group.id)")
        }
    }

    @MainActor func testEveryIconOfTheContractsHasAShapeAndEveryKeywordNamesAnIcon() {
        let names = Set(WireVocabulary.projectIconGroups.flatMap(\.names))
        for name in names {
            XCTAssertNotNil(LucideNames.icon(named: name), "Missing Lucide shape \(name)")
        }
        for name in WireVocabulary.projectIconKeywords.keys {
            XCTAssertTrue(names.contains(name), "Keywords for \(name), which no group offers")
        }
    }
}
