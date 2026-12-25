import { describe, expect, test } from 'bun:test';
import { certificateQuestion, GuestCertificates, type UntrustedCertificate } from './guest-certificates';

const OWN: UntrustedCertificate = { url: 'https://localhost:5173/app', fingerprint: 'sha256/wkjCs3ZViJDGR45Se0Fpp4yUpvBZDBA5ElnCtdu0Tok=' };
const OTHER_FINGERPRINT = 'sha256/AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=';

function setup(confirm: () => Promise<boolean> = async () => true) {
    const guest = {};
    const asked: string[] = [];

    const certificates = new GuestCertificates<object>((_guest, certificate) => {
        asked.push(certificate.url);

        return confirm();
    });

    return { guest, asked, certificates };
}

describe('a local server with a certificate of its own', () => {
    test('loads only after the person accepted it, in every page', async () => {
        const { guest, asked, certificates } = setup();
        expect(certificates.trusts(guest, OWN, true)).toBe(false);
        expect(asked).toEqual([]);

        expect(await certificates.accept(guest)).toBe(true);
        expect(asked).toEqual([OWN.url]);
        expect(certificates.trusts(guest, OWN, true)).toBe(true);
        expect(certificates.trusts({}, { ...OWN, url: 'wss://localhost:5173/hmr' }, false)).toBe(true);
    });

    test('is accepted for that host, port and certificate alone', async () => {
        const { guest, certificates } = setup();
        certificates.trusts(guest, OWN, true);
        await certificates.accept(guest);

        expect(certificates.trusts(guest, { ...OWN, url: 'https://localhost:5174/' }, true)).toBe(false);
        expect(certificates.trusts(guest, { ...OWN, url: 'https://127.0.0.1:5173/' }, true)).toBe(false);
        expect(certificates.trusts(guest, { ...OWN, fingerprint: OTHER_FINGERPRINT }, true)).toBe(false);
    });

    test('stays refused when the person says no', async () => {
        const { guest, certificates } = setup(async () => false);
        certificates.trusts(guest, OWN, true);

        expect(await certificates.accept(guest)).toBe(false);
        expect(certificates.trusts(guest, OWN, true)).toBe(false);
    });

    test('asks nothing for a public site, a part of a page or a page the guest left', async () => {
        const { guest, asked, certificates } = setup();
        certificates.trusts(guest, { ...OWN, url: 'https://example.com/' }, true);
        expect(await certificates.accept(guest)).toBe(false);

        certificates.trusts(guest, OWN, false);
        expect(await certificates.accept(guest)).toBe(false);

        certificates.trusts(guest, OWN, true);
        certificates.left(guest);
        expect(await certificates.accept(guest)).toBe(false);
        expect(asked).toEqual([]);
    });

    test('never asks a second question over an open one', async () => {
        const answers: ((accepted: boolean) => void)[] = [];
        const { guest, asked, certificates } = setup(() => new Promise((resolve) => answers.push(resolve)));
        certificates.trusts(guest, OWN, true);
        const first = certificates.accept(guest);
        expect(await certificates.accept(guest)).toBe(false);

        answers[0]!(true);
        expect(await first).toBe(true);
        expect(asked).toHaveLength(1);
    });
});

test('the question names the server and the fingerprint, and Enter opens nothing', () => {
    const question = certificateQuestion('en-US', OWN);
    expect(question).toMatchObject({ buttons: ['Open', 'Cancel'], defaultId: 1, cancelId: 1, message: 'Open localhost:5173 with this certificate?' });
    expect(question.detail).toEndWith('C2:48:C2:B3:76:55:88:90:C6:47:8E:52:7B:41:69:A7:8C:94:A6:F0:59:0C:10:39:12:59:C2:B5:DB:B4:4E:89');
    expect(certificateQuestion('nl', OWN).message).toBe('localhost:5173 openen met dit certificaat?');
});
