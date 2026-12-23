import { expect, test } from 'bun:test';
import { EXTENSION_API_VERSION, extensionApiOf, extensionApiRefusal, extensionApiText, supportsExtensionApi } from './extension-api.ts';
import { manifestOfInfo, wireManifest } from './extension.ts';

test('only `<major>.<minor>` is a version, so a bare major of an earlier preview is none', () => {
    expect(extensionApiOf('1.3')).toEqual({ major: 1, minor: 3 });
    expect(extensionApiOf(1)).toBeNull();
    expect(extensionApiOf('1.2.0')).toBeNull();
    expect(extensionApiOf('01.3')).toBeNull();
    expect(extensionApiOf(1.5)).toBeNull();
    expect(extensionApiText('1.3')).toBe('1.3');
});

test('an extension runs on the same major with a minor at most ours', () => {
    expect(supportsExtensionApi('1.3', '1.3')).toBe(true);
    expect(supportsExtensionApi('1.0', '1.3')).toBe(true);
    expect(supportsExtensionApi('1.4', '1.3')).toBe(false);
    expect(supportsExtensionApi('2.0', '1.3')).toBe(false);
    expect(supportsExtensionApi('1.3', '2.0')).toBe(false);
    expect(supportsExtensionApi(EXTENSION_API_VERSION)).toBe(true);
    expect(extensionApiRefusal(EXTENSION_API_VERSION)).toBeNull();
    expect(extensionApiRefusal('1.9999')).toContain('needs version 1.9999 of the extension API');
});

test('a bare number never runs, and the refusal says to rebuild for this API', () => {
    expect(supportsExtensionApi(1)).toBe(false);
    expect(extensionApiRefusal(1)).toBe(
        `This extension is built for an earlier preview of the extension API; rebuild it for ${EXTENSION_API_VERSION} ("api": "${EXTENSION_API_VERSION}" in its manifest.json).`
    );
});

test('a machine sends the major where a client of before minors reads a number, and a client puts the minor back', () => {
    const manifest = { id: 'acme.notes', name: 'Notes', version: '1.0.0', api: '1.3' };
    const sent = wireManifest(manifest);

    expect(sent).toEqual({ manifest: { ...manifest, api: 1 }, apiVersion: '1.3' });
    expect(manifestOfInfo(sent)).toEqual(manifest);
    expect(manifestOfInfo({ manifest: { ...manifest, api: 1 } })).toEqual({ ...manifest, api: 1 });
});

test('a machine sends a bare number as it is, with no version beside it, so a client refuses it too', () => {
    const manifest = { id: 'acme.notes', name: 'Notes', version: '1.0.0', api: 1 };

    expect(wireManifest(manifest)).toEqual({ manifest });
});
