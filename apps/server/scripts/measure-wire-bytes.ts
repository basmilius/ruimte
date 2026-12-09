import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import http from 'node:http';
import net from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { brotliDecompressSync, deflateRawSync, gunzipSync, inflateRawSync, inflateSync } from 'node:zlib';
import {
    DeflatedFrameAssembler,
    FrameAssembler,
    isDeflatedPiece,
    MACHINE_HEALTH_PATH,
    MACHINE_STATUS_PATH,
    splitDeflatedFrame,
    type ChatEvent,
    type ChatInfo,
    type ChatItem,
    type ProjectContent,
    type ProjectDocument
} from '@ruimte/contracts';
import { readLocalSecret } from '../src/auth/local-secret.ts';
import { FS_FILE_PATH } from '../src/fs/file-route.ts';
import { PROJECTS_PATH } from '../src/projects/icon-route.ts';
import { projectOverlays } from '../src/projects/overlays.ts';
import { projectLinks } from '../src/projects/project-file-test-helpers.ts';
import { ProjectStore } from '../src/projects/project-store.ts';
import { directChannel, type RawDataChannel } from '../src/pulsar/data-channel.ts';

/*
 * Measures actual wire bytes (sent, received, total) across Ruimte's three main transports against a
 * real daemon in a throwaway self-contained workspace:
 *   1. WebSocket (`/ws`) through a loopback TCP byte-counting proxy.
 *   2. WebRTC `directChannel` replaying the captured server->client and client->server frames.
 *   3. HTTP routes (`GET /fs/file`, `GET /projects/<id>/icon`, `GET /machine/status`, `GET /health`)
 *      through the loopback TCP byte-counting proxy with `Accept-Encoding: gzip, deflate, br`.
 *
 *   bun apps/server/scripts/measure-wire-bytes.ts > wire-bytes.json
 */

const BASE_TIMESTAMP_MS = 1_760_000_000_000;
const REQUEST_TIMEOUT_MS = 20_000;
const OUTPUT_MARKER_TIMEOUT_MS = 10_000;

interface DirectionBytes {
    sent: number;
    received: number;
    total: number;
}

interface CategoryStats {
    framesSent: number;
    framesReceived: number;
    appBytes: DirectionBytes;
}

interface WebSocketMetrics {
    framesSent: number;
    framesReceived: number;
    perMessageDeflateNegotiated: boolean;
    appBytes: DirectionBytes;
    wireBytes: DirectionBytes;
    wireRatio: number;
    categories: Record<string, CategoryStats>;
}

interface DirectChannelDeltaMetrics {
    frames: number;
    appBytes: number;
    wireBytes: number;
    wireRatio: number;
}

interface DirectChannelMetrics {
    framesSent: number;
    framesReceived: number;
    bidirectionalDeflateSupported: boolean;
    appBytes: DirectionBytes;
    wireBytes: DirectionBytes;
    wireRatio: number;
    streamingDeltas: DirectChannelDeltaMetrics;
}

interface HttpRouteMetric {
    name: string;
    path: string;
    status: number;
    contentType: string;
    contentEncoding: string;
    rawBodyBytes: number;
    wireBytes: DirectionBytes;
}

interface HttpMetrics {
    routes: HttpRouteMetric[];
    rawBodyBytes: number;
    wireBytes: DirectionBytes;
}

interface CombinedMetrics {
    appBytes: DirectionBytes;
    wireBytes: DirectionBytes;
    wireRatio: number;
}

interface BenchmarkReport {
    durationMs: number;
    websocket: WebSocketMetrics;
    directChannel: DirectChannelMetrics;
    http: HttpMetrics;
    combined: CombinedMetrics;
}

interface SyntheticChatSpec {
    chatId: string;
    title: string;
    turns: number;
    streamDeltaCount: number;
}

const SYNTHETIC_CHATS: readonly SyntheticChatSpec[] = [
    { chatId: 'chat-alpha', title: 'Transport Framing Refactor', turns: 18, streamDeltaCount: 40 },
    { chatId: 'chat-beta', title: 'Git Diff Pagination', turns: 14, streamDeltaCount: 30 },
    { chatId: 'chat-gamma', title: 'Canvas Layout Serialization', turns: 10, streamDeltaCount: 0 },
    { chatId: 'chat-delta', title: 'SQLite Cache Compaction', turns: 8, streamDeltaCount: 0 },
    { chatId: 'chat-epsilon', title: 'Theme Token Audit', turns: 5, streamDeltaCount: 0 },
    { chatId: 'chat-zeta', title: 'Quick Status Check', turns: 2, streamDeltaCount: 0 }
];

