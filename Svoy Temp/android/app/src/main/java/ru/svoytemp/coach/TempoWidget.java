package ru.svoytemp.coach;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.content.*;
import android.widget.RemoteViews;
import java.time.LocalDate;
import android.graphics.*;

final class TempoWidget {
    static final String STEPS="ru.svoytemp.widget.STEPS";
    private static final int[] cells={R.id.tw_a,R.id.tw_b,R.id.tw_c};
    private static final int FLAGS=PendingIntent.FLAG_IMMUTABLE|PendingIntent.FLAG_UPDATE_CURRENT;
    private static SharedPreferences prefs(Context c){
        return c.getSharedPreferences("coach_overview_widget",Context.MODE_PRIVATE);
    }
    static void unread(Context c,int count){
        if(prefs(c).getInt("unread",-1)==count)return;
        prefs(c).edit().putInt("unread",count).apply();
        CoachOverviewWidget.refresh(c);
    }
    private static android.graphics.Bitmap mascot;
    static android.graphics.Bitmap foxSprite(Context c){
        if(mascot==null){
            try(java.io.InputStream stream=c.getAssets().open("tower.png")){
                android.graphics.BitmapRegionDecoder decoder=android.graphics.BitmapRegionDecoder.newInstance(stream,false);
                android.graphics.BitmapFactory.Options options=new android.graphics.BitmapFactory.Options();
                options.inSampleSize=2;
                mascot=decoder.decodeRegion(new android.graphics.Rect(934,22,1247,394),options);
                decoder.recycle();
            }catch(java.io.IOException e){android.util.Log.w("TempoWidget","Fox sprite unavailable",e);}
        }
        return mascot;
    }
    static final String SCHEDULE="ru.svoytemp.widget.SCHEDULE";
    static void schedule(Context c,java.util.TreeMap<Long,Long> times,int pending,String details){
        StringBuilder rows=new StringBuilder();
        for(java.util.Map.Entry<Long,Long> slot:times.entrySet()){
            rows.append(slot.getKey()).append(",").append(slot.getValue()).append(";");
        }
        SharedPreferences data=prefs(c);
        if(details.equals(data.getString("details",null)) && rows.toString().equals(data.getString("slots",null)) && pending==data.getInt("pending",-1))return;
        data.edit().putString("details",details).putString("slots",rows.toString()).putInt("pending",pending).apply();
        CoachOverviewWidget.refresh(c);
    }
    static String next(String slots,long now){
        if(slots==null)return "Расписание";
        java.time.ZoneId zone=java.time.ZoneId.of("Europe/Moscow");
        LocalDate today=java.time.Instant.ofEpochMilli(now).atZone(zone).toLocalDate();
        for(String row:slots.split(";")){
            int at=row.indexOf(',');
            if(at<1)continue;
            try{
                long start=Long.parseLong(row.substring(0,at)), end=Long.parseLong(row.substring(at+1));
                if(end<=now)continue;
                java.time.ZonedDateTime date=java.time.Instant.ofEpochMilli(start<=now?end:start).atZone(zone);
                String clock=date.format(java.time.format.DateTimeFormatter.ofPattern("HH:mm"));
                if(start<=now)return "До "+clock;
                LocalDate day=date.toLocalDate();
                return (day.equals(today)?"Сегодня":day.equals(today.plusDays(1))?"Завтра":
                    day.format(java.time.format.DateTimeFormatter.ofPattern("dd.MM")))+" "+clock;
            }catch(NumberFormatException ignored){}
        }
        return "Нет записей";
    }
    static void render(Context c,AppWidgetManager manager,int id){
        android.os.Bundle options=manager.getAppWidgetOptions(id);
        android.appwidget.AppWidgetProviderInfo info=manager.getAppWidgetInfo(id);
        String provider=info==null?"":info.provider.getClassName();
        boolean square=provider.endsWith("$Square"),wide=provider.endsWith("$Wide");
        boolean portrait=c.getResources().getConfiguration().orientation==1;
        int width=options.getInt(portrait?AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH:AppWidgetManager.OPTION_APPWIDGET_MAX_WIDTH,square?160:300);
        int height=options.getInt(portrait?AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT:AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT,square||wide?150:64);
        RemoteViews view=views(c,width,height,System.currentTimeMillis());
        int[][] edges={{R.id.tw_prev0,R.id.tw_next0},{R.id.tw_prev1,R.id.tw_next1},{R.id.tw_prev2,R.id.tw_next2}};
        for(int page=0;page<3;page++)for(int side=0;side<2;side++){
            int target=(page+(side==1?1:2))%3;
            Intent flip=new Intent(c,CoachOverviewWidget.class).setAction(FLIP)
                .setData(android.net.Uri.parse("tempo://widget/"+id+"/page/"+target))
                .putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID,id).putExtra("page",target);
            view.setOnClickPendingIntent(edges[page][side],PendingIntent.getBroadcast(c,0,flip,FLAGS));
        }
        manager.updateAppWidget(id,view);
    }
    static final String FLIP="ru.svoytemp.widget.FLIP";
    static RemoteViews views(Context c,int width,int height,long now){
        RemoteViews v=new RemoteViews(c.getPackageName(),R.layout.tempo_widget);
        SharedPreferences data=prefs(c);
        boolean coach=BuildConfig.COACH_EDITION;
        int pending=data.getInt("pending",-1), unread=data.getInt("unread",-1);
        String slots=data.getString("slots",null), slot=next(slots,now);
        int space=slot.indexOf(' ');
        boolean hasTime=slot.contains(":");
        String detail="Открыть расписание";
        if(hasTime){
            detail="Тренировка";
            try{
                org.json.JSONObject info=new org.json.JSONObject(data.getString("details","{}"));
                for(String pair:slots.split(";")){
                    String[] range=pair.split(",");
                    if(range.length!=2||Long.parseLong(range[1])<=now)continue;
                    org.json.JSONArray item=info.optJSONArray(range[0]);
                    if(item!=null)detail=(item.optString(0).isEmpty()?"Тренировка":item.optString(0))+" · "+item.optInt(1)+" мин";
                    break;
                }
            }catch(org.json.JSONException|NumberFormatException ignored){}
        }
        boolean steps=PhoneSteps.enabled(c)&&PhoneSteps.permitted(c);
        String count=java.text.NumberFormat.getIntegerInstance(java.util.Locale.forLanguageTag("ru"))
            .format(PhoneSteps.history(c).getLong(LocalDate.now().toString(),0));
        String[][] cards={
            {hasTime?(slot.startsWith("До ")?"Идёт до":slot.substring(0,space)):"Тренировки",
             hasTime?slot.substring(space+1):pending>0?"Заявки: "+pending:slot,detail},
            coach?new String[]{"Заявки",pending<0?"Открыть":String.valueOf(pending),pending==0?"Все разобраны":"Без ответа"}:
                  new String[]{"Шаги за день",steps?count:"Включить",steps?"Моя активность":"Шагомер"},
            {"Сообщения",unread<0?"Чаты":String.valueOf(unread),unread==0?"Всё прочитано":unread<0?"Открыть чаты":"Непрочитанных"}
        };
        for(int i=0;i<3;i++){
            Intent open=new Intent(c,CoachActivity.class).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP|Intent.FLAG_ACTIVITY_CLEAR_TOP);
            if(i==2)open.putExtra(ChatNotificationJob.OPEN_CHATS,true);
            else if(i==1&&!coach)open.putExtra(STEPS,true);
            else open.putExtra(SCHEDULE,i==1?"requests":"all");
            v.setImageViewBitmap(cells[i],draw(c,width,height,i,cards[i]));
            v.setContentDescription(cells[i],android.text.TextUtils.join(", ",cards[i]));
            v.setOnClickPendingIntent(cells[i],PendingIntent.getActivity(c,840+i,open,FLAGS));
        }
        return v;
    }
    private static Bitmap mountains,foxes;
    private static Bitmap asset(Context c,String name,int sample){
        try(java.io.InputStream in=c.getAssets().open(name)){
            BitmapFactory.Options opts=new BitmapFactory.Options();
            opts.inSampleSize=sample;
            return BitmapFactory.decodeStream(in,null,opts);
        }catch(java.io.IOException e){throw new IllegalStateException(e);}
    }
    private static float fit(Paint paint,String text,float size,float width){
        paint.setTextSize(size);
        paint.setTextSize(size*Math.min(1,width/Math.max(1,paint.measureText(text))));
        return paint.measureText(text);
    }
    private static Bitmap draw(Context c,int width,int height,int index,String[] text){
        int w=Math.max(100,width),h=Math.max(38,height);
        float scale=Math.min(c.getResources().getDisplayMetrics().density,Math.min(900f/w,460f/h));
        Bitmap bitmap=Bitmap.createBitmap(Math.round(w*scale),Math.round(h*scale),Bitmap.Config.ARGB_8888);
        Canvas canvas=new Canvas(bitmap);
        canvas.scale(scale,scale);
        boolean strip=h<90, square=w<220;
        float radius=Math.min(24,h*.32f);
        Paint p=new Paint(Paint.ANTI_ALIAS_FLAG|Paint.FILTER_BITMAP_FLAG);
        if(mountains==null)mountains=asset(c,"mountains.png",2);
        if(foxes==null)foxes=asset(c,"fox-team.webp",1);
        BitmapShader bg=new BitmapShader(mountains,Shader.TileMode.CLAMP,Shader.TileMode.CLAMP);
        Matrix matrix=new Matrix();
        float zoom=Math.max(w/(float)mountains.getWidth(),h/(float)mountains.getHeight());
        matrix.setScale(zoom,zoom);
        matrix.postTranslate((w-mountains.getWidth()*zoom)/2,(h-mountains.getHeight()*zoom)*.80f);
        bg.setLocalMatrix(matrix);
        p.setShader(bg);
        canvas.drawRoundRect(0,0,w,h,radius,radius,p);
        p.setShader(new LinearGradient(0,0,w,0,0xe5f5faff,0x14eaf6ff,Shader.TileMode.CLAMP));
        canvas.drawRoundRect(0,0,w,h,radius,radius,p);
        p.setShader(null);
        int pose=index==0?2:index==1?0:1;
        float size=Math.min(h*.98f,w*(square?.30f:.39f));
        canvas.drawBitmap(foxes,new Rect(320*pose,0,320*(pose+1),320),new RectF(w-size-3,h-size,w-3,h),p);
        float x=Math.min(w*.32f,34);
        float room=Math.max(26,w-size-x-6);
        int navy=0xff112b4b;
        p.setTypeface(Typeface.DEFAULT_BOLD);
        if(strip && w>=218){
            p.setColor(navy);
            fit(p,text[1],h*.44f,room*.42f);
            canvas.drawText(text[1],x,h*.46f-(p.ascent()+p.descent())/2,p);
            float left=x+room*.46f;
            fit(p,text[0],Math.min(16,h*.26f),room*.54f);
            canvas.drawText(text[0],left,h*.39f,p);
            p.setTypeface(Typeface.DEFAULT);
            fit(p,text[2],Math.min(14,h*.235f),room*.54f);
            canvas.drawText(text[2],left,h*.73f,p);
        }else{
            float top=h*.09f;
            float tagH=Math.min(29,h*.2f);
            float tw=fit(p,text[0],tagH*.53f,w-2*x-18);
            p.setColor(0xeaffffff);
            canvas.drawRoundRect(x,top,x+tw+16,top+tagH,tagH/2,tagH/2,p);
            p.setColor(navy);
            canvas.drawText(text[0],x+8,top+(tagH-p.ascent()-p.descent())/2,p);
            fit(p,text[1],Math.min(48,h*.26f),square?w-2*x:room+4);
            canvas.drawText(text[1],x,h*.57f,p);
            if(square)x=12;
            fit(p,text[2],Math.min(17,h*.1f),square?w-size-x-6:room);
            canvas.drawText(text[2],x,h*.76f,p);
        }
        for(int i=0;i<3;i++){
            p.setColor(i==index?0xffdc5d13:0x66335372);
            canvas.drawCircle(x+4+i*10,h-(strip?4:Math.min(15,h*.09f)),i==index?2.7f:2,p);
        }
        return bitmap;
    }
}
