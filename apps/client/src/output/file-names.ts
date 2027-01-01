import type { Artifact, ArtifactFile, ArtifactVersion } from '@ruimte/contracts';

function numbered(name: string, count: number): string {
    const dot = name.lastIndexOf('.');
    const stemEnd = dot > name.lastIndexOf('/') + 1 ? dot : name.length;

    return `${name.slice(0, stemEnd)} (${count})${name.slice(stemEnd)}`;
}

/* The names of a version's files in their order, a later one numbered where two share a name, since a tree and a zip know a file by its path. */
export function distinctNames(files: readonly Pick<ArtifactFile, 'name'>[]): string[] {
    const given = new Set(files.map((file) => file.name));
    const taken = new Set<string>();

    return files.map(({ name }) => {
        let distinct = name;

        for (let count = 2; taken.has(distinct) || (distinct !== name && given.has(distinct)); count++) {
            distinct = numbered(name, count);
        }

        taken.add(distinct);

        return distinct;
    });
}

export function baseNameOf(name: string): string {
    return name.slice(name.lastIndexOf('/') + 1);
}

/* What a whole version is saved as, without what a file system refuses in a name. */
export function zipNameOf(artifact: Pick<Artifact, 'title'>, version: Pick<ArtifactVersion, 'number'>): string {
    const title = artifact.title
        // oxlint-disable-next-line no-control-regex -- a control character in a title is one of the things this takes out.
        .replace(/[\u0000-\u001f\u007f/\\:*?"<>|]+/g, ' ')
        .replace(/\s+/g, ' ')
        .replace(/^[\s.]+/, '')
        .trim()
        .slice(0, 120)
        .trim();

    return `${title === '' ? 'Output' : title} v${version.number}.zip`;
}
