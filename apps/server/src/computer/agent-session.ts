import type { ComputerSessionMode } from '@ruimte/contracts';
import type { z } from 'zod';
import { PERSON_HOLD_CODES, type PersonHoldCode } from '../person-hold.ts';
import type { AppRef } from './approvals.ts';
import type { HelperRequest, HelperSession } from './helper-protocol.ts';
import type { ComputerHelper, FilmReader } from './helper.ts';
import type { SessionPresence } from './presence.ts';
import type { ComputerTurn } from './sequence.ts';
import type { RememberedTree } from './tree-diff.ts';

/* How the person tells agents at work apart: the name of the chat and the color of its project. */
interface AgentTag {
    name: string | null;
    color: string | null;
}

/* What the machine keeps for the agent of one chat or terminal, from its first call until its node goes. */
export class AgentSession {
    readonly nodeId: string;
    readonly presence: SessionPresence;
    private readonly helper: ComputerHelper;
    tag: AgentTag = { name: null, color: null };
    turn: ComputerTurn | null = null;
    sequencing = false;
    actionNumber = 0;
    // The app it operated last, while its session runs.
    app: AppRef | null = null;
    // The agent has not heard of the person's last stop yet.
    stopped = false;
    // A stop of its own was handled since the helper last answered, so a stop of all in that answer is the same one.
    knowsStop = false;
    // The helper forgetting that stop; a call waits for it, or the helper would refuse it for that stop too.
    clearing: Promise<void> = Promise.resolve();
    // The last whole tree the agent got per app. Kept here and not in the helper, since only the daemon knows what the agent was given.
    readonly trees = new Map<string, RememberedTree>();
    // Its session in the helper as last heard, and its place among the ones that run, the oldest first.
    session: HelperSession | null = null;
    order = 0;

    constructor(nodeId: string, helper: ComputerHelper, presence: SessionPresence) {
        this.nodeId = nodeId;
        this.helper = helper;
        this.presence = presence;
    }

    /* A request about this agent's own session, to a helper that runs; null when none does. */
    ask<Schema extends z.ZodType>(request: HelperRequest, schema: Schema, canSend?: () => void): Promise<z.infer<Schema> | null> {
        const { name, color } = this.tag;

        return this.helper.ask({ ...request, agent: this.nodeId, ...(name === null ? {} : { name }), ...(color === null ? {} : { color }) }, schema, canSend);
    }

    /* Films the window it works in, until the result is called. */
    film(film: string, width: number, reader: FilmReader): Promise<() => void> {
        return this.helper.film({ command: 'film', agent: this.nodeId, film, width }, reader);
    }

    /* How the person holds this agent, or null while it may go on. */
    get heldCode(): PersonHoldCode | null {
        const mode: ComputerSessionMode = this.session?.active === true ? this.session.mode : 'running';

        return mode === 'running' ? null : PERSON_HOLD_CODES[mode];
    }
}
