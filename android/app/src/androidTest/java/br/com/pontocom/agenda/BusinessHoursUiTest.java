package br.com.pontocom.agenda;

import android.app.*;
import android.content.*;
import android.view.*;
import android.widget.*;
import androidx.test.platform.app.InstrumentationRegistry;
import junit.framework.TestCase;
import org.json.*;

public class BusinessHoursUiTest extends TestCase {
  public void testDayFlagsAndOptionalObservationWithoutOnCallTimes() throws Exception {
    JSONObject client=new JSONObject().put("business_hours",new JSONObject().put("0",new JSONArray().put(new JSONObject().put("open","08:00").put("close","12:00"))))
        .put("business_on_call_days",new JSONArray().put(0).put(6)).put("business_hours_note","Plantão somente de madrugada");
    JSONObject hours=BusinessHours.forClient(client,"");
    java.text.SimpleDateFormat date=new java.text.SimpleDateFormat("yyyy-MM-dd HH:mm",java.util.Locale.US);date.setTimeZone(java.util.TimeZone.getTimeZone("America/Sao_Paulo"));
    assertEquals("Aberto",BusinessHours.status(hours,date.parse("2026-10-12 09:00").getTime()));
    assertEquals("Plantão disponível",BusinessHours.status(hours,date.parse("2026-10-12 03:00").getTime()));
    assertEquals("Fechado",BusinessHours.status(hours,date.parse("2026-10-13 03:00").getTime()));
    assertEquals("08:00 – 12:00 — Plantão disponível",BusinessHours.periods(hours,0));
    assertEquals("Fechado — Plantão disponível",BusinessHours.periods(hours,6));
    assertTrue(BusinessHours.schedule(hours).endsWith("Plantão somente de madrugada"));
    assertEquals(1,client.getJSONObject("business_hours").length());
  }
  public void testStatusMidnightOnCallAndClosingBoundary() throws Exception {
    JSONObject hours=new JSONObject().put("6",new JSONArray().put(new JSONObject().put("open","22:00").put("close","02:00").put("on_call",true))).put("0",new JSONArray().put(new JSONObject().put("open","09:00").put("close","17:00")));
    java.text.SimpleDateFormat date=new java.text.SimpleDateFormat("yyyy-MM-dd HH:mm",java.util.Locale.US);date.setTimeZone(java.util.TimeZone.getTimeZone("America/Sao_Paulo"));
    assertEquals("Em plantão",BusinessHours.status(hours,date.parse("2026-10-12 01:00").getTime()));assertEquals("Aberto",BusinessHours.status(hours,date.parse("2026-10-12 09:00").getTime()));assertEquals("Fechado",BusinessHours.status(hours,date.parse("2026-10-12 17:00").getTime()));
  }
  ImageButton clock(View node){
    if(node instanceof ImageButton && node.getContentDescription()!=null && node.getContentDescription().toString().startsWith("Horários do cliente:"))return (ImageButton)node;
    if(node instanceof ViewGroup)for(int i=0;i<((ViewGroup)node).getChildCount();i++){ImageButton found=clock(((ViewGroup)node).getChildAt(i));if(found!=null)return found;}
    return null;
  }
  boolean contains(View node,String value){
    if(node instanceof TextView && value.contentEquals(((TextView)node).getText()))return true;
    if(node instanceof ViewGroup)for(int i=0;i<((ViewGroup)node).getChildCount();i++)if(contains(((ViewGroup)node).getChildAt(i),value))return true;
    return false;
  }
  public void testNativeClockLeftOfNameDialogAndDisabledClient() throws Exception {
    nativeUi("light");
  }
  public void testNativeDarkClockAndHoursDialog() throws Exception {
    nativeUi("dark");
  }
  void nativeUi(String theme) throws Exception {
    Instrumentation instrument=InstrumentationRegistry.getInstrumentation();Context context=instrument.getTargetContext();Vault vault=new Vault(context);
    String token=vault.get("token"),priorTheme=vault.get("theme");vault.put("token","");vault.put("theme",theme);context.stopService(new Intent(context,DispatchService.class));
    MainActivity activity=(MainActivity)instrument.startActivitySync(new Intent(context,MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
    JSONObject hours=new JSONObject().put("0",new JSONArray().put(new JSONObject().put("open","09:00").put("close","17:00"))).put("5",new JSONArray().put(new JSONObject().put("open","08:00").put("close","12:00").put("on_call",true)));
    JSONObject job=new JSONObject().put("id",990001).put("identifier","QA").put("status","completed").put("client_name","Cliente QA horários").put("starts_at","2026-10-11T09:00:00-03:00").put("ends_at","2026-10-11T10:00:00-03:00").put("client_business_hours_enabled",true).put("client_business_hours",hours).put("client_business_on_call_days",new JSONArray().put(6)).put("client_business_hours_note","Plantão somente de madrugada");
    try{
      instrument.runOnMainSync(()->{
        activity.detail(job);
        ImageButton clock=clock(activity.getWindow().getDecorView());assertNotNull(clock);
        ViewGroup row=(ViewGroup)clock.getParent();assertSame(clock,row.getChildAt(0));assertEquals("Cliente QA horários",((TextView)row.getChildAt(1)).getText().toString());
        int children=row.getChildCount();clock.performClick();assertNotNull(activity.businessHoursDialog);
        assertTrue(contains(activity.businessHoursDialog.getWindow().getDecorView(),"09:00 – 17:00"));assertTrue(contains(activity.businessHoursDialog.getWindow().getDecorView(),"08:00 – 12:00 · Plantão"));assertTrue(contains(activity.businessHoursDialog.getWindow().getDecorView(),"Domingo"));assertEquals(children,row.getChildCount());
        assertTrue(contains(activity.businessHoursDialog.getWindow().getDecorView(),"Fechado — Plantão disponível"));assertTrue(contains(activity.businessHoursDialog.getWindow().getDecorView(),"Plantão somente de madrugada"));
      });
      instrument.waitForIdleSync();
      instrument.getUiAutomation().waitForIdle(400,5000);
      android.graphics.Bitmap screenshot=instrument.getUiAutomation().takeScreenshot();assertNotNull(screenshot);
      try(java.io.FileOutputStream out=new java.io.FileOutputStream(new java.io.File(context.getExternalCacheDir(),"hours-"+theme+".png"))){screenshot.compress(android.graphics.Bitmap.CompressFormat.PNG,100,out);}finally{screenshot.recycle();}
      instrument.runOnMainSync(()->{
        activity.businessHoursDialog.getButton(AlertDialog.BUTTON_POSITIVE).performClick();
      });
      instrument.waitForIdleSync();
      instrument.runOnMainSync(()->{
        assertNull(activity.businessHoursDialog);
        activity.login();activity.jobButton(job);assertNotNull(clock(activity.getWindow().getDecorView()));
        try{job.put("client_business_hours_enabled",false);}catch(Exception e){throw new RuntimeException(e);}
        activity.detail(job);assertNull(clock(activity.getWindow().getDecorView()));
      });
    }finally{instrument.runOnMainSync(activity::finish);context.stopService(new Intent(context,DispatchService.class));vault.put("token",token);vault.put("theme",priorTheme);}
  }
  public void testPendingExecutionReceivesHoursAndOneTimeMetadataRefresh() throws Exception {
    Context context=InstrumentationRegistry.getInstrumentation().getTargetContext();context.stopService(new Intent(context,DispatchService.class));
    Vault vault=new Vault(context);OfflineStore store=OfflineStore.get(context);
    String[] keys={"server","user","token","offline-manifest","offline-cache-scope","offline-policy"};String[] prior=new String[keys.length];for(int i=0;i<keys.length;i++)prior[i]=vault.get(keys[i]);
    String scope="";
    try{
      vault.put("token","");vault.put("server","http://127.0.0.1:8021");JSONObject user=new JSONObject().put("id",990192);vault.put("user",user.toString());
      JSONObject remote=new JSONObject().put("id",990192).put("version",1).put("status","scheduled").put("offline_ticket","QA-only-ticket").put("client_business_hours_enabled",false);
      store.saveRemote(remote);
      verifyPendingHours(store,vault,remote,user);
      scope=vault.get("offline-cache-scope");
    }finally{
      if(!scope.isEmpty()){store.getWritableDatabase().delete("outbox","scope=?",new String[]{scope});store.getWritableDatabase().delete("jobs","scope=?",new String[]{scope});vault.put("offline-hours-cache-"+scope,"");vault.put("offline-epoch-"+scope,"");}
      for(int i=0;i<keys.length;i++)vault.put(keys[i],prior[i]);
    }
  }
  void verifyPendingHours(OfflineStore store,Vault vault,JSONObject remote,JSONObject user) throws Exception {
      store.enqueue(remote,"transition",new JSONObject().put("status","working"),null);String uuid=store.batch().get(0);
      JSONObject hours=new JSONObject().put("0",new JSONArray().put(new JSONObject().put("open","09:00").put("close","17:00")));
      remote.put("client_business_hours_enabled",true).put("client_business_hours",hours).put("client_business_on_call_days",new JSONArray().put(0)).put("client_business_hours_note","Plantão somente de madrugada");
      JSONObject manifest=new JSONObject().put("990192","hours-new");
      store.mergeChanges(new JSONObject().put("epoch",1).put("manifest",manifest).put("appointments",new JSONArray().put(remote)).put("policy",new JSONObject()).put("user",user));
      String scope=vault.get("offline-cache-scope");
      assertEquals("working",store.job(990192).getString("status"));assertEquals(1,store.pending());assertEquals(uuid,store.operation(uuid).getString("id"));
      assertTrue(store.job(990192).getBoolean("client_business_hours_enabled"));assertEquals(hours.toString(),store.job(990192).getJSONObject("client_business_hours").toString());
      assertEquals("[0]",store.job(990192).getJSONArray("client_business_on_call_days").toString());assertEquals("Plantão somente de madrugada",store.job(990192).getString("client_business_hours_note"));
      assertEquals(manifest.toString(),store.manifest().toString());
      vault.put("offline-hours-cache-"+scope,"");assertEquals(0,store.manifest().length());assertEquals(1,store.pending());
      store.mergeChanges(new JSONObject().put("epoch",1).put("manifest",manifest).put("appointments",new JSONArray().put(remote)).put("policy",new JSONObject()).put("user",user));
      assertEquals(manifest.toString(),store.manifest().toString());
      store.enqueue(store.job(990192),"transition",new JSONObject().put("status","paused"),null);JSONObject next=store.operation(store.batch().get(1));assertEquals(uuid,next.getString("previous_id"));
  }
}
