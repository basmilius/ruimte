import { LanDoorSchema, localSecretMac, machineProofMessage } from '@ruimte/pulsar';
import { z } from 'zod';
import { KeepAwakeModeSchema } from './keep-awake.ts';
import { ReachCheckSchema } from './reach.ts';

/*
 * The HTTP routes a daemon answers beside the socket, asked by the desktop shell and by
 * `ruimte service` before they start, restart or update a daemon. They are a wire like any other:
 * the asker is often a different release than the daemon that answers.
 */

export const MACHINE_HEALTH_PATH = '/health';

// The desktop app's own origin is the pulsar package's, since the Workers allow it too.
export { DESKTOP_APP_ORIGIN, DESKTOP_APP_SCHEME } from '@ruimte/pulsar';

export const MACHINE_WORK_PATH = '/machine/work';
/* Where the desktop app hands the OpenAI key from its settings to the daemon's Voice, local secret only. */
export const MACHINE_VOICE_KEY_PATH = '/machine/voice-key';

export const HealthResultSchema = z.object({
    /*
     * Always true. This is what says a Ruimte daemon answers rather than any server that happens to
     * hold the port, so a reader that skips it may attach to something else entirely.
     */
    ok: z.literal(true),
    version: z.string().min(1),
    /* The id `apps/server/scripts/compile.ts` stamps into the binary; absent in a checkout. */
    build: z.string().min(1).nullish(),
    /* Whether launchd or systemd started this daemon. */
    service: z.boolean().optional(),
    /*
     * True while the daemon holds the port and wires itself, when it answers this path with status 503
     * and nothing else yet. It is this machine, so a reader waits for it instead of taking the port for another program.
     */
    starting: z.boolean().optional()
});
export type HealthResult = z.infer<typeof HealthResultSchema>;

/* The build behind a port, as everything that compares two of them reads it. */
export interface BuildIdentity {
    version: string;
    build: string | null;
}

/* Null for anything that is not a daemon's `/health`, an empty build read as none. */
export function buildIdentityOf(body: unknown): BuildIdentity | null {
    const parsed = HealthResultSchema.safeParse(body);
    if (!parsed.success) {
        return null;
    }
    return { version: parsed.data.version, build: parsed.data.build ?? null };
}

const CountSchema = z.number().int().nonnegative();

/*
 * What runs on a machine and a daemon that stops would cut short. Asked by the daemon before it updates itself and by
 * the desktop app before it restarts the service onto a new binary, so both mean the same by idle.
 */
export const MachineWorkSchema = z.object({
    /* Shells with something running in them other than the shell, and no agent in a turn. */
    terminals: CountSchema,
    /* Terminal agents in a turn (or waiting on a person inside one) and chats with a turn in flight. */
    agents: CountSchema,
    /* The part of both that goes on when the daemon is replaced; absent from a machine that keeps none. */
    kept: z.object({ terminals: CountSchema, agents: CountSchema }).optional()
});
export type MachineWork = z.infer<typeof MachineWorkSchema>;

/* The work that ends when the daemon is replaced; the rest goes on under the next one. */
export function endsOnRestart({ terminals, agents, kept }: MachineWork): MachineWork {
    return { terminals: terminals - (kept?.terminals ?? 0), agents: agents - (kept?.agents ?? 0) };
}

/* Null when the body is not a work count, such as the 404 of a service build from before this route. */
export function machineWorkOf(body: unknown): MachineWork | null {
    const parsed = MachineWorkSchema.safeParse(body);
    return parsed.success ? parsed.data : null;
}

export function isIdle(work: MachineWork): boolean {
    return work.terminals === 0 && work.agents === 0;
}

/*
 * How clients reach a daemon, which `ruimte status` asks on the local secret: what the app shows under
 * Settings, Machines, for a terminal on a machine without the app.
 */
export const MACHINE_STATUS_PATH = '/machine/status';

/* Asks the daemon, on the local secret, to stop as a signal would: Windows has no signal a process can answer. */
export const MACHINE_SHUTDOWN_PATH = '/machine/shutdown';

