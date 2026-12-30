import { messageOf } from '@adecore/ui';
import i18next from 'i18next';
import { TransportError } from '@/transport-api/transport';

/* A refusal of Home in the language of this client; null for a code it has no words for. */
export function homeRefusal(code: string | undefined): string | null {
    switch (code) {
        case 'rev-conflict':
            return i18next.t('home:refused.pageChanged');
        case 'nothing-to-take':
            return i18next.t('home:refused.nothingToTake');
        case 'device-in-use':
            return i18next.t('home:refused.deviceInUse');
        case 'device-not-found':
            return i18next.t('home:refused.deviceNotFound');
        case 'block-stale':
            return i18next.t('home:refused.cardChanged');
        case 'stale-read':
        case 'chat-replaced':
            return i18next.t('home:refused.dataChanged');
        case 'projects-not-reachable':
            return i18next.t('home:refused.projectsNotReachable');
        case 'home-unreadable':
            return i18next.t('home:refused.homeUnreadable');
        case 'provider-not-installed':
            return i18next.t('home:refused.noAgent');
        default:
            return null;
    }
}

export function homeErrorOf(error: unknown): string {
    return (error instanceof TransportError ? homeRefusal(error.code) : null) ?? messageOf(error);
}

/* For a dialog that shows the message of what its question threw. */
export async function inHomeWords<Result>(work: Promise<Result>): Promise<Result> {
    try {
        return await work;
    } catch (e) {
        throw new Error(homeErrorOf(e), { cause: e });
    }
}
