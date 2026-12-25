package com.shiyan.todo;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.Typeface;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.util.SizeF;
import android.view.View;
import android.widget.RemoteViews;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONArray;
import org.json.JSONObject;

public final class TodayWidget extends AppWidgetProvider {
    private static final String CHANGED="com.shiyan.todo.WIDGET_CHANGED";
    private static final ExecutorService updates=Executors.newSingleThreadExecutor();
    private static final DateTimeFormatter DATE=DateTimeFormatter.ofPattern("M月d日 E",Locale.SIMPLIFIED_CHINESE);

    static void changed(Context context){
        AppWidgetManager manager=AppWidgetManager.getInstance(context);
        if(manager.getAppWidgetIds(new ComponentName(context,TodayWidget.class)).length>0)
            context.sendBroadcast(new Intent(context,TodayWidget.class).setAction(CHANGED));
    }
    static boolean requestPin(Context context){
        AppWidgetManager manager=AppWidgetManager.getInstance(context);
        return manager.isRequestPinAppWidgetSupported() &&
            manager.requestPinAppWidget(new ComponentName(context,TodayWidget.class),null,null);
    }
    @Override public void onReceive(Context context,Intent intent){
        String action=intent.getAction();
        if(!(CHANGED.equals(action)||AppWidgetManager.ACTION_APPWIDGET_UPDATE.equals(action)||
            AppWidgetManager.ACTION_APPWIDGET_OPTIONS_CHANGED.equals(action)||Intent.ACTION_DATE_CHANGED.equals(action)||
            Intent.ACTION_TIME_CHANGED.equals(action)||Intent.ACTION_TIMEZONE_CHANGED.equals(action)||
            Intent.ACTION_MY_PACKAGE_REPLACED.equals(action)||AppWidgetManager.ACTION_APPWIDGET_RESTORED.equals(action))){
            super.onReceive(context,intent);return;
        }
        final PendingResult work=goAsync();
        updates.execute(()->{
            try{
                AppWidgetManager manager=AppWidgetManager.getInstance(context);
                int[] ids=manager.getAppWidgetIds(new ComponentName(context,TodayWidget.class));
                if(ids.length==0)return;
                Snapshot snapshot;
                try(TodayActivity.Store store=new TodayActivity.Store(context)){
                    JSONObject wrapper=new JSONObject(store.load());
                    JSONObject data=wrapper.optJSONObject("data");
                    snapshot=new Snapshot(LocalDate.now(),(data==null?wrapper:data).getJSONArray("tasks"));
                }
                for(int id:ids)manager.updateAppWidget(id,views(context,snapshot,manager.getAppWidgetOptions(id)));
            }catch(Exception e){android.util.Log.w("Shiyan","Widget update unavailable",e);}
            finally{work.finish();}
        });
    }
    static final class Snapshot {
        final LocalDate day;
        final ArrayList<JSONObject> open=new ArrayList<>();
        int done;
        Snapshot(LocalDate day,JSONArray tasks)throws org.json.JSONException{
            this.day=day;
            String iso=day.toString();
            long midnight=day.atStartOfDay(ZoneId.systemDefault()).toInstant().toEpochMilli();
            Map<String,Long> completed=new HashMap<>();
            for(int i=0;i<tasks.length();i++){
                JSONObject task=tasks.getJSONObject(i);
                if(!task.isNull("doneAt"))completed.put(task.optString("id"),task.getLong("doneAt"));
            }
            for(int i=0;i<tasks.length();i++){
                JSONObject task=tasks.getJSONObject(i);
                if(!task.isNull("deletedAt"))continue;
                if(!task.isNull("doneAt")){
                    if(task.getLong("doneAt")>=midnight)done++;
                    continue;
                }
                boolean daily="daily".equals(task.optString("repeat")) &&
                    completed.getOrDefault(task.optString("generatedFrom"),0L)<midnight;
                if(daily||(!task.isNull("due")&&task.getString("due").compareTo(iso)<=0))open.add(task);
            }
            open.sort(Comparator.comparing((JSONObject t)->t.isNull("due")?iso:t.optString("due"))
                .thenComparingLong(t->t.optLong("createdAt")));
        }
    }

