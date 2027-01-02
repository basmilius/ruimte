import { join } from 'node:path';
import { RuntimeModeSchema, type RuntimeMode } from '@ruimte/contracts';
import { z } from 'zod';
import { errorText } from '../error-text.ts';
import { JsonFileStore } from '../json-file-store.ts';

const NEW_CHAT_MODE_FILE = 'new-chat-mode.json';

const PickedModeSchema = z.object({
    mode: RuntimeModeSchema,
    /* When the person picked it on that client; 0 for one that still has the mode it came with. */
    changedAt: z.number()
});

/*
 * The mode the person picked for new chats, as the client with the newest pick told it in `chat.setPreferences`. The chat core holds
 * what each connected client says and lets go of it with the client; this stays, so a chat the server part of an extension starts
 * with no window open gets the mode one started from a window gets.
 */
export class NewChatModeStore {
    private readonly file: JsonFileStore<z.infer<typeof PickedModeSchema>>;
    private picked: z.infer<typeof PickedModeSchema> | null;

    constructor(home?: string) {
        this.file = new JsonFileStore(
            home === undefined ? undefined : join(home, NEW_CHAT_MODE_FILE),
            PickedModeSchema,
            'extensions start chats in the mode of the CLI until a client connects'
        );
        this.picked = this.file.read();
    }

    /* Undefined until a client ever said one. */
    get(): RuntimeMode | undefined {
        return this.picked?.mode;
    }

    /* A client tells its pick again on every connect, so one that was away with an older pick changes nothing. */
    told({ runtimeMode: mode, changedAt = 0 }: { runtimeMode?: RuntimeMode | undefined; changedAt?: number | undefined }): void {
        if (mode === undefined || (this.picked !== null && changedAt < this.picked.changedAt)) {
            return;
        }

        const same = this.picked?.mode === mode && this.picked.changedAt === changedAt;

        this.picked = { mode, changedAt };

        if (same) {
            return;
        }

        try {
            this.file.write(this.picked);
        } catch (e) {
            // The pick holds until the restart, and the client tells it again on its next connect.
            console.warn(`The mode for new chats was not kept: ${errorText(e)}`);
        }
    }
}
