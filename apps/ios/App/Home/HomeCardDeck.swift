import SwiftUI
import UIKit

/// The cards that wait on a person, as a stack. The card on top goes aside with a swipe or an
/// arrow and the one under it comes up, and after the last comes the first.
struct HomeCardDeck<Card: View>: View {
    let waiting: [HomeWait]
    @Binding var stack: HomeStack
    let turn: HomeCardTurn
    @ViewBuilder let card: (HomeWait) -> Card
    @State private var drag: CGFloat = 0
    @State private var width: CGFloat = 0
    @State private var heights: [String: CGFloat] = [:]
    /// The card that shows beside the one on top: the next one under it, or the last one on its way out.
    @State private var other: Other?
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    private struct Other: Equatable {
        let id: String
        let role: Role
    }

    private enum Role: Equatable {
        case top, under
        case leaving(CGFloat)
    }

    private struct Placed: Identifiable {
        let wait: HomeWait
        let role: Role
        var id: String { wait.id }
    }

    private var ids: [String] { waiting.map(\.id) }

    private var placed: [Placed] {
        guard !waiting.isEmpty else { return [] }
        let shown = waiting[stack.index(in: ids)]
        let second = other.flatMap { other in
            waiting.first { $0.id == other.id && $0.id != shown.id }.map { Placed(wait: $0, role: other.role) }
        }
        return [Placed(wait: shown, role: .top)] + [second].compactMap(\.self)
    }

    /// As tall as the card on top, once it was measured.
    private var height: CGFloat? { waiting.isEmpty ? nil : heights[waiting[stack.index(in: ids)].id] }

    var body: some View {
        ZStack(alignment: .top) {
            ForEach(placed) { place in
                let lift = place.role == .under ? min(1, abs(drag) / max(1, width)) : 1
                card(place.wait)
                    .fixedSize(horizontal: false, vertical: true)
                    .onGeometryChange(for: CGFloat.self) {
                        $0.size.height
                    } action: {
                        heights[place.id] = $0
                    }
                    .frame(height: height, alignment: .top)
                    // A taller card does not stick out under the one on top.
                    .mask(alignment: .top) {
                        Rectangle().padding(.bottom, place.role == .under ? 0 : -Self.spill)
                    }
                    // From where the edge of the next card shows under the stack.
                    .scaleEffect(1 - (1 - lift) * 2 * HomeStackEdges.drop / max(1, width), anchor: .bottom)
                    .offset(y: (1 - lift) * HomeStackEdges.drop)
                    .rotationEffect(.degrees(reduceMotion ? 0 : tilt(place.role)), anchor: .bottom)
                    .offset(x: shift(place.role))
                    .zIndex(depth(place.role))
                    .allowsHitTesting(place.role == .top)
                    .accessibilityHidden(place.role != .top)
            }
        }
        .frame(maxWidth: .infinity)
        .onGeometryChange(for: CGFloat.self) {
            $0.size.width
        } action: {
            width = $0
        }
        .contentShape(Rectangle())
        .gesture(HomeCardPan(enabled: waiting.count > 1, moved: move, ended: end))
        .onChange(of: turn.asked) { _, _ in arrow(turn.offset) }
        .sensoryFeedback(.selection, trigger: turn.taken)
    }

    private static var spill: CGFloat { 2000 }

    private func shift(_ role: Role) -> CGFloat {
        switch role {
        case .top: drag
        case .under: 0
        case .leaving(let side): side * width * 1.15
        }
    }

    private func tilt(_ role: Role) -> Double { Double(shift(role) / max(1, width)) * 5 }

    private func depth(_ role: Role) -> Double {
        switch role {
        case .under: 0
        case .top: 1
        case .leaving: 2
        }
    }

    private var motion: Animation { .smooth(duration: 0.3) }

    private func move(_ distance: CGFloat) {
        drag = distance
        reveal(distance < 0 ? 1 : -1)
    }

