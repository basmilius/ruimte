import ReactMarkdown, { type Components } from 'react-markdown';

const ELEMENTS = ['p', 'br', 'strong', 'em', 'code', 'a'];

function componentsFor(openUrl: (url: string) => void): Components {
    return {
        // The words stand between chips and tags on one line, so a paragraph of their own would break it.
        p: ({ children }) => children,
        code: ({ children }) => <code className="rounded-sm bg-ui-tile px-1 py-px font-mono text-code">{children}</code>,
        a: ({ href, children }) =>
            href !== undefined && /^https?:\/\//i.test(href) ? (
                <button type="button" className="cursor-pointer text-accent underline underline-offset-2 select-text" onClick={() => openUrl(href)}>
                    {children}
                </button>
            ) : (
                children
            )
    };
}

/*
 * Words an agent wrote between the parts of a block. Only emphasis, code and web links are drawn; the rest stays text.
 * Markdown trims a paragraph, so the whitespace at either end is put back: it is the space beside a chip, or the
 * lack of one before a comma.
 */
export function UiProse({ text, openUrl }: { text: string; openUrl(url: string): void }) {
    if (text.trim() === '') {
        return text;
    }

    return (
        <>
            {/^\s/.test(text) && ' '}
            <ReactMarkdown allowedElements={ELEMENTS} unwrapDisallowed components={componentsFor(openUrl)}>
                {text.trim()}
            </ReactMarkdown>
            {/\s$/.test(text) && ' '}
        </>
    );
}
