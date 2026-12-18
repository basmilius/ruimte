export function prefixed<Prefix extends string, Value extends string>(prefix: Prefix, values: readonly Value[]): `${Prefix}.${Value}`[] {
    return values.map((value) => `${prefix}.${value}` as const);
}
