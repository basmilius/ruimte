/* Whether an event landed where a person types, so a bare key or dropped text is the field's own. */
export function isTypingTarget(el: EventTarget | null): boolean {
    if (!(el instanceof HTMLElement)) {
        return false;
    }
    return el.isContentEditable || el.tagName === 'INPUT' || el.tagName === 'TEXTAREA';
}
