import { ToolRefusal } from '@adecore/agents/context';
import { narrowerMode } from '@adecore/agents/providers';
import { MAX_CHAT_PROMPT_LENGTH, MAX_PROMPT_LENGTH } from '@ruimte/actions';
import { AgentKindSchema, type AgentKind, type RuntimeMode } from '@ruimte/contracts';
import { z } from 'zod';
import { escapeRegExp } from '../escape-reg-exp.ts';
import { DEFAULT_RUNTIME_MODE } from '../providers/launch.ts';
import { shippedProviders, tableKinds } from '../providers/table.ts';
import type { AgentStartHost, AgentHost, AgentCall } from './host.ts';
import { readPromptFile } from './project-paths.ts';

/* The CLIs the daemon ships with, in menu order; an agent a person installed from the ACP registry comes on top. */
export const AGENT_KINDS = tableKinds();

/* A kind an agent may name. Whether this machine offers and has it is asked of its providers, where the agent starts. */
export function agentKindField(what: string) {
    const message = () => `${what} needs a CLI: ${AGENT_KINDS.join(', ')}, or the kind of an agent installed from the ACP registry`;
    return z.string({ error: message }).refine((kind) => AgentKindSchema.safeParse(kind).success, { error: message });
}

/* The shipped CLIs with a chat backend; the rest only ever runs in a shell, so an agent of theirs is always a terminal. */
export function chatKinds(): AgentKind[] {
    return shippedProviders()
        .filter((provider) => provider.capabilities.chat)
        .map((provider) => provider.kind);
}

/*
 * The account a child starts under when the call names none: its opener's when it runs the same CLI,
 * named even when that is the default one so the order of the accounts does not replace it; else none,
 * which starts it where its project or that order says. One the child's project turned off is dropped
 * rather than refused, since nobody chose it. An agent names an account only as `namedAccount` allows,
 * since an account is someone's costs.
 */
function inheritedAccount(call: AgentCall, kind: AgentKind, projectId: string): string | undefined {
    const opener = call.host.starts.accountOf?.(call.caller) ?? null;
    const account = opener !== null && opener.kind === kind ? (opener.account ?? kind) : undefined;
    return account !== undefined && call.host.starts.accountsOff?.(projectId, kind).includes(account) ? undefined : account;
}

const CLI = '([a-z0-9][a-z0-9-]*)';
// As `ProviderAccountIdSchema` spells it, so punctuation after it is no part of it.
const ACCOUNT_ID = '([a-z][a-z0-9_-]{0,63})';

/* The composer's `@account:<cli>/<id>`, and the account of its `@model:<cli>:<id>/<model>`, anywhere in a message. */
const ACCOUNT_TOKEN = new RegExp(`(?<=^|[\\s([{"'“‘])@(?:account:${CLI}/${ACCOUNT_ID}(?![a-z0-9_-])|model:${CLI}:${ACCOUNT_ID}/)`, 'g');

/* The same tokens as the whole of an `account` field. */
const ACCOUNT_FIELD = new RegExp(`^@(?:account:${CLI}/${ACCOUNT_ID}|model:${CLI}:${ACCOUNT_ID}/\\S+)$`);

/* The label of an account as a whole phrase in any case, so "Claude Two" names it and "Claude Twofold" does not. */
function labelPattern(label: string): RegExp {
    return new RegExp(`(?<![\\p{L}\\p{N}_])${escapeRegExp(label.trim())}(?![\\p{L}\\p{N}_])`, 'iu');
}

/* The id of the account a call means: the one its token holds, its id as given, else the one account of the child's CLI with that label in any case. */
function accountId(call: AgentCall, kind: AgentKind, account: string): string {
    const token = ACCOUNT_FIELD.exec(account.trim());

    if (token !== null) {
        const cli = token[1] ?? token[3];

        if (cli !== kind) {
            throw new ToolRefusal('account-other-cli', `${account.trim()} names an account of ${cli}, and the agent runs ${kind}`);
        }

        return (token[2] ?? token[4])!;
    }

    const entries = call.host.starts.accounts?.() ?? [];

    if (entries.some((entry) => entry.id === account)) {
        return account;
    }

    const wanted = account.trim().toLocaleLowerCase();
    const labeled = entries.filter((entry) => entry.kind === kind && entry.label?.trim().toLocaleLowerCase() === wanted);

    return labeled.length === 1 ? labeled[0]!.id : account;
}

/*
 * The CLIs a person named this account for, in the messages of their own turns of the calling chat: with either
 * token, or with the account's label in plain words.
 */
