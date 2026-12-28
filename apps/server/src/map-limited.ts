/* `work` over every item, at most `limit` at a time, the answers in the order of the items. */
export async function mapLimited<T, R>(items: readonly T[], limit: number, work: (item: T) => Promise<R>): Promise<R[]> {
    const answers = new Array<R>(items.length);
    let next = 0;
    const worker = async (): Promise<void> => {
        while (next < items.length) {
            const at = next;
            next += 1;
            answers[at] = await work(items[at]!);
        }
    };

    await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));

    return answers;
}
