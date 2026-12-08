package com.shiyan.todo;

import android.Manifest;
import android.app.*;
import android.content.*;
import android.content.pm.PackageManager;
import android.os.Build;
import org.json.*;
import java.util.HashSet;
import java.util.Set;

public final class Reminder extends BroadcastReceiver {
    static final String CHANNEL="tasks";
    static boolean enabled(Context context){
        NotificationManager manager=context.getSystemService(NotificationManager.class);
        manager.createNotificationChannel(new NotificationChannel(CHANNEL,"待办提醒",NotificationManager.IMPORTANCE_DEFAULT));
        return manager.areNotificationsEnabled() && manager.getNotificationChannel(CHANNEL).getImportance()!=NotificationManager.IMPORTANCE_NONE;
    }
    static synchronized void schedule(Context context, boolean deliver){
        AlarmManager alarms=(AlarmManager)context.getSystemService(Context.ALARM_SERVICE);
        NotificationManager notifications=(NotificationManager)context.getSystemService(Context.NOTIFICATION_SERVICE);
        PendingIntent alarm=PendingIntent.getBroadcast(context,1,new Intent(context,Reminder.class).setAction("com.shiyan.todo.REMINDER"),PendingIntent.FLAG_IMMUTABLE|PendingIntent.FLAG_UPDATE_CURRENT);
        long now=System.currentTimeMillis(),next=Long.MAX_VALUE;
        SharedPreferences prefs=context.getSharedPreferences("reminders",Context.MODE_PRIVATE);
        Set<String> seen=new HashSet<>(prefs.getStringSet("seen",new HashSet<>())),keep=new HashSet<>();
        try(TodayActivity.Store store=new TodayActivity.Store(context)){
            JSONObject wrapper=new JSONObject(store.load());
            JSONObject data=wrapper.optJSONObject("data");if(data==null)data=wrapper;
            JSONArray tasks=data.getJSONArray("tasks");
            boolean allowed=enabled(context);
            for(int i=0;i<tasks.length();i++){
                JSONObject t=tasks.getJSONObject(i);
                if(!t.isNull("doneAt")||!t.isNull("deletedAt")||t.isNull("reminder"))continue;
                long when=t.getLong("reminder");String id=t.getString("id")+":"+when;
                if(seen.contains(id)){keep.add(id);continue;}
                if(when<=now && deliver){
                    if(allowed){
                        Intent intent=new Intent(context,TodayActivity.class)
                            .setData(android.net.Uri.fromParts("shiyan-task",t.getString("id"),null))
                            .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP|Intent.FLAG_ACTIVITY_SINGLE_TOP);
                        PendingIntent open=PendingIntent.getActivity(context,0,intent,PendingIntent.FLAG_IMMUTABLE|PendingIntent.FLAG_UPDATE_CURRENT);
                        Notification n=new Notification.Builder(context,CHANNEL).setSmallIcon(android.R.drawable.ic_popup_reminder)
                            .setContentTitle(t.getString("title")).setContentText("点按查看待办").setContentIntent(open)
                            .setCategory(Notification.CATEGORY_REMINDER).setWhen(when).setShowWhen(true)
                            .setVisibility(Notification.VISIBILITY_PRIVATE).setAutoCancel(true).build();
                        notifications.notify(id,0,n);keep.add(id);
                    }
                }else if(allowed)next=Math.min(next,Math.max(now+1000,when));
            }
            seen.removeAll(keep);
            for(String stale:seen)notifications.cancel(stale,0);
            prefs.edit().putStringSet("seen",keep).apply();
            if(next==Long.MAX_VALUE)alarms.cancel(alarm);
            else alarms.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP,next,alarm);
        }catch(Exception e){android.util.Log.w("Shiyan","Reminder scheduling unavailable");}
    }
    public void onReceive(Context context,Intent intent){schedule(context,true);}
}
