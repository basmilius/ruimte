import CoreGraphics
import Foundation

/// The one curve a streamed answer moves on, for its words and for the list that follows them: a critically damped
/// spring. Its speed never jumps, so uneven steps of the target come out as a steady flow, and it never overshoots a
/// target that only grows.
struct ChatSpring: Equatable {
    /// How far it closes in per second. Behind a steady flow it runs 2 / pace seconds late.
    static let pace = 36.0

    var position: Double
    var velocity = 0.0

    /// Solved over the elapsed time, so the refresh rate and a late frame do not change the curve.
    mutating func advance(to target: Double, elapsed: Double) {
        let distance = position - target
        let slope = velocity + Self.pace * distance
        let decay = exp(-Self.pace * elapsed)
        position = target + (distance + slope * elapsed) * decay
        velocity = (velocity - Self.pace * slope * elapsed) * decay
    }
}

/// How much of an answer is on screen, in characters, while the rest of what arrived catches up. It writes a step ahead
/// of the clock and the words of that step fade in one after another, so the text is laid out fifteen times a second.
struct ChatReveal {
    static let step = 1.0 / 15
    /// More than this at once, a few lines, is no writing to follow and shows whole.
    static let burst = 200

    private var spring: ChatSpring
    private var writtenUntil: Double?

    init(position: Int) { spring = ChatSpring(position: Double(position)) }

    var position: Int { Int(spring.position) }

    mutating func jump(to position: Int) {
        spring = ChatSpring(position: Double(position))
        writtenUntil = nil
    }

    /// Without a floor the last characters of a gap crawl. A finished answer waits for nothing, so its tail goes faster.
    mutating func advance(to target: Int, now: Double, finished: Bool) {
        let elapsed = min(3 * Self.step, max(0, now + Self.step - (writtenUntil ?? now)))
        writtenUntil = now + Self.step
        let before = spring.position
        spring.advance(to: Double(target), elapsed: elapsed)
        spring.position = min(Double(target), max(spring.position, before + elapsed * (finished ? 600 : 240)))
        if position == target {
            spring.velocity = 0
            writtenUntil = nil
        }
    }

    static func boundaryCount(_ characters: [Character], position: Int, finished: Bool) -> Int {
        let end = min(characters.count, max(0, position))
        if finished && end == characters.count { return end }
        var cut = end
        while cut > 0 && cut < characters.count && !characters[cut].isWhitespace && !characters[cut - 1].isWhitespace {
            cut -= 1
        }
        if cut == characters.count && cut > 0 && !characters[cut - 1].isWhitespace {
            while cut > 0 && !characters[cut - 1].isWhitespace { cut -= 1 }
        }
        return end - cut > 32 ? end : cut
    }
}

/// When each word of a growing text starts to fade in: the words of one step spread evenly over it.
struct ChatWordArrivals {
    static let fade = 0.15

    /// By the place of the word in the text.
    private(set) var begins: [Int: Double] = [:]
    private var count: Int?
    private var spreadUntil = 0.0

    /// Words that were there on the first read stand there, unless the text itself just came in.
    mutating func read(_ text: String, arriving: Bool, now: Double) {
        begins = begins.filter { now < $0.value + Self.fade }
        let ends = Self.wordEnds(text)
        let known = count ?? (arriving ? 0 : ends.count)
        count = ends.count
        if ends.count < known { begins = [:] }
        guard arriving, ends.count > known, let last = ends.last else { return }
        let from = known == 0 ? 0 : ends[known - 1]
        let start = min(max(now, spreadUntil), now + ChatReveal.step)
        for word in known..<ends.count {
            let before = Double((word == known ? from : ends[word - 1]) - from)
            begins[word] = start + ChatReveal.step * before / Double(max(1, last - from))
        }
        spreadUntil = start + ChatReveal.step
    }

    /// Where every word ends, the white space after it included.
    static func wordEnds(_ text: String) -> [Int] {
        var ends: [Int] = []
        var length = 0
        var open = false
        for character in text {
            length += 1
            open = !character.isWhitespace
            if !open { ends.append(length) }
        }
        if open { ends.append(length) }
        return ends
    }
}

/// How a list follows its end. What is drawn runs to the end on the curve of the words. The list itself stands ahead of
/// that, at `position`, so nothing has to happen between two changes.
struct ChatFollow: Equatable {
    /// How long it waits before it goes back up. Markdown that settles takes a line or two less room for a moment.
    static let patience = 0.25
    /// How soon it goes on while the end is further than the list may stand ahead.
    static let frame = 1.0 / 120

    private(set) var position = 0.0
    private(set) var end = 0.0
    private var spring = ChatSpring(position: 0)
    private var readAt = 0.0
    private var droppedAt: Double?

    mutating func rest(at offset: Double) {
        self = ChatFollow()
        position = offset
        end = offset
        spring.position = offset
    }

    /// Where the rows are drawn, as an offset of the list.
    func drawn(at now: Double) -> ChatSpring {
        var drawn = spring
        drawn.advance(to: end, elapsed: max(0, now - readAt))
        return abs(drawn.position - end) < 0.1 && abs(drawn.velocity) < 1 ? ChatSpring(position: end) : drawn
    }

    /// Goes on to `next` at the speed it has, once the rows on screen moved by `shift` in the list. The list gets no
    /// more than `lead` ahead of what is drawn, since it drops the rows above it. Returns after how long to go on, if
    /// it is not there yet.
    mutating func go(to next: Double, shift: Double, lead: Double, now: Double) -> Double? {
        spring = drawn(at: now)
        readAt = now
        spring.position += shift
        position += shift
        end += shift
        var wait: Double?
        if next < end - 0.5 {
            let since = droppedAt ?? now
            droppedAt = since
            let waits = Self.patience - (now - since)
            if waits > 0.001 { wait = waits }
        }
        if wait == nil {
            droppedAt = nil
            end = next
        }
        position = end < position ? end : max(position, min(end, spring.position + lead))
        return position < end ? Self.frame : wait
    }
}
