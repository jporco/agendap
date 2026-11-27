package br.com.pontocom.agenda;

import android.app.*;
import android.content.*;
import android.graphics.*;
import android.os.*;
import android.view.*;
import androidx.test.platform.app.InstrumentationRegistry;
import junit.framework.TestCase;
import java.io.*;
import java.util.*;
import org.json.*;

/** Emulator-only integration; isolated QA, original app data not wiped. */
public class Notice106Test extends TestCase {
  final Instrumentation instrument=InstrumentationRegistry.getInstrumentation();
  Context c;Vault v;Api api,manager;MainActivity main;FleetActivity fleet;
  protected void setUp() throws Exception {
    assertTrue(Build.HARDWARE.contains("ranchu")||Build.HARDWARE.contains("goldfish"));
    c=instrument.getTargetContext();c.stopService(new Intent(c,DispatchService.class));((android.app.job.JobScheduler)c.getSystemService(Context.JOB_SCHEDULER_SERVICE)).cancel(170);
    v=new Vault(c);v.put("server","http://10.0.2.2:8021");
    JSONObject login=login("fleet105offlineqa","QA-only-fleet105-934873!");v.put("user",login.getJSONObject("user").toString());v.put("username","fleet105offlineqa");v.put("token",login.getString("token"));v.put("offline-policy",login.getJSONObject("policy").toString());api=new Api(v);
    JSONObject admin=login("notice106managerqa","QA-only-notice106-765432!");manager=new Api(v,v.get("server"),admin.getString("token"));
  }
  JSONObject login(String user,String password) throws Exception {return (JSONObject)new Api(v,"http://10.0.2.2:8021","").request("POST","/api/mobile/login/",new JSONObject().put("username",user).put("password",password).put("api_key","android-qa-key-only-not-for-production-123456789"));}
  JSONObject send() throws Exception {return (JSONObject)manager.request("POST","/api/team-messages/",new JSONObject().put("id",UUID.randomUUID().toString()).put("subject","Aviso nativo 106 QA").put("body","Somente este destinatário; contador até abrir.").put("created_at",Gps.iso(System.currentTimeMillis())).put("to_office",true).put("recipients",new JSONArray().put(new JSONObject(v.get("user")).getInt("id"))));}
  void sync() throws Exception {long end=System.currentTimeMillis()+35000;while(TeamMessages.isRunning()&&System.currentTimeMillis()<end)Thread.sleep(50);TeamMessages.forceRequest(c);while(TeamMessages.isRunning()&&System.currentTimeMillis()<end)Thread.sleep(50);assertFalse(TeamMessages.isRunning());}
  void shell(String command) throws Exception {ParcelFileDescriptor fd=instrument.getUiAutomation().executeShellCommand(command);try(InputStream in=new ParcelFileDescriptor.AutoCloseInputStream(fd)){byte[] bytes=new byte[512];while(in.read(bytes)!=-1){}}}
  void screenshot(String name) throws Exception {Bitmap b=instrument.getUiAutomation().takeScreenshot();try(FileOutputStream out=new FileOutputStream(new File(c.getExternalFilesDir(null),name))){b.compress(Bitmap.CompressFormat.PNG,100,out);}b.recycle();}
  JSONObject cached(String id){JSONArray rows=TeamMessages.array(v.get(TeamMessages.key(NotificationRoutes.account(v),"cache")));for(int i=0;i<rows.length();i++)if(rows.optJSONObject(i).optString("id").equals(id))return rows.optJSONObject(i);return null;}
  View described(View root,String description){if(description.equals(String.valueOf(root.getContentDescription())))return root;if(root instanceof android.view.ViewGroup){ViewGroup group=(ViewGroup)root;for(int i=0;i<group.getChildCount();i++){View found=described(group.getChildAt(i),description);if(found!=null)return found;}}return null;}
  void waitPhotoWindow() throws Exception {long until=System.currentTimeMillis()+10000;boolean visible=false;while(System.currentTimeMillis()<until){android.view.accessibility.AccessibilityNodeInfo root=instrument.getUiAutomation().getRootInActiveWindow();if(root!=null){visible=!root.findAccessibilityNodeInfosByText("Dois dedos para ampliar").isEmpty();root.recycle();}if(visible)break;Thread.sleep(50);}assertTrue("Photo window must actually be on screen",visible);Thread.sleep(200);}
  protected void tearDown() throws Exception {shell("svc wifi enable");shell("svc data enable");if(main!=null)instrument.runOnMainSync(main::finish);if(fleet!=null)instrument.runOnMainSync(fleet::finish);c.stopService(new Intent(c,DispatchService.class));super.tearDown();}

