import type { Database } from 'bun:sqlite';
import { generateKeyPairSync } from 'node:crypto';
import { mkdir, readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { AccountRow } from '../../src/sessions.ts';
import { migratedDatabase } from '../../src/test/sqlite-d1.ts';
import { run } from './run.ts';

/* What the rig keeps between runs: the machine's home, the account it is on, the certificate and the project. Deleting the folder starts over. */
export const root = join(homedir(), '.ruimte-dev-phone');
export const home = join(root, 'home');
export const project = join(root, 'project');

/* iOS trusts no longer-lived certificate, also not one of a root a person installed. */
const LEAF_DAYS = 800;
const RENEW_BEFORE_SECONDS = 30 * 24 * 60 * 60;

export interface Keys {
    /* The key the address book signs statements with. A new one would shut the phone out of the machine. */
    statement: { publicKey: string; der: string };
    apns: string;
}

export async function readyFolders(): Promise<void> {
    await mkdir(root, { recursive: true, mode: 0o700 });
    await Promise.all(['tls', 'pushes', 'project'].map((name) => mkdir(join(root, name), { recursive: true })));
}

export async function readKeys(): Promise<Keys> {
    const file = Bun.file(join(root, 'keys.json'));

    if (await file.exists()) {
        return JSON.parse(await file.text()) as Keys;
    }

    const statement = generateKeyPairSync('ed25519');
    const apns = generateKeyPairSync('ec', { namedCurve: 'P-256' });

    const keys: Keys = {
        statement: {
            publicKey: statement.publicKey.export({ format: 'jwk' }).x!,
            der: statement.privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64url')
        },
        apns: apns.privateKey.export({ format: 'pem', type: 'pkcs8' }).toString()
    };

    await Bun.write(file, JSON.stringify(keys), { mode: 0o600 });

    return keys;
}

/* The address book's database with the rig's one account in it. */
export function openBook(): { sqlite: Database; account: AccountRow } {
    const sqlite = migratedDatabase(join(root, 'address-book.sqlite'));
    const existing = sqlite.query<{ id: string }, []>("SELECT id FROM account WHERE subject = 'phone-rig'").get();
    const account: AccountRow = { id: existing?.id ?? crypto.randomUUID(), provider: 'github', login: 'phone-rig', displayName: 'Phone Rig' };

    if (existing === null) {
        sqlite
            .query('INSERT INTO account (id, provider, subject, login, created_at) VALUES (?, ?, ?, ?, ?)')
            .run(account.id, 'github', 'phone-rig', account.login, Date.now());
        sqlite
            .query('INSERT INTO identity (provider, subject, account_id, login, display_name, created_at) VALUES (?, ?, ?, ?, ?, ?)')
            .run('github', 'phone-rig', account.id, account.login, account.displayName, Date.now());
    }

    return { sqlite, account };
}

/* The app takes only https and wss, so the simulator trusts a root of the rig. */
export async function certificate(simulator: string): Promise<{ key: string; cert: string }> {
    const file = (name: string): string => join(root, 'tls', name);

    const valid = await run(['openssl', 'x509', '-checkend', String(RENEW_BEFORE_SECONDS), '-noout', '-in', file('cert.pem')]).then(
        () => true,
        () => false
    );

    if (!valid) {
        await run([
            ...['openssl', 'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', String(LEAF_DAYS)],
            ...['-subj', '/CN=Ruimte phone rig', '-keyout', file('ca.key'), '-out', file('ca.pem')]
        ]);
        await run([
            ...['openssl', 'req', '-newkey', 'rsa:2048', '-nodes', '-subj', '/CN=localhost'],
            ...['-keyout', file('key.pem'), '-out', file('request.pem')]
        ]);
        await Bun.write(file('leaf.cnf'), 'subjectAltName=DNS:localhost\nextendedKeyUsage=serverAuth\nbasicConstraints=CA:FALSE\n');
        await run([
            ...['openssl', 'x509', '-req', '-days', String(LEAF_DAYS), '-in', file('request.pem'), '-CA', file('ca.pem'), '-CAkey', file('ca.key')],
            ...['-CAcreateserial', '-extfile', file('leaf.cnf'), '-out', file('cert.pem')]
        ]);
    }

    await run(['xcrun', 'simctl', 'keychain', simulator, 'add-root-cert', file('ca.pem')]);

    return { key: await readFile(file('key.pem'), 'utf8'), cert: await readFile(file('cert.pem'), 'utf8') };
}

/* The one project of the rig, made the first time and left alone after that. */
export async function readyProject(): Promise<void> {
    if (await Bun.file(join(project, 'README.md')).exists()) {
        return;
    }

    await Bun.write(join(project, 'README.md'), '# Phone rig\n\nA project to try the iPhone app with.\n');
    await run(['git', '-C', project, 'init', '--quiet']);
}
