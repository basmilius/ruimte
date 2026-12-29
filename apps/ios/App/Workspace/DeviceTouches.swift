import SwiftUI
import UIKit

/// What a device is told of the fingers on its screen, each point as a share from the top left.
enum DeviceTouch: Equatable {
    case pointer(DeviceTouchPhase, CGPoint)
    case pinch(DeviceTouchPhase, CGPoint, CGPoint)
}

enum DeviceTouchPhase: String {
    case down, move, up
}

/// Turns fingers into one pointer or a pinch, as the desktop's stream does. A first finger waits for a moment, since
/// the second finger of a pinch comes just after it and the device would take the first for a tap.
struct DeviceTouches<Finger: Hashable> {
    /// How far a waiting finger moves, as a share of the screen, before it is a swipe.
    static var slop: Double { 0.01 }

    private enum Mode {
        case idle, waiting, single, pinch
        /// One finger of a pinch is up; the other does nothing more until it is up too.
        case draining
    }

    private var mode = Mode.idle
    private var fingers: [(finger: Finger, point: CGPoint)] = []

    var waits: Bool { mode == .waiting }

    mutating func began(_ finger: Finger, at point: CGPoint) -> [DeviceTouch] {
        switch mode {
        case .idle:
            fingers = [(finger, point)]
            mode = .waiting
            return []
        case .waiting, .single:
            let lifted: [DeviceTouch] = mode == .single ? [.pointer(.up, fingers[0].point)] : []
            fingers.append((finger, point))
            mode = .pinch
            return lifted + [.pinch(.down, fingers[0].point, point)]
        case .pinch, .draining: return []
        }
    }

    mutating func moved(_ finger: Finger, to point: CGPoint) -> [DeviceTouch] {
        guard let index = fingers.firstIndex(where: { $0.finger == finger }) else { return [] }
        if mode == .waiting {
            let start = fingers[index].point
            guard hypot(point.x - start.x, point.y - start.y) >= Self.slop else { return [] }
            let down = settle()
            fingers[index].point = point
            return down + [.pointer(.move, point)]
        }
        fingers[index].point = point
        switch mode {
        case .single: return [.pointer(.move, point)]
        case .pinch: return [.pinch(.move, fingers[0].point, fingers[1].point)]
        case .idle, .waiting, .draining: return []
        }
    }

    mutating func ended(_ finger: Finger, at point: CGPoint) -> [DeviceTouch] {
        guard let index = fingers.firstIndex(where: { $0.finger == finger }) else { return [] }
        let down = settle()
        fingers[index].point = point
        let lifted: [DeviceTouch] =
            switch mode {
            case .single: [.pointer(.up, point)]
            case .pinch: [.pinch(.up, fingers[0].point, fingers[1].point)]
            case .idle, .waiting, .draining: []
            }
        fingers.remove(at: index)
        mode = fingers.isEmpty ? .idle : .draining
        return down + lifted
    }

    /// The finger that waited stays alone, so it goes down where it landed.
    mutating func settle() -> [DeviceTouch] {
        guard mode == .waiting else { return [] }
        mode = .single
        return [.pointer(.down, fingers[0].point)]
    }
}

/// Lies over the picture of a device and takes every finger on it.
struct DeviceTouchSurface: UIViewRepresentable {
    let touch: (DeviceTouch) -> Void

    func makeUIView(context: Context) -> UIView {
        let view = UIView()
        view.isMultipleTouchEnabled = true
        view.addGestureRecognizer(DeviceTouchRecognizer(touch))
        return view
    }

    func updateUIView(_ view: UIView, context: Context) {
        for case let recognizer as DeviceTouchRecognizer in view.gestureRecognizers ?? [] { recognizer.touch = touch }
    }
}

/// A recognizer rather than the view's own touches: it begins with the first finger, which keeps the swipe back of the
/// page and the scrolling around it from taking a swipe meant for the device.
final class DeviceTouchRecognizer: UIGestureRecognizer {
    private static let pinchWait = Duration.milliseconds(50)

    var touch: (DeviceTouch) -> Void
    private var touches = DeviceTouches<ObjectIdentifier>()
    private var settling: Task<Void, Never>?

    init(_ touch: @escaping (DeviceTouch) -> Void) {
        self.touch = touch
        super.init(target: nil, action: nil)
    }

    override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent) {
        for touch in touches.sorted(by: { $0.timestamp < $1.timestamp }) {
            send(self.touches.began(ObjectIdentifier(touch), at: share(touch)))
        }
        state = state == .possible ? .began : .changed
        settling?.cancel()
        guard self.touches.waits else { return }
        settling = Task { [weak self] in
            try? await Task.sleep(for: Self.pinchWait)
            guard !Task.isCancelled, let self else { return }
            send(self.touches.settle())
        }
    }

    override func touchesMoved(_ touches: Set<UITouch>, with event: UIEvent) {
        for touch in touches { send(self.touches.moved(ObjectIdentifier(touch), to: share(touch))) }
        state = .changed
    }

    override func touchesEnded(_ touches: Set<UITouch>, with event: UIEvent) { lift(touches, with: event) }

    override func touchesCancelled(_ touches: Set<UITouch>, with event: UIEvent) { lift(touches, with: event) }

    override func reset() {
        super.reset()
        settling?.cancel()
        touches = DeviceTouches()
    }

    private func lift(_ touches: Set<UITouch>, with event: UIEvent) {
        for touch in touches { send(self.touches.ended(ObjectIdentifier(touch), at: share(touch))) }
        let left = (event.touches(for: self) ?? []).contains { $0.phase != .ended && $0.phase != .cancelled }
        state = left ? .changed : .ended
    }

    private func share(_ touch: UITouch) -> CGPoint {
        DeviceView.position(of: touch.location(in: view), in: view?.bounds.size ?? .zero)
    }

    private func send(_ touches: [DeviceTouch]) { touches.forEach(touch) }
}
