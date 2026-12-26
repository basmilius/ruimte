/* A sheet of another origin, whose rules a page may not read. */
export const foreignSheet = {
    href: 'https://cdn.example/x.css',
    get cssRules(): never {
        throw new DOMException('cross-origin', 'SecurityError');
    }
} as unknown as CSSStyleSheet;
