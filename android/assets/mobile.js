'use strict';
const $=id=>document.getElementById(id);
const boot=JSON.parse(Native.load());
const validate=data=>TaskCore.validateState({...TaskCore.empty(),tasks:data.tasks,lists:data.lists});
let state=validate(boot.data||boot), base=boot.base||ShiyanSync.blank(), key=boot.key||'', last=boot.last||0;
const isPaired=value=>typeof value==='string' && /^a1:[a-f0-9]{64}$/.test(value);
if(!isPaired(key)){key='';last=0;base=ShiyanSync.blank();}
let username=boot.username||'', firstAccount=boot.firstAccount||'', accountBusy=false, accountPromise;
let theme=boot.theme||'系统', selectedList=null;
let view='today', editing=null, busy=false, pending=null, timer, error='', noticeTimer;
let syncRoom='',syncQueued=false;
let sessionExpired=false, accountError='';
const watchRoom=ShiyanHosted.watch(()=>{if(busy)syncQueued=true;else schedule();});
document.addEventListener('visibilitychange',()=>watchRoom(document.hidden?'':syncRoom));
window.addEventListener('online',()=>schedule());
function data(){return {tasks:state.tasks,lists:state.lists};}
function persist(next=state,ack=base,secret=key,stamp=last){
  if(!Native.save(JSON.stringify({data:{tasks:next.tasks,lists:next.lists},base:ack,key:secret,last:stamp,theme,username,firstAccount})))throw Error('设备存储失败，请检查剩余空间');
  state=next;base=ack;key=secret;last=stamp;Native.refreshReminders();
}
function notice(text,undo){
  const box=$('notice');box.textContent=text;
  if(undo){const b=element('button','撤销');b.onclick=()=>{try{undo();box.textContent='';}catch(e){notice(e.message);}};box.append(b);}
  clearTimeout(noticeTimer);noticeTimer=setTimeout(()=>box.textContent='',undo?6500:3500);
}
function act(action){
  const next=JSON.parse(JSON.stringify(state)); TaskCore.apply(next,action,Date.now());persist(validate(next));render();schedule();
}
function element(tag,text,cls){const node=document.createElement(tag);node.textContent=text;if(cls)node.className=cls;return node;}
function render(){
  const conflictButton=$('review-conflict');
  conflictButton.hidden=!conflicts.length;
  if(conflicts.length)conflictButton.textContent='「'+conflicts[0].label+'」的'+conflicts[0].fieldLabel+'有差异 · 查看';
  $('home-views').hidden=view!=='today';
  if(view==='today')updateHomeCards();
  $('empty-trash').hidden=view!=='trash'||!state.tasks.some(t=>t.deletedAt);
  const today=TaskCore.localDay(),midnight=new Date(today+'T00:00:00').getTime(),byId=new Map(state.tasks.map(t=>[t.id,t]));
  const groups=new Map();
  let finishedToday=0, remainingToday=0;
  const query=$('search').value.trim().toLocaleLowerCase();
  for(const t of state.tasks){
    const daily=t.repeat==='daily' && !(byId.get(t.generatedFrom)?.doneAt>=midnight);
    const current=(t.due && t.due<=today)||daily;
    if(!t.deletedAt && t.doneAt>=midnight)finishedToday++;
    if(!t.deletedAt && !t.doneAt && current)remainingToday++;
    if((view==='trash')!==Boolean(t.deletedAt))continue;
    if(view!=='trash' && view!=='calendar' && (view==='done')!==Boolean(t.doneAt))continue;
    if(view==='today'&&!current)continue;
    if(view==='list'&&t.listId!==selectedList)continue;
    if(view==='calendar' && t.due!==$('calendar-day').value)continue;
    if(query && !(t.title+' '+t.notes).toLocaleLowerCase().includes(query))continue;
    const label=view==='trash'?'回收站':t.doneAt?'已完成':t.pinnedAt?'已置顶':daily||t.due===today?'今天到期':!t.due?'未安排日期':t.due<today?'已逾期':'之后';
    if(!groups.has(label))groups.set(label,[]);groups.get(label).push(t);
  }
  const percent=finishedToday+remainingToday?Math.round(finishedToday*100/(finishedToday+remainingToday)):0;
  $('arc').setAttribute('stroke-dasharray',percent+' 100');$('pct').textContent=percent+'%';
  $('progress').setAttribute('aria-label','今日已完成 '+finishedToday+' 项，剩余 '+remainingToday+' 项');
  $('focus').hidden=view!=='today';
  $('companions').hidden=view!=='today';
  $('focus-count').textContent='已完成 '+finishedToday+' 项 · 剩余 '+remainingToday+' 项';
  $('summary').hidden=view==='today';
  $('calendar-day').hidden=view!=='calendar';
  $('date').textContent=new Intl.DateTimeFormat('zh-CN',{month:'long',day:'numeric',weekday:'long'}).format(new Date());
  $('heading').textContent={today:'今天',all:'全部待办',done:'已完成',calendar:'按日期查看',trash:'回收站',review:'七日复盘',list:state.lists.find(l=>l.id===selectedList)?.name||'清单'}[view];
  const count=[...groups.values()].reduce((n,g)=>n+g.length,0);
  $('summary').textContent=view==='done'?count+' 项已完成':count+' 项待办';
  document.querySelectorAll('[data-view]').forEach(n=>n.setAttribute('aria-current',n.dataset.view===view?'page':'false'));
  const parent=$('rows');parent.replaceChildren();
  if(!count){
    const empty=element('div','','empty');
    const sheet=element('i','','empty-sheet');sheet.setAttribute('aria-hidden','true');
    const message=query?'没有找到匹配的待办':view==='trash'?'回收站是空的':view==='calendar'?'这一天没有安排任务':view==='done'?'完成的任务会出现在这里':view==='today'?(finishedToday?'今天的待办都完成了':'今天还没有待办'):'这里还没有待办';
    empty.append(sheet,element('p',message));
    if(!query && (view==='today'||view==='all')){
      const add=element('button','添加待办','empty-add');add.onclick=()=>edit(null);empty.append(add);
    }
    parent.append(empty);
  }
  for(const title of ['已置顶','已逾期','今天到期','之后','未安排日期','已完成','回收站']){
    if(!groups.has(title))continue;const section=element('section','');
    const heading=element('h2',title);heading.append(element('small',String(groups.get(title).length)));section.append(heading);
    const items=groups.get(title).sort((a,b)=>TaskCore.compareOrder(a,b)||(a.due||'').localeCompare(b.due||'')||a.createdAt-b.createdAt);
    for(const [index,t] of items.entries()){
      const row=element('div','','task'),toggle=element('button',t.doneAt?'✓':'','toggle');
      if(t.priority==='high')row.classList.add('important');
      toggle.setAttribute('aria-label',(t.doneAt?'撤销完成 ':'完成 ')+t.title);
      if(t.deletedAt){toggle.textContent='↶';toggle.setAttribute('aria-label','恢复 '+t.title);}
      toggle.onclick=()=>{try{act({type:t.deletedAt?'restore':t.doneAt?'undo':'complete',id:t.id});if(!t.doneAt&&!t.deletedAt)notice('已完成',()=>act({type:'undo',id:t.id}));}catch(e){notice(e.message);}};
      const copy=element('button','','copy');copy.append(element('span',t.title));
      const meta=[t.priority==='high'?'重要':'',t.repeat==='daily'?'每天重复':t.repeat==='weekly'?'每周重复':'',t.due&&t.due!==today?t.due:'',state.lists.find(l=>l.id===t.listId)?.name].filter(Boolean);
      if(meta.length)copy.append(element('small',meta.join(' · ')));copy.onclick=()=>t.deletedAt?notice('点左侧箭头恢复待办'):edit(t);
      row.append(toggle,copy);
      if(!t.doneAt&&!t.deletedAt){
        const actions=element('div','','task-order-actions');
        const add=(symbol,label,action)=>{
          const button=element('button',symbol);button.type='button';
          button.setAttribute('aria-label',label);
          button.onclick=()=>{try{act(action);}catch(e){notice(e.message);}};
          actions.append(button);
          return button;
        };
        add(t.pinnedAt?'★':'☆',t.pinnedAt?'取消置顶':'置顶',{type:'pin',id:t.id})
          .setAttribute('aria-pressed',String(Boolean(t.pinnedAt)));
        for(const [offset,label,symbol] of [[-1,'上移','↑'],[1,'下移','↓']]){
          if(items[index+offset]) add(symbol,label,TaskCore.moveAction(items,index,offset));
        }
        row.append(actions);
      }
      section.append(row);
    }
    parent.append(section);
  }
  $('month-grid').hidden=view!=='calendar';
  if(view==='calendar')drawMonth();
  if(view==='review')drawReview(parent);
  if($('views').open)updateSettings();
  if($('cloud').open)accountView();
  $('status').textContent=accountError|| (busy?'正在同步…':error||(key?(last?'上次同步 '+new Date(last).toLocaleString('zh-CN'):'等待首次同步'):'当前仅保存在本机'));
  $('sync-label').textContent=sessionExpired?'重新登录':busy?'同步中':error?'同步待重试':key?'已登录':'登录账号';
  $('sync-state').textContent=sessionExpired?'重新登录':!key?'登录同步':busy?'同步中':error?'同步重试':last?'已同步':'等待同步';
  $('sync-now').hidden=!key||sessionExpired;
  $('sync-now').disabled=busy||accountBusy;
}
function drawMonth(){
  const date=new Date($('calendar-day').value+'T12:00:00');if(Number.isNaN(+date))return;
  const month=date.getMonth(), first=new Date(date.getFullYear(),month,1), grid=$('month-grid');
  grid.replaceChildren();
  for(const name of ['一','二','三','四','五','六','日'])grid.append(element('small',name));
  for(let i=0;i<(first.getDay()+6)%7;i++)grid.append(element('span',''));
  const scheduled=new Set(state.tasks.filter(t=>!t.deletedAt&&t.due).map(t=>t.due));
  for(let d=1;d<=new Date(date.getFullYear(),month+1,0).getDate();d++){
    const iso=TaskCore.localDay(new Date(date.getFullYear(),month,d,12)),b=element('button',String(d));
    b.className=scheduled.has(iso)?'scheduled':'';b.setAttribute('aria-pressed',String(iso===$('calendar-day').value));
    b.setAttribute('aria-label',iso+(scheduled.has(iso)?' 有待办':''));
    if (window.practiceHistory?.(iso).length) {
      b.classList.add('practice-day');
      b.setAttribute('aria-label',b.getAttribute('aria-label')+' 有做题记录');
    }
    b.onclick=()=>{$('calendar-day').value=iso;render();};grid.append(b);
  }
  const records = window.practiceHistory?.($('calendar-day').value) || [];
  if(records.length){
    const panel=element('section','','practice-calendar');
    panel.append(element('strong','做题记录'));
    for(const record of records) panel.append(element('p',record.provider+' · '+record.title));
    grid.append(panel);
  }
}
window.addEventListener('practice-history-change',()=>{if(view==='calendar')drawMonth();});
function drawReview(parent){
  parent.replaceChildren();let total=0;const section=element('section','','review-chart');
  const counts=[];
  for(let i=6;i>=0;i--){const d=new Date();d.setDate(d.getDate()-i);const iso=TaskCore.localDay(d);
    const n=state.tasks.filter(t=>!t.deletedAt&&t.doneAt&&TaskCore.localDay(t.doneAt)===iso).length;
    counts.push([d,n]);total+=n;}
  const peak=Math.max(1,...counts.map(c=>c[1]));
  for(const [d,n] of counts){const col=element('div','','bar-col'),bar=element('i','');bar.style.height=(6+85*n/peak)+'px';
    col.append(element('strong',String(n)),bar,element('small',(d.getMonth()+1)+'/'+d.getDate()));section.append(col);}
  $('summary').textContent='近 7 天完成 '+total+' 项';parent.append(section);
}
function edit(task){
  editing=task?.id||null;$('editor-title').textContent=task?'编辑待办':'添加待办';
  $('name').value=task?.title||'';$('due').value=task?task.due||'':TaskCore.localDay();$('notes').value=task?.notes||'';
  const time=task?.reminder?new Date(task.reminder):null;
  $('reminder').value=time?new Date(time-time.getTimezoneOffset()*60000).toISOString().slice(0,16):'';
  $('priority').value=task?.priority||'normal';
  $('list-id').replaceChildren(new Option('无清单',''),...state.lists.map(l=>new Option(l.name,l.id)));
  $('list-id').value=task?.listId||'';$('trash-task').hidden=!task;
  $('repeat').value=task?.repeat||'none';$('form-error').textContent='';$('editor').showModal();
}
$('form').onsubmit=e=>{
  e.preventDefault();try{
    const old=state.tasks.find(t=>t.id===editing);
    const fields={...old,reminder:$('reminder').value?new Date($('reminder').value).getTime():null,priority:$('priority').value,listId:$('list-id').value||null,title:$('name').value,notes:$('notes').value,repeat:$('repeat').value,due:$('due').value||null};
    if(fields.repeat==='daily'&&!fields.due)fields.due=TaskCore.localDay();
    act({type:editing?'edit':'add',id:editing,task:fields});if(fields.reminder)Native.allowReminders();$('editor').close();
  }catch(err){$('form-error').textContent=err.message;}
};
function request(payload){return new Promise((resolve,reject)=>{pending={resolve,reject};Native.request(JSON.stringify(payload),key);});}
window.receiveSync=text=>{
  if(!pending)return;const job=pending;pending=null;
  try{const response=JSON.parse(text);if(response.error){
      if(response.sessionExpired)sessionExpired=true;
      throw Error(response.error);
    }
    if(response.room && key.startsWith('a1:')){syncRoom=response.room;if(!document.hidden)watchRoom(syncRoom);}
    job.resolve(response);}
  catch(e){job.reject(e);}
};
let syncFlight;
let conflicts=[], reviewing=false;
function sync(choices=[]){
  if(!key||accountBusy)return;
  if(!syncFlight)syncFlight=exchangeTasks(choices).finally(()=>{syncFlight=null;});
  return syncFlight;
}
async function exchangeTasks(choices){
  busy=true;error='';render();
  try{await ShiyanSync.exchange({choices,read:()=>({base,current:data()}),request,validate,
    accept:(next,ack)=>persist(validate(next),ack,key,Date.now())});conflicts=[];sessionExpired=false;}
  catch(e){error=e.message||'连接失败';conflicts=e.conflicts||[];}finally{busy=false;render();if(syncQueued){syncQueued=false;schedule();}}
}
function schedule(){clearTimeout(timer);if(key)timer=setTimeout(()=>{if(busy)syncQueued=true;else void sync();},250);}
function bindPullToRefresh(){
  const list=document.querySelector('main'), label=$('pull-label');
  const threshold=72;
  let start=null, distance=0, refreshing=false;
  function cancel(){
    start=null;distance=0;
    if(!refreshing)label.hidden=true;
  }
  async function refresh(){
    refreshing=true;
    label.textContent='正在同步…';label.hidden=false;
    label.style.transform='translate(-50%,8px)';
    try{
      if(accountBusy){notice('正在切换账号，请稍后再试');return;}
      if(!key||sessionExpired){openAccount();return;}
      await sync();
      if(sessionExpired){openAccount();return;}
      if(conflicts.length)await reviewConflicts();else notice(error||'已同步');
    }finally{refreshing=false;label.hidden=true;}
  }
  list.addEventListener('touchstart',event=>{
    cancel();
    if(refreshing||event.touches.length!==1||list.scrollTop>0||event.target.closest('input,textarea,select'))return;
    start={x:event.touches[0].clientX,y:event.touches[0].clientY};
  },{passive:true});
  list.addEventListener('touchmove',event=>{
    if(!start)return;
    if(event.touches.length!==1||list.scrollTop>0||!event.cancelable){cancel();return;}
    const dy=event.touches[0].clientY-start.y, dx=event.touches[0].clientX-start.x;
    if(!distance&&Math.max(Math.abs(dx),Math.abs(dy))<6)return;
    if(dy<=0||Math.abs(dx)>dy){cancel();return;}
    event.preventDefault();
    distance=dy;
    const offset=Math.min(dy,threshold)+Math.min(15,Math.max(0,dy-threshold)*0.18);
    label.style.transform='translate(-50%,'+(offset-30)+'px)';
    const message=!key||sessionExpired?(dy>=threshold?'松开登录':'下拉登录'):(dy>=threshold?'松开同步':'下拉同步');
    if(label.textContent!==message)label.textContent=message;
    label.hidden=false;
  },{passive:false});
  list.addEventListener('touchend',()=>{
    const ready=start&&distance>=threshold;
    cancel();if(ready)void refresh();
  },{passive:true});
  list.addEventListener('touchcancel',cancel,{passive:true});
  document.addEventListener('visibilitychange',()=>{if(document.hidden)cancel();});
}
async function reviewConflicts(){
  if(reviewing||!conflicts.length)return;
  reviewing=true;
  const owner=key;
  let decisions=[];
  try{
    while(conflicts.length&&key===owner){
      const choices=await ShiyanConflict.choose(conflicts,'这部手机');
      if(!choices||key!==owner)return;
      if(syncFlight)await syncFlight;
      if(key!==owner||accountBusy)return;
      decisions=choices.concat(decisions);
      await sync(decisions);
    }
    notice(error||'已同步');
  }finally{reviewing=false;}
}
$('review-conflict').onclick=reviewConflicts;
bindPullToRefresh();
function accountView(){
  $('account-form').hidden=!!key&&!sessionExpired;
  $('off').hidden=!username;
  $('account-hint').textContent=username?'当前账号 · '+username:'两端登录同一账号，待办自动更新。首次登录会合并手机上的待办。';
}
function openAccount(){
  if($('views').open)$('views').close();
  accountError='';
  if(username)$('account-name').value=username;
  if(!$('cloud').open)$('cloud').showModal();
  render();
}
$('settings').onclick=openAccount;
$('sync-state').onclick=openAccount;
$('sync-now').onclick=async()=>{
  if(busy||accountBusy||!key)return;
  await sync();
  if(conflicts.length){$('cloud').close();await reviewConflicts();}
};
window.accountReply=text=>{if(accountPromise){accountPromise(JSON.parse(text));accountPromise=null;}};
async function accountAction(action){
  if(accountBusy)return;
  accountBusy=true;accountError='';
  const controls=[...$('account-form').elements,$('off')];
  controls.forEach(n=>n.disabled=true);
  try{
    while(busy)await new Promise(r=>setTimeout(r,80));
    const name=$('account-name').value.trim().toLowerCase();
    if(action!=='logout'&&username&&name!==username)throw Error('请先退出当前账号');
    const reply=await new Promise(resolve=>{
      accountPromise=resolve;Native.account(action,name,$('account-password').value,key);
    });
    if(reply.error)throw Error(reply.error);
    const logout=action==='logout';
    if(!logout&&(!isPaired(reply.session)||reply.username!==name))throw Error('登录结果无效');
    const record=Native.selectAccount(logout?'':name,logout?'':reply.session);
    if(!record)throw Error('无法保存账号，请重试');
    const next=JSON.parse(record);
    syncRoom='';watchRoom('');clearTimeout(timer);selectedList=null;view='today';
    state=validate(next.data);key=next.key;username=next.username;firstAccount=next.firstAccount;
    last=next.last||0;base=next.base||ShiyanSync.blank();error='';conflicts=[];sessionExpired=false;
    $('account-password').value='';$('search').value='';Native.background(!!key);Native.refreshReminders();
    accountView();render();$('cloud').close();notice(logout?'已退出账号':'已登录，待办将自动同步');
  }catch(e){accountError=e.message;render();}
  finally{accountBusy=false;controls.forEach(n=>n.disabled=false);schedule();}
}
$('account-form').onsubmit=event=>{event.preventDefault();void accountAction(event.submitter?.value==='register'?'register':'login');};
$('off').onclick=()=>accountAction('logout');
$('search').oninput=render;
$('calendar-day').value=TaskCore.localDay();$('calendar-day').onchange=render;
const themes={
 '系统':[], '月白金':['#f8f5ef','#86601d'],'青墨':['#e7f0ed','#386360'],'玄夜金':['#202938','#f2ba68',1],
 '鸢尾潮':['#eae6fa','#59429b'],'潮汐夜':['#142c32','#74e3cf',1],'红绡':['#fbf1ee','#9d4552'],
 '梅酿':['#eee6ef','#75445e'],'夜绯':['#30232f','#f3a2b2',1],'朱柿苔':['#e8efd9','#86403e'],'暮紫霞':['#30243e','#d3b5ff',1]};
