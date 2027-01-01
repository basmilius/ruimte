import { expect, test } from 'bun:test';
import { PUSH_CIPHERTEXT_MAX_CHARS, PUSH_PLAINTEXT_MAX_BYTES } from './push.ts';

test('the most plaintext an alert gets still encrypts to a ciphertext the envelope takes', () => {
    // AES-GCM appends a tag of 16 bytes to the ciphertext.
    expect(Buffer.alloc(PUSH_PLAINTEXT_MAX_BYTES + 16).toString('base64url').length).toBeLessThanOrEqual(PUSH_CIPHERTEXT_MAX_CHARS);
});
