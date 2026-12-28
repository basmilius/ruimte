import type { LineSpan, InlineProblem } from '@adecore/editor-react/models';
import { lineRangeLabel, selectionBlock } from '@/chat-offer/selection-to-chat';

interface InlineRequest {
    readonly instruction: string;
    /* The path as the project stores it: relative to the folder, absolute outside it. */
    readonly path: string;
    /* The highlighter id of the file's language, or null for plain text. */
    readonly language: string | null;
    readonly span: LineSpan;
    readonly text: string;
    readonly problems: readonly InlineProblem[];
}

const MAX_PROBLEMS = 20;

// The daemon owns the answer format; the client sends the person's instruction and selected code.
export function inlineMessage(request: InlineRequest): string {
    const heading = `File: @${request.path}\nSelected lines ${lineRangeLabel(request.path, request.span.startLine, request.span.endLine)}:`;
    const parts = [request.instruction.trim(), selectionBlock(heading, request.text, request.language)];
    if (request.problems.length > 0) {
        const lines = request.problems
            .slice(0, MAX_PROBLEMS)
            .map((problem) => `- line ${problem.line}: ${problem.severity}: ${problem.message}${problem.code === '' ? '' : ` (${problem.code})`}`);
        parts.push(`Problems the language servers report on these lines:\n${lines.join('\n')}`);
    }
    return parts.join('\n\n');
}
