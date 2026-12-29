import type { ReactNode } from 'react';

/** The heading of a part of the homepage with its opening words beside it on a wide screen. */
export function SectionHead({ title, children }: { readonly title: string; readonly children: ReactNode }) {
    return (
        <div className="grid gap-x-16 gap-y-5 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)] lg:items-end">
            <h2 className="font-display text-[36px] leading-[1.06] font-medium tracking-[-0.038em] sm:text-[56px]">{title}</h2>
            <p className="max-w-[52ch] text-[17px] leading-relaxed text-text-muted sm:text-[18px]">{children}</p>
        </div>
    );
}

export const SECTION = 'mx-auto max-w-[1240px] px-5 py-20 sm:px-8 sm:py-28';

/* Lets a scene stand wider than the text around it, up to 1376px, so the words in it stay readable. */
export const WIDE = 'xl:mx-[calc(-1*min(100px,(100vw-1240px)/2))]';

export const TEXT_LINK = 'text-text underline decoration-border-strong underline-offset-4 hover:decoration-text';
