import type { ProjectText } from '@ruimte/contracts';

/* The lines a free text carries, as the value of `text-decoration` on the canvas and in an export. */
export function textDecorationOf(text: Pick<ProjectText, 'underline' | 'strikethrough'>): string {
    return [text.underline && 'underline', text.strikethrough && 'line-through'].filter(Boolean).join(' ') || 'none';
}
