package br.com.pontocom.agenda;

import android.content.*;
import android.graphics.*;
import android.os.ParcelFileDescriptor;
import androidx.test.platform.app.InstrumentationRegistry;
import java.io.*;
import java.util.*;
import junit.framework.TestCase;
import org.json.*;

/** Isolated QA, separate process runs; no production connection or app-data wipe. */
public class FleetMessageOfflineTest extends TestCase {
  Context c;Vault v;Api api;
  protected void setUp() throws Exception {
    assertTrue(android.os.Build.HARDWARE.contains("ranchu")||android.os.Build.HARDWARE.contains("goldfish"));
    c=InstrumentationRegistry.getInstrumentation().getTargetContext();c.stopService(new Intent(c,DispatchService.class));
    ((android.app.job.JobScheduler)c.getSystemService(Context.JOB_SCHEDULER_SERVICE)).cancel(170);
    v=new Vault(c);api=new Api(v);
  }
  void shell(String command) throws Exception {
    ParcelFileDescriptor fd=InstrumentationRegistry.getInstrumentation().getUiAutomation().executeShellCommand(command);
    try(InputStream in=new ParcelFileDescriptor.AutoCloseInputStream(fd)){byte[] b=new byte[512];while(in.read(b)!=-1){}}
  }
  void login() throws Exception {
    v.put("server","http://10.0.2.2:8021");v.put("username","fleet105offlineqa");
    JSONObject data=(JSONObject)api.request("POST","/api/mobile/login/",new JSONObject().put("username","fleet105offlineqa").put("password","QA-only-fleet105-934873!").put("api_key","android-qa-key-only-not-for-production-123456789"));
    v.put("user",data.getJSONObject("user").toString());v.put("token",data.getString("token"));
  }
  public void testA_captureWithoutInternet() throws Exception {
    login();JSONObject state=(JSONObject)api.request("GET","/api/fleet/",null);v.put(FleetActivity.cacheKey(v),state.toString());
    JSONObject car=null;JSONArray cars=state.getJSONArray("vehicles");for(int i=0;i<cars.length();i++)if(cars.getJSONObject(i).optString("plate").equals("QAF1E05"))car=cars.getJSONObject(i);assertNotNull(car);
    int km=Math.max(1000,car.optInt("odometer"));
    String id=UUID.randomUUID().toString();JSONObject answers=new JSONObject(),items=state.getJSONObject("items"),files=new JSONObject();
    for(Iterator<String> it=items.keys();it.hasNext();)answers.put(it.next(),true);
    for(String pos:new String[]{"front","rear","left","right","panel"}){
      String filename="fleet-"+id+"-"+pos+".jpg";Bitmap b=Bitmap.createBitmap(80,80,Bitmap.Config.ARGB_8888);b.eraseColor(Color.BLUE);
      try(FileOutputStream out=new FileOutputStream(new File(c.getFilesDir(),filename))){b.compress(Bitmap.CompressFormat.JPEG,85,out);}b.recycle();files.put(pos,filename);
    }
    JSONObject draft=new JSONObject().put("request_id",id).put("vehicle",car.getInt("id")).put("version",car.getInt("version")).put("car_name",car.getString("name"))
      .put("action","pickup").put("odometer",String.valueOf(km)).put("fuel","half").put("required",true).put("answers",answers).put("items",items).put("files",files)
      .put("observed",new JSONObject().put("vehicle",car)).put("authorization",state.getString("offline_authorization")).put("checklist_ticket",state.getString("checklist_ticket"));
    shell("svc wifi disable");shell("svc data disable");Thread.sleep(800);
    try{api.request("GET","/api/fleet/",null,800,800);fail("Device must actually be offline");}catch(IOException expected){}
    FleetOffline.enqueue(c,draft);
    String returned=UUID.randomUUID().toString();JSONObject back=new JSONObject(draft.toString()).put("request_id",returned).put("action","return").put("required",false).put("odometer",String.valueOf(km+4)).put("observed",new JSONObject().put("pickup_request",id));FleetOffline.enqueue(c,back);
    String messageId=UUID.randomUUID().toString();TeamMessages.enqueue(c,new JSONObject().put("id",messageId).put("sender",new JSONObject(v.get("user")).getInt("id")).put("subject","Registro offline QA").put("body","Devolução registrada sem internet; cinco fotos preservadas.").put("created_at",Gps.iso(System.currentTimeMillis()-2*86400000L)).put("to_office",true).put("recipients",new JSONArray()));
    v.put("qa-fleet105-ids",new JSONArray().put(id).put(returned).toString());v.put("qa-fleet105-message",messageId);
    assertEquals(2,FleetOffline.queue(v).length());assertEquals(1,TeamMessages.array(v.get(TeamMessages.key(NotificationRoutes.account(v),"outbox"))).length());
    JSONObject projected=FleetOffline.projected(c,state);assertTrue(projected.isNull("own"));assertEquals(2,projected.getInt("offline_pending"));
  }
  public void testB_processRestartAndNetworkFailurePreserveAllFacts() throws Exception {
    String before=FleetOffline.queue(v).toString(),scope=NotificationRoutes.account(v),messages=v.get(TeamMessages.key(scope,"outbox"));
    assertEquals(2,FleetOffline.queue(v).length());FleetOffline.flush(c);TeamMessages.flush(c);
    assertEquals(before,FleetOffline.queue(v).toString());assertEquals(messages,v.get(TeamMessages.key(scope,"outbox")));
    JSONObject files=FleetOffline.queue(v).getJSONObject(0).getJSONObject("files");assertEquals(5,files.length());for(Iterator<String> it=files.keys();it.hasNext();)assertTrue(new File(c.getFilesDir(),files.getString(it.next())).isFile());
  }
  public void testC_reconnectAndIdempotentDelivery() throws Exception {
    login();assertEquals(2,FleetOffline.queue(v).length());FleetOffline.flush(c);
    assertEquals(v.get("fleet-offline-error-"+NotificationRoutes.account(v)),0,FleetOffline.queue(v).length());
    JSONArray rows=((JSONObject)api.request("GET","/api/fleet/offline/",null)).getJSONArray("results"),ids=new JSONArray(v.get("qa-fleet105-ids"));int found=0;
    for(int i=0;i<rows.length();i++)for(int j=0;j<ids.length();j++)if(rows.getJSONObject(i).getString("id").equals(ids.getString(j))){assertEquals("applied",rows.getJSONObject(i).getString("state"));if(j==0)assertEquals(5,rows.getJSONObject(i).getJSONArray("photos").length());found++;}assertEquals(2,found);
    assertTrue(((JSONObject)api.request("GET","/api/fleet/",null)).isNull("own"));
    TeamMessages.flush(c);String scope=NotificationRoutes.account(v);assertEquals(0,TeamMessages.array(v.get(TeamMessages.key(scope,"outbox"))).length());
    JSONObject message=((JSONObject)api.request("GET","/api/team-messages/?id="+v.get("qa-fleet105-message"),null)).getJSONArray("results").getJSONObject(0);assertEquals("Registro offline QA",message.getString("subject"));assertFalse(message.getJSONArray("receipts").getJSONObject(0).optBoolean("mobile_delivered_at"));
    assertTrue(TeamMessages.array(v.get(TeamMessages.key(scope,"cache"))).length()>0);
  }
  public void testD_phonePersistsBeforeDeliveryAndOpeningMarksRead() throws Exception {
    login();
    TeamMessages.flush(c);String scope=NotificationRoutes.account(v),id=InstrumentationRegistry.getArguments().getString("messageId");assertNotNull(id);
    JSONObject selected=null;JSONArray rows=TeamMessages.array(v.get(TeamMessages.key(scope,"cache")));for(int i=0;i<rows.length();i++)if(rows.getJSONObject(i).getString("id").equals(id))selected=rows.getJSONObject(i);assertNotNull(selected);assertTrue(selected.has("local_delivered_at"));assertFalse(selected.has("local_viewed_at"));
    JSONObject row=((JSONObject)api.request("GET","/api/team-messages/?id="+id,null)).getJSONArray("results").getJSONObject(0);assertTrue(row.getBoolean("mobile_delivered_to_me"));assertFalse(row.getBoolean("mobile_viewed_to_me"));
    TeamMessages.viewed(c,selected);TeamMessages.flush(c);
    row=((JSONObject)api.request("GET","/api/team-messages/?id="+id,null)).getJSONArray("results").getJSONObject(0);assertTrue(row.getBoolean("mobile_viewed_to_me"));
  }
  void screenshot(String name) throws Exception {
    Bitmap image=InstrumentationRegistry.getInstrumentation().getUiAutomation().takeScreenshot();assertNotNull(image);
    try(FileOutputStream out=new FileOutputStream(new File(c.getExternalFilesDir(null),name))){image.compress(Bitmap.CompressFormat.PNG,100,out);}image.recycle();
  }
  public void testE_nativeMessagesAndDynamicChecklist() throws Exception {
    login();
    android.app.Instrumentation instrument=InstrumentationRegistry.getInstrumentation();
    MainActivity main=(MainActivity)instrument.startActivitySync(new Intent(c,MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));Thread.sleep(1500);instrument.waitForIdleSync();
    c.stopService(new Intent(c,DispatchService.class));
    instrument.runOnMainSync(()->TeamMessages.render(main,null));instrument.waitForIdleSync();screenshot("messages-105.png");
    JSONObject state=(JSONObject)api.request("GET","/api/fleet/",null);assertTrue(state.getJSONObject("items").has("qa_dynamic"));v.put(FleetActivity.cacheKey(v),state.toString());
    FleetActivity fleet=(FleetActivity)instrument.startActivitySync(new Intent(c,FleetActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
    long until=System.currentTimeMillis()+20000;while(fleet.busy&&System.currentTimeMillis()<until)Thread.sleep(50);
    JSONObject chosen=null;JSONArray cars=state.getJSONArray("vehicles");for(int i=0;i<cars.length();i++)if(cars.getJSONObject(i).optString("plate").equals("QAF1E05"))chosen=cars.getJSONObject(i);assertNotNull(chosen);final JSONObject car=chosen;
    instrument.runOnMainSync(()->{fleet.openForm(car,"pickup");FleetActivity.put(fleet.form,"optional_check",true);fleet.drawForm();});instrument.waitForIdleSync();
    assertTrue(FleetActivity.checklistKeys(fleet.form).contains("qa_dynamic"));assertEquals("Limpadores do para-brisa QA",FleetActivity.checklistItems(fleet.form).getString("qa_dynamic"));screenshot("fleet-checklist-105.png");
    instrument.runOnMainSync(()->{fleet.finish();main.finish();});
  }
}
