const {BrowserWindow,screen}=require('electron');
let win, scene;
module.exports=function update(state){
  const tasks=state.settings.mist ? state.tasks.filter(t=>!t.doneAt&&!t.deletedAt).map(t=>({id:t.id,title:t.title})) : [];
  scene={tasks,opacity:state.settings.mistOpacity ?? 70};
  if(!tasks.length){if(win&&!win.isDestroyed())win.destroy();win=null;return}
  const bounds=screen.getPrimaryDisplay().workArea;
  if(win&&!win.isDestroyed()){win.setBounds(bounds);win.webContents.send('mist',scene);return}
  const w=win=new BrowserWindow({...bounds,frame:false,transparent:true,show:false,focusable:false,skipTaskbar:true,resizable:false,hasShadow:false,alwaysOnTop:true,webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false,preload:require('path').join(__dirname,'mist-preload.js')}});
  w.setIgnoreMouseEvents(true);
  w.webContents.once('did-finish-load',()=>{if(win===w){w.webContents.send('mist',scene);w.showInactive()}});
  w.loadFile(require('path').join(__dirname,'mist.html'));
}
