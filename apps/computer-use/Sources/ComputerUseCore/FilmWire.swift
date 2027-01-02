import Foundation

/// The bytes of a film on the socket: `magic`, then messages of a kind, a big-endian length and a payload. The daemon
/// tells a film from a refusal by its first byte, since a refusal is JSON.
public enum FilmWire {
    public static let magic = Data([0x52, 0x43, 0x55, 0x46, 0x01, 0x00, 0x00, 0x00])

    private enum Kind: UInt8 {
        case view = 1
        case frame = 2
        case alive = 3
    }

    /// Everything about the picture except the picture, as JSON.
    public static func view(_ json: Data) -> Data {
        message(.view, json)
    }

    /// One H.264 access unit in Annex-B, behind the header a live stream frame has (`live-stream.ts`).
    public static func frame(sequence: UInt32, width: Int, height: Int, data: Data) -> Data {
        var payload = Data(capacity: 12 + data.count)
        payload.append(bigEndian: UInt32(data.count))
        payload.append(bigEndian: sequence)
        payload.append(bigEndian: UInt16(clamping: width))
        payload.append(bigEndian: UInt16(clamping: height))
        payload.append(data)
        return message(.frame, payload)
    }

    /// Says nothing, and fails to be written once the reader left.
    public static let alive = message(.alive, Data())

    private static func message(_ kind: Kind, _ payload: Data) -> Data {
        var message = Data(capacity: 5 + payload.count)
        message.append(kind.rawValue)
        message.append(bigEndian: UInt32(payload.count))
        message.append(payload)
        return message
    }
}

public enum AnnexB {
    private static let startCode = Data([0, 0, 0, 1])

    /// Turns the units an encoder writes, each behind its length in `lengthBytes` bytes, into units behind start codes,
    /// with the parameter sets in front of a key frame. Nil for units that do not add up.
    public static func accessUnit(lengthPrefixed data: Data, lengthBytes: Int, parameterSets: [Data]) -> Data? {
        var unit = Data(capacity: data.count + 64)
        for set in parameterSets {
            unit.append(startCode)
            unit.append(set)
        }
        var offset = data.startIndex
        while offset < data.endIndex {
            guard data.endIndex - offset > lengthBytes else {
                return nil
            }
            let length = data[offset..<offset + lengthBytes].reduce(0) { $0 << 8 | Int($1) }
            offset += lengthBytes
            guard length > 0, data.endIndex - offset >= length else {
                return nil
            }
            unit.append(startCode)
            unit.append(data[offset..<offset + length])
            offset += length
        }
        return unit
    }
}

/// Video has no transparency either, so the see-through corners of a window get its own pixels from further in, the way
/// `JPEG` fills them, right in the captured picture.
public enum CornerFill {
    /// `pixels` holds `height` rows of `bytesPerRow` bytes in BGRA, premultiplied; `reach` is in pixels.
    public static func apply(to pixels: UnsafeMutablePointer<UInt8>, width: Int, height: Int, bytesPerRow: Int, reach: Int) {
        // The straight sides of a round corner run on past the point where its diagonal is solid.
        let side = min(reach * 3, width / 2, height / 2)
        guard reach > 0, side > reach else {
            return
        }
        for y in 0..<side {
            for x in 0..<side {
                for (column, row, inX, inY) in [
                    (x, y, reach, reach),
                    (width - 1 - x, y, -reach, reach),
                    (x, height - 1 - y, reach, -reach),
                    (width - 1 - x, height - 1 - y, -reach, -reach),
                ] {
                    // In bounds: a corner square is at most half the picture, and `reach` leads into it from its edge.
                    let pixel = pixels + row * bytesPerRow + column * 4
                    let clear = 255 - Int(pixel[3])
                    guard clear > 0 else {
                        continue
                    }
                    let under = pixels + (row + inY) * bytesPerRow + (column + inX) * 4
                    for channel in 0..<3 {
                        pixel[channel] = UInt8(min(255, Int(pixel[channel]) + Int(under[channel]) * clear / 255))
                    }
                    pixel[3] = 255
                }
            }
        }
    }
}

extension Data {
    fileprivate mutating func append(bigEndian value: some FixedWidthInteger) {
        Swift.withUnsafeBytes(of: value.bigEndian) { append(contentsOf: $0) }
    }
}
