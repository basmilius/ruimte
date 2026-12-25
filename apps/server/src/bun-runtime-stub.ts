/* What `ruimte-bun` holds: it is the `bun` CLI while `BUN_BE_BUN=1` is set, and says so when it is not. */
console.error('This runs the language servers and extensions of Ruimte. Set BUN_BE_BUN=1 to use it as `bun`.');
process.exit(1);
