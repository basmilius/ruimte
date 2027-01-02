import type { ActionOutput } from '@ruimte/actions';
import type { LaunchSourceFailure } from '@ruimte/contracts';
import { z } from 'zod';
import { heldLine } from '../actions/launch-actions.ts';
import { field, orNote, requiredField } from '../agent-calls/host.ts';
import { defineActionTool, runAction } from './action-tool.ts';
import { TAIL_INPUT, defineTool, defineToolkit } from './tool.ts';

const CONTROLS = ['start', 'restart', 'stop'] as const;

function launchInput(tool: string) {
    return requiredField(`${tool} needs launch, the id or the name of a launch`);
}

const EnvInput = z
    .string()
    .transform((text, context) => {
        try {
            return JSON.parse(text) as unknown;
        } catch {
            context.addIssue({ code: 'custom', message: 'env is a JSON object of variables, such as {"PORT":"3000"}; null removes one' });

            return z.NEVER;
        }
    })
    .pipe(
        z.record(z.string(), z.string().nullable(), {
            error: 'env is a JSON object of variables with text values, such as {"PORT":"3000"}; null removes one'
        })
    );

const MembersInput = z
    .string()
    .min(1, 'members needs the launches a group starts')
    .transform((text) =>
        text
            .split(',')
            .map((member) => member.trim())
            .filter((member) => member !== '')
    );

const SAVE_INPUT = {
    command: z.string().optional(),
    cwd: z.string().min(1, 'cwd needs the path of a folder').optional(),
    url: z.string().optional().describe('Its port tells when it is up'),
    env: EnvInput.optional().describe('A JSON object of variables; null removes one'),
    members: MembersInput.optional().describe('For a group, launch ids or names in order')
};

type SaveInput = { [Name in keyof typeof SAVE_INPUT]?: z.output<(typeof SAVE_INPUT)[Name]> };

function saveFieldsOf(input: SaveInput) {
    return {
        ...(input.command === undefined ? {} : { command: input.command }),
        ...(input.cwd === undefined ? {} : { cwd: input.cwd }),
        ...(input.url === undefined ? {} : { url: input.url }),
        ...(input.env === undefined ? {} : { env: input.env }),
        ...(input.members === undefined ? {} : { members: input.members })
    };
}

/* Says whether the save approved the launch here and why, so the agent knows whether launch_control starts it or asks a person. */
function savedLaunchLines(saved: ActionOutput<'launch.create'>): string[] {
    const line = `saved\t${field(saved.launchId)}\t${field(saved.name)}\t${saved.kind}\t${saved.shared ? 'shared' : 'private'}`;

    if (saved.approval === 'saved') {
        const worktrees = saved.worktrees ? ', and for the worktrees it runs in on its own' : '';

        return [
            line,
            `approved\tYou run in Full access, so your save approved it on this machine as you saved it${worktrees}; launch_control starts it, and a change from outside Ruimte waits on a person again`
        ];
    }

    if (saved.approval === 'kept') {
        return [line, 'approved\tIt stays approved on this machine, since your save did not change what it runs; launch_control starts it'];
    }

    return [
        line,
        `held\tIt waits for a person to approve it on this machine, since ${saved.heldBecause ?? 'it is not approved'}; launch_control raises a card that asks them, and nothing starts until then`
    ];
}

const WHERE_THE_CARD_STANDS = {
    yours: 'a card in your chat asks the person to approve it as listed',
    'another-chat': 'a card under another chat that asked for it first asks the person to approve it as listed',
    project: "a card on the project's canvas asks the person to approve it as listed"
} as const;

/* No line for a caller that works in no worktree, or in the one the launch runs in. */
function outsideLines(worktree: string | undefined, what: string): string[] {
    return worktree === undefined
        ? []
        : [`note\tYou work in the worktree ${field(worktree)}. ${what} outside it, so its result says nothing about your changes`];
}

/* What launch_control does for an agent in a worktree, and the port that keeps its launches apart from the others. */
function ownWorktreeLines(own: ActionOutput<'launch.list'>['ownWorktree']): string[] {
    if (own === undefined) {
        return [];
    }

    return [
        `note\tThese run in your worktree ${field(own.path)}, and approved says whether a person allowed that`,
        ...(own.port === null ? [] : [`port\t${own.port.port}\t${field(own.port.variable)}\ta launch in your worktree reads this port from this variable`])
    ];
}

const ONE_OF_THESE = 'At least one of these launches runs';

function startedLines(word: string, output: ActionOutput<'launch.start'>): string[] {
    if (output.waiting !== undefined) {
        const { waiting } = output;

        return [
            `waiting\t${field(output.launchId)}\t${field(output.name)}`,
            ...waiting.held.map(heldLine),
            ...outsideLines(output.outsideWorktree, output.members.length === 0 ? 'This launch runs' : ONE_OF_THESE),
            ...(waiting.previous === undefined ? [] : [`note\t${field(waiting.previous)}`]),
            `note\tNothing started: ${WHERE_THE_CARD_STANDS[waiting.card]}. Their answer wakes you, and a yes starts it; do not ask again meanwhile. A task you were given settles when your turn ends, so say in its result that this launch waits. A card goes after an hour unanswered or with a restart of this machine, which wakes nobody; launch_control then says how it ended, or asks anew`
        ];
    }

    return [
        `${word}\t${field(output.launchId)}\t${field(output.name)}${output.members.length === 0 ? '' : `\t${output.members.map(field).join(',')}`}`,
        ...(output.folders ?? []).map(({ launchId, folder }) => `folder\t${field(launchId)}\t${field(folder)}`),
        ...outsideLines(output.outsideWorktree, output.members.length === 0 ? 'This launch runs' : ONE_OF_THESE),
        `see\tlaunch_list\twhether it came up; launch_read with launch ${field(output.launchId)} for its output`
    ];
}

