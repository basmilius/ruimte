import { describe, expect, test } from 'bun:test';
import { LAN_DOOR_PATH, lanDoorUrl } from './index.ts';

describe('the LAN door', () => {
    test('is dialed at its path, an IPv6 address in brackets', () => {
        expect(lanDoorUrl('192.168.1.4', 4210)).toBe(`ws://192.168.1.4:4210${LAN_DOOR_PATH}`);
        expect(lanDoorUrl('fe80::1', 4210)).toBe(`ws://[fe80::1]:4210${LAN_DOOR_PATH}`);
    });
});
