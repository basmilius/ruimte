import { toBase64Url } from '@ruimte/pulsar';

const encoder = new TextEncoder();

export function jwtPart(value: unknown): string {
    return toBase64Url(encoder.encode(JSON.stringify(value)));
}

export function rsaPair(): Promise<CryptoKeyPair> {
    return crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, [
        'sign',
        'verify'
    ]);
}

export async function signRs256(key: CryptoKey, payload: Record<string, unknown>, kid: string): Promise<string> {
    const signingInput = `${jwtPart({ alg: 'RS256', kid })}.${jwtPart(payload)}`;
    const signature = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, encoder.encode(signingInput));

    return `${signingInput}.${toBase64Url(signature)}`;
}
