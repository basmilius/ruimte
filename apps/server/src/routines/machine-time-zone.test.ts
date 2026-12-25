import { describe, expect, test } from 'bun:test';
import { symlink, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { tempHomes } from '../temp-home-test-helpers.ts';
import { machineTimeZone } from './machine-time-zone.ts';

const newHome = tempHomes('ruimte-time-zone-');

describe('the time zone of a machine', () => {
    test.skipIf(process.platform === 'win32')('follows the zone file as the system repoints it', async () => {
        const zoneFile = join(await newHome(), 'localtime');
        await symlink('/var/db/timezone/zoneinfo/Europe/Amsterdam', zoneFile);
        expect(machineTimeZone('', zoneFile)).toBe('Europe/Amsterdam');
        await unlink(zoneFile);
        await symlink('/usr/share/zoneinfo/America/New_York', zoneFile);
        expect(machineTimeZone('', zoneFile)).toBe('America/New_York');
    });

    test('is the one the process runs in where TZ sets it or there is no zone file', async () => {
        const started = Intl.DateTimeFormat().resolvedOptions().timeZone;
        const missing = join(await newHome(), 'localtime');
        expect(machineTimeZone('', missing)).toBe(started);
        expect(machineTimeZone('Asia/Tokyo', missing)).toBe(started);
    });
});
