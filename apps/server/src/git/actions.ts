import type { GitActionPayload, GitActionPhase, GitActionResult } from '@ruimte/contracts';
import { conflictedFiles, conflictSummary } from './conflict.ts';
import { readMergeHooks } from './merge-hooks.ts';
import { localBranch } from './refs.ts';
import {
    LEAVE_NOTHING_OUT,
    git,
    gitOrThrow,
    leavingOut,
    runGit,
    streamCommand,
    toplevel,
    verifyRev,
    GitError,
    type GitErrorCode,
    type LeftOut
} from './run.ts';
import { literal, stashStamp } from './stage.ts';

// A push over a slow link is allowed to take this long before the daemon gives up on it, a pre-push hook included.
const NETWORK_TIMEOUT_MS = 120_000;

// Fails an HTTPS transfer that moved less than 1 KB a second for 30 seconds, long before the timeout above.
const LOW_SPEED = ['-c', 'http.lowSpeedLimit=1000', '-c', 'http.lowSpeedTime=30'];

// What git writes for each ref a server's hook refused, such as `(pre-receive hook declined)`.
const REMOTE_HOOK = /\(([\w-]+) hook declined\)/;

// A line git writes per ref the remote refused. A pre-push hook stops git before any ref is sent, so it leaves none.
const REF_REFUSED = /^\s*!\s*\[/m;

export type ProgressSink = (phase: GitActionPhase, line: string) => void;

/*
 * One action while it runs: the git that is going right now, so a cancel can end it, and whether a
 * cancel already came in, so the step after this one never starts.
 */
export class Job {
    canceled = false;
    private kill: (() => void) | null = null;

    hold(kill: () => void): void {
        this.kill = kill;
        if (this.canceled) {
            kill();
        }
    }

    cancel(): void {
        this.canceled = true;
        this.kill?.();
    }
}

interface StepOptions {
    /* Talks to a remote: ended after NETWORK_TIMEOUT_MS, and a stalled HTTPS transfer fails sooner. */
    network?: boolean;
}

type Step = (phase: GitActionPhase, args: string[], options?: StepOptions) => Promise<string>;

/* A step whose failure is an outcome rather than the end of the action, such as a merge that conflicts. */
type Attempt = (phase: GitActionPhase, args: string[], options?: StepOptions) => Promise<{ code: number; text: string; timedOut: boolean; canceled: boolean }>;

type Fail = (text: string, args: string[], code?: GitErrorCode) => never;

interface Steps {
    step: Step;
    attempt: Attempt;
    fail: Fail;
    joining(phase: GitActionPhase, args: string[], clean: (text: string) => string, options?: StepOptions): Promise<GitActionResult>;
    done(summary: string, extra?: Partial<GitActionResult>): GitActionResult;
}

/* What git wrote, trimmed: the message of a failure and the body of a copy. */
function textOf(stdout: string, stderr: string): string {
    return `${stdout}${stderr}`.trim();
}

function summaryOf(output: string, fallback: string): string {
    const last = output.split('\n').findLast((line) => line.trim() !== '');
    return last?.trim() || fallback;
}

/*
 * Every action the git panel takes, run as a list of git calls whose output is streamed while they
 * run. Nothing here ever reaches a shell: the arguments are lists, and a branch name or a commit
 * message is one argument however it is spelled.
 */
export class GitActions {
    private readonly running = new Map<string, Job>();
    private readonly leftOut: LeftOut;

    constructor(leftOut: LeftOut = LEAVE_NOTHING_OUT) {
        this.leftOut = leftOut;
    }

    cancel(actionId: string): void {
        this.running.get(actionId)?.cancel();
    }

    /*
     * A slot for a process that is not an action of ours but is stopped the same way: the CLI that
     * writes a commit message answers to the same `git.cancel`.
     */
    claim(actionId: string): { hold(kill: () => void): void; release(): void } {
        const job = new Job();
        this.running.set(actionId, job);
        return {
            hold: (kill) => job.hold(kill),
            release: () => {
                if (this.running.get(actionId) === job) {
                    this.running.delete(actionId);
                }
            }
        };
    }

    /* `only` narrows a commit to these pathspecs, whatever else is staged. */
    async run(payload: GitActionPayload, sink: ProgressSink, only?: readonly string[]): Promise<GitActionResult> {
        const job = new Job();
        this.running.set(payload.actionId, job);
        try {
            return await this.perform(payload, sink, job, only);
        } finally {
            this.running.delete(payload.actionId);
        }
    }

    private async perform(payload: GitActionPayload, sink: ProgressSink, job: Job, only?: readonly string[]): Promise<GitActionResult> {
        const top = await toplevel(payload.cwd);
        const output: string[] = [];
        // Set when the network timeout ended the job, so the failure says time ran out and not that a person canceled.
        let timedOut = false;

        /* One call: its lines go out as progress and are kept for the result at the same time. */
        const attempt: Attempt = async (phase, args, options = {}) => {
            if (job.canceled) {
                throw new GitError('git-failed', 'The action was canceled.');
            }
            sink(phase, '');
            const timer =
                options.network === true
                    ? setTimeout(() => {
                          timedOut = true;
                          job.cancel();
                      }, NETWORK_TIMEOUT_MS)
                    : null;
            try {
                const result = await streamCommand('git', [...(options.network === true ? LOW_SPEED : []), ...args], top, {
                    onLine: (line) => sink(phase, line),
                    onSpawn: (kill) => job.hold(kill),
                    group: true
                });
                const text = textOf(result.stdout, result.stderr);
                output.push(text);
                const ended = timedOut && result.code !== 0;

                return { code: result.code, text: ended ? timeoutText(args[0] ?? 'git', text) : text, timedOut: ended, canceled: job.canceled };
            } finally {
                if (timer !== null) {
                    clearTimeout(timer);
                }
            }
        };

        const fail: Fail = (text, args, code = 'git-failed') => {
            sink('failed', text);
            throw new GitError(code, job.canceled && !timedOut ? 'The action was canceled.' : text || `git ${args[0]} failed`);
        };

        const step: Step = async (phase, args, options = {}) => {
            const { code, text } = await attempt(phase, args, options);
            return code === 0 ? text : fail(text, args);
        };

        const done = (summary: string, extra: Partial<GitActionResult> = {}): GitActionResult => {
            sink('done', summary);
            return { actionId: payload.actionId, summary, output: output.join('\n').trim(), ...extra };
        };

        /*
         * A step that brings two histories together. Git refusing halfway is not a failure here: the
         * files it left unmerged are the outcome, and the checkout keeps the operation until a person
         * finishes it or takes it back.
         */
        const joining = async (phase: GitActionPhase, args: string[], clean: (text: string) => string, options?: StepOptions): Promise<GitActionResult> => {
            const { code, text } = await attempt(phase, args, options);
            if (code === 0) {
                return done(clean(text));
            }
            const conflicts = await conflictedFiles(top);
            if (conflicts.length === 0) {
                return fail(text, args);
            }
            return done(conflictSummary(conflicts.length), { conflicts });
        };
        const steps: Steps = { step, attempt, fail, joining, done };

        const [head, tracking] = await Promise.all([
            // In full, since a tag of the same name makes git shorten the branch to `heads/<name>`.
            git(['symbolic-ref', '--quiet', 'HEAD'], top),
            git(['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{upstream}'], top)
        ]);
        const branch = head?.trim().replace(/^refs\/heads\//, '') ?? 'HEAD';
        const upstream = tracking?.trim() || null;

        switch (payload.kind) {
            case 'fetch': {
                const text = await step('fetch', ['fetch', '--prune', '--progress'], { network: true });
                return done(text === '' ? 'Nothing new to fetch.' : 'Fetched from the remote.');
            }
            case 'pull': {
                return await this.pull(payload, steps, branch, top);
            }
            case 'push':
            case 'publish':
            case 'force-push': {
                return done(await this.push(payload, steps, branch, upstream, top));
            }
            case 'sync': {
                if (upstream !== null) {
                    const pulled = await this.pull(payload, steps, branch, top);
                    // Nothing is pushed over a checkout that waits on a person.
                    if (pulled.conflicts !== undefined) {
                        return pulled;
                    }
                }
                await this.push(payload, steps, branch, upstream, top);
                return done(`Synced ${branch}.`);
            }
            case 'checkout': {
                const ref = operand(payload.ref, 'a branch to check out');
                const local = await localBranch(top, ref);

                if (payload.stash === true) {
                    const args = ['stash', 'push', '--include-untracked', '--message', `ruimte-switch-${stashStamp()}`];
                    await step('stash', [...args, ...leavingOut(await this.leftOut(top))]);
                }
                await step('branch', local === null ? await checkoutArgs(top, ref) : ['checkout', '--end-of-options', local]);
                return done(`Now on ${local ?? ref}.`);
            }
            case 'create-branch': {
                const name = operand(payload.name, 'a name for the branch');
                const start = payload.ref ? [operand(payload.ref, 'a branch to start from')] : [];
                await step('branch', ['checkout', '-b', name, '--end-of-options', ...start]);
                return done(`Created ${name}.`);
            }
            case 'rename-branch': {
                const name = operand(payload.name, 'a name for the branch');
                await step('branch', ['branch', '--move', '--end-of-options', name]);
                return done(`${branch} is now ${name}.`);
            }
            case 'delete-branch': {
                const named = operand(payload.ref, 'a branch to delete');
                const ref = (await localBranch(top, named)) ?? named;
                const args = ['branch', '--delete', ...(payload.force === true ? ['--force'] : []), '--end-of-options', ref];
                const deleted = await attempt('branch', args);
                if (deleted.code !== 0) {
                    fail(deleted.text, args, deleted.text.includes('not fully merged') ? 'branch-not-merged' : 'git-failed');
                }
                return done(`Deleted ${ref}.`);
            }
            case 'merge': {
                const ref = operand(payload.ref, 'a branch to merge');
                return await joining('merge', ['merge', '--no-edit', '--end-of-options', ref], (text) => summaryOf(text, `Merged ${ref} into ${branch}.`));
            }
            case 'rebase': {
                const ref = operand(payload.ref, 'a branch to rebase onto');
                return await joining('rebase', ['rebase', '--end-of-options', ref], (text) => summaryOf(text, `Rebased ${branch} onto ${ref}.`));
            }
            case 'stash': {
                const args = ['stash', 'push', '--include-untracked'];
                if (payload.subject !== undefined && payload.subject.trim() !== '') {
                    args.push('--message', payload.subject.trim());
                }
                const text = await step('stash', [...args, ...leavingOut(await this.leftOut(top))]);
                return done(text.includes('No local changes') ? 'There was nothing to stash.' : 'Changes are in a stash.');
            }
            case 'stash-pop': {
                const stash = payload.ref ? [operand(payload.ref, 'a stash to take back')] : [];
                return await joining('stash', ['stash', 'pop', '--end-of-options', ...stash], () => `Took ${payload.ref ?? 'the newest stash'} back.`);
            }
            case 'commit': {
                const commit = only === undefined ? await this.commit(payload, step, top) : await this.commitOnly(payload, step, top, only);
                return done(`Committed ${commit.subject}.`, { commit });
            }
            case 'commit-push': {
                const commit = await this.commit(payload, step, top);
                const pushed = await this.push(payload, steps, branch, upstream, top);
                return done(`Committed ${commit.subject}. ${pushed}`, { commit });
            }
        }
    }

    /*
     * A pull only fast-forwards until a person says how a branch that moved on both sides comes
     * together. Git's refusal is a question rather than a failure, so it comes back as one the panel
     * can ask; with an answer the pull merges or rebases, and the files it leaves unmerged are the
     * outcome of the action.
     */
    private async pull(payload: GitActionPayload, steps: Steps, branch: string, top: string): Promise<GitActionResult> {
        const summary = (text: string): string => (text.includes('Already up to date') ? 'Already up to date.' : `Pulled into ${branch}.`);
        if (payload.strategy === undefined) {
            const args = ['pull', '--ff-only', '--progress'];
            const { code, text, canceled } = await steps.attempt('pull', args, { network: true });
            if (code === 0) {
                return steps.done(summary(text));
            }
            // A pull that ended early, canceled or out of time, says nothing about how the two sides stand.
            if (!canceled && (await diverged(top))) {
                throw new GitError('diverged', `${branch} and the remote have both moved on.`);
            }
            return steps.fail(text, args);
        }
        const args = ['pull', payload.strategy === 'rebase' ? '--rebase' : '--no-rebase', '--no-edit', '--progress'];
        return await steps.joining('pull', args, summary, { network: true });
    }

    private async push(payload: GitActionPayload, steps: Steps, branch: string, upstream: string | null, top: string): Promise<string> {
        const args = ['push', '--progress'];
        if (payload.kind === 'force-push') {
            args.push('--force-with-lease');
        }
        const remote = await publishRemote(top, branch, upstream);
        if (remote !== null) {
            // Both sides in full: git sends a name on its own to the upstream while `push.default` is `upstream`.
            args.push('--set-upstream', remote, branch === 'HEAD' ? branch : `refs/heads/${branch}:refs/heads/${branch}`);
        }
        const { code, text, timedOut } = await steps.attempt('push', args, { network: true });

        if (code !== 0) {
            steps.fail(pushFailure(text, timedOut, await hasPrePushHook(top)), args);
        }

        if (text.includes('Everything up-to-date')) {
            return 'Everything was already pushed.';
        }
        if (remote === null) {
            return `Pushed ${branch}.`;
        }
        // The configuration may hold an address here, which can carry a token.
        return `Published ${branch} to ${/[:/\\]/.test(remote) ? 'its remote' : remote}.`;
    }

    private async commit(payload: GitActionPayload, step: Step, top: string): Promise<{ hash: string; subject: string }> {
        if (payload.stageAll === true) {
            // Git takes an added file for a resolved one, conflict markers and all.
            const [first, ...others] = await conflictedFiles(top);

            if (first !== undefined) {
                throw new GitError(
                    'merge-conflict',
                    others.length === 0
                        ? `${first} still conflicts. Resolve it before you commit.`
                        : `${others.length + 1} files still conflict. Resolve them before you commit.`
                );
            }

            await step('stage', ['add', '--all', ...leavingOut(await this.leftOut(top))]);
        }
        const subject = required(payload.subject?.trim(), 'a commit message');
        const body = payload.body?.trim() ?? '';
        const amend = payload.amend === true;
        if (amend && (await verifyRev('HEAD', top)) === null) {
            throw new GitError('git-failed', 'There is no commit to amend yet.');
        }
        await step('commit', ['commit', ...(amend ? ['--amend'] : []), '--message', subject, ...(body === '' ? [] : ['--message', body])]);
        const hash = (await git(['rev-parse', 'HEAD'], top))?.trim() ?? '';
        return { hash, subject };
    }

    /*
     * A commit of these paths as they are on disk. Git builds it on an index of its own, so what else is staged stays
     * staged and stays out; it refuses one while a merge waits. A new file has to be known to the index first, which is
     * taken back when nothing was committed.
     */
    private async commitOnly(payload: GitActionPayload, step: Step, top: string, only: readonly string[]): Promise<{ hash: string; subject: string }> {
        const subject = required(payload.subject?.trim(), 'a commit message');
        const added = (await gitOrThrow(['ls-files', '--others', '--exclude-standard', '-z', '--', ...only], top)).split('\0').filter(Boolean);

        if (added.length > 0) {
            await step('stage', ['add', '--intent-to-add', '--', ...literal(added)]);
        }

        try {
            await step('commit', ['commit', '--only', '--message', subject, '--', ...only]);
        } catch (e) {
            if (added.length > 0) {
                await runGit(['update-index', '--force-remove', '-z', '--stdin'], top, { stdin: `${added.join('\0')}\0` });
            }

            throw e;
        }

        return { hash: (await git(['rev-parse', 'HEAD'], top))?.trim() ?? '', subject };
    }
}

/* A field the kind cannot do without; a client that leaves it out is asking for a failure, not a git. */
function required(value: string | undefined, what: string): string {
    if (value === undefined || value === '') {
        throw new GitError('git-failed', `This action needs ${what}.`);
    }
    return value;
}

/*
 * A ref or a name from the client, which git would read as an option when it starts with a dash:
 * `--force` on a checkout throws work away and `--exec=` on a rebase runs a command.
 */
function operand(value: string | undefined, what: string): string {
    const text = required(value, what);
    if (text.startsWith('-')) {
        throw new GitError('git-failed', `A branch or ref never starts with a dash: ${text}`);
    }
    return text;
}

/*
 * Makes a branch at `start`, or at HEAD without one, and leaves the checkout on the branch it is on: nothing that works
 * there ends up on another branch. Answers the commit the branch is at.
 */
export async function makeBranch(cwd: string, name: string, start: string | undefined): Promise<string> {
    const top = await toplevel(cwd);
    const branch = operand(name, 'a name for the branch');
    const from = start === undefined ? 'HEAD' : operand(start, 'a branch to start from');

    if ((await verifyRev(`refs/heads/${branch}`, top)) !== null) {
        throw new GitError('branch-exists', `${branch} is already a branch of this repository.`);
    }

    const commit = await verifyRev(`${from}^{commit}`, top);

    if (commit === null) {
        throw new GitError('ref-not-found', `${from} does not name a commit in this repository.`);
    }

    await gitOrThrow(['branch', '--end-of-options', branch, from], top);

    return commit;
}

/*
 * The remote to publish a branch to under its own name, or null when a plain `git push` goes to the right place.
 * An upstream of another name, which a rename and a branch cut from `origin/main` both leave, is not that place:
 * git refuses the push. That refusal is only a slip under `simple`, git's own default. Any other `push.default` is a
 * choice of the person, such as `upstream` for that other branch or `nothing` for no push without a named branch.
 *
 * A branch that tracks another local one has `.` for a remote. Git would push it into this repository, which a person
 * only means with `upstream`; the values that push under the branch's own name publish it.
 */
async function publishRemote(top: string, branch: string, upstream: string | null): Promise<string | null> {
    const config = async (key: string): Promise<string | null> => (await git(['config', '--get', key], top))?.trim() || null;
    const tracked = await config(`branch.${branch}.remote`);
    const chosen = (await config(`branch.${branch}.pushRemote`)) ?? (await config('remote.pushDefault'));

    // Pulling from one remote and pushing to another is set up on purpose, and git then pushes under the branch's own name.
    if (upstream !== null && chosen !== null && chosen !== tracked) {
        return null;
    }

    if (upstream !== null) {
        const pushDefault = (await config('push.default')) ?? 'simple';
        const settled =
            tracked === '.'
                ? ['nothing', 'upstream', 'tracking'].includes(pushDefault)
                : (await config(`branch.${branch}.merge`)) === `refs/heads/${branch}` ||
                  pushDefault !== 'simple' ||
                  (await config(`remote.${tracked}.push`)) !== null;

        if (settled) {
            return null;
        }
    }

    return chosen ?? (tracked === '.' ? null : tracked) ?? (await defaultRemote(top));
}

async function defaultRemote(top: string): Promise<string> {
    const remotes = (await git(['remote'], top))?.split('\n').filter((name) => name !== '') ?? [];
    const remote = remotes.length === 1 ? remotes[0] : remotes.find((name) => name === 'origin');

    if (remote === undefined) {
        throw new GitError(
            'git-failed',
            remotes.length === 0
                ? 'This repository has no remote to publish to.'
                : 'This repository has several remotes and none is set to push to. Name one in remote.pushDefault of its git configuration.'
        );
    }

    return remote;
}

/*
 * Checking out a remote branch means making the local one that follows it, unless a local branch of
 * that name is already there, in which case that is the branch the person means.
 */
async function checkoutArgs(top: string, ref: string): Promise<string[]> {
    const short = ref.slice(ref.indexOf('/') + 1);
    if ((await verifyRev(`refs/remotes/${ref}`, top)) !== null) {
        return (await verifyRev(`refs/heads/${short}`, top)) !== null
            ? ['checkout', '--end-of-options', short]
            : ['checkout', '--track', '--end-of-options', ref];
    }
    return ['checkout', '--end-of-options', ref];
}

function timeoutText(command: string, text: string): string {
    const said = text === '' ? '' : ` Git said: ${text}`;

    return `git ${command} took longer than ${NETWORK_TIMEOUT_MS / 60_000} minutes, so the machine stopped it.${said}`;
}

/* Whether the checkout runs a pre-push hook, which git counts inside the time a push has. */
async function hasPrePushHook(top: string): Promise<boolean> {
    const read = await readMergeHooks([{ cwd: top, events: ['pre-push'] }]).catch(() => null);

    return read !== null && read.hooks.length > 0;
}

/*
 * Why a push failed, in words a person can act on. Git says nothing of a pre-push hook that refused, only that the
 * push failed, so a failure with a hook in place and no ref the remote refused is put down to the hook.
 */
export function pushFailure(text: string, timedOut: boolean, prePushHook: boolean): string {
    if (timedOut) {
        return prePushHook ? `${text} The pre-push hook of this repository runs within that time.` : text;
    }

    const remoteHook = REMOTE_HOOK.exec(text)?.[1];

    if (remoteHook !== undefined) {
        return `The ${remoteHook} hook of the remote refused the push.\n\n${text}`;
    }

    if (prePushHook && !REF_REFUSED.test(text) && text.includes('failed to push some refs')) {
        return `The pre-push hook of this repository refused the push.\n\n${text}`;
    }

    return text;
}

async function diverged(cwd: string): Promise<boolean> {
    const counts = (await git(['rev-list', '--left-right', '--count', '@{upstream}...HEAD'], cwd))?.trim().split(/\s+/);
    return Number.parseInt(counts?.[0] ?? '', 10) > 0 && Number.parseInt(counts?.[1] ?? '', 10) > 0;
}
