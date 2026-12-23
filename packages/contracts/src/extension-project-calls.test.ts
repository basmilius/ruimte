import { describe, expect, test } from 'bun:test';
import { extensionCallAction, extensionCallAnswer, extensionCallOutput, extensionValueFromJson, extensionValueToJson } from './extension-project-calls.ts';

const PNG = new Uint8Array([137, 80, 78, 71]);

describe('the answer of a call that is an action of the machine', () => {
    test('is the part an extension asked for, without what the action says for an agent', () => {
        expect(extensionCallAnswer('launches.create', { id: 'web', name: 'Web' })).toEqual({ id: 'web' });
        expect(extensionCallAnswer('launches.read', { id: 'web', name: 'Web', text: null })).toBeNull();
        expect(extensionCallAnswer('browser.screenshot', { node: { id: 'page' }, open: true, png: PNG })).toBe(PNG);
        expect(extensionCallAnswer('devices.screenshot', { node: { id: 'phone' }, png: PNG, width: 390, height: 844 })).toEqual({
            png: PNG,
            width: 390,
            height: 844
        });
    });

    test('is nothing for a call that only does something', () => {
        expect(extensionCallAnswer('launches.stop', { id: 'web', name: 'Web', stopping: 1 })).toBeUndefined();
        expect(extensionCallOutput('launches.stop', undefined)).toEqual({});
    });
});

describe('a value on its way over the wire or the pipe', () => {
    const overWire = (value: unknown): unknown => extensionValueFromJson(JSON.parse(JSON.stringify(extensionValueToJson(value))));

    test.each([
        ['bytes', PNG],
        ['bytes deeper down', { files: [{ name: 'a.png', bytes: PNG }] }],
        ['an object that reads as bytes', { $bytes: 'YQ==' }],
        ['one deeper down', { file: { $bytes: 'YQ==' }, list: [{ $bytes: '' }] }],
        ['one that reads as an escaped one', { $$bytes: 'YQ==' }],
        ['one with more signs still', { $$$$bytes: { $bytes: 'YQ==' } }],
        ['the key with something else under it', { $bytes: 4 }],
        ['bytes under that key', { $bytes: PNG }],
        ['the key beside another', { $bytes: 'YQ==', name: 'a' }],
        ['keys that only look like it', { bytes: 'YQ==', $byte: 1 }]
    ])('comes back as it went: %s', (_what, value) => {
        expect(overWire(value)).toEqual(value);
    });
});

describe('the input of a call that is an action of the machine', () => {
    test('carries the bytes of a published file as base64, and leaves its text and a file of no shape alone', () => {
        const files = [{ name: 'a.txt', text: 'a' }, { name: 'a.png', bytes: PNG }, 'wrong'];

        expect(extensionCallAction('artifacts.publish', [files, { title: 'Report' }])?.input).toEqual({
            title: 'Report',
            files: [{ name: 'a.txt', text: 'a' }, { name: 'a.png', base64: 'iVBORw==' }, 'wrong']
        });
    });
});
