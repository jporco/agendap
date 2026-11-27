package br.com.pontocom.agenda;

import android.app.*;
import android.content.*;
import android.graphics.*;
import android.os.*;
import android.view.MotionEvent;
import androidx.test.platform.app.InstrumentationRegistry;
import java.io.*;
import junit.framework.TestCase;
import org.json.*;

/** Runs only against the isolated agenda_android_qa database on emulator host port 8021. */
public class NativeWorkflowTest extends TestCase {
  private Instrumentation getInstrumentation() {
    return InstrumentationRegistry.getInstrumentation();
  }
  public void testNativeWorkflow() throws Exception {
    Context context = getInstrumentation().getTargetContext();
    Vault vault = new Vault(context);
    vault.clearSession();
    vault.put("server", "http://10.0.2.2:8021");
    vault.put("api_key", "android-qa-key-only-not-for-production-123456789");
    assertEquals("http://10.1.1.6:8019", Api.normalize("10.1.1.6:8019/"));
    try {
      Api.normalize("http://example.com");
      fail("Public cleartext must be rejected");
    } catch (IOException expected) {
    }
    vault.put("roundtrip", "segredo de teste");
    assertEquals("segredo de teste", new Vault(context).get("roundtrip"));
    Api api = new Api(vault);
    JSONObject credentials = new JSONObject()
                                 .put("username", "mobileqa")
                                 .put("password", "QA-only-test-934873!")
                                 .put("api_key", vault.get("api_key"));
    JSONObject login = (JSONObject) api.request("POST", "/api/mobile/login/", credentials);
    vault.put("token", login.getString("token"));
    vault.put("user", login.getJSONObject("user").toString());
    JSONObject clients = (JSONObject) api.request(
        "POST", "/api/clients/search/", new JSONObject().put("q", "Android QA"));
    JSONArray services = (JSONArray) api.request("GET", "/api/services/", null);
    long starts = System.currentTimeMillis() + Build.VERSION.SDK_INT * 3600000L;
    JSONObject body =
        new JSONObject()
            .put("client", clients.getJSONArray("results").getJSONObject(0).getInt("id"))
            .put("service", services.getJSONObject(0).getInt("id"))
            .put("technician", login.getJSONObject("user").getInt("id"))
            .put("starts_at", Gps.iso(starts))
            .put("ends_at", Gps.iso(starts + 3600000))
            .put("description", "Teste nativo Android " + Build.VERSION.SDK_INT);
    JSONObject job = null;
    for (int attempt = 0; attempt < 10; attempt++) {
      try {
        job = (JSONObject) api.request("POST", "/api/appointments/", body);
        break;
      } catch (Api.Failure e) {
        if (e.status != 400)
          throw e;
        starts += 24 * 3600000L;
        body.put("starts_at", Gps.iso(starts)).put("ends_at", Gps.iso(starts + 3600000L));
      }
    }
    assertNotNull("Available QA booking slot", job);
    int id = job.getInt("id");
    vault.put("qa-photo-job", String.valueOf(id));
    JSONObject sync = (JSONObject) api.request("GET", "/api/mobile/sync/", null);
    assertTrue(sync.getJSONArray("notifications").length() > 0);
    vault.put("cache", sync.toString());
    JSONObject point = new JSONObject()
                           .put("latitude", -29.5)
                           .put("longitude", -51.1)
                           .put("accuracy", 12)
                           .put("captured_at", Gps.iso(System.currentTimeMillis()));
    JSONArray vehicles =
        (JSONArray) api.request("GET", "/api/mobile/appointments/" + id + "/vehicles/", null);
    assertTrue(vehicles.length() > 0);
    String endpoint = "/api/appointments/" + id + "/transition/";
    JSONObject transition = new JSONObject()
                                .put("status", "traveling")
                                .put("version", job.getInt("version"))
                                .put("vehicle", vehicles.getJSONObject(0).getInt("id"))
                                .put("location", point);
    job = (JSONObject) api.request("POST", endpoint, transition);
    for (String phase : new String[] {"paused", "traveling", "working"})
      job = (JSONObject) api.request("POST", endpoint,
          new JSONObject()
              .put("status", phase)
              .put("version", job.getInt("version"))
              .put("location", point));
    Bitmap image = Bitmap.createBitmap(200, 200, Bitmap.Config.ARGB_8888);
    image.eraseColor(Color.BLUE);
    ByteArrayOutputStream photo = new ByteArrayOutputStream();
    image.compress(Bitmap.CompressFormat.JPEG, 80, photo);
    image.recycle();
    JSONArray uploads = (JSONArray) api.upload(id, "after", photo.toByteArray());
    assertEquals(1, uploads.length());
    final String[] signature = {""};
    getInstrumentation().runOnMainSync(() -> {
      SignatureView view = new SignatureView(context);
      android.widget.FrameLayout parent = new android.widget.FrameLayout(context);
      parent.addView(view);
      view.layout(0, 0, 500, 180);
      long time = SystemClock.uptimeMillis();
      view.onTouchEvent(MotionEvent.obtain(time, time, MotionEvent.ACTION_DOWN, 20, 90, 0));
      for (int x = 25; x < 460; x += 15)
        view.onTouchEvent(
            MotionEvent.obtain(time, time + x, MotionEvent.ACTION_MOVE, x, 50 + (x % 80), 0));
      view.onTouchEvent(MotionEvent.obtain(time, time + 500, MotionEvent.ACTION_UP, 460, 90, 0));
      signature[0] = view.encode();
    });
    assertTrue(signature[0].startsWith("data:image/png;base64,"));
    JSONObject completed =
        new JSONObject()
            .put("status", "completed")
            .put("version", job.getInt("version"))
            .put("location", point)
            .put("resolution", "Teste integrado de assinatura, foto e conclusão nativa")
            .put("recipient_name", "Recebedor QA")
            .put("document_type", "RG")
            .put("recipient_document", "12345678")
            .put("signature", signature[0])
            .put("checklist_answers", new JSONObject().put("tested", true));
    job = (JSONObject) api.request("POST", endpoint, completed);
    assertEquals("completed", job.getString("status"));
    File report = api.downloadReport(id, new File(context.getFilesDir(), "report-" + id + ".pdf"));
    try (FileInputStream input = new FileInputStream(report)) {
      byte[] magic = new byte[5];
      assertEquals(5, input.read(magic));
      assertEquals("%PDF-", new String(magic, "US-ASCII"));
    }
    Activity activity = getInstrumentation().startActivitySync(
        new Intent(context, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
    getInstrumentation().waitForIdleSync();
    java.lang.reflect.Field busy = MainActivity.class.getDeclaredField("busy");
    busy.setAccessible(true);
    long ready = System.currentTimeMillis() + 10000;
    while (busy.getBoolean(activity) && System.currentTimeMillis() < ready) Thread.sleep(50);
    getInstrumentation().runOnMainSync(() -> {
      Intent service = new Intent(context, DispatchService.class);
      if (Build.VERSION.SDK_INT >= 26)
        context.startForegroundService(service);
      else
        context.startService(service);
    });
    long deadline = System.currentTimeMillis() + 12000;
    boolean received = false;
    while (System.currentTimeMillis() < deadline) {
      for (android.service.notification.StatusBarNotification n :
          context.getSystemService(NotificationManager.class).getActiveNotifications())
        if (n.getId() == 1)
          received = true;
      if (received)
        break;
      Thread.sleep(200);
    }
    assertTrue("Foreground availability notification", received);
    // A new booking while the UI is in the background must raise a private notification.
    getInstrumentation().runOnMainSync(() -> activity.moveTaskToBack(true));
    long next = starts + 3 * 3600000L;
    body.put("starts_at", Gps.iso(next)).put("ends_at", Gps.iso(next + 3600000L));
    long assignmentRequestedAt = System.currentTimeMillis();
    JSONObject assigned = null;
    for (int attempt = 0; attempt < 15; attempt++) {
      try { assigned = (JSONObject) api.request("POST", "/api/appointments/", body); break; }
      catch (Api.Failure e) {
        if (e.status != 400) throw e;
        next += 24 * 3600000L;
        body.put("starts_at", Gps.iso(next)).put("ends_at", Gps.iso(next + 3600000L));
      }
    }
    assertNotNull("Available QA background notification booking", assigned);
    int noticeId = 0;
    long cursor = 0;
    boolean more;
    do {
      JSONObject inbox = (JSONObject) api.request("GET", "/api/mobile/sync/?since=" + cursor, null);
      JSONArray notices = inbox.getJSONArray("notifications");
      for (int i = 0; i < notices.length(); i++) {
        JSONObject note = notices.getJSONObject(i);
        cursor = Math.max(cursor, note.getLong("id"));
        if (note.getInt("appointment_id") == assigned.getInt("id")) noticeId = note.getInt("id");
      }
      more = inbox.optBoolean("has_more_notifications");
    } while (more && noticeId == 0);
    assertTrue("Assignment exists in notification inbox", noticeId > 0);
    boolean newNotice = false;
    deadline = System.currentTimeMillis() + 45000;
    while (System.currentTimeMillis() < deadline) {
      for (android.service.notification.StatusBarNotification n :
          context.getSystemService(NotificationManager.class).getActiveNotifications())
        if (n.getId() == 3 && n.getPostTime() >= assignmentRequestedAt
            && Long.parseLong(vault.get("cursor")) >= noticeId)
          newNotice = true;
      if (newNotice)
        break;
      Thread.sleep(250);
    }
    assertTrue("New assignment notification while backgrounded", newNotice);
    context.stopService(new Intent(context, DispatchService.class));
    vault.put("onDuty", "false");
    getInstrumentation().runOnMainSync(activity::finish);
  }
}
