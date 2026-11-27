package br.com.pontocom.agenda;

import android.app.job.JobScheduler;
import android.content.*;
import android.graphics.*;
import android.os.SystemClock;
import android.util.Base64;
import androidx.test.platform.app.InstrumentationRegistry;
import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.util.*;
import junit.framework.TestCase;
import org.json.*;

/** QA emulator only. Stop the isolated QA server during B, restart before C. */
public class OfflineSoloTest extends TestCase {
  Context c;Vault v;OfflineStore store;Api api;
  protected void setUp() throws Exception {
    assertTrue(android.os.Build.HARDWARE.contains("ranchu")||android.os.Build.HARDWARE.contains("goldfish"));
    c=InstrumentationRegistry.getInstrumentation().getTargetContext();c.stopService(new Intent(c,DispatchService.class));
    ((JobScheduler)c.getSystemService(Context.JOB_SCHEDULER_SERVICE)).cancel(170);idle();
    v=new Vault(c);store=OfflineStore.get(c);api=new Api(v);
    v.put("server","http://10.0.2.2:8021");v.put("api_key","android-qa-key-only-not-for-production-123456789");
  }
  void idle() throws Exception {long end=SystemClock.uptimeMillis()+30000;while(OfflineSync.running&&SystemClock.uptimeMillis()<end)Thread.sleep(25);assertFalse(OfflineSync.running);}
  int fixture(String scenario){return Integer.parseInt(InstrumentationRegistry.getArguments().getString(scenario+"_job"));}
  String user(String scenario,String role){return "offsolo-"+scenario+"-"+role+"-"+InstrumentationRegistry.getArguments().getString("qa_run","31");}
  JSONObject credentials(String username) throws Exception {return (JSONObject)api.request("POST","/api/mobile/login/",new JSONObject().put("username",username).put("password","QA-only-offsolo-31983!").put("api_key",v.get("api_key")));}
  void login(String scenario) throws Exception {
    JSONObject login=credentials(user(scenario,"peer"));v.clearSession();v.put("user",login.getJSONObject("user").toString());v.put("token",login.getString("token"));v.put("offline-policy",login.getJSONObject("policy").toString());
    v.put("sync_retry_at","0");v.put("media_retry_at","0");v.put("sync_blocked","{}");v.put("media_blocked","{}");v.put("status_unblock","1");v.put("deferred_media","true");
  }
  JSONObject job(int id) throws Exception {return (JSONObject)api.request("GET","/api/appointments/"+id+"/",null);}
  JSONObject choose(JSONObject job,String mode) throws Exception {return (JSONObject)api.request("POST","/api/appointments/"+job.getInt("id")+"/execution-mode/",new JSONObject().put("request_id",UUID.randomUUID().toString()).put("mode",mode).put("version",job.getInt("version")).put("confirm_independent_orders",true));}
  JSONObject asLead(String scenario,String method,String path,JSONObject body) throws Exception {
    String token=credentials(user(scenario,"lead")).getString("token");
    HttpURLConnection connection=(HttpURLConnection)new URL("http://10.0.2.2:8021"+path).openConnection();
    try {
      connection.setConnectTimeout(8000);connection.setReadTimeout(15000);connection.setRequestMethod(method);connection.setRequestProperty("Authorization","Bearer "+token);connection.setRequestProperty("X-Offline-Protocol","4");
      if(body!=null){connection.setDoOutput(true);connection.setRequestProperty("Content-Type","application/json");try(OutputStream out=connection.getOutputStream()){out.write(body.toString().getBytes(StandardCharsets.UTF_8));}}
      int status=connection.getResponseCode();ByteArrayOutputStream bytes=new ByteArrayOutputStream();try(InputStream in=status<400?connection.getInputStream():connection.getErrorStream()){byte[] buffer=new byte[4096];int n;while((n=in.read(buffer))!=-1)bytes.write(buffer,0,n);}String response=bytes.toString("UTF-8");assertTrue(status+": "+response,status>=200&&status<300);return new JSONObject(response);
    }finally{connection.disconnect();}
  }
  String sign() throws Exception {Bitmap image=Bitmap.createBitmap(500,150,Bitmap.Config.ARGB_8888);Canvas canvas=new Canvas(image);canvas.drawColor(Color.WHITE);Paint ink=new Paint();ink.setColor(Color.BLACK);ink.setStrokeWidth(6);canvas.drawLine(25,110,125,25,ink);canvas.drawLine(125,25,430,100,ink);ByteArrayOutputStream out=new ByteArrayOutputStream();image.compress(Bitmap.CompressFormat.PNG,100,out);image.recycle();return "data:image/png;base64,"+Base64.encodeToString(out.toByteArray(),Base64.NO_WRAP);}
  void synchronize() throws Exception {idle();v.put("sync_retry_at","0");v.put("media_retry_at","0");OfflineSync.synchronize(c,false);idle();OfflineSync.uploadMedia(c);OfflineSync.synchronize(c,false);idle();}