  public void testBadgeUntilActualOpenThenCancellationRemovesPendingCounter() throws Exception {
    JSONObject row=send();String id=row.getString("id");assertFalse(row.getBoolean("to_office"));assertEquals(1,row.getJSONArray("receipts").length());sync();assertNotNull(cached(id));int initial=TeamMessages.unreadCount(v);assertTrue(initial>0);
    main=(MainActivity)instrument.startActivitySync(new Intent(c,MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));Thread.sleep(1200);instrument.waitForIdleSync();c.stopService(new Intent(c,DispatchService.class));
    instrument.runOnMainSync(()->{main.showList(false);assertNotNull(main.messageBadge);assertEquals(View.VISIBLE,main.messageBadge.getVisibility());assertFalse(main.messageBadge.getText().toString().equals("0"));});screenshot("badge-106.png");
    instrument.runOnMainSync(()->TeamMessages.render(main,null));assertEquals(initial,TeamMessages.unreadCount(v));
    shell("svc wifi disable");shell("svc data disable");Thread.sleep(500);
    instrument.runOnMainSync(()->TeamMessages.render(main,id));assertEquals(initial-1,TeamMessages.unreadCount(v));assertTrue(cached(id).has("local_viewed_at"));
    shell("svc wifi enable");shell("svc data enable");Thread.sleep(800);sync();
    JSONObject received=((JSONObject)api.request("GET","/api/team-messages/?id="+id,null)).getJSONArray("results").getJSONObject(0);assertTrue(received.getBoolean("mobile_viewed_to_me"));
    JSONObject second=send();sync();assertNotNull(cached(second.getString("id")));int pending=TeamMessages.unreadCount(v);
    JSONObject cancelled=(JSONObject)manager.request("POST","/api/team-messages/"+second.getString("id")+"/action/",new JSONObject().put("action","cancel").put("version",second.getInt("version")));sync();assertEquals(pending-1,TeamMessages.unreadCount(v));assertEquals("cancelled",cached(second.getString("id")).getString("state"));
    manager.request("POST","/api/team-messages/"+second.getString("id")+"/action/",new JSONObject().put("action","delete").put("version",cancelled.getInt("version")));sync();assertNull(cached(second.getString("id")));
  }

  public void testPreviousCacheBadgeAndAccountIsolationAndBoundedDelivery() throws Exception {
    sync();String account=NotificationRoutes.account(v),cacheKey=TeamMessages.key(account,"cache"),countKey=TeamMessages.key(account,"unread"),receiptKey=TeamMessages.key(account,"receipts");
    String prior=v.get(cacheKey),count=v.get(countKey),receipts=v.get(receiptKey),out=v.get(TeamMessages.key(account,"outbox"));
    try{
      JSONArray rows=new JSONArray();for(int i=0;i<500;i++)rows.put(new JSONObject().put("id","cache-qa-"+i).put("sender",-1).put("state","active").put("server_received_at","2026-10-21T12:00:00Z"));
      v.put(cacheKey,rows.toString());v.put(countKey,"");assertEquals(500,TeamMessages.unreadCount(v));v.put(receiptKey,"{}");
      JSONObject olderRead=new JSONObject().put("id",UUID.randomUUID().toString()).put("sender",-1).put("mobile_viewed_to_me",true).put("server_received_at","2025-01-01T00:00:00Z");
      assertFalse(TeamMessages.delivered(v,account,olderRead));assertEquals(500,TeamMessages.array(v.get(cacheKey)).length());assertFalse(TeamMessages.object(v.get(receiptKey)).has(olderRead.getString("id")));
      try{TeamMessages.enqueue(c,new JSONObject().put("sender",new JSONObject(v.get("user")).getInt("id")),"different-account");fail("Changed account must not receive the old compose payload");}catch(IOException expected){}
      assertEquals(out,v.get(TeamMessages.key(account,"outbox")));
    }finally{v.put(cacheKey,prior);v.put(countKey,count);v.put(receiptKey,receipts);}
  }

