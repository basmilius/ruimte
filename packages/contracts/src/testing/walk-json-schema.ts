export type JsonSchema = Record<string, unknown>;

function resolve(root: JsonSchema, reference: string): unknown {
    if (reference === '#') {
        return root;
    }

    if (!reference.startsWith('#/')) {
        throw new Error(`Unsupported schema reference: ${reference}`);
    }

    const target = reference
        .slice(2)
        .split('/')
        .reduce<unknown>((node, key) => (node as JsonSchema)?.[key.replaceAll('~1', '/').replaceAll('~0', '~')], root);

    if (!target) {
        throw new Error(`Unresolved schema reference: ${reference}`);
    }

    return target;
}

function escaped(key: string): string {
    return key.replaceAll('~', '~0').replaceAll('/', '~1');
}

/*
 * Visits every schema below `root` with the JSON pointer of the field that holds it. A referenced schema is
 * visited once for each field that refers to it, and a recursive one stops where it meets itself.
 */
export function walkJsonSchema(root: JsonSchema, visit: (schema: JsonSchema, path: string) => void): void {
    const walk = (value: unknown, path: string, ancestors: ReadonlySet<object>): void => {
        if (!value || typeof value !== 'object' || ancestors.has(value)) {
            return;
        }

        const parents = new Set(ancestors).add(value);
        const schema = value as JsonSchema;

        if (typeof schema.$ref === 'string') {
            walk(resolve(root, schema.$ref), path, parents);
        }

        visit(schema, path);

        for (const [key, child] of Object.entries(schema)) {
            if (key === '$defs' || key === 'definitions' || key === '$ref' || key.startsWith('x-')) {
                continue;
            }

            if (key === 'properties') {
                // Apart from the keywords, since a field may be called `$ref` or `definitions`.
                for (const [field, property] of Object.entries(child as JsonSchema)) {
                    walk(property, `${path}/properties/${escaped(field)}`, parents);
                }
            } else {
                walk(child, `${path}/${escaped(key)}`, parents);
            }
        }
    };

    walk(root, '#', new Set());
}
