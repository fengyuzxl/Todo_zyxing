require('electron').ipcRenderer.on('mist',(_,tasks)=>window.dispatchEvent(new CustomEvent('plans',{detail:JSON.stringify(tasks)})));
