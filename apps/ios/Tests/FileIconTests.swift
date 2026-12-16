import RuimtePulsar
import XCTest

@testable import Ruimte

/// Holds the Swift resolver to `Fixtures/file-icons.json`, which `Scripts/generate-file-icons.ts` writes by asking the
/// desktop's `fileIconFor` about every name the set knows.
final class FileIconTests: XCTestCase {
    func testEveryFileGetsTheSymbolTheDesktopGivesIt() throws {
        let url = try XCTUnwrap(Bundle(for: Self.self).url(forResource: "file-icons", withExtension: "json"))
        let cases = try XCTUnwrap(JSONValue.decode(Data(contentsOf: url))["cases"]?.arrayValue)
        XCTAssertFalse(cases.isEmpty)
        for sample in cases {
            let path = try XCTUnwrap(sample["path"]?.stringValue)
            XCTAssertEqual(FileIconSet.symbolID(for: path), sample["symbol"]?.stringValue, path)
        }
    }

    func testEverySymbolDrawsAGlyph() {
        for (id, symbol) in FileIconSet.symbols {
            let entry = FileIconSet.glyphs[symbol.glyph]
            XCTAssertNotNil(entry, id)
            if let entry {
                XCTAssertFalse(FileIconPaths.parse(entry.path).isEmpty, id)
            }
        }
    }
}
