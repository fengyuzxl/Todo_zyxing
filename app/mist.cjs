const {BrowserWindow,screen}=require('electron');
let win, entries=[];
module.exports=function update(state){
  entries=state.settings.mist ? state.tasks.filter(t=>!t.doneAt&&!t.deletedAt).map(t=>({id:t.id,title:t.title})) : [];
  if(!entries.length){if(win&&!win.isDestroyed())win.destroy();win=null;return}
  const bounds=screen.getPrimaryDisplay().workArea;
  if(win&&!win.isDestroyed()){win.setBounds(bounds);win.webContents.send('mist',entries);return}
  const w=win=new BrowserWindow({...bounds,frame:false,transparent:true,show:false,focusable:false,skipTaskbar:true,resizable:false,hasShadow:false,alwaysOnTop:true,webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false,preload:require('path').join(__dirname,'mist-preload.js')}});
  w.setIgnoreMouseEvents(true);
  w.webContents.once('did-finish-load',()=>{if(win===w){w.webContents.send('mist',entries);w.showInactive()}});
  w.loadFile(require('path').join(__dirname,'mist.html'));
}
