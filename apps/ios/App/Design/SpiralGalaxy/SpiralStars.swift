import Foundation

/// The stars of the website's galaxy (`packages/galaxy/src/renderer.ts`), in the layout of `SpiralStar`. The same seeds
/// give the same stars.
enum SpiralStars {
    typealias Star = SIMD8<Float>

    /// How far the map of the galaxy reaches from its center, `spiralExtent` in the shader.
    private static let extent = 2.5
    private static let thickness = 0.03

    static func disk(_ count: Int) -> [Star] {
        var random = Random(seed: 7)
        return (0..<count).map { _ in
            let radius = min(extent * 0.96, -log(1 - random.next() * 0.965) * 0.86 + 0.015)
            let spread = random.next() + random.next() + random.next() - 1.5
            let height = spread * thickness * (1 + 1.6 * exp(-radius * 5))
            let size = 0.75 + 0.6 * random.next() + 1.5 * pow(random.next(), 14)
            let light = 0.25 + 0.75 * pow(random.next(), 2) + 1.6 * pow(random.next(), 24)
            let angle = random.next() * .pi * 2
            return star(radius, angle, height, size, light, random.next() - 0.5)
        }
    }

    static func flight(_ count: Int) -> [Star] {
        var random = Random(seed: 11)
        return (0..<count).map { _ in
            let radius = 0.12 + 1.6 * pow(random.next(), 0.7)
            let arm = floor(random.next() * 3) / 3 * .pi * 2
            let angle = arm + (random.next() + random.next() - 1) * 1.5
            let size = 0.1 + 0.22 * random.next() + 1.5 * pow(random.next(), 9)
            let depth = random.next()
            let light = 0.35 + 0.65 * random.next()
            return star(radius, angle, depth, size, light, random.next())
        }
    }

    /// Still stars behind it all, in points from the middle of the view.
    static func backdrop(width: Double, height: Double) -> [Star] {
        var random = Random(seed: 23)
        return (0..<Int((160 * width * height / (1440 * 900)).rounded())).map { _ in
            let x = (random.next() - 0.5) * width
            let y = (random.next() - 0.5) * height
            let size = 0.9 + random.next()
            let light = 0.12 + 0.75 * pow(random.next(), 5)
            return star(hypot(x, y), atan2(y, x), 0, size, light, random.next() - 0.2)
        }
    }

    private static func star(
        _ radius: Double, _ angle: Double, _ depth: Double, _ size: Double, _ light: Double, _ tint: Double
    ) -> Star {
        Star(Float(radius), Float(angle), Float(depth), 0, Float(size), Float(light), Float(tint), 0)
    }

    private struct Random {
        private var state: UInt32

        init(seed: UInt32) {
            state = seed
        }

        mutating func next() -> Double {
            state &+= 0x6d2b_79f5
            var mixed = (state ^ (state >> 15)) &* (1 | state)
            mixed = (mixed &+ (mixed ^ (mixed >> 7)) &* (61 | mixed)) ^ mixed
            return Double(mixed ^ (mixed >> 14)) / 4_294_967_296
        }
    }
}
