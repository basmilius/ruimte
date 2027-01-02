import { createClaudeProvider, createCodexProvider, type ChatProvider } from '@adecore/agents/providers';
import type { AgentKind } from '@ruimte/contracts';
import { RUIMTE_CODEX_CLIENT } from '../codex-client.ts';
import type { MakeBackend } from './host-chats.ts';

/*
 * The CLIs whose backend stands on its own, so it runs in the process host. An ACP agent reports its
 * models and its usage to the daemon as it goes, and an API provider runs on a key only the daemon
 * holds; their chats stay in the daemon.
 */
const PROVIDERS: Partial<Record<AgentKind, (installed: () => string | null) => ChatProvider>> = {
    claude: (installed) => createClaudeProvider({ installedVersion: installed }),
    codex: (installed) => createCodexProvider({ client: RUIMTE_CODEX_CLIENT, version: installed() })
};

export function runsInHost(kind: AgentKind): boolean {
    return PROVIDERS[kind] !== undefined;
}

export const makeChatBackend: MakeBackend = ({ kind, launch }, installed, calls, host) => {
    const provider = PROVIDERS[kind]?.(installed);

    if (provider === undefined) {
        throw new Error(`The process host runs no ${kind}`);
    }

    return provider.createBackend({ ...launch, ...calls }, host);
};
