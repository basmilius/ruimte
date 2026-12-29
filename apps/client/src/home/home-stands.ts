import type { ConnectionState } from '@/transport';
import type { Ways } from './ways';

export interface HomeStart {
    /* The projects this client knows of, those a machine answered in an earlier session included. */
    projects: number;
    before: Ways['before'];
    /* The account or its list of machines could not be read, so nothing follows on the wait. */
    accountFailed: boolean;
    /* The link of every machine of the person, undefined for one that has none yet. */
    links: readonly (Pick<ConnectionState, 'status' | 'attempts' | 'failure'> | undefined)[];
}

/* Whether a machine answered, or said by a first try that failed that it may not. */
function settled(link: HomeStart['links'][number]): boolean {
    return link !== undefined && (link.status === 'open' || link.attempts > 0 || typeof link.failure === 'string');
}

/* Whether Home says something about the person's own work, or what stands in the way of it. Until then it only has what it always shows. */
export function homeStands({ projects, before, accountFailed, links }: HomeStart): boolean {
    if (projects > 0 || before === 'sign-in' || accountFailed) {
        return true;
    }

    return before === null && (links.length === 0 || links.some(settled));
}