/* Tells the daemon, on the local secret, that the stop which comes next makes way for another one, so its terminals go on under that one. */
export const MACHINE_HAND_OVER_PATH = '/machine/hand-over';

// `GET /machine/status?check=1` checks whether other devices reach the machine before it answers.
export const MACHINE_STATUS_CHECK_QUERY = 'check';

export const MachineStatusSchema = z.object({
    version: z.string().min(1),
    service: z.boolean(),
    label: z.string(),
    // Whether the machine is on an address book account; which one is for the app to show, not a terminal.
    onAccount: z.boolean(),
    // The broker the machine announces itself to, null when it is on none, and whether that broker took its signature.
    broker: z.object({ url: z.string().nullable(), connected: z.boolean() }),
    // The door on the local network, null while it is closed, and whether `--no-lan` closed it.
    lan: LanDoorSchema.nullable(),
    lanDoorFixed: z.boolean(),
    /* Keep awake as it stands and whether it holds right now. `lid` is null where the closed-lid mode is not
       offered. Absent from a daemon older than this field, which `ruimte status` then says nothing about. */
    keepAwake: z
        .object({
            mode: KeepAwakeModeSchema,
            onBattery: z.boolean(),
            holding: z.boolean(),
            lid: z.object({ on: z.boolean(), rule: z.boolean(), holding: z.boolean() }).nullable()
        })
        .optional(),
    // Whether other devices reach it and, if not, why; null before the first check. Absent from a daemon older than the check.
    reach: ReachCheckSchema.nullable().optional()
});
export type MachineStatus = z.infer<typeof MachineStatusSchema>;

/*
 * Where `ruimte notify` has the daemon raise a notification on the local secret, the way an agent's
 * `alert` does from its own node: the push opens that node, so a notification always names one.
 */
export const MACHINE_NOTIFY_PATH = '/machine/notify';

export const MACHINE_NOTIFY_MAX_TEXT = 500;

export const MachineNotifyRequestSchema = z.object({ nodeId: z.string().min(1), text: z.string().trim().min(1).max(MACHINE_NOTIFY_MAX_TEXT) });

/* What a refused notification answers beside its status: `node-not-found` for a node no project holds. */
export const MachineNotifyRefusalSchema = z.object({ code: z.string(), message: z.string() });

/* What `ruimte login` has the machine sign, on the local secret: a request to link the machine, then its registration on the account the person approved. */
export const MACHINE_LINK_PATH = '/machine/link-request';
export const MACHINE_REGISTRATION_PATH = '/machine/registration';

/* What `ruimte logout` asks: the machine leaves its account, as `endpoint.leaveAccount` does for the app. */
export const MACHINE_LEAVE_ACCOUNT_PATH = '/machine/leave-account';

/* What `ruimte extension dev` asks, on the local secret: run a folder as an extension here, and stop. */
export const EXTENSION_LINK_PATH = '/extensions/link';
export const EXTENSION_UNLINK_PATH = '/extensions/unlink';

/*
 * Where a daemon proves it holds the local secret of its home without showing it. The desktop shell
 * asks before it sends that secret anywhere or loads a page from the port, since whatever got the
 * port first answers `/health` as readily as the daemon does.
 */
export const MACHINE_PROOF_PATH = '/machine/proof';

export const MachineProofRequestSchema = z.object({ nonce: z.string().min(16).max(256) });

export const MachineProofResultSchema = z.object({ proof: z.string().min(1) });

/* What the daemon answers a nonce with: the local secret's HMAC over this port and that nonce. */
export function localProofOf(secret: string, port: number, nonce: string): Promise<string> {
    return localSecretMac(secret, machineProofMessage(port, nonce));
}

/* Whether a reply to the proof request was made with this secret, for this port and this nonce. */
export async function isLocalProof(body: unknown, secret: string, port: number, nonce: string): Promise<boolean> {
    const parsed = MachineProofResultSchema.safeParse(body);
    return parsed.success && parsed.data.proof === (await localProofOf(secret, port, nonce));
}
