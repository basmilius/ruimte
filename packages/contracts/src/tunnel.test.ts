import { describe, expect, test } from 'bun:test';
import { TunnelRowSchema } from './tunnel.ts';

const ROW = { id: 'a', kind: 'dev', hostname: 'passly.bmnw.nl', port: 443, enabled: true, comeBack: false } as const;

describe('the origin of a tunnel row', () => {
    test('refuses an empty or overlong host header', () => {
        expect(TunnelRowSchema.safeParse({ ...ROW, origin: { hostHeader: '' } }).success).toBe(false);
        expect(TunnelRowSchema.safeParse({ ...ROW, origin: { hostHeader: 'a'.repeat(260) } }).success).toBe(false);
    });
});