function pause(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

function roundRatio(wire: number, raw: number): number {
    if (raw === 0) {
        return 1;
    }

    return Math.round((wire / raw) * 10_000) / 10_000;
}

function directionTotal(sent: number, received: number): DirectionBytes {
    return { sent, received, total: sent + received };
}

function formatBytes(bytes: number): string {
    if (bytes < 1024) {
        return `${bytes} B`;
    }

    if (bytes < 1024 * 1024) {
        return `${(bytes / 1024).toFixed(1)} KB`;
    }

    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatPercent(wire: number, raw: number): string {
    if (raw === 0) {
        return '0.0%';
    }

    const saved = ((raw - wire) / raw) * 100;

    return `${saved >= 0 ? '-' : '+'}${Math.abs(saved).toFixed(1)}%`;
}

async function allocateFreePort(): Promise<number> {
    return new Promise((resolve, reject) => {
        const probe = net.createServer();
        probe.unref();
        probe.on('error', reject);
        probe.listen(0, '127.0.0.1', () => {
            const address = probe.address();

            if (address === null || typeof address === 'string') {
                probe.close(() => reject(new Error('Could not allocate an ephemeral loopback port')));

                return;
            }

            const port = address.port;
            probe.close((error) => {
                if (error) {
                    reject(error);

                    return;
                }

                resolve(port);
            });
        });
    });
}

interface TcpCountingProxy {
    readonly port: number;
    snapshot(): DirectionBytes;
    reset(): void;
    firstServerHeader(): string;
    waitIdle(): Promise<void>;
    close(): Promise<void>;
}

async function startTcpProxy(targetPort: number): Promise<TcpCountingProxy> {
    let sent = 0;
    let received = 0;
    let firstServerChunk = '';
    const active = new Set<net.Socket>();
    const idleWaiters: Array<() => void> = [];

    const checkIdle = (): void => {
        if (active.size > 0) {
            return;
        }

        for (const resolve of idleWaiters.splice(0)) {
            resolve();
        }
    };

    const server = net.createServer((clientSocket) => {
        const upstream = net.createConnection({ host: '127.0.0.1', port: targetPort });
        active.add(clientSocket);
        active.add(upstream);

        clientSocket.on('data', (chunk: Buffer) => {
            sent += chunk.byteLength;
            upstream.write(chunk);
        });

        upstream.on('data', (chunk: Buffer) => {
            received += chunk.byteLength;

            if (firstServerChunk.length < 4096) {
                firstServerChunk += chunk.subarray(0, 4096 - firstServerChunk.length).toString('latin1');
            }

            clientSocket.write(chunk);
        });

        const tearDown = (): void => {
            clientSocket.destroy();
            upstream.destroy();
        };

        clientSocket.on('end', () => upstream.end());
        upstream.on('end', () => clientSocket.end());
        clientSocket.on('error', tearDown);
        upstream.on('error', tearDown);

        clientSocket.on('close', () => {
            active.delete(clientSocket);
            checkIdle();
        });

        upstream.on('close', () => {
            active.delete(upstream);
            checkIdle();
        });
    });

    await new Promise<void>((resolve, reject) => {
        server.on('error', reject);
        server.listen(0, '127.0.0.1', () => resolve());
    });

    const address = server.address();

    if (address === null || typeof address === 'string') {
        throw new Error('TCP counting proxy failed to bind');
    }

    return {
        port: address.port,
        snapshot: () => directionTotal(sent, received),
        reset() {
            sent = 0;
            received = 0;
            firstServerChunk = '';
        },
        firstServerHeader() {
            const boundary = firstServerChunk.indexOf('\r\n\r\n');

            return boundary === -1 ? firstServerChunk : firstServerChunk.slice(0, boundary);
        },
        waitIdle() {
            if (active.size === 0) {
                return Promise.resolve();
            }

            return new Promise<void>((resolve) => {
                idleWaiters.push(resolve);
            });
        },
        close() {
            return new Promise<void>((resolve) => {
                for (const socket of active) {
                    socket.destroy();
                }

                server.close(() => resolve());
            });
        }
    };
}

function deterministicBytes(length: number, seed: number): Uint8Array {
    const output = new Uint8Array(length);
    let state = seed >>> 0;

    for (let i = 0; i < length; i++) {
        state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
        output[i] = (state >>> 24) & 0xff;
    }

    return output;
}

function syntheticPng(bodyBytes: number): Buffer {
    const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const ihdr = Buffer.from([0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52, 0x00, 0x00, 0x00, 0x10, 0x00, 0x00, 0x00, 0x10, 0x08, 0x06, 0x00, 0x00, 0x00]);
    const payload = Buffer.from(deterministicBytes(bodyBytes, 0x51a7_33f1));

    return Buffer.concat([signature, ihdr, payload]);
}

function syntheticSvg(title: string, nodeCount: number): string {
    const lines: string[] = [
        '<?xml version="1.0" encoding="UTF-8"?>',
        `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 800" width="1200" height="800">`,
        `  <title>${title}</title>`,
        '  <defs>',
        '    <linearGradient id="surface-gradient" x1="0%" y1="0%" x2="100%" y2="100%">',
        '      <stop offset="0%" stop-color="#141821" />',
        '      <stop offset="100%" stop-color="#1f2736" />',
        '    </linearGradient>',
        '  </defs>',
        '  <rect x="0" y="0" width="1200" height="800" rx="16" fill="url(#surface-gradient)" />'
    ];

    for (let i = 0; i < nodeCount; i++) {
        const col = i % 6;
        const row = Math.floor(i / 6);
        const x = 40 + col * 190;
        const y = 40 + row * 120;
        const nextX = 40 + ((i + 1) % 6) * 190;
        const nextY = 40 + Math.floor((i + 1) / 6) * 120;

        lines.push(`  <g id="node-${i}" data-layer="topology" transform="translate(${x}, ${y})">`);
        lines.push(`    <rect width="160" height="84" rx="10" fill="#202838" stroke="#4f6180" stroke-width="1.5" />`);
        lines.push(`    <circle cx="20" cy="24" r="6" fill="#7c74ff" />`);
        lines.push(`    <text x="36" y="29" fill="#e6edf7" font-family="ui-sans-serif, system-ui" font-size="13">Worker Node ${i + 1}</text>`);
        lines.push(`    <text x="16" y="54" fill="#9fb0c9" font-family="ui-monospace, monospace" font-size="11">channel.frame[${i}] -> queue</text>`);
        lines.push('  </g>');

        if (i + 1 < nodeCount) {
            lines.push(
                `  <path d="M ${x + 160} ${y + 42} C ${x + 185} ${y + 42}, ${nextX - 25} ${nextY + 42}, ${nextX} ${nextY + 42}" fill="none" stroke="#5b6f94" stroke-width="1.25" stroke-dasharray="4 4" />`
            );
        }
    }

    lines.push('</svg>');

    return `${lines.join('\n')}\n`;
}

function syntheticSourceFile(moduleName: string, methodCount: number, revision: number): string {
    const lines: string[] = [
        `export interface ${moduleName}Options {`,
        '    readonly maxFrameBytes: number;',
        '    readonly flushIntervalMs: number;',
        '    readonly compressionThreshold: number;',
        '    readonly keepAliveSeconds: number;',
        '}',
        '',
        `export interface ${moduleName}Snapshot {`,
        '    readonly revision: number;',
        '    readonly queuedFrames: number;',
        '    readonly sentBytes: number;',
        '    readonly receivedBytes: number;',
        '    readonly activeStreams: readonly string[];',
        '}',
        '',
        `export class ${moduleName}Controller {`,
        '    private readonly options: ' + `${moduleName}Options;`,
        '    private readonly streams = new Map<string, number>();',
        '    private sentBytes = 0;',
        '    private receivedBytes = 0;',
        '',
        `    constructor(options: ${moduleName}Options) {`,
        '        this.options = options;',
        '    }',
        ''
    ];

    for (let i = 0; i < methodCount; i++) {
        lines.push(`    processBatch${i}(streamId: string, payloads: readonly string[]): number {`);
        lines.push('        let batchBytes = 0;');
        lines.push('        for (const payload of payloads) {');
        lines.push('            const size = payload.length;');
        lines.push('            if (size > this.options.maxFrameBytes) {');
        lines.push(`                throw new Error(\`Frame in \${streamId} exceeded limit at revision ${revision}\`);`);
        lines.push('            }');
        lines.push('            batchBytes += size;');
        lines.push('        }');
        lines.push('        this.sentBytes += batchBytes;');
        lines.push('        this.receivedBytes += Math.floor(batchBytes / 2);');
        lines.push(`        this.streams.set(streamId, (this.streams.get(streamId) ?? 0) + batchBytes + ${i + revision});`);
        lines.push('        return batchBytes;');
        lines.push('    }');
        lines.push('');
    }

    lines.push(`    snapshot(): ${moduleName}Snapshot {`);
    lines.push('        return {');
    lines.push(`            revision: ${revision},`);
    lines.push('            queuedFrames: this.streams.size,');
    lines.push('            sentBytes: this.sentBytes,');
    lines.push('            receivedBytes: this.receivedBytes,');
    lines.push('            activeStreams: [...this.streams.keys()].sort()');
    lines.push('        };');
    lines.push('    }');
    lines.push('}');

    return `${lines.join('\n')}\n`;
}

function syntheticTraceLog(lineCount: number): string {
    const lines: string[] = [];

    for (let i = 0; i < lineCount; i++) {
        const minute = String(Math.floor(i / 60) % 60).padStart(2, '0');
        const second = String(i % 60).padStart(2, '0');
        const seq = 1000 + i;
        const size = 256 + ((i * 137) % 4096);
        lines.push(
            `2025-10-09T12:${minute}:${second}.000Z INFO wire.frame seq=${seq} channel=ws direction=${i % 2 === 0 ? 'outbound' : 'inbound'} event=chat.event bytes=${size} latencyMs=${(i % 17) + 1} session=chat-alpha`
        );
    }

    return `${lines.join('\n')}\n`;
}

function runGit(cwd: string, args: readonly string[], timestampOffsetSeconds: number): void {
    const epochSeconds = Math.floor(BASE_TIMESTAMP_MS / 1000) + timestampOffsetSeconds;
    const date = `${epochSeconds} +0000`;
    const result = Bun.spawnSync(['git', ...args], {
        cwd,
        env: {
            PATH: `${dirname(process.execPath)}:/usr/bin:/bin:/opt/homebrew/bin`,
            GIT_AUTHOR_NAME: 'Ruimte Bench',
            GIT_AUTHOR_EMAIL: 'bench@ruimte.app',
            GIT_AUTHOR_DATE: date,
            GIT_COMMITTER_NAME: 'Ruimte Bench',
            GIT_COMMITTER_EMAIL: 'bench@ruimte.app',
            GIT_COMMITTER_DATE: date
        },
        stdout: 'pipe',
        stderr: 'pipe'
    });

    if (result.exitCode !== 0) {
        throw new Error(`git ${args.join(' ')} failed: ${new TextDecoder().decode(result.stderr)}`);
    }
}

async function createSyntheticRepo(folder: string): Promise<void> {
    await mkdir(join(folder, '.ruimte'), { recursive: true });
    await mkdir(join(folder, 'src', 'components'), { recursive: true });
    await mkdir(join(folder, 'docs'), { recursive: true });
    await mkdir(join(folder, 'assets'), { recursive: true });
    await mkdir(join(folder, 'logs'), { recursive: true });

    runGit(folder, ['init', '--quiet', '-b', 'main'], 0);

    await writeFile(join(folder, '.gitignore'), '.ruimte/private/\nnode_modules/\n');
    await writeFile(
        join(folder, 'package.json'),
        `${JSON.stringify({ name: 'synthetic-workspace', version: '1.0.0', private: true, type: 'module' }, null, 2)}\n`
    );
    await writeFile(
        join(folder, 'README.md'),
        [
            '# Synthetic Workspace',
            '',
            'Deterministic fixture repository used by `apps/server/scripts/measure-wire-bytes.ts`.',
            '',
            '## Modules',
            '',
            '- `src/engine.ts`: frame batching and buffer accounting.',
            '- `src/protocol.ts`: wire serialization and header negotiation.',
            '- `src/cache.ts`: bounded LRU cache for parsed thread pages.',
            '- `src/components/Panel.tsx`: inspector panel view.',
            ''
        ].join('\n')
    );
    await writeFile(join(folder, '.ruimte', 'icon.svg'), syntheticSvg('Synthetic Project Icon', 28));
    await writeFile(join(folder, 'assets', 'topology.svg'), syntheticSvg('Ruimte Wire Topology', 72));
    await writeFile(join(folder, 'assets', 'preview.png'), syntheticPng(8 * 1024));
    await writeFile(join(folder, 'logs', 'trace.txt'), syntheticTraceLog(360));
    await writeFile(join(folder, 'src', 'engine.ts'), syntheticSourceFile('Engine', 18, 1));
    await writeFile(join(folder, 'src', 'protocol.ts'), syntheticSourceFile('Protocol', 16, 1));
    await writeFile(join(folder, 'src', 'cache.ts'), syntheticSourceFile('Cache', 14, 1));
    await writeFile(
        join(folder, 'src', 'components', 'Panel.tsx'),
        [
            'export interface PanelRow {',
            '    readonly id: string;',
            '    readonly label: string;',
            '    readonly bytes: number;',
            '}',
            '',
            'export function summarizeRows(rows: readonly PanelRow[]): string {',
            '    return rows.map((row) => `${row.id}: ${row.label} (${row.bytes} B)`).join("\\n");',
            '}',
            ''
        ].join('\n')
    );
    await writeFile(
        join(folder, 'docs', 'architecture.md'),
        Array.from({ length: 48 }, (_, index) =>
            [
                `## Section ${index + 1}: Wire Layer ${index + 1}`,
                '',
                `Frame batch ${index + 1} travels between the daemon and connected clients over WebSocket or a WebRTC DataChannel.`,
                'Each envelope preserves ordering, tracks backpressure budgets, and verifies schema versions before dispatch.',
                ''
            ].join('\n')
        ).join('\n')
    );

    runGit(folder, ['add', '.'], 10);
    runGit(folder, ['commit', '--quiet', '-m', 'Initial synthetic workspace'], 10);

    // Deterministic commit history so `git.log` and `git.diff` carry realistic multi-file changes.
    for (let step = 2; step <= 12; step++) {
        await writeFile(join(folder, 'src', 'engine.ts'), syntheticSourceFile('Engine', 18 + (step % 4), step));
        await writeFile(join(folder, 'src', 'protocol.ts'), syntheticSourceFile('Protocol', 16 + (step % 3), step));
        await writeFile(join(folder, 'src', 'cache.ts'), syntheticSourceFile('Cache', 14 + (step % 2), step));
        runGit(folder, ['add', 'src/engine.ts', 'src/protocol.ts', 'src/cache.ts'], step * 120);
        runGit(folder, ['commit', '--quiet', '-m', `Refine frame pipeline step ${step}`], step * 120);
    }

    // Leave deterministic working-tree edits so `git.status` and worktree `git.diff` are non-empty.
    await writeFile(join(folder, 'src', 'engine.ts'), syntheticSourceFile('Engine', 22, 99));
    await writeFile(join(folder, 'src', 'protocol.ts'), syntheticSourceFile('Protocol', 19, 99));
    await writeFile(join(folder, 'src', 'untracked-notes.txt'), 'Pending worktree notes for wire measurement.\n'.repeat(24));
}

function buildSyntheticChat(
    spec: SyntheticChatSpec,
    folder: string
): { record: { info: ChatInfo; items: ChatItem[]; seq: number; resetSeq: number }; logLines: string[] } {
    const items: ChatItem[] = [];
    let timestamp = BASE_TIMESTAMP_MS;
    let itemCounter = 1;
    let totalCostUsd = 0;

    for (let turnIndex = 1; turnIndex <= spec.turns; turnIndex++) {
        const turnId = `${spec.chatId}-turn-${turnIndex}`;
        const targetFile = turnIndex % 3 === 0 ? 'src/cache.ts' : turnIndex % 2 === 0 ? 'src/protocol.ts' : 'src/engine.ts';

        items.push({
            id: `${spec.chatId}-item-${itemCounter++}`,
            kind: 'user',
            createdAt: timestamp,
            turnId,
            text: `Inspect @${targetFile} and optimize frame batching for turn ${turnIndex} of ${spec.title}. Verify serialization overhead and update tests.`,
            mentions: [targetFile],
            skills: turnIndex === 1 ? ['code-style'] : undefined
        });
        timestamp += 1_500;

        items.push({
            id: `${spec.chatId}-item-${itemCounter++}`,
            kind: 'thinking',
            createdAt: timestamp,
            turnId,
            text: [
                `Checking ${targetFile} for redundant JSON keys and repeated headers across ${spec.title}.`,
                `Turn ${turnIndex} touches the framing path, so both WebSocket perMessageDeflate and WebRTC DataChannel piece splitting need consistent boundaries.`,
                'Comparing payload entropy before and after batching confirms most repetition is in repeated object keys and file paths.'
            ].join(' '),
            streaming: false,
            endedAt: timestamp + 900
        });
        timestamp += 1_200;

        const toolUseId = `${spec.chatId}-tool-${turnIndex}`;
        const diffText = [
            `--- a/${targetFile}`,
            `+++ b/${targetFile}`,
            `@@ -18,7 +18,9 @@ export class FramePipeline {`,
            '     private sentBytes = 0;',
            '     private receivedBytes = 0;',
            `-    processBatch(streamId: string): number {`,
            `+    processBatch(streamId: string, revision = ${turnIndex}): number {`,
            '+        const headerBytes = streamId.length + revision;',
            '         return this.sentBytes + headerBytes;',
            '     }'
        ].join('\n');

        items.push({
            id: `${spec.chatId}-item-${itemCounter++}`,
            kind: 'tool',
            createdAt: timestamp,
            turnId,
            toolUseId,
            name: turnIndex % 2 === 0 ? 'Edit' : 'Read',
            input: { file_path: join(folder, targetFile), offset: 1, limit: 120 },
            output: Array.from(
                { length: 12 },
                (_, lineIndex) => `${lineIndex + 1}: export function step${turnIndex}_${lineIndex}(bytes: number): number { return bytes + ${lineIndex}; }`
            ).join('\n'),
            state: 'done',
            parentToolUseId: null,
            changes: turnIndex % 2 === 0 ? [{ path: targetFile, kind: 'update', diff: diffText }] : undefined
        });
        timestamp += 2_000;

        items.push({
            id: `${spec.chatId}-item-${itemCounter++}`,
            kind: 'assistant',
            createdAt: timestamp,
            turnId,
            streaming: false,
            text: [
                `Updated \`${targetFile}\` for turn ${turnIndex} (${spec.title}).`,
                '',
                '```ts',
                `export function measureTurn${turnIndex}(wireBytes: number, rawBytes: number): number {`,
                '    if (rawBytes === 0) {',
                '        return 1;',
                '    }',
                '    return Math.round((wireBytes / rawBytes) * 1000) / 1000;',
                '}',
                '```',
                '',
                '- Verified schema compliance with `@ruimte/contracts`.',
                `- Kept ${targetFile} framing compatible with older clients.`
            ].join('\n')
        });
        timestamp += 1_800;

        const turnCost = 0.0125;
        totalCostUsd += turnCost;

        items.push({
            id: turnId,
            kind: 'turn',
            createdAt: timestamp - 5_500,
            turnId,
            state: 'done',
            origin: 'user',
            endedAt: timestamp,
            costUsd: turnCost,
            checkpointDiff:
                turnIndex % 3 === 0
                    ? {
                          truncated: false,
                          files: [
                              {
                                  path: targetFile,
                                  kind: 'update',
                                  added: 4,
                                  deleted: 1,
                                  diff: diffText
                              }
                          ]
                      }
                    : undefined
        });
        timestamp += 2_000;
    }

    const baseSeq = 100;
    const info: ChatInfo = {
        chatId: spec.chatId,
        provider: 'claude',
        cwd: folder,
        agentSessionId: `session-${spec.chatId}`,
        model: 'claude-opus-4-6',
        selection: { model: 'claude-opus-4-6', options: { effort: 'high' } },
        runtimeMode: 'full-access',
        status: 'idle',
        running: false,
        activeTurnId: null,
        slashCommands: ['/compact', '/plan', '/review', '/test', '/clear', '/help'],
        skills: ['code-style', 'test-audit', 'diagnosing-bugs'],
        usage: {
            contextTokens: 24_000 + spec.turns * 2_400,
            contextWindow: 200_000,
            costUsd: Math.round(totalCostUsd * 10_000) / 10_000,
            turns: spec.turns,
            breakdown: {
                toolOutput: 8_000 + spec.turns * 600,
                filesRead: 6_000 + spec.turns * 800,
                conversation: 5_000 + spec.turns * 1_000,
                system: 5_000
            }
        },
        suggestedTitle: spec.title,
        createdAt: BASE_TIMESTAMP_MS
    };

    const logLines: string[] = [];

    if (spec.streamDeltaCount > 0) {
        const streamTurnId = `${spec.chatId}-turn-stream`;
        const streamItemId = `${spec.chatId}-item-stream`;
        let seq = baseSeq;

        const appendEvent = (event: ChatEvent): void => {
            seq += 1;
            timestamp += 45;
            logLines.push(JSON.stringify({ seq, at: timestamp, event }));
        };

        appendEvent({
            type: 'item',
            item: {
                id: streamItemId,
                kind: 'assistant',
                createdAt: timestamp,
                turnId: streamTurnId,
                text: '',
                streaming: true
            }
        });

        const deltaPhrases = [
            'Checking wire compression across ',
            'WebSocket frames and WebRTC pieces. ',
            'Repeated JSON keys shrink sharply ',
            'once permessage-deflate or streaming deflate ',
            'is active on the transport layer. '
        ];
        let fullText = '';

        for (let i = 0; i < spec.streamDeltaCount; i++) {
            const chunk = `${deltaPhrases[i % deltaPhrases.length]!}step=${i + 1}; `;
            fullText += chunk;
            appendEvent({
                type: 'delta',
                itemId: streamItemId,
                text: chunk,
                textLength: fullText.length
            });
        }

        appendEvent({
            type: 'item',
            item: {
                id: streamItemId,
                kind: 'assistant',
                createdAt: timestamp,
                turnId: streamTurnId,
                text: fullText,
                streaming: false
            }
        });

        appendEvent({ type: 'info', info });
    }

    return {
        record: { info, items, seq: baseSeq, resetSeq: 0 },
        logLines
    };
}

function buildInitialProjectContent(chats: readonly SyntheticChatSpec[]): ProjectContent {
    return {
        name: 'synthetic-workspace',
        color: '#7c74ff',
        views: [
            {
                kind: 'canvas',
                id: 'main',
                name: 'Canvas',
                nodes: [
                    ...chats.map((chat, index) => ({
                        id: chat.chatId,
                        kind: 'chat' as const,
                        title: chat.title,
                        x: (index % 3) * 520,
                        y: Math.floor(index / 3) * 560,
                        w: 480,
                        h: 520,
                        provider: 'claude' as const
                    })),
                    { id: 'term-1', kind: 'terminal' as const, title: 'Terminal', x: 0, y: 1140, w: 680, h: 420 },
                    { id: 'file-engine', kind: 'file' as const, title: 'engine.ts', path: 'src/engine.ts', x: 720, y: 1140, w: 560, h: 420 },
                    {
                        id: 'note-arch',
                        kind: 'note' as const,
                        title: 'Wire Budget Notes',
                        x: 1320,
                        y: 1140,
                        w: 420,
                        h: 320,
                        body: [
                            '# Wire Budget Notes',
                            '',
                            '- Measure TCP wire bytes on `/ws` and HTTP routes.',
                            '- Replay both directions through `directChannel`.',
                            '- Keep fixtures deterministic across runs.'
                        ].join('\n')
                    }
                ],
                texts: [{ id: 'text-header', x: 0, y: -64, text: 'Wire Byte Benchmark Workspace', size: 22, bold: true }],
                edges: [
                    { id: 'edge-1', from: 'note-arch', to: 'chat-alpha', role: 'context' },
                    { id: 'edge-2', from: 'file-engine', to: 'chat-beta', role: 'context' }
                ],
                layouts: [
                    {
                        name: 'Default',
                        nodes: Object.fromEntries(
                            chats.map((chat, index) => [chat.chatId, { x: (index % 3) * 520, y: Math.floor(index / 3) * 560, w: 480, h: 520 }])
                        ),
                        texts: { 'text-header': { x: 0, y: -64 } }
                    }
                ]
            },
            { kind: 'file', id: 'view-readme', name: 'README.md', path: 'README.md' }
        ]
    };
}

interface CapturedSession {
    metrics: WebSocketMetrics;
    clientFrames: string[];
    serverFrames: string[];
}

async function runWebSocketSession(
    proxy: TcpCountingProxy,
    secret: string,
    projectId: string,
    folder: string,
    chats: readonly SyntheticChatSpec[]
): Promise<CapturedSession> {
    proxy.reset();

    let socket: WebSocket | null = null;

    for (let attempt = 0; attempt < 50 && socket === null; attempt++) {
        socket = await new Promise<WebSocket | null>((resolve) => {
            const options: Bun.WebSocketOptions = { headers: { authorization: `Bearer ${secret}` } };
            const candidate = new WebSocket(`ws://127.0.0.1:${proxy.port}/ws`, options as unknown as string[]);
            candidate.onopen = () => resolve(candidate);
            candidate.onerror = () => resolve(null);
        });

        if (socket === null) {
            await pause(150);
        }
    }

    if (socket === null) {
        throw new Error(`Daemon WebSocket never opened through proxy port ${proxy.port}`);
    }

    const ws = socket;
    const clientFrames: string[] = [];
    const serverFrames: string[] = [];
    const categories = new Map<string, { framesSent: number; framesReceived: number; sent: number; received: number }>();
    let currentCategory = 'handshake';

    const ensureCategory = (name: string): { framesSent: number; framesReceived: number; sent: number; received: number } => {
        let entry = categories.get(name);

        if (entry === undefined) {
            entry = { framesSent: 0, framesReceived: 0, sent: 0, received: 0 };
            categories.set(name, entry);
        }

        return entry;
    };

    const waiters = new Map<string, { category: string; resolve: (result: unknown) => void; reject: (error: Error) => void }>();
    const outputWaiters: Array<{ marker: string; resolve: () => void }> = [];
    let sessionOutputBuffer = '';
    let nextId = 1;
    let appSentBytes = 0;
    let appReceivedBytes = 0;

    ws.onmessage = (message) => {
        if (typeof message.data !== 'string') {
            return;
        }

        const raw = message.data;
        const bytes = Buffer.byteLength(raw);
        appReceivedBytes += bytes;
        serverFrames.push(raw);

        const frame = JSON.parse(raw) as { id?: string; ok?: boolean; result?: unknown; error?: unknown; type?: string; event?: string; payload?: unknown };

        if (typeof frame.id === 'string') {
            const waiter = waiters.get(frame.id);
            const category = ensureCategory(waiter?.category ?? currentCategory);
            category.framesReceived += 1;
            category.received += bytes;

            if (waiter !== undefined) {
                waiters.delete(frame.id);

                if (frame.ok === true) {
                    waiter.resolve(frame.result);
                } else {
                    waiter.reject(new Error(`Request ${frame.id} failed: ${JSON.stringify(frame.error)}`));
                }
            }

            return;
        }

        const category = ensureCategory(currentCategory);
        category.framesReceived += 1;
        category.received += bytes;

        if (frame.type === 'event' && frame.event === 'session.output' && typeof frame.payload === 'object' && frame.payload !== null) {
            const data = (frame.payload as { data?: unknown }).data;

            if (typeof data === 'string') {
                sessionOutputBuffer += data;

                for (let i = outputWaiters.length - 1; i >= 0; i--) {
                    if (sessionOutputBuffer.includes(outputWaiters[i]!.marker)) {
                        const matched = outputWaiters.splice(i, 1)[0]!;
                        matched.resolve();
                    }
                }
            }
        }
    };

    const waitForOutput = (marker: string): Promise<void> => {
        if (sessionOutputBuffer.includes(marker)) {
            return Promise.resolve();
        }

        return new Promise((resolve, reject) => {
            const timer = setTimeout(() => reject(new Error(`Timed out waiting for terminal marker ${marker}`)), OUTPUT_MARKER_TIMEOUT_MS);
            outputWaiters.push({
                marker,
                resolve: () => {
                    clearTimeout(timer);
                    resolve();
                }
            });
        });
    };

    const request = <T = unknown>(categoryName: string, type: string, payload: unknown): Promise<T> => {
        currentCategory = categoryName;
        const id = String(nextId++);
        const serialized = JSON.stringify({ id, type, payload });
        const bytes = Buffer.byteLength(serialized);
        const category = ensureCategory(categoryName);

        appSentBytes += bytes;
        category.framesSent += 1;
        category.sent += bytes;
        clientFrames.push(serialized);

        return new Promise<T>((resolve, reject) => {
            const timer = setTimeout(() => {
                waiters.delete(id);
                reject(new Error(`Request ${type} timed out after ${REQUEST_TIMEOUT_MS} ms`));
            }, REQUEST_TIMEOUT_MS);

            waiters.set(id, {
                category: categoryName,
                resolve: (result) => {
                    clearTimeout(timer);
                    resolve(result as T);
                },
                reject: (error) => {
                    clearTimeout(timer);
                    reject(error);
                }
            });

            ws.send(serialized);
        });
    };

    await request('handshake', 'server.hello', {});
    await request('handshake', 'endpoint.info', {});
    await request('handshake', 'provider.list', {});

    await request('project', 'project.list', {});
    await request('project', 'project.sidebar', {});
    const opened = await request<{ document: ProjectDocument }>('project', 'project.open', { projectId });
    const { version: _version, rev: initialRev, shared, ...initialContent } = opened.document;
    let currentRev = initialRev;
    let currentContent: ProjectContent = structuredClone(initialContent);

    for (let editIndex = 1; editIndex <= 5; editIndex++) {
        currentContent = {
            ...currentContent,
            views: currentContent.views.map((view) => {
                if (view.kind !== 'canvas') {
                    return view;
                }

                return {
                    ...view,
                    nodes: view.nodes.map((node) => {
                        if (node.id === 'chat-alpha') {
                            return { ...node, x: node.x + 24, y: node.y + 12 };
                        }

                        if (node.id === 'note-arch') {
                            return { ...node, body: `${node.body ?? ''}\n- Edit ${editIndex}: recorded canvas save delta.` };
                        }

                        return node;
                    })
                };
            })
        };

        const saved = await request<{ rev: number }>('project', 'project.save', {
            projectId,
            baseRev: currentRev,
            content: currentContent,
            shared
        });
        currentRev = saved.rev;
    }

    await request('chat', 'chat.list', { omitCommands: true });

    for (const chat of chats) {
        const attached = await request<{ history?: { cursor: string | null }; seq?: number }>('chat', 'chat.attach', {
            chatId: chat.chatId,
            historyLimit: 60,
            create: { provider: 'claude', cwd: folder }
        });

        if (typeof attached.history?.cursor === 'string') {
            await request('chat', 'chat.history', { chatId: chat.chatId, cursor: attached.history.cursor, limit: 60 });
        }

        await request('chat', 'chat.detach', { chatId: chat.chatId });

        // Re-attach from before the logged streaming deltas so the daemon replays real delta events.
        const resumeSince = chat.streamDeltaCount > 0 ? 100 : (attached.seq ?? 0);
        await request('chat', 'chat.attach', { chatId: chat.chatId, historyLimit: 60, since: resumeSince });

        if (chat.streamDeltaCount > 0) {
            await request('chat', 'chat.configure', { chatId: chat.chatId, selection: { model: 'claude-opus-4-6', options: { effort: 'medium' } } });
        }

        await request('chat', 'chat.detach', { chatId: chat.chatId });
    }

    await request('git', 'git.status', { cwd: folder });
    await request('git', 'git.log', { cwd: folder, limit: 50 });
    await request('git', 'git.diff', { cwd: folder, scope: 'commit', commit: 'HEAD' });
    await request('git', 'git.diff', { cwd: folder, scope: 'worktree', path: 'src/engine.ts' });

    await request('fs', 'fs.list', { path: folder, depth: 3 });

    const filesToRead = ['README.md', 'docs/architecture.md', 'src/engine.ts', 'src/protocol.ts', 'src/cache.ts', 'src/components/Panel.tsx'];
    const readResults = new Map<string, { text: string; mtime: number }>();

    for (const relativePath of filesToRead) {
        const readResult = await request<{ kind: string; text?: string; mtime?: number }>('fs', 'fs.read', { path: join(folder, relativePath) });

        if (readResult.kind === 'text' && typeof readResult.text === 'string' && typeof readResult.mtime === 'number') {
            readResults.set(relativePath, { text: readResult.text, mtime: readResult.mtime });
        }
    }

    for (const relativePath of ['src/engine.ts', 'docs/architecture.md']) {
        const previous = readResults.get(relativePath);

        if (previous === undefined) {
            throw new Error(`Expected text read result for ${relativePath}`);
        }

        const updatedText = `${previous.text}\n// Benchmark write marker for ${relativePath}\n`;
        await request('fs', 'fs.write', {
            path: join(folder, relativePath),
            text: updatedText,
            expectedMtime: previous.mtime
        });
    }

    await request('processes', 'processes.subscribe', { scope: 'ruimte', sort: 'cpu' });
    await request('processes', 'processes.listAlerts', {});
    await request('processes', 'processes.unsubscribe', {});

    await request('session', 'session.create', { sessionId: 'term-1', cwd: folder, cols: 120, rows: 40, shell: '/bin/sh' });
    await request('session', 'session.attach', { sessionId: 'term-1', cols: 120, rows: 40 });

    const burstCommands = [
        { command: 'git log --stat -n 12 | cat; printf "__BURST_1__\\n"', marker: '__BURST_1__' },
        { command: 'cat src/engine.ts src/protocol.ts; printf "__BURST_2__\\n"', marker: '__BURST_2__' }
    ];

    for (const step of burstCommands) {
        const done = waitForOutput(step.marker);
        await request('session', 'session.write', { sessionId: 'term-1', data: `${step.command}\r` });
        await done;
    }

    // Small interactive keystrokes exercise tiny client->server writes and echo frames.
    const interactiveDone = waitForOutput('__ECHO_DONE__');
    const interactiveLine = 'printf "__ECHO_DONE__\\n"';

    for (let i = 0; i < interactiveLine.length; i += 2) {
        await request('session', 'session.write', { sessionId: 'term-1', data: interactiveLine.slice(i, i + 2) });
        await pause(10);
    }

    await request('session', 'session.write', { sessionId: 'term-1', data: '\r' });
    await interactiveDone;

    await request('session', 'session.detach', { sessionId: 'term-1' });
    await request('session', 'session.attach', { sessionId: 'term-1', cols: 120, rows: 40 });
    await request('session', 'session.kill', { sessionId: 'term-1' });

    const closed = new Promise<void>((resolve) => {
        ws.onclose = () => resolve();
    });
    ws.close();
    await closed;
    await proxy.waitIdle();

    const wireBytes = proxy.snapshot();
    const appBytes = directionTotal(appSentBytes, appReceivedBytes);
    const upgradeHeader = proxy.firstServerHeader();
    const perMessageDeflateNegotiated = /^sec-websocket-extensions:.*permessage-deflate/im.test(upgradeHeader);
    const categoryOutput: Record<string, CategoryStats> = {};

    for (const [name, stats] of categories.entries()) {
        categoryOutput[name] = {
            framesSent: stats.framesSent,
            framesReceived: stats.framesReceived,
            appBytes: directionTotal(stats.sent, stats.received)
        };
    }

    return {
        metrics: {
            framesSent: clientFrames.length,
            framesReceived: serverFrames.length,
            perMessageDeflateNegotiated,
            appBytes,
            wireBytes,
            wireRatio: roundRatio(wireBytes.total, appBytes.total),
            categories: categoryOutput
        },
        clientFrames,
        serverFrames
    };
}

interface PairedRawChannel {
    readonly left: RawDataChannel;
    readonly right: RawDataChannel;
    leftWireBytes(): number;
    rightWireBytes(): number;
}

function createPairedRawChannels(): PairedRawChannel {
    let leftBytes = 0;
    let rightBytes = 0;

    const makeEnd = (
        onSend: (data: string | Uint8Array) => void
    ): { raw: RawDataChannel; deliver: (data: string | Uint8Array) => void; endClose: () => void } => {
        let state: RawDataChannel['readyState'] = 'open';
        const messageListeners: Array<(data: string | Uint8Array) => void> = [];
        const stateListeners: Array<(nextState: RawDataChannel['readyState']) => void> = [];
        const lowListeners: Array<() => void> = [];

        const raw: RawDataChannel = {
            label: 'ruimte',
            get readyState() {
                return state;
            },
            bufferedAmount: 0,
            bufferedAmountLowThreshold: 0,
            send(data) {
                if (state !== 'open') {
                    throw new Error('DataChannel is closed');
                }

                onSend(data);
            },
            close() {
                if (state === 'closed') {
                    return;
                }

                state = 'closed';

                for (const listener of stateListeners) {
                    listener('closed');
                }
            },
            onMessage(listener) {
                messageListeners.push(listener);
            },
            onState(listener) {
                stateListeners.push(listener);
            },
            onBufferedAmountLow(listener) {
                lowListeners.push(listener);
            }
        };

        return {
            raw,
            deliver(data) {
                if (state !== 'open') {
                    return;
                }

                for (const listener of messageListeners) {
                    listener(data);
                }
            },
            endClose() {
                raw.close();
            }
        };
    };

    let rightEnd!: { raw: RawDataChannel; deliver: (data: string | Uint8Array) => void; endClose: () => void };
    const leftEnd = makeEnd((data) => {
        leftBytes += typeof data === 'string' ? Buffer.byteLength(data) : data.byteLength;
        queueMicrotask(() => rightEnd.deliver(data));
    });
    rightEnd = makeEnd((data) => {
        rightBytes += typeof data === 'string' ? Buffer.byteLength(data) : data.byteLength;
        queueMicrotask(() => leftEnd.deliver(data));
    });

    return {
        left: leftEnd.raw,
        right: rightEnd.raw,
        leftWireBytes: () => leftBytes,
        rightWireBytes: () => rightBytes
    };
}

async function waitForCount(count: () => number, expected: number, label: string): Promise<void> {
    const deadline = Date.now() + REQUEST_TIMEOUT_MS;

    while (count() < expected) {
        if (Date.now() > deadline) {
            throw new Error(`Timed out waiting for ${label} (${count()}/${expected})`);
        }

        await pause(2);
    }
}

/*
 * Probes whether `directChannel` accepts deflated frames on its receive path. When bidirectional
 * deflate lands, client->server replay automatically measures compressed sends as well.
 */
async function supportsInboundDeflate(): Promise<boolean> {
    const pair = createPairedRawChannels();
    const serverChannel = directChannel(pair.right);
    serverChannel.deflate();
    let delivered: string | null = null;
    serverChannel.receiveWith((frame) => {
        delivered = frame;
    }, Number.MAX_SAFE_INTEGER);

    const payload = '{"probe":"inbound-deflate"}';
    const deflated = deflateRawSync(payload);

    for (const piece of splitDeflatedFrame(deflated)) {
        pair.left.send(piece);
    }

    await pause(20);
    serverChannel.close(1000, 'probe-done');

    return delivered === payload;
}

function buildSyntheticStreamingDeltas(count: number): string[] {
    const tokens = [
        'We ',
        'can ',
        'enable ',
        '`perMessageDeflate` ',
        'on ',
        'the ',
        'WebSocket ',
        'server ',
        'so ',
        'JSON ',
        'frames ',
        'compress ',
        'cleanly ',
        'on ',
        'the ',
        'wire. '
    ];
    const frames: string[] = [];
    let accumulated = 0;

    for (let i = 0; i < count; i++) {
        const text = tokens[i % tokens.length]!;
        accumulated += text.length;
        frames.push(
            JSON.stringify({
                type: 'event',
                event: 'chat.event',
                payload: {
                    chatId: 'chat-alpha',
                    seq: 500 + i,
                    event: {
                        type: 'delta',
                        itemId: 'item-stream-bench',
                        text,
                        textLength: accumulated
                    }
                }
            })
        );
    }

    return frames;
}

async function replayThroughDirectChannel(frames: readonly string[], enableDeflate: boolean): Promise<{ appBytes: number; wireBytes: number }> {
    const pair = createPairedRawChannels();
    const sender = directChannel(pair.left);

    if (enableDeflate) {
        sender.deflate();
    }

    const textAssembler = new FrameAssembler();
    const deflatedAssembler = new DeflatedFrameAssembler();
    const received: string[] = [];

    pair.right.onMessage((data) => {
        let frame: string | null = null;

        if (typeof data !== 'string' && isDeflatedPiece(data)) {
            const assembled = deflatedAssembler.push(data, Number.MAX_SAFE_INTEGER);

            if (assembled.kind === 'frame') {
                frame = inflateRawSync(assembled.frame).toString('utf8');
            }
        } else {
            const piece = typeof data === 'string' ? data : new TextDecoder().decode(data);
            const assembled = textAssembler.push(piece, Number.MAX_SAFE_INTEGER);
            frame = assembled.kind === 'frame' ? assembled.frame : null;
        }

        if (frame !== null) {
            received.push(frame);
        }
    });

    let appBytes = 0;

    for (const frame of frames) {
        appBytes += Buffer.byteLength(frame);
        const accepted = sender.send(frame);

        if (accepted === 0) {
            throw new Error('directChannel refused a frame during replay');
        }
    }

    await waitForCount(() => received.length, frames.length, 'directChannel server->client replay');

    for (let i = 0; i < frames.length; i++) {
        if (received[i] !== frames[i]) {
            throw new Error(`directChannel frame mismatch at index ${i}`);
        }
    }

    const wireBytes = pair.leftWireBytes();
    sender.close(1000, 'replay-done');

    return { appBytes, wireBytes };
}

async function replayClientToServerDirectChannel(frames: readonly string[], bidirectionalDeflate: boolean): Promise<{ appBytes: number; wireBytes: number }> {
    const pair = createPairedRawChannels();
    const clientChannel = directChannel(pair.left);
    const serverChannel = directChannel(pair.right);

    serverChannel.deflate();

    if (bidirectionalDeflate) {
        clientChannel.deflate();
    }

    const received: string[] = [];
    serverChannel.receiveWith((frame) => {
        received.push(frame);
    }, Number.MAX_SAFE_INTEGER);

    let appBytes = 0;

    for (const frame of frames) {
        appBytes += Buffer.byteLength(frame);
        const accepted = clientChannel.send(frame);

        if (accepted === 0) {
            throw new Error('directChannel refused a client->server frame during replay');
        }
    }

    await waitForCount(() => received.length, frames.length, 'directChannel client->server replay');

    for (let i = 0; i < frames.length; i++) {
        if (received[i] !== frames[i]) {
            throw new Error(`directChannel client->server frame mismatch at index ${i}`);
        }
    }

    const wireBytes = pair.leftWireBytes();
    clientChannel.close(1000, 'replay-done');
    serverChannel.close(1000, 'replay-done');

    return { appBytes, wireBytes };
}

async function measureDirectChannel(clientFrames: readonly string[], serverFrames: readonly string[]): Promise<DirectChannelMetrics> {
    const bidirectionalDeflateSupported = await supportsInboundDeflate();
    const serverToClient = await replayThroughDirectChannel(serverFrames, true);
    const clientToServer = await replayClientToServerDirectChannel(clientFrames, bidirectionalDeflateSupported);

    const deltaFrames = buildSyntheticStreamingDeltas(80);
    const deltaReplay = await replayThroughDirectChannel(deltaFrames, true);

    const appBytes = directionTotal(clientToServer.appBytes, serverToClient.appBytes);
    const wireBytes = directionTotal(clientToServer.wireBytes, serverToClient.wireBytes);

    return {
        framesSent: clientFrames.length,
        framesReceived: serverFrames.length,
        bidirectionalDeflateSupported,
        appBytes,
        wireBytes,
        wireRatio: roundRatio(wireBytes.total, appBytes.total),
        streamingDeltas: {
            frames: deltaFrames.length,
            appBytes: deltaReplay.appBytes,
            wireBytes: deltaReplay.wireBytes,
            wireRatio: roundRatio(deltaReplay.wireBytes, deltaReplay.appBytes)
        }
    };
}

function decodeBody(body: Buffer, contentEncoding: string): Buffer {
    const encoding = contentEncoding.toLowerCase();

    if (encoding === 'br') {
        return brotliDecompressSync(body);
    }

    if (encoding === 'gzip') {
        return gunzipSync(body);
    }

    if (encoding === 'deflate') {
        return inflateSync(body);
    }

    return body;
}

async function measureHttpRoute(proxy: TcpCountingProxy, name: string, path: string, secret: string | null): Promise<HttpRouteMetric> {
    proxy.reset();

    const headers: Record<string, string> = {
        'accept-encoding': 'gzip, deflate, br',
        connection: 'close'
    };

    if (secret !== null) {
        headers.authorization = `Bearer ${secret}`;
    }

    const response = await new Promise<{ status: number; contentType: string; contentEncoding: string; body: Buffer }>((resolve, reject) => {
        const req = http.request(
            {
                host: '127.0.0.1',
                port: proxy.port,
                path,
                method: 'GET',
                headers
            },
            (res) => {
                const chunks: Buffer[] = [];
                res.on('data', (chunk: Buffer) => chunks.push(chunk));
                res.on('end', () => {
                    resolve({
                        status: res.statusCode ?? 0,
                        contentType: String(res.headers['content-type'] ?? ''),
                        contentEncoding: String(res.headers['content-encoding'] ?? 'identity'),
                        body: Buffer.concat(chunks)
                    });
                });
                res.on('error', reject);
            }
        );

        req.on('error', reject);
        req.end();
    });

    await proxy.waitIdle();

    if (response.status !== 200) {
        throw new Error(`HTTP route ${name} (${path}) returned status ${response.status}`);
    }

    const wireBytes = proxy.snapshot();
    const rawBodyBytes = decodeBody(response.body, response.contentEncoding).byteLength;

    return {
        name,
        path,
        status: response.status,
        contentType: response.contentType,
        contentEncoding: response.contentEncoding,
        rawBodyBytes,
        wireBytes
    };
}

async function measureHttpRoutes(proxy: TcpCountingProxy, secret: string, projectId: string, folder: string): Promise<HttpMetrics> {
    const specs: ReadonlyArray<{ name: string; path: string; auth: boolean }> = [
        { name: 'GET /fs/file (text)', path: `${FS_FILE_PATH}?path=${encodeURIComponent(join(folder, 'logs', 'trace.txt'))}`, auth: true },
        { name: 'GET /fs/file (svg)', path: `${FS_FILE_PATH}?path=${encodeURIComponent(join(folder, 'assets', 'topology.svg'))}`, auth: true },
        { name: 'GET /fs/file (png)', path: `${FS_FILE_PATH}?path=${encodeURIComponent(join(folder, 'assets', 'preview.png'))}`, auth: true },
        { name: 'GET /projects/<id>/icon (svg)', path: `${PROJECTS_PATH}/${encodeURIComponent(projectId)}/icon?v=1`, auth: true },
        { name: 'GET /machine/status', path: MACHINE_STATUS_PATH, auth: true },
        { name: 'GET /health', path: MACHINE_HEALTH_PATH, auth: false }
    ];

    const routes: HttpRouteMetric[] = [];

    for (const spec of specs) {
        routes.push(await measureHttpRoute(proxy, spec.name, spec.path, spec.auth ? secret : null));
    }

    const rawBodyBytes = routes.reduce((sum, route) => sum + route.rawBodyBytes, 0);
    const wireSent = routes.reduce((sum, route) => sum + route.wireBytes.sent, 0);
    const wireReceived = routes.reduce((sum, route) => sum + route.wireBytes.received, 0);

    return {
        routes,
        rawBodyBytes,
        wireBytes: directionTotal(wireSent, wireReceived)
    };
}

function padRight(text: string, width: number): string {
    return text.length >= width ? text : `${text}${' '.repeat(width - text.length)}`;
}

function padLeft(text: string, width: number): string {
    return text.length >= width ? text : `${' '.repeat(width - text.length)}${text}`;
}

function printSummaryTable(report: BenchmarkReport): void {
    const ws = report.websocket;
    const dc = report.directChannel;
    const httpMetrics = report.http;
    const combined = report.combined;

    const lines: string[] = [
        '',
        `Ruimte Wire Byte Benchmark (${report.durationMs} ms)`,
        '====================================================================================================',
        `${padRight('Transport', 34)} ${padLeft('Sent', 12)} ${padLeft('Received', 12)} ${padLeft('Total', 12)} ${padLeft('App Total', 12)} ${padLeft('Delta', 10)}`,
        '----------------------------------------------------------------------------------------------------',
        `${padRight(`WebSocket /ws (deflate=${ws.perMessageDeflateNegotiated ? 'on' : 'off'})`, 34)} ${padLeft(formatBytes(ws.wireBytes.sent), 12)} ${padLeft(formatBytes(ws.wireBytes.received), 12)} ${padLeft(formatBytes(ws.wireBytes.total), 12)} ${padLeft(formatBytes(ws.appBytes.total), 12)} ${padLeft(formatPercent(ws.wireBytes.total, ws.appBytes.total), 10)}`,
        `${padRight(`DirectChannel (bidir=${dc.bidirectionalDeflateSupported ? 'on' : 'off'})`, 34)} ${padLeft(formatBytes(dc.wireBytes.sent), 12)} ${padLeft(formatBytes(dc.wireBytes.received), 12)} ${padLeft(formatBytes(dc.wireBytes.total), 12)} ${padLeft(formatBytes(dc.appBytes.total), 12)} ${padLeft(formatPercent(dc.wireBytes.total, dc.appBytes.total), 10)}`,
        `${padRight('HTTP routes (TCP wire)', 34)} ${padLeft(formatBytes(httpMetrics.wireBytes.sent), 12)} ${padLeft(formatBytes(httpMetrics.wireBytes.received), 12)} ${padLeft(formatBytes(httpMetrics.wireBytes.total), 12)} ${padLeft(formatBytes(httpMetrics.rawBodyBytes), 12)} ${padLeft(formatPercent(httpMetrics.wireBytes.received, httpMetrics.rawBodyBytes), 10)}`,
        '----------------------------------------------------------------------------------------------------',
        `${padRight('COMBINED TOTAL', 34)} ${padLeft(formatBytes(combined.wireBytes.sent), 12)} ${padLeft(formatBytes(combined.wireBytes.received), 12)} ${padLeft(formatBytes(combined.wireBytes.total), 12)} ${padLeft(formatBytes(combined.appBytes.total), 12)} ${padLeft(formatPercent(combined.wireBytes.total, combined.appBytes.total), 10)}`,
        '====================================================================================================',
        '',
        'WebSocket App Breakdown by Category:',
        `${padRight('Category', 20)} ${padLeft('Sent Fr', 9)} ${padLeft('Recv Fr', 9)} ${padLeft('App Sent', 12)} ${padLeft('App Recv', 12)} ${padLeft('App Total', 12)}`
    ];

    for (const [name, stats] of Object.entries(ws.categories)) {
        lines.push(
            `${padRight(name, 20)} ${padLeft(String(stats.framesSent), 9)} ${padLeft(String(stats.framesReceived), 9)} ${padLeft(formatBytes(stats.appBytes.sent), 12)} ${padLeft(formatBytes(stats.appBytes.received), 12)} ${padLeft(formatBytes(stats.appBytes.total), 12)}`
        );
    }

    lines.push(
        '',
        `DirectChannel Streaming Delta Burst (${dc.streamingDeltas.frames} frames): app=${formatBytes(dc.streamingDeltas.appBytes)}, wire=${formatBytes(dc.streamingDeltas.wireBytes)} (${formatPercent(dc.streamingDeltas.wireBytes, dc.streamingDeltas.appBytes)})`,
        '',
        'HTTP Routes Detail (Accept-Encoding: gzip, deflate, br):',
        `${padRight('Route', 32)} ${padLeft('Enc', 10)} ${padLeft('Raw Body', 12)} ${padLeft('Wire Sent', 12)} ${padLeft('Wire Recv', 12)} ${padLeft('Wire Total', 12)}`
    );

    for (const route of httpMetrics.routes) {
        lines.push(
            `${padRight(route.name, 32)} ${padLeft(route.contentEncoding, 10)} ${padLeft(formatBytes(route.rawBodyBytes), 12)} ${padLeft(formatBytes(route.wireBytes.sent), 12)} ${padLeft(formatBytes(route.wireBytes.received), 12)} ${padLeft(formatBytes(route.wireBytes.total), 12)}`
        );
    }

    lines.push('');
    console.error(lines.join('\n'));
}

async function runBenchmark(): Promise<BenchmarkReport> {
    const startedAt = performance.now();
    const root = await mkdtemp(join(tmpdir(), 'ruimte-wire-bytes-'));
    const home = join(root, 'home');
    const userHome = join(root, 'user');
    const folder = join(root, 'repo');

    await mkdir(join(home, 'chats'), { recursive: true });
    await mkdir(userHome, { recursive: true });
    await createSyntheticRepo(folder);

    for (const chat of SYNTHETIC_CHATS) {
        const built = buildSyntheticChat(chat, folder);
        await writeFile(join(home, 'chats', `${chat.chatId}.json`), JSON.stringify(built.record));

        if (built.logLines.length > 0) {
            await writeFile(join(home, 'chats', `${chat.chatId}.log`), `${built.logLines.join('\n')}\n`);
        }
    }

    const store = new ProjectStore(home, projectLinks(), projectOverlays(home));
    const opened = await store.openProject({ folder });
    const content = buildInitialProjectContent(SYNTHETIC_CHATS);
    await store.save(opened.summary.projectId, opened.document.rev, content);
    store.release(opened.summary.projectId);

    const daemonPort = await allocateFreePort();
    const proxy = await startTcpProxy(daemonPort);
    const daemon = Bun.spawn(
        [
            process.execPath,
            '--conditions=source',
            'src/main.ts',
            '--port',
            String(daemonPort),
            '--no-broker',
            '--no-lan',
            '--no-hooks',
            '--no-price-fetch',
            '--no-model-fetch',
            '--no-stun',
            '--label',
            'bench-machine'
        ],
        {
            cwd: join(import.meta.dir, '..'),
            env: {
                RUIMTE_HOME: home,
                HOME: userHome,
                PATH: `${dirname(process.execPath)}:/usr/bin:/bin`,
                TZ: 'UTC'
            },
            stdout: 'ignore',
            stderr: 'inherit'
        }
    );

    try {
        let secret: string | null = null;

        for (let attempt = 0; attempt < 100 && secret === null; attempt++) {
            await pause(100);
            secret = await readLocalSecret(home);
        }

        if (secret === null) {
            throw new Error(`Daemon did not write local.key under ${home}`);
        }

        const wsResult = await runWebSocketSession(proxy, secret, opened.summary.projectId, folder, SYNTHETIC_CHATS);
        const directResult = await measureDirectChannel(wsResult.clientFrames, wsResult.serverFrames);
        const httpResult = await measureHttpRoutes(proxy, secret, opened.summary.projectId, folder);

        const combinedApp = directionTotal(
            wsResult.metrics.appBytes.sent + directResult.appBytes.sent,
            wsResult.metrics.appBytes.received + directResult.appBytes.received + httpResult.rawBodyBytes
        );
        const combinedWire = directionTotal(
            wsResult.metrics.wireBytes.sent + directResult.wireBytes.sent + httpResult.wireBytes.sent,
            wsResult.metrics.wireBytes.received + directResult.wireBytes.received + httpResult.wireBytes.received
        );

        return {
            durationMs: Math.round(performance.now() - startedAt),
            websocket: wsResult.metrics,
            directChannel: directResult,
            http: httpResult,
            combined: {
                appBytes: combinedApp,
                wireBytes: combinedWire,
                wireRatio: roundRatio(combinedWire.total, combinedApp.total)
            }
        };
    } finally {
        await proxy.close();
        daemon.kill();
        await daemon.exited;
        await rm(root, { recursive: true, force: true });
    }
}

const report = await runBenchmark();
printSummaryTable(report);
console.log(JSON.stringify(report, null, 2));
process.exit(0);
