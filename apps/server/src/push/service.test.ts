import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { createDecipheriv, createPublicKey, diffieHellman, generateKeyPairSync, hkdfSync } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Clock } from '@adecore/agents/coordination';
import { ManualClock } from '@adecore/agents/testing';
import {
    scheduledWakeupId,
    type AgentRequest,
    type AgentStatus,
    type ChatBackgroundTask,
    type ChatRequestSummary,
    type ChatTurnLimit,
    type ProcessAlert,
    type PushSubscribePayload,
    type ServerFrame
} from '@ruimte/contracts';
import {
    PUSH_HKDF_SALT,
    PUSH_MAX_AGE_MS,
    PUSH_MAX_CLOCK_SKEW_MS,
    pushEncryptionInfo,
    pushMessage,
    pushRoutingMessage,
    type PushAlertContent,
    type PushEnvelope
} from '@ruimte/pulsar';
import { verifySignature } from '@ruimte/pulsar/verify-node';
import { AuthStore } from '../auth/auth-store.ts';
import { generateKeyPair, signMessage } from '../auth/keys.ts';
import { admitClient } from '../auth/test-admit.ts';
import { Dispatcher } from '../dispatcher.ts';
import { pushArea } from '../handlers/push.ts';
import { makeHarness } from '../sessions/test-helpers.ts';
import { PushService } from './service.ts';
import { SnoozeStore } from './snoozes.ts';

const machine = generateKeyPair();
const recipient = generateKeyPairSync('x25519');
const subscription: PushSubscribePayload = {
    handle: 'h'.repeat(43),
    publicKey: recipient.publicKey.export({ format: 'jwk' }).x!,
    follow: ['node'],
    approvals: true,
    activities: false
};
const NOW = 1_900_000_000_000;
let home: string;
let auth: AuthStore;
let sessionId: string;
let pushes: PushEnvelope[];
let service: PushService;

function decrypt(push: PushEnvelope): unknown {
    if (push.pushType === 'liveactivity') {
        throw new Error('Expected alert');
    }
    const shared = diffieHellman({
        privateKey: recipient.privateKey,
        publicKey: createPublicKey({ key: { kty: 'OKP', crv: 'X25519', x: push.ephemeralKey }, format: 'jwk' })
    });
    const key = Buffer.from(hkdfSync('sha256', shared, Buffer.from(PUSH_HKDF_SALT), Buffer.from(pushEncryptionInfo(push.machineId, push.handle)), 32));
    const encrypted = Buffer.from(push.ciphertext, 'base64url');
    const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(push.nonce, 'base64url'));
    decipher.setAAD(Buffer.from(pushRoutingMessage(push)), { plaintextLength: encrypted.length - 16 });
    decipher.setAuthTag(encrypted.subarray(-16));
    return JSON.parse(Buffer.concat([decipher.update(encrypted.subarray(0, -16)), decipher.final()]).toString());
}

beforeEach(async () => {
    home = await mkdtemp(join(tmpdir(), 'ruimte-push-'));
    auth = new AuthStore(home, () => NOW);
    sessionId = await admitClient(auth, generateKeyPair().publicKey, 'Phone');
    await auth.setPush(sessionId, subscription);
    pushes = [];

    // Nothing here waits for a timer. On the real clock, the retry of an alert would go out in a later test once the file takes long enough.
    const clock = new ManualClock();

    service = new PushService({
        auth,
        identity: { id: 'machine', sign: (text) => signMessage(machine.privateKey, text) },
        now: () => NOW,
        clock,
        schedule: (delayMs, run) => {
            const timer = clock.setTimeout(run, delayMs);

            return () => clock.clearTimeout(timer);
        },
        send: async (push) => {
            pushes.push(push);
            return 204;
        },
        onError: (error) => {
            throw error;
        }
    });
});

afterEach(async () => {
    await service.settled();
    await rm(home, { recursive: true, force: true });
});

function approvalFrame(
    chatId: string,
    requestId: string,
    options: { toolName?: string; description?: string; reason?: string; decision?: 'pending' | 'allow' } = {}
): Parameters<PushService['consume']>[0] {
    return {
        event: 'chat.event',
        payload: {
            chatId,
            event: {
                type: 'item',
                item: {
                    id: requestId,
                    createdAt: NOW,
                    turnId: null,
                    kind: 'approval',
                    requestId,
                    toolUseId: null,
                    toolName: options.toolName ?? 'Bash',
                    input: {},
                    description: options.description ?? 'Run test',
                    ...(options.reason === undefined ? {} : { reason: options.reason }),
                    canAllowAlways: false,
                    decision: options.decision ?? 'pending'
                }
            }
        }
    };
}

function status(value: AgentStatus, nodeId = 'node', destination = service, requests?: AgentRequest[]): void {
    return destination.consume({
        event: 'session.status',
        payload: {
            sessionId: nodeId,
            agent: {
                kind: 'codex',
                agentSessionId: 'cli',
                transcriptPath: null,
                status: value,
                suggestedTitle: 'Secret project',
                ...(requests ? { requests } : {}),
                live: true,
                updatedAt: NOW
            }
        }
    });
}

function shellRequest(command: string): AgentRequest {
    return { id: command, source: '', kind: 'approval', toolName: 'Bash', title: null, text: command, createdAt: NOW };
}

function chatInfo(value: AgentStatus, requests?: ChatRequestSummary[], background?: ChatBackgroundTask[]): Parameters<PushService['consume']>[0] {
    return {
        event: 'chat.event',
        payload: {
            chatId: 'node',
            event: {
                type: 'info',
                info: {
                    chatId: 'node',
                    provider: 'claude',
                    cwd: home,
                    agentSessionId: 'cli',
                    model: null,
                    selection: { model: 'default', options: {} },
                    runtimeMode: 'supervised',
                    status: value,
                    running: true,
                    activeTurnId: 'turn',
                    slashCommands: [],
                    usage: { contextTokens: 0, contextWindow: null, costUsd: 0, turns: 0 },
                    ...(requests ? { requests } : {}),
                    ...(background ? { background } : {}),
                    createdAt: NOW
                }
            }
        }
    };
}

function alertBodies(): unknown[] {
    return pushes.filter((push) => push.pushType === 'alert').map((push) => (decrypt(push) as { body: string }).body);
}

