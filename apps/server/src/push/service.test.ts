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
    type ChatInfo,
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
    type PushEnvelope,
    type PushWidgetState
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
import type { WaitCard } from './wait-text.ts';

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

function sign(text: string): string {
    return signMessage(machine.privateKey, text);
}

/*
 * A service that records what it sends. Its timers run on `clock`, which stands still unless the test passes
 * one of its own: on the real clock, the retry of an alert would go out in a later test once the file takes long enough.
 */
function openPush(overrides: Partial<ConstructorParameters<typeof PushService>[0]> = {}, clock = new ManualClock()): PushService {
    return new PushService({
        auth,
        identity: { id: 'machine', sign },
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
        },
        ...overrides
    });
}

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

    service = openPush();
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

function chatInfo(value: AgentStatus, overrides: Partial<ChatInfo> = {}): Parameters<PushService['consume']>[0] {
    const info: ChatInfo = {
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
        createdAt: NOW,
        ...overrides
    };

    return { event: 'chat.event', payload: { chatId: info.chatId, event: { type: 'info', info } } };
}

function alertBodies(): unknown[] {
    return pushes.filter((push) => push.pushType === 'alert').map((push) => (decrypt(push) as { body: string }).body);
}

describe('offline push delivery', () => {
    for (const target of ['terminal', 'chat'] as const) {
        test(`${target} completion updates the machine activity without an alert and leaves the node unread`, async () => {
            await auth.setPush(sessionId, { ...subscription, activities: true, activityScope: 'machine' });
            for (const phase of ['running', 'idle'] as const) {
                if (target === 'terminal') {
                    status(phase);
                } else {
                    service.consume(chatInfo(phase));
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
        const other = openPush({ identity: { id: 'other-machine', sign } });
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
        service = openPush({ titleFor: (nodeId) => (nodeId === 'reviewer' ? 'Reviewer in Lead' : null) });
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

    test('an approval no card can hold leaves the wait to say that the chat needs a person', async () => {
        service.consume(approvalFrame('node', 'x'.repeat(257)));
        service.consume(chatInfo('needs-you'));
        await service.settled();

        expect(pushes.filter((push) => push.pushType === 'alert').map(decrypt)).toMatchObject([{ kind: 'attention' }]);
    });

    test('an approval of a chat with a very long title still reaches the phone', async () => {
        service = openPush({ titleFor: () => 'x'.repeat(400) });
        service.consume(approvalFrame('node', 'request'));
        await service.settled();

        expect(pushes.filter((push) => push.pushType === 'alert').map(decrypt)).toMatchObject([{ kind: 'approval', title: 'x'.repeat(160) }]);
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
        service.consume(chatInfo('needs-you', { requests: [question, approval] }));
        await service.settled();
        expect(alertBodies()).toEqual(['Asks a question, and 1 more']);
    });

    for (const [card, body] of [
        [{ kind: 'merge', hooks: 2 }, 'Wants to merge, runs 2 hooks'],
        [{ kind: 'merge', hooks: 1 }, 'Wants to merge, runs 1 hook'],
        [{ kind: 'launch' }, 'Wants to start a launch'],
        [{ kind: 'secret' }, 'Asks for a secret'],
        [{ kind: 'tunnel', action: 'add' }, 'Wants to open a public address'],
        [{ kind: 'tunnel', action: 'remove' }, 'Wants to change a tunnel'],
        [{ kind: 'project' }, 'Suggests a project']
    ] as const) {
        test(`a ${card.kind} card says "${body}"`, async () => {
            const cards: WaitCard[] = [];

            service = openPush({ cardsOf: (chatId) => (chatId === 'node' ? cards : []), titleFor: () => 'Release plan' });
            service.consume(chatInfo('running'));
            service.consume(chatInfo('needs-you'));
            // A merge, a tunnel and a launch hold the chat a step before their card stands.
            cards.push({ ...card, createdAt: NOW });
            await service.settled();

            expect(pushes.filter((push) => push.pushType === 'alert').map(decrypt)).toMatchObject([
                { kind: 'attention', title: 'Release plan', body, event: 'question' }
            ]);
        });
    }

    test('the oldest of a request and the cards leads, and the rest is counted', async () => {
        const request: ChatRequestSummary = {
            requestId: 'question',
            itemId: 'question',
            kind: 'question',
            createdAt: NOW,
            question: { questions: [{ id: 'q', header: 'Database', question: 'Which customer database?', choices: [], multiSelect: false }] }
        };
        const later: WaitCard[] = [
            { kind: 'secret', createdAt: NOW + 2 },
            { kind: 'launch', createdAt: NOW + 1 }
        ];

        for (const cards of [later, [{ kind: 'secret', createdAt: NOW - 1 }, ...later.slice(1)] as WaitCard[]]) {
            service = openPush({ cardsOf: () => cards });
            service.consume(chatInfo('running'));
            service.consume(chatInfo('needs-you', { requests: [request] }));
            await service.settled();
        }

        expect(alertBodies()).toEqual(['Asks a question, and 2 more', 'Asks for a secret, and 2 more']);
    });
});

describe('automatic machine activities', () => {
    const activities = () => pushes.filter((push) => push.pushType === 'liveactivity');
    const automatic = async () => auth.setPush(sessionId, { ...subscription, follow: [], followAll: true, activities: true, activityScope: 'machine' });

    test('each row keeps its own turn start through attention and resets on the next turn', async () => {
        await automatic();
        let now = NOW;
        const target = openPush({ now: () => now });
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
            const target = openPush({
                identity: { id, sign },
                machineName: () => id,
                activityNodes: () =>
                    (['running', 'needs-you', 'idle'] as const).map((status, index) => ({
                        nodeId: `agent-${index}`,
                        target: 'chat',
                        title: `Agent ${index}`,
                        status
                    }))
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
    const shown = openPush({ shows: (nodeId) => nodeId === 'node' });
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
    const timed = openPush({ now: () => now });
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
    const target = openPush({
        activityNodes: () => [
            { nodeId: 'first', target: 'terminal', title: 'Build app', status: 'running' },
            { nodeId: 'second', target: 'chat', title: 'Write tests', status: 'needs-you' },
            { nodeId: 'third', target: 'chat', title: 'Also running', status: 'running' },
            { nodeId: 'old', target: 'chat', title: 'Finished', status: 'idle' }
        ]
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

test('a machine card that ends says how many agents failed in its own round', async () => {
    await auth.setPush(sessionId, { ...subscription, activities: true, activityScope: 'machine' });
    const statuses = new Map<string, AgentStatus>();
    const target = openPush({
        activityNodes: () => [...statuses].map(([nodeId, agent]) => ({ nodeId, target: 'chat' as const, title: nodeId, status: agent }))
    });
    const report = (chatId: string, agent: AgentStatus, over: Partial<ChatInfo> = {}) => {
        statuses.set(chatId, agent);
        target.consume(chatInfo(agent, { ...over, chatId }));
    };
    const ended = async () => {
        await target.settled();
        return pushes.filter((push) => push.pushType === 'liveactivity').at(-1)!;
    };

    report('fails', 'running');
    report('works', 'running');
    report('fails', 'idle', { failure: { at: NOW, kind: 'error' } });
    expect((await ended()).activity.failedCount).toBeUndefined();
    report('works', 'idle');
    const failed = await ended();
    expect(failed.activity).toMatchObject({ phase: 'done', failedCount: 1 });
    expect(verifySignature(machine.publicKey, pushMessage(failed), failed.signature)).toBe(true);

    report('works', 'running');
    report('works', 'idle');
    const finished = await ended();
    expect(finished.activity.phase).toBe('done');
    expect(finished.activity.failedCount).toBeUndefined();

    report('works', 'running');
    report('works', 'idle', { failure: { at: NOW, kind: 'overload' }, limit: { kind: 'overload' } });
    expect((await ended()).activity.failedCount).toBeUndefined();
});

test('killing the last terminal ends its machine round before another terminal starts', async () => {
    await auth.setPush(sessionId, { ...subscription, activities: true, activityScope: 'machine' });
    const harness = await makeHarness();
    let now = NOW;
    const target = openPush({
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
            )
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
        watching = openPush({ targetOf: () => 'chat' }, clock);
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
        watching.consume(chatInfo('running', { background: running }));
        watching.consume(chatInfo('idle', { background: done }));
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
        watching.consume(chatInfo('running', { background: [monitor] }));
        runningTurn('agent', { taskIds: ['task-1'] });
        watching.consume(chatInfo('idle', { background: [monitor] }));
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

    test("a line's turn that failed as the Monitor ended pushes the error", async () => {
        turns += 1;
        runningTurn('agent');
        watching.consume(chatInfo('running', { background: [monitor] }));
        watching.consume(chatInfo('idle', { background: [], failure: { at: NOW, kind: 'error' } }));
        clock.advance(5_000);
        await watching.settled();

        expect(alertBodies()).toEqual(['The agent stopped with an error.']);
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
        snoozing = openPush({ snoozes });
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
        chosen = openPush({ projectOf: (nodeId) => (nodeId.startsWith('quiet') ? 'quiet-project' : 'project'), targetOf: () => 'chat' });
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
    let clock: ManualClock;
    let held: PushService;

    const advance = async (ms: number): Promise<void> => {
        clock.advance(ms);
        await held.settled();
    };

    beforeEach(() => {
        clock = new ManualClock();
        clock.advance(NOW - clock.now());
        held = openPush({ now: () => clock.now() }, clock);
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
    let clock: ManualClock;
    let resumes: boolean;
    let snoozed: Set<string>;
    let answer: number;
    let limited: PushService;

    const advance = async (ms: number): Promise<void> => {
        clock.advance(ms);
        await limited.settled();
    };

    const stop = (chatId: string, limit: ChatTurnLimit, account = 'blis'): void => {
        const chat = { chatId, provider: 'codex', account } as const;

        limited.consume(chatInfo('running', chat));
        limited.consume(chatInfo('error', { ...chat, limit }));
    };

    const alerts = (): Record<string, unknown>[] => pushes.filter((push) => push.pushType === 'alert').map((push) => decrypt(push) as Record<string, unknown>);

    beforeEach(async () => {
        clock = new ManualClock();
        clock.advance(NOW - clock.now());
        resumes = false;
        snoozed = new Set();
        answer = 204;
        await auth.setPush(sessionId, { ...subscription, followAll: true, notify: ['needs-you', 'turn'] });
        limited = openPush(
            {
                now: () => clock.now(),
                send: async (push) => {
                    if (answer < 300) {
                        pushes.push(push);
                    }

                    return answer;
                },
                snoozes: { isSnoozed: (nodeId) => snoozed.has(nodeId), noteStatus: () => undefined, observe: () => () => undefined },
                limitContext: () => ({
                    providerName: 'Codex',
                    accountLabel: 'Blis',
                    windows: [{ id: 'weekly', kind: 'weekly', label: 'Weekly', used: 1, resetsAt: RESET, durationMs: null }],
                    resumes
                })
            },
            clock
        );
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

    test('an overload keeps the finished-turn push, which says that the model is overloaded', async () => {
        stop('chat', { kind: 'overload' });
        await limited.settled();
        expect(alerts()).toMatchObject([{ kind: 'turn', event: 'finished', body: 'The agent stopped because the model is overloaded.' }]);
    });

    test('an idle chat whose turn failed pushes an error, one stopped on an overload says so without one, and one on a usage limit only its limit', async () => {
        const end = (chatId: string, ended: Partial<ChatInfo>): void => {
            limited.consume(chatInfo('running', { chatId }));
            limited.consume(chatInfo('idle', { chatId, ...ended }));
        };

        end('failed', { failure: { at: NOW, kind: 'error' } });
        end('busy', { failure: { at: NOW, kind: 'overload' }, limit: { kind: 'overload' } });
        end('limited', { failure: { at: NOW, kind: 'usage' }, limit: { kind: 'usage', resetsAt: RESET } });
        end('stopped', {});
        await limited.settled();

        expect(alerts().map(({ nodeId, event }) => [nodeId, event])).toEqual([
            ['failed', 'error'],
            ['busy', 'finished'],
            ['limited', 'limit'],
            ['stopped', 'finished']
        ]);
        expect(alerts()[0]).toMatchObject({ kind: 'turn', body: 'The agent stopped with an error.' });
        expect(alerts()[1]).toMatchObject({ kind: 'turn', body: 'The agent stopped because the model is overloaded.' });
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
            limited.consume(chatInfo('running', { chatId: 'followed', provider: 'codex', account: 'blis' }));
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
        openPush(
            {
                now: () => clock.now(),
                clock: watched,
                send: async (push) => {
                    if (answer < 300) {
                        pushes.push(push);
                    }

                    return answer;
                },
                snoozes
            },
            clock
        );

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
            const chat = { chatId, provider: 'codex', account: 'blis' } as const;

            quiet.consume(chatInfo('running', chat));
            quiet.consume(chatInfo('error', { ...chat, limit: { kind: 'usage', ...(resetsAt === null ? {} : { resetsAt }) } }));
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
        flaky = openPush(
            {
                now: () => clock.now(),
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
            },
            clock
        );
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
        calm = openPush(
            {
                now: () => clock.now(),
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
            },
            clock
        );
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

describe('the widgets of a phone', () => {
    const MINUTE = 60_000;
    const places: Record<string, { nodeId: string; projectId: string; viewId: string }> = {
        node: { nodeId: 'node', projectId: 'app', viewId: 'node' },
        pinned: { nodeId: 'pinned', projectId: 'app', viewId: 'canvas' },
        hidden: { nodeId: 'node', projectId: 'app', viewId: 'node' },
        site: { nodeId: 'site', projectId: 'site', viewId: 'site' }
    };
    let clock: ManualClock;
    let live: PushService;

    const pass = async (ms: number, step = MINUTE): Promise<void> => {
        for (let passed = 0; passed < ms; passed += step) {
            clock.advance(Math.min(step, ms - passed));
            await live.settled();
        }
    };

    const told = () => pushes.map((push) => ({ type: push.pushType, widgets: (decrypt(push) as { widgets?: PushWidgetState }).widgets }));

    const open = (overrides: Partial<ConstructorParameters<typeof PushService>[0]> = {}): PushService =>
        openPush({ now: () => clock.now(), placeOf: (nodeId) => places[nodeId] ?? null, ...overrides }, clock);

    beforeEach(async () => {
        clock = new ManualClock();
        clock.advance(NOW - clock.now());
        await auth.setPush(sessionId, { ...subscription, follow: [], followAll: true, readSync: true, widgets: true });
        live = open();
    });

    test('an alert carries who waits and who works, with what is asked and since when', async () => {
        status('running', 'pinned', live);
        status('running', 'site', live);
        clock.advance(1_000);
        status('needs-you', 'node', live, [shellRequest('rm -rf secret')]);
        await live.settled();
        expect(told()).toEqual([
            {
                type: 'alert',
                widgets: {
                    at: NOW + 1_000,
                    projects: [
                        {
                            id: 'app',
                            waiting: [{ nodeId: 'node', target: 'terminal', title: 'Secret project', ask: { kind: 'command' } }],
                            working: [{ viewId: 'canvas', count: 1, since: NOW }]
                        },
                        { id: 'site', waiting: [], working: [{ viewId: 'site', count: 1, since: NOW }] }
                    ]
                }
            }
        ]);
        // What the alert told needs no push of its own.
        await pass(30 * MINUTE);
        expect(pushes.length).toBe(1);
    });

    test('the one request a chat waits on can be answered from a widget, as long as it shows whole', async () => {
        const approval = () => told().at(-1)?.widgets?.projects[0]?.waiting[0]?.approval;

        live.consume(chatInfo('needs-you'));
        live.consume(approvalFrame('node', 'first', { reason: 'It leaves the folder' }));
        await pass(MINUTE);
        expect(approval()).toEqual({ nodeId: 'node', requestId: 'first', text: 'Bash: Run test\nIt leaves the folder' });

        live.consume(approvalFrame('node', 'second'));
        await pass(30 * MINUTE);
        expect(approval()).toBeUndefined();

        live.consume(approvalFrame('node', 'first', { decision: 'allow' }));
        await pass(30 * MINUTE);
        expect(approval()?.requestId).toBe('second');

        live.consume(approvalFrame('node', 'second', { decision: 'allow' }));
        live.consume(approvalFrame('node', 'long', { description: 'rm '.repeat(60) }));
        await pass(30 * MINUTE);
        expect(told().at(-1)?.widgets?.projects[0]?.waiting.length).toBe(1);
        expect(approval()).toBeUndefined();
    });

    test('a device that did not ask gets neither', async () => {
        await auth.setPush(sessionId, { ...subscription, followAll: true });
        status('running', 'site', live);
        status('needs-you', 'node', live);
        await pass(30 * MINUTE);
        expect(told()).toEqual([{ type: 'alert', widgets: undefined }]);
    });

    test('a change without an alert goes out silently once it settled, and then at most three times an hour', async () => {
        status('running', 'site', live);
        status('running', 'pinned', live);
        await pass(5_000, 5_000);
        expect(told().map(({ type, widgets }) => [type, widgets?.projects.map((project) => project.id)])).toEqual([['background', ['site', 'app']]]);

        for (let round = 0; round < 60; round++) {
            status(round % 2 ? 'running' : 'idle', 'site', live);
            await pass(MINUTE);
        }

        expect(pushes.length).toBe(4);
    });

    test('a state that came back to what the widgets show sends nothing', async () => {
        status('running', 'site', live);
        await pass(MINUTE);
        status('needs-you', 'pinned', live);
        status('running', 'pinned', live);
        status('idle', 'pinned', live);
        await live.settled();
        pushes = [];
        await pass(60 * MINUTE);
        expect(pushes.length).toBeLessThan(2);
        expect(told().every(({ widgets }) => widgets!.projects.length === 1)).toBe(true);
    });

    test('a read takes the wait off in the same push', async () => {
        status('needs-you', 'node', live);
        await live.settled();
        status('running', 'node', live);
        await live.settled();
        expect(told().map(({ type, widgets }) => [type, widgets?.projects[0]?.waiting.length, widgets?.projects[0]?.working.length])).toEqual([
            ['alert', 1, 0],
            ['background', 0, 1]
        ]);
    });

    test('a phone with the app open hears nothing, and is told again once it let go', async () => {
        status('running', 'site', live);
        await pass(MINUTE);
        const close = live.connected(sessionId);
        status('idle', 'site', live);
        await pass(60 * MINUTE);
        expect(pushes.length).toBe(1);
        close();
        await pass(MINUTE);
        expect(told().at(-1)?.widgets?.projects).toEqual([]);
    });

    test('goes out in quiet hours and with a person at a desktop, which hold alerts only', async () => {
        await auth.setPush(sessionId, {
            ...subscription,
            followAll: true,
            widgets: true,
            quietHours: { days: [1, 2, 3, 4, 5, 6, 7], start: '00:00', end: '00:00', timeZone: 'UTC' }
        });
        live.reportPresence('desk', true);
        status('needs-you', 'node', live);
        await pass(5_000, 5_000);
        expect(told().map(({ type }) => type)).toEqual(['background']);
    });

    test('a snoozed wait is left out', async () => {
        const snoozes = new SnoozeStore({ clock });
        live = open({ snoozes });
        status('needs-you', 'node', live);
        status('running', 'site', live);
        await live.settled();
        snoozes.set('app', 'node', clock.now() + 60 * MINUTE);
        await pass(30 * MINUTE);
        expect(
            told()
                .at(-1)
                ?.widgets?.projects.map((project) => project.id)
        ).toEqual(['site']);
    });

    test('an alert that leaves no room goes out whole, and the state follows alone', async () => {
        const many = Array.from({ length: 18 }, (_, index) => `chat-05F283A7-312E-40A5-9264-E24AE09158${10 + index}`);

        live = open({
            placeOf: (nodeId) => (many.includes(nodeId) ? { nodeId, projectId: 'app', viewId: nodeId } : null),
            titleFor: () => 'A long title '.repeat(10)
        });

        for (const nodeId of many) {
            status('running', nodeId, live);
        }

        live.notify('chat', many[0]!, 'Title', 'words '.repeat(80), { projectId: 'app', viewId: many[0]! });
        await live.settled();
        expect(told()).toEqual([{ type: 'alert', widgets: undefined }]);
        expect(alertBodies()).toEqual(['words '.repeat(80)]);
        await pass(5_000, 5_000);
        expect(told()[1]?.widgets?.projects[0]?.working.length).toBe(18);
    });
});
