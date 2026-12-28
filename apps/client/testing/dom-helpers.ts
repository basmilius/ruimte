import { act } from 'react';
import type { DesktopBridge } from '@/desktop/bridge';

const scope = globalThis as unknown as { window: { ruimteDesktop?: DesktopBridge } };

/* A desktop shell whose members do nothing, with `patch` on top; a member patched to undefined is left out. */
export function installDesktop(patch: Partial<DesktopBridge> = {}): void {
    scope.window.ruimteDesktop = {
        platform: 'darwin',
        pickFolder: async () => null,
        openExternal: async () => undefined,
        openGuestDevTools: () => undefined,
        ...Object.fromEntries(Object.entries(patch).filter(([, value]) => value !== undefined))
    } as DesktopBridge;
}

export function removeDesktop(): void {
    delete scope.window.ruimteDesktop;
}

export function everything(): string {
    return document.body.textContent ?? '';
}

export function buttonWithText(label: string, within: ParentNode = document): HTMLButtonElement | null {
    return [...within.querySelectorAll<HTMLButtonElement>('button')].find((candidate) => candidate.textContent?.trim() === label) ?? null;
}

/* A button by its `aria-label` alone, so its text cannot stand in for the label a test asks for. */
export function button(label: string, within: ParentNode = document): HTMLButtonElement | null {
    return within.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
}

export function switchNamed(label: string): HTMLElement | null {
    return document.querySelector<HTMLElement>(`[role="switch"][aria-label="${label}"]`);
}

/* A button by the name it goes by, which an icon button has only in its `aria-label`. */
export function buttonNamed(name: string, within: ParentNode = document): HTMLButtonElement | null {
    return (
        [...within.querySelectorAll<HTMLButtonElement>('button')].find(
            (candidate) => candidate.getAttribute('aria-label') === name || candidate.textContent?.trim() === name
        ) ?? null
    );
}

/* A button that opens a menu, by how its text starts: a chip in the header of a panel. */
export function chip(startsWith: string): HTMLElement | null {
    return (
        [...document.body.querySelectorAll<HTMLElement>('button[aria-haspopup="menu"]')].find((candidate) => candidate.textContent?.startsWith(startsWith)) ??
        null
    );
}

/* A row of the file tree inside `within`, which draws its rows in a shadow root of its own. */
export function treeRow(path: string, within: ParentNode = document): HTMLElement | null {
    const host = within.querySelector('.adecore-file-tree-host');
    return (host?.shadowRoot ?? host)?.querySelector<HTMLElement>(`[data-item-path="${path}"]`) ?? null;
}

export function menuItem(text: string, role = 'menuitem'): HTMLElement | null {
    return [...document.querySelectorAll<HTMLElement>(`[role="${role}"]`)].find((item) => item.textContent?.includes(text)) ?? null;
}

/* A pointer event of the primary button at a point of the window. */
export function pointerEvent(type: string, x: number, y: number, init: PointerEventInit = {}): PointerEvent {
    return new PointerEvent(type, { bubbles: true, cancelable: true, button: 0, pointerId: 1, clientX: x, clientY: y, ...init });
}

export function menuItemNamed(label: string): HTMLElement | null {
    return [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((item) => item.textContent?.trim() === label) ?? null;
}

export function menuLabels(): string[] {
    return [...document.querySelectorAll('[role="menu"] [role="menuitem"]')].map((item) => item.textContent?.trim() ?? '');
}

/* Types into a controlled field the way a browser does, which React only notices through the native setter. */
export async function typeInto(input: HTMLInputElement | HTMLTextAreaElement, text: string): Promise<void> {
    await act(async () => {
        input.focus();
        Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), 'value')!.set!.call(input, text);
        input.dispatchEvent(new Event('input', { bubbles: true }));
    });
}

export function tabNamed(name: string): HTMLElement | null {
    return [...document.querySelectorAll<HTMLElement>('[role="tab"]')].find((tab) => tab.textContent?.trim() === name) ?? null;
}

export function dialog(): HTMLElement | null {
    return document.querySelector('[role="dialog"]');
}

export function dialogButton(text: string): HTMLButtonElement | null {
    const open = dialog();

    return open === null ? null : buttonWithText(text, open);
}

/* The dialog that says this somewhere, for when more than one is up. */
export function dialogTitled(text: string): HTMLElement | null {
    return [...document.querySelectorAll<HTMLElement>('[role="dialog"]')].find((dialog) => dialog.textContent?.includes(text)) ?? null;
}
