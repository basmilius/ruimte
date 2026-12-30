import CoreGraphics

/// The drawn word Ruimte as an outline, for a layer that lights its edges. The paths are those of `RuimteWordmark.svg`,
/// which an image does not give back.
enum WordmarkPath {
    static let size = CGSize(width: 2210, height: 488)

    private static let parts: [(x: CGFloat, data: String)] = [
        (0, "M32 32H48L240 224L32 432V295L103 224L32 153Z"),
        (0, "M82 32H286C495 32 526 270 363 341L480 480H326L196 320H262C381 320 381 128 262 128H178Z"),
        (
            501,
            "M0 144H108V328C108 370 126 391 160 391C200 391 222 365 222 320V144H330V480H226V438Q193 488 118 488C46 488 0 441 0 359Z"
        ),
        (890, "M0 144H108V480H0ZM0 0H108V100H0Z"),
        (
            1057,
            "M0 144H104V187Q138 136 208 136Q278 136 308 195Q345 136 425 136C500 136 544 182 544 263V480H436V290Q436 232 385 232C346 232 326 258 326 300V480H218V290Q218 232 167 232C128 232 108 258 108 300V480H0Z"
        ),
        (1631, "M0 144H55V63L163 32V144H239V232H163V354Q163 391 199 391H239V480H173Q55 480 55 371V232H0Z"),
        (
            1894,
            "M345 341H107Q114 407 181 407Q224 407 240 377H343Q315 488 177 488C69 488 0 418 0 312C0 211 72 136 175 136C293 136 355 221 345 341ZM107 275H239Q233 216 175 216Q119 216 107 275Z"
        ),
    ]

    /// Fill it with the even-odd rule.
    static func path(width: CGFloat) -> CGPath {
        let path = CGMutablePath()
        let scale = width / size.width
        for part in parts {
            // The R starts at x 32, as the view box does.
            let transform = CGAffineTransform(scaleX: scale, y: scale).translatedBy(x: part.x - 32, y: 0)
            path.addPath(outline(part.data), transform: transform)
        }
        return path
    }

    /// Only the absolute commands the wordmark is drawn with.
    private static func outline(_ data: String) -> CGPath {
        let path = CGMutablePath()
        var rest = Substring(data)
        while let command = rest.popFirst() {
            let end = rest.firstIndex(where: \.isLetter) ?? rest.endIndex
            let numbers = rest[..<end].split(separator: " ").compactMap { Double($0) }.map { CGFloat($0) }
            rest = rest[end...]
            let points = stride(from: 0, to: numbers.count - 1, by: 2).map {
                CGPoint(x: numbers[$0], y: numbers[$0 + 1])
            }
            switch command {
            case "M": path.move(to: points[0])
            case "L": path.addLine(to: points[0])
            case "H": path.addLine(to: CGPoint(x: numbers[0], y: path.currentPoint.y))
            case "V": path.addLine(to: CGPoint(x: path.currentPoint.x, y: numbers[0]))
            case "C": path.addCurve(to: points[2], control1: points[0], control2: points[1])
            case "Q": path.addQuadCurve(to: points[1], control: points[0])
            default: path.closeSubpath()
            }
        }
        return path
    }
}
