import Foundation

public enum Scripts {
    /// The value of an expression as JSON, a promise waited for.
    public static func value(of source: String) -> String {
        "return JSON.stringify(await (\n\(source)\n))"
    }

    /// Fails with a SyntaxError only when the source is no expression, and runs none of it.
    public static func parses(_ source: String) -> String {
        "if (true) { return true; }\nreturn (\n\(source)\n)"
    }

    /// Waits until the page heard a key and did what it does by itself. A frame that has the focus keeps the key, hence the limit.
    public static func heard(_ event: String) -> String {
        """
        await new Promise((done) => {
            addEventListener('\(event)', () => setTimeout(done), { once: true, capture: true });
            setTimeout(done, 300);
        })
        """
    }

    /// Runs before every document. WebKit hands over neither the console nor what a script threw, and it opens the list
    /// of a select and the pickers of a field as windows of macOS, which nobody could close here.
    public static let observer = """
    (() => {
        // Turned off already, by a private method a later macOS may no longer have.
        delete window.RTCPeerConnection;
        const post = webkit.messageHandlers.ruimte.postMessage.bind(webkit.messageHandlers.ruimte);
        const said = (value) => {
            if (value instanceof Error) {
                return { description: `${value.name}: ${value.message}` };
            }
            return value === null || typeof value !== 'object' && typeof value !== 'function' ? { value: typeof value === 'symbol' || typeof value === 'bigint' ? String(value) : value } : { description: Object.prototype.toString.call(value).slice(8, -1) };
        };
        const tell = (type, args) => {
            try {
                post({ type, args: args.map(said) });
            } catch {}
        };
        for (const type of ['error', 'warn']) {
            const own = console[type].bind(console);
            console[type] = (...args) => {
                tell(type, args);
                own(...args);
            };
        }
        const assert = console.assert.bind(console);
        console.assert = (condition, ...args) => {
            if (!condition) {
                tell('error', ['Assertion failed', ...args]);
            }
            assert(condition, ...args);
        };
        addEventListener('error', (event) => {
            // A script of another origin says no more than this, and so does a step that turned out to be no expression.
            if (event instanceof ErrorEvent && event.message !== 'Script error.') {
                tell('thrown', [event.error ?? event.message]);
            }
        });
        addEventListener('unhandledrejection', (event) => tell('thrown', [event.reason]));

        const pickers = ['date', 'time', 'datetime-local', 'month', 'week', 'color'];
        const picks = (el) => el instanceof HTMLSelectElement ? !el.multiple && el.size < 2 : el instanceof HTMLInputElement && (pickers.includes(el.type) || el.list !== null);
        const pickerOf = (event) => event.composedPath().find((el) => el instanceof Element && picks(el));
        addEventListener('mousedown', (event) => {
            const field = pickerOf(event);
            if (field && !field.disabled) {
                event.preventDefault();
                field.focus();
            }
        }, true);
        addEventListener('keydown', (event) => {
            if ([' ', 'ArrowUp', 'ArrowDown'].includes(event.key) && pickerOf(event) instanceof HTMLSelectElement) {
                event.preventDefault();
            }
        }, true);
        for (const kind of [HTMLSelectElement, HTMLInputElement]) {
            kind.prototype.showPicker = function () {};
        }
    })();
    """
}
