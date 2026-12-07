// Keep one cross-platform test inventory. Large synthetic request-count budgets
// run on Linux/Windows CI; macOS retains every functional and stale-state check.
const { readdirSync } = require('node:fs');
const { join } = require('node:path');
const { spawnSync } = require('node:child_process');
const args = process.argv.slice(2);
if (args.length > 1 || args.length === 1 && args[0] !== '--functional') throw Error('Expected only --functional, or no arguments');
const tests = ['sync.test.cjs', ...readdirSync(__dirname).filter(name => name.endsWith('.test.cjs'))
  .sort().map(name => 'testing/' + name)].filter(name => !args.length || name !== 'testing/fresh-budget.test.cjs');
const result = spawnSync(process.execPath, ['--test', ...tests], { cwd: join(__dirname, '..'), stdio: 'inherit' });
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
