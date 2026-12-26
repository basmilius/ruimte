interface Run<Key extends string, Item> {
    key: Key;
    items: Item[];
}

/* The items in the order given, each stretch with one key as one run; a key that comes back later starts a new one. */
export function runsOf<Key extends string, Item>(items: readonly Item[], keyOf: (item: Item) => Key): Run<Key, Item>[] {
    const runs: Run<Key, Item>[] = [];

    for (const item of items) {
        const key = keyOf(item);
        const last = runs.at(-1);

        if (last?.key === key) {
            last.items.push(item);
        } else {
            runs.push({ key, items: [item] });
        }
    }

    return runs;
}
