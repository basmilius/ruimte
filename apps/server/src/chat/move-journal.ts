import { join } from 'node:path';
import { RecordDirectory } from '@adecore/agents';
import { z } from 'zod';
import { HiddenAgentSchema } from '../projects/hidden-agents.ts';

const MovingAgentSchema = z.object({
    // As it stood in Chats, which is what a move that is taken back restores.
    agent: HiddenAgentSchema,
    // The folder its design gets in the project, relative to it.
    designTo: z.string().min(1).optional()
});

export type MovingAgent = z.infer<typeof MovingAgentSchema>;

const MoveIntentSchema = z.object({
    chatId: z.string().min(1),
    // The project the chat is moving into.
    to: z.string().min(1),
    folder: z.string().min(1),
    // The hidden agents that go along.
    agents: z.array(MovingAgentSchema).default([])
});

export type MoveIntent = z.infer<typeof MoveIntentSchema>;

/*
 * The chat moves that are under way, under `$RUIMTE_HOME` so a stop in the middle leaves a trace. The
 * placements alone cannot tell a move that wrote nothing yet from one that only moved the conversation,
 * or one that wrote both projects and stopped before the chat's record took the new folder.
 */
export class MoveJournal {
    private readonly records: RecordDirectory<MoveIntent>;

    constructor(home: string) {
        this.records = new RecordDirectory({ dir: join(home, 'chat-moves'), schema: MoveIntentSchema, idOf: (intent) => intent.chatId });
    }

    /* Reads what an earlier run of the daemon wrote down. Call before anything can ask. */
    load(): Promise<void> {
        return this.records.load();
    }

    async begin(intent: z.input<typeof MoveIntentSchema>): Promise<void> {
        await this.records.write(MoveIntentSchema.parse(intent));
    }

    end(chatId: string): Promise<void> {
        return this.records.remove(chatId);
    }

    pending(): MoveIntent[] {
        return this.records.all();
    }
}
