import { ToolRefusal } from '@adecore/agents/context';
import { MAX_CHAT_PROMPT_LENGTH, type ActionHandlers } from '@ruimte/actions';
import {
    deriveNodeTitle,
    designNodeChats,
    isAgentKind,
    isCanvasView,
    isDesignNode,
    viewChats,
    type ProjectContent,
    type ProjectNode,
    type Task
} from '@ruimte/contracts';
import { field, orNote } from '../agent-calls/host.ts';
import { readPromptFile, readResultFile } from '../agent-calls/project-paths.ts';
import { MAX_RESULT_LENGTH, requireChatParent, taskLine } from '../agent-calls/tasks.ts';
import { ownViewOf, refuseOwnView } from '../views/own-view.ts';
import type { ServerActionContext } from './context.ts';

const NEEDS_RESULT = 'result needs what came of the task, in quotes';

const NEEDS_PROMPT = 'prompt needs what the task asks, in quotes';

/*
 * Whether a task still asks anything of the node listing it. A task it gave is history once it settled
 * and its wake went out or never will (cancelled, or a parent nobody can wake); a task it was given is
 * history once it settled. An earlier run with the same titles otherwise reads as work still out.
 */
function isCurrentTask(task: Task, nodeId: string): boolean {
    return task.status === 'open' || (task.parentId === nodeId && task.wake === 'pending');
}

type TaskTarget = Pick<ProjectNode, 'id' | 'kind' | 'title'>;

function chatTarget({ id, name }: { id: string; name: string }): TaskTarget {
    return { id, kind: 'chat', title: name };
}

/* Every node of the project, and every chat it keeps as a view of its own or in a design: a task travels by lineage, wherever the agent stands. */
function targetsIn(content: ProjectContent): TaskTarget[] {
    return content.views.flatMap((view) =>
        isCanvasView(view)
            ? view.nodes.flatMap((node) => [
                  isDesignNode(node) ? chatTarget({ id: node.id, name: node.title }) : node,
                  ...designNodeChats(node).map(chatTarget)
              ])
            : viewChats(view).map(chatTarget)
    );
}

