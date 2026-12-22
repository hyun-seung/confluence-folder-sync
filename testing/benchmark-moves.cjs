// Compare a built plugin with an earlier main.js using the same in-memory Vault and cloud.
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {fixture, own} = require('./local-paths-fixture.cjs');

async function measure() {
  const runtime = readFileSync(process.argv[2] ?? 'main.js', 'utf8');
  let conversions = 0;
  const lib = new Function('require', 'module', 'convert', runtime +
    '\nfromStorage = convert;\nreturn {prepareSyncRecovery,applySyncRecovery,publicationTarget};')(
    () => ({Plugin:class{},PluginSettingTab:class{},Modal:class{},Notice:class{}}),
    {exports:{}}, body => { conversions++; return body.replace(/<[^>]+>/g, '') + '\n'; });
  const f = fixture(), count = 16, delayMs = 5;
  f.config.verifySyncRecoveryPersistence = async expected => {
    assert.deepEqual(f.disk.profiles[lib.publicationTarget(f.config)], expected);
    return true;
  };
  for (let i=0; i<count; i++) {
    const id = String(201+i);
    await own(f, 'Docs/Old '+i+'.md', id);
    const page = f.client.records.get(id);
    page.title = 'New '+i;
    page.version.number++;
  }
  const attachments = f.client.attachments;
  let calls = 0, active = 0, peak = 0;
  f.client.attachments = async (...args) => {
    calls++;
    peak = Math.max(peak, ++active);
    try {
      await new Promise(resolve => setTimeout(resolve, delayMs));
      return await attachments(...args);
    } finally { active--; }
  };
  const start = performance.now();
  const review = await lib.prepareSyncRecovery(f.app, f.client, f.profile);
  const result = await lib.applySyncRecovery(f.app, f.client, f.profile, f.save, review, review.rows.map(row => row.key));
  const elapsedMs = Math.round(performance.now() - start);
  assert.equal(result.verified, true);
  assert.equal(result.moved, count);
  assert.deepEqual(f.client.stats, {creates:0, updates:0, uploads:0});
  for (let i=0; i<count; i++) {
    assert.equal(f.profile.pages['file:Docs/New '+i+'.md'].id, String(201+i));
    assert.equal(f.bodies.get('Docs/New '+i+'.md'), 'Base\n');
    assert.equal(f.bodies.has('Docs/Old '+i+'.md'), false);
  }
  console.log(JSON.stringify({count, delayMs, calls, peak, conversions, elapsedMs}));
}
measure().catch(error => { console.error(error); process.exitCode = 1; });
