import { snapToGrid } from '@/canvas-model/math';
import type { CanvasState } from '@/state/canvas';
import { isUnwritten, withoutStep, withoutUnwritten } from '@/state/canvas-history';
import { droppedIntoGroups, nextId, remember, type CanvasGet, type CanvasSet, type TextElement } from '@/state/canvas-model';

export function createCanvasTextsSlice(
    set: CanvasSet,
    get: CanvasGet
): Pick<CanvasState, 'addText' | 'updateText' | 'changeText' | 'commitText' | 'styleText' | 'resizeText' | 'setEditingText'> {
    const patchedTexts = (s: CanvasState, id: string, patch: Partial<TextElement>): Pick<CanvasState, 'texts'> => ({
        texts: { ...s.texts, [id]: { ...s.texts[id]!, ...patch } }
    });

    const patchText = (id: string, patch: Partial<TextElement>, first: boolean): void => {
        // How a text looks before its first words belongs to the step that placed it.
        set((s) => (s.texts[id] ? { ...patchedTexts(s, id, patch), ...(first && !isUnwritten(s, id) ? remember(s) : {}) } : {}));
    };

    return {
        addText(at) {
            const id = nextId('text');
            const text: TextElement = { id, x: snapToGrid(at.x), y: snapToGrid(at.y), text: '', size: 18 };
            set((s) => {
                const texts = { ...s.texts, [id]: text };
                const { past } = remember(s);
                return { texts, nodes: droppedIntoGroups({ ...s, texts }, [id]), selection: [id], navigationId: null, editingTextId: id, past };
            });
            return id;
        },
        updateText(id, text) {
            set((s) => {
                if (s.texts[id] === undefined || s.texts[id].text === text) {
                    return {};
                }
                const written = patchedTexts(s, id, { text });
                return isUnwritten(s, id) ? { ...written, future: [] } : withoutStep(s, written);
            });
        },
        changeText(id, patch) {
            set((s) => {
                const text = s.texts[id];

                if (text === undefined) {
                    return {};
                }

                const changed = { ...text, ...patch };
                const texts = { ...s.texts, [id]: { ...changed, x: snapToGrid(changed.x), y: snapToGrid(changed.y) } };
                const moved = patch.x !== undefined || patch.y !== undefined;

                return { texts, nodes: moved ? droppedIntoGroups({ ...s, texts }, [id]) : s.nodes, ...remember(s) };
            });
        },
        commitText(id, text) {
            if (text !== '') {
                get().updateText(id, text);
            } else if (isUnwritten(get(), id)) {
                set(withoutUnwritten(get(), id));
            } else if (get().texts[id] !== undefined) {
                get().select([id]);
                get().deleteSelected();
            }
            get().setEditingText(null);
        },
        styleText(id, patch) {
            patchText(id, patch, true);
        },
        resizeText(id, x, maxWidth, undoable = true) {
            patchText(id, { x, maxWidth }, undoable);
        },
        setEditingText(id) {
            set({ editingTextId: id });
        }
    };
}
