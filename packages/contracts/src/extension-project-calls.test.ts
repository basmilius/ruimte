import { describe, expect, test } from 'bun:test';
import { extensionCallAction, extensionCallAnswer, extensionCallOutput } from './extension-project-calls.ts';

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

describe('the input of a call that is an action of the machine', () => {
    test('carries the bytes of a published file as base64, and leaves its text and a file of no shape alone', () => {
        const files = [{ name: 'a.txt', text: 'a' }, { name: 'a.png', bytes: PNG }, 'wrong'];

        expect(extensionCallAction('artifacts.publish', [files, { title: 'Report' }])?.input).toEqual({
            title: 'Report',
            files: [{ name: 'a.txt', text: 'a' }, { name: 'a.png', base64: 'iVBORw==' }, 'wrong']
        });
    });
});
