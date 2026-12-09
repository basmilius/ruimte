import type { Socket } from 'bun';
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateRawSync } from 'node:zlib';
import { ManualClock } from '@adecore/agents/testing';
import { PROTOCOL_PARAM, PROTOCOL_VERSION, decodeBytesReply, type ServerFrame } from '@ruimte/contracts';
import { testConfig, testSeams } from '../testing/test-seams.ts';
import { wireDaemon } from '../wire-daemon.ts';
import { listenFirst } from './http.ts';
import { loopbackUrls } from './runtime.ts';

interface WireFrameHeader {
    opcode: number;
    rsv1: boolean;
    payloadLength: number;
}

interface ProxyCapture {
    readonly port: number;
    requestHeaders: string;
    responseHeaders: string;
    clientToServerBytes: number;
    serverToClientBytes: number;
    readonly serverFrames: WireFrameHeader[];
    stop(): void;
}

interface ProxySocketData {
    upstream: Socket<undefined> | null;
    pending: Uint8Array[];
    sawRequestHeaders: boolean;
    sawResponseHeaders: boolean;
    responseBuffer: Buffer;
}

function concatBytes(first: Buffer, second: Uint8Array): Buffer {
    return first.byteLength === 0 ? Buffer.from(second) : Buffer.concat([first, second]);
}

// Parses unmasked server->client RFC 6455 frames from a raw TCP byte stream.
function drainServerFrames(buffer: Buffer, frames: WireFrameHeader[]): Buffer {
    let offset = 0;

    while (offset + 2 <= buffer.byteLength) {
        const firstByte = buffer[offset]!;
        const secondByte = buffer[offset + 1]!;
        let length = secondByte & 0x7f;
        let headerBytes = 2;

        if (length === 126) {
            if (offset + 4 > buffer.byteLength) {
                break;
            }
            length = buffer.readUInt16BE(offset + 2);
            headerBytes = 4;
        } else if (length === 127) {
            if (offset + 10 > buffer.byteLength) {
                break;
            }
            length = Number(buffer.readBigUInt64BE(offset + 2));
            headerBytes = 10;
        }

        if (offset + headerBytes + length > buffer.byteLength) {
            break;
        }

        frames.push({
            opcode: firstByte & 0x0f,
            rsv1: (firstByte & 0x40) !== 0,
            payloadLength: length
        });
        offset += headerBytes + length;
    }

    return offset === 0 ? buffer : buffer.subarray(offset);
}

function startTcpProxy(targetPort: number): ProxyCapture {
    const sockets = new Set<{ end(): void }>();
    const capture: ProxyCapture = {
        port: 0,
        requestHeaders: '',
        responseHeaders: '',
        clientToServerBytes: 0,
        serverToClientBytes: 0,
        serverFrames: [],
        stop() {}
    };

    const listener = Bun.listen<ProxySocketData>({
        hostname: '127.0.0.1',
        port: 0,
        socket: {
            open(client) {
                sockets.add(client);
                client.data = {
                    upstream: null,
                    pending: [],
                    sawRequestHeaders: false,
                    sawResponseHeaders: false,
                    responseBuffer: Buffer.alloc(0)
                };

                void Bun.connect({
                    hostname: '127.0.0.1',
                    port: targetPort,
                    socket: {
                        open(upstream) {
                            sockets.add(upstream);
                            client.data.upstream = upstream;

                            for (const chunk of client.data.pending) {
                                upstream.write(chunk);
                            }

                            client.data.pending = [];
                        },
                        data(_upstream, chunk) {
                            const bytes = new Uint8Array(chunk);

                            if (!client.data.sawResponseHeaders) {
                                const text = new TextDecoder().decode(bytes);
                                const headerEnd = text.indexOf('\r\n\r\n');

                                if (headerEnd !== -1) {
                                    capture.responseHeaders = text.slice(0, headerEnd);
                                    client.data.sawResponseHeaders = true;
                                    const trailing = bytes.subarray(headerEnd + 4);
                                    capture.serverToClientBytes += trailing.byteLength;
                                    client.data.responseBuffer = drainServerFrames(concatBytes(client.data.responseBuffer, trailing), capture.serverFrames);
                                }
                            } else {
                                capture.serverToClientBytes += bytes.byteLength;
                                client.data.responseBuffer = drainServerFrames(concatBytes(client.data.responseBuffer, bytes), capture.serverFrames);
                            }

                            client.write(bytes);
                        },
                        close() {
                            client.end();
                        },
                        error() {
                            client.end();
                        }
                    }
                });
            },
            data(client, chunk) {
                const bytes = new Uint8Array(chunk);

                if (!client.data.sawRequestHeaders) {
                    const text = new TextDecoder().decode(bytes);
                    const headerEnd = text.indexOf('\r\n\r\n');

                    if (headerEnd !== -1) {
                        capture.requestHeaders = text.slice(0, headerEnd);
                        client.data.sawRequestHeaders = true;
                        capture.clientToServerBytes += bytes.byteLength - (headerEnd + 4);
                    }
                } else {
                    capture.clientToServerBytes += bytes.byteLength;
                }

                if (client.data.upstream !== null) {
                    client.data.upstream.write(bytes);
                } else {
                    client.data.pending.push(bytes);
                }
            },
            close(client) {
                client.data?.upstream?.end();
            },
            error(client) {
                client.data?.upstream?.end();
            }
        }
    });

    const stop = (): void => {
        for (const socket of sockets) {
            socket.end();
        }
        listener.stop(true);
    };

    return Object.assign(capture, { port: listener.port, stop });
}

