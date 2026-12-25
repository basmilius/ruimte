import { describe, expect, test } from 'bun:test';
import { join } from 'node:path';
import { tempHomes } from '../temp-home-test-helpers.ts';
import { holdHome, type HomeHold } from './home-lock.ts';

const tempHome = tempHomes('ruimte-home-lock-');

function release(hold: HomeHold): void {
    if ('holder' in hold) {
        throw new Error('the home was taken');
    }

    hold.release();
}

describe('holdHome', () => {
    test('one home is held once, and whoever comes second reads the port and process of the first', async () => {
        const home = join(await tempHome(), 'made-by-the-lock');
        const first = holdHome(home, 4210);

        expect(holdHome(home, 4300)).toEqual({ holder: { pid: process.pid, port: 4210 } });

        release(first);
        release(holdHome(home, 4300));
    });

    test('two homes do not meet', async () => {
        const first = holdHome(await tempHome(), 4210);
        const second = holdHome(await tempHome(), 4300);

        release(first);
        release(second);
    });

    test('a daemon on any free port has no port to name', async () => {
        const home = await tempHome();
        const first = holdHome(home, 0);

        expect(holdHome(home, 4300)).toEqual({ holder: { pid: process.pid, port: null } });

        release(first);
    });
});