const launchList = defineActionTool('launches', {
    name: 'launch_list',
    action: 'launch.list',
    description: 'Lists the launches of the project.',
    annotations: { readOnly: true },
    input: z.object({}),
    async run(_input, call) {
        const { launches, failures = [], ownWorktree, outsideWorktree } = await runAction(call, 'launch.list', {});
        const rows = orNote(
            launches.map((launch) =>
                [
                    field(launch.launchId),
                    field(launch.name),
                    launch.kind,
                    launch.state === null ? '-' : launch.state === 'exited' ? `exited:${launch.exitCode ?? '-'}` : launch.state,
                    launch.approved ? 'yes' : 'no',
                    launch.port === null ? '-' : String(launch.port),
                    launch.url === null ? '-' : field(launch.url),
                    launch.members.length === 0 ? '-' : launch.members.map(field).join(','),
                    launch.worktree === null ? '-' : `worktree:${field(launch.worktree)}`,
                    launch.source == null ? '-' : field(launch.source)
                ].join('\t')
            ),
            'This project has no launches; a person adds them from the launch chip in the toolbar, and launch_new adds one'
        );

        return [
            ...rows,
            ...ownWorktreeLines(ownWorktree),
            ...outsideLines(outsideWorktree, ONE_OF_THESE),
            ...failures.map((failure) => `note\t${field(sourceFailureLine(failure))}`)
        ];
    }
});

/* Why launches of an extension may be missing from the list above it. */
function sourceFailureLine({ name, source, reason, said }: LaunchSourceFailure): string {
    const who = `The launches of the extension ${name}${source === undefined ? '' : ` (${source})`}`;

    if (said !== undefined) {
        return `${who} are missing, it said: ${said.title}`;
    }

    if (reason === 'unreadable') {
        return `${who} are incomplete: some of what it listed is no launch, and its log says which`;
    }

    return `${who} are missing: it ${reason === 'timeout' ? 'did not answer in time' : reason === 'stopped' ? 'stopped' : 'failed'}, and its log says more`;
}

const launchRead = defineActionTool('launches', {
    name: 'launch_read',
    action: 'launch.read',
    description: "Prints a launch's terminal output.",
    annotations: { readOnly: true },
    input: z.object({ launch: launchInput('launch_read'), tail: TAIL_INPUT }),
    async run(input, call) {
        const read = await runAction(call, 'launch.read', { launch: input.launch, tail: input.tail ?? null });

        if (read.text === null) {
            return [`note\t${field(read.name)} has not run since this machine started`];
        }

        return [
            ...(read.worktree === null ? [] : [`worktree\t${field(read.worktree)}`]),
            ...outsideLines(read.outsideWorktree, 'This run was'),
            ...read.text.split('\n')
        ];
    }
});

const launchNew = defineActionTool('launches', {
    name: 'launch_new',
    action: 'launch.create',
    description: 'Adds a service, task or group launch.',
    input: z.object({
        name: requiredField('launch_new needs name, the name of the launch'),
        kind: z.enum(['service', 'task', 'group'], { error: 'kind is service, task or group' }),
        ...SAVE_INPUT,
        shared: z.boolean().optional().describe('In the shared project file a team commits')
    }),
    async run(input, call) {
        return savedLaunchLines(
            await runAction(call, 'launch.create', { name: input.name, kind: input.kind, ...saveFieldsOf(input), shared: input.shared === true })
        );
    }
});

const launchEdit = defineActionTool('launches', {
    name: 'launch_edit',
    action: 'launch.edit',
    description: 'Changes a launch.',
    input: z.object({ launch: launchInput('launch_edit'), name: z.string().min(1, 'name needs a name').optional(), ...SAVE_INPUT }),
    async run(input, call) {
        return savedLaunchLines(
            await runAction(call, 'launch.edit', {
                launch: input.launch,
                ...(input.name === undefined ? {} : { name: input.name }),
                ...saveFieldsOf(input)
            })
        );
    }
});

/* Start, restart and stop meet the same approval, so one tool picks among them. */
const launchControl = defineTool('launches', {
    name: 'launch_control',
    description: 'Starts, restarts or stops an approved launch.',
    input: z.object({
        action: z.enum(CONTROLS, { error: `launch_control needs action, one of ${CONTROLS.join(', ')}` }),
        launch: launchInput('launch_control')
    }),
    async run(input, call) {
        switch (input.action) {
            case 'start':
                return startedLines('started', await runAction(call, 'launch.start', { launch: input.launch }));

            case 'restart':
                return startedLines('restarted', await runAction(call, 'launch.restart', { launch: input.launch }));

            case 'stop': {
                const stopped = await runAction(call, 'launch.stop', { launch: input.launch });

                if (stopped.stopping === 0) {
                    return [`note\t${field(stopped.name)} was not running`];
                }

                return [`stopping\t${field(stopped.launchId)}\t${field(stopped.name)}\t${stopped.stopping}`];
            }
        }
    }
});

/* Named as the usage counter its calls add to, which the usage report and the client know. */
export const launchToolkit = defineToolkit('launches', [launchList, launchRead, launchNew, launchEdit, launchControl]);
