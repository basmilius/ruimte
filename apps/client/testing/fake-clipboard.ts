/*
 * The browser's async clipboard: what each write took, item by item, and what `writeText` took. `supports` stands for
 * `ClipboardItem.supports` (absent in an older engine) and `refuse` for the error a write rejects with.
 */
export function fakeClipboard(options: { supports?: (type: string) => boolean; refuse?: Error; noItem?: boolean } = {}) {
    const writes: Record<string, Blob>[][] = [];
    const texts: string[] = [];
    const navigatorDescriptor = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
    const itemBefore = (globalThis as { ClipboardItem?: unknown }).ClipboardItem;

    class FakeClipboardItem {
        readonly entries: Record<string, Blob>;

        constructor(entries: Record<string, Blob>) {
            this.entries = entries;
        }

        get types(): string[] {
            return Object.keys(this.entries);
        }
    }

    if (options.supports !== undefined) {
        Object.assign(FakeClipboardItem, { supports: options.supports });
    }

    Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: {
            write: async (items: FakeClipboardItem[]) => {
                if (options.refuse !== undefined) {
                    throw options.refuse;
                }

                writes.push(items.map((item) => item.entries));
            },
            writeText: async (text: string) => {
                texts.push(text);
            }
        }
    });
    (globalThis as { ClipboardItem?: unknown }).ClipboardItem = options.noItem === true ? undefined : FakeClipboardItem;

    return {
        writes,
        texts,
        restore: () => {
            if (navigatorDescriptor === undefined) {
                delete (navigator as { clipboard?: unknown }).clipboard;
            } else {
                Object.defineProperty(navigator, 'clipboard', navigatorDescriptor);
            }

            (globalThis as { ClipboardItem?: unknown }).ClipboardItem = itemBefore;
        }
    };
}
