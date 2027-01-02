import type { Ledger, Place } from './ledger';

/** Three missed ticks. A longer silence means the machine slept or this process stood still, and nothing worked. */
export const LONGEST_GAP = 90_000;

interface Agent {
    readonly project: string;
    readonly node: string;
}

/** Which agents work where, and the time that went by since the ledger was last brought up to date. */
export class Tracker {
    readonly #ledger: Ledger;
    readonly #branchOf: (project: string, node: string) => string | null;
    readonly #agents = new Map<string, Agent>();
    #last: number | null = null;

    constructor(ledger: Ledger, branchOf: (project: string, node: string) => string | null) {
        this.#ledger = ledger;
        this.#branchOf = branchOf;
    }

    worksOn(project: string): boolean {
        return [...this.#agents.values()].some((agent) => agent.project === project);
    }

    /** Writes the time since the last call to the ledger. Call it before anything changes in who works where. */
    settle(now: number): void {
        const last = this.#last;

        this.#last = now;

        if (last !== null && now > last && now - last <= LONGEST_GAP) {
            this.#ledger.count(last, now, this.places());
        }
    }

    start(project: string, node: string, now: number): void {
        this.settle(now);
        this.#agents.set(agentId(project, node), { project, node });
    }

    stop(project: string, node: string, now: number): void {
        this.settle(now);
        this.#agents.delete(agentId(project, node));
    }

    /** Each branch at work once, however many agents work on it. */
    places(): Place[] {
        const places = new Map<string, Place>();

        for (const { project, node } of this.#agents.values()) {
            const branch = this.#branchOf(project, node);

            places.set(JSON.stringify([project, branch]), { project, branch });
        }

        return [...places.values()];
    }
}

export function agentId(project: string, node: string): string {
    return `${project}/${node}`;
}
