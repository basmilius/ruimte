import { describe, expect, test } from 'bun:test';
import { join } from 'node:path';
import { EXTENSION_CLI_FILE } from '@ruimte/service/runtime';
import { bunRuntime } from '../language/runtime.ts';
import { extensionCommand } from './extension-process.ts';

describe('the process of `ruimte extension`', () => {
    test('is the Bun and the script beside a compiled daemon', () => {
        const runtime = bunRuntime(true, join('/opt', 'ruimte', 'ruimte'));

        expect(extensionCommand(['extension', 'pack'], true, runtime, ['--conditions=source'])).toEqual([
            runtime.command,
            join('/opt', 'ruimte', EXTENSION_CLI_FILE),
            'extension',
            'pack'
        ]);
    });

    test('keeps the conditions of a checkout, which decide where its packages come from', () => {
        const [command, condition] = extensionCommand(['extension', 'pack'], false, bunRuntime(false, '/usr/bin/bun'), ['--conditions=source']);

        expect([command, condition]).toEqual(['/usr/bin/bun', '--conditions=source']);
    });
});
