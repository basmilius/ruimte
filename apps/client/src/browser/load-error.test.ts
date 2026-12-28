import { describe, expect, test } from 'bun:test';
import { classifyLoadError } from '@/browser/load-error';

describe('classifyLoadError', () => {
    test('names a failure with a cause worth reading, and reads the whole certificate range as one class', () => {
        expect(classifyLoadError(-105, 'ERR_NAME_NOT_RESOLVED').kind).toBe('dns');
        expect(classifyLoadError(-200, 'ERR_CERT_COMMON_NAME_INVALID').kind).toBe('certificate');
        expect(classifyLoadError(-501, 'ERR_INSECURE_RESPONSE').kind).toBe('certificate');
        // A code outside the range the map has never seen, recognized by the name Chromium gave it.
        expect(classifyLoadError(-350, 'ERR_CERT_SOMETHING_NEW').kind).toBe('certificate');
    });

    test('withholds the retry only where the address itself is the problem', () => {
        const invalid = classifyLoadError(-300, 'ERR_INVALID_URL');
        expect(invalid.kind).toBe('address');
        expect(invalid.retryable).toBe(false);
        expect(classifyLoadError(-302, 'ERR_UNKNOWN_URL_SCHEME').retryable).toBe(false);
        expect(classifyLoadError(-102, 'ERR_CONNECTION_REFUSED').retryable).toBe(true);
    });

    test('degrades an unknown code to the generic sentence and the symbol', () => {
        const unknown = classifyLoadError(-354, 'ERR_INVALID_CHUNKED_ENCODING');
        expect(unknown.kind).toBe('other');
        expect(unknown.hint).toBeNull();
        expect(unknown.symbol).toBe('ERR_INVALID_CHUNKED_ENCODING');
    });

    test('calls a page that crashed that, whatever its exit code means as a network error', () => {
        const crashed = classifyLoadError(-105, 'crashed', true);
        expect(crashed.kind).toBe('crashed');
        expect(crashed.symbol).toBeNull();
        expect(crashed.retryable).toBe(true);
    });

    test('keeps the symbol Chromium gave, and falls back to the number', () => {
        expect(classifyLoadError(-102, 'net::ERR_CONNECTION_REFUSED').symbol).toBe('ERR_CONNECTION_REFUSED');
        expect(classifyLoadError(-102, '  ERR_CONNECTION_REFUSED  ').symbol).toBe('ERR_CONNECTION_REFUSED');
        expect(classifyLoadError(-2, '').symbol).toBe('net error -2');
        expect(classifyLoadError(-2, 'Something went wrong').symbol).toBe('net error -2');
    });
});
