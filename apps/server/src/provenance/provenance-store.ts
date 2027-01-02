import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { isNotFound } from '@adecore/utils/errors';
import { writeAtomic } from '@adecore/utils/fs';
import { ProvenanceRunSchema } from '@ruimte/contracts';
import { z } from 'zod';
import { errorText } from '../error-text.ts';
import type { FileRecord } from './runs.ts';

const FileRecordSchema = z.object({
    version: z.literal(1),
    path: z.string(),
    lineHashes: z.array(z.string()),
    mtime: z.number(),
    runs: z.array(ProvenanceRunSchema)
});

function recordNameOf(path: string): string {
    return `${createHash('sha1').update(path).digest('hex').slice(0, 20)}.json`;
}

interface StoredFile {
    name: string;
    record: FileRecord;
    /* When the record was last written, which is how the oldest is told when a project holds too many. */
    writtenAt: number;
}

/*
 * One JSON record per file under `$RUIMTE_HOME/provenance/<projectId>`, never in the project's own
 * files, which an agent with a shell can rewrite. The daemon is its only writer, and the caller
 * serializes the writes of one file. A record that does not parse is as good as none.
 */
export class ProvenanceStore {
    private readonly root: string;

    constructor(home: string) {
        this.root = join(home, 'provenance');
    }

    private dirOf(projectId: string): string {
        return join(this.root, encodeURIComponent(projectId));
    }

    async read(projectId: string, path: string): Promise<FileRecord | null> {
        try {
            return this.parse(await readFile(join(this.dirOf(projectId), recordNameOf(path)), 'utf8'));
        } catch (e) {
            if (isNotFound(e)) {
                return null;
            }
            throw e;
        }
    }

    async write(projectId: string, record: FileRecord): Promise<void> {
        const dir = this.dirOf(projectId);
        await mkdir(dir, { recursive: true, mode: 0o700 });
        await writeAtomic(join(dir, recordNameOf(record.path)), JSON.stringify(record));
    }

    async remove(projectId: string, path: string): Promise<void> {
        await this.removeNamed(projectId, recordNameOf(path));
    }

    async removeNamed(projectId: string, name: string): Promise<void> {
        await rm(join(this.dirOf(projectId), name), { force: true });
    }

    async removeProject(projectId: string): Promise<void> {
        await rm(this.dirOf(projectId), { recursive: true, force: true });
    }

    /* Those of `paths` that have a record, told by the names alone. */
    async recorded(projectId: string, paths: readonly string[]): Promise<string[]> {
        const names = new Set(await this.recordNames(projectId));

        return paths.filter((path) => names.has(recordNameOf(path)));
    }

    /* How many records a project holds, without reading them. */
    async count(projectId: string): Promise<number> {
        return (await this.recordNames(projectId)).length;
    }

    /* Every record of a project, for the sweep that drops the old and the gone. */
    async list(projectId: string): Promise<StoredFile[]> {
        const dir = this.dirOf(projectId);
        const files: StoredFile[] = [];
        for (const name of await this.recordNames(projectId)) {
            const path = join(dir, name);
            try {
                const [text, info] = await Promise.all([readFile(path, 'utf8'), stat(path)]);
                const record = this.parse(text);
                if (record === null) {
                    // A record that does not parse is cleared out with the rest.
                    await rm(path, { force: true });
                    continue;
                }
                files.push({ name, record, writtenAt: info.mtimeMs });
            } catch (e) {
                if (!isNotFound(e)) {
                    console.error(`Reading the provenance record ${path} failed:`, errorText(e));
                }
            }
        }
        return files;
    }

    private async recordNames(projectId: string): Promise<string[]> {
        const names = await readdir(this.dirOf(projectId)).catch((e: unknown) => {
            if (isNotFound(e)) {
                return [];
            }
            throw e;
        });
        return names.filter((name) => name.endsWith('.json'));
    }

    private parse(text: string): FileRecord | null {
        try {
            const parsed = FileRecordSchema.safeParse(JSON.parse(text));
            return parsed.success ? parsed.data : null;
        } catch {
            return null;
        }
    }
}
