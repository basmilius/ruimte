/* An extension as every list of what extensions add is ordered by. */
export interface ExtensionPlace {
    id: string;
    builtIn: boolean;
}

/*
 * The one order of extensions, on the machine and in a client: the built-ins, then by id. Extensions load and reload in any
 * order, so a list that followed them would stand differently after each start. Compared by code unit, the same in every language.
 */
export function compareExtensions(left: ExtensionPlace, right: ExtensionPlace): number {
    if (left.builtIn !== right.builtIn) {
        return left.builtIn ? -1 : 1;
    }

    return left.id < right.id ? -1 : left.id > right.id ? 1 : 0;
}
