import XCTest

@testable import RuimteShared

final class SharedItemTypeTests: XCTestCase {
    func testReadsAnItemByWhatItOffers() {
        let cases: [([String], SharedItemType?)] = [
            (["public.url"], .link),
            (["public.plain-text", "public.utf8-plain-text"], .text("public.utf8-plain-text")),
            (["public.heic", "public.jpeg"], .file("public.jpeg")),
            (["public.heic"], .file("public.heic")),
            (["com.apple.quicktime-movie"], .file("com.apple.quicktime-movie")),
            (["public.plain-text", "public.file-url"], .file("public.plain-text")),
            (["public.file-url"], .fileAddress),
            (["public.folder", "public.file-url"], .fileAddress),
            (["com.adobe.pdf", "public.url"], .file("com.adobe.pdf")),
            (["public.vcard"], .file("public.vcard")),
            (["public.folder"], nil),
            ([], nil),
        ]
        for (types, expected) in cases {
            XCTAssertEqual(SharedItemType(offering: types), expected, types.joined(separator: ", "))
        }
    }
}
