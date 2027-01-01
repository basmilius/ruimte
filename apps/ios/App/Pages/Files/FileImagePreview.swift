import ImageIO
import SwiftUI
import UIKit

/// A picture decoded by ImageIO, which reads every format the system does: HEIC, HEIF, AVIF, TIFF, BMP and ICO too.
struct FileImage: Sendable {
    let image: UIImage
    /// The size the file declares, upright; the picture on screen may be smaller.
    let pixelWidth: Int
    let pixelHeight: Int

    /// `longestSide` bounds what is held in memory: a 48-megapixel photo decoded whole takes 190 MB.
    static func decode(_ data: Data, longestSide: Int = 4096) -> FileImage? {
        guard
            let source = CGImageSourceCreateWithData(data as CFData, [kCGImageSourceShouldCache: false] as CFDictionary)
        else { return nil }
        let frames = (0..<CGImageSourceGetCount(source)).compactMap { index -> (index: Int, width: Int, height: Int)? in
            guard let properties = CGImageSourceCopyPropertiesAtIndex(source, index, nil) as? [CFString: Any],
                let width = properties[kCGImagePropertyPixelWidth] as? Int,
                let height = properties[kCGImagePropertyPixelHeight] as? Int
            else { return nil }
            let orientation = properties[kCGImagePropertyOrientation] as? UInt32 ?? 1
            return orientation >= 5 ? (index, height, width) : (index, width, height)
        }
        // An icon file holds a picture per size, and the largest is the one to look at; an animation starts at its first.
        guard let frame = frames.max(by: { $0.width * $0.height < $1.width * $1.height }),
            let picture = CGImageSourceCreateThumbnailAtIndex(
                source, frame.index,
                [
                    kCGImageSourceCreateThumbnailFromImageAlways: true,
                    kCGImageSourceCreateThumbnailWithTransform: true,
                    kCGImageSourceShouldCacheImmediately: true,
                    kCGImageSourceThumbnailMaxPixelSize: min(max(frame.width, frame.height), longestSide),
                ] as CFDictionary)
        else { return nil }
        return FileImage(image: UIImage(cgImage: picture), pixelWidth: frame.width, pixelHeight: frame.height)
    }
}

struct FileImageView: UIViewRepresentable {
    /// Read as the view updates, so the view's value holds the photos of a lightbox by reference and not one of them.
    let image: () -> UIImage?
    let name: String
    /// False for a page of a lightbox that swiped away, which falls back to the whole picture as Photos does.
    var active: Bool
    /// A single tap, once it is clear it was not the first of a double tap.
    var onTap: (() -> Void)?
    /// A vertical drag while the picture is at rest, for a lightbox that carries it away; zoomed in, the drag pans.
    var onDrag: ((ChatLightboxDrag) -> Void)?

    init(
        image: @autoclosure @escaping () -> UIImage?, name: String, active: Bool = true, onTap: (() -> Void)? = nil,
        onDrag: ((ChatLightboxDrag) -> Void)? = nil
    ) {
        self.image = image
        self.name = name
        self.active = active
        self.onTap = onTap
        self.onDrag = onDrag
    }

    func makeUIView(context: Context) -> ZoomingImageView { ZoomingImageView() }

    func updateUIView(_ view: ZoomingImageView, context: Context) {
        if let image = image() { view.show(image) }
        view.imageView.accessibilityLabel = name
        view.onTap = onTap
        view.onDrag = onDrag
        if !active { view.zoomOut() }
    }
}

private final class RestingDragDelegate: NSObject, UIGestureRecognizerDelegate {
    weak var view: ZoomingImageView?

    func gestureRecognizerShouldBegin(_ gesture: UIGestureRecognizer) -> Bool {
        guard let view, view.onDrag != nil, view.zoomScale <= view.minimumZoomScale + 0.001,
            let pan = gesture as? UIPanGestureRecognizer
        else { return false }
        let velocity = pan.velocity(in: view)
        return abs(velocity.y) > abs(velocity.x)
    }

    func gestureRecognizer(
        _ gesture: UIGestureRecognizer, shouldRecognizeSimultaneouslyWith other: UIGestureRecognizer
    ) -> Bool { true }
}

final class ZoomingImageView: UIScrollView, UIScrollViewDelegate {
    let imageView = UIImageView()
    var onTap: (() -> Void)?
    var onDrag: ((ChatLightboxDrag) -> Void)?
    /// How large what it shows is, in points at a scale of one.
    private var shown = CGSize.zero
    private var fittedBounds = CGSize.zero
    private let dragDelegate = RestingDragDelegate()

