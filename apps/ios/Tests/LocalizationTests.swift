import Foundation
import XCTest

/// Reads the String Catalogs from the source tree, since a compiled bundle no longer says which keys lack a language.
final class LocalizationTests: XCTestCase {
    private static let root = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent()

    /// Every catalog of the source tree, so a new one is checked from the start. Build folders are hidden.
    private static let catalogs: [String] = {
        let files = FileManager.default.enumerator(
            at: root, includingPropertiesForKeys: nil, options: [.skipsHiddenFiles, .producesRelativePathURLs])
        return (files?.compactMap { ($0 as? URL)?.relativePath } ?? []).filter { $0.hasSuffix(".xcstrings") }.sorted()
    }()

    func testEveryStringHasADutchTranslation() throws {
        for path in Self.catalogs {
            let strings = try Self.strings(path)
            let missing = strings.filter { _, entry in Self.translatable(entry) && Self.dutch(entry).isEmpty }
            XCTAssertEqual(missing.keys.sorted(), [], "\(path) has keys without Dutch")
        }
    }

    func testDutchKeepsThePlaceholdersOfTheEnglish() throws {
        for path in Self.catalogs {
            for (key, entry) in try Self.strings(path) where Self.translatable(entry) {
                let dutch = Self.dutch(entry)
                let placeholders = Set(dutch.flatMap(Self.placeholders))
                XCTAssertEqual(placeholders, Set(Self.placeholders(key)), "\(path): \"\(key)\" reads \(dutch) in Dutch")
                let expected = Self.placeholders(key).sorted()
                for text in dutch {
                    let actual = Self.placeholders(text).sorted()
                    if dutch.count == 1 {
                        XCTAssertEqual(actual, expected, "\(path): \(key) -> \(text)")
                    } else {
                        // A singular plural branch may spell out its count; repeated arguments must still survive.
                        for token in Set(expected) where expected.filter({ $0 == token }).count > 1 {
                            XCTAssertEqual(
                                actual.filter { $0 == token }.count, expected.filter { $0 == token }.count,
                                "\(path): \(key) -> \(text)")
                        }
                    }
                }
            }
        }
    }

    func testTheAppHasStringsAtAll() throws {
        XCTAssertTrue(Self.catalogs.contains("App/AppShortcuts.xcstrings"))
        XCTAssertTrue(Self.catalogs.contains("Packages/RuimteShared/Sources/RuimteShared/Localizable.xcstrings"))
        XCTAssertGreaterThan(try Self.strings("App/Localizable.xcstrings").count, 100)
    }

    private static func strings(_ path: String) throws -> [String: [String: Any]] {
        let data = try Data(contentsOf: root.appendingPathComponent(path))
        let catalog = try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
        return try XCTUnwrap(catalog["strings"] as? [String: [String: Any]])
    }

    private static func translatable(_ entry: [String: Any]) -> Bool {
        entry["shouldTranslate"] as? Bool != false && entry["extractionState"] as? String != "stale"
    }

    private static func dutch(_ entry: [String: Any]) -> [String] {
        let localizations = entry["localizations"] as? [String: Any]
        guard let dutch = localizations?["nl"] as? [String: Any] else {
            return []
        }
        return texts(dutch) ?? []
    }

    private static func texts(_ localization: [String: Any]) -> [String]? {
        if let unit = localization["stringUnit"] as? [String: Any] {
            guard unit["state"] as? String == "translated", var value = unit["value"] as? String, !value.isEmpty else {
                return nil
            }
            let substitutions = localization["substitutions"] as? [String: [String: Any]] ?? [:]
            for (name, substitution) in substitutions {
                guard texts(substitution) != nil, let argument = substitution["argNum"] as? Int,
                    let specifier = substitution["formatSpecifier"] as? String
                else {
                    return nil
                }
                value = value.replacingOccurrences(of: "%#@\(name)@", with: "%\(argument)$\(specifier)")
            }
            return [value]
        }
        // The phrases of one App Shortcut.
        if let set = localization["stringSet"] as? [String: Any] {
            guard set["state"] as? String == "translated", let values = set["values"] as? [String], !values.contains("")
            else {
                return nil
            }
            return values
        }
        guard let variations = localization["variations"] as? [String: [String: [String: Any]]] else {
            return nil
        }
        var values: [String] = []
        for cases in variations.values {
            guard cases["other"] != nil else {
                return nil
            }
            for variation in cases.values {
                guard let found = texts(variation) else {
                    return nil
                }
                values += found
            }
        }
        return values.isEmpty ? nil : values
    }

    /// The format specifiers by the argument they read, so a plural form that spells out its count still matches, and
    /// the parameters of an intent by name.
    private static func placeholders(_ text: String) -> [String] {
        let pattern = try? NSRegularExpression(pattern: "%(?:(\\d+)\\$)?(?:ll|l)?([@dfiu])")
        let range = NSRange(text.startIndex..., in: text)
        let matches = pattern?.matches(in: text, range: range) ?? []
        var next = 0
        var found: [(Int, String)] = []
        for match in matches {
            let kind = Range(match.range(at: 2), in: text).map { String(text[$0]) } ?? ""
            if let position = Range(match.range(at: 1), in: text).flatMap({ Int(text[$0]) }) {
                found.append((position, kind))
            } else {
                next += 1
                found.append((next, kind))
            }
        }
        let parameters = text.matches(of: /\$\{\w+\}/).map { String($0.output) }
        return found.map { "\($0.0)\($0.1)" } + parameters
    }
}
