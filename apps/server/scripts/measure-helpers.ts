export function median(values: number[]): number {
    const sorted = [...values].sort((left, right) => left - right);
    const middle = Math.floor(sorted.length / 2);

    return sorted.length % 2 === 0 ? (sorted[middle - 1]! + sorted[middle]!) / 2 : sorted[middle]!;
}

export interface GitSpawns {
    counting: boolean;
    /* The git subcommand of each process started while `counting` was on. */
    readonly subcommands: string[];
}

/* Patches `Bun.spawn` for the rest of the process, so it is called once. */
export function recordGitSpawns(): GitSpawns {
    const spawn = Bun.spawn;
    const recorded: GitSpawns = { counting: false, subcommands: [] };

    Object.assign(Bun, {
        spawn: (...args: Parameters<typeof Bun.spawn>) => {
            const command = args[0] as string[] | { cmd: string[] };
            const argv = Array.isArray(command) ? command : command.cmd;

            if (recorded.counting && argv[0] === 'git') {
                recorded.subcommands.push(argv.slice(1).find((arg, i) => !arg.startsWith('-') && argv[i] !== '-c') ?? '?');
            }

            return spawn(...args);
        }
    });

    return recorded;
}
