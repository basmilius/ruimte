import SwiftUI
import UIKit

/// The width of the widest line in the caption monospaced font. A lazy stack measures only the rows it drew, so a
/// long line further down needs this width handed to every row before it can scroll sideways.
enum MonospacedWidth {
    static func widest(_ lines: some Sequence<String>, typeSize: DynamicTypeSize) -> CGFloat {
        let traits = UITraitCollection(preferredContentSizeCategory: UIContentSizeCategory(typeSize))
        let size = UIFont.preferredFont(forTextStyle: .caption1, compatibleWith: traits).pointSize
        let attributes: [NSAttributedString.Key: Any] = [
            .font: UIFont.monospacedSystemFont(ofSize: size, weight: .regular)
        ]
        let advance = ("0" as NSString).size(withAttributes: attributes).width
        var columns = 0
        var measured: CGFloat = 0
        for line in lines {
            // Every printable ASCII character takes one advance; a tab, a wide character or an emoji does not.
            if line.utf8.allSatisfy({ $0 >= 0x20 && $0 < 0x7F }) {
                columns = max(columns, line.utf8.count)
            } else {
                measured = max(measured, (line as NSString).size(withAttributes: attributes).width)
            }
        }
        return ceil(max(measured, CGFloat(columns) * advance)) + 1
    }
}
