import { CHAT_REQUEST_LIMITS, type ChatQuestion, type ChatRequestApproval, type ChatRequestSummary, type FromMachine } from '@ruimte/contracts';
import { ActionRefusal, type ActionConfirmation } from './registry.ts';

type Requests = readonly FromMachine<ChatRequestSummary>[] | undefined;

/* One line of a question on a phone holds 500 characters, and nobody can judge a longer command by ear. */
export const MAX_SPOKEN_COMMAND = 480;

export interface SpokenApproval {
    /* What the call does, in full where `whole` says so. */
    asks: string;
    /* Whether a person who hears `asks` heard everything the call runs, or which one file it changes. */
    whole: boolean;
}

/*
 * An approval as Voice may read it to a person: a command goes word for word, a change by its file alone. The
 * reason goes along, since it can say that the file lies outside the folders of the chat.
 */
export function spokenApproval(approval: FromMachine<ChatRequestApproval>): SpokenApproval {
    const said = spokenCall(approval);
    const reason = approval.reason?.trim() ?? '';

    if (reason === '') {
        return said;
    }

    // The summary marks any part it cut short, and only a reason that fills its limit can be that part.
    const cut = approval.truncated === true && approval.reason!.length >= CHAT_REQUEST_LIMITS.description;

    return { asks: `${said.asks}\nIt asks because: ${reason}`, whole: said.whole && !cut };
}

function spokenCall(approval: FromMachine<ChatRequestApproval>): SpokenApproval {
    if (approval.command !== undefined && approval.command.trim() !== '') {
        const whole = approval.truncated !== true && approval.command.length <= MAX_SPOKEN_COMMAND;
        return { asks: `Runs: ${whole ? approval.command : `${approval.command.slice(0, MAX_SPOKEN_COMMAND)}…`}`, whole };
    }
    if (approval.path !== undefined && approval.diff !== undefined) {
        const others = (approval.files ?? 1) - 1;
        return {
            asks: `Changes the file ${approval.path}${others > 0 ? ` and ${others} more` : ''}. The change itself shows in the app.`,
            whole: others <= 0 && !approval.path.startsWith('…')
        };
    }
    return { asks: approval.subject === '' ? `Uses ${approval.toolName}.` : `Uses ${approval.toolName} for: ${approval.subject}`, whole: false };
}

/* What a chat waits on a person for, as `chat.inspect` tells it, read from the status every client holds rather than from a thread. */
export function waitingRequestsOf(requests: Requests) {
    return {
        questions: (requests ?? []).flatMap((request) =>
            request.kind === 'question' && request.question !== undefined
                ? [
                      {
                          requestId: request.requestId,
                          itemId: request.itemId,
                          optional: request.question.async === true,
                          questions: request.question.questions.map((question) => ({
                              questionId: question.id,
                              header: question.header,
                              question: question.question,
                              choices: question.choices.map((choice) => choice.label),
                              multiSelect: question.multiSelect
                          }))
                      }
                  ]
                : []
        ),
        approvals: (requests ?? []).flatMap((request) => {
            if (request.kind !== 'approval' || request.approval === undefined) {
                return [];
            }
            const { asks, whole } = spokenApproval(request.approval);
            return [{ requestId: request.requestId, tool: request.approval.toolName, description: request.approval.description, asks, allowable: whole }];
        })
    };
}

function quoted(items: readonly string[]): string {
    return items.map((item) => `“${item}”`).join(', ');
}

/* The questions Voice answers, refused unless every part is answered and nothing else. */
export function answeredQuestions(
    chat: string,
    requestId: string,
    requests: Requests,
    given: ReadonlyMap<string, string>
): readonly FromMachine<ChatQuestion>[] {
    const questions = requests?.find((request) => request.requestId === requestId && request.kind === 'question')?.question?.questions;
    if (questions === undefined) {
        throw new ActionRefusal('unknown-question', `No question ${requestId} of “${chat}” waits for an answer.`);
    }
    const known = new Set(questions.map((question) => question.id));
    const unknown = [...given.keys()].filter((id) => !known.has(id));
    if (unknown.length > 0) {
        throw new ActionRefusal('unknown-question', `The question has no part ${quoted(unknown)}. Its parts are ${quoted([...known])}.`);
    }
    const missing = questions.filter((question) => !given.has(question.id));
    if (missing.length > 0) {
        throw new ActionRefusal('unanswered', `Every part is answered at once; ask the user about ${quoted(missing.map((question) => question.question))}.`);
    }
    return questions;
}

export function answerConfirmation(chat: string, questions: readonly FromMachine<ChatQuestion>[], given: ReadonlyMap<string, string>): ActionConfirmation {
    return {
        title: `Send this answer to “${chat}”?`,
        consequences: [
            ...questions.map((question) => `${question.question} Answer: “${given.get(question.id)}”.`),
            'The agent goes on with it; an answer cannot be taken back.'
        ]
    };
}

/*
 * What Voice asks before it allows a call, or null for a denial, which runs at once: it starts nothing.
 * A lasting rule and a call nobody can hear in full stay on the screen.
 */
export function approvalConfirmation(
    chat: string,
    requestId: string,
    requests: Requests,
    decision: 'allow' | 'allow-always' | 'deny'
): ActionConfirmation | null {
    const approval = requests?.find((request) => request.requestId === requestId && request.kind === 'approval')?.approval;
    if (approval === undefined) {
        throw new ActionRefusal('unknown-approval', `No approval ${requestId} of “${chat}” waits; it was answered already or went.`);
    }
    if (decision === 'deny') {
        return null;
    }
    if (decision === 'allow-always') {
        throw new ActionRefusal('allow-once-only', 'Voice allows a call once. A lasting rule is the user’s to set in the app.');
    }
    const { asks, whole } = spokenApproval(approval);
    if (!whole) {
        throw new ActionRefusal(
            'approval-not-whole',
            `This request does not fit in speech, so the user allows it in the app; Voice may still deny it. ${asks}`
        );
    }
    return {
        title: `Allow ${approval.toolName} in “${chat}”?`,
        consequences: [asks, ...(approval.description ? [`The agent describes it as: ${approval.description}`] : []), 'It runs at once, this one time.']
    };
}
