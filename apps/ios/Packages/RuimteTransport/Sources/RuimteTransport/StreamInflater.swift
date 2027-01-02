import Foundation
import RuimtePulsar
import zlib

/// How a machine and this app compress what goes over a direct channel, `DIRECT_COMPRESSION_OFFERED` in the contracts.
enum DirectCompression: CaseIterable, Sendable {
    /// Several deflate streams, each for one chat or terminal at a time.
    case windows
    /// One deflate stream, from machines before `windows`.
    case stream
    /// Each frame by itself, and only from the machine.
    case frames

    var name: String {
        switch self {
        case .windows: WireConstants.directWindowsCompression
        case .stream: WireConstants.directStreamCompression
        case .frames: WireConstants.directCompression
        }
    }

    /// A machine that offers one of these also reads deflated frames from this app, which one on `frames` refuses.
    var sharesWindows: Bool { self != .frames }

    /// The first this app knows of what the machine offers, best first.
    static func chosen(from offer: JSONValue?) -> Self? {
        allCases.first { offer?.arrayValue?.contains(.string($0.name)) == true }
    }
}

/// What a stream frame says in front of its deflate bytes, as `decodeStreamPayload` in the contracts reads it: how many
/// text frames it holds and the bytes of each, as unsigned LEB128.
struct StreamPayload {
    let frameBytes: [Int]
    let deflated: Data

    /// Every flush ends with these, which the machine leaves off.
    private static let flushTail = Data([0x00, 0x00, 0xFF, 0xFF])

    /// Nil for a malformed payload, or one that declares more than a stream frame may hold.
    init?(_ payload: Data) {
        var rest = payload[...]
        guard let count = Self.varint(&rest), count > 0 else { return nil }
        var frameBytes: [Int] = []
        var total = 0
        for _ in 0..<count {
            guard let bytes = Self.varint(&rest), bytes > 0 else { return nil }
            total += bytes
            guard total <= WireConstants.directStreamMaxBytes else { return nil }
            frameBytes.append(bytes)
        }
        guard !rest.isEmpty else { return nil }
        self.frameBytes = frameBytes
        deflated = rest + Self.flushTail
    }

    private static func varint(_ rest: inout Data) -> Int? {
        var value = 0
        for index in 0..<3 {
            guard let byte = rest.popFirst() else { return nil }
            value |= Int(byte & 0x7F) << (7 * index)
            if byte & 0x80 == 0 { return value }
        }
        return nil
    }
}

/// One deflate stream of the machine, for the life of a link: its frames are deflated against the ones before them.
/// The Compression framework promises no output at a flush, so this is zlib itself.
final class StreamInflater {
    // zlib keeps a pointer back to this, so it must not move.
    private let stream: UnsafeMutablePointer<z_stream>

    init?() {
        let made = UnsafeMutablePointer<z_stream>.allocate(capacity: 1)
        made.initialize(to: z_stream())
        guard inflateInit2_(made, -MAX_WBITS, ZLIB_VERSION, Int32(MemoryLayout<z_stream>.size)) == Z_OK else {
            // Before `stream` is set, since a failed init of a whole object still runs `deinit`.
            made.deallocate()
            return nil
        }
        stream = made
    }

    deinit {
        inflateEnd(stream)
        stream.deallocate()
    }

    /// Inflates one flushed chunk to exactly `count` bytes; nil for anything else, after which the stream is no use.
    func inflate(_ deflated: Data, count: Int) -> Data? {
        // One byte of room too many, so a chunk that holds more than it declared shows.
        var output = Data(count: count + 1)
        var source = deflated
        let status = source.withUnsafeMutableBytes { input in
            output.withUnsafeMutableBytes { target in
                stream.pointee.next_in = input.bindMemory(to: Bytef.self).baseAddress
                stream.pointee.avail_in = uInt(input.count)
                stream.pointee.next_out = target.bindMemory(to: Bytef.self).baseAddress
                stream.pointee.avail_out = uInt(target.count)
                return zlib.inflate(stream, Z_SYNC_FLUSH)
            }
        }
        guard status == Z_OK, stream.pointee.avail_in == 0, stream.pointee.avail_out == 1 else { return nil }
        return output.prefix(count)
    }
}
