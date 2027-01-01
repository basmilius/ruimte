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
    /// More characters than this between two steps are no even flow. Claude often sends most of an answer in one piece.
    static let lump = 100

    private var spring: ChatSpring
    private var writtenUntil: Double?
    private var target: Int
    /// Characters per second while a lump is written, since the spring alone would have it there in a few steps.
    private var limit: Double?

    init(position: Int) {
        spring = ChatSpring(position: Double(position))
        target = position
    }

    var position: Int { Int(spring.position) }

    /// How long a lump may take: a longer one takes longer, up to where a person would wait for it.
    static func seconds(for count: Double) -> Double { min(0.65, 0.3 * (count / 200).squareRoot()) }

    mutating func jump(to position: Int) { self = ChatReveal(position: position) }

    /// Goes on from another place at the speed it has.
    mutating func move(to position: Int) {
        spring.position = Double(position)
        target = position
    }

    /// Without a floor the last characters of a gap crawl. A finished answer waits for nothing, so its tail goes faster.
    mutating func advance(to next: Int, now: Double, finished: Bool) {
        let elapsed = min(3 * Self.step, max(0, now + Self.step - (writtenUntil ?? now)))
        writtenUntil = now + Self.step
        let before = spring.position
        let grown = Double(max(0, next - target))
        let gap = Double(next) - before
        target = next
        let isLump = grown > Double(Self.lump)
        if isLump { limit = max(limit ?? 0, gap / Self.seconds(for: gap)) }
        spring.advance(to: Double(next), elapsed: elapsed)
        spring.position = min(Double(next), max(spring.position, before + elapsed * (finished ? 600 : 240)))
        // What flows in meanwhile goes on top, so it does not hold the lump up.
        if let limit, spring.position > before + limit * elapsed + (isLump ? 0 : grown) {
            spring.position = before + limit * elapsed + (isLump ? 0 : grown)
            spring.velocity = min(spring.velocity, limit)
        }
        if position == next {
            spring.velocity = 0
            writtenUntil = nil
            limit = nil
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
    /// As many as a step has frames at 120 Hz. More words than that go in groups, which nobody sees and which saves a
    /// long step most of its work.
    static let groups = 8

    /// By the place of the word in the text, or of the first word of a group, which goes on to the next one here.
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
        let size = (ends.count - known + Self.groups - 1) / Self.groups
        for word in stride(from: known, to: ends.count, by: size) {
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
