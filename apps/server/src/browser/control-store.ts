import { mkdir, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { syncDirectory, writeAtomic } from '@adecore/utils/fs';
import { BrowserControlTargetSchema } from '@ruimte/contracts';
import { z } from 'zod';

const PermissionSchema = z.strictObject({
    target: BrowserControlTargetSchema,
    owner: z.string(),
    location: z.string(),
    route: z.string(),
    partition: z.string()
});

const FileSchema = z.strictObject({
    version: z.literal(1),
    machineId: z.string(),
    permissions: z.array(PermissionSchema)
});

export type BrowserControlPermission = z.infer<typeof PermissionSchema>;

export interface BrowserControlStorage {
    load(): Promise<BrowserControlPermission[]>;
    replace(permissions: readonly BrowserControlPermission[], revoke: boolean): Promise<void>;
}

export class BrowserControlStore implements BrowserControlStorage {
    private readonly directory: string;
    private readonly machineId: string;
    private readonly write: typeof writeAtomic;

    constructor(home: string, machineId: string, write = writeAtomic) {
        this.directory = join(home, 'browser-control');
        this.machineId = machineId;
        this.write = write;
    }

    async load(): Promise<BrowserControlPermission[]> {
        const path = join(this.directory, 'permissions.json');
        const text = await readFile(path, 'utf8').catch((error: NodeJS.ErrnoException) => {
            if (error.code === 'ENOENT') {
                return null;
            }
            throw error;
        });
        if (text === null) {
            return [];
        }
        try {
            const file = FileSchema.safeParse(JSON.parse(text));
            return file.success && file.data.machineId === this.machineId ? file.data.permissions : [];
        } catch {
            return [];
        }
    }

    async replace(permissions: readonly BrowserControlPermission[], revoke: boolean): Promise<void> {
        await mkdir(this.directory, { recursive: true, mode: 0o700 });
        const path = join(this.directory, 'permissions.json');
        if (revoke) {
            // A failed rewrite must never bring back the snapshot that still allowed the page.
            await rm(path, { force: true });
            await syncDirectory(this.directory);
        }
        if (permissions.length > 0) {
            try {
                await this.write(path, JSON.stringify({ version: 1, machineId: this.machineId, permissions }), 0o600, { durable: true });
            } catch (error) {
                // A write can report failure after its rename, for example while flushing the directory.
                await rm(path, { force: true });
                await syncDirectory(this.directory);
                throw error;
            }
        }
    }
}