function headerValue(rawHeaders: string, name: string): string | null {
    const lower = `${name.toLowerCase()}:`;
    const match = rawHeaders.split('\r\n').find((line) => line.toLowerCase().startsWith(lower));

    return match === undefined ? null : match.slice(lower.length).trim();
}

interface SocketClient {
    request(type: string, payload: unknown): Promise<ServerFrame>;
    requestBinary(type: string, payload: unknown): Promise<Uint8Array>;
    close(): Promise<void>;
}

async function openSocketClient(port: number, secret: string, perMessageDeflate: boolean): Promise<SocketClient> {
    const url = `ws://127.0.0.1:${port}/ws?${PROTOCOL_PARAM}=${PROTOCOL_VERSION}`;
    const options = {
        headers: { Authorization: `Bearer ${secret}` },
        perMessageDeflate
    };
    const socket = new WebSocket(url, options as unknown as string[]);
    socket.binaryType = 'arraybuffer';

    const pendingText = new Map<string, (frame: ServerFrame) => void>();
    const pendingBinary = new Map<string, { resolve: (bytes: Uint8Array) => void; reject: (error: Error) => void }>();
    let nextId = 1;

    await new Promise<void>((resolve, reject) => {
        socket.addEventListener('open', () => resolve(), { once: true });
        socket.addEventListener('error', () => reject(new Error('WebSocket failed to open')), { once: true });
    });

    socket.addEventListener('message', (event) => {
        if (typeof event.data === 'string') {
            const frame = JSON.parse(event.data) as ServerFrame;

            if ('id' in frame && frame.id !== null) {
                const resolve = pendingText.get(frame.id);

                if (resolve !== undefined) {
                    pendingText.delete(frame.id);
                    resolve(frame);
                    return;
                }

                const binaryWait = pendingBinary.get(frame.id);

                if (binaryWait !== undefined) {
                    pendingBinary.delete(frame.id);
                    binaryWait.reject(new Error(`Expected binary reply for ${frame.id}, got ${event.data}`));
                }
            }

            return;
        }

        const bytes = new Uint8Array(event.data as ArrayBuffer);
        const decoded = decodeBytesReply(bytes);
        const entry = decoded === null ? undefined : pendingBinary.get(decoded.id);

        if (entry !== undefined && decoded !== null) {
            pendingBinary.delete(decoded.id);
            entry.resolve(bytes);
        }
    });

    return {
        request(type, payload) {
            const id = `req-${nextId++}`;

            return new Promise<ServerFrame>((resolve) => {
                pendingText.set(id, resolve);
                socket.send(JSON.stringify({ id, type, payload }));
            });
        },
        requestBinary(type, payload) {
            const id = `req-${nextId++}`;

            return new Promise<Uint8Array>((resolve, reject) => {
                pendingBinary.set(id, { resolve, reject });
                socket.send(JSON.stringify({ id, type, payload }));
            });
        },
        close() {
            return new Promise<void>((resolve) => {
                socket.addEventListener('close', () => resolve(), { once: true });
                socket.close(1000);
            });
        }
    };
}

