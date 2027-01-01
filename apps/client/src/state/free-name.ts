/* `name`, or `name 2`, `name 3` and on while one of those is taken. */
export function freeName(name: string, taken: ReadonlySet<string>): string {
    let free = name;

    for (let number = 2; taken.has(free); number++) {
        free = `${name} ${number}`;
    }

    return free;
}
