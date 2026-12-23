/* The end of a terminal, for the extension that opened it. */
export interface TerminalExit {
    extension: string;
    projectId: string;
    nodeId: string;
    // Null for one that was cut short, by the extension or by a person.
    exitCode: number | null;
}

/*
 * Tells an extension that a terminal it opened ended, once each time it ran: a stop is heard before the shell it kills
 * exits, and the exit that follows says nothing more.
 */
export class TerminalExits {
    private readonly running = new Map<string, { extension: string; projectId: string }>();
    // The ends of terminals whose `open` did not answer yet: a short command is over before the extension knows its id.
    private readonly held = new Map<string, TerminalExit[]>();
    private readonly tell: (exit: TerminalExit) => void;

    constructor(tell: (exit: TerminalExit) => void) {
        this.tell = tell;
    }

    /* Read when its shell starts, since a terminal that left its project took its record along by the time it ends. */
    started(nodeId: string, record: { openedBy?: string | undefined; projectId: string } | null): void {
        if (record?.openedBy !== undefined) {
            this.running.set(nodeId, { extension: record.openedBy, projectId: record.projectId });
        }
    }

    ended(nodeId: string, exitCode: number | null): void {
        const opened = this.running.get(nodeId);

        if (opened === undefined) {
            return;
        }

        const exit = { ...opened, nodeId, exitCode };
        const held = this.held.get(nodeId);

        this.running.delete(nodeId);

        if (held === undefined) {
            this.tell(exit);
        } else {
            held.push(exit);
        }
    }

    hold(nodeId: string): void {
        this.held.set(nodeId, []);
    }

    release(nodeId: string): void {
        const held = this.held.get(nodeId) ?? [];

        this.held.delete(nodeId);
        held.forEach((exit) => this.tell(exit));
    }
}
