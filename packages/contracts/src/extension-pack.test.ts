import { describe, expect, test } from 'bun:test';
import { gzipSync, gunzipSync } from 'node:zlib';
import { EXTENSION_API_VERSION } from './extension-api.ts';
import { extensionManifestProblem, readExtensionPack } from './extension-pack.ts';
import { EXTENSION_PROPOSED_PARTS } from './extension-providers.ts';

function gunzip(bytes: Uint8Array): Uint8Array {
    return gunzipSync(bytes);
}

function base64Of(text: string): string {
    return Buffer.from(text).toString('base64');
}

function packOf(files: Record<string, string>): Uint8Array {
    return gzipSync(JSON.stringify({ files }));
}

function manifestOf(extra: Record<string, unknown> = {}): string {
    return base64Of(JSON.stringify({ id: 'acme.pack', name: 'Pack', version: '0.1.0', api: EXTENSION_API_VERSION, ...extra }));
}

describe('a pack read whole', () => {
    test('gives the manifest and the files as the pack holds them', async () => {
        const icon = base64Of('<svg/>');
        const reading = await readExtensionPack(packOf({ 'manifest.json': manifestOf(), 'assets/icon.svg': icon }), gunzip);

        expect(reading).toMatchObject({ ok: true, manifest: { id: 'acme.pack' }, files: { 'assets/icon.svg': icon } });
    });

    test('refuses bytes that are no pack', async () => {
        expect(await readExtensionPack(new TextEncoder().encode('nonsense'), gunzip)).toEqual({
            ok: false,
            code: 'pack-unreadable',
            message: 'This is not an extension pack'
        });
        expect(await readExtensionPack(gzipSync('{"nothing":1}'), gunzip)).toMatchObject({ ok: false, code: 'pack-unreadable' });
    });

    test('refuses a path that leaves its folder', async () => {
        expect(await readExtensionPack(packOf({ 'manifest.json': manifestOf(), '../escape.js': 'eA==' }), gunzip)).toMatchObject({
            ok: false,
            code: 'pack-path',
            message: expect.stringContaining('../escape.js')
        });
    });

    // On a file system that ignores case the later file would land on the manifest that was checked.
    test('refuses a pack that names one file twice in another case', async () => {
        expect(await readExtensionPack(packOf({ 'manifest.json': manifestOf(), 'MANIFEST.json': 'eA==' }), gunzip)).toMatchObject({
            ok: false,
            code: 'pack-path',
            message: expect.stringContaining('MANIFEST.json twice')
        });
    });

    test('refuses a pack without a valid manifest', async () => {
        expect(await readExtensionPack(packOf({ 'client/index.js': 'eA==' }), gunzip)).toMatchObject({ ok: false, code: 'pack-manifest' });
        expect(await readExtensionPack(packOf({ 'manifest.json': base64Of('{"id":') }), gunzip)).toMatchObject({ ok: false, code: 'pack-manifest' });
        expect(await readExtensionPack(packOf({ 'manifest.json': base64Of('{"id":"acme.pack"}') }), gunzip)).toMatchObject({
            ok: false,
            code: 'pack-manifest'
        });
    });

    test('refuses another API version and permissions this Ruimte does not know', async () => {
        expect(await readExtensionPack(packOf({ 'manifest.json': manifestOf({ api: 2 }) }), gunzip)).toMatchObject({ ok: false, code: 'pack-api' });
        expect(await readExtensionPack(packOf({ 'manifest.json': manifestOf({ api: '1.9999' }) }), gunzip)).toMatchObject({ ok: false, code: 'pack-api' });
        expect(await readExtensionPack(packOf({ 'manifest.json': manifestOf({ api: '1.2.0' }) }), gunzip)).toMatchObject({ ok: false, code: 'pack-manifest' });
        expect(await readExtensionPack(packOf({ 'manifest.json': manifestOf({ permissions: { 'chat.send': 'Sends' } }) }), gunzip)).toMatchObject({
            ok: false,
            code: 'pack-manifest',
            message: expect.stringContaining('chat.send is not a permission')
        });
    });

    test('refuses a pack that uses a proposed part, since a pack is read to install it', async () => {
        const proposed = {
            permissions: { 'terminalProfiles.provide': 'Adds a shell' },
            provides: { terminalProfiles: ['service-shell'] },
            proposed: ['terminalProfiles']
        };

        expect(await readExtensionPack(packOf({ 'manifest.json': manifestOf(proposed) }), gunzip)).toEqual({
            ok: false,
            code: 'pack-manifest',
            message:
                'This extension uses a part of Ruimte that is not final yet (terminalProfiles). It works while its author develops it, and an installed extension cannot use it.'
        });
        // The same manifest holds together, so a dev link takes it.
        expect(extensionManifestProblem({ id: 'acme.pack', name: 'Pack', version: '0.1.0', api: EXTENSION_API_VERSION, ...proposed })).toBeNull();
    });

    test('refuses a manifest whose provides and proposed do not hold together, wherever it comes in', async () => {
        expect(await readExtensionPack(packOf({ 'manifest.json': manifestOf({ provides: { terminalProfiles: ['shell'] } }) }), gunzip)).toEqual({
            ok: false,
            code: 'pack-manifest',
            message:
                'acme.pack: provides.terminalProfiles needs the permission terminalProfiles.provide; provides.terminalProfiles is still proposed; name terminalProfiles under proposed'
        });
        expect(await readExtensionPack(packOf({ 'manifest.json': manifestOf({ proposed: ['teleport'] }) }), gunzip)).toMatchObject({
            ok: false,
            message: `acme.pack: teleport is not a proposed part this Ruimte knows (${EXTENSION_PROPOSED_PARTS.join(', ')})`
        });
    });
});

test('a manifest names itself in what it is refused for', () => {
    const manifest = { id: 'acme.pack', name: 'Pack', version: '0.1.0', api: '2.0' };

    expect(extensionManifestProblem(manifest)?.message).toBe(`acme.pack needs API 2.0; this Ruimte has ${EXTENSION_API_VERSION}`);
    expect(extensionManifestProblem(manifest, { refusesApi: (refused) => `${refused.name} is too new` })?.message).toBe('Pack is too new');
    expect(extensionManifestProblem({ ...manifest, api: EXTENSION_API_VERSION }, { subject: 'manifest.json' })).toBeNull();
});

test('a manifest whose api is a bare number, from an earlier preview, is told to rebuild for this one', () => {
    const problem = extensionManifestProblem({ id: 'acme.pack', name: 'Pack', version: '0.1.0', api: 1 }, { refusesApi: () => 'needs another Ruimte' });

    expect(problem).toEqual({
        code: 'pack-api',
        message: `Pack is built for an earlier preview of the extension API; rebuild it for ${EXTENSION_API_VERSION} ("api": "${EXTENSION_API_VERSION}" in its manifest.json).`
    });
});
