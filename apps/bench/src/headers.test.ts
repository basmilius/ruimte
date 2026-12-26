import { describe, expect, test } from 'bun:test';
import { directiveOf } from '@ruimte/csp/testing';
import { CONTENT_SECURITY_POLICY, withSecurityHeaders } from './headers';

describe('the bench headers', () => {
    test('run no inline script and let nothing frame the page', () => {
        expect(directiveOf(CONTENT_SECURITY_POLICY, 'script-src')).toEqual(["'self'"]);
        expect(directiveOf(CONTENT_SECURITY_POLICY, 'frame-ancestors')).toEqual(["'none'"]);
        expect(directiveOf(CONTENT_SECURITY_POLICY, 'frame-src')).toEqual(["'none'"]);
        expect(directiveOf(CONTENT_SECURITY_POLICY, 'default-src')).toEqual(["'self'"]);
    });

    test('connect to the address book only', () => {
        expect(directiveOf(CONTENT_SECURITY_POLICY, 'connect-src')).toEqual(["'self'", 'https://pulsar.ruimte.app', 'https://ingest.bmnw.nl']);
    });

    test('every answer carries the policy and HSTS, and hashed assets are cached for good', () => {
        const page = withSecurityHeaders(new Response('<!doctype html>', { headers: { 'content-type': 'text/html' } }), '/');
        expect(page.headers.get('content-security-policy')).toBe(CONTENT_SECURITY_POLICY);
        expect(page.headers.get('strict-transport-security')).toContain('max-age=63072000');
        expect(page.headers.get('cache-control')).toBe('no-cache');

        const asset = withSecurityHeaders(new Response('x'), '/assets/bench-abc123.js');
        expect(asset.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
    });
});
