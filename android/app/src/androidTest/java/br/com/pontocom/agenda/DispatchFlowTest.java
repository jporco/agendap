package br.com.pontocom.agenda;

import android.app.*;
import android.content.*;
import android.os.*;
import android.view.*;
import android.view.accessibility.AccessibilityNodeInfo;
import android.widget.*;
import androidx.test.platform.app.InstrumentationRegistry;
import java.io.*;
import java.util.*;
import junit.framework.TestCase;
import org.json.*;

public class DispatchFlowTest extends TestCase {
  final Instrumentation instrument=InstrumentationRegistry.getInstrumentation();
  Context context;Vault vault;MainActivity activity;
  protected void setUp() throws Exception {
    assertTrue(Build.HARDWARE.contains("ranchu")||Build.HARDWARE.contains("goldfish"));
    context=instrument.getTargetContext();vault=new Vault(context);
    context.stopService(new Intent(context,DispatchService.class));
    long end=System.currentTimeMillis()+30000;
    while(OfflineSync.running&&System.currentTimeMillis()<end)Thread.sleep(50);
    vault.put("server","http://10.0.2.2:8021");vault.put("api_key","android-qa-key-only-not-for-production-123456789");
    JSONObject login=(JSONObject)new Api(vault).request("POST","/api/mobile/login/",new JSONObject().put("username","mobileqa").put("password","QA-only-test-934873!").put("api_key",vault.get("api_key")));
    vault.put("token",login.getString("token"));vault.put("user",login.getJSONObject("user").toString());
    vault.put("offline-policy",login.getJSONObject("policy").toString());
    vault.put("sync_retry_at","0");vault.put("server_online","true");
  }
  protected void tearDown() throws Exception {
    if(activity!=null)instrument.runOnMainSync(activity::finish);
    context.stopService(new Intent(context,DispatchService.class));
    super.tearDown();
  }
  void launch() throws Exception {
    activity=(MainActivity)instrument.startActivitySync(new Intent(context,MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
    instrument.waitForIdleSync();
    context.stopService(new Intent(context,DispatchService.class));
  }
  String text(View view) {
    StringBuilder result=new StringBuilder();if(view instanceof TextView)result.append(((TextView)view).getText()).append('\n');
    if(view instanceof ViewGroup)for(int i=0;i<((ViewGroup)view).getChildCount();i++)result.append(text(((ViewGroup)view).getChildAt(i)));
    return result.toString();
  }
  <T> T find(View view,Class<T> type) {
    if(type.isInstance(view))return type.cast(view);
    if(view instanceof ViewGroup)for(int i=0;i<((ViewGroup)view).getChildCount();i++){T result=find(((ViewGroup)view).getChildAt(i),type);if(result!=null)return result;}
    return null;
  }
  View described(View view,String name) {
    if(name.equals(String.valueOf(view.getContentDescription())))return view;
    if(view instanceof ViewGroup)for(int i=0;i<((ViewGroup)view).getChildCount();i++){View result=described(((ViewGroup)view).getChildAt(i),name);if(result!=null)return result;}
    return null;
  }
  String windowText(AccessibilityNodeInfo node){if(node==null)return "";StringBuilder result=new StringBuilder();if(node.getText()!=null)result.append(node.getText()).append('\n');for(int i=0;i<node.getChildCount();i++){AccessibilityNodeInfo child=node.getChild(i);result.append(windowText(child));if(child!=null)child.recycle();}return result.toString();}
  String waitWindow(String contains) throws Exception {
    long until=System.currentTimeMillis()+12000;String value="";
    do{AccessibilityNodeInfo root=instrument.getUiAutomation().getRootInActiveWindow();value=windowText(root);if(root!=null)root.recycle();if(value.contains(contains))return value;Thread.sleep(100);}while(System.currentTimeMillis()<until);
    fail("Window did not contain "+contains+": "+value);return value;
  }
  void screenshot(String name) throws Exception {
    instrument.waitForIdleSync();android.graphics.Bitmap image=instrument.getUiAutomation().takeScreenshot();
    try(FileOutputStream out=new FileOutputStream(new File(context.getFilesDir(),name))){image.compress(android.graphics.Bitmap.CompressFormat.PNG,100,out);}finally{image.recycle();}
  }
  JSONObject job() throws Exception {
    JSONArray rows=(JSONArray)new Api(vault).request("GET","/api/appointments/",null);
    int own=new JSONObject(vault.get("user")).getInt("id");
    for(int i=0;i<rows.length();i++)if(rows.getJSONObject(i).optInt("technician")==own)return (JSONObject)new Api(vault).request("GET","/api/appointments/"+rows.getJSONObject(i).getInt("id")+"/",null);
    throw new IOException("QA has no technician appointment fixture");
  }
  public void testDurationPresetsCustomAndPriceRules() throws Exception {
    assertEquals(12,DurationField.parse("00:12"));assertEquals(60,DurationField.parse("1 hora"));assertEquals(720,DurationField.parse("12:00"));
    for(String invalid:new String[]{"00:00","00:60","12:01","banana"})assertEquals(-1,DurationField.parse(invalid));
    JSONObject fixed=new JSONObject().put("price","90.00");
    assertEquals("90.00",BookingPrice.total(fixed,12,0,"0","100").toString());
    assertEquals("81.00",BookingPrice.total(fixed,12,2,"10","100").toString());
    assertEquals("77.50",BookingPrice.total(fixed,12,1,"12,50","100").toString());
    JSONObject hourly=new JSONObject().put("price","90").put("billing_mode","hourly").put("minimum_minutes",30).put("billing_interval",15).put("tolerance_minutes",5);
    assertEquals("112.50",BookingPrice.total(hourly,72,0,"0","100").toString());
    try{BookingPrice.total(fixed,60,2,"30","20");fail("Discount above company limit");}catch(IllegalArgumentException expected){}
  }
  public void testBookingFormShowsTwoLineServiceAndLiveTotal() throws Exception {
    launch();JSONObject fixed=new JSONObject().put("id",1).put("name","Serviço QA de 90 reais").put("price","90.00").put("billing_mode","fixed");
    instrument.runOnMainSync(()->{try{activity.appointmentForm(new JSONArray().put(fixed));}catch(Exception e){throw new RuntimeException(e);}});
    instrument.waitForIdleSync();
    instrument.runOnMainSync(()->{
      View root=activity.findViewById(android.R.id.content);assertTrue(text(root).contains("Serviço QA de 90 reais"));assertTrue(text(root).contains("Valor total: R$"));assertTrue(text(root).contains("90,00"));
      DurationField duration=find(root,DurationField.class);assertNotNull(duration);duration.input.setText("00:12");try{assertEquals(12,duration.minutes());}catch(Exception e){throw new RuntimeException(e);}
    });
    screenshot("dispatch-booking.png");
  }
  public void testEncryptedSignalsIndependentOfBusinessQueueAndAccount() throws Exception {
    OfflineStore store=OfflineStore.get(context);JSONObject job=job();int before=store.pending();String id=store.queueNotice(job,"QA local aviso criptografado");
    try {
      assertEquals(before,store.pending());assertTrue(store.pendingSignals("notice").toString().contains(id));
      try(android.database.Cursor cursor=store.getReadableDatabase().rawQuery("SELECT body FROM signals WHERE id=?",new String[]{id})){assertTrue(cursor.moveToFirst());assertFalse(cursor.getString(0).contains("QA local aviso criptografado"));}
      String user=vault.get("user");vault.put("user","{\"id\":919191919}");assertEquals(0,store.pendingSignals("notice").length());vault.put("user",user);
    } finally {store.getWritableDatabase().delete("signals","id=?",new String[]{id});}
  }
  public void testDayArrowsRemainResponsiveAndDoNotResetConflictGuard() throws Exception {
    launch();OfflineStore store=OfflineStore.get(context);store.jobs();vault.put("sync_blocked","{\"QA-preserve\":\"conflict\"}");
    long start=SystemClock.uptimeMillis();
    instrument.runOnMainSync(()->{for(int i=0;i<5;i++)activity.changeListDay(1);});
    long elapsed=SystemClock.uptimeMillis()-start;
    android.util.Log.i("AgendaPerf","five_day_arrows_ms="+elapsed);
    assertTrue("Five date changes must not wait for network: "+elapsed,elapsed<2000);
    assertTrue(vault.get("sync_blocked").contains("QA-preserve"));
    screenshot("dispatch-day.png");
  }
  public void testLateNotificationOpensExactJobWithActions() throws Exception {
    launch();JSONObject original=job();JSONObject fake=new JSONObject(original.toString()).put("id",918887).put("status","scheduled").put("starts_at",Gps.iso(System.currentTimeMillis()-120000)).put("ends_at",Gps.iso(System.currentTimeMillis()+3600000)).put("client_name","QA Cliente em atraso");
    OfflineStore store=OfflineStore.get(context);store.saveRemote(fake);
    try {
      DispatchService.checkLate(context,vault,new JSONArray().put(fake));
      android.service.notification.StatusBarNotification found=null;
      for(android.service.notification.StatusBarNotification notice:context.getSystemService(NotificationManager.class).getActiveNotifications())if("late-918887".equals(notice.getTag()))found=notice;
      assertNotNull("Named late notification",found);found.getNotification().contentIntent.send();
      String window=waitWindow("Enviar aviso");assertTrue(window,window.contains("QA Cliente em atraso"));assertTrue(window,window.contains("Iniciar deslocamento"));assertTrue(window,window.contains("Iniciar atendimento"));
      screenshot("dispatch-late.png");
    } finally {store.getWritableDatabase().delete("jobs","id=?",new String[]{"918887"});store.getWritableDatabase().delete("signals","kind='delivery' AND id=?",new String[]{"918887"});context.getSystemService(NotificationManager.class).cancel("late-918887",7);}
  }
  public void testNativeNoticeReachesServerWithoutChangingAppointmentVersion() throws Exception {
    JSONObject job=job();OfflineStore store=OfflineStore.get(context);int before=job.getInt("version");String id=store.queueNotice(job,"QA nativo: vou me atrasar");
    DispatchChannels.flush(context);
    JSONArray remote=(JSONArray)new Api(vault).request("GET","/api/mobile/dispatch-notices/",null);boolean found=false;
    for(int i=0;i<remote.length();i++)if(remote.getJSONObject(i).optString("id").equals(id)){found=true;assertEquals("pending",remote.getJSONObject(i).optString("state"));}
    assertTrue("Native message persisted in QA server",found);vault.put("qa_dispatch_notice_id",id);
    JSONObject fresh=(JSONObject)new Api(vault).request("GET","/api/appointments/"+job.getInt("id")+"/",null);assertEquals(before,fresh.getInt("version"));
  }
  public void testPendingIntentsAreDistinctAndAccountBound() throws Exception {
    PendingIntent update=NotificationRoutes.open(context,"update",0,"Atualizar","update"),late=NotificationRoutes.open(context,"late",123,"Atraso","late-123");
    assertFalse(update.equals(late));assertEquals(NotificationRoutes.account(vault),NotificationRoutes.intent(context,"late",123,"Atraso","late-123").getStringExtra("notice_account"));
  }
}
