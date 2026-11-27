package br.com.pontocom.agenda;

import android.content.*;
import android.graphics.*;
import android.util.Base64;
import androidx.test.platform.app.InstrumentationRegistry;
import java.io.*;
import java.util.*;
import junit.framework.TestCase;
import org.json.*;

/** Three separate process launches. The isolated QA server is stopped during B. */
public class LongOfflineTest extends TestCase {
  Context c;Vault v;OfflineStore store;
  protected void setUp() throws Exception {
    assertTrue(android.os.Build.HARDWARE.contains("ranchu")||android.os.Build.HARDWARE.contains("goldfish"));
    c=InstrumentationRegistry.getInstrumentation().getTargetContext();c.stopService(new Intent(c,DispatchService.class));v=new Vault(c);store=OfflineStore.get(c);
    ((android.app.job.JobScheduler)c.getSystemService(Context.JOB_SCHEDULER_SERVICE)).cancel(170);
    idle();
  }
  void idle() throws Exception {long until=android.os.SystemClock.uptimeMillis()+30000;while(OfflineSync.running&&android.os.SystemClock.uptimeMillis()<until)Thread.sleep(25);assertFalse("Background writer must settle before controlled replay",OfflineSync.running);}
  int id(){return Integer.parseInt(v.get("qa-long-job"));}
  void login() throws Exception {
    JSONObject data=(JSONObject)new Api(v).request("POST","/api/mobile/login/",new JSONObject().put("username",v.get("qa-long-username")).put("password","QA-only-longoffline-4389!").put("api_key","android-qa-key-only-not-for-production-123456789"));
    v.clearSession();v.put("user",data.getJSONObject("user").toString());v.put("token",data.getString("token"));v.put("offline-policy",data.getJSONObject("policy").toString());
  }
  String sign() throws Exception {
    Bitmap image=Bitmap.createBitmap(500,160,Bitmap.Config.ARGB_8888);Canvas canvas=new Canvas(image);canvas.drawColor(Color.WHITE);Paint ink=new Paint();ink.setColor(Color.BLACK);ink.setStrokeWidth(5);canvas.drawLine(25,110,125,30,ink);canvas.drawLine(125,30,450,120,ink);ByteArrayOutputStream out=new ByteArrayOutputStream();image.compress(Bitmap.CompressFormat.PNG,100,out);image.recycle();return "data:image/png;base64,"+Base64.encodeToString(out.toByteArray(),Base64.NO_WRAP);
  }
  public void testA_prepareAndRecordAllWorkLocally() throws Exception {
    v.put("server","http://10.0.2.2:8021");v.put("api_key","android-qa-key-only-not-for-production-123456789");String username=InstrumentationRegistry.getArguments().getString("offline_user");assertNotNull(username);v.put("qa-long-username",username);login();
    String fixture=InstrumentationRegistry.getArguments().getString("offline_job");assertNotNull(fixture);v.put("qa-long-job",fixture);
    assertEquals(0,store.pending());JSONObject job=(JSONObject)new Api(v).request("GET","/api/appointments/"+id()+"/",null);store.saveRemote(job);
    v.put("server_online","false");v.put("deferred_media","true");v.put("sync_blocked","{}");v.put("media_blocked","{}");v.put("status_unblock","1");
    job=OfflineSync.submit(c,job,"transition",new JSONObject().put("status","working"),null);
    Bitmap photo=Bitmap.createBitmap(100,100,Bitmap.Config.ARGB_8888);photo.eraseColor(Color.BLUE);ByteArrayOutputStream bytes=new ByteArrayOutputStream();photo.compress(Bitmap.CompressFormat.JPEG,90,bytes);photo.recycle();
    job=OfflineSync.submit(c,job,"photo",new JSONObject().put("source","camera").put("category","after").put("description","Foto preservada sem internet"),bytes.toByteArray());
    JSONObject answers=new JSONObject();JSONArray checklist=job.getJSONObject("completion_requirements").getJSONArray("checklist");for(int i=0;i<checklist.length();i++)answers.put(checklist.getJSONObject(i).getString("id"),true);
    JSONObject form=new JSONObject().put("status","completed").put("resolution","Serviço concluído offline sem GPS").put("recipient_name","Cliente QA offline").put("signature",sign()).put("checklist_answers",answers).put("report_delivery","none");v.draft(id(),form.toString());
    job=OfflineSync.submit(c,job,"transition",form,null);assertEquals(3,store.pending());assertEquals("completed",job.getString("status"));assertTrue(job.getBoolean("pending_sync"));assertEquals(1,store.localPhotos(id()).length());v.put("qa-long-ids",new JSONArray(store.batch()).toString());
  }
  public void testB_repeatedOfflineFailuresKeepEveryRecordAndDraft() throws Exception {
    assertEquals(3,store.pending());String ids=v.get("qa-long-ids"),draft=v.draft(id());
    assertFalse("Offline session token must remain cached",v.get("token").isEmpty());
    try {new Api(v).request("GET","/api/mobile/offline-snapshot/",null);fail("QA server must be unavailable");}catch(Api.Failure error){throw error;}catch(IOException expected){}
    for(int i=0;i<5;i++){idle();OfflineSync.synchronize(c,false);idle();assertEquals(3,store.pending());assertEquals(ids,new JSONArray(store.batch()).toString());assertEquals(draft,v.draft(id()));assertEquals(1,store.localPhotos(id()).length());assertEquals("completed",store.job(id()).getString("status"));}
    android.util.Log.i("AgendaLongevity","failures="+v.get("sync_failures")+" retry="+v.get("sync_retry_at")+" now="+System.currentTimeMillis()+" running="+OfflineSync.running+" token_present="+!v.get("token").isEmpty());
    assertTrue("Backoff after repeated network failure",Long.parseLong(v.get("sync_retry_at"))>System.currentTimeMillis());
    assertFalse("Connection failure must not become a business conflict",v.get("sync_blocked").contains("operation:"));
  }
  public void testC_processRestartExpiredSessionReloginAndRecovery() throws Exception {
    if(!new JSONObject(v.get("user")).optString("username").equals(v.get("qa-long-username")))login();
    assertEquals("Queue survives process restart",3,store.pending());String draft=v.draft(id());assertTrue(draft.contains("signature"));
    v.put("token","expired-qa-token");
    try{OfflineSync.pull(c);fail("Expired token accepted");}catch(Api.Failure expected){assertEquals(401,expected.status);}
    long until=android.os.SystemClock.uptimeMillis()+10000;
    while(!v.get("token").isEmpty()&&android.os.SystemClock.uptimeMillis()<until){OfflineSync.synchronize(c,false);idle();Thread.sleep(25);}
    assertEquals("",v.get("token"));assertEquals(3,store.pending());assertEquals(draft,v.draft(id()));
    login();assertEquals(3,store.pending());assertEquals("Same-account reauthentication preserves signature",draft,v.draft(id()));
    OfflineSync.synchronize(c,false);OfflineSync.uploadMedia(c);OfflineSync.synchronize(c,false);
    assertEquals(v.get("sync_error"),0,store.pending());JSONObject job=(JSONObject)new Api(v).request("GET","/api/appointments/"+id()+"/",null);assertEquals("completed",job.getString("status"));assertEquals(1,job.getInt("photo_count"));assertEquals(0,job.getInt("pending_attachment_count"));assertEquals(0,store.localPhotos(id()).length());
    OfflineSync.synchronize(c,false);JSONObject repeated=(JSONObject)new Api(v).request("GET","/api/appointments/"+id()+"/",null);assertEquals(job.getInt("version"),repeated.getInt("version"));assertEquals(1,repeated.getInt("photo_count"));
  }
}
