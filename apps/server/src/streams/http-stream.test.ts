import { describe, expect, test } from 'bun:test';
import { H264_STREAM_CONTENT_TYPE, LiveStreamDecoder } from '@ruimte/contracts';
import { handleLiveStreamRequest, LIVE_STREAM_PATH } from './http-stream.ts';
import { LiveStreamHub } from './live-stream.ts';

const LOCAL_SECRET = 'the-local-secret';
const OPTIONS = { localSecret: LOCAL_SECRET, tickets: { ticketAccess: async () => null } };

describe('the live stream route', () => {
    test('authenticates, frames bytes and releases the source when the reader leaves', async () => {
        const hub = new LiveStreamHub();
        let publish: ((frame: { sequence: number; width: number; height: number; data: Uint8Array }) => void) | null = null;
        let stopped = false;
        hub.register('browser:node-1', {
            async start(next) {
                publish = next;
            },
            async stop() {
                stopped = true;
            }
        });
        const url = new URL(`http://127.0.0.1:4210${LIVE_STREAM_PATH}/browser%3Anode-1`);
        const request = new Request(url, { headers: { authorization: `Bearer ${LOCAL_SECRET}` } });
        const response = await handleLiveStreamRequest(request, url, '127.0.0.1', OPTIONS, hub, () => true);
        const reader = response.body!.getReader();
        const decoder = new LiveStreamDecoder();

        expect(response.status).toBe(200);
        expect(decoder.push((await reader.read()).value!)).toEqual([]);
        publish!({ sequence: 4, width: 320, height: 180, data: new Uint8Array([8, 9]) });
        expect(decoder.push((await reader.read()).value!)).toEqual([{ sequence: 4, width: 320, height: 180, data: new Uint8Array([8, 9]) }]);
        await reader.cancel();
        await Bun.sleep(0);
        expect(stopped).toBe(true);
    });

    test('refuses missing credentials and answers allowed preflights', async () => {
        const hub = new LiveStreamHub();
        const url = new URL(`http://127.0.0.1:4210${LIVE_STREAM_PATH}/missing`);
        expect((await handleLiveStreamRequest(new Request(url), url, '127.0.0.1', OPTIONS, hub, () => true)).status).toBe(401);

        const preflight = new Request(url, { method: 'OPTIONS', headers: { origin: 'http://localhost:4212' } });
        const response = await handleLiveStreamRequest(preflight, url, '127.0.0.1', OPTIONS, hub, () => true);
        expect(response.status).toBe(204);
        expect(response.headers.get('access-control-allow-headers')).toBe('authorization');
        const foreign = new Request(url, { method: 'OPTIONS', headers: { origin: 'https://client.example' } });
        expect((await handleLiveStreamRequest(foreign, url, '127.0.0.1', OPTIONS, hub, () => true)).status).toBe(403);
    });

    test('skips a slow reader of a video to the next key frame instead of dropping one frame', async () => {
        const hub = new LiveStreamHub();
        let publish: ((frame: { sequence: number; width: number; height: number; data: Uint8Array; keyFrame: boolean }) => void) | null = null;
        let requests = 0;
        hub.register('device:pixel', {
            format: 'h264',
            async start(next) {
                publish = next;
            },
            async stop() {},
            requestKeyFrame() {
                requests += 1;
            }
        });
        const url = new URL(`http://127.0.0.1:4210${LIVE_STREAM_PATH}/device%3Apixel`);
        const request = new Request(url, { headers: { authorization: `Bearer ${LOCAL_SECRET}` } });
        const response = await handleLiveStreamRequest(request, url, '127.0.0.1', OPTIONS, hub, () => true);
        const reader = response.body!.getReader();
        const decoder = new LiveStreamDecoder();
        const read = async (): Promise<number[]> => decoder.push((await reader.read()).value!).map((frame) => frame.sequence);

        expect(response.headers.get('content-type')).toBe(H264_STREAM_CONTENT_TYPE);
        expect(await read()).toEqual([]);
        for (const [sequence, keyFrame] of [
            [1, true],
            [2, false],
            [3, false],
            [4, false],
            [5, true]
        ] as const) {
            publish!({ sequence, width: 2, height: 2, data: new Uint8Array([sequence]), keyFrame });
        }
        expect(await read()).toEqual([1]);
        expect(await read()).toEqual([2]);
        publish!({ sequence: 6, width: 2, height: 2, data: new Uint8Array([6]), keyFrame: false });
        publish!({ sequence: 7, width: 2, height: 2, data: new Uint8Array([7]), keyFrame: true });
        expect(await read()).toEqual([7]);
        expect(requests).toBe(2);
        await reader.cancel();
    });

    test('refuses an authenticated stream when the machine disabled streaming', async () => {
        const hub = new LiveStreamHub();
        hub.register('browser:node-1', { async start() {}, async stop() {} });
        const url = new URL(`http://127.0.0.1:4210${LIVE_STREAM_PATH}/browser%3Anode-1`);
        const request = new Request(url, { headers: { authorization: `Bearer ${LOCAL_SECRET}` } });
        const response = await handleLiveStreamRequest(request, url, '127.0.0.1', OPTIONS, hub, () => false);

        expect(response.status).toBe(403);
        expect(await response.text()).toContain('streaming is disabled');
    });

    test('delivers the latest cached picture frame immediately to a new HTTP reader while suppressing unchanged duplicates', async () => {
        const hub = new LiveStreamHub();
        let publish: ((frame: { sequence: number; width: number; height: number; data: Uint8Array }) => void) | null = null;
        hub.register('device:static', {
            async start(next) {
                publish = next;
            },
            async stop() {}
        });

        const url = new URL(`http://127.0.0.1:4210${LIVE_STREAM_PATH}/device%3Astatic`);
        const open = () =>
            handleLiveStreamRequest(new Request(url, { headers: { authorization: `Bearer ${LOCAL_SECRET}` } }), url, '127.0.0.1', OPTIONS, hub, () => true);

        const firstResponse = await open();
        const firstReader = firstResponse.body!.getReader();
        const firstDecoder = new LiveStreamDecoder();

        expect(firstDecoder.push((await firstReader.read()).value!)).toEqual([]);
        publish!({ sequence: 1, width: 320, height: 180, data: new Uint8Array([0xff, 0xd8, 0x01]) });
        expect(firstDecoder.push((await firstReader.read()).value!)).toEqual([
            { sequence: 1, width: 320, height: 180, data: new Uint8Array([0xff, 0xd8, 0x01]) }
        ]);

        // Identical duplicate is suppressed; a second HTTP reader still gets the cached frame right after magic.
        publish!({ sequence: 2, width: 320, height: 180, data: new Uint8Array([0xff, 0xd8, 0x01]) });

        const secondResponse = await open();
        const secondReader = secondResponse.body!.getReader();
        const secondDecoder = new LiveStreamDecoder();

        expect(secondDecoder.push((await secondReader.read()).value!)).toEqual([]);
        expect(secondDecoder.push((await secondReader.read()).value!)).toEqual([
            { sequence: 1, width: 320, height: 180, data: new Uint8Array([0xff, 0xd8, 0x01]) }
        ]);

        publish!({ sequence: 3, width: 320, height: 180, data: new Uint8Array([0xff, 0xd8, 0x02]) });
        expect(firstDecoder.push((await firstReader.read()).value!)).toEqual([
            { sequence: 3, width: 320, height: 180, data: new Uint8Array([0xff, 0xd8, 0x02]) }
        ]);
        expect(secondDecoder.push((await secondReader.read()).value!)).toEqual([
            { sequence: 3, width: 320, height: 180, data: new Uint8Array([0xff, 0xd8, 0x02]) }
        ]);

        await firstReader.cancel();
        await secondReader.cancel();
    });
});