describe('offline push delivery', () => {
    // A terminal on conversation activities is covered by the foreground test below.
    for (const [target, activityScope] of [
        ['terminal', 'machine'],
        ['chat', undefined]
    ] as const) {
        test(`${target} completion updates ${activityScope ?? 'conversation'} activities without an alert and leaves the node unread`, async () => {
            await auth.setPush(sessionId, { ...subscription, activities: true, activityScope });
            for (const phase of ['running', 'idle'] as const) {
                if (target === 'terminal') {
                    status(phase);
                } else {
                    service.consume({
                        event: 'chat.event',
                        payload: {
                            chatId: 'node',
                            event: {
                                type: 'info',
                                info: {
                                    chatId: 'node',
                                    provider: 'codex',
                                    cwd: home,
                                    agentSessionId: 'cli',
                                    model: null,
                                    selection: { model: 'default', options: {} },
                                    runtimeMode: 'supervised',
                                    status: phase,
                                    running: true,
                                    activeTurnId: phase === 'running' ? 'turn' : null,
                                    slashCommands: [],
                                    usage: { contextTokens: 0, contextWindow: null, costUsd: 0, turns: 0 },
                                    createdAt: NOW
                                }
                            }
                        }
                    });
                }
                await service.settled();
            }
            expect(pushes.map((push) => push.pushType)).toEqual(['liveactivity', 'liveactivity']);
            expect(pushes.filter((push) => push.pushType === 'liveactivity').map((push) => push.activity.phase)).toEqual(['running', 'done']);
            expect(service.attention.snapshot()).toMatchObject([{ nodeId: 'node', readThrough: 0 }]);
        });
    }

    test('subscribed attention is signed and decrypts, with no plaintext title/node/body', async () => {
        status('running');
        status('needs-you');
        await service.settled();
        expect(pushes.length).toBe(1);
        const push = pushes[0]!;
        expect(verifySignature(machine.publicKey, pushMessage(push), push.signature)).toBe(true);
        expect(JSON.stringify(push)).not.toContain('Secret project');
        expect(decrypt(push)).toMatchObject({ kind: 'attention', target: 'terminal', nodeId: 'node', title: 'Secret project' });
        expect(() => decrypt({ ...push, handle: 'z'.repeat(43) })).toThrow();
        expect(() => decrypt({ ...push, collapseId: 'z'.repeat(43) })).toThrow();
    });

    test('the same node id on another machine gets a different collapse id', async () => {
        status('running');
        status('needs-you');
        await service.settled();
        const other = new PushService({
            auth,
            identity: { id: 'other-machine', sign: (text) => signMessage(machine.privateKey, text) },
            now: () => NOW,
            send: async (push) => {
                pushes.push(push);
                return 204;
            }
        });
        status('running', 'node', other);
        status('needs-you', 'node', other);
        await other.settled();
        expect(pushes.length).toBe(2);
        expect(pushes[0]!.collapseId).not.toBe(pushes[1]!.collapseId);
    });

    test('only followed nodes notify, repeated status and initial idle do not', async () => {
        status('idle');
        status('running', 'unfollowed');
        status('needs-you', 'unfollowed');
        status('running');
        status('needs-you');
        status('needs-you');
        await service.settled();
        expect(pushes.length).toBe(1);
    });

    test('two connections of one paired key suppress delivery until both close', async () => {
        const first = service.connected(sessionId);
        const second = service.connected(sessionId);
        first();
        status('running');
        status('needs-you');
        await service.settled();
        expect(pushes).toEqual([]);
        second();
        status('running');
        status('needs-you');
        await service.settled();
        expect(pushes.length).toBe(1);
    });

    test('revocation removes persisted subscriptions and wins over queued notifications', async () => {
        status('running');
        status('needs-you');
        await auth.revoke(sessionId);
        await service.settled();
        expect(pushes).toEqual([]);
        expect(await new AuthStore(home).pushSubscriptions()).toEqual([]);
    });

    test('a concurrent subscription save cannot resurrect a revoked key on disk', async () => {
        await Promise.all([auth.setPush(sessionId, { ...subscription, follow: ['other'] }), auth.revoke(sessionId)]);
        const restarted = new AuthStore(home);
        expect(await restarted.pushSubscriptions()).toEqual([]);
        expect(await restarted.list(null)).toEqual([]);
    });

    test('subscriptions survive restarts and cannot be assigned to the local secret or a client the machine does not know', async () => {
        expect(await new AuthStore(home).pushSubscriptions()).toEqual([{ sessionId, subscription }]);
        const dispatcher = new Dispatcher();
        pushArea({ auth, push: {} as PushService, changed: () => undefined }).handlers?.(dispatcher);
        for (const owner of [null, 'missing']) {
            const replies: ServerFrame[] = [];
            await dispatcher.handle(
                { id: 'client', access: { reachability: 'loopback', sessionId: owner }, send: (frame) => replies.push(frame) },
                JSON.stringify({ id: 'push', type: 'push.subscribe', payload: subscription })
            );
            expect(replies[0]).toMatchObject({ ok: false, error: { code: 'unauthorized' } });
        }
        expect(await readFile(join(home, 'auth.json'), 'utf8')).toContain(subscription.publicKey);
    });

    test('a chat approval notifies once per request even outside followed nodes and carries its choices', async () => {
        service.consume(approvalFrame('other', 'request'));
        service.consume(approvalFrame('other', 'request'));
        await service.settled();
        expect(pushes.length).toBe(1);
        expect(decrypt(pushes[0]!)).toMatchObject({ kind: 'approval', target: 'chat', nodeId: 'other', requestId: 'request', body: 'Bash: Run test' });
        await auth.setPush(sessionId, { ...subscription, approvals: false });
        service.consume(approvalFrame('other', 'second'));
        await service.settled();
        expect(pushes.length).toBe(1);
    });

    test('an approval goes by the title the project gives its node before any status named it', async () => {
        service = new PushService({
            auth,
            identity: { id: 'machine', sign: (text) => signMessage(machine.privateKey, text) },
            now: () => NOW,
            send: async (push) => {
                pushes.push(push);
                return 204;
            },
            titleFor: (nodeId) => (nodeId === 'reviewer' ? 'Reviewer in Lead' : null)
        });
        service.consume(approvalFrame('reviewer', 'request'));
        service.consume(approvalFrame('other', 'request'));
        await service.settled();

        expect(pushes.map((push) => (decrypt(push) as { title: string }).title)).toEqual(['Reviewer in Lead', 'Agent needs permission']);
    });

    test('a long approval is cut between two characters, so the phone still reads its choices', async () => {
        // After "Bash: " the emoji takes the 500th and 501st unit.
        const description = `${'x'.repeat(493)}😀 and more`;
        service.consume(approvalFrame('other', 'long', { description }));
        await service.settled();
        expect(decrypt(pushes[0]!)).toMatchObject({ kind: 'approval', body: `Bash: ${'x'.repeat(493)}` });
    });

    test('an approval says why it asks, also under a long description, since a person may allow it from the lock screen', async () => {
        const reason = 'linked/a.md leads to /elsewhere/a.md, which lies outside the working directories';
        service.consume(approvalFrame('other', 'short', { toolName: 'Edit', description: 'linked/a.md', reason }));
        service.consume(approvalFrame('other', 'long', { description: 'x'.repeat(600), reason }));
        await service.settled();

        const [short, long] = pushes.map((push) => (decrypt(push) as { body: string }).body);
        expect(short).toBe(`Edit: linked/a.md\n${reason}`);
        expect(long).toHaveLength(500);
        expect(long).toEndWith(`x\n${reason}`);
    });

    test('the wait an approval causes never takes the place of the card, unless the phone gets no cards', async () => {
        const alerts = (): unknown[] => pushes.filter((push) => push.pushType === 'alert').map(decrypt);
        service.consume(approvalFrame('node', 'request'));
        service.consume(chatInfo('needs-you'));
        await service.settled();
        expect(alerts()).toMatchObject([{ kind: 'approval', requestId: 'request' }]);

        await auth.setPush(sessionId, { ...subscription, approvals: false });
        service.consume(chatInfo('running'));
        service.consume(chatInfo('needs-you'));
        await service.settled();
        expect(alerts()).toMatchObject([{ kind: 'approval' }, { kind: 'attention' }]);
    });

    test('foreground devices still receive ActivityKit phase updates while alerts stay quiet', async () => {
        await auth.setPush(sessionId, { ...subscription, activities: true });
        const disconnected = service.connected(sessionId);
        status('running');
        await service.settled();
        status('idle');
        await service.settled();
        expect(pushes.map((push) => push.pushType)).toEqual(['liveactivity', 'liveactivity']);
        expect(pushes.filter((push) => push.pushType === 'liveactivity').map((push) => push.activity.phase)).toEqual(['running', 'done']);
        expect(pushes.filter((push) => push.pushType === 'liveactivity')[0]!.activity).toEqual({
            title: 'Secret project',
            phase: 'running',
            startedAt: NOW
        });
        disconnected();
    });

    test('an explicit latest chat limits activities without changing alert follows', async () => {
        await auth.setPush(sessionId, { ...subscription, activities: true, activityNodeId: 'other' });
        status('running');
        await service.settled();
        expect(pushes.length).toBe(0);
        status('needs-you');
        await service.settled();
        expect(pushes.map((push) => push.pushType)).toEqual(['alert']);
        await auth.setPush(sessionId, { ...subscription, activities: true, activityNodeId: null });
        status('running');
        await service.settled();
        expect(pushes.length).toBe(1);
    });
});

describe('what a wait says on the phone', () => {
    test('a terminal waiting on a command names the kind, never the command', async () => {
        status('running');
        status('needs-you', 'node', service, [shellRequest('export TOKEN=secret && deploy')]);
        await service.settled();
        expect(alertBodies()).toEqual(['Wants to run a command']);
        expect(JSON.stringify(pushes.map((push) => decrypt(push)))).not.toContain('secret');
    });

    test('a chat question says it asks one, and counts what waits behind it', async () => {
        const question: ChatRequestSummary = {
            requestId: 'question',
            itemId: 'question',
            kind: 'question',
            createdAt: NOW,
            question: { questions: [{ id: 'q', header: 'Database', question: 'Which customer database?', choices: [], multiSelect: false }] }
        };
        const approval: ChatRequestSummary = {
            requestId: 'approval',
            itemId: 'approval',
            kind: 'approval',
            createdAt: NOW,
            approval: { toolName: 'WebFetch', subject: 'example.com', description: null, canAllowAlways: false }
        };
        service.consume(chatInfo('running'));
        service.consume(chatInfo('needs-you', [question, approval]));
        await service.settled();
        expect(alertBodies()).toEqual(['Asks a question, and 1 more']);
    });
});

describe('automatic machine activities', () => {
    const activities = () => pushes.filter((push) => push.pushType === 'liveactivity');
    const automatic = async () => auth.setPush(sessionId, { ...subscription, follow: [], followAll: true, activities: true, activityScope: 'machine' });

    test('each row keeps its own turn start through attention and resets on the next turn', async () => {
        await automatic();
        let now = NOW;
        const target = new PushService({
            auth,
            identity: { id: 'machine', sign: (text) => signMessage(machine.privateKey, text) },
            now: () => now,
            send: async (push) => {
                pushes.push(push);
                return 204;
            }
        });
        const rowTimes = () =>
            Object.fromEntries(
                activities()
                    .at(-1)!
                    .activity.agents!.map((agent) => [agent.nodeId, agent.startedAt])
            );
        status('running', 'first', target);
        now += 60_000;
        status('running', 'second', target);
        now += 60_000;
        status('needs-you', 'first', target);
        await target.settled();
        expect(rowTimes()).toEqual({ first: NOW, second: NOW + 60_000 });
        status('running', 'first', target);
        await target.settled();
        expect(rowTimes()).toEqual({ first: NOW, second: NOW + 60_000 });
        status('idle', 'first', target);
        now += 60_000;
        status('running', 'first', target);
        await target.settled();
        expect(rowTimes()).toEqual({ first: NOW + 180_000, second: NOW + 60_000 });
    });

    test('combines agents, prioritizes attention, and ends only when everyone has finished', async () => {
        await automatic();
        status('running', 'first');
        status('running', 'second');
        status('needs-you', 'first');
        status('idle', 'second');
        status('idle', 'first');
        await service.settled();
        expect(activities().map((push) => [push.activity.phase, push.activity.runningCount, push.activity.attentionCount])).toEqual([
            ['running', 1, 0],
            ['running', 2, 0],
            ['needs-you', 1, 1],
            ['needs-you', 0, 1],
            ['done', 0, 0]
        ]);
        expect(new Set(activities().map((push) => push.collapseId)).size).toBe(1);
        expect(activities().every((push) => verifySignature(machine.publicKey, pushMessage(push), push.signature))).toBe(true);
        expect(pushes.filter((push) => push.pushType === 'alert').length).toBe(1);
    });

    test('a terminal exit removes it from the overview and duplicate status does not resend', async () => {
        await automatic();
        status('running');
        status('running');
        service.consume({ event: 'session.exit', payload: { sessionId: 'node', exitCode: 0 } });
        await service.settled();
        expect(activities().map((push) => push.activity.phase)).toEqual(['running', 'done']);
    });

    test('subscription sync includes work already running and keeps machine routes separate', async () => {
        await automatic();
        for (const id of ['first-machine', 'second-machine']) {
            const target = new PushService({
                auth,
                identity: { id, sign: (text) => signMessage(machine.privateKey, text) },
                now: () => NOW,
                machineName: () => id,
                activityNodes: () =>
                    (['running', 'needs-you', 'idle'] as const).map((status, index) => ({
                        nodeId: `agent-${index}`,
                        target: 'chat',
                        title: `Agent ${index}`,
                        status
                    })),
                send: async (push) => {
                    pushes.push(push);
                    return 204;
                }
            });
            target.synchronizeActivities();
            await target.settled();
        }
        expect(activities().length).toBe(2);
        expect(activities()[0]!.collapseId).not.toBe(activities()[1]!.collapseId);
        expect(activities().every((push) => push.activity.runningCount === 1 && push.activity.attentionCount === 1)).toBe(true);
    });

    test('automatic activities still respect opt-out and foreground suppresses only alerts', async () => {
        await automatic();
        const disconnect = service.connected(sessionId);
        status('running', 'unfollowed');
        status('idle', 'unfollowed');
        await service.settled();
        expect(pushes.map((push) => push.pushType)).toEqual(['liveactivity', 'liveactivity']);
        await auth.setPush(sessionId, { ...subscription, activities: false, activityScope: 'machine' });
        status('running', 'unfollowed');
        await service.settled();
        expect(pushes.length).toBe(2);
        disconnect();
    });
});

