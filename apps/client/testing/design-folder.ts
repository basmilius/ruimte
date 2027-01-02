import type { FsEntry } from '@ruimte/contracts';

/* The folder of the private design named Pricing in the project of the fake workspace. */
export const FOLDER = '/work/atlas/.ruimte/private/designs/pricing';

export function page(name: string, mtime: number): FsEntry {
    return { name, path: `${FOLDER}/${name}`, kind: 'file', size: 10, mtime, hidden: false, ignored: false };
}
