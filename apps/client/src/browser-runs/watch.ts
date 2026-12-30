import { BrowserRunPageStateSchema, type BrowserRunApproval, type BrowserRunSession, type BrowserRunStatus, type FromMachine } from '@ruimte/contracts';
import { browserRunApprovalsOf, useBrowserRunApprovals, useBrowserRuns } from '@/state/browser-runs';
import { knownWord } from '@/transport-api/known-word';
import { watchCards } from '@/transport/pool-watch';

/* A page in a state this version cannot name is at work, as far as its card can say. */
function readableSession(session: FromMachine<BrowserRunSession>): BrowserRunSession {
    return { ...session, pages: session.pages.map((page) => ({ ...page, state: knownWord(BrowserRunPageStateSchema.options, page.state) ?? 'working' })) };
}

/* A step changes the sessions and seldom a card, so cards that stayed the same keep their list and nothing redraws them. */
function adoptApprovals(endpointId: string, approvals: readonly BrowserRunApproval[]): void {
    if (JSON.stringify(browserRunApprovalsOf(endpointId)) !== JSON.stringify(approvals)) {
        useBrowserRunApprovals.getState().setProposals(endpointId, approvals);
    }
}

export function adoptBrowserRuns(endpointId: string, { sessions, approvals }: FromMachine<BrowserRunStatus>): void {
    useBrowserRuns.getState().setSessions(endpointId, sessions.map(readableSession));
    adoptApprovals(endpointId, approvals);
}

/* The headless browsers of every machine this client holds a socket for, and the cards they wait on. */
export function startBrowserRunWatch(): () => void {
    return watchCards('browserRun.status', adoptBrowserRuns, (endpointId) => {
        useBrowserRuns.getState().forget(endpointId);
        useBrowserRunApprovals.getState().forget(endpointId);
    });
}
