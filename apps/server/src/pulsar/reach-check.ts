import { networkInterfaces } from 'node:os';
import type { Clock } from '@adecore/agents/coordination';
import type { ReachCause, ReachCheck, ReachFacts, ReachProbe } from '@ruimte/contracts';
import type { IceServer } from '@ruimte/pulsar';
import { iceTargets, probeTarget, type IceTarget } from './ice-probe.ts';
import { classifyReach, reachAdvice } from './reach-classify.ts';

// More servers than a broker hands out; each is one short exchange, all at once.
const MAX_TARGETS = 8;

// A broker that flaps reconnects within seconds; checking on each of those would only send the same packets again.
export const AUTOMATIC_GAP_MS = 10_000;

const MINUTE_MS = 60_000;

// The pauses before a refused machine asks the relay again; the last one repeats for as long as it refuses.
export const RETRY_PAUSES_MS = [1, 5, 15, 30].map((minutes) => minutes * MINUTE_MS);

// A refusal passes on the relay's side, which no event tells this machine about.
const RETRIED_CAUSES: ReadonlySet<string> = new Set<ReachCause>(['turn-refused', 'turn-full']);

export interface ReachCheckerOptions {
    broker(): ReachFacts['broker'];
    /* The STUN servers of the machine and every server the broker handed out, credentials included. */
    iceServers(): IceServer[];
    granted(): boolean;
    lanDoor(): ReachFacts['lanDoor'];
    tunnel(): Promise<string | null>;
    probe?(target: IceTarget): Promise<ReachProbe>;
    /* What the network looks like, compared between checks; a machine on another network checks again when asked. */
    network?(): string;
    clock: Clock;
    log?: Pick<Console, 'log' | 'warn'>;
}

/* The interfaces and their addresses, which change when the machine joins another network or a VPN comes up. */
function networkFingerprint(): string {
    return Object.entries(networkInterfaces())
        .flatMap(([name, entries]) => (entries ?? []).filter((entry) => !entry.internal).map((entry) => `${name}=${entry.address}`))
        .sort()
        .join(',');
}

/*
 * Whether other devices reach this machine, checked when the broker took it, when a person asks and
 * when its network changed since the last check. A network change is noticed when the broker
 * reconnects, which a new network makes it do, or when the check is read. Only a refusal by the relay
 * is checked again on a clock, until the relay takes the machine or the broker is gone; a reconnect
 * checks anyway.
 */
export class ReachChecker {
    private readonly options: ReachCheckerOptions;
    private last: ReachCheck | null = null;
    private lastNetwork: string | null = null;
    private running: Promise<ReachCheck> | null = null;
    private retryTimer: unknown = null;
    private retries = 0;
    private stopped = false;

    constructor(options: ReachCheckerOptions) {
        this.options = options;
    }

    /* A fresh check; one that is already running is the answer for everyone who asks meanwhile. */
    check(): Promise<ReachCheck> {
        this.running ??= this.run().finally(() => {
            this.running = null;
        });
        return this.running;
    }

    /* The last check, or a new one when there is none yet or the network is not the one it ran on. */
    async current(): Promise<ReachCheck> {
        if (this.last === null || this.network() !== this.lastNetwork) {
            return await this.check();
        }
        return this.last;
    }

    /*
     * The broker took this machine and answered for its ICE servers. A check right after the last one is skipped, unless
     * that one ran before the broker did so. A check that is still running may have, which it tells once it is done.
     */
    brokerSettled(): void {
        if (this.running !== null) {
            const again = (): void => this.brokerSettled();
            void this.running.then(again, again);
            return;
        }
        const now = this.options.clock.now();
        if (this.last !== null && this.sawBroker(this.last) && now - this.last.checkedAt < AUTOMATIC_GAP_MS && this.network() === this.lastNetwork) {
            return;
        }
        void this.check().catch((e: unknown) => (this.options.log ?? console).warn('Checking whether other devices reach this machine failed:', e));
    }

    stop(): void {
        this.stopped = true;
        this.scheduleRetry();
    }

    /* The one pending retry, set anew after every check, so a check for another reason pushes it back. */
    private scheduleRetry(): void {
        if (this.retryTimer !== null) {
            this.options.clock.clearTimeout(this.retryTimer);
            this.retryTimer = null;
        }

        if (this.stopped || this.last === null || !RETRIED_CAUSES.has(this.last.cause)) {
            this.retries = 0;

            return;
        }

        const pause = RETRY_PAUSES_MS[Math.min(this.retries, RETRY_PAUSES_MS.length - 1)]!;

        this.retryTimer = this.options.clock.setTimeout(() => this.retry(), pause);
    }

    private retry(): void {
        this.retryTimer = null;

        if (!this.options.broker().connected) {
            this.retries = 0;

            return;
        }

        this.retries += 1;

        void this.check().catch((e: unknown) => {
            (this.options.log ?? console).warn('Checking again whether other devices reach this machine failed:', e);
            this.scheduleRetry();
        });
    }

    private sawBroker({ facts }: ReachCheck): boolean {
        return facts.broker.connected && facts.granted === this.options.granted();
    }

    private async run(): Promise<ReachCheck> {
        const network = this.network();
        const probe = this.options.probe ?? ((target: IceTarget) => probeTarget(target));
        const broker = this.options.broker();
        const targets = broker.connected ? dedupe(iceTargets(this.options.iceServers())).slice(0, MAX_TARGETS) : [];
        const [probes, tunnel] = await Promise.all([Promise.all(targets.map(probe)), this.options.tunnel()]);
        const facts: ReachFacts = { broker, granted: this.options.granted(), probes, lanDoor: this.options.lanDoor(), tunnel };
        const verdict = classifyReach(facts);
        const check: ReachCheck = { checkedAt: this.options.clock.now(), ...verdict, facts };
        if (this.last?.cause !== check.cause) {
            const { problem, fix } = reachAdvice(check.cause, facts);
            (this.options.log ?? console).log([problem, fix, refusals(probes)].filter((part) => part !== null).join(' '));
        }
        this.last = check;
        this.lastNetwork = network;
        this.scheduleRetry();
        return check;
    }

    private network(): string {
        return (this.options.network ?? networkFingerprint)();
    }
}

/* What each server that refused said, since one cause covers wrong credentials and a relay that is full. */
function refusals(probes: readonly ReachProbe[]): string | null {
    const refused = probes.filter((probe) => probe.outcome === 'refused');

    if (refused.length === 0) {
        return null;
    }

    return `Refused: ${refused.map((probe) => `${probe.url} over ${probe.transport} (${probe.error ?? 'no reason'})`).join(', ')}.`;
}

function dedupe(targets: IceTarget[]): IceTarget[] {
    const seen = new Set<string>();
    return targets.filter((target) => {
        const key = `${target.kind}:${target.transport}:${target.host}:${target.port}`;
        if (seen.has(key)) {
            return false;
        }
        seen.add(key);
        return true;
    });
}
