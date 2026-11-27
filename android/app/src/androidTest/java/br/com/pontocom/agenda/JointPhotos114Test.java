package br.com.pontocom.agenda;

import android.app.*;
import android.content.*;
import android.graphics.*;
import android.os.*;
import android.view.*;
import android.widget.*;
import java.io.*;
import java.util.*;
import org.json.*;
import androidx.test.platform.app.InstrumentationRegistry;

/** Real API + encrypted outbox + native screen validation, disposable QA only. */
public class JointPhotos114Test extends Profile112Test {
  boolean isolatedNetwork;OfflineStore store;String platform;JSONObject fixtures;
  @Override protected void setUp()throws Exception {
    super.setUp();platform=Build.VERSION.SDK_INT>=35?"35":"23";
    fixtures=new JSONObject(InstrumentationRegistry.getArguments().getString("fixtures")).getJSONObject(platform);
    JSONObject auth=(JSONObject)new Api(vault).request("POST","/api/mobile/login/",new JSONObject().put("username","joint114qa-"+platform+"-lead").put("password","QA-only-joint-114-784392!").put("api_key",vault.get("api_key")));
    vault.clearSession();vault.put("token",auth.getString("token"));vault.put("user",auth.getJSONObject("user").toString());vault.put("offline-policy",auth.getJSONObject("policy").toString());vault.put("server_online","false");vault.put("deferred_media","true");vault.put("status_unblock","1");vault.put("sync_blocked","{}");vault.put("media_blocked","{}");vault.put("sync_retry_at","0");vault.put("media_retry_at","0");api=new Api(vault);store=OfflineStore.get(c);idle();sync();
  }
  int id(String kind)throws Exception{return fixtures.getJSONObject("jobs").getInt(kind);}
  JSONObject job(int id)throws Exception{return (JSONObject)api.request("GET","/api/appointments/"+id+"/",null);}
  JSONObject post(String path,JSONObject body)throws Exception{return (JSONObject)api.request("POST",path,body);}
  void idle()throws Exception{long end=SystemClock.uptimeMillis()+45000;while(OfflineSync.running&&SystemClock.uptimeMillis()<end)Thread.sleep(40);assertFalse("Sync finished",OfflineSync.running);}
  void sync()throws Exception {for(int i=0;i<15;i++){vault.put("sync_retry_at","0");vault.put("media_retry_at","0");OfflineSync.synchronize(c,false);idle();OfflineSync.uploadMedia(c);Thread.sleep(250);idle();if(store.pending()==0)return;}assertEquals(vault.get("sync_error")+" "+vault.get("media_error"),0,store.pending());}
  void disconnect()throws Exception {shell("su 0 iptables -I OUTPUT -p tcp --dport 8021 -j REJECT");isolatedNetwork=true;vault.put("server_online","false");try{api.request("GET","/api/mobile/offline-snapshot/",null,500,500);fail("Emulator QA connection should be refused");}catch(IOException expected){}}
  void reconnect()throws Exception {if(isolatedNetwork){shell("su 0 iptables -D OUTPUT -p tcp --dport 8021 -j REJECT");isolatedNetwork=false;}}
  @Override protected void tearDown()throws Exception {try{reconnect();}finally{super.tearDown();}}
  void open(JSONObject selected)throws Exception {main=(MainActivity)in.startActivitySync(new Intent(c,MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));Thread.sleep(1300);in.waitForIdleSync();c.stopService(new Intent(c,DispatchService.class));vault.put("server_online","false");in.runOnMainSync(()->main.detail(selected));in.waitForIdleSync();}
  TextView label(View view,String needle){if(view instanceof TextView&&((TextView)view).getText().toString().startsWith(needle))return (TextView)view;if(view instanceof ViewGroup){ViewGroup group=(ViewGroup)view;for(int i=0;i<group.getChildCount();i++){TextView found=label(group.getChildAt(i),needle);if(found!=null)return found;}}return null;}
  byte[] photo()throws Exception {Bitmap image=Bitmap.createBitmap(600,360,Bitmap.Config.ARGB_8888);Canvas canvas=new Canvas(image);canvas.drawColor(0xff285890);Paint paint=new Paint();paint.setColor(0xffff9922);canvas.drawRect(60,60,250,180,paint);ByteArrayOutputStream out=new ByteArrayOutputStream();image.compress(Bitmap.CompressFormat.JPEG,85,out);image.recycle();return out.toByteArray();}
  JSONObject complete(String note)throws Exception{return new JSONObject().put("status","completed").put("resolution",note).put("recipient_name","Cliente QA").put("signature","").put("checklist_answers",new JSONObject()).put("report_delivery","none");}
  JSONObject choice(JSONObject row)throws Exception {return post("/api/appointments/"+row.getInt("id")+"/execution-mode/",new JSONObject().put("request_id",UUID.randomUUID().toString()).put("mode","joint").put("version",row.getInt("version")));}
  public void testJointOfflineChoiceExecutionAndPhotosSynchronizeOnce()throws Exception {
    int id=id("joint");JSONObject original=job(id);assertEquals("legacy",original.getString("execution_mode"));store.saveRemote(original);disconnect();JSONObject local=store.beginJoint(original);assertTrue(local.getBoolean("joint_pending"));assertEquals(2,local.getJSONArray("joint_participants").length());
    local=store.enqueue(local,"transition",new JSONObject().put("status","working").put("joint_from_state","scheduled"),null);
    local=store.enqueue(local,"photo",new JSONObject().put("source","camera").put("category","during").put("description","Depois do PC: categoria durante preservada"),photo());
    vault.draft(id,complete("Atendimento conjunto totalmente offline sem GPS").toString());store.enqueue(local,"transition",complete("Atendimento conjunto totalmente offline sem GPS").put("joint_from_state","working").put("joint_base",new JSONObject()),null);
    assertEquals(4,store.pending());String order=new JSONArray(store.batch()).toString();OfflineSync.synchronize(c,false);idle();assertEquals(order,new JSONArray(store.batch()).toString());assertFalse(vault.draft(id).isEmpty());assertEquals(1,store.localPhotos(id).length());reconnect();
    sync();JSONObject result=job(id);assertEquals("completed",result.getString("status"));assertEquals("joint",result.getString("execution_mode"));assertEquals(1,result.getInt("photo_count"));int version=result.getInt("version");sync();assertEquals(version,job(id).getInt("version"));
  }
  public void testEarlyDepartureAndStalePeerWorkAreAutomaticallyReconciled()throws Exception {
    int id=id("leave");JSONObject original=job(id);store.saveRemote(original);JSONObject local=store.beginJoint(original);local=store.enqueue(local,"transition",new JSONObject().put("status","working").put("joint_from_state","scheduled"),null);local=store.enqueue(local,"participation_end",new JSONObject().put("note","Precisei sair; colega continua na mesma O.S."),null);assertTrue(MobileUi.participationEnded(local,new JSONObject(vault.get("user"))));sync();JSONObject active=job(id);assertEquals("working",active.getString("status"));assertEquals(2,active.getJSONArray("joint_participants").length());assertFalse(active.getJSONArray("joint_participants").getJSONObject(0).isNull("ended_at"));
    // The other booked technician completes the same O.S. through a real server session.
    JSONObject peerAuth=(JSONObject)api.request("POST","/api/mobile/login/",new JSONObject().put("username","joint114qa-"+platform+"-peer").put("password","QA-only-joint-114-784392!").put("api_key",vault.get("api_key")));
    Api peer=new Api(vault,vault.get("server"),peerAuth.getString("token"));JSONObject form=(JSONObject)peer.request("GET","/api/appointments/"+id+"/joint-draft/",null);
    JSONObject completion=complete("Colega concluiu após saída individual");JSONObject changes=new JSONObject().put("resolution",completion.getString("resolution")).put("recipient_name",completion.getString("recipient_name"));JSONObject saved=(JSONObject)peer.request("PATCH","/api/appointments/"+id+"/joint-draft/",new JSONObject().put("base",form.getJSONObject("fields")).put("changes",changes));JSONObject body=completion.put("version",saved.getJSONObject("appointment").getInt("version"));
    peer.request("POST","/api/appointments/"+id+"/transition/",body);assertEquals("completed",job(id).getString("status"));
    // A separately cached old state cannot reopen/replace the team's canonical conclusion.
    store.saveRemote(original);JSONObject stale=store.enqueue(original,"transition",new JSONObject().put("status","working"),null);store.enqueue(stale,"photo",new JSONObject().put("source","camera").put("category","before"),photo());vault.draft(id,"{\"resolution\":\"Registro antigo preservado\"}");String op=store.batch().get(0);JSONObject photoOp=store.operation(store.batch().get(1),false);String path=photoOp.optString("photo_file");sync();assertEquals("completed",job(id).getString("status"));assertTrue(vault.get("joint_reconciliation_"+id).length()>0);assertTrue(vault.get("joint_draft_archive_"+id+"_"+op).contains("preservado"));assertEquals("",vault.draft(id));
    android.database.Cursor cursor=store.getReadableDatabase().rawQuery("SELECT count(*) FROM outbox WHERE scope LIKE ?",new String[]{"%-sync-archive-joint-%"});try{assertTrue(cursor.moveToFirst());assertTrue(cursor.getInt(0)>=2);}finally{cursor.close();}
  }
  public void testPhotoStagesNativeOrderReferenceSeparationAndRotation()throws Exception {
    int id=id("photos");JSONObject remote=job(id);JSONArray references=(JSONArray)api.request("GET","/api/appointments/"+id+"/attachments/",null);store.saveRemote(remote);disconnect();JSONObject started=store.enqueue(remote,"transition",new JSONObject().put("status","working"),null);open(started);View root=main.getWindow().getDecorView();TextView before=label(root,"Foto antes · obrigatória"),work=label(root,"O QUE DEVE SER FEITO"),reference=label(root,"Fotos anexadas ao agendamento"),during=label(root,"Foto durante · opcional"),after=label(root,"Foto depois · obrigatória"),finish=label(root,"Finalizar atendimento");assertNotNull(before);assertNotNull(work);assertNotNull(reference);assertNotNull(during);assertNotNull(after);assertNotNull(finish);
    assertTrue(before.getTop()<work.getTop()||before.getParent()!=work.getParent());
    // Explicit category controls, multiple and interleaved evidence: labels never infer category.
    JSONObject local=started;for(String category:new String[]{"before","during","after","before","after"})local=store.enqueue(local,"photo",new JSONObject().put("source","camera").put("category",category).put("description","antes e depois no texto"),photo());
    final JSONObject visible=local;in.runOnMainSync(()->main.detail(visible));in.waitForIdleSync();screenshot("photos-114-"+platform+".png");assertEquals(2,MobileUi.completionPhotos(local).getInt("before"));assertEquals(1,MobileUi.completionPhotos(local).getInt("during"));assertEquals(2,MobileUi.completionPhotos(local).getInt("after"));
    JSONArray attachments=references;assertEquals("reference",attachments.getJSONObject(0).getString("category"));
    Bitmap bitmap=BitmapFactory.decodeByteArray(photo(),0,photo().length);final Dialog[] viewer={null};in.runOnMainSync(()->viewer[0]=main.showPhoto(attachments.optJSONObject(0),bitmap));in.waitForIdleSync();assertTrue(text(viewer[0].getWindow().getDecorView(),"Girar"));ZoomImageView zoom=findZoom(viewer[0].getWindow().getDecorView());assertNotNull(zoom);float[] matrixBefore=new float[9],matrixAfter=new float[9];zoom.getImageMatrix().getValues(matrixBefore);in.runOnMainSync(zoom::rotateClockwise);in.waitForIdleSync();zoom.getImageMatrix().getValues(matrixAfter);assertFalse(Arrays.equals(matrixBefore,matrixAfter));in.runOnMainSync(()->zoom.zoom(2f,zoom.getWidth()/2f,zoom.getHeight()/2f));screenshot("viewer-114-"+platform+".png");in.runOnMainSync(viewer[0]::dismiss);
    store.enqueue(local,"transition",complete("Fotos organizadas por finalidade").put("attachments_pending",true),null);reconnect();sync();JSONObject result=job(id);assertEquals("completed",result.getString("status"));assertEquals(5,result.getInt("photo_count"));assertEquals(1,result.getJSONObject("photo_counts").getInt("reference"));assertEquals(2,result.getJSONObject("photo_counts").getInt("before"));assertEquals(1,result.getJSONObject("photo_counts").getInt("during"));assertEquals(2,result.getJSONObject("photo_counts").getInt("after"));
  }
  ZoomImageView findZoom(View view){if(view instanceof ZoomImageView)return (ZoomImageView)view;if(view instanceof ViewGroup){ViewGroup g=(ViewGroup)view;for(int i=0;i<g.getChildCount();i++){ZoomImageView v=findZoom(g.getChildAt(i));if(v!=null)return v;}}return null;}
}
