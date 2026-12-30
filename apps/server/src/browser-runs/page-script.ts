import type { BrowserLocator } from '@ruimte/actions';

/*
 * The one script that finds elements, so every browser agrees on what a locator matches. It runs in the
 * page for each question and leaves nothing behind there. It is text and no function of this module,
 * since a minified build would hand the page names that exist only here.
 *
 * Exact matches go before partial ones, visible elements before hidden ones, and open shadow roots
 * count as part of the page. A frame inside the page is not searched.
 */

export type FieldKind = 'text' | 'set' | 'check' | 'select' | 'file' | 'readonly' | 'other';

/* What stands between a locator and an element a step can work on, or the element. */
export type Found =
    | { state: 'none' }
    | { state: 'ambiguous'; count: number; list: string[] }
    | { state: 'hidden' | 'disabled' | 'moving' | 'outside' | 'unfocused'; what: string }
    | { state: 'covered'; what: string; by: string }
    | { state: 'ok'; what: string; x: number; y: number; field: FieldKind };

export interface PageState {
    url: string;
    title: string;
    ready: 'loading' | 'interactive' | 'complete';
    /* Changes with every document, a reload included. */
    document: number;
    canGoBack: boolean;
}

export type FieldChange = { state: 'ok'; value: string } | { state: 'none' | 'no-option' | 'refused'; options: string[] };

export type PageQuestion =
    | { op: 'state' }
    /* `ready` also asks that the element stands still, is enabled and is what a click at its center reaches. */
    | { op: 'find'; locator: BrowserLocator; ready: boolean }
    /* Whether a click at a point the pointer now stands on still reaches a match. */
    | { op: 'aimed'; locator: BrowserLocator; x: number; y: number }
    /* Whether a visible element matches, however many do; with `nth`, whether there are that many. */
    | { op: 'any'; locator: BrowserLocator }
    | { op: 'value'; locator: BrowserLocator }
    | { op: 'set'; locator: BrowserLocator; value: string }
    | { op: 'select'; locator: BrowserLocator; option: string }
    /* `focus` gives it the focus, `focused` asks whether it or something in it has that. */
    | { op: 'reveal' | 'focus' | 'focused'; locator: BrowserLocator }
    | { op: 'edge'; to: 'top' | 'bottom' }
    | { op: 'look'; lines: number };

