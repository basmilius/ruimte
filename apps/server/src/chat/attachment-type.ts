import { CHAT_IMAGE_EXTENSIONS, CHAT_MODEL_MAX_BYTES } from '@ruimte/contracts';
import { imageType, VISUAL_IMAGE_BYTES } from '../agent-files/visual-images.ts';
import { SNIFF_HEAD_BYTES, sniffMime } from '../disk/sniff.ts';

/*
 * What an agent may attach to its chat, read off the bytes and never the name. The daemon checks
 * every file it reads for an agent here, whoever named the path.
 */

export const AGENT_MODEL_TYPES: Readonly<Record<string, string>> = {
    'model/gltf-binary': 'glb',
    'model/vnd.usdz+zip': 'usdz',
    'model/stl': 'stl'
};

export const AGENT_ATTACHMENT_TYPES: Readonly<Record<string, string>> = { ...CHAT_IMAGE_EXTENSIONS, ...AGENT_MODEL_TYPES };

export const AGENT_IMAGE_BYTES = VISUAL_IMAGE_BYTES;

export const AGENT_MODEL_BYTES = CHAT_MODEL_MAX_BYTES;

type AgentAttachmentKind = 'image' | 'model';

interface AgentAttachmentType {
    readonly kind: AgentAttachmentKind;
    readonly mime: string;
}

/* The kind and type of bytes an agent may attach, or null for anything else, an SVG or a zip among them. */
export function agentAttachmentType(bytes: Uint8Array): AgentAttachmentType | null {
    const image = imageType(bytes);
    if (image !== null) {
        return Object.hasOwn(CHAT_IMAGE_EXTENSIONS, image) ? { kind: 'image', mime: image } : null;
    }
    const sniffed = sniffMime(bytes.subarray(0, SNIFF_HEAD_BYTES), bytes.length);
    return sniffed !== null && AGENT_MODEL_TYPES[sniffed] !== undefined ? { kind: 'model', mime: sniffed } : null;
}

export function agentAttachmentBytes(kind: AgentAttachmentKind): number {
    return kind === 'image' ? AGENT_IMAGE_BYTES : AGENT_MODEL_BYTES;
}
