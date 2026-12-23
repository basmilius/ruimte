export interface Commit {
    hash: string;
    shortHash: string;
    subject: string;
}

export type Group = 'breaking' | 'features' | 'fixes' | 'performance' | 'documentation' | 'other' | 'housekeeping';

export interface Change {
    commit: Commit;
    group: Group;
    scope: string | null;
    text: string;
}

export interface Repository {
    /** The folder of the project the git calls name it by: `.` or one folder down. */
    folder: string;
    name: string;
    root: string;
    branch: string | null;
    upstream: string | null;

    /** Where its changelog goes, relative to the project folder. */
    changelog: string;

    /** The same file as the repository names it, or null when the folder does not lie under the root by name. */
    changelogInRepository: string | null;
}

/** The headings of the notes, in their order. They go into a file of the project, so they do not follow the language of the window. */
const HEADINGS: readonly (readonly [Group, string])[] = [
    ['breaking', 'Breaking changes'],
    ['features', 'Features'],
    ['fixes', 'Fixes'],
    ['performance', 'Performance'],
    ['documentation', 'Documentation'],
    ['other', 'Other changes']
];

const GROUP_OF_TYPE: Record<string, Group> = {
    feat: 'features',
    fix: 'fixes',
    perf: 'performance',
    docs: 'documentation',
    build: 'housekeeping',
    chore: 'housekeeping',
    ci: 'housekeeping',
    style: 'housekeeping',
    test: 'housekeeping'
};

const VERSION = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?$/;
const VERSION_IN_NAME = /(?:^|[/@-])v?(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)$/;

export function isVersion(text: string): boolean {
    return VERSION.test(text);
}

/** The version a tag or a branch is named after: `v1.2.0`, `release/1.2.0` and `app@1.2.0` all name 1.2.0. */
export function versionIn(name: string): string | null {
    const version = VERSION_IN_NAME.exec(name)?.[1];

    return version !== undefined && isVersion(version) ? version : null;
}

function comparePrerelease(left: string, right: string): number {
    const leftParts = left.split('.');
    const rightParts = right.split('.');

    for (let i = 0; i < Math.max(leftParts.length, rightParts.length); i++) {
        const leftPart = leftParts[i];
        const rightPart = rightParts[i];

        if (leftPart === undefined || rightPart === undefined) {
            return leftPart === undefined ? -1 : 1;
        }

        if (leftPart === rightPart) {
            continue;
        }

        const leftIsNumber = /^\d+$/.test(leftPart);
        const rightIsNumber = /^\d+$/.test(rightPart);

        if (leftIsNumber && rightIsNumber) {
            return Number(leftPart) - Number(rightPart);
        }

        if (leftIsNumber !== rightIsNumber) {
            return leftIsNumber ? -1 : 1;
        }

        return leftPart < rightPart ? -1 : 1;
    }

    return 0;
}

export function compareVersions(left: string, right: string): number {
    const leftMatch = VERSION.exec(left);
    const rightMatch = VERSION.exec(right);

    if (leftMatch === null || rightMatch === null) {
        return 0;
    }

    for (let i = 1; i <= 3; i++) {
        const difference = Number(leftMatch[i]) - Number(rightMatch[i]);

        if (difference !== 0) {
            return difference;
        }
    }

    const leftPrerelease = leftMatch[4];
    const rightPrerelease = rightMatch[4];

    if (leftPrerelease === undefined || rightPrerelease === undefined) {
        return Number(leftPrerelease === undefined) - Number(rightPrerelease === undefined);
    }

    return comparePrerelease(leftPrerelease, rightPrerelease);
}

/** The names that carry a version, the highest first. A remote branch goes when its local one is there. */
export function versionNames(names: readonly string[]): string[] {
    const all = new Set(names);
    const isCopy = (name: string) => name.includes('/') && all.has(name.slice(name.indexOf('/') + 1));

    return [...all]
        .filter((name) => versionIn(name) !== null && !isCopy(name))
        .toSorted((left, right) => compareVersions(versionIn(right) ?? '', versionIn(left) ?? ''));
}

export function readChange(commit: Commit): Change {
    const match = /^(\w+)(?:\(([^)]+)\))?(!)?:\s*(.+)$/.exec(commit.subject);

    if (match === null) {
        return {
            commit,
            group: commit.subject.startsWith('Merge ') ? 'housekeeping' : 'other',
            scope: null,
            text: commit.subject
        };
    }

    const [, type = '', scope = null, breaking, text = ''] = match;

    return {
        commit,
        group: breaking === undefined ? (GROUP_OF_TYPE[type.toLowerCase()] ?? 'other') : 'breaking',
        scope,
        text
    };
}

export function countGroups(changes: readonly Change[]): { group: Group; count: number }[] {
    const groups: Group[] = [...HEADINGS.map(([group]) => group), 'housekeeping'];

    return groups.map((group) => ({ group, count: changes.filter((change) => change.group === group).length })).filter(({ count }) => count > 0);
}

export function draftNotes(changes: readonly Change[]): string {
    const sections = HEADINGS.flatMap(([group, heading]) => {
        const lines = changes
            .filter((change) => change.group === group)
            .map(({ commit, scope, text }) => {
                const sentence = text.charAt(0).toUpperCase() + text.slice(1);

                return `- ${scope === null ? '' : `**${scope}:** `}${sentence} (${commit.shortHash})`;
            });

        return lines.length === 0 ? [] : [`### ${heading}\n\n${lines.join('\n')}`];
    });

    return sections.join('\n\n');
}

export function suggestVersion(since: string | null, changes: readonly Change[]): string {
    const last = since === null ? null : versionIn(since);
    const match = last === null ? null : VERSION.exec(last);

    if (match === null) {
        return '0.1.0';
    }

    const [, major, minor, patch] = match.map(Number);

    if (match[4] !== undefined) {
        return `${major}.${minor}.${patch}`;
    }

    const breaking = changes.some((change) => change.group === 'breaking');

    if (breaking && major !== 0) {
        return `${Number(major) + 1}.0.0`;
    }

    if (breaking || changes.some((change) => change.group === 'features')) {
        return `${major}.${Number(minor) + 1}.0`;
    }

    return `${major}.${minor}.${Number(patch) + 1}`;
}

/** The tag this release gets, written as the last one was. */
export function tagFor(since: string | null, version: string): string {
    const last = since === null ? null : versionIn(since);

    if (since === null || last === null || since.includes('/')) {
        return `v${version}`;
    }

    return `${since.slice(0, -last.length)}${version}`;
}

function quote(argument: string): string {
    return /^[\w./@-]+$/.test(argument) ? argument : `'${argument.replaceAll("'", String.raw`'\''`)}'`;
}

export function pushCommands(release: { hash: string; branch: string; releaseBranch: string | null; upstream: string | null; tag: string }): string {
    const remote = release.upstream?.split('/')[0] ?? 'origin';
    const refs = [release.branch, ...(release.releaseBranch === null ? [] : [release.releaseBranch]), release.tag];

    return [`git tag ${quote(release.tag)} ${release.hash}`, `git push ${quote(remote)} ${refs.map(quote).join(' ')}`].join('\n');
}
