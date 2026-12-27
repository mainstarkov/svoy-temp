package ru.svoytemp.coach;
public class WidgetTest extends android.app.Instrumentation {
    boolean authFlow,sports,basic,flow;
    boolean release,metro,map,city,pin,homeMap,phoneMap; public void onCreate(android.os.Bundle args){authFlow=args!=null&&"yes".equals(args.getString("authFlow"));sports=args!=null&&"yes".equals(args.getString("sports"));basic=args!=null&&"yes".equals(args.getString("basic"));flow=args!=null&&"yes".equals(args.getString("flow"));phoneMap=args!=null&&"yes".equals(args.getString("phoneMap"));homeMap=args!=null&&"yes".equals(args.getString("homeMap"));pin=args!=null&&"yes".equals(args.getString("pin"));city=args!=null&&"yes".equals(args.getString("city"));map=args!=null&&"yes".equals(args.getString("map"));metro=args!=null&&"yes".equals(args.getString("metro"));release=args!=null&&args.getBoolean("release");start();}
    public void onStart(){if(authFlow)testAuthFlow();else if(sports)testSports();else if(basic)testBasic();else if(flow||homeMap||phoneMap)testHomeMap();else if(pin)testPicker();else if(city)CoachMapTest.run(this,map);else if(metro)MetroPickerTest.run(this,map);else if(release)testRelease();else{testWidget();testPicker();}finish(-1,new android.os.Bundle());}
    void capture(String name){
        android.graphics.Bitmap image=getUiAutomation().takeScreenshot();
        try(java.io.OutputStream out=getTargetContext().openFileOutput(name+".png",0)){
            image.compress(android.graphics.Bitmap.CompressFormat.PNG,95,out);
        }catch(Exception e){throw new AssertionError(e);}
        finally{image.recycle();}
    }

