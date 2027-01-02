import { afterEach, describe, expect, test } from 'bun:test';
import { foreignHtmlFragment, sanitizeForeignCss, scopeForeignCss, sanitizeForeignHtml } from './foreign-html';

const realFetch = globalThis.fetch;

afterEach(() => {
    globalThis.fetch = realFetch;
});

function parsed(html: string): Document {
    return new DOMParser().parseFromString(html, 'text/html');
}

describe('foreign html', () => {
    test('loses scripts, handlers, frames, forms and controls, and keeps its text', () => {
        const html = sanitizeForeignHtml(`
            <script>window.ran = true</script>
            <p id="text" onclick="steal()" onpointerenter="steal()">Report text</p>
            <iframe srcdoc="<script>x</script>"></iframe>
            <frameset><frame src="x"></frameset>
            <object data="x.swf"></object><embed src="x.swf">
            <form action="https://example.com/send"><label>Name</label><input name="q"><button formaction="https://x">Go</button></form>
            <select><option>One</option></select><textarea>Draft</textarea>
            <ul><li><input type="checkbox" checked> Done</li></ul>
        `);
        const doc = parsed(html);

        expect(html).not.toContain('<script');
        expect(html).not.toMatch(/\son[a-z]+=/i);
        expect(doc.querySelector('iframe, frame, frameset, object, embed, form, button, select, textarea, input[name]')).toBeNull();
        expect(doc.getElementById('text')?.textContent).toBe('Report text');
        expect(doc.body.textContent).toContain('Name');
        expect(doc.querySelector('input[type="checkbox"]')?.hasAttribute('disabled')).toBe(true);
    });

    test('keeps a picture only as a data URL', () => {
        const doc = parsed(
            sanitizeForeignHtml(`
                <img id="remote" src="https://tracker.example/pixel.gif" alt="Remote">
                <img id="local" src="file:///etc/passwd">
                <img id="inline" src="data:image/png;base64,AQID" srcset="https://x 2x" alt="Inline">
                <img id="html" src="data:text/html,<script>x</script>">
                <div id="bg" background="https://x/bg.png"></div>
                <video poster="https://x/poster.png"></video>
                <picture><source srcset="https://x/a.webp"><img id="pic" src="data:image/gif;base64,R0lG"></picture>
            `)
        );

        expect(doc.getElementById('remote')?.hasAttribute('src')).toBe(false);
        expect(doc.getElementById('remote')?.getAttribute('alt')).toBe('Remote');
        expect(doc.getElementById('local')?.hasAttribute('src')).toBe(false);
        expect(doc.getElementById('inline')?.getAttribute('src')).toBe('data:image/png;base64,AQID');
        expect(doc.getElementById('inline')?.hasAttribute('srcset')).toBe(false);
        expect(doc.getElementById('html')?.hasAttribute('src')).toBe(false);
        expect(doc.getElementById('bg')?.hasAttribute('background')).toBe(false);
        expect(doc.querySelector('video, source')).toBeNull();
        expect(doc.getElementById('pic')?.getAttribute('src')).toBe('data:image/gif;base64,R0lG');
    });

    test('keeps a link to the web, a mail or a place in the document, and nothing that loads from elsewhere', () => {
        const doc = parsed(
            sanitizeForeignHtml(`
                <a id="web" href="https://example.com" target="_blank" ping="https://x">Web</a>
                <a id="mail" href="mailto:someone@example.com">Mail</a>
                <a id="anchor" href="#part">Anchor</a>
                <a id="script" href="javascript:alert(1)">Script</a>
                <a id="entity" href="jav&#x09;ascript:alert(1)">Entity</a>
                <a id="relative" href="../secret.md">Relative</a>
                <svg>
                    <a id="svg" xlink:href="javascript:alert(1)"><text>Svg</text></a>
                    <use id="external" href="https://x/sprite.svg#icon"></use>
                    <use id="internal" href="#icon"></use>
                    <image id="image" href="https://x/a.png"></image>
                    <animate attributeName="href" to="javascript:alert(1)"></animate>
                    <set attributeName="onmouseover" to="alert(1)"></set>
                </svg>
            `)
        );

        expect(doc.getElementById('web')?.getAttribute('href')).toBe('https://example.com');
        expect(doc.getElementById('web')?.hasAttribute('target')).toBe(false);
        expect(doc.getElementById('web')?.hasAttribute('ping')).toBe(false);
        expect(doc.getElementById('mail')?.getAttribute('href')).toBe('mailto:someone@example.com');
        expect(doc.getElementById('anchor')?.getAttribute('href')).toBe('#part');
        for (const id of ['script', 'entity', 'relative', 'external', 'image']) {
            expect(doc.getElementById(id)?.hasAttribute('href')).toBe(false);
        }
        expect(doc.getElementById('svg')?.hasAttribute('xlink:href')).toBe(false);
        expect(doc.getElementById('internal')?.getAttribute('href')).toBe('#icon');
        expect(doc.querySelector('animate, set')).toBeNull();
    });

    // An icon link, since happy-dom's parser fetches a stylesheet link where a browser's parser fetches nothing.
    test('drops what a head would load or do, and keeps its styles first', () => {
        const html = sanitizeForeignHtml(`
            <html><head>
                <meta http-equiv="refresh" content="0;url=https://x">
                <base href="https://x/">
                <link rel="icon" href="https://x/a.ico">
                <style>h1 { color: teal; }</style>
            </head><body><h1>Title</h1></body></html>
        `);

        expect(html.startsWith('<style>h1 { color: teal; }</style>')).toBe(true);
        expect(html).not.toContain('refresh');
        expect(html).not.toContain('<base');
        expect(html).not.toContain('<link');
        expect(html).toContain('<h1>Title</h1>');
    });

    test('keeps styles without imports or outside URLs', () => {
        const doc = parsed(
            sanitizeForeignHtml(`
                <style>@import url(https://x/a.css); .a { background: url("https://x/bg.png") no-repeat; } .b { background: url(data:image/png;base64,AQID); }</style>
                <p id="inline" style="background-image: url(https://x/t.png); color: red">Styled</p>
                <p id="escaped" style="background: u\\72l(https://x/t.png)">Escaped</p>
            `)
        );
        const css = doc.querySelector('style')?.textContent ?? '';

        expect(css).not.toContain('@import');
        expect(css).not.toContain('https://x');
        expect(css).toContain('background: none no-repeat;');
        expect(css).toContain('url(data:image/png;base64,AQID)');
        expect(doc.getElementById('inline')?.getAttribute('style')).toBe('background-image: none; color: red');
        expect(doc.getElementById('escaped')?.getAttribute('style')).not.toContain('https://x');
    });

    test('cannot close a style element from inside it, however it is written', () => {
        const html = sanitizeForeignHtml('<style>.a { content: "\\3c/style\\3e<img src=x onerror=alert(1)>"; }</style><p>After</p>');
        const doc = parsed(html);

        // What looked like markup stays text of the one style element.
        expect(doc.querySelectorAll('style')).toHaveLength(1);
        expect(doc.querySelector('img, [onerror]')).toBeNull();
        expect(doc.body.textContent).toContain('After');
    });

    test('comes out the same when cleaned again, also for markup that parses differently the second time', () => {
        const tricky =
            '<svg></p><style><a id="</style><img src=1 onerror=alert(1)>"></style></svg><math><mi><style><img src=x onerror=alert(2)></style></mi></math>';

        const html = sanitizeForeignHtml(tricky);

        expect(sanitizeForeignHtml(html)).toBe(html);
        expect(parsed(html).querySelector('[onerror]')).toBeNull();
        expect(html).not.toMatch(/onerror\s*=/i);
    });

    test('reaches nothing over the network while it is cleaned', () => {
        const fetched: string[] = [];
        globalThis.fetch = ((input: RequestInfo | URL) => {
            fetched.push(String(input));
            return Promise.reject(new Error('no network'));
        }) as typeof fetch;

        sanitizeForeignHtml('<img src="https://x/a.png"><link rel="icon" href="https://x/a.ico"><style>@import "https://x/b.css";</style>');

        expect(fetched).toEqual([]);
    });

    test('comes as nodes of the target page, so the stage parses no markup again', () => {
        const fragment = foreignHtmlFragment('<style>p { color: red; }</style><p onclick="x()">Hello</p><script>x()</script>', document, 7);

        expect(fragment.ownerDocument).toBe(document);
        expect(fragment.querySelector('style')?.textContent).toBe('@scope ([data-render-foreign="7"]) {\np { color: red; }\n}');
        expect(fragment.querySelector('p')?.hasAttribute('onclick')).toBe(false);
        expect(fragment.querySelector('script')).toBeNull();
    });
});

