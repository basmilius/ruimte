import { isChatHostView, type ProjectView, type ProviderInfo } from '@ruimte/contracts';
import type { SessionHandoff } from '@/project/views';

/* A view a person drew on a surface of its own is duplicated rather than moved to a canvas. */
const DRAWN_KINDS: readonly ProjectView['kind'][] = ['canvas', 'drawing', 'diagram'];

export interface ViewOffersInput {
    kind: ProjectView['kind'];
    shared: boolean;
    /* False for a view that cannot travel, and for one that is not in the document (yet). */
    canShare: boolean;
    hasCanvas: boolean;
    /* The view on screen is a canvas, which is where "show on the canvas" lands. */
    onCanvas: boolean;
    offersFork: boolean;
    asChat: SessionHandoff | null;
    asTerminal: SessionHandoff | null;
    /* The folder a session view works in, or null for any other kind. */
    workingFolder: string | null;
    /* The view is in the Chats project, whose folders are the daemon's and are not to be shared. */
    scratch?: boolean;
    /* A person wrote in the chat; a chat nobody wrote in is hidden from the list and has nothing to keep. */
    written: boolean;
    moves: boolean;
}

export interface ViewOffers {
    duplicate: boolean;
    openInChat: boolean;
    openInTerminal: boolean;
    fork: boolean;
    putOnCanvas: boolean;
    showOnCanvas: boolean;
    reveal: boolean;
    share: boolean;
    makeProject: boolean;
    moveToProject: boolean;
}

/*
 * What a view can be asked, so the sidebar, the view menu, a cell's bar and the application menu read
 * the same rule. A row that needs a canvas to land on is left out without one rather than grayed.
 */
export function viewOffers(input: ViewOffersInput): ViewOffers {
    const drawn = DRAWN_KINDS.includes(input.kind);
    const leavesChats = input.kind === 'chat' && input.scratch === true && input.written === true && input.moves === true;
    return {
        duplicate: drawn,
        openInChat: input.asChat !== null,
        openInTerminal: input.asTerminal !== null,
        fork: (input.kind === 'chat' || input.kind === 'design') && input.offersFork,
        putOnCanvas: !drawn && input.kind !== 'file' && input.kind !== 'database' && input.hasCanvas,
        showOnCanvas: (input.kind === 'drawing' || input.kind === 'diagram') && input.onCanvas,
        reveal: input.workingFolder !== null && input.scratch !== true,
        // A divider goes where the group under it goes and is nobody's to share.
        share: input.kind !== 'separator' && input.kind !== 'subheader' && input.scratch !== true && (input.shared || input.canShare),
        makeProject: leavesChats,
        moveToProject: leavesChats
    };
}

/* The folder the node of a session view works in, its own or else the project's. The Chats project shows none. */
export function workingFolderOf(view: ProjectView, chatCwd: string | undefined, projectFolder: string | null, scratch: boolean): string | null {
    if (scratch || !(isChatHostView(view) || view.kind === 'terminal')) {
        return null;
    }

    return view.node.cwd ?? chatCwd ?? projectFolder;
}

/*
 * The same session in the other kind of view. A terminal only goes on in a chat where the daemon
 * has a chat backend for that CLI, and a chat only goes on in a terminal once the CLI has told it
 * which session it is, which is what the resume line is built from.
 */
export function sessionHandoffs(
    kind: ProjectView['kind'],
    view: ProjectView | undefined,
    chat: { agentSessionId?: string | null; provider: SessionHandoff['provider']; cwd?: string; account?: string } | undefined,
    session: { agent?: { kind: SessionHandoff['provider']; agentSessionId: string } | null; account?: string } | undefined,
    providers: readonly ProviderInfo[]
): { asChat: SessionHandoff | null; asTerminal: SessionHandoff | null } {
    const agent = session?.agent;
    // The session's account is the one of the CLI the terminal was opened for, not of one started in it by hand.
    const account = agent && view?.kind === 'terminal' && view.node.provider === agent.kind ? (session.account ?? view.node.account) : undefined;
    return {
        asChat:
            kind === 'terminal' && agent && providers.some((entry) => entry.kind === agent.kind && entry.capabilities.chat)
                ? {
                      provider: agent.kind,
                      resume: agent.agentSessionId,
                      cwd: view?.kind === 'terminal' ? view.node.cwd : undefined,
                      ...(account === undefined ? {} : { account })
                  }
                : null,
        asTerminal:
            kind === 'chat' && chat?.agentSessionId
                ? { provider: chat.provider, resume: chat.agentSessionId, cwd: chat.cwd, ...(chat.account === undefined ? {} : { account: chat.account }) }
                : null
    };
}
