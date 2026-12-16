import RuimtePulsar
import RuimteTransport
import UIKit
import XCTest

@testable import Ruimte

final class ProjectArtworkTests: XCTestCase {
    func testImageRequestUsesProjectResourceAndSeparatesIdentityThemeAndVersion() throws {
        let light = try request()
        XCTAssertEqual(
            light.resource,
            .object([
                "kind": .string("projectIcon"), "projectId": .string("project"), "theme": .string("light"),
            ]))
        XCTAssertNotEqual(light, try request(dark: true))
        XCTAssertNotEqual(light, try request(version: "new"))
        XCTAssertNotEqual(light, try request(key: "replacement-machine-key"))
        XCTAssertNil(
            ProjectArtworkRequest(
                machineID: "machine", publicKey: "key",
                project: ProjectRowWire.summary(
                    "project", icon: .object(["kind": .string("lucide"), "value": .string("rocket")])
                ).projectSummary, dark: false))
    }

    func testViewImageRequestNamesTheViewTheThemeAndTheDigestItShows() throws {
        let light = String(repeating: "a", count: 64)
        let dark = String(repeating: "b", count: 64)
        let plain = ViewImage(light: .init(digest: light, ext: "png"))
        let both = ViewImage(light: .init(digest: light, ext: "png"), dark: .init(digest: dark, ext: "svg"))
        let shown = try viewRequest(plain)
        XCTAssertEqual(
            shown.resource,
            .object([
                "kind": .string("viewIcon"), "projectId": .string("project"), "viewId": .string("view"),
                "theme": .string("light"), "version": .string(light),
            ]))
        XCTAssertFalse(shown.whitensBlack)
        // Without a dark variant the dark theme reads the light bytes and turns a black logo white, as a project's.
        let fallback = try viewRequest(plain, dark: true)
        XCTAssertEqual(fallback.resource["theme"], .string("light"))
        XCTAssertEqual(fallback.resource["version"], .string(light))
        XCTAssertTrue(fallback.whitensBlack)
        XCTAssertNotEqual(shown, fallback)
        let own = try viewRequest(both, dark: true)
        XCTAssertEqual(own.resource["theme"], .string("dark"))
        XCTAssertEqual(own.resource["version"], .string(dark))
        XCTAssertFalse(own.whitensBlack, "A dark variant is drawn for the dark as it is")
        XCTAssertEqual(try viewRequest(both), shown)
        XCTAssertNotEqual(shown, try viewRequest(plain, view: "other"))
        XCTAssertNotEqual(shown, try viewRequest(plain, project: "other"))
        XCTAssertNotEqual(shown, try viewRequest(plain, machine: "other"))
        XCTAssertNotEqual(shown, try viewRequest(ViewImage(light: .init(digest: dark, ext: "png"))))
        XCTAssertNil(
            ProjectArtworkRequest(
                machineID: "machine", publicKey: "key", projectID: "project", viewID: "", image: plain, dark: false))
        XCTAssertTrue(try request(dark: true).whitensBlack)
    }

    @MainActor func testViewImageLoadsThroughTheSameBoundedLoaderApartFromTheProjectLogo() async throws {
        let data = UIGraphicsImageRenderer(size: CGSize(width: 64, height: 64)).pngData { context in
            UIColor.blue.setFill()
            context.fill(CGRect(x: 0, y: 0, width: 64, height: 64))
        }
        let client = ScriptedMachine([
            .bytesRead: { _ in
                .object([
                    "mime": .string("image/png"), "size": .number(Double(data.count)), "version": .string("v1"),
                    "offset": .number(0), "data": .string(data.base64EncodedString()),
                ])
            }
        ])
        let loader = ProjectArtworkLoader()
        let view = try viewRequest(ViewImage(light: .init(digest: String(repeating: "c", count: 64), ext: "png")))
        _ = try await loader.load(view, client: client)
        XCTAssertNotNil(loader.cached(view))
        XCTAssertNil(loader.cached(try request()))
        XCTAssertEqual(client.sent.first?.payload["resource"], view.resource)
    }

    @MainActor func testRasterLoadingUsesBoundedMachineResourceAndCachesImage() async throws {
        let data = UIGraphicsImageRenderer(size: CGSize(width: 512, height: 256)).pngData { context in
            UIColor.red.setFill()
            context.fill(CGRect(x: 0, y: 0, width: 512, height: 256))
        }
        let client = ScriptedMachine([
            .bytesRead: { _ in
                .object([
                    "mime": .string("image/png"), "size": .number(Double(data.count)), "version": .string("v1"),
                    "offset": .number(0), "data": .string(data.base64EncodedString()),
                ])
            }
        ])
        let loader = ProjectArtworkLoader()
        let descriptor = try request()
        let first = try await loader.load(descriptor, client: client)
        let second = try await loader.load(descriptor, client: client)
        XCTAssertTrue(first === second)
        XCTAssertEqual(client.requests, [.bytesRead])
        XCTAssertEqual(client.sent.first?.payload["resource"], descriptor.resource)
        XCTAssertEqual(first.cgImage?.width, 128)
        XCTAssertEqual(first.cgImage?.height, 64)
        XCTAssertNil(ProjectArtworkLoader.thumbnail(Data(repeating: 0, count: ProjectArtworkLoader.maximumBytes + 1)))
    }