test('a read sends a signed encrypted background push only once, after the alert', async () => {
    await auth.setPush(sessionId, { ...subscription, readSync: true });
    status('running');
    status('needs-you');
    await service.settled();
    const issuedAt = service.attention.snapshot()[0]!.issuedAt;
    service.read('node', issuedAt);
    service.read('node', issuedAt);
    await service.settled();
    expect(pushes.map((push) => push.pushType)).toEqual(['alert', 'background']);
    const clear = pushes[1]!;
    expect(verifySignature(machine.publicKey, pushMessage(clear), clear.signature)).toBe(true);
    expect(decrypt(clear)).toEqual({ nodeId: 'node', through: issuedAt, expiresAt: NOW + 120000 });
    expect(JSON.stringify(clear)).not.toContain('node');
});

test('a read of a finished turn sends phones nothing, until an alert of the node is unread too', async () => {
    await auth.setPush(sessionId, { ...subscription, readSync: true });
    const read = (): void => service.read('node', service.attention.snapshot()[0]!.issuedAt);
    status('running');
    status('idle');
    read();
    await service.settled();
    expect(pushes).toEqual([]);

    service.alert('chat', 'node', 'Task failed', 'It failed');
    await service.settled();
    status('running');
    await service.settled();
    expect(pushes.map((push) => push.pushType)).toEqual(['alert', 'background']);
});

test('marks only the nodes a person can open, in the ledger a client asks for and in what it hears', async () => {
    const shown = new PushService({
        auth,
        identity: { id: 'machine', sign: (text) => signMessage(machine.privateKey, text) },
        now: () => NOW,
        shows: (nodeId) => nodeId === 'node',
        send: async () => 204
    });
    const heard: string[] = [];
    shown.observeAttention((entry) => heard.push(entry.nodeId));
    status('needs-you', 'node', shown);
    status('needs-you', 'hidden-agent', shown);
    status('running', 'hidden-helper', shown);
    status('idle', 'hidden-helper', shown);
    await shown.settled();

    expect(shown.attention.snapshot().map((entry) => entry.nodeId)).toEqual(['node', 'hidden-agent']);
    expect(shown.marks().map((entry) => entry.nodeId)).toEqual(['node']);
    expect(heard).toEqual(['node']);
});

test('a client learns when a turn ended, and a later wait does not move that time', async () => {
    let now = NOW;
    const timed = new PushService({
        auth,
        identity: { id: 'machine', sign: (text) => signMessage(machine.privateKey, text) },
        now: () => now,
        send: async () => 204
    });
    status('running', 'node', timed);
    now = NOW + 1000;
    status('idle', 'node', timed);
    expect(timed.marks()).toMatchObject([{ nodeId: 'node', finishedAt: NOW + 1000 }]);
    now = NOW + 2000;
    status('needs-you', 'node', timed);
    await timed.settled();

    expect(timed.marks()).toMatchObject([{ nodeId: 'node', issuedAt: NOW + 2000, finishedAt: NOW + 1000 }]);
});

test('an attention request seen before delivery does not leave an obsolete alert', async () => {
    await auth.setPush(sessionId, { ...subscription, readSync: true });
    status('running');
    status('needs-you');
    service.read('node', service.attention.snapshot()[0]!.issuedAt);
    await service.settled();
    expect(pushes.map((push) => push.pushType)).toEqual(['background']);
});

test('machine cards prioritize attention, bound the rows and sign session destinations', async () => {
    await auth.setPush(sessionId, { ...subscription, activities: true, activityScope: 'machine' });
    const target = new PushService({
        auth,
        identity: { id: 'machine', sign: (text) => signMessage(machine.privateKey, text) },
        now: () => NOW,
        activityNodes: () => [
            { nodeId: 'first', target: 'terminal', title: 'Build app', status: 'running' },
            { nodeId: 'second', target: 'chat', title: 'Write tests', status: 'needs-you' },
            { nodeId: 'third', target: 'chat', title: 'Also running', status: 'running' },
            { nodeId: 'old', target: 'chat', title: 'Finished', status: 'idle' }
        ],
        send: async (push) => {
            pushes.push(push);
            return 204;
        }
    });
    target.synchronizeActivities();
    await target.settled();
    const push = pushes.find((item) => item.pushType === 'liveactivity')!;
    expect(push.activity).toMatchObject({
        runningCount: 2,
        attentionCount: 1,
        agents: [
            { nodeId: 'second', target: 'chat', title: 'Write tests', phase: 'needs-you' },
            { nodeId: 'first', target: 'terminal', title: 'Build app', phase: 'running' }
        ]
    });
    expect(verifySignature(machine.publicKey, pushMessage(push), push.signature)).toBe(true);
    push.activity.agents![0]!.nodeId = 'other';
    expect(verifySignature(machine.publicKey, pushMessage(push), push.signature)).toBe(false);
});

test('killing the last terminal ends its machine round before another terminal starts', async () => {
    await auth.setPush(sessionId, { ...subscription, activities: true, activityScope: 'machine' });
    const harness = await makeHarness();
    let now = NOW;
    const target = new PushService({
        auth,
        identity: { id: 'machine', sign: (text) => signMessage(machine.privateKey, text) },
        now: () => now,
        activityNodes: () =>
            harness.manager.list().flatMap((session) =>
                session.agent && !session.exited
                    ? [
                          {
                              nodeId: session.sessionId,
                              target: 'terminal' as const,
                              title: 'Test agent',
                              status: session.agent.status
                          }
                      ]
                    : []
            ),
        send: async (push) => {
            pushes.push(push);
            return 204;
        }
    });
    const stop = harness.manager.observe((event) => target.consume(event));
    try {
        for (const nodeId of ['first', 'second']) {
            await harness.manager.create({ sessionId: nodeId, cols: 80, rows: 24, shell: '/bin/sh', args: [], cwd: harness.home });
            await harness.manager.applyHook('codex', harness.manager.get(nodeId)!.hookToken, { session_id: nodeId, hook_event_name: 'UserPromptSubmit' });
            await target.settled();
            const pty = harness.adapter.forSession(nodeId);
            await harness.manager.kill(nodeId);
            await pty.exited;
            await target.settled();
            expect(pushes.filter((push) => push.pushType === 'liveactivity').at(-1)?.activity.phase).toBe('done');
            now += 1000;
        }
        const starts = pushes.filter((push) => push.pushType === 'liveactivity').filter((push) => push.activity.phase === 'running');
        expect(starts.map((push) => push.activity.startedAt)).toEqual([NOW, NOW + 1000]);
    } finally {
        stop();
        await target.settled();
        await harness.cleanup();
    }
});

test('requested notifications reach connected clients and subscribed offline devices without changing agent status', async () => {
    const notifications: unknown[] = [];
    const off = service.observeNotification((alert) => notifications.push(alert));
    status('running');
    service.notify('terminal', 'node', 'Build', 'The build is ready.', { projectId: 'project', viewId: 'main' });
    status('idle');
    await service.settled();
    expect(notifications).toEqual([{ projectId: 'project', viewId: 'main', nodeId: 'node', title: 'Build', body: 'The build is ready.' }]);
    expect(pushes).toHaveLength(1);
    expect(decrypt(pushes[0]!)).toMatchObject({ kind: 'attention', target: 'terminal', nodeId: 'node', body: 'The build is ready.' });
    off();
    service.notify('terminal', 'unfollowed', 'Build', 'Done', { projectId: 'project', viewId: 'main' });
    await service.settled();
    expect(notifications).toHaveLength(1);
    expect(pushes).toHaveLength(1);
});

test('a requested notification uses the connected event without also pushing to that device', async () => {
    const disconnect = service.connected(sessionId);
    const notifications: unknown[] = [];
    const off = service.observeNotification((alert) => notifications.push(alert));
    service.notify('chat', 'node', 'Review', 'Review complete.', { projectId: 'project', viewId: 'node' });
    await service.settled();
    expect(notifications).toHaveLength(1);
    expect(pushes).toEqual([]);
    off();
    disconnect();
});

describe("a Monitor's turns", () => {
    const monitor: ChatBackgroundTask = { id: 'b1', kind: 'monitor', description: 'Watch the log', command: null, startedAt: NOW };
    let clock: ManualClock;
    let watching: PushService;
    let turns = 0;

    beforeEach(async () => {
        clock = new ManualClock();
        watching = new PushService({
            auth,
            identity: { id: 'machine', sign: (text) => signMessage(machine.privateKey, text) },
            now: () => NOW,
            clock,
            targetOf: () => 'chat',
            send: async (push) => {
                pushes.push(push);
                return 204;
            },
            onError: (error) => {
                throw error;
            }
        });
        await auth.setPush(sessionId, { ...subscription, notify: ['turn'] });
    });

    afterEach(async () => {
        await watching.settled();
    });

    const runningTurn = (origin: 'user' | 'agent', wake: { deliveryPending?: boolean; taskIds?: string[] } = {}): void => {
        watching.consume({
            event: 'chat.event',
            payload: {
                chatId: 'node',
                event: {
                    type: 'item',
                    item: {
                        id: `turn-${turns}`,
                        kind: 'turn',
                        createdAt: NOW,
                        turnId: `turn-${turns}`,
                        state: 'running',
                        origin,
                        endedAt: null,
                        costUsd: 0,
                        ...wake
                    }
                }
            }
        });
    };

    const turn = (origin: 'user' | 'agent', running: ChatBackgroundTask[], done: ChatBackgroundTask[]): void => {
        turns += 1;
        runningTurn(origin);
        watching.consume(chatInfo('running', undefined, running));
        watching.consume(chatInfo('idle', undefined, done));
    };

    const finished = async (): Promise<number> => {
        await watching.settled();

        return pushes.filter((push) => push.pushType === 'alert').length;
    };

    test("a turn the CLI opens for a Monitor's line pushes nothing, and the turn after the Monitor ended pushes once", async () => {
        turn('agent', [monitor], [monitor]);
        turn('agent', [monitor], [monitor]);
        turn('agent', [monitor], [monitor]);
        clock.advance(60_000);
        expect(await finished()).toBe(0);

        turn('agent', [], []);
        expect(await finished()).toBe(1);
    });

    test('a turn a person wrote into pushes while the Monitor runs', async () => {
        turn('user', [monitor], [monitor]);
        expect(await finished()).toBe(1);
    });

    test('a turn a finished task woke pushes while the Monitor runs, also once the CLI took its prompt', async () => {
        turns += 1;
        runningTurn('agent', { deliveryPending: true, taskIds: ['task-1'] });
        watching.consume(chatInfo('running', undefined, [monitor]));
        runningTurn('agent', { taskIds: ['task-1'] });
        watching.consume(chatInfo('idle', undefined, [monitor]));
        expect(await finished()).toBe(1);
    });

    test('a scheduled wakeup is no Monitor, so the turn it leaves behind pushes', async () => {
        const wakeup: ChatBackgroundTask = { ...monitor, id: scheduledWakeupId('toolu_wake', NOW + 60_000), description: 'Scheduled wakeup' };

        turn('agent', [wakeup], [wakeup]);
        expect(await finished()).toBe(1);
    });

    test("a line's turn that ends after the Monitor did pushes once 5 seconds have passed", async () => {
        turn('agent', [monitor], []);
        clock.advance(4_999);
        expect(await finished()).toBe(0);

        clock.advance(1);
        expect(await finished()).toBe(1);
    });

    test("a turn that starts within those 5 seconds replaces the line's turn", async () => {
        turn('agent', [monitor], []);
        clock.advance(4_000);
        turn('agent', [], []);
        clock.advance(60_000);
        expect(await finished()).toBe(1);
    });
});

