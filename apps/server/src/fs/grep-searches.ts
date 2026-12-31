interface RunningSearch {
    clientId: string;
    searchId: string | undefined;
    controller: AbortController;
}

/*
 * The searches in files that run now, so one nobody waits for any more can end. Every client counts its
 * own search ids, so an id means something only next to its client.
 */
export class GrepSearches {
    private readonly running = new Set<RunningSearch>();

    async run<Result>(clientId: string, searchId: string | undefined, search: (signal: AbortSignal) => Promise<Result>): Promise<Result> {
        const entry: RunningSearch = { clientId, searchId, controller: new AbortController() };

        this.running.add(entry);

        try {
            return await search(entry.controller.signal);
        } finally {
            this.running.delete(entry);
        }
    }

    /* One that is not running is nothing to stop. */
    cancel(clientId: string, searchId: string): void {
        this.abort((entry) => entry.clientId === clientId && entry.searchId === searchId);
    }

    /* The client is gone, and with it whoever waited for its searches, named or not. */
    drop(clientId: string): void {
        this.abort((entry) => entry.clientId === clientId);
    }

    private abort(stops: (entry: RunningSearch) => boolean): void {
        for (const entry of this.running) {
            if (stops(entry)) {
                entry.controller.abort();
            }
        }
    }
}