export const taskActions: ActionHandlers<ServerActionContext> = {
    'task.list': async ({ all }, { actor, context }) => {
        const tasks = context.host.tasks.involving(actor.id);
        const listed = all ? tasks : tasks.filter((task) => isCurrentTask(task, actor.id));
        return { output: { tasks: listed, hidden: tasks.length - listed.length } };
    },
    'task.create': async ({ nodeId, prompt, promptFile, title }, { actor, context }) => {
        const { host, place } = context;
        const caller = actor.id;
        if (nodeId === caller) {
            throw new ToolRefusal('self-task', `${nodeId} is you; a task is what you give another agent`);
        }
        const content = await host.projects.read(place.projectId);
        // The caller is judged in its own project, which `project` may have left for another.
        const callerContent = context.origin === undefined ? content : await host.projects.read(context.origin.projectId);
        requireChatParent(callerContent, caller, host.hiddenAgents?.get(caller)?.node.kind);
        const targets: TaskTarget[] = [...targetsIn(content), ...(host.hiddenAgents?.inProject(place.projectId).map((agent) => agent.node) ?? [])];
        // Only the nodes this same call would accept, so a refusal answers with what can be asked instead.
        const lines = (): string[] =>
            orNote(
                targets
                    .filter((node) => isAgentKind(node.kind) && host.lineage.madeBy(node.id) === caller)
                    .map((node) => `node\t${node.id}\t${node.kind}\t${field(node.title)}`),
                'You have opened no agent that is still in this project; agent_start task opens one with a task of its own'
            );
        const target = targets.find((candidate) => candidate.id === nodeId);
        if (!target) {
            const own = ownViewOf(content, nodeId);
            if (own) {
                throw refuseOwnView(own, 'there is no node there to give a task to', lines(), nodeId);
            }
            throw new ToolRefusal('unknown-node', `${nodeId} is not a node of this project`, lines());
        }
        if (!isAgentKind(target.kind)) {
            throw new ToolRefusal('not-an-agent', `${nodeId} is a ${target.kind} node; only a terminal or a chat has an agent that could take a task`, lines());
        }
        // Only an agent the caller opened, as the daemon wrote it down: a line would let two agents set each other to work.
        if (host.lineage.madeBy(nodeId) !== caller) {
            throw new ToolRefusal('not-yours', `${nodeId} is not a node you opened; a task only goes to an agent you opened yourself`, [
                ...lines(),
                `see\tnotify ${nodeId}\tsends it a message, which it acts on itself and never reports back from`
            ]);
        }
        if (host.projects.machineOfNode(nodeId) !== null) {
            throw new ToolRefusal(
                'task-on-other-machine',
                `${nodeId} runs on another machine and takes the one task it was given there; open another agent there with agent_start and machine for more work`,
                lines()
            );
        }
        if (target.kind !== 'chat') {
            throw new ToolRefusal(
                'not-a-chat',
                `${nodeId} is a terminal node: a task has to start a turn, and nothing is typed into a shell a person can type in`,
                [
                    ...lines(),
                    `see\tnotify ${nodeId}\tsends it a message its agent hears at the start of its next turn; a terminal is never given a turn either`,
                    'see\tagent_start terminal task\topens a terminal of its own with the task on the line its CLI starts with'
                ]
            );
        }
        const running = host.tasks.involving(nodeId).find((task) => task.childId === nodeId && task.status === 'open');
        if (running) {
            throw new ToolRefusal(
                'task-running',
                `${nodeId} is working on the task "${field(running.title)}" and takes one at a time; wait for its result, which wakes you`,
                [
                    taskLine(running, caller),
                    `see\tnotify ${nodeId}\tcorrects or adds to the task it is working on, in the turn it is in`,
                    'see\tagent_start task\topens another agent for work that cannot wait'
                ]
            );
        }
        const state = await host.tasks.chatState(nodeId);
        if (state === 'none') {
            throw new ToolRefusal('no-agent', `${nodeId} runs no agent yet: nothing was started in it, so there is no turn a task could open`, lines());
        }

        if (prompt !== null && promptFile != null) {
            throw new ToolRefusal('prompt-twice', 'prompt and promptFile both say what the task asks; give one of them');
        }
        let text: string;
        if (promptFile != null) {
            text = await readPromptFile(place.folder, promptFile, (path) => host.checkouts.paths(path));
        } else if (prompt !== null) {
            text = prompt;
        } else {
            throw new ToolRefusal('empty-prompt', NEEDS_PROMPT);
        }
        text = text.trim();
        if (text === '') {
            throw new ToolRefusal('empty-prompt', 'The prompt is empty; a task is what it asks, so say what that agent is to do');
        }
        if (text.length > MAX_CHAT_PROMPT_LENGTH) {
            throw new ToolRefusal(
                'prompt-too-long',
                `The prompt is ${text.length} characters and a task takes at most ${MAX_CHAT_PROMPT_LENGTH}; put the rest in a file and tell the agent to read that`
            );
        }
        const task = await host.tasks.give({
            projectId: place.projectId,
            parentId: caller,
            childId: nodeId,
            title: title ?? deriveNodeTitle(text) ?? 'Task',
            prompt: text
        });
        return { output: { taskId: task.id, nodeId, at: state === 'running' ? 'waiting' : 'now' } };
    },
    'task.complete': async ({ result, resultFile }, { actor, context }) => {
        const { host, place } = context;
        const caller = actor.id;
        if (result !== null && resultFile != null) {
            throw new ToolRefusal('result-twice', 'result and resultFile both carry the result; give one of them');
        }
        const open = host.tasks.involving(caller).find((task) => task.childId === caller && task.status === 'open');
        if (!open) {
            throw new ToolRefusal(
                'no-open-task',
                'You have no open task to report on: task_done is for a node another chat opened with task, until that task settles',
                host.tasks
                    .involving(caller)
                    .filter((task) => task.childId === caller)
                    .map((task) => taskLine(task, caller))
            );
        }
        let text: string;
        if (resultFile != null) {
            text = await readResultFile(place.folder, resultFile, (path) => host.checkouts.paths(path));
        } else if (result !== null) {
            text = result;
        } else {
            throw new ToolRefusal('empty-result', NEEDS_RESULT);
        }
        text = text.trim();
        if (text === '') {
            throw new ToolRefusal('empty-result', 'The result is empty; say what came of the task, even when that is that nothing could be done');
        }
        if (text.length > MAX_RESULT_LENGTH) {
            throw new ToolRefusal(
                'result-too-long',
                `The result is ${text.length} characters and at most ${MAX_RESULT_LENGTH} fit; put the rest in a file and name it in the result`
            );
        }
        // Settling is what owes the parent its wake, once, through the outbox.
        const settled = await host.tasks.done(caller, text);
        if (!settled) {
            throw new ToolRefusal('no-open-task', 'Your task settled a moment ago, before this result arrived');
        }
        return { output: { taskId: settled.id, parentId: settled.parentId } };
    }
};
