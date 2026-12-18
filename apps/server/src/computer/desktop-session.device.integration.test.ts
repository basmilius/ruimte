import { expect, test } from 'bun:test';
import { ok as assert } from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { readOrCreateLocalSecret } from '../auth/local-secret.ts';
import { AppsResultSchema, DoctorResultSchema } from './helper-protocol.ts';
import { ComputerHelper } from './helper.ts';

const appPath = process.env.RUIMTE_COMPUTER_USE_TEST_APP;

test.skipIf(process.platform !== 'darwin' || !appPath)(
    'the Mac helper rejects requests from the previous process before listing apps',
    async () => {
        assert(appPath);

        // Keep the socket path short enough for sockaddr_un, even with a long macOS temporary directory.
        const home = await mkdtemp('/private/tmp/ruimte-cu-');
        const doctor = { command: 'doctor', prompt: false } as const;
        const children: Promise<number>[] = [];

        const helper = new ComputerHelper({
            home,
            appPath,
            launch: async (path, directory) => {
                // Launch Services could select the person's existing helper instead.
                const child = Bun.spawn([join(path, 'Contents', 'MacOS', 'RuimteComputerUse'), '--home', directory], { stdout: 'ignore', stderr: 'inherit' });
                children.push(child.exited);
            }
        });

        try {
            await readOrCreateLocalSecret(home);
            const first = await helper.request(doctor, DoctorResultSchema);
            const again = await helper.ask(doctor, DoctorResultSchema);

            assert(first.desktop);
            expect(first.desktop.unavailable).toBe(false);
            expect(again?.desktop).toEqual(first.desktop);

            await helper.quitAndWait();
            const second = await helper.request(doctor, DoctorResultSchema);

            assert(second.desktop);
            expect(second.desktop.unavailable).toBe(false);
            expect(second.desktop.token).not.toBe(first.desktop.token);

            await expect(helper.ask({ command: 'apps', desktopToken: first.desktop.token }, AppsResultSchema)).rejects.toMatchObject({
                helperCode: 'desktop-changed'
            });
            await expect(helper.ask({ command: 'apps', desktopToken: second.desktop.token, deadlineMs: 1 }, AppsResultSchema)).rejects.toMatchObject({
                helperCode: 'timeout'
            });
        } finally {
            await helper.quit();
            await Promise.all(children);
            await rm(home, { recursive: true, force: true });
        }

        expect(children).toHaveLength(2);
    },
    30_000
);
