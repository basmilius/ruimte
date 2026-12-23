import type { Ledger, Place } from './ledger';

/** Three missed ticks. A longer silence means the machine slept or this process stood still, and nothing worked. */
export const LONGEST_GAP = 90_000;

/** An agent that says nothing for this long lost its last status somewhere, such as in a restart. */
export const LONGEST_SILENCE = 12 * 60 * 60_000;

interface Agent {
    readonly project: string;
    readonly node: string;
    /** When something last said that it works. */
    heard: number;
    /** Its status is running, but only for a command it left behind. */
    waiting: boolean;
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

    get agents(): Agent[] {
        return [...this.#agents.values()];
    }

    /** Writes the time since the last call to the ledger. Call it before anything changes in who works where. */
    settle(now: number): void {
        const last = this.#last;

        this.#last = now;

        if (last !== null && now > last && now - last <= LONGEST_GAP) {
            this.#ledger.count(last, now, this.places());
        }

        for (const [id, agent] of this.#agents) {
            if (now - agent.heard > LONGEST_SILENCE) {
                this.#agents.delete(id);
            }
        }
    }

    start(project: string, node: string, now: number): void {
        this.settle(now);
        this.#agents.set(agentId(project, node), { project, node, heard: now, waiting: false });
    }

    stop(project: string, node: string, now: number): void {
        this.settle(now);
        this.#agents.delete(agentId(project, node));
    }

    /** What a look at the agent found, between two changes of its status. */
    report(project: string, node: string, works: boolean, now: number): void {
        const agent = this.#agents.get(agentId(project, node));

        if (agent === undefined) {
            return;
        }

        if (agent.waiting === works) {
            this.settle(now);
            agent.waiting = !works;
        }

        agent.heard = now;
    }

    /** Each branch at work once, however many agents work on it. */
    places(): Place[] {
        const places = new Map<string, Place>();

        for (const { project, node, waiting } of this.#agents.values()) {
            if (!waiting) {
                const branch = this.#branchOf(project, node);

                places.set(JSON.stringify([project, branch]), { project, branch });
            }
        }

        return [...places.values()];
    }
}

export function agentId(project: string, node: string): string {
    return `${project}/${node}`;
}
