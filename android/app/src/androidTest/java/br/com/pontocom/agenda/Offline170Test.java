package br.com.pontocom.agenda;

import android.content.*;
import android.graphics.*;
import android.util.Base64;
import androidx.test.platform.app.InstrumentationRegistry;
import java.io.*;
import java.util.*;
import junit.framework.TestCase;
import org.json.*;

/** Three separate instrumentation launches, with the QA server stopped during B. */
public class Offline170Test extends TestCase {
  Context context() {
    return InstrumentationRegistry.getInstrumentation().getTargetContext();
  }
  JSONObject point() throws Exception {
    return new JSONObject()
        .put("latitude", -31.3)
        .put("longitude", -54.1)
        .put("accuracy", 10)
        .put("captured_at", Gps.iso(System.currentTimeMillis()));
  }
  public void testA_prepare() throws Exception {
    Context c = context();
    c.stopService(new Intent(c, DispatchService.class));
    Vault v = new Vault(c);
    v.clearSession();
    v.put("server", "http://10.0.2.2:8021");
    Api api = new Api(v);
    JSONObject login = (JSONObject) api.request("POST", "/api/mobile/login/",
        new JSONObject()
            .put("username", "mobileqa")
            .put("password", "QA-only-test-934873!")
            .put("api_key", "android-qa-key-only-not-for-production-123456789"));
    v.put("token", login.getString("token"));
    v.put("user", login.getJSONObject("user").toString());
    v.put("sync_error", "");
    v.put("sync_prompted", "false");
    v.put("sync_requested", "false");
    v.put("sync_requested", "false");
    v.put("sync_waiting", "false");
    assertEquals("Fixture has no pending work before starting", 0, OfflineStore.get(c).pending());
    JSONObject clients = (JSONObject) api.request(
        "POST", "/api/clients/search/", new JSONObject().put("q", "Android QA"));
    JSONArray services = (JSONArray) api.request("GET", "/api/services/", null);
    Calendar day = Calendar.getInstance(TimeZone.getTimeZone("America/Sao_Paulo"));
    day.add(Calendar.DATE, 1);
    day.set(Calendar.HOUR_OF_DAY, 9);
    day.set(Calendar.MINUTE, 0);
    day.set(Calendar.SECOND, 0);
    JSONObject data =
        new JSONObject()
            .put("client", clients.getJSONArray("results").getJSONObject(0).getInt("id"))
            .put("service", services.getJSONObject(0).getInt("id"))
            .put("technician", login.getJSONObject("user").getInt("id"))
            .put("starts_at", Gps.iso(day.getTimeInMillis()))
            .put("ends_at", Gps.iso(day.getTimeInMillis() + 3600000))
            .put("description", "QA 170 · execução sem servidor");
    JSONObject job = (JSONObject) api.request("POST", "/api/appointments/", data);
    v.put("qa170-job", "" + job.getInt("id"));
    OfflineSync.pull(c);
    assertNotNull(OfflineStore.get(c).job(job.getInt("id")));
    assertFalse(OfflineStore.get(c).job(job.getInt("id")).optString("offline_ticket").isEmpty());
  }
  public void testB_collectWithoutServer() throws Exception {
    Context c = context();
    Vault v = new Vault(c);
    Api api = new Api(v);
    try {
      api.request("GET", "/api/mobile/offline-snapshot/", null);
      fail("QA server must be stopped for this test");
    } catch (IOException expected) {
    }
    v.put("server_online", "false");
    v.put("sync_waiting", "true");
    int id = Integer.parseInt(v.get("qa170-job"));
    OfflineStore store = OfflineStore.get(c);
    JSONObject job = store.job(id);
    job = OfflineSync.submit(c, job, "transition",
        new JSONObject().put("status", "working").put("location", point()), null);
    Bitmap photo = Bitmap.createBitmap(100, 100, Bitmap.Config.ARGB_8888);
    photo.eraseColor(Color.BLUE);
    ByteArrayOutputStream bytes = new ByteArrayOutputStream();
    photo.compress(Bitmap.CompressFormat.JPEG, 85, bytes);
    photo.recycle();
    job = OfflineSync.submit(c, job, "photo",
        new JSONObject()
            .put("source", "camera")
            .put("category", "after")
            .put("description", "Foto offline QA"),
        bytes.toByteArray());
    job = OfflineSync.submit(
        c, job, "location", point().put("address", "Rua de teste offline"), null);
    Bitmap sign = Bitmap.createBitmap(500, 160, Bitmap.Config.ARGB_8888);
    Canvas canvas = new Canvas(sign);
    canvas.drawColor(Color.WHITE);
    Paint pen = new Paint();
    pen.setColor(Color.BLACK);
    pen.setStrokeWidth(5);
    for (int x = 20; x < 460; x += 20)
      canvas.drawLine(x, 40 + x % 70, x + 20, 40 + (x + 20) % 70, pen);
    ByteArrayOutputStream png = new ByteArrayOutputStream();
    sign.compress(Bitmap.CompressFormat.PNG, 100, png);
    sign.recycle();
    JSONObject completion =
        new JSONObject()
            .put("status", "completed")
            .put("location", point())
            .put("resolution", "Execução offline completa com reinício de processo")
            .put("internal_notes", "Nota interna QA")
            .put("recipient_name", "Cliente QA")
            .put("document_type", "RG")
            .put("recipient_document", "12345678")
            .put("signature",
                "data:image/png;base64," + Base64.encodeToString(png.toByteArray(), Base64.NO_WRAP))
            .put("checklist_answers", new JSONObject().put("tested", true))
            .put("report_delivery", "none");
    job = OfflineSync.submit(c, job, "transition", completion, null);
    assertEquals(4, store.pending());
    assertEquals("completed", job.getString("status"));
    assertTrue(job.getBoolean("pending_sync"));
    assertEquals(1, store.localPhotos(id).length());
    assertTrue(new Vault(c).get("token").length() > 0);
  }
  public void testC_restartAndRetryAfterLostReply() throws Exception {
    Context c = context();
    Vault v = new Vault(c);
    OfflineStore store = OfflineStore.get(c);
    Api api = new Api(v);
    int id = Integer.parseInt(v.get("qa170-job"));
    assertEquals("Queue survives app process death", 4, store.pending());
    assertEquals("completed", store.job(id).getString("status"));
    List<String> ids = store.batch();
    JSONObject first = store.operation(ids.get(0));
    // Simulate a server commit whose response was lost: do not acknowledge locally.
    assertFalse(((JSONObject) api.request("POST", "/api/mobile/offline-replay/", first))
            .getBoolean("duplicate"));
    OfflineSync.synchronize(c);
    assertEquals(v.get("sync_error"), "", v.get("sync_error"));
    assertEquals(0, store.pending());
    JSONObject job = (JSONObject) api.request("GET", "/api/appointments/" + id + "/", null);
    assertEquals("completed", job.getString("status"));
    assertEquals(1, job.getInt("photo_count"));
    assertTrue(job.getInt("report_number") > 0);
    assertFalse(store.job(id).optBoolean("pending_sync"));
    assertEquals(0, store.localPhotos(id).length());
    assertEquals("completed", store.job(id).getString("status"));
    assertEquals("100", v.get("sync_progress"));
  }
  public void testD_accountIsolationAndHours() throws Exception {
    Context c = context();
    Vault v = new Vault(c);
    String original = v.get("user");
    int id = Integer.parseInt(v.get("qa170-job"));
    try {
      v.put("user", new JSONObject(original).put("id", 999999).toString());
      assertNull(OfflineStore.get(c).job(id));
      assertEquals(0, OfflineStore.get(c).pending());
    } finally {
      v.put("user", original);
    }
    JSONObject hours =
        new JSONObject("{\"6\":[{\"open\":\"22:00\",\"close\":\"06:00\",\"on_call\":true}]}");
    Calendar day = Calendar.getInstance(TimeZone.getTimeZone("America/Sao_Paulo"));
    day.set(2026, 9, 5, 5, 0, 0);
    assertEquals("Em plantão", BusinessHours.status(hours, day.getTimeInMillis()));
    day.set(Calendar.HOUR_OF_DAY, 8);
    assertEquals("Fechado", BusinessHours.status(hours, day.getTimeInMillis()));
  }
  public void testE_automaticBackgroundSynchronization() throws Exception {
    Context c = context();
    Vault v = new Vault(c);
    v.clearSession();
    v.put("server", "http://10.0.2.2:8021");
    Api api = new Api(v);
    JSONObject login = (JSONObject) api.request("POST", "/api/mobile/login/",
        new JSONObject()
            .put("username", "mobileqa")
            .put("password", "QA-only-test-934873!")
            .put("api_key", "android-qa-key-only-not-for-production-123456789"));
    v.put("token", login.getString("token"));
    v.put("user", login.getJSONObject("user").toString());
    v.put("sync_error", "");
    OfflineSync.pull(c);
    JSONArray jobs = OfflineStore.get(c).jobs();
    JSONObject job = null;
    for (int i = 0; i < jobs.length(); i++)
      if (jobs.getJSONObject(i)
              .optString("description")
              .equals("QA 170 novo no servidor durante queda") && jobs.getJSONObject(i).optString("status").equals("scheduled"))
        job = jobs.getJSONObject(i);
    assertNotNull("A job added while phone was offline was merged", job);
    int id = job.getInt("id");
    v.put("server_online", "false");
    if (!OfflineStore.get(c).hasPending(id))
      OfflineSync.submit(c, job, "transition",
          new JSONObject().put("status", "working").put("location", point()), null);
    assertTrue(OfflineStore.get(c).pending() >= 1);
    assertEquals("scheduled",
        ((JSONObject) api.request("GET", "/api/appointments/" + id + "/", null))
            .getString("status"));
    android.app.Instrumentation instrument = InstrumentationRegistry.getInstrumentation();
    MainActivity activity = (MainActivity) instrument.startActivitySync(
        new Intent(c, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
    try {
      // No consent dialog. Moving to background must not prevent draining the durable queue.
      instrument.runOnMainSync(() -> activity.moveTaskToBack(true));
      long deadline = android.os.SystemClock.uptimeMillis() + 20000;
      while (android.os.SystemClock.uptimeMillis() < deadline
          && (OfflineStore.get(c).pending() > 0 || OfflineSync.running))
        android.os.SystemClock.sleep(100);
      assertEquals(v.get("sync_error"), 0, OfflineStore.get(c).pending());
      assertEquals("working",
          ((JSONObject) api.request("GET", "/api/appointments/" + id + "/", null))
              .getString("status"));
    } finally {
      instrument.runOnMainSync(activity::finish);
      c.stopService(new Intent(c, DispatchService.class));
    }
  }
  public void testF_documentValidationAndProtectedDrafts() throws Exception {
    assertTrue(Documents.valid("CPF", "529.982.247-25"));
    assertFalse(Documents.valid("CPF", "11111111111"));
    assertFalse(Documents.valid("CPF", "52998224726"));
    assertTrue(Documents.valid("RG", "12.345.678"));
    assertFalse(Documents.valid("RG", "123"));
    Vault v = new Vault(context());
    String account = v.get("user");
    v.draft(777, "rascunho preservado");
    v.clearSession();
    v.put("user", account);
    assertEquals("rascunho preservado", v.draft(777));
    try {
      v.put("user", new JSONObject(account).put("id", 99999).toString());
      assertEquals("", v.draft(777));
    } finally {
      v.put("user", account);
      v.draft(777, "");
    }
  }
}
