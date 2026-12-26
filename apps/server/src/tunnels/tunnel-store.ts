import { join } from 'node:path';
import { TunnelNamedSchema, TunnelRowSchema } from '@ruimte/contracts';
import { z } from 'zod';
import { JsonFileStore } from '../json-file-store.ts';

const TUNNELS_DIR = 'tunnels';

/*
 * A row of the screen with its zone and the DNS record of this machine. `recordId` is null before Cloudflare made the
 * record and after it was deleted or found gone, and only says whether there is one: removal finds records by their name
 * and comment. `enabled` is the person's intent, and `leaving` marks a row Remove or unlink started taking off. A key a
 * newer Ruimte wrote survives this one.
 */
const StoredRowSchema = TunnelRowSchema.extend({
    zoneId: z.string().min(1),
    recordId: z.string().min(1).nullable(),
    leaving: z.literal(true).optional()
}).loose();
export type StoredRow = z.infer<typeof StoredRowSchema>;

/*
 * What Ruimte keeps of a tunnel: the account and id of the tunnel it uses, whether it made that tunnel, and its rows.
 * `leaving` marks a tunnel unlink started on, which Try again finishes. The API token lives in a file of its own
 * (`cloudflare-token-store.ts`) and never in this one.
 */
const StoredTunnelsSchema = z.object({
    version: z.literal(2),
    tunnel: z
        .object({
            id: z.string().min(1),
            name: z.string().min(1),
            account: TunnelNamedSchema,
            created: z.boolean(),
            leaving: z.literal(true).optional()
        })
        .nullable(),
    mcp: z.object({ enabled: z.boolean(), label: z.string().nullable() }),
    rows: z.array(StoredRowSchema)
});
export type StoredTunnels = z.infer<typeof StoredTunnelsSchema>;

export const EMPTY_TUNNELS: StoredTunnels = {
    version: 2,
    tunnel: null,
    mcp: { enabled: false, label: null },
    rows: []
};

export function tunnelsFolder(home: string): string {
    return join(home, TUNNELS_DIR);
}

export function tunnelStore(home: string | undefined): JsonFileStore<StoredTunnels> {
    return new JsonFileStore(home === undefined ? undefined : join(tunnelsFolder(home), 'tunnels.json'), StoredTunnelsSchema, 'tunnels start empty');
}
