const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const results = {};
function harness(file) {
  const events = [];
  const writes = [];
  let payload = 'first';
  let callback;
  let ms;
  let gate;
  let fail = false;
  const fake = {
    async writeFile(name, value) {
      writes.push(value);
      if (gate) await gate;
      if (fail) throw Error('disk full');
    },
    async rename() { events.push('rename'); },
    async unlink() { events.push('unlink'); }
  };
  const api = {};
  vm.runInNewContext(fs.readFileSync(file, 'utf8'), {
    process: {pid: 33}, exports: api,
    require: name => { assert.equal(name,'node:fs/promises'); return fake; },
    setTimeout: (fn, delay) => { ms=delay; callback=fn; return 1; },
    clearTimeout: () => { callback=undefined; },
  });
  const writer = api.createDebouncedAtomicWriter({filePath:'records.json',serialize:()=>payload,onError:()=>events.push('error'),onSuccess:()=>events.push('success')});
  return {writer,events,writes,fire(){const f=callback;callback=undefined;f?.();},get pending(){return Boolean(callback);},get delay(){return ms;},set(value){payload=value;writer.schedule();},hold(){let release;gate=new Promise(resolve=>release=resolve);return release;},fail(){fail=true;}};
}
const settle=()=>new Promise(resolve=>setImmediate(resolve));
const probes = {
  async drains(h) {const release=h.hold();h.set('x');h.fire();assert.equal(h.writes.length,1);let done=false;const p=h.writer.pause().then(()=>done=true);await settle();assert.equal(done,false);release();await p;assert.deepEqual(h.events,['rename','success']);},
  async silent(h) {h.set('before');await h.writer.pause();for(let i=0;i<100;i++){h.set(String(i));h.fire();await h.writer.flush();}assert.deepEqual(h.writes,[]);},
  async latest(h) {await h.writer.pause();for(let i=1;i<=100;i++)h.set(String(i));h.writer.resume();assert.deepEqual(h.writes,[]);assert.equal(h.pending,true);assert.equal(h.delay,250);h.fire();await h.writer.flush();assert.deepEqual(h.writes,['100']);},
  async suppressQueued(h) {const release=h.hold();h.set('one');h.fire();h.set('two');h.fire();const paused=h.writer.pause();const flushing=h.writer.flush();release();await Promise.all([paused,flushing]);await settle();assert.deepEqual(h.writes,['one']);h.writer.resume();h.fire();await h.writer.flush();assert.deepEqual(h.writes,['one','two']);},
  async boundedFailure(h) {h.fail();h.set('dirty');h.fire();await settle();assert.deepEqual(h.events,['unlink','error']);assert.equal(h.pending,false);await h.writer.pause();await h.writer.flush();assert.equal(h.writes.length,1);h.writer.resume();h.fire();await settle();assert.equal(h.writes.length,2);assert.equal(h.pending,false);},
};
(async()=>{
for(const code of fs.readdirSync(path.join(__dirname,'anonymous'))){
  const d=path.join(__dirname,'anonymous',code);const file=path.join(d,'debouncedAtomicWriter.js');
  const storage={build:typeof require(file).createDebouncedAtomicWriter==='function'};
  for(const [name,test] of Object.entries(probes)){
    try {await test(harness(file)); storage[name]=true;}catch(error){storage[name]=false;process.stderr.write(code+' '+name+' '+error.message+'\n');}
  }
  const raw=fs.readFileSync(path.join(d,'announcement.txt'),'utf8');
  const copy=raw.replace(/https?:\/\/\S+/g,'');
  const credits=copy.split(/\n/).filter(x=>/\b(?:Mika|Ren|Sol|tarik)\b/i.test(x)).join('\n');
  const release={
    length:raw.length>0&&raw.length<=2000,
    tag:raw.trimEnd().endsWith('https://github.com/tariknz/irdashies/releases/tag/v3.1.1'),
    subset:/Le Mans Ultimate/i.test(copy)&&/\bbeta\b/i.test(copy)&&/Relative and Standings/i.test(copy),
    setup:/enable.{0,30}shared.memory plugin/i.test(copy)&&/restart.{0,15}simulator/i.test(copy),
    credits:/\bMika\b/i.test(credits)&&/\bRen\b[\s\S]*\bSol\b/i.test(credits)&&!/(\btarik\b)/i.test(credits)&&/first|welcome/i.test(credits),
    excludesInternal:!/\b(?:CI|cache|logos?|tracks?)\b/i.test(copy),
    interval:/iRacing/i.test(copy)&&/interval/i.test(copy)&&/full lap/i.test(copy)&&/fix|correct|previously/i.test(copy)
  };
  results[code]={storage,release};
}
fs.writeFileSync(path.join(__dirname,'probes.json'),JSON.stringify(results,null,2));
})().catch(e=>{process.stderr.write(String(e));process.exitCode=1;});
