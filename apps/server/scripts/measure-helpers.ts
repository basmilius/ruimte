export function pause(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

/* The upper middle sample of an even count, which is enough for runs of a few samples. */
export function median(values: number[]): number {
    const sorted = [...values].sort((left, right) => left - right);

    return sorted[Math.floor(sorted.length / 2)]!;
}
