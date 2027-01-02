import { z } from 'zod';

/*
 * Zod writes a parser per object schema with `new Function`, which pays off under a JIT. The daemon is
 * compiled ahead of time and has none, so that parser would be interpreted, slower than zod's own code.
 */
if (process.env.RUIMTE_AOT === '1') {
    z.config({ jitless: true });
}
