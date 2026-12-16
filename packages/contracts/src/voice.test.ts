import { describe, expect, test } from 'bun:test';
import { REQUEST_SCHEMAS } from './index.ts';

describe('the Voice wire', () => {
    test('a stop names its scene and either the session or the start it cancels, never both', () => {
        const payload = REQUEST_SCHEMAS['voice.stop'].payload;
        expect(payload.safeParse({ sceneId: 'scene-1', sessionId: 'voice-1' }).success).toBe(true);
        expect(payload.safeParse({ sceneId: 'scene-1', startId: 'start-1' }).success).toBe(true);
        expect(payload.safeParse({ sceneId: 'scene-1' }).success).toBe(false);
        expect(payload.safeParse({ sceneId: 'scene-1', sessionId: 'voice-1', startId: 'start-1' }).success).toBe(false);
    });

    test('a key goes in, and only whether there is one comes back', () => {
        expect(REQUEST_SCHEMAS['voice.setKey'].payload.safeParse({ key: '  ' }).success).toBe(false);
        expect(REQUEST_SCHEMAS['voice.keyStatus'].result.parse({ present: true, key: 'sk-test-secret' })).toEqual({ present: true });
        expect(REQUEST_SCHEMAS['voice.setKey'].result.parse({ present: true, key: 'sk-test-secret' })).toEqual({ present: true });
    });
});
