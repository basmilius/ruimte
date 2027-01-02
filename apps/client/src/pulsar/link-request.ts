import { DEVICE_LINK_LIFETIME_MS, USER_CODE_LENGTH } from '@ruimte/pulsar';
import { z } from 'zod';
import { create } from 'zustand';
import { storedJson, type KeyValueStorage } from '@/state/stored-json';
import type { AccountStatus } from '@/station';

/*
 * A person approving a machine that ran `ruimte login`. The terminal points at `/link` on the web
 * client, with the code in the query; the page may have to leave for GitHub first, so the request is
 * written down until the dialog closes or the code could not work any more.
 */

const LINK_PATH = '/link';

const PendingLinkSchema = z.object({ code: z.string().max(32).nullable(), openedAt: z.number() });
type PendingLink = z.infer<typeof PendingLinkSchema>;

const storedPendingLink = storedJson('ruimte.pulsar.pendingLink', PendingLinkSchema);

export function linkRequestOf(pathname: string, search: string): { code: string | null } | null {
    if (pathname.replace(/\/+$/, '') !== LINK_PATH) {
        return null;
    }
    const code = new URLSearchParams(search).get('code');
    return { code: code === null ? null : typedCode(code) };
}

/* A storage that refuses only loses the link: this runs while the client boots, where a throw would stop it. */
export function rememberLink(storage: KeyValueStorage, code: string | null, now = Date.now()): void {
    storedPendingLink.write({ code, openedAt: now }, storage);
}

export function rememberedLink(storage: KeyValueStorage, now = Date.now()): PendingLink | null {
    const pending = storedPendingLink.read(storage);
    if (pending === null || now - pending.openedAt > DEVICE_LINK_LIFETIME_MS) {
        storedPendingLink.remove(storage);
        return null;
    }
    return pending;
}

export function forgetLink(storage: KeyValueStorage): void {
    storedPendingLink.remove(storage);
}

/*
 * What a person typed, shaped the way the terminal prints it: letters only, upper case, a dash after
 * the fourth. A letter the code never uses stays, so the lookup can say it is not a code rather than
 * the field swallowing a key without a word.
 */
export function typedCode(input: string): string {
    const letters = input
        .toUpperCase()
        .replace(/[^A-Z]/g, '')
        .slice(0, USER_CODE_LENGTH);
    return letters.length > 4 ? `${letters.slice(0, 4)}-${letters.slice(4)}` : letters;
}

type LinkStep = 'unavailable' | 'sign-in' | 'signing-in' | 'enter-code' | 'confirm' | 'added' | 'denied';

interface LinkStepInput {
    accountStatus: AccountStatus;
    lookedUp: boolean;
    outcome: 'added' | 'denied' | null;
}

export function linkStep(input: LinkStepInput): LinkStep {
    if (input.outcome !== null) {
        return input.outcome;
    }
    switch (input.accountStatus) {
        case 'unavailable':
            return 'unavailable';
        case 'signed-out':
            return 'sign-in';
        case 'loading':
        case 'signing-in':
            return 'signing-in';
        case 'signed-in':
            return input.lookedUp ? 'confirm' : 'enter-code';
    }
}

interface LinkRequestState {
    open: boolean;
    code: string | null;
}

/* The dialog the `/link` page opens, outside the settings: the web client may show it before any machine is picked. */
export const useLinkRequest = create<LinkRequestState>(() => ({ open: false, code: null }));

export function startLinkRequest(): void {
    const arrived = linkRequestOf(location.pathname, location.search);
    if (arrived !== null) {
        rememberLink(localStorage, arrived.code);
        // The code leaves the address bar, so a reload or a screenshot carries none.
        history.replaceState(null, '', '/');
    }
    const pending = rememberedLink(localStorage);
    if (pending !== null) {
        useLinkRequest.setState({ open: true, code: pending.code });
    }
}

export function closeLinkRequest(): void {
    forgetLink(localStorage);
    useLinkRequest.setState({ open: false, code: null });
}