    private android.view.View find(android.view.View root,String label){
        java.util.ArrayList<android.view.View> hits=new java.util.ArrayList<>();
        root.findViewsWithText(hits,label,android.view.View.FIND_VIEWS_WITH_TEXT);
        for(android.view.View hit:hits)if(hit.isShown())return hit;
        throw new AssertionError(label);
    }
    private android.widget.EditText firstInput(android.view.View view){
        if(view instanceof android.widget.EditText)return (android.widget.EditText)view;
        if(view instanceof android.view.ViewGroup){
            android.view.ViewGroup group=(android.view.ViewGroup)view;
            for(int i=0;i<group.getChildCount();i++){
                android.widget.EditText input=firstInput(group.getChildAt(i));
                if(input!=null)return input;
            }
        }
        return null;
    }
    private void testAuthFlow(){
        CoachActivity a=(CoachActivity)startActivitySync(new android.content.Intent(getTargetContext(),CoachActivity.class).addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK));
        android.view.View root=a.getWindow().getDecorView();
        runOnMainSync(()->{
            try{
                java.lang.reflect.Method entry=CoachActivity.class.getDeclaredMethod(BuildConfig.COACH_EDITION?"coachEntry":"athleteEntry");
                entry.setAccessible(true);
                entry.invoke(a);
                find(root,"Создать аккаунт").performClick();
                find(root,"Уже есть аккаунт? Войти").performClick();
                android.widget.EditText email=firstInput(root);
                email.setText("bad");
                find(root,"Получить код").performClick();
                if(email.getError()==null)throw new AssertionError("Invalid address");
                email.setText("test@example.org");
                find(root,"Создать аккаунт").performClick();
                find(root,"test@example.org");
                java.lang.reflect.Method mail=CoachActivity.class.getDeclaredMethod("mailCode",org.json.JSONObject.class,Runnable.class);
                mail.setAccessible(true);
                mail.invoke(a,new org.json.JSONObject().put("email","test@example.org").put("resendAt",System.currentTimeMillis()+60000),(Runnable)()->{});
                if(find(root,"Повторить через").isEnabled())throw new AssertionError("Early resend");
                android.widget.EditText code=firstInput(root);
                code.setText("12");
                code.onEditorAction(android.view.inputmethod.EditorInfo.IME_ACTION_DONE);
                if(code.getError()==null)throw new AssertionError("Short code");
            }catch(Exception e){throw new AssertionError(e);}
        });
        android.os.SystemClock.sleep(700);
        capture("authFlow");
        runOnMainSync(a::finish);
    }

    private void testSports(){
        CoachActivity a=(CoachActivity)startActivitySync(new android.content.Intent(getTargetContext(),CoachActivity.class).addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK));
        android.view.View root=a.getWindow().getDecorView();
        runOnMainSync(()->{
            try{
                java.lang.reflect.Field role=CoachActivity.class.getDeclaredField("role");
                role.setAccessible(true);
                role.set(a,java.lang.Enum.valueOf(role.getType().asSubclass(Enum.class),"ATHLETE"));
                java.lang.reflect.Method method=CoachActivity.class.getDeclaredMethod("pickSport");
                method.setAccessible(true);
                method.invoke(a);
            }catch(Exception e){throw new AssertionError(e);}
        });
        android.os.SystemClock.sleep(1200);
        capture("sports");
        runOnMainSync(()->{
            android.widget.ListView list=(android.widget.ListView)find(root,"Бокс").getParent();
            if(list.getCount()<368)throw new AssertionError(list.getCount());
            android.widget.LinearLayout panel=(android.widget.LinearLayout)list.getParent();
            android.widget.EditText query=null;
            for(int i=0;i<panel.getChildCount();i++)if(panel.getChildAt(i) instanceof android.widget.EditText)query=(android.widget.EditText)panel.getChildAt(i);
            query.setText("пинг-понг");
            if(list.getCount()!=1||!"Настольный теннис".equals(list.getItemAtPosition(0)))throw new AssertionError("alias");
            query.setText("мой спорт");
            find(root,"Ничего не найдено").performClick();
        });
        android.os.SystemClock.sleep(800);
        capture("custom");
        runOnMainSync(a::finish);
    }

    private void awaitLabel(android.view.View root,String label){
        long until=android.os.SystemClock.uptimeMillis()+6000;
        boolean[] found={false};
        do {
            runOnMainSync(()->{
                try{find(root,label);found[0]=true;}catch(AssertionError ignored){}
            });
            if(found[0])return;
            android.os.SystemClock.sleep(60);
        }while(android.os.SystemClock.uptimeMillis()<until);
        throw new AssertionError(label);
    }
    private void testBasic(){
        CoachActivity a=(CoachActivity)startActivitySync(new android.content.Intent(getTargetContext(),CoachActivity.class).addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK));
        android.view.View root=a.getWindow().getDecorView();
        for(String edition:new String[]{"ATHLETE","COACH"}){
            runOnMainSync(()->{
                try{
                    java.lang.reflect.Field role=CoachActivity.class.getDeclaredField("role");
                    role.setAccessible(true);
                    role.set(a,java.lang.Enum.valueOf(role.getType().asSubclass(Enum.class),edition));
                    java.lang.reflect.Field state=CoachActivity.class.getDeclaredField("state");
                    state.setAccessible(true);
                    org.json.JSONObject person=new org.json.JSONObject().put("firstName","Иван").put("lastName","Иванов").put("sport","Бокс").put("preferredMetro","Динамо").put("place","Динамо").put("birthYear",1990);
                    person.put("metroStops",new org.json.JSONArray()
                        .put(new org.json.JSONObject().put("name","Каширская").put("line","Замоскворецкая"))
                        .put(new org.json.JSONObject().put("name","Каширская").put("line","Большая кольцевая линия")));
                    state.set(a,new org.json.JSONObject().put("user",person).put("ownCoach",person));
                    java.lang.reflect.Method method=CoachActivity.class.getDeclaredMethod("basicProfile",boolean.class,boolean.class);
                    method.setAccessible(true);
                    method.invoke(a,true,false);
                }catch(Exception e){throw new AssertionError(e);}
            });
            android.os.SystemClock.sleep(900);
            capture("basic"+edition);
            int i=0;
            for(String label:new String[]{"Далее · Год рождения","Далее · Спорт","Далее · Метро","Проверить данные"}){
                runOnMainSync(()->find(root,label).performClick());
                String expected="Шаг "+(++i+1)+" из 5";
                boolean[] ok={false};
                for(int n=0;n<80&&!ok[0];n++){
                    android.os.SystemClock.sleep(125);
                    runOnMainSync(()->{try{find(root,expected);ok[0]=true;}catch(AssertionError ignored){}});
                }
                if(!ok[0])throw new AssertionError(expected);
                if(i==3){
                    awaitLabel(root,"60%");
                    runOnMainSync(()->{
                        android.view.ViewGroup items=(android.view.ViewGroup)find(root,"Основная").getParent().getParent().getParent();
                        if(items.getChildCount()!=2)throw new AssertionError("Two lines expected");
                        android.view.ViewGroup first=(android.view.ViewGroup)items.getChildAt(0);
                        first.getChildAt(first.getChildCount()-1).performClick();
                        if(items.getChildCount()!=1)throw new AssertionError("Remove only one line");
                        find(root,"Основная");
                        find(root,"Каширская");
                    });
                }
            }
            awaitLabel(root,"80%");
            capture("check"+edition);
            runOnMainSync(()->{find(root,"Сохранить профиль");find(root,"ФИО · Иванов Иван").performClick();find(root,"Имя");});
        }
        runOnMainSync(a::finish);
    }

    private void testHomeMap(){
        CoachActivity a=(CoachActivity)startActivitySync(new android.content.Intent(getTargetContext(),CoachActivity.class).addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK));
        runOnMainSync(()->{
            try {
                java.lang.reflect.Field role=CoachActivity.class.getDeclaredField("role");
                role.setAccessible(true);
                role.set(a,java.lang.Enum.valueOf(role.getType().asSubclass(Enum.class),phoneMap?"COACH":"ATHLETE"));
                if(phoneMap){
                    java.lang.reflect.Field api=CoachActivity.class.getDeclaredField("api");
                    api.setAccessible(true);
                    api.set(a,new SvoyApi("https://coach.svtp.duckdns.org"));
                    java.lang.reflect.Method phone=CoachActivity.class.getDeclaredMethod("coachPhoneNumber",Runnable.class,Runnable.class);
                    phone.setAccessible(true);
                    phone.invoke(a,(Runnable)()->{},null);
                    return;
                }
                if(flow){
                    java.lang.reflect.Field account=CoachActivity.class.getDeclaredField("account");
                    account.setAccessible(true);
                    account.set(a,new org.json.JSONObject());
                }
                java.lang.reflect.Method method=CoachActivity.class.getDeclaredMethod("home");
                method.setAccessible(true);
                method.invoke(a);
            } catch(Exception e){throw new AssertionError(e);}
        });
        if(flow){
            android.os.SystemClock.sleep(1200);
            capture("home");
            runOnMainSync(()->{
                android.view.View root=a.getWindow().getDecorView();
                for(String label:new String[]{"Главная","Активность","Чаты","Профиль","Настройки","Расписание","Заявки на тренировку","Подобрать по спорту и метро"}){
                    java.util.ArrayList<android.view.View> hits=new java.util.ArrayList<>();
                    root.findViewsWithText(hits,label,android.view.View.FIND_VIEWS_WITH_TEXT);
                    if(hits.isEmpty())throw new AssertionError(label);
                    if(label.startsWith("Подобрать")&&!hits.get(0).performClick())throw new AssertionError("search");
                }
            });
            android.os.SystemClock.sleep(900);
            capture("sport");
            runOnMainSync(a::finish);
            return;
        }

        if(phoneMap){
            java.util.concurrent.CountDownLatch checked=new java.util.concurrent.CountDownLatch(1);
            for(int i=0;i<48&&checked.getCount()!=0;i++){
                android.os.SystemClock.sleep(500);
                runOnMainSync(()->{
                    java.util.ArrayList<android.view.View> matches=new java.util.ArrayList<>();
                    a.getWindow().getDecorView().findViewsWithText(matches,"SMS временно недоступны",android.view.View.FIND_VIEWS_WITH_TEXT);
                    if(!matches.isEmpty()&&!matches.get(0).isEnabled())checked.countDown();
                });
            }
            android.os.SystemClock.sleep(1000);
            capture("methods");
        }else android.os.SystemClock.sleep(3500);
        runOnMainSync(()->{
            java.util.ArrayList<android.view.View> matches=new java.util.ArrayList<>();
            if(phoneMap){
                a.getWindow().getDecorView().findViewsWithText(matches,"SMS временно недоступны",android.view.View.FIND_VIEWS_WITH_TEXT);
                if(matches.isEmpty()||matches.get(0).isEnabled())throw new AssertionError("SMS status");
                matches.clear();
            }
            a.getWindow().getDecorView().findViewsWithText(matches,phoneMap?"Карта Москвы · 2ГИС":"Тренеры на карте 2ГИС",android.view.View.FIND_VIEWS_WITH_TEXT);
            if(matches.isEmpty()||!matches.get(0).performClick())throw new AssertionError("map button");
        });
        java.util.concurrent.CountDownLatch loaded=new java.util.concurrent.CountDownLatch(1);
        for(int i=0;i<40&&loaded.getCount()!=0;i++){
            android.os.SystemClock.sleep(800);
            runOnMainSync(()->{
                CoachMapView map=a.getWindow().getDecorView().findViewWithTag("interactive-coach-map");
                if(map!=null)map.evaluateJavascript("document.getElementById('status')?.hidden===true",v->{if("true".equals(v))loaded.countDown();});
            });
        }
        if(loaded.getCount()!=0){capture("coachMap");throw new AssertionError("Home map unavailable");}
        android.os.SystemClock.sleep(5000);
        if(homeMap){
            capture("coachMap");
            runOnMainSync(()->{
                CoachMapView map=a.getWindow().getDecorView().findViewWithTag("interactive-coach-map");
                map.evaluateJavascript("document.querySelector('.pin.demo img')?.click()",null);
            });
            android.os.SystemClock.sleep(2200);
            capture("coachExample");
        }
        if(phoneMap){
            capture("moscow");
            runOnMainSync(()->{
                CoachMapView map=a.getWindow().getDecorView().findViewWithTag("interactive-coach-map");
                int[] pos=new int[2];
                map.getLocationOnScreen(pos);
                android.util.Log.i("MapQA","Map height "+map.getHeight());
            });
            android.util.DisplayMetrics dm=a.getResources().getDisplayMetrics();
            long now=android.os.SystemClock.uptimeMillis();
            for(int action:new int[]{0,1})sendPointerSync(android.view.MotionEvent.obtain(now,now+action*50,action,dm.widthPixels*.46f,dm.heightPixels*.45f,0));
            android.os.SystemClock.sleep(1900);
            capture("point");
            runOnMainSync(()->{
                java.util.ArrayList<android.view.View> matches=new java.util.ArrayList<>();
                a.getWindow().getDecorView().findViewsWithText(matches,"Открыть точку в 2ГИС",android.view.View.FIND_VIEWS_WITH_TEXT);
                if(matches.isEmpty())throw new AssertionError("map tap");
            });
        }
        runOnMainSync(a::finish);
    }
    public void testWidget(){
        android.app.Instrumentation inst=this;
        android.content.Context c=inst.getTargetContext();
        CoachActivity a=(CoachActivity)inst.startActivitySync(new android.content.Intent(c,CoachActivity.class).addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK));
        inst.runOnMainSync(()->{
            long now=java.time.Instant.parse("2026-12-20T08:00:00Z").toEpochMilli();
            long start=now+27000000L, end=start+3600000L;
            String slots=start+","+end+";"+(start+86400000L)+","+(end+86400000L)+";";
            if(!TempoWidget.next(slots,now).equals("Сегодня 18:30")||
                !TempoWidget.next(slots,start).equals("До 19:30")||
                !TempoWidget.next(slots,end).equals("Завтра 18:30")||
                !TempoWidget.next(slots,end+86400000L).equals("Нет записей"))throw new AssertionError();
            android.content.SharedPreferences prefs=c.getSharedPreferences("coach_overview_widget",0);
            prefs.edit().putString("details","{\""+start+"\":[\"Бег\",60]}").putString("slots",slots).putInt("pending",3).putInt("unread",5).apply();
            for(int width:new int[]{300,160,320}){
                android.view.View v=TempoWidget.views(c,width,width==300?64:160,now).apply(a,null);
                android.widget.ViewFlipper flipper=v.findViewById(R.id.tw_pages);
                flipper.setInAnimation(null);
                flipper.setOutAnimation(null);
                flipper.showPrevious();
                if(flipper.getDisplayedChild()!=2)throw new AssertionError();
                flipper.showNext();
                if(flipper.getDisplayedChild()!=0)throw new AssertionError();
                if(width==320)flipper.showPrevious();
                if(width==300)flipper.showNext();
                float scale=c.getResources().getDisplayMetrics().density;
                int w=Math.round(width*scale),h=Math.round((width==300?64:160)*scale);
                v.measure(android.view.View.MeasureSpec.makeMeasureSpec(w,1073741824),android.view.View.MeasureSpec.makeMeasureSpec(h,1073741824));
                v.layout(0,0,w,h);
                android.graphics.Bitmap image=android.graphics.Bitmap.createBitmap(w,h,android.graphics.Bitmap.Config.ARGB_8888);
                v.draw(new android.graphics.Canvas(image));
                for(int id:new int[]{R.id.tw_a,R.id.tw_b,R.id.tw_c})if(!v.findViewById(id).isClickable())throw new AssertionError();
                try(java.io.OutputStream out=c.openFileOutput("widget"+width+".png",0)){
                    image.compress(android.graphics.Bitmap.CompressFormat.PNG,100,out);
                }catch(Exception e){throw new AssertionError(e);}
            }
            android.view.View live=TempoWidget.views(c,300,64,now).apply(a,null);
            a.setContentView(live);
            prefs.edit().clear().apply();
            if(TempoWidget.foxSprite(a)==null)throw new AssertionError();
        });
        android.os.SystemClock.sleep(9000);
        inst.runOnMainSync(()->{
            android.widget.ViewFlipper flipper=a.findViewById(R.id.tw_pages);
            if(flipper.getDisplayedChild()!=1)throw new AssertionError("Auto flip");
            a.finish();
        });
    }
    public void testRelease(){
        CoachActivity a=(CoachActivity)startActivitySync(new android.content.Intent(getTargetContext(),CoachActivity.class).addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK));
        runOnMainSync(()->{
            try{
                java.lang.reflect.Method method=CoachActivity.class.getDeclaredMethod("showUpdatePrompt",String.class,String.class,int.class,String.class,org.json.JSONArray.class);
                method.setAccessible(true);
                method.invoke(a,"","athlete",165,"1.50.21",new org.json.JSONArray().put("Уведомления о новых сообщениях").put("Новый фон экрана обновления"));
                java.lang.reflect.Field field=CoachActivity.class.getDeclaredField("updatePrompt");
                field.setAccessible(true);
                if(!((android.app.Dialog)field.get(a)).isShowing())throw new AssertionError();
            }catch(Exception e){throw new AssertionError(e);}
        });
        android.os.SystemClock.sleep(1500);
        try(java.io.OutputStream out=a.openFileOutput("release.png",0)){getUiAutomation().takeScreenshot().compress(android.graphics.Bitmap.CompressFormat.PNG,100,out);}catch(Exception e){throw new AssertionError(e);}
        runOnMainSync(a::finish);
    }
    public void testChat(){
        CoachActivity a=(CoachActivity)startActivitySync(new android.content.Intent(getTargetContext(),CoachActivity.class).addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK));
        android.os.SystemClock.sleep(1200);
        runOnMainSync(()->{
            try{
                Class<?> type=CoachActivity.class;
                java.lang.reflect.Method choose=type.getDeclaredMethod("chooseChatTone");
                choose.setAccessible(true);
                android.app.AlertDialog d=(android.app.AlertDialog)choose.invoke(a);
                android.widget.ListView list=d.getListView();
                java.lang.reflect.Field field=type.getDeclaredField("messageSound");
                field.setAccessible(true);
                for(int i=0;i<3;i++){
                    list.performItemClick(null,i,i);
                    android.media.MediaPlayer player=(android.media.MediaPlayer)field.get(a);
                    if(player==null||player.getDuration()<=0)throw new AssertionError();
                }
                d.getButton(-1).performClick();
            }catch(Exception e){throw new AssertionError(e);}
        });
        waitForIdleSync();
        runOnMainSync(()->{
            try{
                if(a.getPreferences(0).getInt("chatTone",-1)!=2)throw new AssertionError();
                java.lang.reflect.Method inbox=CoachActivity.class.getDeclaredMethod("inbox");
                inbox.setAccessible(true);
                inbox.invoke(a);
            }catch(Exception e){throw new AssertionError(e);}
        });
        android.os.SystemClock.sleep(900);
        runOnMainSync(()->{
            android.view.View v=a.findViewById(android.R.id.content);
            android.graphics.Bitmap image=android.graphics.Bitmap.createBitmap(v.getWidth(),v.getHeight(),android.graphics.Bitmap.Config.ARGB_8888);
            v.draw(new android.graphics.Canvas(image));
            try(java.io.OutputStream out=a.openFileOutput("inbox.png",0)){
                image.compress(android.graphics.Bitmap.CompressFormat.PNG,100,out);
            }catch(Exception e){throw new AssertionError(e);}
            a.finish();
        });
    }
    public void testPicker(){
        CoachActivity a=(CoachActivity)startActivitySync(new android.content.Intent(getTargetContext(),CoachActivity.class).addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK));
        runOnMainSync(()->{
            try{
                android.appwidget.AppWidgetManager manager=android.appwidget.AppWidgetManager.getInstance(a);
                for(Class<?> type:CoachOverviewWidget.TYPES){
                    android.content.ComponentName name=new android.content.ComponentName(a,type);
                    if(!manager.getInstalledProviders().stream().anyMatch(x->x.provider.equals(name)))throw new AssertionError(name);
                }
                java.lang.reflect.Method method=CoachActivity.class.getDeclaredMethod("pinTempoWidget");
                method.setAccessible(true);
                method.invoke(a);
                if(pin)return;
                for(String label:new String[]{"4×1","4×2","2×2"}){
                    java.util.ArrayList<android.view.View> matches=new java.util.ArrayList<>();
                    a.getWindow().getDecorView().findViewsWithText(matches,label,android.view.View.FIND_VIEWS_WITH_TEXT);
                    android.widget.Button option=null;
                    for(android.view.View match:matches)
                        if(match instanceof android.widget.Button && label.contentEquals(((android.widget.Button)match).getText()))
                            option=(android.widget.Button)match;
                    if(option==null)throw new AssertionError("Missing "+label);
                    if(!option.isSelected())option.performClick();
                    if(!option.isSelected())throw new AssertionError(label);
                    android.view.View v=(android.view.View)a.findViewById(R.id.tw_pages).getParent();
                    if((v.getLayoutParams().height==v.getLayoutParams().width)!=label.equals("2×2"))throw new AssertionError(label);
                }
                a.finish();
            }catch(Exception e){throw new AssertionError(e);}
        });
        if(pin)android.os.SystemClock.sleep(90000);
    }
}
