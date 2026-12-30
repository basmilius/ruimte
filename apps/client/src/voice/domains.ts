import { ACTION_DOMAINS, type ActionDomain } from '@ruimte/actions';
import { looseChats } from '@/project/loose-chats';
import { useDocument } from '@/state/document';
import { useProject } from '@/state/project';
import { nodesOfView } from '@/state/view-nodes';
import { windowWorkspace } from '@/workspace/window';

/* What a project holds, as far as the tools Voice gets are concerned. `sessions` counts the chats outside any project too. */
interface VoiceProjectFacts {
    sessions: boolean;
    content: boolean;
    pages: boolean;
    folder: boolean;
    repository: boolean;
}

/*
 * Always sent: what finds and makes things, and what prompts a chat, since "make a chat and ask it"
 * is one request and the chat does not exist yet when the session starts.
 */
const ALWAYS: readonly ActionDomain[] = ['workspace', 'views', 'canvas', 'layout', 'communicate', 'projects', 'machine'];

export function voiceDomainsFor(facts: VoiceProjectFacts): ActionDomain[] {
    const wanted = new Set<ActionDomain>(ALWAYS);
    if (facts.sessions) {
        wanted.add('sessions');
        wanted.add('plans');
        wanted.add('agents');
    }
    if (facts.content) {
        wanted.add('content');
    }
    if (facts.pages) {
        wanted.add('pages');
    }
    if (facts.folder) {
        wanted.add('files');
    }
    if (facts.repository) {
        wanted.add('developer');
    }
    return ACTION_DOMAINS.filter((domain) => wanted.has(domain));
}

/* A question the machine cannot answer offers the repository tools anyway; each of them refuses by itself. */
async function hasRepository(folder: string): Promise<boolean> {
    const transport = windowWorkspace()?.connection.transport ?? null;
    if (transport === null) {
        return false;
    }
    return transport
        .request('git.repos', { folder })
        .then((answer) => answer.repos.length > 0)
        .catch(() => true);
}

/* The domains for a session that starts now; the list stays as it is for the whole session. */
export async function currentVoiceDomains(): Promise<ActionDomain[]> {
    const kinds = new Set<string>(useDocument.getState().views.flatMap((view) => [view.kind, ...nodesOfView(view).map((node) => node.kind)]));
    const folder = useProject.getState().current?.folder ?? null;
    return voiceDomainsFor({
        sessions: kinds.has('chat') || kinds.has('terminal') || looseChats().length > 0,
        content: kinds.has('note') || kinds.has('drawing') || kinds.has('diagram'),
        pages: kinds.has('browser'),
        folder: folder !== null,
        repository: folder !== null && (await hasRepository(folder))
    });
}
