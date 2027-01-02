import CryptoKit
import Foundation

public enum PushCryptoError: Error, LocalizedError, Sendable {
    case invalid, expired, unknownMachine, wrongDevice, replay
    public var errorDescription: String? {
        switch self {
        case .invalid: String(localized: "Could not verify the notification.", bundle: .module)
        case .expired:
            String(
                localized: "This notification has expired. Open the session to see its current state.", bundle: .module)
        case .unknownMachine:
            String(localized: "This notification is from a machine that no longer has access.", bundle: .module)
        case .wrongDevice: String(localized: "This notification belongs to another device.", bundle: .module)
        case .replay: String(localized: "This notification was already delivered.", bundle: .module)
        }
    }
}

/// What a background push says: what a person read elsewhere, what the widgets show, or both.
public struct PushBackground: Sendable, Equatable {
    public let read: PushReadContent?
    public let widgets: PushWidgetState?
}

public struct PushDecryptionKey: Sendable {
    private let key: Curve25519.KeyAgreement.PrivateKey
    public init() { key = Curve25519.KeyAgreement.PrivateKey() }
    public init(rawRepresentation: Data) throws {
        key = try Curve25519.KeyAgreement.PrivateKey(rawRepresentation: rawRepresentation)
    }
    public var rawRepresentation: Data { key.rawRepresentation }
    public var publicKey: String { Base64URL.encode(key.publicKey.rawRepresentation) }

    public func decrypt(
        _ input: JSONValue, handle: String, machinePublicKeys: [String: String],
        now: Double = Date().timeIntervalSince1970 * 1000, allowExpiredRouting: Bool = false
    ) throws -> PushAlertContent {
        let bytes = try decryptBytes(
            input, type: "alert", handle: handle, machinePublicKeys: machinePublicKeys,
            now: now, allowExpiredRouting: allowExpiredRouting)
        let content = try JSONDecoder().decode(
            PushAlertContent.self, from: JSONValue.replacingLoneSurrogates(in: bytes))
        guard allowExpiredRouting || Double(content.expiresAt) > now,
            Double(content.expiresAt) <= (input["expiresAt"]?.numberValue ?? 0)
        else { throw PushCryptoError.expired }
        return content
    }

    /// iOS holds a background push back as long as it likes. The state for the widgets says when it was taken, so that
    /// counts however late it comes, while an expired read does not.
    public func decryptBackground(
        _ input: JSONValue, handle: String, machinePublicKeys: [String: String],
        now: Double = Date().timeIntervalSince1970 * 1000
    ) throws -> PushBackground {
        let bytes = JSONValue.replacingLoneSurrogates(
            in: try decryptBytes(
                input, type: "background", handle: handle, machinePublicKeys: machinePublicKeys,
                now: now, allowExpiredRouting: true))
        guard try JSONValue.decode(bytes)["through"] != nil else {
            let content = try JSONDecoder().decode(PushWidgetContent.self, from: bytes)
            return PushBackground(read: nil, widgets: content.widgets)
        }
        let content = try JSONDecoder().decode(PushReadContent.self, from: bytes)
        let expiresAt = input["expiresAt"]?.numberValue ?? 0
        let issuedAt = input["issuedAt"]?.numberValue ?? 0
        guard Double(content.expiresAt) <= expiresAt, Double(content.through) <= issuedAt else {
            throw PushCryptoError.invalid
        }
        let current = Double(content.expiresAt) > now && issuedAt >= now - WireConstants.pushMaxAgeMs
        guard current || content.widgets != nil else { throw PushCryptoError.expired }
        return PushBackground(read: current ? content : nil, widgets: content.widgets)
    }

    private func decryptBytes(
        _ input: JSONValue, type: String, handle: String, machinePublicKeys: [String: String],
        now: Double, allowExpiredRouting: Bool
    ) throws -> Data {
        let push = try WireSchema.validate("PushEnvelopeSchema", input)
        guard push["pushType"] == .string(type), let machineID = push["machineId"]?.stringValue,
            let receivedHandle = push["handle"]?.stringValue
        else { throw PushCryptoError.invalid }
        guard receivedHandle == handle else { throw PushCryptoError.wrongDevice }
        guard let machineKey = machinePublicKeys[machineID] else { throw PushCryptoError.unknownMachine }
        let issuedAt = push["issuedAt"]?.numberValue ?? 0
        let expiresAt = push["expiresAt"]?.numberValue ?? 0
        guard now.isFinite, issuedAt <= now + WireConstants.pushMaxClockSkewMs,
            allowExpiredRouting || issuedAt >= now - WireConstants.pushMaxAgeMs, allowExpiredRouting || expiresAt > now,
            expiresAt > issuedAt,
            expiresAt - issuedAt <= WireConstants.pushMaxAgeMs
        else { throw PushCryptoError.expired }
        guard let signature = push["signature"]?.stringValue,
            DeviceKey.verify(signature: signature, message: try PushSigning.message(push), publicKey: machineKey),
            let ephemeral = push["ephemeralKey"]?.stringValue.flatMap(Base64URL.decode),
            let nonce = push["nonce"]?.stringValue.flatMap(Base64URL.decode),
            let encrypted = push["ciphertext"]?.stringValue.flatMap(Base64URL.decode), encrypted.count >= 16
        else { throw PushCryptoError.invalid }
        let peer = try Curve25519.KeyAgreement.PublicKey(rawRepresentation: ephemeral)
        let shared = try key.sharedSecretFromKeyAgreement(with: peer)
        let info = try JSONValue.array([.string(machineID), .string(handle)]).encoded()
        let symmetric = shared.hkdfDerivedSymmetricKey(
            using: SHA256.self, salt: Data(WireConstants.pushHKDFSalt.utf8), sharedInfo: info, outputByteCount: 32)
        let box = try AES.GCM.SealedBox(
            nonce: .init(data: nonce), ciphertext: encrypted.dropLast(16), tag: encrypted.suffix(16))
        return try AES.GCM.open(box, using: symmetric, authenticating: Data(try PushSigning.routing(push).utf8))
    }
}

public enum PushSigning {
    private static func fields(_ push: JSONValue) throws -> [SigningField] {
        guard let machine = push["machineId"]?.stringValue, let handle = push["handle"]?.stringValue,
            let id = push["id"]?.stringValue, let issued = push["issuedAt"]?.numberValue,
            let expires = push["expiresAt"]?.numberValue, let collapse = push["collapseId"]?.stringValue,
            issued >= 0, expires >= 0, issued < Double(Int64.max), expires < Double(Int64.max)
        else { throw PushCryptoError.invalid }
        return [
            .string(machine), .string(handle), .string(id), .integer(Int64(issued)), .integer(Int64(expires)),
            .string(collapse),
        ]
    }
    public static func routing(_ push: JSONValue) throws -> String {
        try SigningBytes.message(SigningPurposes.pushRouting, fields: fields(push))
    }
    /// The signed bytes of an encrypted push. A live activity reaches ActivityKit without passing the app, so nothing
    /// here verifies one.
    public static func message(_ push: JSONValue) throws -> String {
        var fields = try fields(push)
        for key in ["pushType", "ephemeralKey", "nonce", "ciphertext"] {
            guard let value = push[key]?.stringValue else { throw PushCryptoError.invalid }
            fields.append(.string(value))
        }
        return try SigningBytes.message(SigningPurposes.push, fields: fields)
    }
}
