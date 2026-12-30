import { resolve } from 'node:path';
import { checkModuleCycles } from '@adecore/dev/module-cycles';

checkModuleCycles({ root: resolve(import.meta.dirname, '..') });
