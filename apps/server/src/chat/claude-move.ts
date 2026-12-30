import { mkdir, rmdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { claudeProjectSlug, findClaudeSession } from '@adecore/agents/chat';
import type { ChatInfo } from '@ruimte/contracts';
import { bestEffort } from '../best-effort.ts';
import { isDirectory } from '../disk/is-directory.ts';
import { renameNoReplace } from '../disk/no-replace-rename.ts';
import { isPathSegment } from '../disk/path-segment.ts';
import { realOrSelf } from '../disk/real-path.ts';
import { errorText } from '../error-text.ts';
import { ChatError } from './errors.ts';

interface MovedTranscript {
    /* Puts back what moved, last first; a second call does nothing. */
    undo(): Promise<void>;
}

interface MoveTranscriptOptions {
    projectsDir: string;
    sessionId: string;
    fromCwd: string;
    toCwd: string;
}

/*
 * Moves a Claude session's transcript to the folder Claude Code keeps for the new working directory,
 * so `--resume` finds it there: the `<id>.jsonl` file and the `<id>` folder beside it, where its
 * subagents write. Nothing is replaced; a name already taken undoes what moved and refuses with `move-failed`.
 * The file is looked up by session id, since a slug the CLI wrote differently sits elsewhere.
 */
export async function moveClaudeTranscript(options: MoveTranscriptOptions): Promise<MovedTranscript> {
    const { projectsDir, sessionId, fromCwd, toCwd } = options;
    if (!isPathSegment(sessionId)) {
        throw new ChatError('move-failed', 'Could not move the conversation');
    }
    const found = await findClaudeSession(projectsDir, sessionId, fromCwd);
    // Claude Code runs in the resolved folder (its working directory is never a symlink), so that is what it slugs.
    const targetDir = join(projectsDir, claudeProjectSlug(await realOrSelf(toCwd)));
    // No file: a chat nobody wrote in, or a CLI that keeps none here. Already there: the folders share a slug.
    if (found === null || dirname(found) === targetDir) {
        return { undo: () => Promise.resolve() };
    }

    const moved: Array<{ from: string; to: string }> = [];
    let created: string | undefined;
    let undone = false;
    const undo = async (): Promise<void> => {
        if (undone) {
            return;
        }
        undone = true;
        let failure: unknown = null;
        for (const step of moved.toReversed()) {
            try {
                await renameNoReplace(step.to, step.from);
            } catch (e) {
                failure ??= e;
            }
        }
        if (created !== undefined) {
            await bestEffort('rmdir', rmdir(targetDir));
        }
        if (failure !== null) {
            throw new ChatError('move-failed', `The conversation could not be put back where it was: ${errorText(failure)}`);
        }
    };

    try {
        created = await mkdir(targetDir, { recursive: true });
        const sessionFolder = join(dirname(found), sessionId);
        const parts = [{ from: found, to: join(targetDir, `${sessionId}.jsonl`) }];
        if (await isDirectory(sessionFolder)) {
            parts.push({ from: sessionFolder, to: join(targetDir, sessionId) });
        }
        for (const part of parts) {
            await renameNoReplace(part.from, part.to);
            moved.push(part);
        }
    } catch (e) {
        await bestEffort('undo', undo());
        throw new ChatError('move-failed', `The conversation could not be moved: ${errorText(e)}`);
    }
    return { undo };
}

/* Puts the Claude conversation of a chat under the slug of `folder`; null for a chat that keeps none there. */
export async function fileTranscript(
    chats: { claudeProjectsDirOf(info: Pick<ChatInfo, 'account' | 'provider'>): string },
    info: ChatInfo,
    folder: string,
    move: typeof moveClaudeTranscript = moveClaudeTranscript
): Promise<Awaited<ReturnType<typeof moveClaudeTranscript>> | null> {
    // Empty for a provider that does not run Claude Code; one with a config folder of its own has its transcripts there.
    const projectsDir = chats.claudeProjectsDirOf(info);
    if (info.agentSessionId === null || projectsDir === '') {
        return null;
    }
    return move({ projectsDir, sessionId: info.agentSessionId, fromCwd: info.cwd, toCwd: folder });
}
