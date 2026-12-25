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
import java.time.format.DateTimeFormatter;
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
    private static String rendered;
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
                CloudTasks snapshot;
                String signature;
                try(TodayActivity.Store store=new TodayActivity.Store(context)){
                    JSONObject wrapper=new JSONObject(store.load());
                    JSONObject data=wrapper.optJSONObject("data");
                    JSONArray tasks=(data==null?wrapper:data).getJSONArray("tasks");
                    LocalDate day=LocalDate.now();
                    // Cloud acknowledgements alone must not return the flipper to its first title.
                    signature=day+"|"+tasks.toString();
                    if(CHANGED.equals(action)&&signature.equals(rendered))return;
                    snapshot=new CloudTasks(day,tasks);
                }
                for(int id:ids)manager.updateAppWidget(id,views(context,snapshot,manager.getAppWidgetOptions(id)));
                rendered=signature;
            }catch(Exception e){android.util.Log.w("Shiyan","Widget update unavailable",e);}
            finally{work.finish();}
        });
    }
    private static PendingIntent target(Context c,String scheme,String route){
        Intent intent=new Intent(c,TodayActivity.class).setData(Uri.fromParts(scheme,route,null))
            .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP|Intent.FLAG_ACTIVITY_SINGLE_TOP);
        return PendingIntent.getActivity(c,0,intent,PendingIntent.FLAG_IMMUTABLE|PendingIntent.FLAG_UPDATE_CURRENT);
    }

    static RemoteViews views(Context c,CloudTasks data,Bundle options){
        int width=options.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH,0);
        float scale=Math.max(1f,c.getResources().getConfiguration().fontScale);
        int pairWidth=132+Math.round(112*scale);
        if(Build.VERSION.SDK_INT>=31 && options.containsKey(AppWidgetManager.OPTION_APPWIDGET_SIZES)){
            Map<SizeF,RemoteViews> sizes=new HashMap<>();
            sizes.put(new SizeF(100,80),layout(c,data,0));
            sizes.put(new SizeF(196,80),layout(c,data,1));
            sizes.put(new SizeF(pairWidth,80),layout(c,data,2));
            return new RemoteViews(sizes);
        }
        return layout(c,data,width==0||width>=pairWidth?2:width>=196?1:0);
    }

    private static RemoteViews layout(Context c,CloudTasks data,int size){
        RemoteViews card=new RemoteViews(c.getPackageName(),R.layout.today_widget);
        card.setViewVisibility(R.id.widget_left,size==2?View.VISIBLE:View.GONE);
        card.setViewVisibility(R.id.widget_right,size==2?View.VISIBLE:View.GONE);
        card.setViewVisibility(R.id.widget_count,size==2?View.VISIBLE:View.GONE);
        card.setViewVisibility(R.id.widget_today,size==0?View.GONE:View.VISIBLE);
        if(size<2){
            int padding=Math.round(18*c.getResources().getDisplayMetrics().density);
            card.setViewPadding(R.id.widget_rows,padding,0,padding,0);
            card.setTextViewText(R.id.widget_all,"全部");
        }
        int count=data.open.size(),total=data.done+data.todayOpen;
        int percent=total==0?0:Math.round(100f*data.done/total);
        card.setImageViewBitmap(R.id.widget_ring,ring(c,percent));
        card.setTextViewText(R.id.widget_count,data.todayOpen>0?"今天剩 "+data.todayOpen+" 项":data.done>0?"今日完成":"今天");
        card.setContentDescription(R.id.widget_today,"今天已完成 "+data.done+" 项，剩余 "+data.todayOpen+" 项");
        PendingIntent today=target(c,"shiyan-widget","today");
        card.setOnClickPendingIntent(R.id.widget_root,today);
        card.setOnClickPendingIntent(R.id.widget_today,today);
        card.setOnClickPendingIntent(R.id.widget_all,target(c,"shiyan-widget","all"));
        card.setOnClickPendingIntent(R.id.widget_add,target(c,"shiyan-widget","add"));
        card.removeAllViews(R.id.widget_rows);
        if(data.todayOpen==0){
            String greeting=data.done>0?"今天的任务都完成啦":count==0?"今天还没有待办":"今天没有到期待办";
            addPage(c,card,data.day.format(DATE),greeting,today);
        }
        // Bound the RemoteViews parcel even with thousands of tasks. The system
        // refresh advances the window without running a background timer.
        int limit=Math.min(count,24);
        int start=count<=limit?0:(int)((System.currentTimeMillis()/1800000L*limit)%count);
        for(int i=0;i<limit;i++){
            JSONObject task=data.open.get((start+i)%count);
            addPage(c,card,data.label(task),task.optString("title"),target(c,"shiyan-task",task.optString("id")));
        }
        return card;
    }

    private static void addPage(Context c,RemoteViews card,String label,String title,PendingIntent tap){
        RemoteViews row=new RemoteViews(c.getPackageName(),R.layout.widget_task);
        row.setTextViewText(R.id.widget_label,label);
        row.setTextViewText(R.id.widget_task,title);
        row.setOnClickPendingIntent(R.id.widget_row,tap);
        row.setContentDescription(R.id.widget_row,label+"，"+title);
        card.addView(R.id.widget_rows,row);
    }
    private static Bitmap ring(Context c,int percent){
        int size=Math.round(39*c.getResources().getDisplayMetrics().density);
        Bitmap bitmap=Bitmap.createBitmap(size,size,Bitmap.Config.ARGB_8888);
        Canvas canvas=new Canvas(bitmap);canvas.scale(size/48f,size/48f);
        Paint paint=new Paint(Paint.ANTI_ALIAS_FLAG);
        paint.setStyle(Paint.Style.STROKE);paint.setStrokeWidth(3.8f);paint.setStrokeCap(Paint.Cap.ROUND);
        paint.setColor(0xffe8d9c9);canvas.drawCircle(24,24,20,paint);
        paint.setColor(0xff9d472a);
        if(percent>0)canvas.drawArc(4,4,44,44,-90,percent*3.6f,false,paint);
        paint.setStyle(Paint.Style.FILL);paint.setColor(0xff352d32);
        paint.setTypeface(Typeface.create("sans-serif-medium",Typeface.NORMAL));
        paint.setTextSize(14);paint.setTextAlign(Paint.Align.CENTER);
        canvas.drawText(percent+"%",24,24-(paint.ascent()+paint.descent())/2,paint);
        return bitmap;
    }
}