async function accountNamedFor(call: AgentCall, account: string): Promise<Set<string>> {
    const items = (await call.host.chatThreads?.items(call.caller)) ?? [];
    const agentTurns = new Set(items.flatMap((item) => (item.kind === 'turn' && item.origin === 'agent' ? [item.id] : [])));
    const entry = call.host.starts.accounts?.().find((candidate) => candidate.id === account) ?? null;
    const label = entry?.label?.trim() ? labelPattern(entry.label) : null;
    const clis = new Set<string>();

    for (const item of items) {
        if (item.kind !== 'user' || (item.turnId !== null && agentTurns.has(item.turnId))) {
            continue;
        }

        for (const found of item.text.matchAll(ACCOUNT_TOKEN)) {
            if ((found[2] ?? found[4]) === account) {
                clis.add((found[1] ?? found[3])!);
            }
        }

        if (entry !== null && label?.test(item.text)) {
            clis.add(entry.kind);
        }
    }

    return clis;
}

/*
 * The account a call names for a child, by id or label, or the inherited one when it names none. An agent
 * may pass on only an account a person named in its own chat, for the CLI the child runs, on this machine,
 * and one the project offers.
 */
export async function namedAccount(
    call: AgentCall,
    kind: AgentKind,
    projectId: string,
    asked: string | null | undefined,
    machine: string | null | undefined
): Promise<string | undefined> {
    if (asked == null) {
        return inheritedAccount(call, kind, projectId);
    }
    if (machine != null) {
        throw new ToolRefusal('account-elsewhere', `account names an account of this machine, and the agent runs on ${machine}; leave account out`);
    }

    const account = accountId(call, kind, asked);
    const named = await accountNamedFor(call, account);

    if (named.size === 0) {
        throw new ToolRefusal(
            'account-not-named',
            `account takes only an account a person named in this chat, by its name or as @account:<cli>/${account}; leave account out`
        );
    }
    if (!named.has(kind)) {
        throw new ToolRefusal('account-other-cli', `${account} was named for ${[...named].join(', ')}, and the agent runs ${kind}`);
    }
    if (call.host.starts.accountsOff?.(projectId, kind).includes(account)) {
        throw new ToolRefusal('account-off', `This project turned ${account} off for ${kind}; leave account out`);
    }

    return account;
}

/* The mode a terminal agent is written down with: the one asked for, else the person's default narrowed to the caller's. */
export function terminalMode(call: AgentCall, requested: RuntimeMode | undefined, ceiling: RuntimeMode): RuntimeMode {
    return requested ?? narrowerMode(call.host.starts.terminalModePreference() ?? DEFAULT_RUNTIME_MODE, ceiling);
}

/*
 * A kind this machine's registry does not know is refused before anything else is judged, also for a start on
 * another machine. The refusal names `cli` for one agent and the role's index for a team.
 */
export function requireOfferedKind(starts: Pick<AgentStartHost, 'offeredKinds'>, kind: AgentKind, role?: number): void {
    const offered = starts.offeredKinds();

    if (offered.includes(kind)) {
        return;
    }

    if (role === undefined) {
        throw new ToolRefusal('bad-arguments', `cli needs a CLI: ${offered.join(', ')}`);
    }

    throw new ToolRefusal('bad-roles', `role ${role} (provider): provider needs a CLI: ${offered.join(', ')}`);
}

export function requireInstalled(starts: Pick<AgentStartHost, 'provider'>, installed: readonly AgentKind[], kind: AgentKind, role?: string): void {
    if (installed.includes(kind)) {
        return;
    }
    throw new ToolRefusal(
        'cli-not-installed',
        `${role === undefined ? '' : `${role}: `}${starts.provider(kind).name} is not installed on this machine`,
        installed.length === 0
            ? ['note\tNo agent CLI is installed on this machine']
            : installed.map((candidate) => `cli\t${candidate}\t${starts.provider(candidate).name}`)
    );
}

/*
 * The first prompt, from whichever field carried it. `onLine` is a prompt that has to fit the line a CLI
 * is started with, or the wire to another machine, which takes no more.
 */
export async function startPrompt(prompt: string | null, promptFile: string | null, host: AgentHost, folder: string, onLine: boolean): Promise<string | null> {
    if (prompt !== null && promptFile !== null) {
        throw new ToolRefusal('prompt-twice', 'prompt and promptFile both say what to start on; give one of them');
    }
    let text = prompt;
    if (promptFile !== null) {
        text = await readPromptFile(folder, promptFile, (path) => host.checkouts.paths(path));
    }
    if (text === null) {
        return null;
    }
    text = text.trim();
    if (text === '') {
        throw new ToolRefusal('empty-prompt', 'The prompt is empty; leave prompt out to open an agent that waits for its person');
    }
    const limit = onLine ? MAX_PROMPT_LENGTH : MAX_CHAT_PROMPT_LENGTH;
    if (text.length > limit) {
        throw new ToolRefusal(
            'prompt-too-long',
            `The prompt is ${text.length} characters and at most ${limit} fit${onLine ? ' for a terminal or another machine' : ''}; put the rest in a file and tell the agent to read it`
        );
    }
    return text;
}
