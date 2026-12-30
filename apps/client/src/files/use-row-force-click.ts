import { FileTree } from '@adecore/ui';
import { useEffect, useEffectEvent, type RefObject } from 'react';
import { desktop } from '@/desktop/bridge';
import { isDirectoryPath } from '@/surface/panels/files-tree';

const { extendsSelection, rowPathOf } = FileTree;

interface Press {
    path: string;
    forced: boolean;
}

/*
 * A force click on a file of the tree in `frame`. It starts as any press does, so its click must not open the
 * file as well and it no longer starts a drag. It counts only while the press is still down on its row: a
 * drag or a click that came first has the press.
 */
export function useRowForceClick(frame: RefObject<HTMLElement | null>, onForceClick: ((path: string) => void) | null): void {
    const enabled = onForceClick !== null;
    const report = useEffectEvent((path: string) => onForceClick?.(path));

    useEffect(() => {
        const subscribe = desktop()?.trackpad?.onForceClick;

        if (!enabled || subscribe === undefined) {
            return;
        }

        let press: Press | null = null;

        const isInside = (event: Event): boolean => frame.current !== null && event.composedPath().includes(frame.current);

        const onPointerDown = (event: PointerEvent): void => {
            const path = isInside(event) && event.button === 0 && !extendsSelection(event) ? rowPathOf({ nativeEvent: event }) : null;
            press = path === null || isDirectoryPath(path) ? null : { path, forced: false };
        };

        const onDragStart = (event: Event): void => {
            // The click on release still has to be stopped, so a forced press stays.
            if (press?.forced === true) {
                event.preventDefault();
                event.stopPropagation();
            } else {
                press = null;
            }
        };

        const onClick = (event: Event): void => {
            if (press?.forced === true && isInside(event)) {
                event.preventDefault();
                event.stopPropagation();
            }

            press = null;
        };

        const unsubscribe = subscribe(() => {
            if (press !== null && !press.forced) {
                press.forced = true;
                report(press.path);
            }
        });

        // On the window, ahead of the handlers of the tree, which draws in a shadow root.
        window.addEventListener('pointerdown', onPointerDown, true);
        window.addEventListener('dragstart', onDragStart, true);
        window.addEventListener('click', onClick, true);

        return () => {
            unsubscribe();
            window.removeEventListener('pointerdown', onPointerDown, true);
            window.removeEventListener('dragstart', onDragStart, true);
            window.removeEventListener('click', onClick, true);
        };
    }, [frame, enabled]);
}
