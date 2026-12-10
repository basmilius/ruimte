import type { AgentKind } from '@ruimte/contracts';

interface WatchedProviders {
    onChange(listener: (kind: AgentKind) => void): () => void;
    get(kind: AgentKind): { signInCommand?(): string | undefined };
}

/*
 * Has the accounts checked again when an agent names another sign-in than before. An agent from the registry names
 * its sign-in only once it ran, and its account is asked who is signed in from then on; without this a person would
 * read "ready" on a signed-out agent until they came back to the window. Answers how to stop.
 */
export function refreshOnSignIn(providers: WatchedProviders, refresh: () => void): () => void {
    const known = new Map<AgentKind, string | undefined>();

    return providers.onChange((kind) => {
        const signIn = providers.get(kind).signInCommand?.();

        if (known.get(kind) === signIn) {
            return;
        }

        known.set(kind, signIn);
        refresh();
    });
}
