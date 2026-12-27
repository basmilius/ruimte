import { expect, test } from 'bun:test';
import { join } from 'node:path';
import { transform } from 'oxc-transform-react';
import { compiledByReactCompiler, REACT_COMPILER_OPTIONS } from '../react-compiler';

const client = join(import.meta.dir, '..');
const installed = join(client, 'node_modules/@adecore/ui/src/Label.tsx');
const linked = join(client, '../../../adecore/packages/ui/src/Label.tsx');

test.each([installed, linked, join(client, 'src/Label.tsx'), join(client, '../../extensions/pets/client/Label.tsx')])(
    'the native compiler memoizes a component with a default prop in %s',
    async (path) => {
        expect(compiledByReactCompiler(path)).toBe(true);
        const result = await transform(path, 'export function Label({ name = "Default" }: { name?: string }) { return <span>{name}</span> }', {
            reactCompiler: REACT_COMPILER_OPTIONS
        });

        expect(result.fatal).toBe(false);
        expect(result.code).toContain('react/compiler-runtime');
    }
);

test('the source filter keeps tests, workers and other installed packages out', () => {
    expect(compiledByReactCompiler(installed.replace('Label.tsx', 'Label.test.tsx'))).toBe(false);
    expect(compiledByReactCompiler(join(client, 'src/worker/parse.ts'))).toBe(false);
    expect(compiledByReactCompiler(join(client, 'node_modules/other/src/Label.tsx'))).toBe(false);
});
