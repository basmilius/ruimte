import type { BackendEvent } from '@adecore/agents/chat';

/* The approvals and questions a CLI still waits on, read from what it says, since an answer from the CLI itself would come too late for the client that asks. */
export class WaitingRequests {
    private readonly ids: Set<string>;

    constructor(ids: Iterable<string> = []) {
        this.ids = new Set(ids);
    }

    heard(event: BackendEvent): void {
        if (event.type === 'approval.requested' || event.type === 'question.requested') {
            this.ids.add(event.requestId);
        } else if (event.type === 'request.withdrawn') {
            this.ids.delete(event.requestId);
        } else if (event.type === 'exit') {
            this.ids.clear();
        }
    }

    /* Whether it waited; it does no more. */
    settle(id: string): boolean {
        return this.ids.delete(id);
    }

    list(): string[] {
        return [...this.ids];
    }
}
