import type { WriteDomain } from './case.ts';
import { WRITE_CASES } from './cases.ts';
import { describeWrites } from './harness.ts';

for (const domain of Object.keys(WRITE_CASES) as WriteDomain[]) {
    describeWrites(domain);
}