    /// Puts the card a turn would bring under the one on top.
    private func reveal(_ side: Int) {
        var next = stack
        next.step(side, in: ids)
        let under = Other(id: ids[next.index(in: ids)], role: .under)
        if other != under { other = under }
    }

    private func end(_ distance: CGFloat, _ velocity: CGFloat) {
        let side = distance < 0 ? 1 : -1
        // Where the finger was heading decides, so a short flick turns as well as a long drag.
        let heading = distance + velocity * 0.2
        if heading * distance > 0, abs(heading) > width / 3 {
            go(side)
        } else {
            settle { drag = 0 }
        }
    }

    private func arrow(_ side: Int) {
        guard waiting.count > 1 else { return }
        if reduceMotion { return go(side) }
        // The next card has to lie under this one before it can come up.
        withAnimation(.linear(duration: 0.01)) {
            reveal(side)
        } completion: {
            go(side)
        }
    }

    private func go(_ side: Int) {
        guard waiting.count > 1 else { return settle { drag = 0 } }
        let leaving = ids[stack.index(in: ids)]
        turn.taken += 1
        settle {
            stack.step(side, in: ids)
            other = Other(id: leaving, role: .leaving(CGFloat(-side)))
            drag = 0
        }
    }

    private func settle(_ change: () -> Void) {
        if reduceMotion {
            change()
            other = nil
            return
        }
        let round = turn.begin()
        withAnimation(motion, change) {
            // A finger that took the cards up again meanwhile still needs both.
            if turn.round == round && drag == 0 { other = nil }
        }
    }
}

/// What the arrows over the deck ask of it.
@MainActor @Observable final class HomeCardTurn {
    private(set) var asked = 0
    @ObservationIgnored private(set) var offset = 1
    @ObservationIgnored private(set) var round = 0
    var taken = 0

    func ask(_ offset: Int) {
        self.offset = offset
        asked += 1
    }

    func begin() -> Int {
        round += 1
        return round
    }
}

/// A sideways drag that goes before the one that turns the pages of Home, and leaves an up or down one to the page.
private struct HomeCardPan: UIGestureRecognizerRepresentable {
    let enabled: Bool
    let moved: (CGFloat) -> Void
    let ended: (_ distance: CGFloat, _ velocity: CGFloat) -> Void

    func makeCoordinator(converter: CoordinateSpaceConverter) -> Coordinator { Coordinator() }

    func makeUIGestureRecognizer(context: Context) -> UIPanGestureRecognizer {
        let pan = UIPanGestureRecognizer()
        pan.maximumNumberOfTouches = 1
        pan.delegate = context.coordinator
        return pan
    }

    func updateUIGestureRecognizer(_ pan: UIPanGestureRecognizer, context: Context) {
        if pan.isEnabled != enabled { pan.isEnabled = enabled }
    }

    func handleUIGestureRecognizerAction(_ pan: UIPanGestureRecognizer, context: Context) {
        let distance = pan.translation(in: pan.view).x
        switch pan.state {
        case .began, .changed: moved(distance)
        case .ended: ended(distance, pan.velocity(in: pan.view).x)
        case .cancelled, .failed: ended(0, 0)
        default: break
        }
    }

    final class Coordinator: NSObject, UIGestureRecognizerDelegate {
        func gestureRecognizerShouldBegin(_ gesture: UIGestureRecognizer) -> Bool {
            guard let pan = gesture as? UIPanGestureRecognizer else { return false }
            let velocity = pan.velocity(in: pan.view)
            return abs(velocity.x) > abs(velocity.y)
        }

        func gestureRecognizer(
            _ gesture: UIGestureRecognizer, shouldBeRequiredToFailBy other: UIGestureRecognizer
        ) -> Bool {
            guard let scroll = other.view as? UIScrollView, other === scroll.panGestureRecognizer else { return false }
            return scroll.contentSize.width > scroll.bounds.width && gesture.view?.isDescendant(of: scroll) == true
        }
    }
}