function makeMaskedCompressedTextFrame(payload: Uint8Array): Uint8Array {
    let deflated = deflateRawSync(payload);

    if (
        deflated.length >= 4 &&
        deflated[deflated.length - 4] === 0 &&
        deflated[deflated.length - 3] === 0 &&
        deflated[deflated.length - 2] === 0xff &&
        deflated[deflated.length - 1] === 0xff
    ) {
        deflated = deflated.subarray(0, deflated.length - 4);
    }

    const length = deflated.length;
    const headerLength = length < 126 ? 2 : length < 65536 ? 4 : 10;
    const mask = new Uint8Array([0x12, 0x34, 0x56, 0x78]);
    const frame = new Uint8Array(headerLength + 4 + length);

    // FIN=1 (0x80) | RSV1=1 (0x40, permessage-deflate) | opcode=1 (text).
    frame[0] = 0xc1;

    if (length < 126) {
        frame[1] = 0x80 | length;
    } else if (length < 65536) {
        frame[1] = 0x80 | 126;
        frame[2] = (length >> 8) & 0xff;
        frame[3] = length & 0xff;
    } else {
        frame[1] = 0x80 | 127;
        new DataView(frame.buffer).setBigUint64(2, BigInt(length), false);
    }

    frame.set(mask, headerLength);

    for (let i = 0; i < length; i++) {
        frame[headerLength + 4 + i] = deflated[i]! ^ mask[i % 4]!;
    }

    return frame;
}