  public void testA_cacheOriginalTeamBeforeLosingConnection() throws Exception {
    login("recovery");assertEquals(0,store.pending());JSONObject job=job(fixture("recovery"));assertEquals(1,job.getInt("solo_offline_protocol"));store.saveRemote(job);v.put("qa-solo-job",job.toString());
  }
  public void testB_actualOfflineSoloKeepsWorkAcrossFailedSyncAndRestart() throws Exception {
    try{api.request("GET","/api/mobile/offline-snapshot/",null,1000,1000);fail("Stop QA server before B");}catch(Api.Failure failure){throw failure;}catch(IOException expected){}
    JSONObject original=new JSONObject(v.get("qa-solo-job")),job=store.beginSolo(original);assertTrue(job.getBoolean("solo_pending"));assertEquals(new JSONObject(v.get("user")).getInt("id"),job.getInt("technician"));assertEquals(0,job.getJSONArray("partner_ids").length());
    job=store.enqueue(job,"transition",new JSONObject().put("status","working"),null);
    job=store.enqueue(job,"collection",new JSONObject().put("id",job.getJSONArray("charges").getJSONObject(0).getInt("id")).put("collected",true),null);
    job=store.enqueue(job,"photo",new JSONObject().put("source","camera").put("category","after").put("description","Foto solo offline"),Base64.decode(sign().split(",",2)[1],Base64.DEFAULT));
    JSONObject answers=new JSONObject();JSONArray checklist=job.getJSONObject("completion_requirements").getJSONArray("checklist");for(int i=0;i<checklist.length();i++)answers.put(checklist.getJSONObject(i).getString("id"),true);
    JSONObject form=new JSONObject().put("status","completed").put("resolution","Serviço individual offline sem GPS").put("recipient_name","Cliente QA").put("signature",sign()).put("checklist_answers",answers).put("report_delivery","none");v.draft(job.getInt("id"),form.toString());store.enqueue(job,"transition",form,null);
    String ids=new JSONArray(store.batch()).toString();v.put("qa-solo-ids",ids);v.put("qa-solo-draft",form.toString());assertEquals(5,store.pending());
    OfflineSync.synchronize(c,false);idle();assertEquals(ids,new JSONArray(store.batch()).toString());assertEquals(form.toString(),v.draft(job.getInt("id")));assertEquals(1,store.localPhotos(job.getInt("id")).length());
  }
  public void testC_reconnectRebasesSignaturePhotoCollectionAndIdsExactlyOnce() throws Exception {
    assertEquals(5,store.pending());String before=v.get("qa-solo-ids");assertEquals(before,new JSONArray(store.batch()).toString());
    int source=new JSONObject(v.get("qa-solo-job")).getInt("id");String draft=v.draft(source);login("recovery");assertEquals(draft,v.draft(source));synchronize();
    assertEquals(v.get("sync_error"),0,store.pending());int target=v.soloTarget(source);assertTrue(source!=target);assertEquals(v.get("qa-solo-draft"),v.draft(source));assertEquals(v.draft(source),v.draft(target));
    JSONObject result=job(target);assertEquals("completed",result.getString("status"));assertEquals(1,result.getInt("photo_count"));assertTrue(result.getJSONArray("charges").getJSONObject(0).getBoolean("collected"));assertEquals(0,result.getInt("pending_attachment_count"));int version=result.getInt("version");synchronize();assertEquals(version,job(target).getInt("version"));
  }
  public void testD_peerAlreadyStartedStillAllowsIndependentOfflineWork() throws Exception {
    login("peerfirst");int source=fixture("peerfirst");JSONObject original=job(source);store.saveRemote(original);
    JSONObject lead=asLead("peerfirst","POST","/api/appointments/"+source+"/execution-mode/",new JSONObject().put("request_id",UUID.randomUUID().toString()).put("mode","solo").put("version",original.getInt("version")).put("confirm_independent_orders",true));
    asLead("peerfirst","POST","/api/appointments/"+source+"/transition/",new JSONObject().put("status","working").put("version",lead.getInt("version")));
    JSONObject own=store.beginSolo(original);store.enqueue(own,"transition",new JSONObject().put("status","working"),null);synchronize();assertEquals(v.get("sync_error"),0,store.pending());assertEquals("working",job(v.soloTarget(source)).getString("status"));
  }
  public void testE_jointRacePreservesOfflineEvidenceAsExplicitConflict() throws Exception {
    login("race");int source=fixture("race");JSONObject original=job(source);store.saveRemote(original);api.request("GET","/api/appointments/"+source+"/execution-options/",null);
    asLead("race","POST","/api/appointments/"+source+"/execution-mode/",new JSONObject().put("request_id",UUID.randomUUID().toString()).put("mode","joint").put("version",original.getInt("version")).put("confirm_independent_orders",true));
    JSONObject local=store.beginSolo(original);store.enqueue(local,"transition",new JSONObject().put("status","working"),null);v.draft(source,"{resolution:'Rascunho preservado'}");String ids=new JSONArray(store.batch()).toString();synchronize();assertEquals(2,store.pending());assertEquals(ids,new JSONArray(store.batch()).toString());assertTrue(v.get("sync_error").contains("conjunta"));assertTrue(v.draft(source).contains("preservado"));assertEquals("joint",job(source).getString("execution_mode"));
  }
  public void testF_openFormUsesCanonicalIdentityAfterBackgroundRebase() throws Exception {
    login("alias");int source=fixture("alias");JSONObject original=job(source);store.saveRemote(original);JSONObject local=store.beginSolo(original);String key=store.batch().get(0);JSONObject op=store.operation(key,false);
    JSONObject response=(JSONObject)api.request("POST","/api/appointments/"+source+"/execution-mode/",new JSONObject().put("request_id",key).put("mode","solo").put("offline_ticket",op.getString("ticket")).put("occurred_at",op.getString("occurred_at")).put("confirm_independent_orders",true));
    store.queueNotice(local,"Aviso antes da confirmação individual");v.draft(source,"before");store.rebaseSolo(key,response);int target=response.getInt("id");v.draft(source,"after");assertEquals("after",v.draft(target));assertEquals(target,store.resolvedJob(source).getInt("id"));
    store.queueNotice(local,"Aviso do formulário aberto");JSONArray notices=store.pendingSignals("notice");assertEquals(2,notices.length());for(int i=0;i<notices.length();i++)assertEquals(target,notices.getJSONObject(i).getInt("appointment"));
    store.enqueue(local,"transition",new JSONObject().put("status","working"),null);store.enqueue(local,"collection",new JSONObject().put("id",original.getJSONArray("charges").getJSONObject(0).getInt("id")).put("collected",true),null);
    for(String id:store.batch())assertEquals(target,store.operation(id,false).getInt("appointment"));synchronize();assertEquals(v.get("sync_error"),0,store.pending());assertTrue(job(target).getJSONArray("charges").getJSONObject(0).getBoolean("collected"));
  }
  public void testG_onlineSoloAndFreshTeamJointRemainAvailable() throws Exception {
    login("online");int source=fixture("online");JSONObject original=job(source);JSONObject noContact=(JSONObject)api.request("GET","/api/appointments/"+source+"/execution-options/",null);assertFalse(noContact.getBoolean("joint_available"));
    asLead("online","GET","/api/appointments/"+source+"/execution-options/",null);JSONObject fresh=(JSONObject)api.request("GET","/api/appointments/"+source+"/execution-options/",null);assertTrue(fresh.getBoolean("joint_available"));assertEquals("joint",choose(original,"joint").getString("execution_mode"));
  }
  android.view.accessibility.AccessibilityNodeInfo find(android.view.accessibility.AccessibilityNodeInfo node,String label){if(node==null)return null;if(label.equalsIgnoreCase(node.getText()==null?"":node.getText().toString()))return node;for(int i=0;i<node.getChildCount();i++){android.view.accessibility.AccessibilityNodeInfo found=find(node.getChild(i),label);if(found!=null)return found;}return null;}
  public void testH_dialogDisablesJointOfflineAndForUnavailablePeer() throws Exception {
    login("recovery");DispatchFlowTest helper=new DispatchFlowTest();helper.context=c;helper.vault=v;helper.launch();
    try {
      JSONObject cached=new JSONObject(v.get("qa-solo-job"));
      for(JSONObject options:new JSONObject[]{null,new JSONObject().put("appointment",cached).put("joint_available",false).put("reason","QA lead sem comunicação recente com o servidor. Inicie sozinho.")}){
        helper.instrument.runOnMainSync(()->helper.activity.executionOptions(cached,"working",options));helper.waitWindow("Como iniciar este atendimento?");
        android.view.accessibility.AccessibilityNodeInfo root=helper.instrument.getUiAutomation().getRootInActiveWindow();assertFalse(find(root,"INICIAR EM CONJUNTO").isEnabled());assertTrue(find(root,"INICIAR SOZINHO").isEnabled());
        helper.instrument.getUiAutomation().performGlobalAction(android.accessibilityservice.AccessibilityService.GLOBAL_ACTION_BACK);helper.instrument.waitForIdleSync();
      }
      helper.screenshot("solo-offline-options.png");
    }finally{helper.tearDown();}
  }
  public void testI_typingFromAnotherVaultInstanceSurvivesConcurrentRebase() throws Exception {
    login("recovery");int source=91829991,target=91829992;Vault editor=new Vault(c);v.draft(source,"initial");
    java.util.concurrent.CountDownLatch start=new java.util.concurrent.CountDownLatch(1);Throwable[] error={null};
    Thread writer=new Thread(()->{try{start.await();for(int i=0;i<40;i++)editor.draft(source,"typed-"+i);}catch(Throwable failure){error[0]=failure;}});writer.start();start.countDown();v.rebaseSoloDraft(source,target);writer.join(15000);assertFalse(writer.isAlive());assertNull(error[0]);assertEquals("typed-39",v.draft(source));assertEquals("typed-39",v.draft(target));
  }
}
