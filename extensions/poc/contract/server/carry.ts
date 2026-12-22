/* Bytes on their way through a method of `server/`, whose arguments and answers cross as JSON. */
export function carried(value: unknown): unknown {
    if (value instanceof Uint8Array) {
        return { $probeBytes: [...value] };
    }

    if (Array.isArray(value)) {
        return value.map(carried);
    }

    return typeof value === 'object' && value !== null ? Object.fromEntries(Object.entries(value).map(([key, each]) => [key, carried(each)])) : value;
}

export function uncarried(value: unknown): unknown {
    if (Array.isArray(value)) {
        return value.map(uncarried);
    }

    if (typeof value !== 'object' || value === null) {
        return value;
    }

    const { $probeBytes: bytes } = value as { $probeBytes?: number[] };

    return bytes === undefined ? Object.fromEntries(Object.entries(value).map(([key, each]) => [key, uncarried(each)])) : new Uint8Array(bytes);
}
