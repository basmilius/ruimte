import { describe, expect, test } from 'bun:test';
import { localChannelProof } from './index.ts';

const BINDING = '[["sha-256 AA"],["sha-256 BB"]]';

describe('local secret proofs', () => {
    test('the channel proof is the HMAC the daemon computed before it moved here', async () => {
        expect(await localChannelProof('the-secret', 'daemon-1', 'challenge-1', BINDING)).toBe('Nks32iUKVQ1xJO4H1QgwDFnW8kYkHrEZY84YJ-gyp34');
    });
});