    @MainActor func testSVGRendersOriginalColorsIntoNativeImage() async throws {
        let controller = UIViewController()
        controller.view.backgroundColor = .white
        let window = UIWindow.showing(controller)
        window.layoutIfNeeded()
        XCTAssertGreaterThan(window.safeAreaInsets.top, 0, "Exercise the phone's real top safe area")
        defer { window.close() }
        let data = Data(
            ##"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><defs><linearGradient id="g"><stop stop-color="#0000ff"/><stop offset="1" stop-color="#00ffff"/></linearGradient></defs><path fill="#ff0000" d="M0 0h50v100H0z"/><path fill="url(#g)" d="M50 0h50v100H50z"/></svg>"##
                .utf8)
        let result = try await ProjectSVGRasterizer(timeout: nil).render(data)
        let image = try XCTUnwrap(result.cgImage)
        let left = try pixel(image, x: image.width / 4, y: image.height / 2)
        let right = try pixel(image, x: image.width * 3 / 4, y: image.height / 2)
        XCTAssertGreaterThan(left[0], 230)
        XCTAssertLessThan(left[1], 25)
        XCTAssertLessThan(left[2], 25)
        XCTAssertGreaterThan(right[2], 230)
        XCTAssertLessThan(right[0], 25)
        XCTAssertGreaterThan(right[1], 60)
        for y in [2, image.height - 3] {
            let topOrBottom = try pixel(image, x: image.width / 4, y: y)
            XCTAssertGreaterThan(
                topOrBottom[0], 230, "The SVG must reach both vertical edges without a safe-area offset")
            XCTAssertGreaterThan(topOrBottom[3], 230)
        }
        let attachment = XCTAttachment(image: result)
        attachment.name = "project-artwork-svg"
        attachment.lifetime = .keepAlways
        add(attachment)
    }

    @MainActor func testSVGDocumentIsolatesUntrustedMarkup() {
        let hostile = Data(#"</img><script>fetch('https://example.invalid')</script><svg/>"#.utf8)
        let document = ProjectSVGRasterizer.document(hostile)
        XCTAssertFalse(document.contains("<script>"))
        XCTAssertFalse(document.contains("https://example.invalid"))
        XCTAssertTrue(document.contains("default-src 'none'; img-src data:"))
        XCTAssertTrue(document.contains(hostile.base64EncodedString()))
    }

    @MainActor func testOnlyALogoThatIsBlackThroughoutCountsAsBlack() {
        XCTAssertTrue(ProjectArtworkLoader.isBlack(square(.black)))
        XCTAssertFalse(ProjectArtworkLoader.isBlack(square(.systemOrange)))
        XCTAssertFalse(ProjectArtworkLoader.isBlack(square(.clear)))
    }

    @MainActor func testABlackLogoTurnsWhiteAndKeepsItsShape() {
        let white = ProjectArtworkLoader.white(square(.black))
        XCTAssertFalse(ProjectArtworkLoader.isBlack(white))
        XCTAssertEqual(white.size, CGSize(width: 32, height: 32))
    }

    private func square(_ color: UIColor) -> UIImage {
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        return UIGraphicsImageRenderer(size: CGSize(width: 32, height: 32), format: format).image { context in
            color.setFill()
            context.fill(CGRect(x: 8, y: 8, width: 16, height: 16))
        }
    }

    private func request(dark: Bool = false, version: String = "v1", key: String = "key") throws
        -> ProjectArtworkRequest
    {
        try XCTUnwrap(
            ProjectArtworkRequest(
                machineID: "machine", publicKey: key,
                project: ProjectRowWire.summary(
                    "project",
                    icon: .object([
                        "kind": .string("image"), "value": .string("https://untrusted.invalid/../../secret.svg"),
                        "version": .string(version),
                    ])
                ).projectSummary, dark: dark))
    }

    private func viewRequest(
        _ image: ViewImage, dark: Bool = false, view: String = "view", project: String = "project",
        machine: String = "machine"
    ) throws -> ProjectArtworkRequest {
        try XCTUnwrap(
            ProjectArtworkRequest(
                machineID: machine, publicKey: "key", projectID: project, viewID: view, image: image, dark: dark))
    }

    private func pixel(_ image: CGImage, x: Int, y: Int) throws -> [UInt8] {
        var bytes = [UInt8](repeating: 0, count: image.width * image.height * 4)
        try bytes.withUnsafeMutableBytes { storage in
            let context = try XCTUnwrap(
                CGContext(
                    data: storage.baseAddress, width: image.width, height: image.height,
                    bitsPerComponent: 8, bytesPerRow: image.width * 4, space: CGColorSpaceCreateDeviceRGB(),
                    bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue))
            context.draw(image, in: CGRect(x: 0, y: 0, width: image.width, height: image.height))
        }
        let offset = (y * image.width + x) * 4
        return Array(bytes[offset..<offset + 4])
    }
}