    init() {
        super.init(frame: .zero)
        delegate = self
        showsVerticalScrollIndicator = false
        showsHorizontalScrollIndicator = false
        contentInsetAdjustmentBehavior = .never
        decelerationRate = .fast
        imageView.isAccessibilityElement = true
        imageView.accessibilityTraits = .image
        addSubview(imageView)
        let doubleTap = UITapGestureRecognizer(target: self, action: #selector(toggleZoom(_:)))
        doubleTap.numberOfTapsRequired = 2
        addGestureRecognizer(doubleTap)
        let tap = UITapGestureRecognizer(target: self, action: #selector(tapped))
        tap.require(toFail: doubleTap)
        addGestureRecognizer(tap)
        let drag = UIPanGestureRecognizer(target: self, action: #selector(dragged(_:)))
        dragDelegate.view = self
        drag.delegate = dragDelegate
        addGestureRecognizer(drag)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("init(coder:) is not supported") }

    func show(_ image: UIImage) {
        guard image !== imageView.image else { return }
        imageView.image = image
        fit(image.size)
    }

    /// A view that draws itself, such as live video, in place of a picture.
    func show(_ content: UIView, size: CGSize) {
        if content.superview !== imageView {
            content.autoresizingMask = [.flexibleWidth, .flexibleHeight]
            content.frame = imageView.bounds
            imageView.addSubview(content)
        }
        fit(size)
    }

    private func fit(_ size: CGSize) {
        // The next picture of a live view, under the zoom the person has.
        guard size != shown else { return }
        shown = size
        zoomScale = 1
        imageView.frame = CGRect(origin: .zero, size: size)
        contentSize = size
        fittedBounds = .zero
        setNeedsLayout()
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        guard bounds.width > 0, bounds.height > 0, shown.width > 0, shown.height > 0 else {
            return
        }
        if fittedBounds != bounds.size {
            let atRest = fittedBounds == .zero || zoomScale <= minimumZoomScale
            // A small picture keeps one point per pixel instead of growing into a blur.
            let fit = min(bounds.width / shown.width, bounds.height / shown.height, 1)
            minimumZoomScale = fit
            maximumZoomScale = max(fit * 8, 2)
            fittedBounds = bounds.size
            if atRest { zoomScale = fit }
        }
        centerImage()
    }

    func viewForZooming(in scrollView: UIScrollView) -> UIView? { imageView }

    func scrollViewDidZoom(_ scrollView: UIScrollView) { centerImage() }

    private func centerImage() {
        let horizontal = max((bounds.width - contentSize.width) / 2, 0)
        let vertical = max((bounds.height - contentSize.height) / 2, 0)
        let inset = UIEdgeInsets(top: vertical, left: horizontal, bottom: vertical, right: horizontal)
        if contentInset != inset { contentInset = inset }
    }

    func zoomOut() {
        if zoomScale > minimumZoomScale { setZoomScale(minimumZoomScale, animated: false) }
    }

    @objc private func tapped() { onTap?() }

    @objc private func dragged(_ gesture: UIPanGestureRecognizer) {
        let point = gesture.translation(in: self)
        let translation = CGSize(width: point.x, height: point.y)
        switch gesture.state {
        case .changed:
            onDrag?(.changed(translation: translation))
        case .ended, .cancelled, .failed:
            let speed = gesture.velocity(in: self)
            onDrag?(.ended(translation: translation, velocity: CGSize(width: speed.x, height: speed.y)))
        default:
            break
        }
    }

    @objc private func toggleZoom(_ gesture: UITapGestureRecognizer) {
        if zoomScale > minimumZoomScale {
            setZoomScale(minimumZoomScale, animated: true)
            return
        }
        let scale = min(max(minimumZoomScale * 3, 1), maximumZoomScale)
        let point = gesture.location(in: imageView)
        let size = CGSize(width: bounds.width / scale, height: bounds.height / scale)
        zoom(
            to: CGRect(
                x: point.x - size.width / 2, y: point.y - size.height / 2, width: size.width, height: size.height),
            animated: true)
    }
}

struct FileFooter: View {
    let items: [String]

    var body: some View {
        HStack(spacing: 12) {
            ForEach(Array(items.enumerated()), id: \.offset) { _, item in
                Text(verbatim: item).lineLimit(1).truncationMode(.middle)
            }
            Spacer(minLength: 0)
        }
        .font(.caption).monospacedDigit().foregroundStyle(MobileStyle.muted)
        .textSelection(.enabled)
        .padding(.horizontal, 16).padding(.vertical, 8)
        .frame(maxWidth: .infinity, alignment: .leading)
        .overlay(alignment: .top) { Divider().overlay(MobileStyle.border) }
        .accessibilityElement(children: .combine)
    }
}
