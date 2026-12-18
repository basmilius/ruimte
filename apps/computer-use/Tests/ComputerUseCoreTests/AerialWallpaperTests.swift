import ComputerUseCore
import Foundation
import Testing

struct AerialWallpaperTests {
    private let desktop = URL(fileURLWithPath: "/System/Library/CoreServices/DefaultDesktop.heic")
    private let group = UUID()
    private let variant = UUID()

    private func plist(_ values: [String: Any]) throws -> Data {
        try PropertyListSerialization.data(fromPropertyList: values, format: .binary, options: 0)
    }

    private func index(in directory: URL, selection: String?, spaces: [String: String] = [:]) throws {
        let choice: [String: Any] = [
            "Provider": "com.apple.wallpaper.choice.aerials",
            "Configuration": try plist(["assetID": group.uuidString])
        ]
        var content: [String: Any] = ["Choices": [choice]]
        if let selection {
            content["EncodedOptionValues"] = try plist(["values": ["aerialVariant": ["picker": ["_0": ["id": selection]]]]])
        }
        let index = try plist([
            "AllSpacesAndDisplays": ["Desktop": ["Content": content]],
            "Spaces": spaces,
            "Displays": [String: String]()
        ])
        try index.write(to: directory.appending(path: "Store/Index.plist"))
    }

    @Test func explicitAerialVariantWinsOverTheDefaultAndGalleryGroup() throws {
        let directory = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
        try FileManager.default.createDirectory(at: directory.appending(path: "Store"), withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: directory) }
        try index(in: directory, selection: variant.uuidString)
        #expect(AerialWallpaper.preview(for: desktop, directory: directory) == directory.appending(path: "aerials/thumbnails/\(variant.uuidString).png"))
        try index(in: directory, selection: nil)
        #expect(AerialWallpaper.preview(for: desktop, directory: directory) == directory.appending(path: "aerials/thumbnails/\(group.uuidString).png"))
    }

    @Test func neverOverridesASpecificDesktopOrFollowsArbitraryPaths() throws {
        let directory = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
        try FileManager.default.createDirectory(at: directory.appending(path: "Store"), withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: directory) }
        #expect(AerialWallpaper.preview(for: desktop, directory: directory) == nil)
        try index(in: directory, selection: "../other")
        #expect(AerialWallpaper.preview(for: desktop, directory: directory) == nil)
        try index(in: directory, selection: variant.uuidString, spaces: ["another": "space"])
        #expect(AerialWallpaper.preview(for: desktop, directory: directory) == nil)
        try index(in: directory, selection: variant.uuidString)
        let custom = directory.appending(path: "DefaultDesktop.heic")
        #expect(AerialWallpaper.preview(for: custom, directory: directory) == nil)
    }
}