describe('a snoozed node', () => {
    let clock: ManualClock;
    let snoozes: SnoozeStore;
    let snoozing: PushService;

    beforeEach(() => {
        clock = new ManualClock();
        snoozes = new SnoozeStore({ clock });
        snoozing = new PushService({
            auth,
            identity: { id: 'machine', sign: (text) => signMessage(machine.privateKey, text) },
            now: () => NOW,
            send: async (push) => {
                pushes.push(push);
                return 204;
            },
            snoozes
        });
    });

    afterEach(async () => {
        snoozes.stop();
        await snoozing.settled();
    });

    const alerts = (): PushEnvelope[] => pushes.filter((push) => push.pushType === 'alert');

    test('raises no alert while it waits, and raises one when the snooze runs out and it still waits', async () => {
        snoozes.set('project', 'node', clock.now() + 60_000);
        status('running', 'node', snoozing);
        status('needs-you', 'node', snoozing);
        await snoozing.settled();
        expect(alerts()).toEqual([]);
        clock.advance(60_000);
        await snoozing.settled();
        expect(alerts().map((push) => decrypt(push))).toEqual([expect.objectContaining({ kind: 'attention', nodeId: 'node' })]);
    });

    test('takes back the alert it already raised', async () => {
        await auth.setPush(sessionId, { ...subscription, readSync: true });
        status('running', 'node', snoozing);
        status('needs-you', 'node', snoozing);
        await snoozing.settled();
        snoozes.set('project', 'node', clock.now() + 60_000);
        await snoozing.settled();
        expect(pushes.map((push) => push.pushType)).toEqual(['alert', 'background']);
        expect(snoozing.attention.snapshot()[0]).toMatchObject({ readThrough: snoozing.attention.snapshot()[0]!.issuedAt });
    });

    test('a node answered under its snooze ends it, and nothing wakes when its time comes', async () => {
        status('running', 'node', snoozing);
        status('needs-you', 'node', snoozing);
        await snoozing.settled();
        snoozes.set('project', 'node', clock.now() + 60_000);
        status('running', 'node', snoozing);
        expect(snoozes.list()).toEqual([]);
        clock.advance(60_000);
        await snoozing.settled();
        expect(alerts()).toHaveLength(1);
    });

    test('a snooze a person ends raises nothing, though the node still waits', async () => {
        status('running', 'node', snoozing);
        status('needs-you', 'node', snoozing);
        snoozes.set('project', 'node', clock.now() + 60_000);
        await snoozing.settled();
        const before = alerts().length;
        snoozes.clear('node');
        clock.advance(60_000);
        await snoozing.settled();
        expect(alerts()).toHaveLength(before);
    });

    test('a snooze that runs out on an approval raises the card with its choices again', async () => {
        status('running', 'node', snoozing);
        snoozes.set('project', 'node', clock.now() + 60_000);
        status('needs-you', 'node', snoozing);
        snoozing.consume(approvalFrame('node', 'request'));
        await snoozing.settled();
        expect(alerts()).toEqual([]);
        clock.advance(60_000);
        await snoozing.settled();
        expect(alerts().map((push) => decrypt(push))).toEqual([
            expect.objectContaining({
                kind: 'approval',
                nodeId: 'node',
                requestId: 'request',
                choices: [expect.objectContaining({ id: 'allow' }), expect.objectContaining({ id: 'deny' })]
            })
        ]);
    });

    test("a followed node's own activity goes quiet while it is snoozed", async () => {
        await auth.setPush(sessionId, { ...subscription, activities: true });
        status('running', 'node', snoozing);
        status('needs-you', 'node', snoozing);
        snoozes.set('project', 'node', clock.now() + 60_000);
        await snoozing.settled();
        clock.advance(60_000);
        await snoozing.settled();
        const phases = pushes.filter((push) => push.pushType === 'liveactivity').map((push) => push.activity.phase);
        expect(phases).toEqual(['running', 'needs-you', 'done', 'needs-you']);
    });

    test('leaves the machine activity until it runs out', async () => {
        await auth.setPush(sessionId, { ...subscription, follow: [], followAll: true, activities: true, activityScope: 'machine' });
        status('running', 'first', snoozing);
        status('needs-you', 'first', snoozing);
        snoozes.set('project', 'first', clock.now() + 60_000);
        clock.advance(60_000);
        await snoozing.settled();
        const counts = pushes
            .filter((push) => push.pushType === 'liveactivity')
            .map((push) => [push.activity.phase, push.activity.runningCount, push.activity.attentionCount]);
        expect(counts).toEqual([
            ['running', 1, 0],
            ['needs-you', 0, 1],
            ['done', 0, 0],
            ['needs-you', 0, 1]
        ]);
    });
});

describe('what a device chose to hear of', () => {
    let chosen: PushService;

    beforeEach(() => {
        chosen = new PushService({
            auth,
            identity: { id: 'machine', sign: (text) => signMessage(machine.privateKey, text) },
            now: () => NOW,
            projectOf: (nodeId) => (nodeId.startsWith('quiet') ? 'quiet-project' : 'project'),
            targetOf: () => 'chat',
            send: async (push) => {
                pushes.push(push);
                return 204;
            },
            onError: (error) => {
                throw error;
            }
        });
    });

    afterEach(async () => {
        await chosen.settled();
    });

    const alerts = (): unknown[] => pushes.filter((push) => push.pushType === 'alert').map(decrypt);

    const warning = (id: string, nodeId: string | null): ProcessAlert => ({
        id,
        kind: 'memory',
        nodeId,
        pid: 42,
        startTime: 1,
        name: 'node',
        since: NOW,
        value: 1
    });

    test('a finished turn pushes only to a device that asked, and is unread on every client until one reads it or it runs again', async () => {
        const told: unknown[] = [];
        chosen.observeAttention(({ nodeId, issuedAt, readThrough }) => told.push([nodeId, readThrough >= issuedAt]));
        status('running', 'node', chosen);
        status('idle', 'node', chosen);
        await chosen.settled();
        expect(alerts()).toEqual([]);
        await auth.setPush(sessionId, { ...subscription, notify: ['needs-you', 'turn'] });
        status('running', 'node', chosen);
        status('idle', 'node', chosen);
        status('running', 'node', chosen);
        status('error', 'node', chosen);
        await chosen.settled();
        expect(alerts()).toMatchObject([
            { kind: 'turn', nodeId: 'node', body: 'The agent finished its turn.' },
            { kind: 'turn', nodeId: 'node', body: 'The agent stopped with an error.' }
        ]);
        chosen.read('node', chosen.attention.snapshot()[0]!.issuedAt);
        expect(told).toEqual([
            ['node', false],
            ['node', true],
            ['node', false],
            ['node', true],
            ['node', false],
            ['node', true]
        ]);
    });

    test('a device that left out needs-you hears of no wait and no approval', async () => {
        await auth.setPush(sessionId, { ...subscription, notify: ['turn'] });
        status('running', 'node', chosen);
        status('needs-you', 'node', chosen);
        chosen.consume(approvalFrame('node', 'approval-no-needs-you'));
        chosen.alert('chat', 'node', 'Task failed', 'It failed');
        await chosen.settled();
        expect(alerts()).toEqual([]);
    });

    test("a project's own list wins over the device's, and an empty one keeps the project quiet", async () => {
        await auth.setPush(sessionId, {
            ...subscription,
            follow: [],
            followAll: true,
            notify: ['needs-you'],
            projects: [
                { projectId: 'quiet-project', notify: [] },
                { projectId: 'project', notify: ['needs-you', 'turn'] }
            ]
        });
        status('running', 'quiet', chosen);
        status('needs-you', 'quiet', chosen);
        status('running', 'node', chosen);
        status('idle', 'node', chosen);
        await chosen.settled();
        expect(alerts()).toMatchObject([{ kind: 'turn', nodeId: 'node' }]);
    });

    test('a push names the sound event the desktop plays, where its kind alone would play another', async () => {
        await auth.setPush(sessionId, { ...subscription, notify: ['needs-you', 'turn', 'process'] });
        status('running', 'node', chosen);
        status('needs-you', 'node', chosen);
        await chosen.settled();
        status('running', 'node', chosen);
        status('idle', 'node', chosen);
        status('running', 'node', chosen);
        status('error', 'node', chosen);
        chosen.processAlerts([warning('memory:node', 'node')]);
        chosen.alert('chat', 'node', 'Task failed', 'It failed');
        await chosen.settled();
        const heard = (alerts() as PushAlertContent[]).map(({ kind, body, event }) => `${kind} ${event ?? '-'}: ${body}`).sort();
        expect(heard).toEqual([
            'attention -: It failed',
            'attention error: node uses a lot of memory.',
            'attention question: The agent needs your attention.',
            'turn error: The agent stopped with an error.',
            'turn finished: The agent finished its turn.'
        ]);
    });

    test('a process warning about a node pushes once while it stays raised', async () => {
        await auth.setPush(sessionId, { ...subscription, notify: ['process'] });
        chosen.processAlerts([warning('memory:node', 'node'), warning('memory:none', null)]);
        chosen.processAlerts([warning('memory:node', 'node')]);
        await chosen.settled();
        expect(alerts()).toMatchObject([{ kind: 'attention', target: 'chat', nodeId: 'node', body: 'node uses a lot of memory.' }]);
        chosen.processAlerts([]);
        chosen.processAlerts([warning('memory:node', 'node')]);
        await chosen.settled();
        expect(alerts().length).toBe(2);
        expect(chosen.attention.snapshot()).toEqual([]);
    });

    test('a kind this machine does not know is dropped, and the rest of the subscription stands', async () => {
        const dispatcher = new Dispatcher();
        pushArea({ auth, push: {} as PushService, changed: () => undefined }).handlers?.(dispatcher);
        const replies: ServerFrame[] = [];
        const payload = {
            ...subscription,
            notify: ['turn', 'someday'],
            projects: [{ projectId: 'project', notify: ['someday', 'process'], later: true }]
        };
        await dispatcher.handle(
            { id: 'client', access: { reachability: 'loopback', sessionId }, send: (frame) => replies.push(frame) },
            JSON.stringify({ id: 'subscribe', type: 'push.subscribe', payload })
        );
        expect(replies[0]).toMatchObject({ ok: true });
        const [stored] = await new AuthStore(home).pushSubscriptions();
        expect(stored?.subscription.notify).toEqual(['turn']);
        expect(stored?.subscription.projects).toEqual([{ projectId: 'project', notify: ['process'] }]);
    });

    test('a finished turn and a process warning collapse apart from a wait, and a read still clears the wait', async () => {
        await auth.setPush(sessionId, { ...subscription, readSync: true, notify: ['needs-you', 'turn', 'process'] });
        status('running', 'node', chosen);
        status('needs-you', 'node', chosen);
        await chosen.settled();
        const wait = pushes.at(-1)!;
        status('running', 'node', chosen);
        await chosen.settled();
        const read = pushes.at(-1)!;
        status('idle', 'node', chosen);
        chosen.processAlerts([warning('memory:node', 'node')]);
        await chosen.settled();
        const [turn, process] = pushes.slice(-2);
        expect(decrypt(wait)).toMatchObject({ kind: 'attention' });
        expect(read.pushType).toBe('background');
        expect(read.collapseId).toBe(wait.collapseId);
        expect(decrypt(turn!)).toMatchObject({ kind: 'turn' });
        expect(decrypt(process!)).toMatchObject({ kind: 'attention', body: 'node uses a lot of memory.' });
        expect(new Set([wait.collapseId, turn!.collapseId, process!.collapseId]).size).toBe(3);
        status('running', 'node', chosen);
        status('idle', 'node', chosen);
        await chosen.settled();
        expect(pushes.at(-1)!.collapseId).toBe(turn!.collapseId);
    });

    test('push.preferences reads back what the asking device chose, defaults filled in', async () => {
        const dispatcher = new Dispatcher();
        pushArea({ auth, push: {} as PushService, changed: () => undefined }).handlers?.(dispatcher);
        const ask = async (owner: string | null): Promise<ServerFrame> => {
            const replies: ServerFrame[] = [];
            await dispatcher.handle(
                { id: 'client', access: { reachability: 'loopback', sessionId: owner }, send: (frame) => replies.push(frame) },
                JSON.stringify({ id: 'read', type: 'push.preferences', payload: {} })
            );
            return replies[0]!;
        };
        expect(await ask(sessionId)).toMatchObject({ ok: true, result: { subscribed: true, approvals: true, notify: ['needs-you'], projects: [] } });
        const projects = [{ projectId: 'project', notify: ['turn' as const] }];
        await auth.setPush(sessionId, { ...subscription, notify: ['process'], projects });
        expect(await ask(sessionId)).toMatchObject({ ok: true, result: { subscribed: true, notify: ['process'], projects } });
        const quietHours = { days: [1, 2, 3], start: '22:00', end: '07:00', timeZone: 'Europe/Amsterdam' };
        expect(await ask(sessionId)).not.toHaveProperty('result.quietHours');
        await auth.setPush(sessionId, { ...subscription, quietHours });
        expect(await ask(sessionId)).toMatchObject({ ok: true, result: { quietHours } });
        await auth.removePush(sessionId, subscription.handle);
        expect(await ask(sessionId)).toMatchObject({ ok: true, result: { subscribed: false, notify: ['needs-you'], projects: [] } });
        expect(await ask(null)).toMatchObject({ ok: false, error: { code: 'unauthorized' } });
    });
});

