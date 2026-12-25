package com.shiyan.todo;

import android.app.Activity;
import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import android.database.sqlite.SQLiteOpenHelper;
import android.os.Bundle;
import android.view.View;
import android.view.WindowInsets;
import android.widget.FrameLayout;
import android.graphics.Color;
import android.os.Build;
import android.webkit.*;
import org.json.*;
import java.util.UUID;
import java.io.*;
import java.net.URL;
import javax.net.ssl.HttpsURLConnection;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.Executors;
import java.util.concurrent.ExecutorService;

public final class TodayActivity extends Activity {
    private WebView web;
    private CodeforcesLink codeforces;
    private FrameLayout surface;
    private Store store;
    static volatile boolean activityOpen;
    private static final int EXPORT=41, IMPORT=42;
    @Override protected void onActivityResult(int request,int result,android.content.Intent data){
        super.onActivityResult(request,result,data);
        if(result!=RESULT_OK || data==null || data.getData()==null)return;
        if(request==EXPORT){
            try(OutputStream out=getContentResolver().openOutputStream(data.getData(),"wt")){
                JSONObject wrap=new JSONObject(store.load());
                JSONObject snapshot=wrap.optJSONObject("data");if(snapshot==null)snapshot=wrap;
                snapshot.put("version",1).put("revision",0).put("settings",new JSONObject());
                out.write(snapshot.toString().getBytes(StandardCharsets.UTF_8));
                android.widget.Toast.makeText(this,"已导出待办和清单",0).show();
            }catch(Exception e){android.widget.Toast.makeText(this,"备份导出失败",0).show();}
            return;
        }
        if(request==IMPORT){
            try(InputStream in=getContentResolver().openInputStream(data.getData());ByteArrayOutputStream bytes=new ByteArrayOutputStream()){
                byte[] block=new byte[8192];int n;while((n=in.read(block))!=-1){if(bytes.size()+n>20*1024*1024)throw new IOException();bytes.write(block,0,n);}
                web.evaluateJavascript("window.importTasks("+JSONObject.quote(bytes.toString("UTF-8"))+")",null);
            }catch(Exception e){android.widget.Toast.makeText(this,"备份读取失败或超过 20 MB",0).show();}
            return;
        }
    }
    private final ExecutorService network=Executors.newSingleThreadExecutor();
    private final ExecutorService practiceNetwork=Executors.newFixedThreadPool(2);
    static final class Store extends SQLiteOpenHelper {
        Store(Context c){super(c,"shiyan.db",null,3);}
        public void onCreate(SQLiteDatabase db){onUpgrade(db,1,3);}
        public void onUpgrade(SQLiteDatabase db,int before,int after){
            db.execSQL("CREATE TABLE IF NOT EXISTS profiles(name TEXT PRIMARY KEY, payload TEXT NOT NULL)");
            db.execSQL("CREATE TABLE IF NOT EXISTS mobile_state(id INTEGER PRIMARY KEY, payload TEXT NOT NULL)");
        }
        synchronized String load() throws JSONException {
            SQLiteDatabase db=getReadableDatabase();
            try(Cursor c=db.rawQuery("SELECT payload FROM mobile_state WHERE id=1",null)){
                if(c.moveToFirst())return AccountProfiles.unseal(c.getString(0));
            }
            JSONArray tasks=new JSONArray();
            try(Cursor check=db.rawQuery("SELECT name FROM sqlite_master WHERE name='task'",null)){
                if(check.moveToFirst())try(Cursor c=db.rawQuery("SELECT id,title,due,daily,done,created FROM task",null)){
                    while(c.moveToNext()){
                        boolean daily=c.getInt(3)==1;
                        JSONObject row=new JSONObject();
                        row.put("id",c.getString(0));row.put("title",c.getString(1));
                        Object due=c.isNull(2)?JSONObject.NULL:c.getString(2);
                        if(daily && due==JSONObject.NULL)due=java.time.LocalDate.now().toString();
                        row.put("due",due);row.put("repeat",daily?"daily":"none");
                        row.put("reminderState",JSONObject.NULL);
                        row.put("seriesId",daily?c.getString(0):JSONObject.NULL);
                        row.put("createdAt",c.getLong(5));row.put("deletedAt",JSONObject.NULL);
                        row.put("doneAt",c.isNull(4)?JSONObject.NULL:java.sql.Date.valueOf(c.getString(4)).getTime());
                        tasks.put(row);
                    }
                }
            }
            return new JSONObject().put("tasks",tasks).put("lists",new JSONArray()).toString();
        }
        synchronized void save(String value){
            ContentValues row=new ContentValues();row.put("id",1);row.put("payload",AccountProfiles.seal(value));
            if(getWritableDatabase().insertWithOnConflict("mobile_state",null,row,SQLiteDatabase.CONFLICT_REPLACE)<0)throw new IllegalStateException();
        }
    }
    static String transport(String payload,String key){return service("shiyan_account_sync",payload,key);}
    static String service(String method,String payload,String key){
        String result;
                HttpsURLConnection conn=null;
                try{
                    String endpoint="https://vnlgknvjefcjcfluqnun.supabase.co/rest/v1/rpc/"+method;
                    conn=(HttpsURLConnection)new URL(endpoint).openConnection();
                    conn.setInstanceFollowRedirects(false);conn.setConnectTimeout(12000);conn.setReadTimeout(20000);
                    conn.setRequestMethod("POST");conn.setDoOutput(true);conn.setRequestProperty("Content-Type","application/json");
                    if(!key.isEmpty())conn.setRequestProperty("X-Shiyan-Session",key);
                    conn.setRequestProperty("apikey","sb_publishable_8Fx64t7T3gXFqOqIrpifzg_47POVvxj");
                    payload=new JSONObject().put("request",new JSONObject(payload)).toString();
                    try(OutputStream out=conn.getOutputStream()){out.write(payload.getBytes(StandardCharsets.UTF_8));}
                    int status=conn.getResponseCode();
                    if(status==409)result="{\"retry\":true}";
                    else if((status==403||status==401)&&method.equals("shiyan_account_sync"))result=new JSONObject()
                        .put("error","登录已过期，请重新登录").put("sessionExpired",true).toString();
                    else if(status!=200)result=new JSONObject().put("error","同步服务返回 "+status).toString();
                    else try(InputStream in=conn.getInputStream();ByteArrayOutputStream bytes=new ByteArrayOutputStream()){
                        byte[] block=new byte[8192];int n;
                        while((n=in.read(block))!=-1){if(bytes.size()+n>21*1024*1024)throw new IOException();bytes.write(block,0,n);}
                        result=bytes.toString("UTF-8");
                    }
                }catch(Exception e){result="{\"error\":\"暂时无法连接，待办已保存在手机\"}";}
                finally{if(conn!=null)conn.disconnect();}
        return result;
    }
    class Local extends PracticeBridge {
        Local(){super(TodayActivity.this, TodayActivity.this.web, TodayActivity.this.practiceNetwork);}
        @JavascriptInterface public void bindCodeforces(){codeforces.bind();}
        @JavascriptInterface public String verifiedCodeforcesHandle(){return codeforces.handle();}
        @JavascriptInterface public int widgetOpacity(){return TodayWidget.opacity(TodayActivity.this);}
        @JavascriptInterface public void setWidgetOpacity(int value){TodayWidget.setOpacity(TodayActivity.this,value);}
        @JavascriptInterface public void pinWidget(){runOnUiThread(()->{
            boolean requested=false;
            try{requested=TodayWidget.requestPin(TodayActivity.this);}catch(RuntimeException ignored){}
            if(!requested)android.widget.Toast.makeText(TodayActivity.this,"请从桌面的「安卓小部件」选择拾焰",android.widget.Toast.LENGTH_LONG).show();
        });}
        @JavascriptInterface public boolean remindersEnabled(){return Reminder.enabled(TodayActivity.this);}
        @JavascriptInterface public void reminderSettings(){runOnUiThread(()->{
            Reminder.enabled(TodayActivity.this);
            android.app.NotificationManager manager=getSystemService(android.app.NotificationManager.class);
            android.content.Intent intent=new android.content.Intent(manager.areNotificationsEnabled()?
                android.provider.Settings.ACTION_CHANNEL_NOTIFICATION_SETTINGS:android.provider.Settings.ACTION_APP_NOTIFICATION_SETTINGS);
            intent.putExtra(android.provider.Settings.EXTRA_APP_PACKAGE,getPackageName());
            intent.putExtra(android.provider.Settings.EXTRA_CHANNEL_ID,Reminder.CHANNEL);
            startActivity(intent);
        });}
        @JavascriptInterface public void systemColors(String page, String navigation){
            int top=Color.parseColor(page), bottom=Color.parseColor(navigation);
            runOnUiThread(()->applySystemColors(top,bottom));
        }
        @JavascriptInterface public String load(){try{return store.load();}catch(Exception e){return "error";}}
        @JavascriptInterface public boolean save(String value){try{store.save(value);TodayWidget.changed(TodayActivity.this);return true;}catch(Exception e){return false;}}
        @JavascriptInterface public void refreshReminders(){Reminder.schedule(TodayActivity.this,false);}
        @JavascriptInterface public void allowReminders(){runOnUiThread(()->{
            if(android.os.Build.VERSION.SDK_INT>=33 && checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS)!=android.content.pm.PackageManager.PERMISSION_GRANTED)
                requestPermissions(new String[]{android.Manifest.permission.POST_NOTIFICATIONS},32);
        });}
        @JavascriptInterface public void backup(boolean export){runOnUiThread(()->{
            android.content.Intent i=new android.content.Intent(export?android.content.Intent.ACTION_CREATE_DOCUMENT:android.content.Intent.ACTION_OPEN_DOCUMENT);
            i.addCategory(android.content.Intent.CATEGORY_OPENABLE);i.setType(export?"application/json":"*/*");
            if(export)i.putExtra(android.content.Intent.EXTRA_TITLE,"拾焰备份-"+java.time.LocalDate.now()+".json");
            startActivityForResult(i,export?EXPORT:IMPORT);
        });}
        @JavascriptInterface public void account(String action,String name,String password,String session){
            if(!action.equals("login")&&!action.equals("register")&&!action.equals("logout"))return;
            network.execute(()->{
                String reply;
                try{
                    JSONObject request=new JSONObject().put("action",action).put("username",name).put("password",password);
                    reply=service("shiyan_account",request.toString(),session);
                }catch(Exception e){reply="{\"error\":\"账号请求失败\"}";}
                final String value=JSONObject.quote(reply);
                runOnUiThread(()->{if(!isDestroyed())web.evaluateJavascript("window.accountReply("+value+")",null);});
            });
        }
        @JavascriptInterface public String selectAccount(String name,String token){
            if(!(name.isEmpty()&&token.isEmpty())&&!(name.matches("[a-z0-9_]{3,32}")&&token.matches("a1:[a-f0-9]{64}")))return "";
            try{String record=AccountProfiles.select(store,name,token);codeforces.profileChanged();TodayWidget.changed(TodayActivity.this);return record;}catch(Exception e){return "";}
        }
        @JavascriptInterface public void background(boolean enabled){
            android.app.job.JobScheduler scheduler=(android.app.job.JobScheduler)getSystemService(JOB_SCHEDULER_SERVICE);
            if(!enabled){scheduler.cancel(626);return;}
            if(scheduler.getPendingJob(626)==null)scheduler.schedule(new android.app.job.JobInfo.Builder(626,
                new android.content.ComponentName(TodayActivity.this,DailySync.class))
                .setRequiredNetworkType(android.app.job.JobInfo.NETWORK_TYPE_ANY)
                .setPeriodic(24L*60*60*1000).setPersisted(true).build());
        }
        @JavascriptInterface public String uuid(){return UUID.randomUUID().toString();}
        @JavascriptInterface public void request(String payload,String key){
            network.execute(()->{
                String result=transport(payload,key);
                final String reply=JSONObject.quote(result);
                runOnUiThread(()->{if(!isDestroyed())web.evaluateJavascript("window.receiveSync("+reply+")",null);});
            });
        }
    }
    public void onCreate(Bundle saved){
        super.onCreate(saved);activityOpen=true;store=new Store(this);web=new WebView(this);
        web.setBackgroundColor(0xfffaf7f0);web.getSettings().setJavaScriptEnabled(true);
        web.getSettings().setAllowFileAccess(false);web.getSettings().setAllowContentAccess(false);
        web.getSettings().setTextZoom(100);
        web.setWebViewClient(new WebViewClient(){
            public void onPageFinished(WebView view,String url){openRequestedTask();}
            public boolean shouldOverrideUrlLoading(WebView w,WebResourceRequest r){return true;}
            public WebResourceResponse shouldInterceptRequest(WebView w,WebResourceRequest r){
                String file=r.getUrl().getPath();
                if(!"https".equals(r.getUrl().getScheme()) || !"local.shiyan.invalid".equals(r.getUrl().getHost()) || file==null || !file.matches("/[a-z.-]+"))
                    return new WebResourceResponse("text/plain","utf-8",null);
                if("/yue-hong.png".equals(file))
                    return new WebResourceResponse("image/png",null,getResources().openRawResource(R.drawable.yue_hong));
                try{return new WebResourceResponse(file.endsWith(".js")?"text/javascript":file.endsWith(".css")?"text/css":"text/html","utf-8",getAssets().open(file.substring(1)));}
                catch(IOException e){return new WebResourceResponse("text/plain","utf-8",null);}
            }
        });
        codeforces=new CodeforcesLink(this,store,web,practiceNetwork);
        web.addJavascriptInterface(new Local(),"Native");
        surface=new FrameLayout(this);
        surface.addView(web);
        if(Build.VERSION.SDK_INT>=30){
            getWindow().setDecorFitsSystemWindows(false);
            surface.setOnApplyWindowInsetsListener((v,insets)->{
                android.graphics.Insets area=insets.getInsets(WindowInsets.Type.systemBars()|
                    WindowInsets.Type.displayCutout()|WindowInsets.Type.ime());
                v.setPadding(area.left,area.top,area.right,area.bottom);
                return WindowInsets.CONSUMED;
            });
        }
        applySystemColors(0xfffaf7f0,0xfffaf7f0);
        setContentView(surface);web.loadUrl("https://local.shiyan.invalid/index.html");
    }
    private void applySystemColors(int page,int navigation){
        surface.setBackgroundColor(page);
        web.setBackgroundColor(page);
        int flags=getWindow().getDecorView().getSystemUiVisibility();
        int status=View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR, nav=View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
        flags &= ~(status|nav);
        if(Color.luminance(page)>.179f)flags|=status;
        if(Color.luminance(navigation)>.179f)flags|=nav;
        getWindow().getDecorView().setSystemUiVisibility(flags);
        if(Build.VERSION.SDK_INT>=30){
            getWindow().setStatusBarColor(Color.TRANSPARENT);
            getWindow().setNavigationBarColor(Color.TRANSPARENT);
            getWindow().setNavigationBarContrastEnforced(false);
        }else{
            getWindow().setStatusBarColor(page);
            getWindow().setNavigationBarColor(navigation);
        }
    }
    protected void onPause(){activityOpen=false;super.onPause();}
    private void openRequestedTask(){
        android.net.Uri uri=getIntent().getData();
        if(uri==null)return;
        String id=uri.getSchemeSpecificPart(), script;
        if("shiyan-task".equals(uri.getScheme())&&id.matches("[0-9a-fA-F-]{36}"))
            script="window.openReminder?.("+JSONObject.quote(id)+")";
        else if("shiyan-widget".equals(uri.getScheme())&&("today".equals(id)||"all".equals(id)||"add".equals(id)||"pin".equals(id)))
            script="window.openWidget?.("+JSONObject.quote(id)+")";
        else return;
        web.evaluateJavascript(script+" ?? false",result->{
            if(uri.equals(getIntent().getData()) && "true".equals(result))getIntent().setData(null);
        });
    }
    @Override protected void onNewIntent(android.content.Intent intent){super.onNewIntent(intent);setIntent(intent);openRequestedTask();}
    @Override public void onRequestPermissionsResult(int code,String[] permissions,int[] results){
        super.onRequestPermissionsResult(code,permissions,results);
        if(code==32)Reminder.schedule(this,true);
    }
    protected void onResume(){super.onResume();activityOpen=true;Reminder.schedule(this,true);if(web!=null)web.evaluateJavascript("window.resumeTasks?.()",null);if(codeforces!=null)codeforces.resume();}
    public void onBackPressed(){web.evaluateJavascript("window.closeLayer?.() || false",v->{if(!"true".equals(v))super.onBackPressed();});}
    protected void onDestroy(){activityOpen=false;network.shutdownNow();practiceNetwork.shutdownNow();web.removeJavascriptInterface("Native");web.destroy();store.close();super.onDestroy();}
}