describe('foreign css', () => {
    test('loses what reaches out or runs, and keeps what only styles', () => {
        expect(sanitizeForeignCss('@import "x.css"; .a { color: red; }')).toBe(' .a { color: red; }');
        expect(sanitizeForeignCss('.a { background: image-set("x.png" 1x); }')).not.toContain('image-set');
        expect(sanitizeForeignCss('.a { width: expression(alert(1)); }')).not.toContain('expression');
        expect(sanitizeForeignCss('.a { -moz-binding: url(x.xml#y); }')).not.toContain('-moz-binding');
        expect(sanitizeForeignCss('.a { fill: url(#gradient); }')).toBe('.a { fill: url(#gradient); }');
        expect(sanitizeForeignCss('@font-face { src: url(data:font/woff2;base64,AA==); }')).toContain('data:font/woff2');
        expect(sanitizeForeignCss('/* url(https://x) */ .a { color: red; }')).toBe(' .a { color: red; }');
    });

    test('reads an escape past the last code point, of a surrogate or of zero as U+FFFD, as CSS does', () => {
        expect(sanitizeForeignCss('a { content: "\\FFFFFF"; }')).toBe('a { content: "�"; }');
        expect(sanitizeForeignCss('a { content: "\\D800"; }')).toBe('a { content: "�"; }');
        expect(sanitizeForeignCss('a { content: "\\0"; }')).toBe('a { content: "�"; }');
        expect(sanitizeForeignCss('a { content: "\\41"; }')).toBe('a { content: "A"; }');
    });
});

