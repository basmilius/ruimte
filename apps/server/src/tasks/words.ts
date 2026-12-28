import type { TaskWords } from '@adecore/agents/coordination';
import { taskBrief } from '../agent-calls/tasks.ts';

const FOLLOW_UP = 'task_new on this node gives it more work in the same chat, with what it already knows.';

/*
 * What Ruimte's tasks say in a parent's and a child's thread, in the tools of its MCP server. Only a chat of
 * this machine takes a second task, so the wake offers one beside each result and not once for all of them.
 */
export function taskWords(isChat: (childId: string) => boolean): TaskWords {
    return {
        app: 'Ruimte',
        answerCall: (childId, item) => {
            const target = `agent_answer with id ${JSON.stringify(childId)}, request ${JSON.stringify(item.requestId)}`;

            if (item.questions.length === 1) {
                const multi = item.questions[0]!.multiSelect ? ', several labels in one answer separated by a comma' : '';

                return `${target} and answer "<a choice label as written, or your own words>"${multi}`;
            }

            const shape = Object.fromEntries(item.questions.map((question) => [question.id, '...']));

            return `${target} and answers '${JSON.stringify(shape)}', one answer per question id`;
        },
        // The assignment plus the line a child opened with task also gets.
        assignment: (task) => `${task.prompt}${taskBrief(true)}`,
        readResult: (task) => {
            const read = `task_list with id ${task.id} reads its result.`;

            return task.machine === undefined && isChat(task.childId) ? `${read} ${FOLLOW_UP}` : read;
        }
    };
}
