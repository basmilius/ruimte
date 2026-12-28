import Foundation
import RuimtePulsar

/// A piece of a resource on a machine with its bytes as they are, whether the machine sent a binary reply or base64
/// in JSON.
public struct BytesPiece: Sendable, Equatable {
    public let mime: String
    public let size: Int
    public let version: String
    public let offset: Int
    public let data: Data

    public init(mime: String, size: Int, version: String, offset: Int, data: Data) {
        self.mime = mime
        self.size = size
        self.version = version
        self.offset = offset
        self.data = data
    }

    /// The header of a binary reply with the bytes that followed it.
    public init(header: JSONValue, data: Data) throws {
        guard let mime = header["mime"]?.stringValue, let size = Self.count(header["size"]),
            let version = header["version"]?.stringValue, let offset = Self.count(header["offset"]),
            data.count <= Int(WireConstants.bytesChunkMax), offset <= size, data.count <= size - offset
        else { throw MachineClientError.invalid(TransportWords.unreadablePiece) }
        self.init(mime: mime, size: size, version: version, offset: offset, data: data)
    }

    /// A whole, non-negative number as the contracts promise one; nil for a fraction, a negative, NaN or one past `Int`.
    private static func count(_ value: JSONValue?) -> Int? {
        guard let number = value?.numberValue, number >= 0 else { return nil }
        return Int(exactly: number)
    }

    /// A `bytes.read` result in JSON, its bytes in base64.
    public init(json result: JSONValue) throws {
        guard let encoded = result["data"]?.stringValue,
            encoded.utf8.count <= ((Int(WireConstants.bytesChunkMax) + 2) / 3) * 4,
            let data = Data(base64Encoded: encoded)
        else { throw MachineClientError.invalid(TransportWords.unreadablePiece) }
        try self.init(header: result, data: data)
    }
}

/// A binary frame as `encodeHeadedFrame` in the contracts writes it: a kind byte, the length of a JSON head as a
/// big-endian uint32, the head, then the bytes.
private struct HeadedFrame {
    let head: JSONValue
    let data: Data

    init?(_ frame: Data, kind: Int) {
        let start = frame.startIndex
        guard frame.count >= 5, frame[start] == UInt8(kind) else { return nil }
        let length = frame[(start + 1)..<(start + 5)].reduce(0) { $0 << 8 | Int($1) }
        guard length <= frame.count - 5 else { return nil }
        let headEnd = start + 5 + length
        guard let head = try? JSONValue.decode(Data(frame[(start + 5)..<headEnd])) else { return nil }
        self.head = head
        data = Data(frame[headEnd...])
    }
}

/// A `bytes.read` reply as one binary frame, whose head is `{ id, result }`, the result without `data`.
public struct BytesReply: Sendable {
    public let id: String
    public let header: JSONValue
    public let data: Data

    public init?(_ frame: Data) {
        guard let headed = HeadedFrame(frame, kind: WireConstants.bytesReplyKind),
            let id = headed.head["id"]?.stringValue, let result = headed.head["result"]
        else { return nil }
        self.id = id
        header = result
        data = headed.data
    }
}

/// One frame of a live stream in binary, whose head is `{ event, payload }`.
public struct LiveFrame: Sendable {
    public let event: String
    public let payload: JSONValue
    public let data: Data

    public init(event: String, payload: JSONValue, data: Data) {
        self.event = event
        self.payload = payload
        self.data = data
    }

    init?(_ frame: Data) {
        guard let headed = HeadedFrame(frame, kind: WireConstants.liveFrameKind),
            let event = headed.head["event"]?.stringValue, let payload = headed.head["payload"]
        else { return nil }
        self.init(event: event, payload: payload, data: headed.data)
    }
}
