/* The path of a problem in a document as an agent writes it: `nodes[3].label`. */
export function issuePathText(path: readonly PropertyKey[]): string {
    return path.reduce<string>((text, key) => (typeof key === 'number' ? `${text}[${key}]` : text === '' ? String(key) : `${text}.${String(key)}`), '');
}
