import { createCipheriv, createPublicKey, diffieHellman, generateKeyPairSync, hkdfSync, randomBytes } from 'node:crypto';
import { clipText } from '@ruimte/contracts';
import {
    PUSH_HKDF_SALT,
    PUSH_PLAINTEXT_MAX_BYTES,
    PushAlertContentSchema,
    PushReadContentSchema,
    PushWidgetContentSchema,
    type PushReadContent,
    type PushWidgetContent,
    PushEnvelopeSchema,
    pushEncryptionInfo,
    pushMessage,
    pushRoutingMessage,
    type PushAlertContent,
    type PushEnvelope,
    type PushRouting
} from '@ruimte/pulsar';

function parsed(content: PushAlertContent | PushReadContent | PushWidgetContent): PushAlertContent | PushReadContent | PushWidgetContent {
    if ('through' in content) {
        return PushReadContentSchema.parse(content);
    }

    return 'body' in content ? PushAlertContentSchema.parse(content) : PushWidgetContentSchema.parse(content);
}

export function encryptPush(
    routing: PushRouting,
    publicKey: string,
    content: PushAlertContent | PushReadContent | PushWidgetContent,
    sign: (message: string) => string
): PushEnvelope {
    const ephemeral = generateKeyPairSync('x25519');
    const recipient = createPublicKey({ key: { kty: 'OKP', crv: 'X25519', x: publicKey }, format: 'jwk' });
    const shared = diffieHellman({ privateKey: ephemeral.privateKey, publicKey: recipient });
    const key = Buffer.from(hkdfSync('sha256', shared, Buffer.from(PUSH_HKDF_SALT), Buffer.from(pushEncryptionInfo(routing.machineId, routing.handle)), 32));
    const nonce = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', key, nonce, { authTagLength: 16 });
    const fitted = parsed(content);
    let bytes = Buffer.from(JSON.stringify(fitted));
    // APNs counts UTF-8 bytes, so a short emoji-rich command can exceed the envelope budget.
    while (bytes.length > PUSH_PLAINTEXT_MAX_BYTES && 'body' in fitted && fitted.body.length > 0) {
        fitted.body = clipText(fitted.body, Math.floor(fitted.body.length / 2));
        bytes = Buffer.from(JSON.stringify(fitted));
    }
    cipher.setAAD(Buffer.from(pushRoutingMessage(routing)), { plaintextLength: bytes.length });
    const ciphertext = Buffer.concat([cipher.update(bytes), cipher.final(), cipher.getAuthTag()]).toString('base64url');
    const push: PushEnvelope = {
        ...routing,
        pushType: 'body' in content ? 'alert' : 'background',
        ephemeralKey: ephemeral.publicKey.export({ format: 'jwk' }).x!,
        nonce: nonce.toString('base64url'),
        ciphertext,
        signature: ''
    };
    return PushEnvelopeSchema.parse({ ...push, signature: sign(pushMessage(push)) });
}
