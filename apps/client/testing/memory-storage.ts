/* What a test reads back or puts there beforehand is in `values`. */
export function memoryStorage(
    values = new Map<string, string>()
): Pick<Storage, 'getItem' | 'setItem' | 'removeItem' | 'key' | 'length'> & { values: Map<string, string> } {
    return {
        values,
        getItem: (key) => values.get(key) ?? null,
        setItem: (key, value) => void values.set(key, value),
        removeItem: (key) => void values.delete(key),
        key: (index) => [...values.keys()][index] ?? null,
        get length() {
            return values.size;
        }
    };
}