describe('a person at a desktop', () => {
    let now: number;
    let timers: { at: number; run: () => void }[];
    let held: PushService;

    const advance = async (ms: number): Promise<void> => {
        now += ms;
        const due = timers.filter((timer) => timer.at <= now);
        timers = timers.filter((timer) => timer.at > now);
        due.forEach((timer) => timer.run());
        await held.settled();
    };

    beforeEach(() => {
        now = NOW;
        timers = [];
        held = new PushService({
            auth,
            identity: { id: 'machine', sign: (text) => signMessage(machine.privateKey, text) },
            now: () => now,
            send: async (push) => {
                pushes.push(push);
                return 204;
            },
            schedule: (delayMs, run) => {
                const timer = { at: now + delayMs, run };
                timers.push(timer);
                return () => {
                    timers = timers.filter((entry) => entry !== timer);
                };
            }
        });
        held.reportPresence('desktop', true);
    });

    afterEach(async () => {
        await held.settled();
    });

    test('holds a wait, and sends it after a minute when it is still unread', async () => {
        status('running', 'node', held);
        status('needs-you', 'node', held);
        await held.settled();
        expect(pushes).toEqual([]);
        await advance(30_000);
        held.reportPresence('desktop', true);
        await advance(30_000);
        expect(pushes.length).toBe(1);
    });

    test('a held wait says what the node asks when it goes out', async () => {
        status('running', 'node', held);
        status('needs-you', 'node', held);
        status('needs-you', 'node', held, [shellRequest('bun test')]);
        await advance(60_000);
        expect(alertBodies()).toEqual(['Wants to run a command']);
    });

    test('drops a held wait the desktop read', async () => {
        status('running', 'node', held);
        status('needs-you', 'node', held);
        const entry = held.attention.snapshot().find((candidate) => candidate.nodeId === 'node')!;
        held.read('node', entry.issuedAt);
        await advance(60_000);
        expect(pushes.filter((push) => push.pushType === 'alert')).toEqual([]);
    });

    test('drops a finished turn that came due while the person stayed', async () => {
        await auth.setPush(sessionId, { ...subscription, notify: ['needs-you', 'turn'] });
        status('running', 'node', held);
        status('idle', 'node', held);
        await advance(30_000);
        held.reportPresence('desktop', true);
        await advance(30_000);
        expect(pushes).toEqual([]);
    });

    test('sends everything held at once when the person leaves', async () => {
        await auth.setPush(sessionId, { ...subscription, notify: ['needs-you', 'turn'] });
        status('running', 'node', held);
        status('idle', 'node', held);
        status('needs-you', 'node', held);
        await held.settled();
        expect(pushes).toEqual([]);
        held.reportPresence('desktop', false);
        await held.settled();
        expect(pushes.length).toBe(2);
    });

    test('sends what it held once the presence lapses unrenewed', async () => {
        await auth.setPush(sessionId, { ...subscription, notify: ['needs-you', 'turn'] });
        status('running', 'node', held);
        await advance(30_000);
        status('idle', 'node', held);
        await advance(29_000);
        expect(pushes).toEqual([]);
        await advance(1_000);
        expect(pushes.length).toBe(1);
    });

    test('holds an approval for ten seconds and drops one answered in that time', async () => {
        held.consume(approvalFrame('node', 'request', { decision: 'pending' }));
        await advance(9_000);
        expect(pushes).toEqual([]);
        await advance(1_000);
        expect(decrypt(pushes[0]!)).toMatchObject({ kind: 'approval', requestId: 'request' });
        pushes = [];
        held.consume(approvalFrame('node', 'request', { decision: 'allow' }));
        held.consume(approvalFrame('other', 'request', { decision: 'pending' }));
        held.consume(approvalFrame('other', 'request', { decision: 'allow' }));
        await advance(10_000);
        expect(pushes).toEqual([]);
    });

    test('an alert someone asked for goes out at once', async () => {
        held.notify('chat', 'node', 'Agent', 'Look at this', { projectId: 'project', viewId: 'view' });
        await held.settled();
        expect(pushes.length).toBe(1);
    });
});

