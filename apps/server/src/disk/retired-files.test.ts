import { describe, expect, test } from 'bun:test';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tempHomes } from '../temp-home-test-helpers.ts';
import { removeRetiredFiles } from './retired-files.ts';

const newHome = tempHomes('ruimte-retired-');

describe('the files an earlier Ruimte left', () => {
    test('lose the grants of port sharing, so an older Ruimte on this home shares nothing again', async () => {
        const home = await newHome();
        await mkdir(join(home, 'ports'));
        await writeFile(join(home, 'ports', 'grants.json'), '{"grants":[{"port":5173}]}');

        await removeRetiredFiles(home);

        expect(await Bun.file(join(home, 'ports', 'grants.json')).exists()).toBe(false);
    });

    test('leave a home without them as it was', async () => {
        const home = await newHome();

        await removeRetiredFiles(home);

        expect(await Bun.file(join(home, 'ports')).exists()).toBe(false);
    });
});
