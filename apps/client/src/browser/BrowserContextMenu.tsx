import { copyText, Icon, ContextMenu } from '@adecore/ui';
import { Fragment, useEffect, useRef, useState } from 'react';
import { buildBrowserMenu, buildPreviewMenu, type BrowserMenuAction, type BrowserMenuItem } from '@/browser/browser-menu';
import { BrowserControlItems } from '@/browser/BrowserControlItems';
import { menuPointFor } from '@/browser/menu-point';
import { openLinkBeside } from '@/browser/open-beside';
import { drivePage } from '@/browser/open-page';
import { previewGuestOf } from '@/clients/browser/preview-guests';
import { browserRegistry, useBrowser } from '@/clients/browser/registry';
import { desktop, type BrowserContextAction } from '@/desktop/bridge';
import { SlotMenuItems } from '@/extensions/SlotSurfaces';
import { useDocument } from '@/state/document';
import { splitKey } from '@/state/keys';

interface MenuTarget {
    webContentsId: number;
    /* The page's node, keyed on the machine its project is on (`state/keys.ts`); null for an HTML preview. */
    key: string | null;
    guest: { x: number; y: number };
}

// A browser page or an HTML preview lives outside React, so the shell reports the click and this component owns the menu.
export function BrowserContextMenu() {
    const [menu, setMenu] = useState<{ groups: BrowserMenuItem[][]; target: MenuTarget } | null>(null);
    const at = useRef<{ x: number; y: number } | null>(null);
    const trigger = useRef<HTMLDivElement>(null);

    useEffect(
        () =>
            desktop()?.onBrowserContextMenu?.((params) => {
                const preview = params.guest === 'preview';
                const key = preview ? null : browserRegistry.keyOfContents(params.webContentsId);
                const element = preview ? previewGuestOf(params.webContentsId) : key === null ? undefined : browserRegistry.get(key);
                if (!element) {
                    return;
                }
                const state = key === null ? undefined : useBrowser.getState().byKey[key];
                const rect = element.getBoundingClientRect();
                // The camera's zoom, read back from what the host was drawn at.
                const zoom = element.offsetWidth > 0 ? rect.width / element.offsetWidth : 1;
                const point = menuPointFor(params, rect, zoom);
                const built = preview
                    ? buildPreviewMenu(params)
                    : buildBrowserMenu({ ...params, canGoBack: state?.canGoBack ?? false, canGoForward: state?.canGoForward ?? false });
                if (built.length === 0) {
                    return;
                }
                at.current = point.window;
                setMenu({ groups: built, target: { webContentsId: params.webContentsId, key, guest: point.guest } });
            }),
        []
    );

    // Synthesize the window event that Base UI needs to anchor a guest-page menu under the cursor.
    useEffect(() => {
        const point = at.current;
        if (menu === null || point === null) {
            return;
        }
        at.current = null;
        trigger.current?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: point.x, clientY: point.y }));
    }, [menu]);

    const target = menu?.target;
    const key = target?.key;
    const page = key ? splitKey(key) : null;
    const isView = useDocument((state) => state.views.some((view) => view.id === page?.id && view.kind === 'browser'));

    const run = (action: BrowserMenuAction): void => {
        const current = target;
        if (current === undefined || (current.key !== null && browserRegistry.keyOfContents(current.webContentsId) !== current.key)) {
            return;
        }
        const ask = (name: BrowserContextAction['action'], payload?: BrowserContextAction['payload']): void => {
            desktop()?.browserContextAction?.({ webContentsId: current.webContentsId, action: name, payload });
        };
        switch (action.kind) {
            // The registry owns the page, so its own history and its error banner stay in one place.
            case 'back':
            case 'forward':
            case 'reload':
                if (current.key !== null) {
                    drivePage(splitKey(current.key).id, action.kind);
                }
                return;
            case 'open-beside':
                openLinkBeside(action.url, current.webContentsId);
                return;
            case 'copy-text':
                copyText(action.text);
                return;
            case 'open-external':
                ask('open-external', { url: action.url });
                return;
            // The guest's own copy, which keeps what a plain string would lose.
            case 'copy-selection':
                ask('copy');
                return;
            case 'select-all':
                ask('select-all');
                return;
            case 'copy-image':
                ask('copy-image', current.guest);
                return;
            case 'save-image':
                ask('save-image', { url: action.url });
                return;
            case 'inspect':
                ask('inspect', current.guest);
                return;
        }
    };

    return (
        <ContextMenu.Root>
            <ContextMenu.Trigger ref={trigger} className="fixed top-0 left-0 h-0 w-0" aria-hidden />
            {menu !== null && (
                <ContextMenu.Popup>
                    {menu.groups.map((group, index) => (
                        <Fragment key={group[0]?.id ?? index}>
                            {index > 0 && <ContextMenu.Separator />}
                            {group.map((item) => (
                                <ContextMenu.Item key={item.id} disabled={item.disabled} onClick={() => run(item.action)}>
                                    <Icon icon={item.icon} size={14} /> {item.label}
                                </ContextMenu.Item>
                            ))}
                        </Fragment>
                    ))}
                    {page !== null && (
                        <>
                            <ContextMenu.Separator />
                            <BrowserControlItems
                                id={page.id}
                                kind={isView ? 'view' : 'node'}
                                endpointId={page.endpointId}
                                isCurrent={() => target !== undefined && browserRegistry.keyOfContents(target.webContentsId) === key}
                            />
                        </>
                    )}
                    <SlotMenuItems place="browserMenu" context={{}} />
                </ContextMenu.Popup>
            )}
        </ContextMenu.Root>
    );
}