describe('a chat stopped on a usage limit', () => {
    const RESET = NOW + 3_600_000;
    let now: number;
    let timers: { at: number; run: () => void }[];
    let resumes: boolean;
    let snoozed: Set<string>;
    let answer: number;
    let limited: PushService;

    const advance = async (ms: number): Promise<void> => {
        now += ms;
        const due = timers.filter((timer) => timer.at <= now);
        timers = timers.filter((timer) => timer.at > now);
        due.forEach((timer) => timer.run());
        await limited.settled();
    };

    const stop = (chatId: string, limit: ChatTurnLimit | undefined, account = 'blis'): void => {
        for (const value of ['running', 'error'] as const) {
            limited.consume({
                event: 'chat.event',
                payload: {
                    chatId,
                    event: {
                        type: 'info',
                        info: {
                            chatId,
                            provider: 'codex',
                            account,
                            cwd: home,
                            agentSessionId: 'cli',
                            model: null,
                            selection: { model: 'default', options: {} },
                            runtimeMode: 'supervised',
                            status: value,
                            running: true,
                            activeTurnId: value === 'running' ? 'turn' : null,
                            slashCommands: [],
                            usage: { contextTokens: 0, contextWindow: null, costUsd: 0, turns: 0 },
                            ...(value === 'error' && limit ? { limit } : {}),
                            createdAt: NOW
                        }
                    }
                }
            });
        }
    };

    const resume = (chatId: string, account = 'blis'): void => {
        limited.consume({
            event: 'chat.event',
            payload: {
                chatId,
                event: {
                    type: 'info',
                    info: {
                        chatId,
                        provider: 'codex',
                        account,
                        cwd: home,
                        agentSessionId: 'cli',
                        model: null,
                        selection: { model: 'default', options: {} },
                        runtimeMode: 'supervised',
                        status: 'running',
                        running: true,
                        activeTurnId: 'resumed',
                        slashCommands: [],
                        usage: { contextTokens: 0, contextWindow: null, costUsd: 0, turns: 0 },
                        createdAt: NOW
                    }
                }
            }
        });
    };

    const alerts = (): Record<string, unknown>[] => pushes.filter((push) => push.pushType === 'alert').map((push) => decrypt(push) as Record<string, unknown>);

    beforeEach(async () => {
        now = NOW;
        timers = [];
        resumes = false;
        snoozed = new Set();
        answer = 204;
        await auth.setPush(sessionId, { ...subscription, followAll: true, notify: ['needs-you', 'turn'] });
        limited = new PushService({
            auth,
            identity: { id: 'machine', sign: (text) => signMessage(machine.privateKey, text) },
            now: () => now,
            send: async (push) => {
                if (answer < 300) {
                    pushes.push(push);
                }

                return answer;
            },
            schedule: (delayMs, run) => {
                const timer = { at: now + delayMs, run };
                timers.push(timer);
                return () => {
                    timers = timers.filter((entry) => entry !== timer);
                };
            },
            snoozes: { isSnoozed: (nodeId) => snoozed.has(nodeId), noteStatus: () => undefined, observe: () => () => undefined },
            limitContext: () => ({
                providerName: 'Codex',
                accountLabel: 'Blis',
                windows: [{ id: 'weekly', kind: 'weekly', label: 'Weekly', used: 1, resetsAt: RESET, durationMs: null }],
                resumes
            })
        });
    });

    afterEach(async () => {
        await limited.settled();
    });

    test('raises one attention alert that names the limit and breaks through Focus, and no finished turn', async () => {
        stop('chat', { kind: 'usage', resetsAt: RESET });
        await limited.settled();
        expect(alerts()).toEqual([
            expect.objectContaining({ kind: 'attention', nodeId: 'chat', body: 'Codex (Blis): weekly limit reached.', timeSensitive: true, resetsAt: RESET })
        ]);
        expect(limited.attention.snapshot()).toMatchObject([{ nodeId: 'chat' }]);
    });

    test('ten chats on one account raise one alert, and another account its own', async () => {
        for (let i = 0; i < 10; i++) {
            stop(`chat-${i}`, { kind: 'usage', resetsAt: RESET + i * 1_000 });
        }
        stop('elsewhere', { kind: 'usage', resetsAt: RESET }, 'work');
        await limited.settled();
        expect(alerts().map((alert) => alert.nodeId)).toEqual(['chat-0', 'elsewhere']);
    });

    test('a followed chat is not lost to an unfollowed one that stopped in the same moment', async () => {
        await auth.setPush(sessionId, { ...subscription, follow: ['followed'], notify: ['needs-you'] });
        stop('unfollowed', { kind: 'usage', resetsAt: RESET });
        stop('followed', { kind: 'usage', resetsAt: RESET });
        stop('also-followed', { kind: 'usage', resetsAt: RESET });
        await limited.settled();
        expect(alerts().map((alert) => alert.nodeId)).toEqual(['followed']);
    });

    test('the same limit raises again once it lifted', async () => {
        stop('chat', { kind: 'usage' });
        await limited.settled();
        await advance(3_600_000);
        stop('chat', { kind: 'usage' });
        await limited.settled();
        expect(alerts().map((alert) => alert.resetsAt)).toEqual([undefined, undefined]);
        expect(alerts().map((alert) => alert.event)).toEqual(['limit', 'limit']);
    });

    test('an overload keeps the finished-turn push', async () => {
        stop('chat', { kind: 'overload' });
        await limited.settled();
        expect(alerts()).toMatchObject([{ kind: 'turn', body: 'The agent stopped with an error.' }]);
    });

    test('a snoozed chat raises nothing', async () => {
        snoozed.add('chat');
        stop('chat', { kind: 'usage', resetsAt: RESET });
        await limited.settled();
        expect(alerts()).toEqual([]);
    });

    test('a chat that resumes on its own gets an ordinary push that still says when the limit lifts', async () => {
        resumes = true;
        stop('chat', { kind: 'usage', resetsAt: RESET });
        await limited.settled();
        expect(alerts()).toEqual([expect.not.objectContaining({ timeSensitive: true })]);
        expect(alerts()[0]).toMatchObject({ resetsAt: RESET });
    });

    test('at a desk it waits a minute and goes out while unread', async () => {
        limited.reportPresence('desktop', true);
        stop('chat', { kind: 'usage', resetsAt: RESET });
        await advance(59_000);
        expect(alerts()).toEqual([]);
        limited.reportPresence('desktop', true);
        await advance(1_000);
        expect(alerts()).toMatchObject([{ kind: 'attention', nodeId: 'chat' }]);
    });

    test('an alert that fails at first still counts for every chat on the limit once it arrives', async () => {
        answer = 502;
        stop('first', { kind: 'usage', resetsAt: RESET });
        stop('second', { kind: 'usage', resetsAt: RESET });
        await limited.settled();
        answer = 204;
        await advance(5_000);
        stop('third', { kind: 'usage', resetsAt: RESET });
        await advance(PUSH_MAX_AGE_MS);
        expect(alerts()).toMatchObject([{ nodeId: 'first' }]);
    });

    test('an alert that is read before it arrives leaves the limit to the next chat', async () => {
        answer = 502;
        stop('first', { kind: 'usage', resetsAt: RESET });
        stop('second', { kind: 'usage', resetsAt: RESET });
        await limited.settled();
        answer = 204;
        limited.read('first', limited.attention.snapshot().find((entry) => entry.nodeId === 'first')!.issuedAt);
        await advance(5_000);
        expect(alerts()).toMatchObject([{ nodeId: 'second' }]);
    });

    describe('while a chat waits on the alert of its limit', () => {
        beforeEach(async () => {
            await auth.setPush(sessionId, { ...subscription, follow: ['followed'], notify: ['needs-you'] });
            limited.reportPresence('desktop', true);
            stop('unfollowed', { kind: 'usage', resetsAt: RESET });
            stop('followed', { kind: 'usage', resetsAt: RESET });
        });

        test('a chat that resumed is not alerted for the stop it left behind', async () => {
            resume('followed');
            limited.reportPresence('desktop', false);
            await limited.settled();
            expect(alerts()).toEqual([]);
            const entry = limited.attention.snapshot().find((candidate) => candidate.nodeId === 'followed')!;
            expect(entry.readThrough).toBe(entry.issuedAt);
        });

        test('a chat that is still stopped gets the alert once the first one reached nobody', async () => {
            limited.reportPresence('desktop', false);
            await limited.settled();
            expect(alerts()).toMatchObject([{ kind: 'attention', nodeId: 'followed', resetsAt: RESET }]);
        });

        test('a chat whose attention was read meanwhile gets none', async () => {
            limited.alert('chat', 'followed', 'Agent', 'Look at this');
            await limited.settled();
            const entry = limited.attention.snapshot().find((candidate) => candidate.nodeId === 'followed')!;
            limited.read('followed', entry.issuedAt);
            limited.reportPresence('desktop', false);
            await limited.settled();
            expect(alerts().filter((alert) => alert.resetsAt !== undefined)).toEqual([]);
        });

        test('a chat snoozed meanwhile gets none', async () => {
            snoozed.add('followed');
            limited.reportPresence('desktop', false);
            await limited.settled();
            expect(alerts()).toEqual([]);
        });
    });
});

