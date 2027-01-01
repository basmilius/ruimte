const PREVIEW_POLICY = [
    "default-src 'none'",
    "style-src 'unsafe-inline'",
    "script-src 'none'",
    'img-src data: blob:',
    'media-src data: blob:',
    'font-src data:',
    "connect-src 'none'",
    "frame-src 'none'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'"
].join('; ');

/*
 * The page a static preview shows, under a policy of its own. Scripts cannot satisfy the parent app's CSP in
 * `srcDoc`; the sandbox remains the security boundary if this cleanup misses malformed markup.
 */
export function htmlPreviewDocument(html: string): string {
    const parsed = new DOMParser().parseFromString(html, 'text/html');
    parsed.querySelectorAll('script, meta[http-equiv="refresh" i]').forEach((element) => element.remove());
    for (const element of parsed.querySelectorAll('*')) {
        for (const attribute of [...element.attributes]) {
            if (
                /^on/i.test(attribute.name) ||
                (/^(?:href|src|xlink:href|action|formaction)$/i.test(attribute.name) && /^\s*(?:javascript|vbscript):/i.test(attribute.value))
            ) {
                element.removeAttribute(attribute.name);
            }
        }
    }

    // The policy has to precede page content: a resource encountered before a CSP meta tag may already be on its way.
    const policy = parsed.createElement('meta');
    policy.setAttribute('http-equiv', 'Content-Security-Policy');
    policy.setAttribute('content', PREVIEW_POLICY);
    parsed.head.prepend(policy);

    return `<!doctype html>${parsed.documentElement.outerHTML}`;
}
