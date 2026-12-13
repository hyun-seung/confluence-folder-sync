const {performance} = require('node:perf_hooks');

function scenarioTiming(log = console.log, now = () => performance.now()) {
  let active;
  const finish = outcome => {
    if (!active) return;
    log('Scenario timing: ' + JSON.stringify({stage:active.stage,outcome,milliseconds:Math.max(0,Math.round(now()-active.started))}));
    active = undefined;
  };
  return { stage(name) {
    if (typeof name !== 'string' || !/^[a-zA-Z0-9:-]{1,100}$/.test(name)) throw Error('Invalid synthetic scenario label');
    finish('completed'); active = {stage:name,started:now()};
    log('Scenario start: ' + name);
  }, finish };
}
module.exports = {scenarioTiming};
