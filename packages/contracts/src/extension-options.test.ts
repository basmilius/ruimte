import { describe, expect, test } from 'bun:test';
import { EXTENSION_API_INVENTORY } from './extension-inventory.ts';
import { assertOptions, withKnownOptions } from './extension-options.ts';
import { parseExtensionProjectArgs } from './extension-project-inputs.ts';

function messageOf(call: string, ...args: unknown[]): string | null {
    const parsed = parseExtensionProjectArgs(call as Parameters<typeof parseExtensionProjectArgs>[0], args);

    return parsed.ok ? null : parsed.message;
}

describe('an option a call does not have', () => {
    test('is named with the one that comes close, wherever it stands', () => {
        const node = { id: 'n' };
        const told: [string, ...unknown[]][] = [
            ['files.find', { extension: ['ts'] }],
            ['files.writeBytes', 'a.png', new Uint8Array([1]), { overwrite: true }],
            ['agents.start', { worktree: { brnach: 'x' } }],
            ['launches.read', node, { tial: 5 }],
            ['notifications.send', { titel: 'Done', body: 'Done' }],
            ['devices.set', node, { battery: { level: 5, chargin: true } }],
            ['problems.report', 'lint', [{ path: 'a.ts', problems: [{ line: 1, severity: 'error', message: 'No', colunm: 2 }] }]]
        ];

        expect(told.map(([call, ...args]) => messageOf(call, ...args))).toEqual([
            'files.find has no option "extension", did you mean "extensions"?',
            'files.writeBytes has no option "overwrite"',
            'agents.start has no option "worktree.brnach", did you mean "worktree.branch"?',
            'launches.read has no option "tial", did you mean "tail"?',
            'notifications.send has no option "titel", did you mean "title"?',
            'devices.set has no option "settings.battery.chargin", did you mean "settings.battery.charging"?',
            'problems.report has no option "0.problems.0.colunm", did you mean "0.problems.0.column"?'
        ]);
    });

    test('is none for a ref with more in it, free data, or an option that is undefined', () => {
        const node = { id: 'n', kind: 'note', title: 'Note' };

        expect(messageOf('canvas.writeNote', node, 'Hi')).toBeNull();
        expect(messageOf('canvas.createNode', 'probe', { beside: node, data: { any: { thing: 1 } } })).toBeNull();
        expect(messageOf('worktrees.diff', { branch: 'topic', repository: '.', absolutePath: '/work', changed: 1 })).toBeNull();
        expect(messageOf('devices.tap', node, { x: 1, y: 2, width: 3 })).toBeNull();
        expect(messageOf('git.log', { limt: undefined })).toBeNull();
    });
});

/* A call of each name that answers, as either side of the API is an object of them. */
function stubbed(side: 'client' | 'server'): Record<string, Record<string, (...args: unknown[]) => unknown>> {
    const api: Record<string, unknown> = {};

    for (const row of Object.keys(EXTENSION_API_INVENTORY)) {
        const [rowSide, , name] = row.split('/') as [string, string, string];
        const [area, member] = name.split('.') as [string, string | undefined];

        if (rowSide !== side) {
            continue;
        }

        if (member === undefined) {
            api[area] = () => 'ran';
        } else {
            (api[area] = (api[area] as object | undefined) ?? {})[member as never] = (() => 'ran') as never;
        }
    }

    return withKnownOptions(side, { useServer: () => 'ran', onEvent: () => 'ran', ...api }) as unknown as ReturnType<typeof stubbed>;
}

// Handed a map of an extension's own methods, and the id of a node with a function.
const FREE = ['defineServer', 'defineNodeContext'];

test.each(['client', 'server'] as const)('every define of %s refuses a key it does not have, and takes an object of a class as it is', (side) => {
    const api = stubbed(side) as unknown as Record<string, (given: object) => unknown>;
    const defines = Object.keys(api).filter((name) => name.startsWith('define') && !FREE.includes(name));

    class Own {
        readonly cache = new Map<string, string>();
    }

    expect(defines.length).toBeGreaterThan(5);

    for (const define of defines) {
        expect(() => api[define]!({ nonsense: 1 })).toThrow(`${define} has no option "nonsense"`);
        expect(api[define]!(new Own())).toBe('ran');
    }
});

test('options in options are held at their own place', () => {
    const { host } = stubbed('client') as { host: Record<string, (...args: unknown[]) => unknown> };

    expect(() => host.notify!('Done', { action: { titel: 'Open', run: () => undefined } })).toThrow(
        'host.notify has no option "action.titel", did you mean "action.title"?'
    );
    expect(() => assertOptions('probe', { fields: [{ key: 'a' }, { kye: 'b' }] }, { fields: [{ key: true }] })).toThrow(
        '"fields.1.kye", did you mean "fields.1.key"?'
    );
});
