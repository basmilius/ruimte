import { isLocalNetworkUrl } from '@ruimte/contracts';
import { isDutch } from './is-dutch';

/* A certificate this computer does not trust, and the address that showed it. */
export interface UntrustedCertificate {
    readonly url: string;

    /* As Electron writes it: `sha256/` and the digest in base64. */
    readonly fingerprint: string;
}

function keyOf(certificate: UntrustedCertificate): string {
    return `${URL.parse(certificate.url)?.host} ${certificate.fingerprint}`;
}

/*
 * The certificates a person accepted for a server on this computer or its network. An exception is for one
 * host, port and certificate, and is gone when the app quits, since it is kept only here.
 */
export class GuestCertificates<Guest extends object> {
    private readonly accepted = new Set<string>();
    private readonly refused = new WeakMap<Guest, UntrustedCertificate>();
    private readonly asking = new WeakSet<Guest>();
    private readonly confirm: (guest: Guest, certificate: UntrustedCertificate) => Promise<boolean>;

    constructor(confirm: (guest: Guest, certificate: UntrustedCertificate) => Promise<boolean>) {
        this.confirm = confirm;
    }

    /* Whether to load it. A page that did not load because of it is what a person may accept next. */
    trusts(guest: Guest, certificate: UntrustedCertificate, isMainFrame: boolean): boolean {
        if (this.accepted.has(keyOf(certificate))) {
            return true;
        }

        if (isMainFrame && isLocalNetworkUrl(certificate.url)) {
            this.refused.set(guest, certificate);
        }

        return false;
    }

    /* The guest goes to another page, so the certificate it last met is no longer in front of the person. */
    left(guest: Guest): void {
        this.refused.delete(guest);
    }

    /* Whether the person accepted the certificate that kept the guest's page from loading. */
    async accept(guest: Guest): Promise<boolean> {
        const certificate = this.refused.get(guest);

        if (certificate === undefined || this.asking.has(guest)) {
            return false;
        }

        this.asking.add(guest);

        try {
            if (!(await this.confirm(guest, certificate))) {
                return false;
            }
        } finally {
            this.asking.delete(guest);
        }

        this.accepted.add(keyOf(certificate));

        return true;
    }
}

interface CertificateQuestion {
    type: 'warning';
    /* The first button is the yes. */
    buttons: string[];
    defaultId: number;
    cancelId: number;
    message: string;
    detail: string;
}

/* The way `openssl x509 -fingerprint -sha256` and a browser's certificate window write it. */
function readableFingerprint(fingerprint: string): string {
    return (
        Buffer.from(fingerprint.replace(/^sha256\//, ''), 'base64')
            .toString('hex')
            .toUpperCase()
            .match(/../g)
            ?.join(':') ?? ''
    );
}

export function certificateQuestion(language: string | undefined, certificate: UntrustedCertificate): CertificateQuestion {
    const dutch = isDutch(language);
    const host = URL.parse(certificate.url)?.host ?? '';
    const fingerprint = readableFingerprint(certificate.fingerprint);

    return {
        type: 'warning',
        buttons: dutch ? ['Openen', 'Annuleren'] : ['Open', 'Cancel'],
        defaultId: 1,
        cancelId: 1,
        message: dutch ? `${host} openen met dit certificaat?` : `Open ${host} with this certificate?`,
        detail: dutch
            ? `Deze computer vertrouwt het certificaat niet. Ga alleen verder als deze server van jou is. Ruimte accepteert dit certificaat voor ${host} tot je Ruimte afsluit.\n\nSHA-256-vingerafdruk:\n${fingerprint}`
            : `This computer does not trust the certificate. Continue only if this is your own server. Ruimte accepts this certificate for ${host} until you quit Ruimte.\n\nSHA-256 fingerprint:\n${fingerprint}`
    };
}
