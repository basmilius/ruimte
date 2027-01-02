import { expect, test } from 'bun:test';
import { join } from 'node:path';
import { bunRuntimeFile } from '@ruimte/service/runtime';
import { bunRuntime } from './runtime.ts';

test('a compiled daemon runs Bun out of the executable beside it, a checkout out of its own', () => {
    expect(bunRuntime(true, join('/opt', 'ruimte', 'ruimte')).command).toBe(join('/opt', 'ruimte', bunRuntimeFile()));
    expect(bunRuntime(false, '/usr/bin/bun').command).toBe('/usr/bin/bun');
});
