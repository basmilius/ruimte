import { createPrivateKey, createPublicKey, generateKeyPairSync, sign, type KeyObject } from 'node:crypto';
import { readFile, rm } from 'node:fs/promises';
import { StoredSessionSchema, type SessionSigner, type SessionStore, type StoredSession } from '@ruimte/pulsar';
import { writeEncrypted, type StringCipher } from './secret-store';

/*
 * The address book session on disk, encrypted with the OS keychain through `safeStorage`. The file
 * lives in the shell's `userData`, where no page can read it, and the page is never handed the refresh
 * token either. Without encryption (a Linux desktop with no keyring) nothing is written: the session
 * lasts until the app quits, rather than a refresh token sitting in a plain file.
 */
export function fileSessionStore(path: string, cipher: StringCipher): SessionStore {
    let memory: StoredSession | null = null;

    return {
        read: async () => {
            if (!cipher.isEncryptionAvailable()) {
                return memory;
            }
            let encrypted: Buffer;
            try {
                encrypted = await readFile(path);
            } catch (e) {
                // Only a missing file is nobody signed in; one the disk would not hand over may be read on the next try.
                if ((e as NodeJS.ErrnoException).code === 'ENOENT') {
                    return null;
                }
                throw e;
            }
            try {
                const parsed = StoredSessionSchema.safeParse(JSON.parse(cipher.decryptString(encrypted)));
                return parsed.success ? parsed.data : null;
            } catch {
                // A file another keychain wrote, or one that was damaged, is a session that has to start over.
                return null;
            }
        },
        write: async (session) => {
            memory = session;
            // A session this run keeps in memory replaces the one on disk too, or the next start signs in with the old one.
            if (session === null || !cipher.isEncryptionAvailable()) {
                await rm(path, { force: true });
                return;
            }
            await writeEncrypted(path, cipher, JSON.stringify(session));
        }
    };
}

function signerOf(privateKey: KeyObject): SessionSigner {
    return {
        publicKey: createPublicKey(privateKey).export({ format: 'jwk' }).x ?? '',
        sign: async (message) => sign(null, Buffer.from(message), privateKey).toString('base64url')
    };
}

/* A key for this run only; a session bound to it signs in again on the next start. */
function keyInMemory(): SessionSigner {
    return { ...signerOf(generateKeyPairSync('ed25519').privateKey), temporary: true };
}

/*
 * The key the shell's session is bound to: every refresh is signed with it, so the refresh token in the
 * file beside it opens nothing on another computer. Made once and kept encrypted like the session, in a
 * file of its own so signing out leaves it. Without encryption it lives in memory, like the session does.
 * Only a missing file makes a new one: a keychain that refused once (a declined prompt after an update)
 * may answer on the next start, and a key written over the old one would end that session for good.
 */
export function fileSessionKey(path: string, cipher: StringCipher): () => Promise<SessionSigner> {
    let held: Promise<SessionSigner> | null = null;

    const createKeyFile = async (): Promise<SessionSigner> => {
        const { privateKey } = generateKeyPairSync('ed25519');
        await writeEncrypted(path, cipher, privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64url'));
        return signerOf(privateKey);
    };

    const load = async (): Promise<SessionSigner> => {
        if (!cipher.isEncryptionAvailable()) {
            return keyInMemory();
        }
        let encrypted: Buffer;
        try {
            encrypted = await readFile(path);
        } catch (e) {
            return (e as NodeJS.ErrnoException).code === 'ENOENT' ? createKeyFile() : keyInMemory();
        }
        try {
            const der = Buffer.from(cipher.decryptString(encrypted), 'base64url');
            return signerOf(createPrivateKey({ key: der, format: 'der', type: 'pkcs8' }));
        } catch {
            return keyInMemory();
        }
    };

    return () => {
        held ??= load().catch((e: unknown) => {
            held = null;
            throw e;
        });
        return held;
    };
}
