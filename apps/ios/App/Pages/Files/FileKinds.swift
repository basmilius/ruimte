import Foundation
import RuimtePulsar
import UniformTypeIdentifiers

enum FileKinds {
    private static let codeExtensions: Set<String> = [
        "astro", "c", "cc", "cjs", "comp", "cpp", "cs", "css", "cts", "dart", "ex", "exs", "frag", "fsh", "fx", "geom",
        "glsl", "go", "graphql", "h", "hlsl", "hpp", "htm", "html", "java", "js", "jsx", "kt", "kts", "less", "lua",
        "m", "metal", "mjs", "mm", "mts", "php", "pl", "prisma", "py", "r", "rb", "rs", "scala", "scss", "sql",
        "svelte", "swift", "tesc", "tese", "ts", "tsx", "vert", "vsh", "vue", "wesl", "wgsl", "zig",
    ]

    /// The Lucide mark of a file or folder known by its name alone. The system's type table knows the media formats,
    /// and the code table goes first because the system claims `ts` as a video stream.
    static func icon(name: String, directory: Bool = false) -> String {
        if directory { return "folder" }
        let ext = (name as NSString).pathExtension.lowercased()
        if codeExtensions.contains(ext) { return "file-code" }
        switch ext {
        case "diff", "patch": return "file-diff"
        case "key", "pem", "crt", "cer", "p12": return "file-key"
        case "csv", "tsv": return "file-spreadsheet"
        case "ttf", "otf", "woff", "woff2": return "file-type"
        case "glb", "stl", "usdz": return "box"
        default: break
        }
        guard !ext.isEmpty, let type = UTType(filenameExtension: ext) else { return "file" }
        if type.conforms(to: .json) { return "file-braces" }
        if type.conforms(to: .shellScript) { return "file-terminal" }
        if type.conforms(to: .image) { return "file-image" }
        if type.conforms(to: .audio) { return "file-music" }
        if type.conforms(to: .audiovisualContent) { return "file-play" }
        if type.conforms(to: .archive) { return "file-archive" }
        if type.conforms(to: .spreadsheet) { return "file-spreadsheet" }
        if type.conforms(to: .font) { return "file-type" }
        if type.conforms(to: .sourceCode) { return "file-code" }
        if type.conforms(to: .pdf) || type.conforms(to: .text) { return "file-text" }
        return "file"
    }

    /// The highlight.js name for the highlighter id `fs.read` sends, which follows the desktop's highlighter. Most
    /// ids are the same in both; these are the ones highlight.js lacks or calls otherwise.
    static func highlightLanguage(_ language: String?) -> String {
        guard let language, !language.isEmpty else { return "plaintext" }
        switch language {
        case "vue", "svelte", "astro": return "xml"
        case "shellscript", "fish", "dotenv": return "bash"
        case "json5": return "json"
        case "mdx": return "markdown"
        case "ignore": return "plaintext"
        case "wgsl", "wesl": return "rust"
        case "hlsl", "fx", "metal": return "cpp"
        case "vert", "frag", "comp", "geom", "tesc", "tese", "vsh", "fsh": return "glsl"
        default: return language
        }
    }

    /// The highlight.js name for a file known by its name alone, which goes by most extensions itself.
    static func codeLanguage(name: String) -> String {
        let ext = (name as NSString).pathExtension.lowercased()
        return codeExtensions.contains(ext)
            || ["json", "yaml", "yml", "xml", "toml", "sh", "diff", "patch"].contains(ext)
            ? highlightLanguage(ext) : "plaintext"
    }

    /// The bytes `bytes.read` hands over for a file: the daemon serves images, video, sound, PDF and 3D models only.
    static func machineServes(mime: String) -> Bool {
        mime.hasPrefix("image/") || mime.hasPrefix("video/") || mime.hasPrefix("audio/") || mime == "application/pdf"
            || isModel(mime: mime)
    }

    static func isModel(mime: String) -> Bool {
        ["model/stl", "model/vnd.usdz+zip", UiModelWebView.mime].contains(mime)
    }

    /// The files the photo library holds; it refuses a drawing in SVG.
    static func photosTakes(mime: String) -> Bool {
        mime.hasPrefix("video/") || (mime.hasPrefix("image/") && mime != "image/svg+xml")
    }

    static func fitsInMemory(size: Double?) -> Bool {
        (size ?? .infinity) <= WireConstants.bytesReadMaxBytes
    }

    /// A position in a recording as a player writes it: minutes and seconds, with hours only once the recording has
    /// them, so every position in one recording is written the same way.
    static func playbackClock(_ seconds: Double, total: Double, locale: Locale = .current) -> String {
        let clamped = seconds.isFinite ? max(seconds, 0) : 0
        let pattern: Duration.TimeFormatStyle.Pattern = total >= 3600 ? .hourMinuteSecond : .minuteSecond
        return Duration.seconds(clamped.rounded(.down)).formatted(.time(pattern: pattern).locale(locale))
    }
}
