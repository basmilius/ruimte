import Foundation

public enum AerialWallpaper {
    private typealias Dictionary = [String: Any]

    // NSWorkspace can report the system default for every Aerial. Only consult the
    // local wallpaper cache when there is one unambiguous desktop for all screens.
    public static func preview(for desktop: URL, directory: URL) -> URL? {
        guard desktop.path == "/System/Library/CoreServices/DefaultDesktop.heic",
              let data = try? Data(contentsOf: directory.appending(path: "Store/Index.plist")),
              let index = dictionary(data),
              (index["Spaces"] as? Dictionary)?.isEmpty == true,
              (index["Displays"] as? Dictionary)?.isEmpty == true,
              let shared = index["AllSpacesAndDisplays"] as? Dictionary,
              let background = shared["Desktop"] as? Dictionary,
              let content = background["Content"] as? Dictionary,
              let choices = content["Choices"] as? [Dictionary], choices.count == 1,
              let choice = choices.first, choice["Provider"] as? String == "com.apple.wallpaper.choice.aerials",
              let selection = selectedID(content, choice: choice),
              let id = UUID(uuidString: selection) else {
            return nil
        }
        return directory.appending(path: "aerials/thumbnails/\(id.uuidString).png")
    }

    private static func selectedID(_ content: Dictionary, choice: Dictionary) -> String? {
        // The gallery item can group several appearances under one asset ID.
        if let options = dictionary(content["EncodedOptionValues"]),
           let values = options["values"] as? Dictionary,
           let variant = values["aerialVariant"] as? Dictionary {
            let picker = variant["picker"] as? Dictionary
            let selection = picker?["_0"] as? Dictionary
            return selection?["id"] as? String
        }
        return dictionary(choice["Configuration"])?["assetID"] as? String
    }

    private static func dictionary(_ value: Any?) -> Dictionary? {
        guard let data = value as? Data else { return nil }
        return try? PropertyListSerialization.propertyList(from: data, format: nil) as? Dictionary
    }
}
