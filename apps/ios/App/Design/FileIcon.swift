import RuimteShared
import SwiftUI
import Synchronization
import UIKit

/// A file's mark as the desktop's `FileIcon` draws it: Seti's glyph in Seti's hue, a TypeScript blue being the mark of
/// the file type rather than a theme choice. A plain symbol takes the color around it. Decorative, like every icon.
struct FileIcon: View {
    /// Absolute or relative; only the last segment decides.
    let path: String
    var size: CGFloat = 16

    var body: some View {
        let symbol = FileIconSet.symbol(for: path)
        Group {
            if let color = symbol.hue.color {
                FileIconShape(glyph: symbol.glyph).fill(color)
            } else {
                FileIconShape(glyph: symbol.glyph).fill(.foreground)
            }
        }
        .frame(width: size, height: size)
        .accessibilityHidden(true)
    }
}

extension FileIconSet {
    /// The desktop's resolver: the whole name, then a contained needle, then each extension from the longest.
    static func symbolID(for path: String) -> String {
        let name = (path.split(separator: "/", omittingEmptySubsequences: false).last.map(String.init) ?? path)
            .lowercased()
        if let symbol = byName[name] { return symbol }
        if let symbol = byNameContains.first(where: { name.contains($0.0) })?.1 { return symbol }
        let segments = name.split(separator: ".", omittingEmptySubsequences: false)
        for index in segments.indices.dropFirst() {
            if let symbol = byExtension[segments[index...].joined(separator: ".")] { return symbol }
        }
        return fallback
    }

    static func symbol(for path: String) -> (hue: FileIconHue, glyph: String) {
        symbols[symbolID(for: path)] ?? symbols[fallback] ?? (.plain, "default")
    }
}

extension FileIconHue {
    var color: Color? {
        values.map { Color(uiColor: MobileStyle.adaptive(RuimteColorToken(light: $0.light, dark: $0.dark))) }
    }
}

/// A Seti glyph fitted into its frame, centered as `<use>` of a square symbol is.
struct FileIconShape: Shape {
    let glyph: String

    func path(in rect: CGRect) -> Path {
        guard let entry = FileIconSet.glyphs[glyph] else { return Path() }
        let side = min(rect.width, rect.height)
        let scale = side / entry.side
        let transform = CGAffineTransform(translationX: rect.midX - side / 2, y: rect.midY - side / 2)
            .scaledBy(x: scale, y: scale)
            .translatedBy(x: -entry.x, y: -entry.y)
        return FileIconPaths.path(glyph, data: entry.path).applying(transform)
    }
}

/// Reads each glyph's path once. The set holds only absolute M, L and Q, which the generator checks.
enum FileIconPaths {
    private static let cache = Mutex<[String: Path]>([:])

    static func path(_ glyph: String, data: String) -> Path {
        if let path = cache.withLock({ $0[glyph] }) { return path }
        let path = parse(data)
        cache.withLock { $0[glyph] = path }
        return path
    }

    static func parse(_ data: String) -> Path {
        var path = Path()
        var command: Character = "M"
        var numbers: [Double] = []
        let scalars = Array(data.unicodeScalars)
        var index = 0

        func flush() {
            switch command {
            case "M":
                var first = true
                for pair in stride(from: 0, to: numbers.count - 1, by: 2) {
                    let point = CGPoint(x: numbers[pair], y: numbers[pair + 1])
                    if first { path.move(to: point) } else { path.addLine(to: point) }
                    first = false
                }
            case "L":
                for pair in stride(from: 0, to: numbers.count - 1, by: 2) {
                    path.addLine(to: CGPoint(x: numbers[pair], y: numbers[pair + 1]))
                }
            case "Q":
                for quad in stride(from: 0, to: numbers.count - 3, by: 4) {
                    path.addQuadCurve(
                        to: CGPoint(x: numbers[quad + 2], y: numbers[quad + 3]),
                        control: CGPoint(x: numbers[quad], y: numbers[quad + 1]))
                }
            default:
                break
            }
            numbers.removeAll(keepingCapacity: true)
        }

        while index < scalars.count {
            let scalar = scalars[index]
            if scalar == "M" || scalar == "L" || scalar == "Q" {
                flush()
                command = Character(scalar)
                index += 1
            } else if scalar == " " || scalar == "," {
                index += 1
            } else {
                // A number ends at the next sign or letter, as in `M500-341`.
                var end = index + 1
                while end < scalars.count, scalars[end] != "-", scalars[end] != " ",
                    !CharacterSet.letters.contains(scalars[end])
                {
                    end += 1
                }
                numbers.append(Double(String(String.UnicodeScalarView(scalars[index..<end]))) ?? 0)
                index = end
            }
        }
        flush()
        return path
    }
}
