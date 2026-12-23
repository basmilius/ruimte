import { describe, expect, test } from 'bun:test';
import { parseExtensionActionInput, type ExtensionActionName } from './extension-actions.ts';
import { extensionActionInputToWire, extensionActionOutputGap, extensionActionOutputOf } from './extension-client.ts';

/*
 * `extension.action` leaves its input and output open on the wire, so the fixture of every request sees nothing of them.
 * These hold the shapes of 0.32.0-beta.13, the last release, against this one in both directions: per action what an
 * extension gives now, and what a machine of that release took for it. A change to an action that breaks either fails here.
 */
const RELEASED_INPUTS: { action: ExtensionActionName; input: object; wire: object }[] = [
    { action: 'launch.list', input: {}, wire: {} },
    { action: 'launch.read', input: { launch: { id: 'web' }, tail: 20 }, wire: { launch: 'web', tail: 20 } },
    { action: 'launch.start', input: { launch: { id: 'web' } }, wire: { launch: 'web' } },
    { action: 'launch.restart', input: { launch: { id: 'web' } }, wire: { launch: 'web' } },
    { action: 'launch.stop', input: { launch: { id: 'web' } }, wire: { launch: 'web' } },
    { action: 'routine.list', input: {}, wire: {} },
    { action: 'routine.run', input: { routine: { id: 'nightly' } }, wire: { routine: 'nightly' } },
    { action: 'routine.pause', input: { routine: { id: 'nightly' } }, wire: { routine: 'nightly' } },
    { action: 'routine.resume', input: { routine: { id: 'nightly' } }, wire: { routine: 'nightly' } },
    { action: 'artifact.list', input: {}, wire: {} },
    { action: 'artifact.read', input: { artifact: { id: 'art-1' }, version: { id: 'v-2' }, file: 0 }, wire: { artifact: 'art-1', version: 'v-2', file: 0 } },
    {
        action: 'artifact.publish',
        input: { files: [{ name: 'report.md', text: '# Report' }], title: 'Report', kind: 'report', key: 'report' },
        wire: { files: [{ name: 'report.md', text: '# Report' }], title: 'Report', kind: 'report', key: 'report' }
    },
    { action: 'browser.inspect', input: { node: { id: 'b1' } }, wire: { node: { id: 'b1' } } },
    { action: 'browser.navigate', input: { node: { id: 'b1' }, url: 'http://localhost:3000' }, wire: { node: { id: 'b1' }, url: 'http://localhost:3000' } },
    { action: 'browser.back', input: { node: { id: 'b1' } }, wire: { node: { id: 'b1' } } },
    { action: 'browser.forward', input: { node: { id: 'b1' } }, wire: { node: { id: 'b1' } } },
    { action: 'browser.reload', input: { node: { id: 'b1' }, hard: true }, wire: { node: { id: 'b1' }, hard: true } },
    { action: 'browser.screenshot', input: { node: { id: 'b1' } }, wire: { node: { id: 'b1' } } },
    { action: 'device.list', input: {}, wire: {} },
    { action: 'device.inspect', input: { node: { id: 'd1' } }, wire: { node: { id: 'd1' } } },
    { action: 'device.screenshot', input: { node: { id: 'd1' } }, wire: { node: { id: 'd1' } } },
    { action: 'device.tap', input: { node: { id: 'd1' }, x: 10, y: 20 }, wire: { node: { id: 'd1' }, x: 10, y: 20 } },
    { action: 'device.launch', input: { node: { id: 'd1' }, app: 'com.example.app' }, wire: { node: { id: 'd1' }, app: 'com.example.app' } }
];

describe('extension actions across versions', () => {
    test.each(RELEASED_INPUTS)('sends $action in the shape a machine of the last release takes', ({ action, input, wire }) => {
        expect(extensionActionInputToWire(action, input)).toEqual(wire);
    });

    test.each(RELEASED_INPUTS)('takes $action from a client of the last release as the input of today', ({ action, input, wire }) => {
        const today = parseExtensionActionInput(action, input);

        expect(today.ok).toBe(true);
        expect(parseExtensionActionInput(action, wire)).toEqual(today);
    });

    test('takes a ref or a bare id for every launch of a group it makes', () => {
        expect(parseExtensionActionInput('launch.create', { name: 'All', kind: 'group', members: ['web', { id: 'api' }] })).toEqual({
            ok: true,
            input: { name: 'All', kind: 'group', members: [{ id: 'web' }, { id: 'api' }] }
        });
    });

    test('answers a screenshot of a machine of the last release, which names where the picture is, as unsupported', () => {
        const browser = { node: { id: 'b1' }, open: true, page: null, error: null, path: '/tmp/shot.png' };
        const device = { node: { id: 'd1' }, path: '/tmp/shot.png', width: 390, height: 844 };

        expect(extensionActionOutputGap('browser.screenshot', browser)).toContain('update Ruimte');
        expect(extensionActionOutputGap('device.screenshot', device)).toContain('update Ruimte');
        expect(extensionActionOutputGap('browser.screenshot', { ...browser, png: null })).toBeNull();
    });

    test('hands an extension the picture of a machine of today without the path it keeps for the last release', () => {
        const output = extensionActionOutputOf('device.screenshot', { node: { id: 'd1' }, path: '/tmp/shot.png', png: 'iVBORw==', width: 390, height: 844 });

        expect(output).toEqual({ node: { id: 'd1' }, png: new Uint8Array([137, 80, 78, 71]), width: 390, height: 844 });
    });

    test('names no source for a launch of a machine of the last release', () => {
        const launch = { id: 'web', name: 'Web', kind: 'service', state: null, exitCode: null, approved: true, port: null, url: null, members: [] };

        expect(extensionActionOutputOf('launch.list', { launches: [launch] })).toEqual({ launches: [{ ...launch, source: null }] });
        expect(extensionActionOutputOf('launch.list', { launches: [{ ...launch, source: 'shared' }] })).toEqual({
            launches: [{ ...launch, source: 'shared' }]
        });
    });

    test('hands an extension the members of a group, ids on the wire of every release, as refs', () => {
        const group = { id: 'all', name: 'All', kind: 'group', state: null, exitCode: null, approved: true, port: null, url: null, members: ['web', 'api'] };

        expect(extensionActionOutputOf('launch.list', { launches: [group] })).toEqual({
            launches: [{ ...group, source: null, members: [{ id: 'web' }, { id: 'api' }] }]
        });
    });
});