function applyTheme(){
  const [bg,accent,dark]=themes[theme]||[];
  const props=bg?{'--bg':bg,'--accent':accent,'--ink':dark?'#f3f1e9':'#262523','--muted':dark?'#c3c4bc':'#615e58','--line':dark?'#51605a':'#d7d1c9','--card':dark?'#282d30':'#fffdf9','--tint':dark?'#424744':'#e9e3dc'}:{};
  for(const k of ['--bg','--accent','--ink','--muted','--line','--card','--tint'])document.documentElement.style.removeProperty(k);
  for(const [k,v] of Object.entries(props))document.documentElement.style.setProperty(k,v);
  document.documentElement.style.colorScheme=bg?(dark?'dark':'light'):'';
  const page=getComputedStyle(document.documentElement).getPropertyValue('--bg').trim();
  Native.systemColors(page,page);
}
const opacityControl=$('widget-opacity');
opacityControl.onchange=event=>Native.setWidgetOpacity(Number(event.target.value));
function refreshWidgetOpacity(){
  opacityControl.hidden=typeof Native.widgetOpacity!=='function'||typeof Native.setWidgetOpacity!=='function';
  if(opacityControl.hidden)return;
  const saved=Number(Native.widgetOpacity());
  const opacity=saved===100||saved===0?saved:70;
  for(const input of opacityControl.querySelectorAll('input'))input.checked=Number(input.value)===opacity;
}
$('appearance').onclick=()=>{$('views').close();refreshWidgetOpacity();$('palette').replaceChildren();for(const [name,[bg,color]] of Object.entries(themes)){
  const b=element('button',name);if(bg){b.style.backgroundColor=bg;b.style.color=color;}b.setAttribute('aria-pressed',String(theme===name));b.onclick=()=>{theme=name;persist();applyTheme();$('themes').close();};$('palette').append(b);
} $('themes').showModal();};
function listOptions(){const box=$('list-options');box.replaceChildren();for(const l of state.lists){
 const b=element('button',l.name,'wide');b.onclick=()=>{selectedList=l.id;view='list';$('lists').close();render();};box.append(b);
}}
$('lists-open').onclick=()=>{listOptions();$('lists').showModal();};
$('create-list').onsubmit=e=>{e.preventDefault();try{act({type:'add-list',name:$('list-name').value});$('list-name').value='';listOptions();}catch(err){notice(err.message);}};
$('backup-out').onclick=()=>{$('views').close();Native.backup(true);};
$('backup-in').onclick=()=>{$('views').close();Native.backup(false);};
window.importTasks=text=>{
  try{
    const backup=TaskCore.validateState(JSON.parse(text.replace(/^\uFEFF/,'')));
    const joined={};for(const kind of ['lists','tasks']){
      const existing=new Set(state[kind].map(row=>row.id));
      joined[kind]=[...state[kind],...backup[kind].filter(row=>!existing.has(row.id))];
    }
    const next=validate(joined),n=next.tasks.length-state.tasks.length;
    persist(next);render();schedule();notice('已合并 '+n+' 项新任务');
  }catch(e){notice(e.message||'无法读取备份');}
};
applyTheme();
matchMedia('(prefers-color-scheme: dark)').addEventListener('change',applyTheme);
function updateHomeCards(){
  const today=new Date(), start=new Date(today);
  start.setHours(0,0,0,0);
  start.setDate(start.getDate()-6);
  const end=new Date(today);end.setHours(24,0,0,0);
  const completed=state.tasks.filter(task=>!task.deletedAt&&task.doneAt>=start.getTime()&&task.doneAt<end.getTime()).length;
  $('browse-date').textContent=new Intl.DateTimeFormat('zh-CN',{month:'long',day:'numeric'}).format(today);
  $('browse-lists').textContent=state.lists.length+' 个清单';
  $('browse-week').textContent='完成 '+completed+' 项';
  $('browse-trash').textContent=state.tasks.filter(task=>task.deletedAt).length+' 项待办';
}
function updateSettings(){
  $('browse-theme').textContent=theme==='系统'?'跟随系统':theme;
  $('browse-notifications').textContent=Native.remindersEnabled()?'已开启':'未开启';
}
$('more').onclick=()=>{updateSettings();$('views').showModal();};
$('reminder-settings').onclick=()=>Native.reminderSettings();
function requestWidget(){
  if($('views').open)$('views').close();
  if(!$('widget-guide').open)$('widget-guide').showModal();
  Native.pinWidget();
}
$('widget-retry').onclick=requestWidget;
$('pin-widget').onclick=requestWidget;
window.openWidget=route=>{
  if(route==='pin'){requestWidget();return true;}
  if(!['today','all','add'].includes(route))return false;
  document.querySelectorAll('dialog[open]').forEach(dialog=>dialog.close());
  view=route==='all'?'all':'today';$('search').value='';render();document.querySelector('main').scrollTop=0;
  if(route==='add')edit(null);
  return true;
};
window.openReminder=id=>{
  const task=state.tasks.find(row=>row.id===id);
  if(!task || task.deletedAt || task.doneAt){notice('这条待办已完成或已移除');return true;}
  document.querySelectorAll('dialog[open]').forEach(dialog=>dialog.close());
  edit(task);return true;
};
// Capture the specific trash entries the user saw, including when they were deleted.
let trashSelection;
$('empty-trash').onclick=()=>{
  trashSelection=new Map(state.tasks.filter(task=>task.deletedAt).map(task=>[task.id,task.deletedAt]));
  if(!trashSelection.size)return;
  $('clear-description').textContent='将永久删除回收站里的全部 '+trashSelection.size+' 项待办，删除后无法恢复。';
  $('clear-trash-dialog').showModal();
};
$('confirm-clear').onclick=()=>{
  const dialog=$('clear-trash-dialog');
  if(!dialog.open||!trashSelection)return;
  const trash=state.tasks.filter(task=>task.deletedAt);
  if(trash.length!==trashSelection.size||trash.some(task=>trashSelection.get(task.id)!==task.deletedAt)){
    dialog.close();notice('回收站内容已更新，请核对后再清空');return;
  }
  try{
    persist(validate({...state,tasks:state.tasks.filter(task=>!task.deletedAt)}));
    dialog.close();render();schedule();notice('已清空回收站');
  }catch(err){dialog.close();notice(err.message);}
};
$('clear-trash-dialog').addEventListener('close',()=>{trashSelection=null;});
$('trash-task').onclick=()=>{if(editing){act({type:'trash',id:editing});$('editor').close();notice('已移至回收站');}};
$('add').onclick=()=>edit(null);
document.querySelectorAll('[data-view]').forEach(n=>n.onclick=()=>{view=n.dataset.view;$('search').value='';if($('views').open)$('views').close();render();document.querySelector('main').scrollTop=0;});
document.querySelectorAll('.cancel').forEach(n=>n.onclick=()=>n.closest('dialog').close());
window.closeLayer=()=>{const layer=document.querySelector('dialog[open]');if(layer){layer.close();return true;}if(view!=='today'){view='today';render();return true;}return false;};
window.resumeTasks=()=>{
  if(!busy){const saved=JSON.parse(Native.load());if(saved.data){state=validate(saved.data);key=isPaired(saved.key)?saved.key:'';base=key?(saved.base||ShiyanSync.blank()):ShiyanSync.blank();last=key?(saved.last||0):0;}}
  render();schedule();
};
setInterval(()=>{if(!document.hidden){render();sync();}},60000);
render();schedule();
