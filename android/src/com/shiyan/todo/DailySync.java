package com.shiyan.todo;

import android.app.job.JobParameters;
import android.app.job.JobService;
import org.json.JSONObject;

// Run the same offline merger as the foreground clients, and only commit locally
// if no other process has replaced the snapshot while the request was in flight.
public final class DailySync extends JobService {
    private volatile boolean stopped;
    private String asset(String file) throws java.io.IOException {
        try(java.io.BufferedReader reader=new java.io.BufferedReader(new java.io.InputStreamReader(getAssets().open(file),java.nio.charset.StandardCharsets.UTF_8))){
            StringBuilder code=new StringBuilder();String line;
            while((line=reader.readLine())!=null)code.append(line).append('\n');
            return code.toString();
        }
    }
    private JSONObject merge(JSONObject base,JSONObject local,JSONObject remote)throws Exception{
        String script=asset("task-core.js")+"\n"+asset("cloud-sync.js")+"\n"+
            "(()=>{const data=ShiyanSync.merge("+base+","+local+","+remote+");TaskCore.validateState({...TaskCore.empty(),...data});return data;})()";
        java.util.concurrent.CompletableFuture<String> result=new java.util.concurrent.CompletableFuture<>();
        new android.os.Handler(getMainLooper()).post(()->{
            android.webkit.WebView js=new android.webkit.WebView(this);
            js.getSettings().setJavaScriptEnabled(true);
            js.evaluateJavascript(script,json->{result.complete(json);js.destroy();});
        });
        return new JSONObject(result.get(15,java.util.concurrent.TimeUnit.SECONDS));
    }
    public boolean onStartJob(JobParameters params) {
        stopped=false;
        if(TodayActivity.activityOpen) return false;
        new Thread(()->{
            boolean retry=false;
            try(TodayActivity.Store store=new TodayActivity.Store(this)){
                String before=store.load();JSONObject s=new JSONObject(before);
                String key=s.optString("key");
                if(key.matches("a1:[a-f0-9]{64}")){
                    JSONObject remote=new JSONObject(TodayActivity.transport("{\"op\":\"read\"}",key));
                    JSONObject there=remote.getJSONObject("data"), base=s.optJSONObject("base"), local=s.getJSONObject("data");
                    if(base==null)base=new JSONObject("{\"tasks\":[],\"lists\":[]}");
                    boolean remoteDirty=!there.toString().equals(base.toString());
                    boolean localDirty=!local.toString().equals(base.toString());
                    {
                        JSONObject next=remoteDirty && localDirty?merge(base,local,there):localDirty?local:there;
                        if(localDirty&&!next.toString().equals(there.toString())){
                            JSONObject push=new JSONObject().put("op","write").put("revision",remote.getLong("revision")).put("data",next);
                            JSONObject reply=new JSONObject(TodayActivity.transport(push.toString(),key));
                            reply.getLong("revision");
                        }
                        if(!stopped){
                            final JSONObject merged=s.put("data",next).put("base",next).put("last",System.currentTimeMillis());
                            // A compare-and-swap guards the activity's transaction, including during app launch.
                            android.database.sqlite.SQLiteDatabase db=store.getWritableDatabase();
                            db.beginTransaction();
                            try{if(!TodayActivity.activityOpen&&before.equals(store.load()))store.save(merged.toString());db.setTransactionSuccessful();}
                            finally{db.endTransaction();}
                        }
                    }
                }
            }catch(Exception e){retry=true;}
            TodayWidget.changed(this);
            Reminder.schedule(this,false);
            final boolean again=retry;
            new android.os.Handler(getMainLooper()).post(()->{if(!stopped)jobFinished(params,again);});
        },"shiyan-daily-sync").start();
        return true;
    }
    public boolean onStopJob(JobParameters params){stopped=true;return true;}
}