describe('/ws perMessageDeflate', () => {
    let root = '';
    let workDir = '';
    let port = 0;
    let secret = '';
    let stopDaemon: (() => Promise<void>) | null = null;

    beforeAll(async () => {
        root = await mkdtemp(join(tmpdir(), 'ruimte-ws-deflate-'));
        const home = join(root, 'home');
        workDir = join(root, 'work');
        await Bun.write(join(workDir, '.keep'), '');

        const config = testConfig(home);
        const doorway = listenFirst(config);
        const runtime = { config, compiled: false, sourceDir: join(import.meta.dir, '..'), ...loopbackUrls(doorway.port) };
        const seams = testSeams({ home, clock: new ManualClock() });
        const wired = await wireDaemon({ runtime, launcher: 'standalone', seams, shutdown: async () => undefined });

        await wired.start({ port: doorway.port, requestStop: () => undefined, serve: (input) => doorway.answer(input) });
        port = doorway.port;
        secret = wired.bundles.machine.access.localSecret;
        stopDaemon = async () => {
            await wired.stop();
            await doorway.server.stop(true);
        };
    });

    afterAll(async () => {
        await stopDaemon?.();
        if (root !== '') {
            await rm(root, { recursive: true, force: true });
        }
    });

    test('negotiates permessage-deflate when offered, falls back cleanly when omitted, and cuts TCP wire bytes for JSON frames', async () => {
        const samplePath = join(workDir, 'sample.ts');
        const sampleContent = Array.from(
            { length: 250 },
            (_, i) => `export function handler${i}(input: { id: string; count: number }): string { return \`item-\${input.id}-\${input.count + ${i}}\`; }`
        ).join('\n');
        await writeFile(samplePath, sampleContent, 'utf8');

        const runWorkload = async (perMessageDeflate: boolean) => {
            const proxy = startTcpProxy(port);
            const client = await openSocketClient(proxy.port, secret, perMessageDeflate);

            try {
                const hello = await client.request('server.hello', {});
                expect(hello).toMatchObject({ ok: true });

                const info = await client.request('endpoint.info', {});
                expect(info).toMatchObject({ ok: true });

                const opened = await client.request('project.open', { folder: workDir });
                expect(opened).toMatchObject({ ok: true });

                let latestMtime = 0;

                for (let i = 0; i < 4; i++) {
                    const readReply = await client.request('fs.read', { path: samplePath });
                    expect(readReply).toMatchObject({ ok: true, result: { text: sampleContent } });
                    latestMtime = (readReply as { ok: true; result: { mtime: number } }).result.mtime;
                }

                const writeReply = await client.request('fs.write', { path: samplePath, text: sampleContent, expectedMtime: latestMtime });
                expect(writeReply).toMatchObject({ ok: true });
            } finally {
                await client.close();
                proxy.stop();
            }

            return proxy;
        };

        const plain = await runWorkload(false);
        const compressed = await runWorkload(true);

        expect(headerValue(plain.responseHeaders, 'sec-websocket-extensions')).toBeNull();
        expect(headerValue(compressed.responseHeaders, 'sec-websocket-extensions')).toBe('permessage-deflate');

        const compressedTextFrames = compressed.serverFrames.filter((frame) => frame.opcode === 1);
        expect(compressedTextFrames.length).toBeGreaterThan(0);
        expect(compressedTextFrames.every((frame) => frame.rsv1)).toBe(true);

        const plainTextFrames = plain.serverFrames.filter((frame) => frame.opcode === 1);
        expect(plainTextFrames.length).toBe(compressedTextFrames.length);
        expect(plainTextFrames.every((frame) => !frame.rsv1)).toBe(true);

        // Expect substantial wire reduction in both directions (real payloads compress > 80%).
        expect(compressed.serverToClientBytes).toBeLessThan(plain.serverToClientBytes * 0.25);
        expect(compressed.clientToServerBytes).toBeLessThan(plain.clientToServerBytes * 0.4);
    });

    test('bypasses compression for binary bytes.read replies while compressing text frames on the same socket', async () => {
        const mediaPath = join(workDir, 'random.png');
        const mediaBytes = new Uint8Array(16 * 1024);
        crypto.getRandomValues(mediaBytes);
        mediaBytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
        await writeFile(mediaPath, mediaBytes);

        const proxy = startTcpProxy(port);
        const client = await openSocketClient(proxy.port, secret, true);

        try {
            const opened = await client.request('project.open', { folder: workDir });
            expect(opened).toMatchObject({ ok: true });

            const rawBinary = await client.requestBinary('bytes.read', {
                resource: { kind: 'file', path: mediaPath },
                offset: 0,
                length: mediaBytes.byteLength,
                binary: true
            });
            const decoded = decodeBytesReply(rawBinary);

            expect(decoded).not.toBeNull();
            expect(decoded!.bytes).toEqual(mediaBytes);

            const after = await client.request('server.hello', {});
            expect(after).toMatchObject({ ok: true });
        } finally {
            await client.close();
            proxy.stop();
        }

        const textFrames = proxy.serverFrames.filter((frame) => frame.opcode === 1);
        const binaryFrames = proxy.serverFrames.filter((frame) => frame.opcode === 2);

        expect(textFrames.length).toBeGreaterThanOrEqual(2);
        expect(textFrames.every((frame) => frame.rsv1)).toBe(true);
        expect(binaryFrames).toHaveLength(1);
        expect(binaryFrames[0]!.rsv1).toBe(false);
    });

    test('rejects a compressed frame that inflates past maxPayloadLength with close code 1009', async () => {
        // 17 MiB of repeated bytes compresses to ~17 KiB on the wire, exceeding Bun's 16 MiB decompressed limit.
        const bombFrame = makeMaskedCompressedTextFrame(new Uint8Array(17 * 1024 * 1024).fill(0x41));
        const key = Buffer.from('0123456789abcdef').toString('base64');
        const upgradeRequest = [
            `GET /ws?${PROTOCOL_PARAM}=${PROTOCOL_VERSION} HTTP/1.1`,
            `Host: 127.0.0.1:${port}`,
            `Authorization: Bearer ${secret}`,
            'Upgrade: websocket',
            'Connection: Upgrade',
            `Sec-WebSocket-Key: ${key}`,
            'Sec-WebSocket-Version: 13',
            'Sec-WebSocket-Extensions: permessage-deflate; client_max_window_bits',
            '',
            ''
        ].join('\r\n');

        const closeCode = await new Promise<number>((resolve, reject) => {
            let upgraded = false;
            let rawReply: Buffer = Buffer.alloc(0);

            void Bun.connect({
                hostname: '127.0.0.1',
                port,
                socket: {
                    open(socket) {
                        socket.write(upgradeRequest);
                    },
                    data(socket, chunk) {
                        const bytes = new Uint8Array(chunk);

                        if (!upgraded) {
                            const text = new TextDecoder().decode(bytes);

                            if (text.includes('101 Switching Protocols')) {
                                upgraded = true;
                                socket.write(bombFrame);
                            }

                            return;
                        }

                        rawReply = concatBytes(rawReply, bytes);

                        // Close frame: opcode 0x88, payload length byte, then 2-byte big-endian close code.
                        if (rawReply.byteLength >= 4 && (rawReply[0]! & 0x0f) === 8) {
                            const code = rawReply.readUInt16BE(2);
                            socket.end();
                            resolve(code);
                        }
                    },
                    close() {
                        if (rawReply.byteLength < 4) {
                            reject(new Error('Socket closed without a WebSocket close frame'));
                        }
                    },
                    error(_socket, error) {
                        reject(error);
                    }
                }
            });
        });

        expect(closeCode).toBe(1009);
    });
});
