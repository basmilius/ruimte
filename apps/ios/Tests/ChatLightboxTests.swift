import RuimtePulsar
import RuimteTransport
import SwiftUI
import UIKit
import XCTest

@testable import Ruimte

@MainActor final class ChatLightboxTests: XCTestCase {
    /// A decoded photo takes up to 48 MB, so walking a long row of them must not keep them all.
    func testOnlyThePhotoOnScreenAndItsNeighborsStayDecoded() async throws {
        let count = 6
        let machine = PhotoMachine(count: count)
        let images = (0..<count).map {
            ChatLightboxImage(resource: .object(["attachmentId": .string("\($0)")]), name: "Photo \($0 + 1).jpg")
        }
        let thumbnail = PhotoMachine.photo(width: 64)
        let sources = ChatLightboxSources()
        for image in images { sources.thumbnails[image.id] = thumbnail }
        let start = ChatLightboxStart(images: images, index: 0, placeholder: thumbnail, sources: sources)
        let window = UIWindow.showing(
            UIHostingController(rootView: ChatLightbox(client: machine, start: start) {}),
            size: CGSize(width: 402, height: 874))
        defer { window.close() }
        let decoded = NSHashTable<UIImage>.weakObjects()
        await shows(photo: 0, in: window, noting: decoded)

        for page in Array(1..<count) + (0..<count - 1).reversed() {
            let pager = try XCTUnwrap(pager(in: window))
            pager.setContentOffset(CGPoint(x: CGFloat(page) * pager.bounds.width, y: 0), animated: true)
            let shown = await shows(photo: page, in: window, noting: decoded)
            XCTAssertTrue(shown, "Photo \(page + 1) never came up whole")
            await displayFrames(4)
            let held = autoreleasepool { decoded.allObjects.count }
            XCTAssertLessThanOrEqual(held, 3, "at photo \(page + 1)")
        }

        XCTAssertEqual(machine.reads, count, "A swipe back read a photo from the machine again")
    }

    /// Waits until the page in the middle of the screen shows its whole photo, and notes every whole photo on a page.
    @discardableResult
    private func shows(photo: Int, in window: UIWindow, noting decoded: NSHashTable<UIImage>) async -> Bool {
        for _ in 0..<600 {
            let isShown = autoreleasepool {
                let pages = pages(in: window)
                for case let image? in pages.map(\.imageView.image) where image.size.width > 64 { decoded.add(image) }
                return pages.contains { page in
                    abs(page.convert(page.bounds, to: window).minX) < 1
                        && page.imageView.image?.size.width == PhotoMachine.width(of: photo)
                }
            }
            if isShown { return true }
            await displayFrames(1)
        }
        return false
    }

    private func pager(in view: UIView) -> UIScrollView? {
        if let scroll = view as? UIScrollView, scroll.isPagingEnabled { return scroll }
        return view.subviews.lazy.compactMap { self.pager(in: $0) }.first
    }

    private func pages(in view: UIView) -> [ZoomingImageView] {
        (view as? ZoomingImageView).map { [$0] } ?? view.subviews.flatMap { pages(in: $0) }
    }
}

/// Answers `bytes.read` for photos that each have a width of their own, and counts how often one is read.
@MainActor private final class PhotoMachine: MachineRequesting {
    private(set) var reads = 0
    private let photos: [Data]

    init(count: Int) {
        photos = (0..<count).map { Self.photo(width: Self.width(of: $0)).jpegData(compressionQuality: 0.8)! }
    }

    static func width(of photo: Int) -> CGFloat { CGFloat(200 + photo) }

    static func photo(width: CGFloat) -> UIImage {
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        return UIGraphicsImageRenderer(size: CGSize(width: width, height: 150), format: format).image { context in
            UIColor.systemTeal.setFill()
            context.fill(context.format.bounds)
        }
    }

    func request(_ type: WireRequest, payload: JSONValue) async throws -> JSONValue { .object([:]) }

    func subscribe(_ event: WireEvent, handler: @escaping @MainActor @Sendable (JSONValue) -> Void) -> () -> Void { {} }

    func readBytes(_ payload: JSONValue) async throws -> BytesPiece {
        reads += 1
        let data = photos[Int(payload["resource"]?["attachmentId"]?.stringValue ?? "") ?? 0]
        return BytesPiece(mime: "image/jpeg", size: data.count, version: "1", offset: 0, data: data)
    }
}
