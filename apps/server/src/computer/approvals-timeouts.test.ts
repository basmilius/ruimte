import { expect, test } from 'bun:test';
import { MCP_REQUEST_TIMEOUT_S } from '../ruimte-mcp.ts';
import { APPROVAL_WAIT_MS, CARD_MS, MAX_HOLD_MS } from './approvals.ts';

// What some agent CLIs give a shell command: ten seconds unless the model asked for more, two minutes at most by default.
const SHELL_COMMAND_FLOOR_MS = 10_000;
const SHELL_COMMAND_CEILING_MS = 120_000;

test('the waits of a computer use call fit inside what a CLI gives a shell command and the server a tool call, and a card outlasts them', () => {
    expect(APPROVAL_WAIT_MS).toBeLessThan(SHELL_COMMAND_FLOOR_MS);
    expect(MAX_HOLD_MS).toBeLessThan(SHELL_COMMAND_CEILING_MS);
    expect(MAX_HOLD_MS).toBeGreaterThan(APPROVAL_WAIT_MS);
    expect(MCP_REQUEST_TIMEOUT_S * 1000).toBeGreaterThanOrEqual(2 * MAX_HOLD_MS);
    // An answer after the call gave up still finds the card.
    expect(CARD_MS).toBeGreaterThan(MAX_HOLD_MS);
});
