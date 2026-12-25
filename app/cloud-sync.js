'use strict';
// Merge only fields that changed since the last acknowledged cloud snapshot.
const ShiyanSync = (() => {
  const blank = () => ({tasks: [], lists: []});
  function equal(a,b) {
    if (a === b) return true;
    if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a)!==Array.isArray(b)) return false;
    const keys=Object.keys(a);
    return keys.length===Object.keys(b).length && keys.every(k=>Object.hasOwn(b,k) && equal(a[k],b[k]));
  }
  const fieldNames = {
    title:'标题', name:'清单名称', due:'日期', notes:'备注', listId:'所属清单', priority:'优先级',
    repeat:'重复规则', doneAt:'完成时间', deletedAt:'移入回收站时间', reminder:'提醒时间',
    reminderState:'提醒状态', createdAt:'创建时间', pristine:'后续任务编辑状态',
    generatedFrom:'来源任务', seriesId:'重复系列', pinnedAt:'置顶状态', order:'手动排序', record:'整条记录'
  };
  function merge(base,local,remote,choices=[]) {
    const merged=blank(), conflicts=[];
    for(const kind of ['lists','tasks']){
      const [old,here,there]=[base,local,remote].map(data=>new Map(data[kind].map(row=>[row.id,row])));
      for(const id of [...new Set([...old.keys(),...here.keys(),...there.keys()])].sort()){
        const previous=old.get(id), left=here.get(id), right=there.get(id);
        const label=left?.title||right?.title||left?.name||right?.name||previous?.title||previous?.name||id;
        function select(field,ancestor,mine,theirs){
          if(equal(mine,theirs)||equal(theirs,ancestor))return mine;
          if(equal(mine,ancestor))return theirs;
          if(kind==='tasks' && (field==='doneAt'||field==='deletedAt') && !ancestor &&
             Number.isFinite(mine)&&Number.isFinite(theirs))return Math.min(mine,theirs);
          const choice=choices.find(c=>c.kind===kind&&c.id===id&&c.field===field&&
            equal(c.base,ancestor)&&equal(c.local,mine)&&equal(c.remote,theirs));
          if(choice?.side==='local')return mine;
          if(choice?.side==='remote')return theirs;
          const conflict={kind,id,field,label,fieldLabel:fieldNames[field]||field,base:ancestor,local:mine,remote:theirs};
          if(field==='listId'){
            conflict.localName=local.lists.find(l=>l.id===mine)?.name;
            conflict.remoteName=remote.lists.find(l=>l.id===theirs)?.name;
          }
          conflicts.push(conflict);
          return mine; // Temporary result; no write is allowed while any choice is missing.
        }
        let row;
        if(left&&right){
          row={};
          for(const field of Object.keys({...previous,...left,...right})){
            const value=select(field,previous?.[field],left[field],right[field]);
            if(value!==undefined)row[field]=value;
          }
        }else row=select('record',previous,left,right);
        if(row)merged[kind].push(row);
      }
    }
    if(conflicts.length){
      const first=conflicts[0];
      const error=Error('「'+first.label+'」的'+first.fieldLabel+'有不同版本，请选择要保留的内容。');
      error.conflicts=conflicts;
      throw error;
    }
    const children=new Map();
    merged.tasks=merged.tasks.filter(row=>{
      if(!row.generatedFrom || !row.pristine || row.doneAt || row.deletedAt) return true;
      const previous=children.get(row.generatedFrom);
      if(!previous){children.set(row.generatedFrom,row);return true;}
      if(previous.due!==row.due) throw Error('重复任务日期冲突，请检查后再同步。');
      return false;
    });
    return merged;
  }
  async function exchange({read, request, accept, validate, choices=[]}) {
    for(let attempt=0;attempt<4;attempt++){
      const remote=await request({op:'read'});
      const {base,current}=read();
      const next=merge(base,current,remote.data,choices);
      validate(next);
      if(!equal(next,remote.data)){
        const result=await request({op:'write',revision:remote.revision,data:next});
        if(result.retry) continue;
      }
      // Preserve edits made during the request. They will upload on the next pass.
      const latest=merge(current,read().current,next);
      validate(latest);
      accept(latest,next);
      return;
    }
    throw Error('另一台设备正在同步，请稍后重试。');
  }
  return {blank,merge,exchange,equal};
})();
if(typeof module!=='undefined') module.exports=ShiyanSync;
