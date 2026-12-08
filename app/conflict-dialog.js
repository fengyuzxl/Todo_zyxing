'use strict';

const ShiyanConflict = (() => {
  const values = {daily:'每天',weekly:'每周',none:'不重复',high:'重要',normal:'普通',low:'较低',sent:'已发送',missed:'已错过',seen:'已查看'};
  function display(field, value, name) {
    if (value == null || value === '') return field === 'record' ? '已删除' : '未设置';
    if (field === 'listId' && name) return name;
    if (typeof value === 'object') return [value.title || value.name, value.due, value.notes].filter(Boolean).join(' · ') || '保留记录';
    if (['createdAt','doneAt','deletedAt','reminder'].includes(field)) return new Date(value).toLocaleString('zh-CN');
    if (['repeat','priority','reminderState'].includes(field)) return values[value] || String(value);
    if (field === 'pristine') return value ? '尚未编辑' : '已编辑';
    return String(value);
  }
  function choose(conflicts, device) {
    const dialog = document.createElement('dialog');
    dialog.className = 'dialog conflict-dialog';
    dialog.setAttribute('aria-labelledby','conflict-heading');
    const heading = document.createElement('h2');
    heading.id = 'conflict-heading'; heading.textContent = '选择要保留的内容';
    const form = document.createElement('form');
    const inputs = [];
    conflicts.forEach((c, i) => {
      const field = document.createElement('fieldset');
      const legend = document.createElement('legend');
      legend.textContent = c.label + ' · ' + c.fieldLabel;
      field.append(legend);
      const pair = {};
      for (const [side,source] of [['local',device],['remote','云端']]) {
        const label=document.createElement('label'), radio=document.createElement('input');
        radio.type='radio'; radio.name='field-'+i; radio.required=true;
        const caption=document.createElement('strong'), content=document.createElement('span');
        caption.textContent=source;content.textContent=display(c.field,c[side],c[side+'Name']);
        label.append(radio,caption,content);field.append(label);pair[side]=radio;
      }
      inputs.push(pair);form.append(field);
    });
    const footer=document.createElement('footer');
    const cancel=document.createElement('button'), submit=document.createElement('button');
    cancel.type='button';cancel.className='button secondary';cancel.textContent='稍后处理';cancel.autofocus=true;
    submit.type='submit';submit.className='button primary';submit.textContent='保存并同步';
    footer.append(cancel,submit);form.append(footer);dialog.append(heading,form);document.body.append(dialog);
    return new Promise(resolve=>{
      let selected=null;
      cancel.onclick=()=>dialog.close();
      form.onsubmit=event=>{
        event.preventDefault();
        selected=conflicts.map((c,i)=>({...c,side:inputs[i].local.checked?'local':'remote'}));
        dialog.close();
      };
      dialog.onclose=()=>{dialog.remove();resolve(selected);};
      dialog.showModal();
    });
  }
  return {choose};
})();
