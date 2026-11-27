package br.com.pontocom.agenda;

import android.content.*;
import android.graphics.Bitmap;
import android.os.Build;
import androidx.test.platform.app.InstrumentationRegistry;
import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.util.*;
import junit.framework.TestCase;
import org.json.*;

/** Disposable emulator + QA database only. Verifies archive survives restart and no photo deletion. */
public class SyncResolutionTest extends TestCase {
  public void testPhotoArchiveKeepsOtherPhotoPendingAndBothOriginals() throws Exception {
    assertTrue(Build.HARDWARE.contains("ranchu")||Build.HARDWARE.contains("goldfish"));
    Context c=InstrumentationRegistry.getInstrumentation().getTargetContext();c.stopService(new Intent(c,DispatchService.class));
    Vault v=new Vault(c);String user=v.get("user"),server=v.get("server"),token=v.get("token");
    v.put("server","http://10.0.2.2:8021");v.put("user","{\"id\":91827812}");v.put("token","");
    try {
      OfflineStore store=OfflineStore.get(c);int job=91827812;
      JSONObject row=new JSONObject().put("id",job).put("offline_ticket","QA-only-local").put("status","scheduled").put("version",1);
      store.saveRemote(row);
      for(int i=0;i<2;i++)store.enqueue(store.job(job),"photo",new JSONObject().put("source","camera").put("category","before"),new byte[]{1,2,3});
      JSONArray ops=store.pendingInventory();String first=ops.getJSONObject(0).getString("id"),second=ops.getJSONObject(1).getString("id");
      JSONObject decision=new JSONObject().put("id",UUID.randomUUID().toString()).put("appointment",job).put("operation",first).put("scope","photo");
      assertTrue(store.archivePending(decision));assertNull(store.operation(first,false));assertNotNull(store.operation(second,false));assertTrue(store.hasPending(job));
      assertTrue(new File(c.getFilesDir(),"offline-photos/"+first).exists());assertTrue(new File(c.getFilesDir(),"offline-photos/"+second).exists());
      assertTrue(store.archivePending(decision));assertNotNull(store.operation(second,false));
      assertTrue(store.archivePending(new JSONObject().put("id",UUID.randomUUID().toString()).put("appointment",job).put("operation",second).put("scope","job")));
    } finally {v.put("server",server);v.put("user",user);v.put("token",token);}
  }
  final Map<String,String> cookies = new HashMap<>();
  String csrf = "";
  JSONObject web(String method, String path, JSONObject body) throws Exception {
    HttpURLConnection connection = (HttpURLConnection)new URL("http://10.0.2.2:8021"+path).openConnection();
    connection.setRequestMethod(method);connection.setConnectTimeout(10000);connection.setReadTimeout(10000);
    StringBuilder cookie=new StringBuilder();for(Map.Entry<String,String> entry:cookies.entrySet())cookie.append(entry.getKey()).append("=").append(entry.getValue()).append("; ");
    connection.setRequestProperty("Cookie",cookie.toString());connection.setRequestProperty("X-CSRFToken",csrf);
    if(body!=null){connection.setDoOutput(true);connection.setRequestProperty("Content-Type","application/json");try(OutputStream out=connection.getOutputStream()){out.write(body.toString().getBytes(StandardCharsets.UTF_8));}}
    int code=connection.getResponseCode();
    for(Map.Entry<String,List<String>> header:connection.getHeaderFields().entrySet())if("Set-Cookie".equalsIgnoreCase(header.getKey()))for(String value:header.getValue()){String first=value.split(";",2)[0];String[] parts=first.split("=",2);cookies.put(parts[0],parts[1]);}
    ByteArrayOutputStream output=new ByteArrayOutputStream();try(InputStream in=code>=400?connection.getErrorStream():connection.getInputStream()){if(in!=null){byte[] bytes=new byte[4096];int n;while((n=in.read(bytes))!=-1)output.write(bytes,0,n);}}
    String raw=new String(output.toByteArray(),StandardCharsets.UTF_8);
    assertTrue("QA HTTP "+code+": "+raw,code<400);
    JSONObject result=raw.isEmpty()?new JSONObject():new JSONObject(raw);
    if(result.has("csrf"))csrf=result.getString("csrf");
    else if(cookies.containsKey("csrftoken"))csrf=cookies.get("csrftoken");
    connection.disconnect();return result;
  }
  public void testCancelledPhoneQueueResolvedOnWebAndArchivedWithoutDeletingPhotos() throws Exception {
    assertTrue("Emulator only",Build.HARDWARE.contains("ranchu")||Build.HARDWARE.contains("goldfish"));
    Context c=InstrumentationRegistry.getInstrumentation().getTargetContext();c.stopService(new Intent(c,DispatchService.class));
    Vault v=new Vault(c);v.clearSession();v.put("server","http://10.0.2.2:8021");
    Api mobile=new Api(v);JSONObject login=(JSONObject)mobile.request("POST","/api/mobile/login/",new JSONObject()
        .put("username","mobileqa").put("password","QA-only-test-934873!").put("api_key","android-qa-key-only-not-for-production-123456789"));
    v.put("token",login.getString("token"));v.put("user",login.getJSONObject("user").toString());
    v.put("sync_blocked","{}");v.put("media_blocked","{}");v.put("sync_error","");
    OfflineSync.pull(c);
    web("GET","/api/session/",null);web("POST","/api/login/",new JSONObject().put("username","androidqaadmin").put("password","QA-only-admin-439482!"));
    JSONObject clients=(JSONObject)mobile.request("POST","/api/clients/search/",new JSONObject().put("q","Android QA"));
    JSONArray services=(JSONArray)mobile.request("GET","/api/services/",null);
    long tomorrow=System.currentTimeMillis()+86400000L;
    JSONObject created=(JSONObject)mobile.request("POST","/api/appointments/",new JSONObject()
        .put("client",clients.getJSONArray("results").getJSONObject(0).getInt("id"))
        .put("service",services.getJSONObject(0).getInt("id")).put("technician",login.getJSONObject("user").getInt("id"))
        .put("starts_at",Gps.iso(tomorrow)).put("ends_at",Gps.iso(tomorrow+3600000L)).put("description","QA arquivo administrativo Android"));
    int id=created.getInt("id");String photoId="";
    try {
      JSONObject job=(JSONObject)mobile.request("GET","/api/appointments/"+id+"/",null);
      OfflineStore store=OfflineStore.get(c);store.saveRemote(job);
      store.enqueue(job,"transition",new JSONObject().put("status","traveling"),null);
      Bitmap bitmap=Bitmap.createBitmap(40,40,Bitmap.Config.ARGB_8888);ByteArrayOutputStream image=new ByteArrayOutputStream();bitmap.compress(Bitmap.CompressFormat.JPEG,80,image);bitmap.recycle();
      store.enqueue(store.job(id),"photo",new JSONObject().put("category","before").put("source","camera"),image.toByteArray());
      JSONArray inventory=store.pendingInventory();String root="";
      for(int i=0;i<inventory.length();i++){JSONObject op=inventory.getJSONObject(i);if(op.getInt("appointment")!=id)continue;if(op.getString("kind").equals("transition"))root=op.getString("id");else if(op.getString("kind").equals("photo"))photoId=op.getString("id");}
      assertFalse(root.isEmpty());assertFalse(photoId.isEmpty());
      web("DELETE","/api/appointments/"+id+"/",new JSONObject().put("version",job.getInt("version")).put("reason","Cancelado para teste de reconciliação"));
      OfflineSync.synchronize(c,false);assertTrue(store.hasPending(id));assertFalse(v.get("sync_error").isEmpty());
      JSONObject current=web("GET","/api/appointments/"+id+"/",null);
      assertEquals(1,current.getJSONArray("sync_issues").length());
      JSONObject decision=web("POST","/api/appointments/"+id+"/sync-issues/"+root+"/resolve/",new JSONObject()
          .put("action","archive").put("version",current.getInt("version")).put("reason","Manter cancelamento confirmado em QA").put("confirm",true));
      OfflineSync.synchronize(c,false);
      assertFalse(store.hasPending(id));assertEquals("cancelled",store.job(id).getString("status"));assertEquals("",v.get("sync_error"));
      File file=new File(c.getFilesDir(),"offline-photos/"+photoId);assertTrue("Unsent photo must survive archive",file.exists());
      JSONObject resolved=web("GET","/api/appointments/"+id+"/",null);assertEquals(0,resolved.getJSONArray("sync_issues").length());
      JSONObject repeated=new JSONObject().put("id",decision.getString("resolution")).put("operation",root).put("appointment",id).put("action","archive");
      assertTrue("Archive receipt survives a lost response",store.archivePending(repeated));assertTrue(file.exists());
      OfflineSync.synchronize(c,false);assertFalse(store.hasPending(id));assertTrue(file.exists());
    } finally {
      JSONObject current=web("GET","/api/appointments/"+id+"/",null);
      web("POST","/api/appointments/"+id+"/permanent-delete/",new JSONObject().put("version",current.getInt("version")));
      c.stopService(new Intent(c,DispatchService.class));
    }
  }
}
