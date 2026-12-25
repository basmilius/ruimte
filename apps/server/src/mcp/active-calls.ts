/*
 * The tool calls an agent is waiting on. An agent whose CLI goes on through a replacement of the daemon
 * would still see such a call fail, so an update that can wait lets them finish.
 */
export class ActiveCalls {
    private count = 0;

    get none(): boolean {
        return this.count === 0;
    }

    async track<T>(call: Promise<T>): Promise<T> {
        this.count += 1;

        try {
            return await call;
        } finally {
            this.count -= 1;
        }
    }
}
