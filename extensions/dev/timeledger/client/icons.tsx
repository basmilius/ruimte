import type { ReactNode } from 'react';

function Glyph({ children }: { children: ReactNode }) {
    return (
        <svg
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
        >
            {children}
        </svg>
    );
}

export function PreviousIcon() {
    return (
        <Glyph>
            <path d="m15 18-6-6 6-6" />
        </Glyph>
    );
}

export function NextIcon() {
    return (
        <Glyph>
            <path d="m9 18 6-6-6-6" />
        </Glyph>
    );
}

export function EditIcon() {
    return (
        <Glyph>
            <path d="M12 20h9" />
            <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" />
        </Glyph>
    );
}
