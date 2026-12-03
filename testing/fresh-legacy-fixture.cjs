const {freshFixture,remote,lib}=require('./fresh-folder-fixture.cjs');
const serialized=require('./data/fresh-0271.json');
function reload(name='complete') {
 const snapshot=structuredClone(serialized.states[name]),f=freshFixture();
 for(const k of Object.keys(f.data))delete f.data[k];Object.assign(f.data,lib.loadPluginData(snapshot.data));
 f.dirs.clear();snapshot.dirs.forEach(p=>f.dirs.add(p));f.bodies.clear();snapshot.bodies.forEach(([p,t])=>f.bodies.set(p,t));
 remote(f,'502','folder','Sub');remote(f,'501','page','Page','502');f.syncDisk();f.plugin.confirmedFreshData=structuredClone(f.disk);f.plugin.freshBaseConfirmed=true;f.rebind();return f;
}
module.exports={reload};
