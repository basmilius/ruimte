import { readFile } from 'node:fs/promises';
import { isNotFound } from '@adecore/utils/errors';
import { z } from 'zod';

const FileSchema = z.looseObject({ version: z.literal(1) });
const EntriesSchema = z.record(z.string(), z.unknown());

/*
 * The records a register keeps by path under `key` of a JSON file. A missing file holds none, and neither does one that
 * does not parse; a single record a newer or broken write left behind is skipped.
 */
export async function readRecords<T>(file: string, key: string, schema: z.ZodType<T>): Promise<Map<string, T>> {
    const records = new Map<string, T>();
    let raw: string;

    try {
        raw = await readFile(file, 'utf8');
    } catch (e) {
        if (isNotFound(e)) {
            return records;
        }

        throw e;
    }

    for (const [path, entry] of Object.entries(entriesOf(raw, key))) {
        const record = schema.safeParse(entry);

        if (record.success) {
            records.set(path, record.data);
        }
    }

    return records;
}

function entriesOf(raw: string, key: string): Record<string, unknown> {
    try {
        return EntriesSchema.parse(FileSchema.parse(JSON.parse(raw))[key]);
    } catch {
        return {};
    }
}
