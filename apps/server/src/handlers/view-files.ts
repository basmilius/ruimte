import type { ClientConnection } from '../wire.ts';

/* The part of a view file store a request reaches; the store has more, and none of it is on the wire. */
interface ViewFileRequests<TDocument, TContent> {
    open(projectId: string, viewId: string, clientId: string): Promise<TDocument>;
    save(projectId: string, viewId: string, baseRev: number, content: TContent, origin?: string): Promise<number>;
    close(projectId: string, viewId: string, clientId: string): void;
    copy(projectId: string, from: string, to: string): Promise<void>;
}

interface ViewRef {
    projectId: string;
    viewId: string;
}

/*
 * What a drawing request and the same diagram request do, which is the same thing under two names.
 * The names stay with the caller. `REQUEST_SCHEMAS` types every payload and every result on its own,
 * and a handler that took the name as an argument could only satisfy that table by casting past it.
 */
export function viewFileHandlers<TDocument, TContent>(store: ViewFileRequests<TDocument, TContent>) {
    const open = async ({ projectId, viewId }: ViewRef, client: ClientConnection): Promise<TDocument> => {
        const document = await store.open(projectId, viewId, client.id);

        // The store let go of what this client held before the open landed.
        if (client.closed) {
            store.close(projectId, viewId, client.id);
        }

        return document;
    };

    return {
        /* The scene, already drawn, for a client with no renderer of its own; it paints the result, not the document. */
        scene: async <TScene>(payload: ViewRef, client: ClientConnection, render: (document: TDocument) => TScene): Promise<TScene> =>
            render(await open(payload, client)),

        open: async (payload: ViewRef, client: ClientConnection): Promise<{ document: TDocument }> => ({
            document: await open(payload, client)
        }),

        save: async (payload: ViewRef & { baseRev: number; content: TContent }, client: ClientConnection): Promise<{ rev: number }> => ({
            rev: await store.save(payload.projectId, payload.viewId, payload.baseRev, payload.content, client.id)
        }),

        close: (payload: ViewRef, client: ClientConnection): Record<string, never> => {
            store.close(payload.projectId, payload.viewId, client.id);
            return {};
        },

        copy: async (payload: { projectId: string; from: string; to: string }): Promise<Record<string, never>> => {
            await store.copy(payload.projectId, payload.from, payload.to);
            return {};
        }
    };
}
