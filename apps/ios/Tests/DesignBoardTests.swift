import XCTest

@testable import Ruimte

final class DesignBoardTests: XCTestCase {
    private let card = CGSize(width: 1200, height: 675)

    func testAWideBoardFitsItsWidthAndStandsInTheMiddle() {
        let camera = DesignBoard.fit(board: CGSize(width: 3312, height: 900), frame: card)
        XCTAssertEqual(camera.zoom, (1200 - 96) / 3312.0, accuracy: 1e-9)
        XCTAssertEqual(camera.x, 48, accuracy: 1e-9)
        XCTAssertEqual(camera.y, (675 - 900 * camera.zoom) / 2, accuracy: 1e-9)
        let extent = DesignBoard.extent(board: CGSize(width: 3312, height: 900), camera: camera)
        XCTAssertEqual(extent.width, 1200, accuracy: 1e-9)
    }

    func testATallBoardStartsAtItsTop() {
        let camera = DesignBoard.fit(board: CGSize(width: 2208, height: 6000), frame: CGSize(width: 402, height: 700))
        XCTAssertEqual(camera.zoom, (402 - 96) / 2208.0, accuracy: 1e-9)
        XCTAssertEqual(camera.y, 48)
    }

    func testANarrowBoardKeepsItsOwnSizeInTheMiddle() {
        let camera = DesignBoard.fit(board: CGSize(width: 600, height: 300), frame: card)
        XCTAssertEqual(camera, DesignBoard.Camera(x: 300, y: 187.5, zoom: 1))
    }

    func testAVeryWideBoardStopsAtTheSmallestZoom() {
        let camera = DesignBoard.fit(board: CGSize(width: 40000, height: 800), frame: CGSize(width: 402, height: 700))
        XCTAssertEqual(camera.zoom, 0.1)
        XCTAssertEqual(camera.x, 48)
        XCTAssertEqual(camera.y, (700 - 80) / 2.0, accuracy: 1e-9)
    }

    func testThePageIsAsLargeAsTheFrameAtTheFittedZoom() {
        let frame = CGSize(width: 402, height: 700)
        let board = CGSize(width: 2208, height: 1000)
        let camera = DesignBoard.fit(board: board, frame: frame)
        let layout = DesignBoard.layout(board: board, frame: frame, camera: camera)
        XCTAssertEqual(layout.minX * camera.zoom, 48, accuracy: 1e-9)
        XCTAssertEqual(layout.minY * camera.zoom, camera.y, accuracy: 1e-9)
        XCTAssertEqual(layout.width * camera.zoom, 402, accuracy: 1e-9)
        XCTAssertEqual(layout.height * camera.zoom, 700, accuracy: 1e-9)
    }

    func testAPageIsABoardOnlyByTheCanvasMeta() {
        func board(_ html: String) -> Bool { DesignBoard.isBoard(Data(html.utf8)) }
        XCTAssertTrue(board(#"<head><meta name="ruimte-design" content="canvas"></head>"#))
        XCTAssertTrue(board("<HEAD><META CONTENT='canvas' NAME=ruimte-design /></HEAD>"))
        XCTAssertFalse(board(#"<meta name="ruimte-design" content="Canvas">"#))
        XCTAssertFalse(board(#"<meta name="description" content="canvas"><p>ruimte-design</p>"#))
        XCTAssertFalse(board(#"<metadata name="ruimte-design" content="canvas">"#))
        XCTAssertFalse(board("<h1>A page</h1>"))
    }
}

private final class BeganPinch: UIPinchGestureRecognizer {
    override var state: UIGestureRecognizer.State {
        get { .began }
        set {}
    }
}

@MainActor final class DesignBoardViewTests: XCTestCase {
    func testABoardOpensFittedAndStandsWhereAPersonLeftItWhenItsProcessEnds() async throws {
        let html = """
            <!doctype html><head><meta name="ruimte-design" content="canvas"></head>\
            <body style="margin: 0"><div style="width: 2000px; height: 3000px"></div></body>
            """
        let camera = DesignBoardCamera()
        camera.isBoard = true
        let frame = ChatVisualFrame(
            visual: ChatVisual(id: "board", title: "Board", at: 0), page: Data(html.utf8), theme: .dark, fill: true,
            board: camera)
        let coordinator = ChatVisualFrame.Coordinator()
        coordinator.parent = frame
        let view = ChatVisualFrame.webView(frame, coordinator: coordinator)
        let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        let window = UIWindow(windowScene: scene)
        window.frame = CGRect(x: 0, y: 0, width: 400, height: 760)
        view.frame = window.frame
        window.addSubview(view)
        window.isHidden = false
        defer { window.isHidden = true }
        let scrollView = view.scrollView
        let fit = (400 - 2 * DesignBoard.pad) / 2000

        await shown(view)
        XCTAssertEqual(scrollView.zoomScale, fit, accuracy: 0.001)
        XCTAssertEqual(scrollView.contentSize.width, 400, accuracy: 1)

        coordinator.perform(NSSelectorFromString("moved:"), with: BeganPinch())
        scrollView.setZoomScale(2, animated: false)
        scrollView.setContentOffset(CGPoint(x: 900, y: 1200), animated: false)
        await fulfillment(
            of: [expectation(for: NSPredicate { _, _ in camera.view?.zoom == 2 }, evaluatedWith: nil)], timeout: 30)
        try endProcess(of: view)
        await shown(view)
        XCTAssertEqual(scrollView.zoomScale, 2, accuracy: 0.001)
        XCTAssertEqual(scrollView.contentOffset.x, 900, accuracy: 1)
        XCTAssertEqual(scrollView.contentOffset.y, 1200, accuracy: 1)

        // Ending there again without a touch in between, the place itself may be what ends it.
        try endProcess(of: view)
        await shown(view)
        XCTAssertEqual(scrollView.zoomScale, fit, accuracy: 0.001)
    }

    private func shown(_ view: UIView) async {
        await fulfillment(of: [expectation(for: NSPredicate(format: "alpha == 1"), evaluatedWith: view)], timeout: 30)
    }

    /// Ends the page's process as iOS does, and waits until the view heard of it.
    private func endProcess(of view: UIView) throws {
        let process = try XCTUnwrap(view.value(forKey: "_webProcessIdentifier") as? NSNumber).int32Value
        let hidden = XCTNSPredicateExpectation(predicate: NSPredicate(format: "alpha == 0"), object: view)
        kill(process, SIGKILL)
        XCTAssertEqual(XCTWaiter.wait(for: [hidden], timeout: 30), .completed)
    }
}