    private static PendingIntent target(Context c,String scheme,String route){
        Intent intent=new Intent(c,TodayActivity.class).setData(Uri.fromParts(scheme,route,null))
            .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP|Intent.FLAG_ACTIVITY_SINGLE_TOP);
        return PendingIntent.getActivity(c,0,intent,PendingIntent.FLAG_IMMUTABLE|PendingIntent.FLAG_UPDATE_CURRENT);
    }

    static RemoteViews views(Context c,Snapshot data,Bundle options){
        // Padding, ring and illustration take 155dp. Reserve the rest for scaled date/count text.
        int pairWidth=155+Math.round(95*Math.max(1f,c.getResources().getConfiguration().fontScale));
        if(Build.VERSION.SDK_INT>=31){
            Map<SizeF,RemoteViews> sizes=new HashMap<>();
            sizes.put(new SizeF(100,90),layout(c,data,1,false));
            sizes.put(new SizeF(128,157),layout(c,data,2,false));
            sizes.put(new SizeF(128,220),layout(c,data,4,false));
            sizes.put(new SizeF(pairWidth,90),layout(c,data,1,true));
            sizes.put(new SizeF(pairWidth,157),layout(c,data,2,true));
            sizes.put(new SizeF(pairWidth,220),layout(c,data,4,true));
            return new RemoteViews(sizes);
        }
        int width=options.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH,0);
        int height=options.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT,120);
        return layout(c,data,height>=220?4:height>=157?2:1,width>=pairWidth);
    }
    static RemoteViews layout(Context c,Snapshot data,int capacity,boolean showPair){
        RemoteViews card=new RemoteViews(c.getPackageName(),R.layout.today_widget);
        card.setViewVisibility(R.id.widget_pair,showPair?View.VISIBLE:View.GONE);
        if(showPair)card.setImageViewResource(R.id.widget_pair,R.drawable.yue_hong);
        int remaining=data.open.size(),total=remaining+data.done;
        card.setTextViewText(R.id.widget_date,data.day.format(DATE));
        card.setTextViewText(R.id.widget_count,remaining>0?remaining+" 项待办":data.done>0?"全部完成":"今天");
        int percent=total==0?0:Math.round(100f*data.done/total);
        card.setImageViewBitmap(R.id.widget_ring,ring(c,percent));
        card.setContentDescription(R.id.widget_ring,"今天已完成 "+data.done+" 项，剩余 "+remaining+" 项");
        card.setOnClickPendingIntent(R.id.widget_root,target(c,"shiyan-widget","today"));
        card.setOnClickPendingIntent(R.id.widget_all,target(c,"shiyan-widget","all"));
        card.setOnClickPendingIntent(R.id.widget_add,target(c,"shiyan-widget","add"));
        card.removeAllViews(R.id.widget_rows);
        for(int i=0;i<Math.max(1,Math.min(capacity,remaining));i++){
            JSONObject task=remaining==0?null:data.open.get(i);
            RemoteViews row=new RemoteViews(c.getPackageName(),R.layout.widget_task);
            row.setTextViewText(R.id.widget_task,task==null?(data.done>0?"已完成 "+data.done+" 项":"还没有待办"):task.optString("title"));
            if(task!=null)row.setOnClickPendingIntent(R.id.widget_row,target(c,"shiyan-task",task.optString("id")));
            card.addView(R.id.widget_rows,row);
        }
        return card;
    }
    private static Bitmap ring(Context c,int percent){
        int size=Math.round(39*c.getResources().getDisplayMetrics().density);
        Bitmap bitmap=Bitmap.createBitmap(size,size,Bitmap.Config.ARGB_8888);
        Canvas canvas=new Canvas(bitmap);canvas.scale(size/48f,size/48f);
        Paint paint=new Paint(Paint.ANTI_ALIAS_FLAG);
        paint.setStyle(Paint.Style.STROKE);paint.setStrokeWidth(3.8f);paint.setStrokeCap(Paint.Cap.ROUND);
        paint.setColor(c.getColor(R.color.widget_track));canvas.drawCircle(24,24,20,paint);
        paint.setColor(c.getColor(R.color.widget_accent));
        if(percent>0)canvas.drawArc(4,4,44,44,-90,percent*3.6f,false,paint);
        paint.setStyle(Paint.Style.FILL);paint.setColor(c.getColor(R.color.widget_ink));
        paint.setTypeface(Typeface.create("sans-serif-medium",Typeface.NORMAL));
        paint.setTextSize(12);paint.setTextAlign(Paint.Align.CENTER);
        canvas.drawText(percent+"%",24,24-(paint.ascent()+paint.descent())/2,paint);
        return bitmap;
    }
}