  public void testFleetPhotoOpensOfflineWithZoomAndPreservesDraft() throws Exception {
    JSONObject state=(JSONObject)api.request("GET","/api/fleet/",null);v.put(FleetActivity.cacheKey(v),state.toString());JSONObject car=null;JSONArray cars=state.getJSONArray("vehicles");for(int i=0;i<cars.length();i++)if(cars.getJSONObject(i).optString("plate").equals("QAF1E05"))car=cars.getJSONObject(i);assertNotNull(car);final JSONObject chosen=car;
    fleet=(FleetActivity)instrument.startActivitySync(new Intent(c,FleetActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));long until=System.currentTimeMillis()+25000;while(fleet.busy&&System.currentTimeMillis()<until)Thread.sleep(50);assertFalse(fleet.busy);
    instrument.runOnMainSync(()->fleet.openForm(chosen,"pickup"));String before=v.get(fleet.draftKey),openKey=v.get("fleet-open-"+FleetActivity.scope(v));
    String filename="fleet-"+UUID.randomUUID()+"-front.jpg";File file=new File(c.getFilesDir(),filename);Bitmap original=Bitmap.createBitmap(1600,900,Bitmap.Config.ARGB_8888);Canvas canvas=new Canvas(original);canvas.drawColor(Color.BLUE);Paint ink=new Paint();ink.setColor(Color.YELLOW);ink.setTextSize(90);canvas.drawText("FROTA QA",100,350,ink);try(FileOutputStream out=new FileOutputStream(file)){original.compress(Bitmap.CompressFormat.JPEG,90,out);}original.recycle();long length=file.length();
    try{
      instrument.runOnMainSync(()->{FleetActivity.put(fleet.form,"optional_check",true);FleetActivity.put(fleet.form.optJSONObject("files"),"front",filename);fleet.persist();fleet.drawForm();});
      String draft=fleet.form.toString();shell("svc wifi disable");shell("svc data disable");
      instrument.runOnMainSync(()->{View photo=described(fleet.page,"Ampliar foto: Frente");assertNotNull(photo);photo.performClick();});
      until=System.currentTimeMillis()+10000;while((fleet.photoDialog==null||!fleet.photoDialog.isShowing())&&System.currentTimeMillis()<until)Thread.sleep(50);assertNotNull(fleet.photoDialog);assertTrue(fleet.photoDialog.isShowing());instrument.waitForIdleSync();waitPhotoWindow();
      instrument.runOnMainSync(()->{ZoomImageView image=(ZoomImageView)described(fleet.photoDialog.getWindow().getDecorView(),"Foto da frota ampliável: Frente");assertNotNull(image);assertTrue(image.getWidth()>0);assertTrue(image.getHeight()>0);float[] values=new float[9];image.getImageMatrix().getValues(values);float scale=values[Matrix.MSCALE_X];image.zoom(2.5f,image.getWidth()/2f,image.getHeight()/2f);image.getImageMatrix().getValues(values);assertTrue(values[Matrix.MSCALE_X]>scale);});Thread.sleep(200);screenshot("fleet-photo-zoom-106.png");
      instrument.runOnMainSync(()->described(fleet.photoDialog.getWindow().getDecorView(),"Fechar foto ampliada").performClick());assertEquals(draft,fleet.form.toString());assertEquals(length,file.length());assertEquals(draft,v.get(fleet.draftKey));
    }finally{instrument.runOnMainSync(()->{fleet.form=null;v.put(fleet.draftKey,before);v.put("fleet-open-"+FleetActivity.scope(v),openKey);});file.delete();}
  }
}
