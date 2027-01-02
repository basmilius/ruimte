import { relative, resolve, sep } from 'node:path';
import { realOrSelf } from '../disk/real-path.ts';

/* The checkout a folder is in and the main checkout of its repository; null or a throw when it is in none. */
export type CheckoutOf = (folder: string) => Promise<{ root: string; main: string } | null>;

/*
 * Names a path git answered from the root of a checkout as the project folder has it, with `/` between names. A file in a
 * worktree has the path of the same file in the project, so a worktree stands where the project's own checkout of that
 * repository is, and the main checkout stands for a repository the project folder is not in.
 */
export async function projectPathsOf(folder: string, main: string, checkoutOf: CheckoutOf): Promise<(path: string) => string> {
    const [base, repository] = await Promise.all([realOrSelf(folder), realOrSelf(main)]);
    const own = await checkoutOf(folder).catch(() => null);
    const isOwn = own !== null && (await realOrSelf(own.main)) === repository;
    // Git names its root with every symlink resolved, so the project folder is held against it the same way.
    const top = isOwn ? await realOrSelf(own.root) : repository;

    return (path) => relative(base, resolve(top, path)).split(sep).join('/');
}
