import { describe, expect, test } from 'bun:test';
import { join } from 'node:path';
import { checkoutLinuxRuntimes, npmLinuxRuntimes } from './linux-runtime.ts';

const VERSION = '0.40.0';
const TARBALL = `https://registry.npmjs.org/@ruimte/linux-arm64/-/linux-arm64-${VERSION}.tgz`;
const INTEGRITY = 'sha512-c3RhdGVk';

function registry(asked: string[]): typeof fetch {
    return (async (input: string) => {
        asked.push(input);

        if (input.endsWith(`/@ruimte/linux-arm64/${VERSION}`)) {
            return Response.json({ dist: { tarball: TARBALL, integrity: INTEGRITY } });
        }

        return Response.json({ error: 'not found' }, { status: 404 });
    }) as typeof fetch;
}

describe('where Ruimte for Linux comes from', () => {
    test('a checkout compiles its own daemon, and skips that while nothing changed', async () => {
        const runtimes = checkoutLinuxRuntimes({ repository: '/work/ruimte', version: '0.40.0-dev', bun: '/usr/local/bin/bun' });

        expect(await runtimes.describe('x64')).toEqual({
            version: '0.40.0-dev',
            folder: join('/work/ruimte', 'apps', 'server', 'dist', 'linux-x64'),
            step: {
                title: 'Build Ruimte for Linux from this checkout, unless nothing changed',
                spawn: {
                    command: '/usr/local/bin/bun',
                    args: [join('/work/ruimte', 'apps', 'server', 'scripts', 'compile.ts'), '--target', 'linux-x64', '--unless-current']
                }
            }
        });
    });

    test('a compiled daemon names the package of its own version and the digest npm states, and downloads nothing yet', async () => {
        const asked: string[] = [];
        const runtimes = npmLinuxRuntimes({ version: VERSION, home: '/home/ruimte', executable: '/opt/ruimte/ruimte', fetch: registry(asked) });
        const root = join('/home/ruimte', 'linux-runtimes', `${VERSION}-linux-arm64`);

        expect(await runtimes.describe('arm64')).toEqual({
            version: VERSION,
            folder: join(root, 'package', 'bin'),
            step: {
                title: `Get Ruimte for Linux ${VERSION} from npm, unless it is here already`,
                spawn: { command: '/opt/ruimte/ruimte', args: ['linux-runtime', '--tarball', TARBALL, '--integrity', INTEGRITY, '--into', root] }
            }
        });
        expect(asked).toEqual([`https://registry.npmjs.org/@ruimte/linux-arm64/${VERSION}`]);
    });

    test('says plainly that a version npm has no package of cannot start one', async () => {
        const runtimes = npmLinuxRuntimes({ version: '0.39.0', home: '/home/ruimte', executable: '/opt/ruimte/ruimte', fetch: registry([]) });

        await expect(runtimes.describe('arm64')).rejects.toMatchObject({
            code: 'unavailable',
            message: 'Ruimte 0.39.0 has no Ruimte for Linux on npm, so it cannot put a machine in a container. Update Ruimte and try again.'
        });
    });
});
