import Foundation
import RuimtePulsar
import RuimteTransport
import XCTest

@testable import Ruimte

@MainActor final class FileSavingTests: XCTestCase {
    func testOnlyWhatThePhotoLibraryHoldsIsOfferedForIt() {
        for mime in ["image/png", "image/heic", "video/mp4", "video/quicktime"] {
            XCTAssertTrue(FileKinds.photosTakes(mime: mime), mime)
        }
        for mime in ["image/svg+xml", "application/pdf", "audio/mpeg", "model/stl", ""] {
            XCTAssertFalse(FileKinds.photosTakes(mime: mime), mime)
        }
    }

    func testTheLibraryGetsTheFilesOwnBytesAndName() async {
        let library = PhotoLibraryFake()
        let machine = BytesMachine(data: Data([1, 2, 3, 4]))
        let model = FilePhotosModel(library: library)
        let picture = await model.save(client: machine, path: "/work/dist/01-shed.png", mime: "image/png")
        let video = await model.save(client: machine, path: "C:\\work\\clip.mp4", mime: "video/mp4")
        XCTAssertEqual(picture?.saved, true)
        XCTAssertEqual(video?.saved, true)
        XCTAssertEqual(
            library.added,
            [
                .init(data: machine.data, name: "01-shed.png", video: false),
                .init(data: machine.data, name: "clip.mp4", video: true),
            ])
        XCTAssertFalse(model.saving)
    }

    func testARefusalReadsNothingFromTheMachine() async {
        let library = PhotoLibraryFake(allowed: false)
        let machine = BytesMachine(data: Data([1]))
        let outcome = await FilePhotosModel(library: library).save(
            client: machine, path: "/work/a.png", mime: "image/png")
        XCTAssertEqual(outcome?.saved, false)
        XCTAssertEqual(machine.reads, 0)
        XCTAssertEqual(library.added, [])
    }

    func testAFailureSaysSoAndLeavesTheNextSaveFree() async {
        let library = PhotoLibraryFake(fails: true)
        let model = FilePhotosModel(library: library)
        let outcome = await model.save(
            client: BytesMachine(data: Data([1])), path: "/work/a.ico", mime: "image/x-icon")
        XCTAssertEqual(outcome?.saved, false)
        XCTAssertFalse(outcome?.note.isEmpty ?? true)
        XCTAssertFalse(model.saving)
    }

    /// iOS ends an app that adds to the library without it, the share sheet's Save Image included.
    func testThisBuildSaysWhyItAddsToPhotos() throws {
        let words = Bundle.main.object(forInfoDictionaryKey: "NSPhotoLibraryAddUsageDescription") as? String
        XCTAssertFalse(try XCTUnwrap(words).isEmpty)
    }
}

private final class PhotoLibraryFake: PhotoLibraryAdding, @unchecked Sendable {
    struct Added: Equatable {
        let data: Data
        let name: String
        let video: Bool
    }

    private let allowed: Bool
    private let fails: Bool
    private(set) var added: [Added] = []

    init(allowed: Bool = true, fails: Bool = false) {
        self.allowed = allowed
        self.fails = fails
    }

    func mayAdd() async -> Bool { allowed }

    func add(_ data: Data, name: String, video: Bool) async throws {
        if fails { throw CocoaError(.featureUnsupported) }
        added.append(Added(data: data, name: name, video: video))
    }
}

@MainActor private final class BytesMachine: MachineRequesting {
    let data: Data
    private(set) var reads = 0

    init(data: Data) { self.data = data }

    func request(_ type: WireRequest, payload: JSONValue) async throws -> JSONValue {
        guard type == .bytesRead else { return .object([:]) }
        reads += 1
        return .object([
            "mime": .string("application/octet-stream"), "size": .number(Double(data.count)),
            "version": .string("1"), "offset": .number(0), "data": .string(data.base64EncodedString()),
        ])
    }

    func subscribe(_ event: WireEvent, handler: @escaping @MainActor @Sendable (JSONValue) -> Void) -> () -> Void { {} }
}
