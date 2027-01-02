import { AgentInfoSchema, AgentLaunchSchema, RuntimeModeSchema } from '@ruimte/contracts';
import { z } from 'zod';

/*
 * What a daemon leaves with a shell that outlives it, so the next one goes on with the same session.
 * It is kept in the memory of the process that holds the shell and never on disk, since it holds the
 * session's hook token. The next daemon may be another build, so a field is only ever added, as optional.
 */
const SessionNoteSchema = z.object({
    sessionId: z.string(),
    shell: z.string(),
    plainShell: z.boolean(),
    cwd: z.string(),
    createdAt: z.number(),
    hookToken: z.string(),
    launch: AgentLaunchSchema.nullable(),
    agent: AgentInfoSchema.nullable(),
    reportedMode: RuntimeModeSchema.nullable(),
    heardAt: z.number().nullable().default(null),
    heldCommand: z.string().nullable(),
    handedBack: z.boolean(),
    // The agents of the session, subagents included, whose question still waits on the person.
    waiting: z.array(z.string()),
    editor: z.object({ directory: z.string(), secret: z.string() }).nullable(),
    // What the launch that runs in the session wrote down about its run.
    run: z.string().nullable()
});

export type SessionNote = z.infer<typeof SessionNoteSchema>;

export function readSessionNote(note: string | null): SessionNote | null {
    if (note === null) {
        return null;
    }

    try {
        return SessionNoteSchema.safeParse(JSON.parse(note)).data ?? null;
    } catch {
        return null;
    }
}