const PAGE_SCRIPT = String.raw`async (question) => {
    const norm = (text) => String(text ?? '').replace(/\s+/g, ' ').trim();
    const cut = (text, max) => (text.length > max ? text.slice(0, max - 1) + '\u2026' : text);
    const SKIP = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'HEAD', 'META', 'LINK', 'TITLE']);

    const boxless = (el) => getComputedStyle(el).display === 'contents';
    /* An element without a box of its own, as every slot is, counts as not visible while what is in it is drawn. */
    const drawn = (el) => {
        if (typeof el.checkVisibility !== 'function' || el.checkVisibility()) {
            return true;
        }
        const outer = el.assignedSlot ?? el.parentElement ?? el.getRootNode().host;
        return boxless(el) && (!outer || drawn(outer));
    };
    const hidden = (el) => !drawn(el) || getComputedStyle(el).visibility !== 'visible';

    const visible = (el) => {
        if (typeof el.checkVisibility === 'function' && !el.checkVisibility({ visibilityProperty: true })) {
            return false;
        }
        const box = el.getBoundingClientRect();
        return box.width > 0 && box.height > 0;
    };

    const kids = (el) => (el.shadowRoot ? [...el.shadowRoot.children] : el.tagName === 'SLOT' && el.assignedElements().length > 0 ? el.assignedElements() : [...el.children]);
    const walk = function* (root) {
        for (const el of root) {
            if (!SKIP.has(el.tagName)) {
                yield el;
                yield* walk(kids(el));
            }
        }
    };
    const all = () => walk(document.body ? [document.body] : []);
    const roots = function* () {
        yield document;
        for (const el of all()) {
            if (el.shadowRoot) {
                yield el.shadowRoot;
            }
        }
    };

    const INPUT_ROLES = {
        button: 'button', submit: 'button', reset: 'button', image: 'button', checkbox: 'checkbox', radio: 'radio',
        range: 'slider', number: 'spinbutton', search: 'searchbox'
    };
    const TAG_ROLES = {
        BUTTON: 'button', TEXTAREA: 'textbox', H1: 'heading', H2: 'heading', H3: 'heading', H4: 'heading', H5: 'heading', H6: 'heading',
        IMG: 'img', NAV: 'navigation', MAIN: 'main', HEADER: 'banner', FOOTER: 'contentinfo', ASIDE: 'complementary', FORM: 'form', TABLE: 'table',
        TR: 'row', TD: 'cell', TH: 'columnheader', UL: 'list', OL: 'list', LI: 'listitem', DIALOG: 'dialog', OPTION: 'option', SUMMARY: 'button',
        PROGRESS: 'progressbar', ARTICLE: 'article'
    };
    const roleOf = (el) => {
        const given = norm(el.getAttribute('role')).split(' ')[0];
        if (given) {
            return given;
        }
        if (el.tagName === 'A') {
            return el.hasAttribute('href') ? 'link' : null;
        }
        if (el.tagName === 'INPUT') {
            return el.type === 'hidden' ? null : (INPUT_ROLES[el.type] ?? 'textbox');
        }
        if (el.tagName === 'SELECT') {
            return el.multiple || el.size > 1 ? 'listbox' : 'combobox';
        }
        if (el.isContentEditable && !(el.parentElement && el.parentElement.isContentEditable)) {
            return 'textbox';
        }
        return TAG_ROLES[el.tagName] ?? null;
    };

    /* Words that are not drawn are read only to say that an element is there and hidden. */
    let unseen = false;
    const textOf = (node) => {
        if (node.nodeType === Node.TEXT_NODE) {
            return node.data;
        }
        if (node.nodeType !== Node.ELEMENT_NODE || SKIP.has(node.tagName) || node.getAttribute('aria-hidden') === 'true') {
            return '';
        }
        if (node.tagName === 'IMG') {
            return ' ' + (node.alt ?? '') + ' ';
        }
        if (!unseen && hidden(node)) {
            return '';
        }
        const children = node.shadowRoot ? node.shadowRoot.childNodes : node.tagName === 'SLOT' && node.assignedNodes().length > 0 ? node.assignedNodes() : node.childNodes;
        const inline = boxless(node) || getComputedStyle(node).display.startsWith('inline');
        const text = [...children].map(textOf).join('');
        return inline ? text : ' ' + text + ' ';
    };

    const FIELD = 'input:not([type=hidden]), textarea, select, [contenteditable=""], [contenteditable=true], [role=textbox], [role=combobox], [role=searchbox], [role=spinbutton], [role=checkbox], [role=radio], [role=switch], [role=slider], [role=listbox]';
    const FROM_CONTENT = new Set(['button', 'link', 'heading', 'option', 'tab', 'menuitem', 'menuitemcheckbox', 'menuitemradio', 'cell', 'columnheader', 'row', 'listitem', 'treeitem', 'checkbox', 'radio', 'switch', 'tooltip']);
    const labelOf = (el) => {
        const ids = norm(el.getAttribute('aria-labelledby'));
        if (ids) {
            const named = norm(ids.split(' ').map((id) => { const by = el.getRootNode().getElementById?.(id); return by ? textOf(by) : ''; }).join(' '));
            if (named) {
                return named;
            }
        }
        const given = norm(el.getAttribute('aria-label'));
        if (given) {
            return given;
        }
        return norm([...(el.labels ?? [])].map((label) => [...label.childNodes].filter((node) => node !== el).map(textOf).join(' ')).join(' '));
    };
    const nameOf = (el) => {
        const label = labelOf(el);
        if (label) {
            return label;
        }
        if (el.tagName === 'IMG' || (el.tagName === 'INPUT' && el.type === 'image')) {
            return norm(el.alt || el.title);
        }
        if (el.tagName === 'INPUT' && ['submit', 'button', 'reset'].includes(el.type)) {
            return norm(el.value) || (el.type === 'submit' ? 'Submit' : el.type === 'reset' ? 'Reset' : '');
        }
        if (el.matches(FIELD)) {
            return norm(el.getAttribute('placeholder') || el.title);
        }
        return (FROM_CONTENT.has(roleOf(el)) ? norm(textOf(el)) : '') || norm(el.title);
    };

    const describe = (el) => {
        const role = roleOf(el);
        const name = cut(nameOf(el), 60);
        if (role && name) {
            return role + ' "' + name + '"';
        }
        const id = el.id ? '#' + el.id : typeof el.className === 'string' && norm(el.className) ? '.' + norm(el.className).split(' ')[0] : '';
        return el.tagName.toLowerCase() + id;
    };

    const by = (elements, valueOf, wanted) => {
        const needle = norm(wanted);
        const read = [...elements].map((el) => [el, valueOf(el)]);
        const exact = read.filter(([, value]) => value === needle);
        const low = needle.toLowerCase();
        return (exact.length > 0 ? exact : read.filter(([, value]) => value.toLowerCase().includes(low))).map(([el]) => el);
    };
    /* The innermost elements that hold a text, so a match is the paragraph and not the page. */
    const holding = (wanted) => {
        const low = norm(wanted).toLowerCase();
        const found = [];
        const visit = (el) => {
            const button = el.tagName === 'INPUT' && ['submit', 'button', 'reset'].includes(el.type);
            if (SKIP.has(el.tagName) || (!el.shadowRoot && !button && !norm(el.textContent).toLowerCase().includes(low) && !el.querySelector('*'))) {
                return false;
            }
            let inside = false;
            for (const child of kids(el)) {
                inside = visit(child) || inside;
            }
            if (inside) {
                return true;
            }
            // Nothing to click or see of its own, so the text is that of the element around it.
            if (boxless(el)) {
                return false;
            }
            if (!button && !el.shadowRoot && el.tagName !== 'SLOT' && !norm(el.textContent).toLowerCase().includes(low)) {
                return false;
            }
            const text = button ? norm(el.value) : norm(textOf(el));
            if (text.toLowerCase().includes(low)) {
                found.push([el, text]);
                return true;
            }
            return false;
        };
        if (document.body) {
            visit(document.body);
        }
        const exact = found.filter(([, text]) => text === norm(wanted));
        return (exact.length > 0 ? exact : found).map(([el]) => el);
    };

    const matches = (locator) => {
        if (locator.css !== undefined) {
            return [...roots()].flatMap((root) => [...root.querySelectorAll(locator.css)]);
        }
        if (locator.testId !== undefined) {
            return [...all()].filter((el) => ['data-testid', 'data-test-id', 'data-test'].some((name) => el.getAttribute(name) === locator.testId));
        }
        if (locator.label !== undefined) {
            const fields = [...all()].filter((el) => el.matches(FIELD));
            const labeled = by(fields, labelOf, locator.label);
            return labeled.length > 0 ? labeled : by(fields, (el) => norm(el.getAttribute('placeholder')), locator.label);
        }
        if (locator.text !== undefined) {
            return holding(locator.text);
        }
        const role = locator.role.toLowerCase();
        const same = [...all()].filter((el) => roleOf(el) === role);
        return locator.name === undefined ? same : by(same, nameOf, locator.name);
    };
    const shown = (locator) => {
        const found = matches(locator);
        const seen = found.filter(visible);
        return { found, seen };
    };
    /* Why nothing that matches can be seen. An element that is not drawn has no words either, so it is looked for once more by those it would have. */
    const absent = (locator) => {
        unseen = true;
        const el = matches(locator).find((candidate) => !visible(candidate));
        const answer = el ? { state: 'hidden', what: describe(el) } : { state: 'none' };
        unseen = false;
        return { answer };
    };
    /* The element a step means, or why there is none. */
    const pick = (locator) => {
        const { seen } = shown(locator);
        if (seen.length === 0) {
            return absent(locator);
        }
        if (locator.nth !== undefined) {
            const el = seen[locator.nth - 1];
            return el ? { el } : { answer: { state: 'none' } };
        }
        if (seen.length > 1) {
            return { answer: { state: 'ambiguous', count: seen.length, list: seen.slice(0, 6).map(describe) } };
        }
        return { el: seen[0] };
    };

    const TYPED = new Set(['text', 'email', 'password', 'search', 'tel', 'url', 'number']);
    const fieldOf = (el) => {
        if (el.tagName === 'SELECT') {
            return 'select';
        }
        // A slider and a color take the attribute and ignore it.
        if (el.readOnly && !['checkbox', 'radio', 'range', 'color', 'file', 'submit', 'button', 'reset', 'image'].includes(el.type)) {
            return 'readonly';
        }
        if (el.tagName === 'INPUT') {
            return el.type === 'file' ? 'file' : el.type === 'checkbox' || el.type === 'radio' ? 'check' : TYPED.has(el.type) ? 'text' : ['submit', 'button', 'reset', 'image'].includes(el.type) ? 'other' : 'set';
        }
        return el.tagName === 'TEXTAREA' || el.isContentEditable ? 'text' : 'other';
    };
    const valueOf = (el) => (el.isContentEditable ? norm(el.innerText) : String(el.value ?? ''));

    const frame = () => new Promise((resolve) => {
        const timer = setTimeout(resolve, 60);
        requestAnimationFrame(() => { clearTimeout(timer); resolve(); });
    });
    const boxOf = (el) => (getComputedStyle(el).display === 'inline' ? [...el.getClientRects()].find((box) => box.width > 0 && box.height > 0) : null) ?? el.getBoundingClientRect();
    const deepHit = (x, y) => {
        let hit = document.elementFromPoint(x, y);
        while (hit && hit.shadowRoot) {
            const inner = hit.shadowRoot.elementFromPoint(x, y);
            if (!inner || inner === hit) {
                break;
            }
            hit = inner;
        }
        return hit;
    };
    const holds = (outer, inner) => {
        for (let node = inner; node; node = node.assignedSlot ?? node.parentNode ?? node.host) {
            if (node === outer) {
                return true;
            }
        }
        return false;
    };
    /* A point on slotted text answers with the element the text was written in, not with the one it is drawn in. */
    const draws = (el, hit) => [...(hit.shadowRoot ? hit.childNodes : [])].some((node) => node.nodeType === Node.TEXT_NODE && node.assignedSlot && holds(el, node.assignedSlot));
    const focused = () => {
        let el = document.activeElement;
        while (el?.shadowRoot?.activeElement) {
            el = el.shadowRoot.activeElement;
        }
        return el;
    };
    const center = (el) => {
        const box = boxOf(el);
        // The part of it the page shows, for an element wider or taller than the page.
        const left = Math.max(box.left, 0), right = Math.min(box.right, innerWidth), top = Math.max(box.top, 0), bottom = Math.min(box.bottom, innerHeight);
        return { x: (left + right) / 2, y: (top + bottom) / 2, inside: right - left > 1 && bottom - top > 1 };
    };
    /* A page that scrolls smoothly would still be moving at the check after it. */
    const reveal = (el) => {
        el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
        // Firefox brings the whole line of an inline element into view, which may be taller than the page.
        if (!center(el).inside) {
            const box = boxOf(el);
            scrollBy({ left: box.left + (box.width - innerWidth) / 2, top: box.top + (box.height - innerHeight) / 2, behavior: 'instant' });
        }
    };

    const reaches = (el, hit) => holds(el, hit) || draws(el, hit) || [...(el.labels ?? [])].some((label) => holds(label, hit));

    /* Two frames, in which what opens under a pointer has opened. An element that took another name meanwhile matches no more, and is then what it was aimed at. */
    const aimed = async ({ locator, x, y }) => {
        await frame();
        await frame();
        const { seen } = shown(locator);
        const hit = deepHit(x, y);
        if (seen.length === 0 || (hit && seen.some((el) => reaches(el, hit)))) {
            return { state: 'ok', what: '', x, y, field: 'other' };
        }
        return hit ? { state: 'covered', what: describe(seen[0]), by: describe(hit) } : { state: 'outside', what: describe(seen[0]) };
    };

    const ready = async (el) => {
        const what = describe(el);
        if (el.matches(':disabled') || el.closest('[aria-disabled=true]')) {
            return { state: 'disabled', what };
        }
        const hits = (point) => {
            const hit = point.inside ? deepHit(point.x, point.y) : null;
            return hit && reaches(el, hit) ? { ok: true } : { ok: false, hit };
        };
        if (!hits(center(el)).ok) {
            reveal(el);
        }
        const before = boxOf(el);
        await frame();
        await frame();
        if (!el.isConnected) {
            return { state: 'moving', what };
        }
        const after = boxOf(el);
        if (Math.abs(before.x - after.x) + Math.abs(before.y - after.y) + Math.abs(before.width - after.width) + Math.abs(before.height - after.height) > 1) {
            return { state: 'moving', what };
        }
        const point = center(el);
        const { ok, hit } = hits(point);
        if (!ok) {
            return hit ? { state: 'covered', what, by: describe(hit) } : { state: 'outside', what };
        }
        return { state: 'ok', what, x: point.x, y: point.y, field: fieldOf(el) };
    };

    const write = (el, proto, property, value) => {
        // Past a setter a framework put on the element itself, or it would not see the change.
        Object.getOwnPropertyDescriptor(proto, property).set.call(el, value);
        el.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
    };

    const outline = (max) => {
        const lines = [];
        const LISTED = new Set(['button', 'link', 'textbox', 'searchbox', 'combobox', 'listbox', 'checkbox', 'radio', 'switch', 'slider', 'spinbutton', 'tab', 'menuitem', 'option', 'heading', 'img', 'dialog', 'progressbar']);
        const add = (el, role) => {
            // Past the cut only the number of lines counts, and working out a locator walks the page.
            if (lines.length >= max) {
                lines.push('');
                return;
            }
            const whole = nameOf(el);
            // Without the mark of a cut, which no element has in its name, and without half a character.
            const name = whole.slice(0, 120).replace(/[\uD800-\uDBFF]$/, '').trim();
            if (!name && (role === 'img' || role === 'dialog')) {
                return;
            }
            const locator = name ? { role, name } : { role };
            let same = matches(locator).filter(visible);
            if (!same.includes(el)) {
                // Another element is named exactly what is left of this name.
                locator.name = whole;
                same = matches(locator).filter(visible);
            }
            if (same.length > 1) {
                locator.nth = same.indexOf(el) + 1;
            }
            const notes = [];
            if (el.matches(FIELD) && role !== 'checkbox' && role !== 'radio' && role !== 'switch') {
                const chosen = el.tagName === 'SELECT' ? norm(el.selectedOptions[0]?.textContent) : el.type === 'password' ? (el.value ? 'hidden' : '') : valueOf(el);
                notes.push('value ' + JSON.stringify(cut(chosen, 120)));
            }
            if (el.checked === true || el.getAttribute('aria-checked') === 'true') {
                notes.push('checked');
            }
            if (el.matches(':disabled') || el.getAttribute('aria-disabled') === 'true') {
                notes.push('disabled');
            }
            if (el.getAttribute('aria-expanded') !== null) {
                notes.push(el.getAttribute('aria-expanded') === 'true' ? 'expanded' : 'collapsed');
            }
            if (el.getAttribute('aria-selected') === 'true') {
                notes.push('selected');
            }
            lines.push([JSON.stringify(locator), ...notes].join('\t'));
        };
        const visit = (el) => {
            if (SKIP.has(el.tagName) || el.getAttribute('aria-hidden') === 'true' || (hidden(el) && el.tagName !== 'BODY')) {
                return;
            }
            if (el.tagName === 'IFRAME') {
                lines.push('frame\t' + JSON.stringify(cut(norm(el.title || el.src), 120)) + '\tnot searched');
                return;
            }
            const role = roleOf(el);
            if (role && LISTED.has(role) && visible(el)) {
                add(el, role);
                if (role !== 'dialog' && role !== 'listbox') {
                    return;
                }
            }
            if (el.tagName === 'LABEL' && el.control) {
                // Its field carries the words; a field inside it still has its own line.
                kids(el).forEach(visit);
                return;
            }
            let own = '';
            const flush = () => {
                const text = norm(own);
                if (text) {
                    lines.push('text\t' + cut(text, 200));
                }
                own = '';
            };
            const nodes = el.shadowRoot ? el.shadowRoot.childNodes : el.tagName === 'SLOT' && el.assignedNodes().length > 0 ? el.assignedNodes() : el.childNodes;
            for (const node of nodes) {
                if (node.nodeType === Node.TEXT_NODE) {
                    own += node.data;
                } else if (node.nodeType === Node.ELEMENT_NODE) {
                    const plain = !node.shadowRoot && !(node.tagName === 'LABEL' && node.control) && !SKIP.has(node.tagName) && !roleOf(node) && !node.querySelector('*') && getComputedStyle(node).display.startsWith('inline');
                    if (plain) {
                        own += textOf(node);
                    } else if (!SKIP.has(node.tagName)) {
                        flush();
                        visit(node);
                    }
                }
            }
            flush();
        };
        if (document.body) {
            visit(document.body);
        }
        return lines.length > max ? [...lines.slice(0, max), 'cut\t' + (lines.length - max) + ' more lines'] : lines;
    };

    switch (question.op) {
        case 'state':
            return { url: location.href, title: cut(norm(document.title), 200), ready: document.readyState, document: performance.timeOrigin, canGoBack: globalThis.navigation?.canGoBack ?? history.length > 1 };
        case 'any':
            return shown(question.locator).seen.length >= (question.locator.nth ?? 1);
        case 'aimed':
            return aimed(question);
        case 'look':
            return outline(question.lines);
        case 'edge':
            scrollTo({ top: question.to === 'top' ? 0 : document.documentElement.scrollHeight, behavior: 'instant' });
            return true;
    }

    const { el, answer } = pick(question.locator);
    if (!el) {
        return answer;
    }
    switch (question.op) {
        case 'find':
            return question.ready ? ready(el) : { state: 'ok', what: describe(el), ...center(el), field: fieldOf(el) };
        case 'focus':
        case 'reveal':
            if (question.op === 'focus') {
                el.focus();
                if (!holds(el, focused())) {
                    return { state: 'unfocused', what: describe(el) };
                }
            } else {
                reveal(el);
            }
            return { state: 'ok', what: describe(el), ...center(el), field: fieldOf(el) };
        case 'focused': {
            const at = focused();
            // What a click in rich text gives the focus is the whole of it, around the element a locator may name.
            const around = el.isContentEditable && at?.isContentEditable && holds(at, el);
            return holds(el, at) || around ? { state: 'ok', what: describe(el), ...center(el), field: fieldOf(el) } : { state: 'unfocused', what: describe(el) };
        }
        case 'value':
            return { state: 'ok', value: valueOf(el) };
        case 'set':
            write(el, HTMLInputElement.prototype, 'value', question.value);
            return el.value === question.value ? { state: 'ok', value: el.value } : { state: 'refused', options: [] };
        case 'select': {
            const options = [...el.options];
            const wanted = norm(question.option);
            const option = options.find((candidate) => norm(candidate.label) === wanted) ?? options.find((candidate) => candidate.value === question.option);
            if (!option || option.matches(':disabled')) {
                return { state: 'no-option', options: options.slice(0, 20).map((candidate) => norm(candidate.label)) };
            }
            const { label, value, index } = option;
            el.focus();
            // By its place, since several options may have one value.
            write(el, HTMLSelectElement.prototype, 'selectedIndex', index);
            // A framework draws right after the event, and may put its own choice back then.
            await null;
            const chosen = el.options[el.selectedIndex];
            return chosen && chosen.label === label && chosen.value === value ? { state: 'ok', value: norm(label) } : { state: 'refused', options: [] };
        }
    }
}`;

/* Types over what is selected as one edit, for a browser whose protocol has no command for that. */
export function insertTextScript(text: string): string {
    return `document.execCommand('insertText', false, ${JSON.stringify(text)})`;
}

/* The expression that asks the page one question. */
export function askPage(question: PageQuestion): string {
    return `(${PAGE_SCRIPT})(${JSON.stringify(question)})`;
}
