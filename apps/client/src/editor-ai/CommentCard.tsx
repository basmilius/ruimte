import { Button } from '@adecore/ui';
import type { KeyboardEvent, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

/* A button after a line of code is a chip of about its height, which a `Button` (24px) is too tall to be inside one. */
export const LINE_CHIP = 'h-4.5 shrink-0 rounded-sm px-1.75 text-xs leading-4.5 font-sans';

/* The box of a comment between the lines of an editor, in line with the code. */
export function CommentFrame({ children }: { children: ReactNode }) {
    return (
        <div className="h-full py-1.5 pr-4 text-xs" style={{ paddingLeft: 'var(--se-gutter-width)' }}>
            <div className="flex h-full w-140 max-w-full flex-col gap-2.5 rounded-lg border border-border bg-surface-raised px-3 py-2.5 text-text shadow-(--float-shadow)">
                {children}
            </div>
        </div>
    );
}

interface CommentCardProps {
    label: string;
    placeholder: string;
    /* What the comment is about, or where it goes. */
    note: string;
    submitLabel: string;
    text: string;
    onText(text: string): void;
    onSubmit(): void;
    onCancel(): void;
}

/* A comment being typed under a line. Enter hands it in, Shift+Enter starts a new line. */
export function CommentCard({ label, placeholder, note, submitLabel, text, onText, onSubmit, onCancel }: CommentCardProps) {
    const { t } = useTranslation('common');

    function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>): void {
        if (event.nativeEvent.isComposing) {
            return;
        }

        if (event.key === 'Enter' && !event.shiftKey) {
            event.preventDefault();
            onSubmit();
        } else if (event.key === 'Escape') {
            event.preventDefault();
            onCancel();
        }
    }

    return (
        <CommentFrame>
            <textarea
                autoFocus
                rows={2}
                aria-label={label}
                placeholder={placeholder}
                spellCheck={false}
                className="min-h-9.5 grow resize-none bg-transparent text-sm leading-5 text-text outline-none placeholder:text-text-faint"
                value={text}
                onChange={(event) => onText(event.target.value)}
                onKeyDown={onKeyDown}
            />
            <div className="flex items-center gap-1.5">
                <span className="min-w-0 grow truncate text-text-muted">{note}</span>
                <Button size="xs" onClick={onCancel}>
                    {t('action.cancel')}
                </Button>
                <Button size="xs" variant="primary" disabled={text.trim() === ''} onClick={onSubmit}>
                    {submitLabel}
                </Button>
            </div>
        </CommentFrame>
    );
}
