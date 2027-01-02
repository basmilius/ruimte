import { expect, test } from 'bun:test';
import { z } from 'zod';
import { EVENT_SCHEMAS, REQUEST_SCHEMAS } from './index.ts';
import { CanvasNodeSchema } from './project.ts';
import { walkJsonSchema } from './testing/walk-json-schema.ts';

function vocabularies(schemas: Record<string, z.ZodType>): string[] {
    const found: string[] = [];
    for (const [name, schema] of Object.entries(schemas)) {
        const root = z.toJSONSchema(schema, {
            io: 'input',
            unrepresentable: 'any',
            override: ({ zodSchema, jsonSchema }) => {
                // Unknown canvas kinds round-trip, so this discriminator is already open.
                if (zodSchema === CanvasNodeSchema) {
                    jsonSchema.properties = { ...jsonSchema.properties, kind: {} };
                }
            }
        });
        walkJsonSchema(root, (json, path) => {
            if (Array.isArray(json.enum)) {
                found.push(
                    `${name} ${path} = [${json.enum
                        .map((item) => JSON.stringify(item))
                        .sort()
                        .join(', ')}]`
                );
            }
        });
    }
    return found.sort();
}

// Review changed fields for old-client compatibility before accepting a new snapshot.
test('every reply and event field keeps its vocabulary', () => {
    const schemas = Object.fromEntries([
        ...Object.entries(REQUEST_SCHEMAS).map(([name, pair]) => [`reply ${name}`, pair.result] as const),
        ...Object.entries(EVENT_SCHEMAS).map(([name, schema]) => [`event ${name}`, schema] as const)
    ]);
    expect(vocabularies(schemas)).toMatchSnapshot();
});

test('reusing an existing vocabulary on another field or message is a visible change', () => {
    const small = z.enum(['open', 'done']);
    const large = z.enum(['open', 'done', 'failed']);
    const message = (state: z.ZodType) => z.object({ state, small, large });
    const original = { first: message(small), second: message(large) };
    expect(vocabularies({ ...original, first: message(large) })).not.toEqual(vocabularies(original));
    expect(vocabularies({ first: original.second, second: original.first })).not.toEqual(vocabularies(original));
});

test('recursive schemas retain the vocabularies of each referencing field', () => {
    function tree(states: ['open', 'done'] | ['open', 'done', 'failed']) {
        const node = z.object({
            state: z.enum(states),
            get children() {
                return z.array(node);
            }
        });
        return node;
    }
    const shared = tree(['open', 'done']);
    const before = z.object({ left: shared, right: shared });
    const after = z.object({ left: shared, right: tree(['open', 'done', 'failed']) });
    const fields = vocabularies({ message: before });
    expect(fields.some((field) => field.includes('/properties/left/properties/state'))).toBe(true);
    expect(fields.some((field) => field.includes('/properties/right/properties/state'))).toBe(true);
    expect(vocabularies({ message: after })).not.toEqual(fields);
});

test('schema metadata names do not hide message fields', () => {
    const schema = z.object({ $defs: z.enum(['open', 'done']), $ref: z.enum(['yes', 'no']) });
    expect(vocabularies({ message: schema })).toEqual(['message #/properties/$defs = ["done", "open"]', 'message #/properties/$ref = ["no", "yes"]']);
});