describe('a device in quiet hours', () => {
    const OTHER_HANDLE = 'o'.repeat(43);
    // Tuesday 3 November 2026, an hour after the quiet hours of the phone began.
    const NIGHT = Date.UTC(2026, 10, 3, 23, 0);
    const MORNING = Date.UTC(2026, 10, 4, 7, 0);
    const hours = { days: [1, 2, 3, 4, 5, 6, 7], start: '22:00', end: '07:00', timeZone: 'UTC' };
    let clock: ManualClock;
    let otherSession: string;
    let quiet: PushService;
    let answer: number;
    /* The timers the service has set and not yet seen fire or cleared. */
    const armed = new Set<unknown>();
    const watched: Clock = {
        now: () => clock.now(),
        setTimeout: (run, ms) => {
            const handle = clock.setTimeout(() => {
                armed.delete(handle);
                run();
            }, ms);

            armed.add(handle);

            return handle;
        },
        clearTimeout: (handle) => {
            armed.delete(handle);
            clock.clearTimeout(handle);
        }
    };

    const open = (snoozes?: ConstructorParameters<typeof PushService>[0]['snoozes']): PushService =>
        new PushService({
            auth,
            identity: { id: 'machine', sign: (text) => signMessage(machine.privateKey, text) },
            now: () => clock.now(),
            clock: watched,
            schedule: (delayMs, run) => {
                const timer = clock.setTimeout(run, delayMs);

                return () => clock.clearTimeout(timer);
            },
            send: async (push) => {
                if (answer < 300) {
                    pushes.push(push);
                }

                return answer;
            },
            ...(snoozes ? { snoozes } : {})
        });

    const alerts = (handle = subscription.handle): Array<{ kind: string; nodeId: string; body: string; expiresAt: number }> =>
        pushes
            .filter((push) => push.pushType === 'alert' && push.handle === handle)
            .map((push) => decrypt(push) as { kind: string; nodeId: string; body: string; expiresAt: number });

    const activities = (): PushEnvelope[] => pushes.filter((push) => push.pushType === 'liveactivity' && push.handle === subscription.handle);

    const untilMorning = async (): Promise<void> => {
        await quiet.settled();
        clock.advance(MORNING - clock.now());
        await quiet.settled();
    };

    beforeEach(async () => {
        clock = new ManualClock();
        clock.advance(NIGHT - clock.now());
        answer = 204;
        armed.clear();
        await auth.setPush(sessionId, { ...subscription, quietHours: hours });
        otherSession = await admitClient(auth, generateKeyPair().publicKey, 'Tablet');
        await auth.setPush(otherSession, { ...subscription, handle: OTHER_HANDLE });
        quiet = open();
    });

    afterEach(async () => {
        await quiet.settled();
    });

    test('holds a wait from that device only, and announces it when the hours end', async () => {
        status('running', 'node', quiet);
        status('needs-you', 'node', quiet, [shellRequest('bun test')]);
        await quiet.settled();
        expect(alerts()).toEqual([]);
        expect(alerts(OTHER_HANDLE)).toHaveLength(1);
        await untilMorning();
        expect(alerts()).toMatchObject([{ kind: 'attention', nodeId: 'node', body: 'Wants to run a command' }]);
        expect(alerts(OTHER_HANDLE)).toHaveLength(1);
    });

    test('announces a wait with an envelope the pulsar worker accepts, and the ledger entry a read names', async () => {
        status('running', 'node', quiet);
        status('needs-you', 'node', quiet);
        await untilMorning();

        const [push] = pushes.filter((entry) => entry.pushType === 'alert' && entry.handle === subscription.handle);

        expect(push).toBeDefined();
        // The same rule as `sendPush` in apps/pulsar-worker/src/push.ts.
        const now = clock.now();
        expect(push!.issuedAt).toBeLessThanOrEqual(now + PUSH_MAX_CLOCK_SKEW_MS);
        expect(push!.issuedAt).toBeGreaterThanOrEqual(now - PUSH_MAX_AGE_MS);
        expect(push!.expiresAt).toBeGreaterThan(now);
        expect(push!.expiresAt).toBeGreaterThan(push!.issuedAt);
        expect(push!.expiresAt - push!.issuedAt).toBeLessThanOrEqual(PUSH_MAX_AGE_MS);
        expect(quiet.attention.snapshot()).toMatchObject([{ nodeId: 'node', issuedAt: push!.issuedAt, readThrough: 0 }]);
    });

    test.each(['idle', 'running'] as const)('says nothing for a wait that went %s in the night', async (next) => {
        status('running', 'node', quiet);
        status('needs-you', 'node', quiet);
        status(next, 'node', quiet);
        await untilMorning();
        expect(alerts()).toEqual([]);
    });

    test.each([
        ['idle', []],
        ['needs-you', [{ body: 'Wants to run a command' }]]
    ] as const)('tries a failed announcement again for a node that is %s by then', async (next, expected) => {
        status('running', 'node', quiet);
        status('needs-you', 'node', quiet);
        await quiet.settled();
        answer = 502;
        await untilMorning();
        answer = 204;
        status(next, 'node', quiet, next === 'needs-you' ? [shellRequest('bun test')] : undefined);
        clock.advance(5_000);
        await quiet.settled();
        expect(alerts()).toMatchObject([...expected]);
    });

    test('says nothing for a wait whose node is gone', async () => {
        status('running', 'node', quiet);
        status('needs-you', 'node', quiet);
        quiet.consume({ event: 'session.exit', payload: { sessionId: 'node', exitCode: 0 } });
        await untilMorning();
        expect(alerts()).toEqual([]);
    });

    describe('when chats stop on one usage limit in the night', () => {
        const RESET = MORNING + 3_600_000;

        const stopOnLimit = (chatId: string, resetsAt: number | null = RESET): void => {
            for (const value of ['running', 'error'] as const) {
                quiet.consume({
                    event: 'chat.event',
                    payload: {
                        chatId,
                        event: {
                            type: 'info',
                            info: {
                                chatId,
                                provider: 'codex',
                                account: 'blis',
                                cwd: home,
                                agentSessionId: 'cli',
                                model: null,
                                selection: { model: 'default', options: {} },
                                runtimeMode: 'supervised',
                                status: value,
                                running: true,
                                activeTurnId: value === 'running' ? 'turn' : null,
                                slashCommands: [],
                                usage: { contextTokens: 0, contextWindow: null, costUsd: 0, turns: 0 },
                                ...(value === 'error' ? { limit: { kind: 'usage' as const, ...(resetsAt === null ? {} : { resetsAt }) } } : {}),
                                createdAt: NOW
                            }
                        }
                    }
                });
            }
        };

        beforeEach(async () => {
            await auth.setPush(sessionId, { ...subscription, followAll: true, quietHours: hours });
        });

        test('send one push in the morning', async () => {
            stopOnLimit('chat-1');
            stopOnLimit('chat-2');
            await quiet.settled();
            expect(alerts()).toEqual([]);
            await untilMorning();
            expect(alerts()).toHaveLength(1);
        });

        test('send one push for a limit without a reset, even when its hour of quiet passed in the night', async () => {
            stopOnLimit('chat-1', null);
            await quiet.settled();
            clock.advance(2 * 3_600_000);
            stopOnLimit('chat-2', null);
            await quiet.settled();
            await untilMorning();
            expect(alerts()).toHaveLength(1);
        });
    });

    test('holds an alert the daemon raised, such as a failed task, and keeps one per node however often it was raised', async () => {
        quiet.alert('chat', 'node', 'Agent', 'First');
        quiet.alert('chat', 'node', 'Agent', 'Second');
        await quiet.settled();
        expect(alerts()).toEqual([]);
        await untilMorning();
        expect(alerts().map((alert) => alert.body)).toEqual(['Second']);
    });

    test('lets an alert someone asked for through', async () => {
        quiet.notify('chat', 'node', 'Agent', 'Look at this', { projectId: 'project', viewId: 'view' });
        await quiet.settled();
        expect(alerts().map((alert) => alert.body)).toEqual(['Look at this']);
    });

    test('drops a finished turn instead of announcing it later', async () => {
        await auth.setPush(sessionId, { ...subscription, notify: ['needs-you', 'turn'], quietHours: hours });
        status('running', 'node', quiet);
        status('idle', 'node', quiet);
        await untilMorning();
        expect(alerts()).toEqual([]);
        expect(armed.size).toBe(0);
    });

    test('says nothing for a node snoozed meanwhile', async () => {
        const snoozed = new Set<string>();
        quiet = open({ isSnoozed: (nodeId) => snoozed.has(nodeId), noteStatus: () => undefined, observe: () => () => undefined });
        status('running', 'node', quiet);
        status('needs-you', 'node', quiet);
        snoozed.add('node');
        await untilMorning();
        expect(alerts()).toEqual([]);
    });

    test('brings an approval back with a fresh expiry, and not one that was answered', async () => {
        quiet.consume(approvalFrame('node', 'answered'));
        quiet.consume(approvalFrame('node', 'open'));
        quiet.consume(approvalFrame('node', 'answered', { decision: 'allow' }));
        await quiet.settled();
        expect(alerts()).toEqual([]);
        await untilMorning();
        const sent = alerts();
        expect(sent).toMatchObject([{ kind: 'approval' }]);
        expect(sent[0]!.expiresAt).toBeGreaterThan(MORNING);
        expect(sent[0]!.expiresAt).toBeLessThanOrEqual(MORNING + 110_000);
    });

    test('arms no timer when nothing was held, and none once it was announced', async () => {
        status('running', 'node', quiet);
        status('idle', 'node', quiet);
        await quiet.settled();
        expect(armed.size).toBe(0);
        status('needs-you', 'node', quiet);
        await quiet.settled();
        expect(armed.size).toBe(1);
        await untilMorning();
        expect(armed.size).toBe(0);
    });

    test('hears nothing twice when it was not quiet', async () => {
        clock.advance(MORNING - clock.now());
        status('running', 'node', quiet);
        status('needs-you', 'node', quiet);
        await quiet.settled();
        expect(alerts()).toHaveLength(1);
        expect(armed.size).toBe(0);
    });

    test('new hours that no longer cover now announce what was held at once', async () => {
        status('running', 'node', quiet);
        status('needs-you', 'node', quiet);
        await quiet.settled();
        await auth.setPush(sessionId, { ...subscription, quietHours: { ...hours, start: '01:00', end: '02:00' } });
        quiet.subscriptionsChanged();
        await quiet.settled();
        expect(alerts()).toHaveLength(1);
    });

    test('keeps its hold when new hours still cover now', async () => {
        status('running', 'node', quiet);
        status('needs-you', 'node', quiet);
        await quiet.settled();
        await auth.setPush(sessionId, { ...subscription, quietHours: { ...hours, end: '08:00' } });
        quiet.subscriptionsChanged();
        await quiet.settled();
        clock.advance(MORNING - clock.now());
        await quiet.settled();
        expect(alerts()).toEqual([]);
        clock.advance(3_600_000);
        await quiet.settled();
        expect(alerts()).toHaveLength(1);
    });

    test('drops its hold when the device unsubscribes', async () => {
        status('running', 'node', quiet);
        status('needs-you', 'node', quiet);
        await quiet.settled();
        await auth.removePush(sessionId, subscription.handle);
        quiet.subscriptionsChanged();
        await untilMorning();
        expect(alerts()).toEqual([]);
        expect(armed.size).toBe(0);
    });

    test('keeps its Live Activities quiet and sends the counts again when the hours end', async () => {
        await auth.setPush(sessionId, { ...subscription, activities: true, activityScope: 'machine', quietHours: hours });
        status('running', 'node', quiet);
        await quiet.settled();
        expect(activities()).toEqual([]);
        await untilMorning();
        expect(activities()).toHaveLength(1);
    });
});