describe('foreign css that hides an outside url', () => {
    const OUTSIDE = 'https://x.example/t.png';

    test.each([
        ['never closed', `body{background:url(${OUTSIDE}`],
        ['never closed, in quotes', `body{background:url("${OUTSIDE}`],
        ['an escaped backslash before an escape', `a{background:\\5c\\5c 75rl(${OUTSIDE})}`],
        ['a backslash before an escape', `a{background:\\5c 75rl(${OUTSIDE})}`],
        ['a line break escaped inside the quotes', 'a{background:url("https://x.\\\nexample/t.png")}'],
        ['a comment inside the name', `a{background:u/**/rl(${OUTSIDE})}`],
        ['an import inside the name', `a{background:u@import x;rl(${OUTSIDE})}`],
        ['a data url that ends the string around it', `a{content:"url("data:image/png,;background:url(${OUTSIDE})")"}`],
        ['a comment opened in what only looks like a url', `a{b:xurl(data:image/png,/*)"*/;background:url(${OUTSIDE})"}`]
    ])('%s', (_, css) => {
        const clean = sanitizeForeignCss(css);

        // What a browser still reads as text of a string loads nothing.
        expect(clean.replace(/"[^"\n]*"/g, '""')).not.toMatch(/url\((?!data:)/i);
        expect(sanitizeForeignCss(clean)).toBe(clean);
    });

    test('goes from a style attribute too', () => {
        const fragment = foreignHtmlFragment(`<p style="color: red; background: url(${OUTSIDE}">Hi</p>`, document, 1);

        expect(fragment.querySelector('p')?.getAttribute('style')).toBe('color: red; background: none');
    });

    test('and an escape that is part of a name or a string keeps its meaning', () => {
        expect(sanitizeForeignCss(String.raw`.md\:flex { content: "a\"b"; }`)).toBe(String.raw`.md\3a flex { content: "a\22 b"; }`);
    });

    test('and a comment that ends in a backslash takes no rule after it along', () => {
        expect(sanitizeForeignCss(String.raw`/* not for old browsers \*/a{color:red}`)).toBe('a{color:red}');
    });
});

describe('foreign css on the stage', () => {
    test('holds only inside the element that draws it, with the page itself read as that element', () => {
        const scoped = scopeForeignCss(
            [
                'html, :root { color: red; }',
                'body.dark > p, html body h1, :is(h2, h3) { margin: 0; }',
                'html p { padding: 0; }',
                '@media print { body { background: white; } }',
                '@keyframes spin { to { rotate: 1turn; } }',
                '@font-face { font-family: Inter; src: url(data:font/woff2;base64,AA==); }',
                '@page { margin: 0; }'
            ].join('\n'),
            document,
            1
        );

        expect(scoped.startsWith('@scope ([data-render-foreign="1"]) {')).toBe(true);
        expect(scoped).toContain(':scope, :scope { color: red; }');
        expect(scoped).toContain(':scope.dark > p, :scope h1, :is(h2, h3) { margin: 0px; }');
        expect(scoped).toContain(':scope p { padding: 0px; }');
        expect(scoped).toMatch(/@media print \{\s*:scope \{ background: white; \}\s*\}/);
        expect(scoped).not.toContain('@keyframes');
        expect(scoped).not.toContain('@font-face');
        expect(scoped).not.toContain('@page');
    });

    test('of one render never reaches the markup of another in the same page', () => {
        const holders = [1, 2].map((scope) => {
            const holder = document.createElement('div');
            const color = scope === 1 ? 'rgb(255, 0, 0)' : 'rgb(0, 0, 255)';

            holder.setAttribute('data-render-foreign', String(scope));
            holder.append(foreignHtmlFragment(`<style>p { color: ${color}; }</style><p>Report ${scope}</p>`, document, scope));
            document.body.append(holder);

            return holder;
        });

        try {
            expect(holders.map((holder) => getComputedStyle(holder.querySelector('p') as Element).color)).toEqual(['rgb(255, 0, 0)', 'rgb(0, 0, 255)']);
        } finally {
            holders.forEach((holder) => holder.remove());
        }
    });

    test('loses an attribute that speaks to the stage', () => {
        const fragment = foreignHtmlFragment('<p data-render-pending="x" data-render-skip data-note="kept">Hi</p>', document, 1);

        expect(fragment.querySelector('p')?.getAttributeNames()).toEqual(['data-note']);
    });
});
