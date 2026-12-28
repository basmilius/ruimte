import { Input } from '@adecore/ui';
import { MAX_TITLE_LENGTH } from '@ruimte/actions';
import clsx from 'clsx';
import { useState, type PointerEventHandler } from 'react';

interface RenameInputProps {
    value: string;
    placeholder?: string;
    className: string;
    onPointerDown?: PointerEventHandler<HTMLInputElement>;
    /* The new name, null for an emptied field, and undefined for no rename: sending the old name would pin it against automatic titles. */
    onDone(next: string | null | undefined): void;
}

/*
 * Ends on blur, so a menu that opened it must not give the keyboard back as it closes: its row is gone
 * by then, and Base UI hands the focus to whatever had it before some earlier popup (`finalFocus` on
 * each menu with a Rename).
 */
export function RenameInput({ value, placeholder, className, onPointerDown, onDone }: RenameInputProps) {
    // An automatic title may arrive while the field is open, and the field goes on showing this one.
    const [opened] = useState(value);

    return (
        <Input
            autoFocus
            defaultValue={opened}
            placeholder={placeholder}
            maxLength={MAX_TITLE_LENGTH}
            size="sm"
            className={clsx('min-w-0 grow', className)}
            onPointerDown={onPointerDown}
            onFocus={(e) => e.currentTarget.select()}
            onBlur={(e) => {
                const next = e.currentTarget.value.trim();
                onDone(next === opened.trim() ? undefined : next || null);
            }}
            onKeyDown={(e) => {
                e.stopPropagation();
                if (e.nativeEvent.isComposing) {
                    return;
                }
                if (e.key === 'Enter') {
                    e.currentTarget.blur();
                }
                if (e.key === 'Escape') {
                    e.currentTarget.value = opened;
                    e.currentTarget.blur();
                }
            }}
        />
    );
}
