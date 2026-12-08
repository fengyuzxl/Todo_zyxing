const {test,before,after}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {randomBytes,createHash}=require('node:crypto');
const {spawn}=require('node:child_process');
const net=require('node:net');
const core=require('../app/task-core.js');
const cloud=require('../app/cloud-sync.js');
const root=fs.mkdtempSync(path.join(os.tmpdir(),'shiyan-cloud-test-'));
const token=randomBytes(32).toString('hex');
let server,url;
before(async()=>{
  fs.mkdirSync(path.join(root,'public'));fs.mkdirSync(path.join(root,'public/.shiyan-private'));
  fs.copyFileSync(path.join(__dirname,'../cloud/sync.php'),path.join(root,'public/sync.php'));
  fs.writeFileSync(path.join(root,'public/.shiyan-private/config.php'),"<?php return ['"+createHash('sha256').update(token).digest('hex')+"'=>'verification'];");
  const probe=net.createServer();await new Promise(r=>probe.listen(0,'127.0.0.1',r));const port=probe.address().port;await new Promise(r=>probe.close(r));
  url='http://127.0.0.1:'+port+'/sync.php';
  server=spawn(process.env.PHP_CLI||'php',['-S','127.0.0.1:'+port,'-t',path.join(root,'public')],{stdio:['ignore','ignore','pipe']});
  await new Promise((resolve,reject)=>{server.once('error',reject);server.stderr.once('data',resolve);});
});
after(async()=>{if(server?.pid){const done=new Promise(r=>server.once('exit',r));server.kill();await done;}fs.rmSync(root,{recursive:true,force:true});});
async function post(payload,key=token){
  const res=await fetch(url,{method:'POST',headers:{'X-Shiyan-Key':key,'Content-Type':'application/json'},body:JSON.stringify(payload)});
  if(res.status===409)return {retry:true};assert.equal(res.status,200);return res.json();
}
function device(){
  let state=core.empty(),base=cloud.blank();
  return {state:()=>state,act:action=>core.apply(state,action,Date.now()),sync:()=>cloud.exchange({
    read:()=>({base,current:structuredClone({tasks:state.tasks,lists:state.lists})}),request:post,
    validate:data=>core.validateState({...state,...data}),
    accept:(next,ack)=>{state=core.validateState({...state,...next});base=ack;}
  })};
}
test('real PHP endpoint, private access, offline edits, concurrent completions and retry',async()=>{
  assert.equal((await fetch(url,{method:'POST',body:'{}'})).status,401);
  const a=device(),b=device();
  a.act({type:'add',task:{title:'测试：喝水',due:core.localDay(),repeat:'daily'}});
  await a.sync();await b.sync();
  const id=a.state().tasks[0].id;assert.equal(b.state().tasks[0].id,id);
  a.act({type:'complete',id});b.act({type:'complete',id});
  await Promise.all([a.sync(),b.sync()]);await a.sync();await b.sync();
  assert.deepEqual(a.state().tasks,b.state().tasks);assert.equal(a.state().tasks.filter(t=>!t.doneAt).length,1);
  a.act({type:'add',task:{title:'测试：电脑离线'}});b.act({type:'add',task:{title:'测试：手机离线'}});
  await Promise.all([a.sync(),b.sync()]);await a.sync();await b.sync();
  assert.deepEqual(a.state().tasks,b.state().tasks);assert.equal(a.state().tasks.length,4);
  const old=await post({op:'read'});await post({op:'write',revision:old.revision,data:old.data});
  assert.deepEqual(await post({op:'write',revision:old.revision,data:old.data}),{retry:true});
});

test('conflicting fields require explicit, still-current choices before writing',async()=>{
  const data=core.empty();
  core.apply(data,{type:'add',task:{title:'游泳',due:'2026-12-08'}},1000);
  const base={tasks:data.tasks,lists:[]}, local=structuredClone(base), remote=structuredClone(base);
  Object.assign(local.tasks[0],{due:'2026-12-09',notes:'手机备注',priority:'high'});
  Object.assign(remote.tasks[0],{due:'2026-12-10',notes:'云端备注'});
  let writes=0,accepted,conflicts;
  const exchange=choices=>cloud.exchange({
    choices,read:()=>({base,current:local}),
    request:async p=>{if(p.op==='read')return {data:remote,revision:1};writes++;return {revision:2};},
    validate:v=>core.validateState({...data,...v}),accept:v=>{accepted=v;}
  });
  await assert.rejects(exchange([]),e=>{conflicts=e.conflicts;return conflicts.length===2;});
  assert.equal(writes,0); assert.equal(accepted,undefined);
  const decisions=conflicts.map(c=>({...c,side:c.field==='due'?'remote':'local'}));
  remote.tasks[0].due='2026-12-11';
  let changed;
  await assert.rejects(exchange(decisions),e=>{changed=e.conflicts;return changed.length===1&&changed[0].field==='due';});
  assert.equal(writes,0);
  await exchange([...changed.map(c=>({...c,side:'remote'})),...decisions]);
  assert.equal(writes,1);
  assert.deepEqual([accepted.tasks[0].due,accepted.tasks[0].notes,accepted.tasks[0].priority],['2026-12-11','手机备注','high']);
  assert.throws(()=>cloud.merge(cloud.blank(),local,remote),e=>e.conflicts.some(c=>c.field==='due')&&!e.conflicts.some(c=>c.field==='record'));
  const goneA=structuredClone(base),goneB=structuredClone(base);
  goneA.tasks[0].deletedAt=3000;goneB.tasks[0].deletedAt=4000;
  assert.equal(cloud.merge(base,goneA,goneB).tasks[0].deletedAt,3000);
  assert.throws(()=>cloud.merge(base,cloud.blank(),remote),e=>e.conflicts[0].field==='record');
});