describe('a push that does not arrive', () => {
    const OTHER_HANDLE = 'o'.repeat(43);
    let clock: ManualClock;
    let otherSession: string;
    let flaky: PushService;
    let errors: unknown[];
    let tried: PushEnvelope[];
    /* What the address book answers, `null` for a machine without a network. */
    let answer: (push: PushEnvelope) => number | null;

    const advance = async (ms: number): Promise<void> => {
        clock.advance(ms);
        await flaky.settled();
    };

    const alerts = (handle = subscription.handle): Array<Record<string, unknown>> =>
        pushes.filter((push) => push.pushType === 'alert' && push.handle === handle).map((push) => decrypt(push) as Record<string, unknown>);

    const wait = async (requests?: AgentRequest[]): Promise<void> => {
        status('running', 'node', flaky);
        status('needs-you', 'node', flaky, requests);
        await flaky.settled();
    };

    beforeEach(async () => {
        clock = new ManualClock();
        clock.advance(NOW - clock.now());
        errors = [];
        tried = [];
        answer = () => null;
        otherSession = await admitClient(auth, generateKeyPair().publicKey, 'Tablet');
        await auth.setPush(otherSession, { ...subscription, handle: OTHER_HANDLE });
        flaky = new PushService({
            auth,
            identity: { id: 'machine', sign: (text) => signMessage(machine.privateKey, text) },
            now: () => clock.now(),
            clock,
            schedule: (delayMs, run) => {
                const timer = clock.setTimeout(run, delayMs);

                return () => clock.clearTimeout(timer);
            },
            send: async (push) => {
                tried.push(push);
                const code = answer(push);

                if (code === null) {
                    throw new Error('offline');
                }

                if (code < 300) {
                    pushes.push(push);
                }

                return code;
            },
            onError: (error) => errors.push(error)
        });
    });

    test('keeps no other device from its own', async () => {
        answer = (push) => (push.handle === OTHER_HANDLE ? 204 : null);
        await wait();
        expect(alerts()).toEqual([]);
        expect(alerts(OTHER_HANDLE)).toHaveLength(1);
        expect(errors).toHaveLength(1);
    });

    test('goes out once the network is back, and only to the device that missed it', async () => {
        answer = (push) => (push.handle === OTHER_HANDLE ? 204 : null);
        await wait();
        answer = () => 204;
        await advance(5_000);
        expect(alerts()).toMatchObject([{ kind: 'attention', nodeId: 'node' }]);
        await advance(PUSH_MAX_AGE_MS);
        expect(alerts()).toHaveLength(1);
        expect(alerts(OTHER_HANDLE)).toHaveLength(1);
    });

    for (const code of [429, 500, 502]) {
        test(`is tried again after a ${code} of the address book, in an envelope of its own`, async () => {
            await auth.removePush(otherSession, OTHER_HANDLE);
            answer = () => code;
            await wait();
            answer = () => 204;
            await advance(5_000);
            expect(alerts()).toHaveLength(1);
            expect(new Set(tried.map((push) => push.id)).size).toBe(2);
        });
    }

    test('is not tried again once the address book refused it', async () => {
        answer = () => 400;
        await wait();
        await advance(PUSH_MAX_AGE_MS);
        expect(tried).toHaveLength(2);
    });

    test('is given up after four tries, all while the alert is valid', async () => {
        await auth.removePush(otherSession, OTHER_HANDLE);
        await wait();

        for (let second = 0; second < 600; second += 5) {
            await advance(5_000);
        }

        expect(tried.map((push) => push.issuedAt)).toEqual([NOW, NOW, NOW, NOW]);
    });

    test('expires with the alert, so a machine that slept through the pauses sends nothing old', async () => {
        await wait();
        answer = () => 204;
        await advance(PUSH_MAX_AGE_MS);
        expect(alerts()).toEqual([]);
    });

    test('says what the node asks by then', async () => {
        await wait();
        answer = () => 204;
        status('needs-you', 'node', flaky, [shellRequest('bun test')]);
        await advance(5_000);
        expect(alerts()).toMatchObject([{ body: 'Wants to run a command' }]);
    });

    test('is dropped once the alert was read', async () => {
        await wait();
        answer = () => 204;
        flaky.read('node', flaky.attention.snapshot().find((entry) => entry.nodeId === 'node')!.issuedAt);
        await advance(5_000);
        expect(alerts()).toEqual([]);
    });

    test('is dropped once the node no longer waits', async () => {
        await wait();
        answer = () => 204;
        flaky.consume({ event: 'session.exit', payload: { sessionId: 'node', exitCode: 0 } });
        await advance(5_000);
        expect(alerts()).toEqual([]);
    });

    test('brings an open approval, and not one that was answered', async () => {
        flaky.consume(approvalFrame('open', 'request'));
        flaky.consume(approvalFrame('answered', 'request'));
        await flaky.settled();
        answer = () => 204;
        flaky.consume(approvalFrame('answered', 'request', { decision: 'allow' }));
        await advance(5_000);
        expect(alerts()).toMatchObject([{ kind: 'approval', nodeId: 'open', requestId: 'request' }]);
    });

    test('brings a request that came while the phone was connected, once it let go', async () => {
        await auth.removePush(otherSession, OTHER_HANDLE);
        answer = () => 204;
        const disconnect = flaky.connected(sessionId);
        flaky.consume(approvalFrame('node', 'request'));
        await advance(5_000);
        expect(alerts()).toEqual([]);
        disconnect();
        await advance(15_000);
        expect(alerts()).toMatchObject([{ kind: 'approval', requestId: 'request' }]);
    });

    test('stays quiet about a request answered on the connected phone', async () => {
        await auth.removePush(otherSession, OTHER_HANDLE);
        answer = () => 204;
        const disconnect = flaky.connected(sessionId);
        flaky.consume(approvalFrame('node', 'request'));
        await flaky.settled();
        flaky.consume(approvalFrame('node', 'request', { decision: 'allow' }));
        disconnect();
        await advance(PUSH_MAX_AGE_MS);
        expect(alerts()).toEqual([]);
    });

    test('does not replace a newer alert of the node that did arrive', async () => {
        await wait();
        answer = () => 204;
        flaky.consume(approvalFrame('node', 'request'));
        await flaky.settled();
        await advance(PUSH_MAX_AGE_MS / 2);
        expect(alerts().map((alert) => alert.kind)).toEqual(['approval']);
    });

    test('waits for a person who came to a desktop meanwhile, as any alert does', async () => {
        await wait();
        answer = () => 204;
        flaky.reportPresence('desktop', true);
        await advance(5_000);
        expect(alerts()).toEqual([]);
        await advance(54_000);
        flaky.reportPresence('desktop', true);
        expect(alerts()).toEqual([]);
        await advance(1_000);
        expect(alerts()).toHaveLength(1);
    });

    test('still goes out at a desktop when someone asked for it', async () => {
        flaky.reportPresence('desktop', true);
        flaky.notify('chat', 'node', 'Agent', 'Look at this', { projectId: 'project', viewId: 'view' });
        await flaky.settled();
        answer = () => 204;
        await advance(5_000);
        expect(alerts()).toMatchObject([{ body: 'Look at this' }]);
    });

    test('is not tried again for a finished turn', async () => {
        await auth.setPush(sessionId, { ...subscription, notify: ['turn'] });
        status('running', 'node', flaky);
        status('idle', 'node', flaky);
        await flaky.settled();
        answer = () => 204;
        await advance(PUSH_MAX_AGE_MS);
        expect(tried).toHaveLength(1);
    });
});

describe('a Live Activity during quiet work', () => {
    const MINUTE = 60_000;
    // The address book has an activity go stale this long after its last update.
    const STALE_MS = 15 * MINUTE;
    let clock: ManualClock;
    let calm: PushService;
    let answer: number;
    let refreshAnswer: number;
    let sent: { at: number; phase: string; updateOnly?: boolean }[];
    let tried: { at: number; updateOnly?: boolean }[];

    const pass = async (minutes: number): Promise<void> => {
        for (let minute = 0; minute < minutes; minute++) {
            clock.advance(MINUTE);
            await calm.settled();
        }
    };

    const gaps = (): number[] => sent.map((push, index) => (sent[index + 1]?.at ?? clock.now()) - push.at);

    beforeEach(async () => {
        clock = new ManualClock();
        clock.advance(NOW - clock.now());
        answer = 204;
        refreshAnswer = 204;
        sent = [];
        tried = [];
        await auth.setPush(sessionId, { ...subscription, follow: [], activities: true, activityScope: 'machine' });
        calm = new PushService({
            auth,
            identity: { id: 'machine', sign: (text) => signMessage(machine.privateKey, text) },
            now: () => clock.now(),
            clock,
            schedule: (delayMs, run) => {
                const timer = clock.setTimeout(run, delayMs);

                return () => clock.clearTimeout(timer);
            },
            send: async (push) => {
                if (push.pushType !== 'liveactivity') {
                    return 204;
                }

                const code = push.updateOnly ? refreshAnswer : answer;
                tried.push({ at: clock.now(), updateOnly: push.updateOnly });

                if (code < 300) {
                    pushes.push(push);
                    sent.push({ at: clock.now(), phase: push.activity.phase, updateOnly: push.updateOnly });
                }

                return code;
            }
        });
    });

    for (const value of ['running', 'needs-you'] as const) {
        test(`is refreshed before it goes stale while an agent is ${value}, a few times an hour`, async () => {
            status(value, 'node', calm);
            await calm.settled();
            await pass(60);
            expect(Math.max(...gaps())).toBeLessThan(STALE_MS);
            expect(sent.map((push) => push.phase)).toEqual(Array.from({ length: 7 }, () => value));
        });
    }

    test('only updates with a refresh, so one the person swiped away stays away until something changes', async () => {
        status('running', 'node', calm);
        await calm.settled();
        await pass(10);
        status('needs-you', 'node', calm);
        await calm.settled();
        expect(sent.map((push) => push.updateOnly)).toEqual([undefined, true, undefined]);
        expect(pushes.every((push) => verifySignature(machine.publicKey, pushMessage(push), push.signature))).toBe(true);
    });

    for (const [code, reason] of [
        [403, 'an address book that does not know the field refuses it'],
        [502, 'it fails']
    ] as const) {
        test(`never becomes an update that starts an activity when ${reason}`, async () => {
            refreshAnswer = code;
            status('running', 'node', calm);
            await calm.settled();
            await pass(10);
            calm.synchronizeActivities();
            await pass(20);
            expect(sent).toHaveLength(1);
            expect(tried.length).toBeGreaterThan(2);
            expect(tried.slice(1).every((push) => push.updateOnly)).toBe(true);
            expect(await auth.pushSubscriptions()).toHaveLength(1);
        });
    }

    test('keeps the round it started in, so a refresh never starts a second activity', async () => {
        status('running', 'node', calm);
        await calm.settled();
        await pass(30);
        const starts = pushes.map((push) => (push.pushType === 'liveactivity' ? push.activity.startedAt : null));
        expect(starts.length).toBeGreaterThan(1);
        expect(new Set(starts)).toEqual(new Set([NOW]));
    });

    test('counts from the last update, so work that changes often costs no refresh', async () => {
        for (let round = 0; round < 6; round++) {
            status(round % 2 === 0 ? 'running' : 'needs-you', 'node', calm);
            await pass(5);
        }

        expect(sent).toHaveLength(6);
    });

    test('gets no update once the work is done', async () => {
        status('running', 'node', calm);
        status('idle', 'node', calm);
        await calm.settled();
        await pass(60);
        expect(sent.map((push) => push.phase)).toEqual(['running', 'done']);
    });

    test('hears that the work is done once the address book answers again', async () => {
        status('running', 'node', calm);
        await calm.settled();
        answer = 502;
        status('idle', 'node', calm);
        await calm.settled();
        expect(sent.map((push) => push.phase)).toEqual(['running']);
        answer = 204;
        await pass(60);
        expect(sent.map((push) => push.phase)).toEqual(['running', 'done']);
    });

    test('gets another refresh in time when one fails', async () => {
        status('running', 'node', calm);
        await calm.settled();
        await pass(9);
        refreshAnswer = 502;
        await pass(2);
        refreshAnswer = 204;
        await pass(3);
        expect(sent).toHaveLength(2);
        expect(Math.max(...gaps())).toBeLessThan(STALE_MS);
    });

    test('is left alone in quiet hours and after the device turned it off', async () => {
        status('running', 'node', calm);
        await calm.settled();
        await auth.setPush(sessionId, { ...subscription, follow: [], activities: false });
        calm.subscriptionsChanged();
        await pass(30);
        expect(sent).toHaveLength(1);
        const quietHours = { days: [1, 2, 3, 4, 5, 6, 7], start: '00:00', end: '00:00', timeZone: 'UTC' };
        await auth.setPush(sessionId, { ...subscription, follow: [], activities: true, activityScope: 'machine', quietHours });
        calm.subscriptionsChanged();
        await pass(30);
        expect(sent).toHaveLength(1);
    });
});
