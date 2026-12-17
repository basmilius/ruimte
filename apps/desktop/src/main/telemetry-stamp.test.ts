import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';

// Reads the source instead of importing it, since the module loads Electron.
describe('telemetryBuild', () => {
    test('reads the stamp as the expression build:main defines, since a release has no RUIMTE_TELEMETRY in its environment', () => {
        const source = readFileSync(new URL('./telemetry.ts', import.meta.url), 'utf8');
        expect(source).toContain("process.env.RUIMTE_TELEMETRY === '1'");
    });
});
