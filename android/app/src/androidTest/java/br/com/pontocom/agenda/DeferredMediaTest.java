package br.com.pontocom.agenda;

import android.content.*;
import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import android.graphics.*;
import android.util.Base64;
import androidx.test.platform.app.InstrumentationRegistry;
import java.io.*;
import java.util.*;
import junit.framework.TestCase;
import org.json.*;

/** Dedicated QA/emulator only: legacy queue migration, lightweight close, then media. */
public class DeferredMediaTest extends TestCase {
  JSONObject point() throws Exception {
    return new JSONObject().put("latitude",-31.3).put("longitude",-54.1).put("accuracy",10).put("captured_at",Gps.iso(System.currentTimeMillis()));
  }
  public void testUpgradeSchemaDoesNotDiscardQueue() throws Exception {
    Context c=InstrumentationRegistry.getInstrumentation().getTargetContext();
    SQLiteDatabase old=SQLiteDatabase.create(null);
    try {
      old.execSQL("CREATE TABLE outbox (seq INTEGER PRIMARY KEY AUTOINCREMENT, scope TEXT NOT NULL, id TEXT NOT NULL UNIQUE, job INTEGER NOT NULL, body TEXT NOT NULL, photo TEXT)");
      old.execSQL("INSERT INTO outbox(scope,id,job,body,photo) VALUES('QA','old',59,'encrypted-original','photo-original')");
      OfflineStore.get(c).onUpgrade(old,1,2);
      try(Cursor row=old.rawQuery("SELECT body,photo,media_ready,media_body FROM outbox WHERE id='old'",null)) {
        assertTrue(row.moveToFirst());assertEquals("encrypted-original",row.getString(0));assertEquals("photo-original",row.getString(1));assertEquals(0,row.getInt(2));assertTrue(row.isNull(3));
      }
    } finally {old.close();}
  }
  public void testLegacyQueuedPhotoClosesBeforeBytesAndSurvivesRetry() throws Exception {
    Context c=InstrumentationRegistry.getInstrumentation().getTargetContext();
    c.stopService(new Intent(c,DispatchService.class));
    Vault v=new Vault(c);v.put("server","http://10.0.2.2:8021");Api api=new Api(v);
    JSONObject login=(JSONObject)api.request("POST","/api/mobile/login/",new JSONObject().put("username","mobileqafleet").put("password","QA-only-fleet-934873!").put("api_key","android-qa-key-only-not-for-production-123456789"));
    v.put("token",login.getString("token"));v.put("user",login.getJSONObject("user").toString());v.put("sync_blocked","{}");v.put("sync_error","");v.put("media_blocked","{}");v.put("media_error","");v.put("media_retry_at","0");
    OfflineStore store=OfflineStore.get(c);
    // Use an isolated account; conflicts from earlier tests remain encrypted in their scope.
    OfflineSync.synchronize(c,false);OfflineSync.uploadMedia(c);
    assertEquals("Old QA operations: "+store.batch()+" / "+v.get("sync_error"),0,store.pending());
    OfflineSync.pull(c);
    JSONObject clients=(JSONObject)api.request("POST","/api/clients/search/",new JSONObject().put("q","Android QA"));
    JSONArray services=(JSONArray)api.request("GET","/api/services/",null);
    Calendar day=Calendar.getInstance(TimeZone.getTimeZone("America/Sao_Paulo"));day.add(Calendar.DATE,1);day.set(Calendar.HOUR_OF_DAY,14);day.set(Calendar.MINUTE,0);day.set(Calendar.SECOND,0);
    JSONObject job=(JSONObject)api.request("POST","/api/appointments/",new JSONObject().put("client",clients.getJSONArray("results").getJSONObject(0).getInt("id")).put("service",services.getJSONObject(0).getInt("id")).put("technician",login.getJSONObject("user").getInt("id")).put("starts_at",Gps.iso(day.getTimeInMillis())).put("ends_at",Gps.iso(day.getTimeInMillis()+3600000)).put("description","QA deferred media"));
    int id=job.getInt("id");OfflineSync.pull(c);job=store.job(id);
    job=store.enqueue(job,"transition",new JSONObject().put("status","working").put("location",point()),null);
    Bitmap photo=Bitmap.createBitmap(80,80,Bitmap.Config.ARGB_8888);photo.eraseColor(Color.BLUE);ByteArrayOutputStream jpeg=new ByteArrayOutputStream();photo.compress(Bitmap.CompressFormat.JPEG,85,jpeg);photo.recycle();
    job=store.enqueue(job,"photo",new JSONObject().put("source","camera").put("category","after").put("description","Evidência QA"),jpeg.toByteArray());
    String photoId=store.batch().get(1);
    // Existing 1.8 queue: missing declaration/hash, original encrypted body stays intact.
    JSONObject old=store.operation(photoId,false);old.getJSONObject("payload").remove("sha256");old.getJSONObject("payload").remove("size");
    ContentValues legacy=new ContentValues();legacy.put("body",v.encrypt(old.toString()));store.getWritableDatabase().update("outbox",legacy,"id=?",new String[]{photoId});
    Bitmap sign=Bitmap.createBitmap(500,160,Bitmap.Config.ARGB_8888);Canvas canvas=new Canvas(sign);canvas.drawColor(Color.WHITE);Paint pen=new Paint();pen.setColor(Color.BLACK);pen.setStrokeWidth(5);for(int x=20;x<460;x+=20)canvas.drawLine(x,40+x%70,x+20,40+(x+20)%70,pen);ByteArrayOutputStream png=new ByteArrayOutputStream();sign.compress(Bitmap.CompressFormat.PNG,100,png);sign.recycle();
    job=store.enqueue(job,"transition",new JSONObject().put("status","completed").put("location",point()).put("resolution","Dados leves sincronizados antes da foto").put("recipient_name","Cliente QA").put("document_type","RG").put("recipient_document","12345678").put("signature","data:image/png;base64,"+Base64.encodeToString(png.toByteArray(),Base64.NO_WRAP)).put("checklist_answers",new JSONObject().put("tested",true)).put("report_delivery","none"),null);
    assertEquals(3,store.pending());
    OfflineSync.synchronize(c,false);
    assertEquals("",v.get("sync_error"));assertEquals(1,store.pending());assertTrue(store.batch().isEmpty());assertEquals(1,store.mediaBatch().size());
    JSONObject closed=(JSONObject)api.request("GET","/api/appointments/"+id+"/",null);
    assertEquals("completed",closed.getString("status"));assertEquals(0,closed.getInt("photo_count"));assertEquals(1,closed.getInt("pending_attachment_count"));assertFalse(store.job(id).optBoolean("pending_sync"));assertEquals(1,store.localPhotos(id).length());
    // Bad bytes cannot replace the committed capture declaration.
    try{api.uploadDeferred(photoId,new byte[jpeg.size()]);fail("Corrupt upload accepted");}catch(Api.Failure expected){assertEquals(400,expected.status);}
    OfflineSync.synchronize(c,false);assertEquals(1,store.pending());
    JSONObject declaration=store.declaration(photoId);
    assertFalse(declaration.getJSONObject("payload").has("image"));assertEquals(jpeg.size(),declaration.getJSONObject("payload").getInt("size"));
    OfflineSync.uploadMedia(c);
    long deadline=android.os.SystemClock.uptimeMillis()+10000;while(OfflineSync.running&&android.os.SystemClock.uptimeMillis()<deadline)android.os.SystemClock.sleep(50);
    OfflineSync.pull(c);
    assertEquals(0,store.pending());assertEquals(0,store.localPhotos(id).length());
    closed=(JSONObject)api.request("GET","/api/appointments/"+id+"/",null);assertEquals("completed",closed.getString("status"));assertEquals(1,closed.getInt("photo_count"));assertEquals(0,closed.getInt("pending_attachment_count"));
    assertTrue(((JSONObject)api.uploadDeferred(photoId,jpeg.toByteArray())).getBoolean("duplicate"));
  }
}
