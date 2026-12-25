require('electron').ipcRenderer.on('mist',(_,scene)=>window.dispatchEvent(new CustomEvent('plans',{detail:JSON.stringify(scene)})));
