import { describe, expect, test } from 'bun:test';
import { AddressBookClient, accessRequestMessage, type AccessRequestPayload } from '@ruimte/pulsar';
import { verifySignature } from '@ruimte/pulsar/verify-web';
import { createClientKeyLoader, type KeyStore } from '@/endpoint/client-key';
import { requestSignalAccess } from './statements';

function memoryStore(): KeyStore {
    let held: CryptoKeyPair | null = null;
    return { read: async () => held, write: async (pair) => void (held = pair) };
}

describe('requestSignalAccess', () => {
    test('asks with a fresh nonce signed by this client key, and carries the statement with the label', async () => {
        const key = (await createClientKeyLoader(memoryStore())())!;
        const asked: AccessRequestPayload[] = [];
        const request = async (payload: AccessRequestPayload) => {
            asked.push(payload);
            return {
                machineId: payload.machineId,
                clientPublicKey: payload.clientPublicKey,
                nonce: payload.nonce,
                issuedAt: 1,
                expiresAt: 2,
                signature: 's'.repeat(86)
            };
        };
        const first = await requestSignalAccess('machine-1', key, 'Ruimte on macOS', request);
        await requestSignalAccess('machine-1', key, 'Ruimte on macOS', request);

        expect(first).toEqual({ statement: expect.objectContaining({ machineId: 'machine-1', clientPublicKey: key.publicKey }), label: 'Ruimte on macOS' });
        expect(asked[0]!.nonce).toMatch(/^[A-Za-z0-9_-]{24}$/);
        expect(asked[1]!.nonce).not.toBe(asked[0]!.nonce);
        expect(await verifySignature(key.publicKey, accessRequestMessage('machine-1', key.publicKey, asked[0]!.nonce), asked[0]!.signature)).toBe(true);
    });

    test('the machine key, the account and their signature from the address book reach the offer', async () => {
        const key = (await createClientKeyLoader(memoryStore())())!;
        const v2 = { machinePublicKey: 'M'.repeat(43), accountId: 'account-1', accountSignature: 'a'.repeat(86) };
        const book = new AddressBookClient({
            baseUrl: 'https://pulsar.test',
            fetch: async (_input, init) => {
                const payload = JSON.parse(String(init.body)) as AccessRequestPayload;
                return Response.json({ ...payload, issuedAt: 1, expiresAt: 2, signature: 's'.repeat(86), ...v2 });
            }
        });
        const access = await requestSignalAccess('machine-1', key, 'Ruimte on macOS', (payload) => book.requestStatement('token', payload));
        expect(access.statement).toMatchObject(v2);
    });

    test('a statement for another machine, key or nonce than the one asked for is not carried', async () => {
        const key = (await createClientKeyLoader(memoryStore())())!;
        for (const patch of [{ machineId: 'machine-2' }, { clientPublicKey: 'B'.repeat(43) }, { nonce: 'n'.repeat(24) }]) {
            const request = async (payload: AccessRequestPayload) => ({ ...payload, issuedAt: 1, expiresAt: 2, signature: 's'.repeat(86), ...patch });
            await expect(requestSignalAccess('machine-1', key, 'x', request)).rejects.toThrow('Something went wrong with your account');
        }
    });
});
