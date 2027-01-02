import { ContextStore } from './context-store.ts';

/* A store that finds nothing anywhere, except through the readers a test hands it. */
export function storeWith(readers: Partial<ConstructorParameters<typeof ContextStore>[0]>): ContextStore {
    return new ContextStore({
        sources: () => [],
        referenced: () => [],
        opened: () => null,
        extensionNode: async () => null,
        terminalText: async () => null,
        chat: () => null,
        chatPlans: async () => [],
        subagentItems: () => Promise.reject(new Error('No subagents in this test')),
        browserPage: async () => null,
        devices: async () => [],
        drawingElements: async () => null,
        diagramDocument: async () => null,
        artifactReport: async () => null,
        routineReport: async () => null,
        canvasOf: () => null,
        now: () => 0,
        ...readers
    });
}
