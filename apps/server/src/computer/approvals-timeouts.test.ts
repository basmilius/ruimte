import { expect, test } from 'bun:test';
import { MCP_REQUEST_TIMEOUT_S } from '../ruimte-mcp.ts';
import { APPROVAL_WAIT_MS, CALL_BUDGET_MS, CARD_MS, MAX_HOLD_MS } from './approvals.ts';

test('the waits of a computer use call fit inside the budget of one call and what the server gives it, and a card outlasts them', () => {
    expect(MAX_HOLD_MS).toBeLessThan(CALL_BUDGET_MS);
    expect(MAX_HOLD_MS).toBeGreaterThan(APPROVAL_WAIT_MS);
    expect(MCP_REQUEST_TIMEOUT_S * 1000).toBeGreaterThanOrEqual(2 * MAX_HOLD_MS);
    // An answer after the call gave up still finds the card.
    expect(CARD_MS).toBeGreaterThan(MAX_HOLD_MS);
});
