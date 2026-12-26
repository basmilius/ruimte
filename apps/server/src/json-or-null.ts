/* What a text says as JSON, or null when it is no JSON, for a caller whose schema or shape check refuses null as well. */
export function jsonOrNull(text: string): unknown {
    try {
        return JSON.parse(text);
    } catch {
        return null;
    }
}
