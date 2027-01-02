import {
    ARTIFACT_KINDS,
    ArtifactProvenanceSchema,
    isKnownArtifactKind,
    slugOf,
    type Artifact,
    type ArtifactSummary,
    type ArtifactVersion,
    type KnownArtifactKind
} from '@ruimte/contracts';
import { runsOf } from '@/runs-of';

export const ALL = 'all';
export const KINDS: readonly KnownArtifactKind[] = ARTIFACT_KINDS;
export const SOURCES = ArtifactProvenanceSchema.shape.maker.options;
export const DATES = [ALL, 'today', 'week', 'month', 'older'] as const;
export const SIZES = [ALL, '1mb', '100mb', '1gb'] as const;

export type ArtifactSource = (typeof SOURCES)[number];
type DateFilter = (typeof DATES)[number];
type SizeFilter = (typeof SIZES)[number];
type DateGroup = 'today' | 'week' | 'earlier';

/* An artifact in a list over one or more machines, with the machine that keeps it. */
export type ListedArtifact = ArtifactSummary & { endpointId: string };

export interface OutputFilters {
    project: string;
    kind: KnownArtifactKind | 'all';
    source: ArtifactSource | 'all';
    routine: string;
    date: DateFilter;
    size: SizeFilter;
}

const DAY_MS = 24 * 60 * 60 * 1000;
const SIZE_FLOOR: Record<SizeFilter, number> = { all: 0, '1mb': 1024 * 1024, '100mb': 100 * 1024 * 1024, '1gb': 1024 * 1024 * 1024 };

export function defaultFilters(projectId: string | null): OutputFilters {
    return { project: projectId ?? ALL, kind: ALL, source: ALL, routine: ALL, date: ALL, size: ALL };
}

export function filtersChanged(filters: OutputFilters, projectId: string | null): boolean {
    const defaults = defaultFilters(projectId);
    return (Object.keys(defaults) as (keyof OutputFilters)[]).some((key) => filters[key] !== defaults[key]);
}

/* A kind this version does not know is drawn as an export: a file to keep, which every client can list. */
export function drawnKind(kind: string): KnownArtifactKind {
    return isKnownArtifactKind(kind) ? kind : 'export';
}

function startOfDay(now: number): number {
    const day = new Date(now);
    day.setHours(0, 0, 0, 0);
    return day.getTime();
}

export function matchesFilters(artifact: ArtifactSummary, filters: OutputFilters, query: string, now: number): boolean {
    const at = artifact.latest.createdAt;
    const today = startOfDay(now);
    if (filters.project !== ALL && artifact.projectId !== filters.project) {
        return false;
    }
    if (filters.kind !== ALL && drawnKind(artifact.kind) !== filters.kind) {
        return false;
    }
    if (filters.source !== ALL && artifact.latest.provenance.maker !== filters.source) {
        return false;
    }
    if (filters.routine !== ALL && artifact.latest.provenance.routineId !== filters.routine) {
        return false;
    }
    if (
        (filters.date === 'today' && at < today) ||
        (filters.date === 'week' && at < today - 6 * DAY_MS) ||
        (filters.date === 'month' && at < today - 29 * DAY_MS) ||
        (filters.date === 'older' && at >= today - 29 * DAY_MS)
    ) {
        return false;
    }
    if (filters.size !== ALL && artifact.totalBytes <= SIZE_FLOOR[filters.size]) {
        return false;
    }
    const needle = query.trim().toLowerCase();
    return needle === '' || artifact.title.toLowerCase().includes(needle) || (artifact.key ?? '').includes(needle);
}

function dateGroupOf(at: number, now: number): DateGroup {
    const today = startOfDay(now);
    if (at >= today) {
        return 'today';
    }
    return at >= today - 6 * DAY_MS ? 'week' : 'earlier';
}

export function groupByDate<Row extends ArtifactSummary>(artifacts: readonly Row[], now: number): { group: DateGroup; artifacts: Row[] }[] {
    const sorted = [...artifacts].sort((left, right) => right.latest.createdAt - left.latest.createdAt);

    return runsOf(sorted, (artifact) => dateGroupOf(artifact.latest.createdAt, now)).map(({ key, items }) => ({ group: key, artifacts: items }));
}

export function routinesOf(artifacts: readonly ArtifactSummary[]): string[] {
    return [...new Set(artifacts.flatMap((artifact) => (artifact.latest.provenance.routineId === undefined ? [] : [artifact.latest.provenance.routineId])))];
}

export function comparable(version: ArtifactVersion): boolean {
    const file = version.files[0];
    return version.files.length === 1 && file !== undefined && isPlainTextMime(file.mime);
}

/* Whether a file shows as lines of plain text; HTML is a page, so it is not. */
export function isPlainTextMime(mime: string): boolean {
    return mime.startsWith('text/') && mime !== 'text/html';
}

export function suggestedCopyName(artifact: Artifact, version: ArtifactVersion): string {
    if (version.files.length === 1) {
        const name = version.files[0]!.name;
        return name.slice(name.lastIndexOf('/') + 1);
    }
    return slugOf(artifact.title, 'output');
}

/* The ids from `anchor` to `target` as the list shows them, both ends in; only `target` when the anchor left the list. */
export function rangeBetween(ordered: readonly string[], anchor: string | null, target: string): string[] {
    const from = anchor === null ? -1 : ordered.indexOf(anchor);
    const to = ordered.indexOf(target);

    if (from === -1 || to === -1) {
        return [target];
    }

    return ordered.slice(Math.min(from, to), Math.max(from, to) + 1);
}
