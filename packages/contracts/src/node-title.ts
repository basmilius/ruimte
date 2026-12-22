import { SUGGESTED_TITLE_LIMIT } from '@adecore/agent-contracts/agent';
import { clipText } from '@adecore/agent-contracts/text';
import type { NodeTitleSource } from './project.ts';
import { withSkillTitles } from './skill.ts';

/* Past this a title stops being a name and starts being the message it came from. */
const TITLE_LIMIT = 48;

/* A name a person typed stays; one a session or a prompt derived is replaced by a later, better one. */
export function mayReplaceTitle(source: NodeTitleSource | undefined): boolean {
    return source !== 'user';
}

/*
 * The name a node takes from what its CLI called the session, or null to leave it as it is. The text is a
 * model's, so it is flattened to one line and capped whatever the machine sent.
 */
export function suggestedTitleFor(current: { title: string; titleSource?: NodeTitleSource }, suggestion: string | null | undefined): string | null {
    if (!suggestion || !mayReplaceTitle(current.titleSource)) {
        return null;
    }
    const title = clipText(suggestion.replace(/\s+/g, ' ').trim(), SUGGESTED_TITLE_LIMIT);
    return title !== '' && title !== current.title ? title : null;
}

// A file named in the text as `[Image #2]` or `[File #1]`, maybe after the backslash that sends a typed one as text.
const ATTACHMENT_LABEL = /(\\?)\[(Image|File) #([1-9][0-9]{0,2})\]/g;

function withoutTail(text: string): string {
    return text.replace(/[\s.,;:!?]+$/, '');
}

/*
 * A label reads as the words a pill shows, so the sentence around it stays whole. One a person typed went
 * with a backslash before it and reads as they typed it.
 */
function withReadableLabels(text: string): string {
    return text.replace(ATTACHMENT_LABEL, (label, escape: string, kind: string, n: string) => (escape === '' ? `${kind} ${n}` : label.slice(1)));
}

/*
 * The name a node or a task takes from the first line of the prompt that opened it, cut on a word boundary
 * when one is worth using and without the closing punctuation. Null leaves the node the name it has.
 */
export function deriveNodeTitle(prompt: string): string | null {
    const first = withReadableLabels(prompt)
        .split('\n')
        .find((candidate) => candidate.trim() !== '');
    const line = withSkillTitles(first ?? '')
        .replace(/\s+/g, ' ')
        .trim();
    if (line === '') {
        return null;
    }
    if (line.length <= TITLE_LIMIT) {
        return withoutTail(line) || null;
    }
    const cut = clipText(line, TITLE_LIMIT);
    const space = cut.lastIndexOf(' ');
    const head = withoutTail(space > TITLE_LIMIT / 2 ? cut.slice(0, space) : cut);
    return head === '' ? null : `${head}…`;
}
