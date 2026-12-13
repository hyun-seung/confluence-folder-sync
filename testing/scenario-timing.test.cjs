const {test} = require('node:test'), assert = require('node:assert/strict');
const {scenarioTiming} = require('./scenario-timing.cjs');
test('scenario boundaries retain the last active stage and duration on timeout',()=>{
  let now=0;const lines=[],timing=scenarioTiming(line=>lines.push(line),()=>now);
  timing.stage('ui-en-1280');now=20;timing.stage('roundtrip');now=360020;timing.finish('failed');timing.finish('failed');
  assert.deepEqual(lines,['Scenario start: ui-en-1280','Scenario timing: {"stage":"ui-en-1280","outcome":"completed","milliseconds":20}',
    'Scenario start: roundtrip','Scenario timing: {"stage":"roundtrip","outcome":"failed","milliseconds":360000}']);
  assert.throws(()=>timing.stage('https://private.example/path'));
});
