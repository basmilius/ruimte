import { describe, expect, test } from 'bun:test';
import { createScrubber } from '@ruimte/telemetry';
import { failedChunk } from './chunks';
import { CLIENT_TAGS } from './events';

const APP = 'app://ruimte';

function chunkOf(message: string): string | null {
    return failedChunk(new TypeError(message), APP);
}

describe('failedChunk', () => {
    test('names the chunk of the build without its hash', () => {
        expect(chunkOf('Failed to fetch dynamically imported module: app://ruimte/assets/use-database-resources-BFWL3iav.js')).toBe(
            'use-database-resources.js'
        );
        expect(chunkOf('Failed to fetch dynamically imported module: app://ruimte/assets/DiagramView-DC-KSUi6.js')).toBe('DiagramView.js');
        expect(chunkOf('Unable to preload CSS for /assets/400-C_ztLojT.css')).toBe('400.css');
    });

    test('says nothing of a file outside the build or of another error', () => {
        expect(chunkOf('Failed to fetch dynamically imported module: app://ruimte/__extensions/acme/assets/secret-BFWL3iav.js')).toBeNull();
        expect(chunkOf('Failed to fetch dynamically imported module: https://intranet.example/assets/secret-BFWL3iav.js')).toBeNull();
        expect(chunkOf('Could not read /assets/notes.js')).toBeNull();
        expect(failedChunk('Failed to fetch', APP)).toBeNull();
    });

    test('the name and the update go through the scrubber', () => {
        const tags = { chunk: 'pierre-light-protanopia-deuteranopia.js', update: 'ready' };

        expect(createScrubber({ tags: CLIENT_TAGS }).scrubEvent({ tags })?.tags).toEqual(tags);
    });
});
