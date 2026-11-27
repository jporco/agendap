package br.com.pontocom.agenda;

import android.app.*;
import android.content.*;
import android.graphics.*;
import android.view.*;
import android.view.accessibility.AccessibilityNodeInfo;
import android.widget.*;
import java.io.*;
import java.util.*;
import org.json.*;

/** Disposable emulator + isolated QA, testing real native screens and queues. */
public class FleetFlow108Test extends Notice106Test {
  FleetAdminActivity admin;
  protected void setUp() throws Exception {
    c = instrument.getTargetContext();
    shell("svc wifi enable");
    shell("svc data enable");
    Thread.sleep(400);
    super.setUp();
  }
  protected void tearDown() throws Exception {
    if (admin != null)
      instrument.runOnMainSync(admin::finish);
    super.tearDown();
  }
  void screenshot(String name) throws Exception {
    instrument.waitForIdleSync();
    Thread.sleep(300);
    super.screenshot(name);
  }
  public void testConfirmedCustodySurvivesDisconnectBeforeRefresh() throws Exception {
    String account=NotificationRoutes.account(v),key=FleetOffline.key(v),cache=FleetActivity.cacheKey(v),history="fleet-offline-history-"+account;
    String previous=v.get(key),oldCache=v.get(cache),oldHistory=v.get(history);
    try{
      String id=UUID.randomUUID().toString();JSONObject entry=new JSONObject().put("id",id).put("account",account).put("files",new JSONObject());
      v.put(cache,new JSONObject().put("own",JSONObject.NULL).put("vehicles",new JSONArray()).toString());v.put(key,new JSONArray().put(entry).toString());
      JSONObject canonical=new JSONObject().put("enabled",true).put("own",new JSONObject().put("id",701).put("vehicle",702).put("user",new JSONObject(v.get("user")).getInt("id")).put("check_required",false)).put("vehicles",new JSONArray());
      JSONObject result=new JSONObject().put("id",id).put("state","applied").put("fleet",canonical);
      shell("svc wifi disable");shell("svc data disable");FleetOffline.received(c,v,entry,result,cache);
      assertEquals(0,FleetOffline.queue(v).length());assertEquals(702,FleetActivity.object(v.get(cache)).getJSONObject("own").getInt("vehicle"));
      JSONArray log=new JSONArray(v.get(history));assertFalse(log.getJSONObject(log.length()-1).has("fleet"));
      JSONObject policy=new JSONObject().put("checklist_required",false).put("transfer_checklist_required",true).put("pass_checklist_required",false);
      JSONObject car=new JSONObject().put("last_holder",16).put("check_required",false).put("other_holder_at","2026-10-23T12:00:00-03:00").put("user_check_at","2026-10-23T12:00:00-03:00");
      assertTrue(FleetRules.required(new JSONObject().put("checklist_policy",policy).put("viewer",7),car));
    }finally{v.put(key,previous);v.put(cache,oldCache);v.put(history,oldHistory);shell("svc wifi enable");shell("svc data enable");}
  }
  boolean click(String word) {
    AccessibilityNodeInfo root = instrument.getUiAutomation().getRootInActiveWindow();
    if (root == null)
      return false;
    try {
      for (AccessibilityNodeInfo n : root.findAccessibilityNodeInfosByText(word)) {
        if (!word.equalsIgnoreCase(String.valueOf(n.getText())))
          continue;
        for (AccessibilityNodeInfo p = n; p != null; p = p.getParent())
          if (p.isClickable() && p.performAction(AccessibilityNodeInfo.ACTION_CLICK))
            return true;
      }
      return false;
    } finally {
      root.recycle();
    }
  }
  void awaitClick(String word) throws Exception {
    long end = System.currentTimeMillis() + 7000;
    while (System.currentTimeMillis() < end) {
      if (click(word)) {
        instrument.waitForIdleSync();
        return;
      }
      Thread.sleep(100);
    }
    fail("Controle acessível: " + word);
  }
  Button button(View root, String label) {
    if (root instanceof Button && label.equals(((Button) root).getText().toString()))
      return (Button) root;
    if (root instanceof ViewGroup)
      for (int i = 0; i < ((ViewGroup) root).getChildCount(); i++) {
        Button found = button(((ViewGroup) root).getChildAt(i), label);
        if (found != null)
          return found;
      }
    return null;
  }
  public void testPolicyMidnightHandoverAndOptionalOfflineProjection() throws Exception {
    long nearMidnight=NotificationRoutes.stamp("2026-10-24T02:30:00Z");
    assertEquals("2026-10-23",FleetRules.day(nearMidnight));
    assertEquals("23/10 23:30",NotificationRoutes.when("2026-10-24T02:30:00Z"));
    assertEquals(-10800000,ScheduleHours.ZONE.getOffset(nearMidnight));
    JSONObject policy =
        new JSONObject().put("checklist_required", true).put("transfer_checklist_required", false).put("pass_checklist_required", false);
    JSONObject car =
        new JSONObject()
            .put("id", 2000001)
            .put("active", true)
            .put("last_check_day", FleetRules.day(System.currentTimeMillis() - 86400000));
    JSONObject state =
        new JSONObject().put("vehicles", new JSONArray().put(car)).put("checklist_policy", policy);
    assertTrue(FleetRules.required(state, car));
    car.put("last_check_day", FleetRules.day(System.currentTimeMillis()));
    assertFalse(FleetRules.required(state, car));
    policy.put("checklist_required", false).put("transfer_checklist_required", true).put("pass_checklist_required", false);
    car.put("other_holder_at", "2026-10-23T09:00:00-03:00")
        .put("user_check_at", "2026-10-23T08:00:00-03:00");
    assertTrue(FleetRules.required(state, car));
    car.put("user_check_at", "2026-10-23T09:05:00-03:00");
    assertFalse(FleetRules.required(state, car));
    policy.put("transfer_checklist_required", false).put("pass_checklist_required", false);
    car.put("user_check_at", JSONObject.NULL);
    assertFalse(FleetRules.required(state, car));
    String key = FleetOffline.key(v), previous = v.get(key);
    try {
      JSONObject op = new JSONObject()
                          .put("vehicle", 2000001)
                          .put("action", "pickup")
                          .put("odometer", 1000),
                 record = new JSONObject()
                              .put("operation", op)
                              .put("occurred_at", Gps.iso(System.currentTimeMillis()));
      v.put(key,
          new JSONArray()
              .put(new JSONObject().put("id", UUID.randomUUID().toString()).put("record", record))
              .toString());
      JSONObject projected = FleetOffline.projected(c, state);
      assertNotNull(projected.optJSONObject("own"));
      assertFalse(projected.getJSONObject("own").getBoolean("check_required"));
      assertTrue(projected.getJSONObject("own").getBoolean("provisional"));
      assertFalse(projected.getJSONArray("vehicles").getJSONObject(0).has("last_inspection"));
    } finally {
      v.put(key, previous);
    }
  }
  public void testDescriptiveNotificationAndOwnExecutionIsSilent() throws Exception {
    if (android.os.Build.VERSION.SDK_INT >= 33)
      shell("pm grant " + c.getPackageName() + " android.permission.POST_NOTIFICATIONS");
    NotificationManager notifications = c.getSystemService(NotificationManager.class);
    notifications.cancelAll();
    int uid = new JSONObject(v.get("user")).getInt("id");
    JSONObject context = new JSONObject()
                             .put("identifier", "0026100")
                             .put("client_name", "Cliente da inspeção QA")
                             .put("starts_at", "2026-10-23T10:00:00-03:00")
                             .put("technician_name", "André QA")
                             .put("actor", "André QA")
                             .put("actor_id", uid);
    JSONObject row = new JSONObject()
                         .put("id", 900800)
                         .put("appointment_id", 900800)
                         .put("kind", "working")
                         .put("message", "Em atendimento")
                         .put("context", context);
    String body = NotificationRoutes.description(row);
    assertTrue(body.contains("0026100"));
    assertTrue(body.contains("Cliente da inspeção QA"));
    assertTrue(body.contains("23/10 10:00"));
    assertTrue(body.contains("Técnico: André QA"));
    DispatchService.deliverNotifications(c, v, new JSONArray().put(row));
    for (android.service.notification.StatusBarNotification notice :
        notifications.getActiveNotifications())
      assertFalse(notice.getId() == 3);
    context.put("actor_id", -100).put("actor", "Lua QA");
    DispatchService.deliverNotifications(c, v, new JSONArray().put(row));
    boolean found = false;
    for (android.service.notification.StatusBarNotification n :
        notifications.getActiveNotifications())
      if (n.getId() == 3) {
        String shown =
            String.valueOf(n.getNotification().extras.getCharSequence(Notification.EXTRA_BIG_TEXT));
        assertTrue(shown.contains("Cliente da inspeção QA"));
        assertTrue(shown.contains("André QA"));
        found = true;
      }
    assertTrue(found);
  }
  public void testTeamHistoryPhotoZoomAndNoOptionalPlaceholder() throws Exception {
    JSONObject auth = login("notice106managerqa", "QA-only-notice106-765432!");
    v.put("user", auth.getJSONObject("user").toString());
    v.put("token", auth.getString("token"));
    v.put("theme", "dark");
    JSONArray cars =
        ((JSONObject) manager.request("GET", "/api/fleet/", null)).getJSONArray("vehicles");
    int id = 0;
    for (int i = 0; i < cars.length(); i++)
      if (cars.getJSONObject(i).optBoolean("active")) {
        id = cars.getJSONObject(i).getInt("id");
        break;
      }
    assertTrue(id > 0);
    Bitmap image = Bitmap.createBitmap(1200, 800, Bitmap.Config.ARGB_8888);
    new Canvas(image).drawColor(Color.BLUE);
    ByteArrayOutputStream out = new ByteArrayOutputStream();
    image.compress(Bitmap.CompressFormat.JPEG, 85, out);
    image.recycle();
    JSONObject photo = (JSONObject) manager.uploadFleet(id, "note", out.toByteArray());
    JSONObject inspection =
        new JSONObject()
            .put("kind", "pickup")
            .put("actor", "Técnico QA")
            .put("created_at", Gps.iso(System.currentTimeMillis()))
            .put("odometer", 1000)
            .put("fuel", "half")
            .put("items", new JSONObject().put("brakes", "Freios"))
            .put("answers", new JSONObject().put("brakes", false))
            .put("notes", "Ruído ao frear")
            .put("photos",
                new JSONArray().put(
                    new JSONObject().put("position", "note").put("url", photo.getString("url"))));
    JSONObject row = new JSONObject()
                         .put("vehicle_name", "Montana QA")
                         .put("user_name", "Técnico QA")
                         .put("inspections", new JSONArray().put(inspection));
    admin = (FleetAdminActivity) instrument.startActivitySync(
        new Intent(c, FleetAdminActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
    long end = System.currentTimeMillis() + 20000;
    while (admin.panel.busy && System.currentTimeMillis() < end) Thread.sleep(50);
    instrument.waitForIdleSync();
    instrument.runOnMainSync(() -> {
      admin.panel.inspections(row);
      assertNotNull(button(admin.panel.page, "Ver foto · Foto complementar"));
      assertNotNull(admin.panel.page.getChildAt(1).getBackground());
    });
    screenshot("fleet-history-108.png");
    instrument.runOnMainSync(
        () -> button(admin.panel.page, "Ver foto · Foto complementar").performClick());
    end = System.currentTimeMillis() + 20000;
    while ((admin.panel.photoDialog == null || !admin.panel.photoDialog.isShowing())
        && System.currentTimeMillis() < end)
      Thread.sleep(50);
    assertNotNull(admin.panel.photoDialog);
    instrument.waitForIdleSync();
    waitPhotoWindow();
    instrument.runOnMainSync(() -> {
      ZoomImageView zoom = (ZoomImageView) described(admin.panel.photoDialog.getWindow().getDecorView(),
          "Foto da frota ampliável: Foto complementar");
      assertNotNull(zoom);
      float[] matrix = new float[9];
      zoom.getImageMatrix().getValues(matrix);
      float before = matrix[Matrix.MSCALE_X];
      zoom.zoom(2.5f, 200, 200);
      zoom.getImageMatrix().getValues(matrix);
      assertTrue(matrix[Matrix.MSCALE_X] > before);
    });
    screenshot("fleet-history-zoom-108.png");
  }
  public void testPickupOfflineReturnsToExactAttendanceActionThenSyncsAutomatically()
      throws Exception {
    String suffix = Long.toHexString(System.nanoTime()), username = "flow108-" + suffix;
    JSONObject tech = (JSONObject) manager.request("POST", "/api/users/",
        new JSONObject()
            .put("username", username)
            .put("password", "QA-flow108-only-482973!")
            .put("first_name", "Fluxo Frota QA")
            .put("role", "technician")
            .put("is_technician", true));
    JSONObject auth = login(username, "QA-flow108-only-482973!");
    v.put("username", username);
    v.put("user", auth.getJSONObject("user").toString());
    v.put("token", auth.getString("token"));
    v.put("offline-policy", auth.getJSONObject("policy").toString());
    api = new Api(v);
    JSONObject car = (JSONObject) manager.request("POST", "/api/fleet/vehicles/",
        new JSONObject()
            .put("name", "Fluxo Montana QA " + suffix)
            .put("plate", "Q8" + suffix.substring(suffix.length() - 6).toUpperCase(Locale.US))
            .put("active", true));
    JSONObject overview = (JSONObject) api.request("GET", "/api/fleet/", null);
    assertFalse(overview.getJSONObject("checklist_policy").getBoolean("checklist_required"));
    v.put(FleetActivity.cacheKey(v), overview.toString());
    int client = ((JSONObject) manager.request(
                      "POST", "/api/clients/search/", new JSONObject().put("q", "Android QA")))
                     .getJSONArray("results")
                     .getJSONObject(0)
                     .getInt("id"),
        service = ((JSONArray) manager.request("GET", "/api/services/", null))
                      .getJSONObject(0)
                      .getInt("id");
    long start = System.currentTimeMillis() / 60000 * 60000 + 86400000;
    JSONObject booked = (JSONObject) manager.request("POST", "/api/appointments/",
        new JSONObject()
            .put("client", client)
            .put("service", service)
            .put("technician", tech.getInt("id"))
            .put("starts_at", Gps.iso(start))
            .put("ends_at", Gps.iso(start + 3600000))
            .put("description", "Retomar exatamente deslocamento QA108"));
    JSONObject job =
        (JSONObject) api.request("GET", "/api/appointments/" + booked.getInt("id") + "/", null);
    JSONObject sync = (JSONObject) api.request("GET", "/api/mobile/sync/", null);
    v.put("cache", sync.toString());
    OfflineStore.get(c).saveRemote(job);
    main = (MainActivity) instrument.startActivitySync(
        new Intent(c, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
    Thread.sleep(1200);
    c.stopService(new Intent(c, DispatchService.class));
    shell("svc wifi disable");
    shell("svc data disable");
    v.put("server_online", "false");
    Instrumentation.ActivityMonitor monitor =
        instrument.addMonitor(FleetActivity.class.getName(), null, false);
    instrument.runOnMainSync(() -> {
      main.detail(job);
      try {
        java.lang.reflect.Field policy = MainActivity.class.getDeclaredField("policy");
        policy.setAccessible(true);
        policy.set(main, auth.getJSONObject("policy"));
      } catch (Exception error) {
        throw new RuntimeException(error);
      }
      main.chooseVehicle("traveling");
    });
    JSONObject chosen = null;
    for (int i = 0; i < overview.getJSONArray("vehicles").length(); i++) {
      JSONObject row = overview.getJSONArray("vehicles").getJSONObject(i);
      if (row.optInt("id") == car.getInt("id"))
        chosen = row;
    }
    assertNotNull(chosen);
    awaitClick(chosen.optString("name") + " · " + chosen.optString("plate") + " · Disponível");
    fleet = (FleetActivity) monitor.waitForActivityWithTimeout(10000);
    instrument.removeMonitor(monitor);
    assertNotNull(fleet);
    long end = System.currentTimeMillis() + 22000;
    while (fleet.busy && System.currentTimeMillis() < end) Thread.sleep(50);
    assertNotNull(fleet.form);
    assertFalse(fleet.form.optBoolean("required"));
    instrument.runOnMainSync(() -> {
      FleetActivity.put(fleet.form, "odometer", "1000");
      FleetActivity.put(fleet.form, "fuel", "half");
      fleet.persist();
      fleet.submit();
    });
    awaitClick("Confirmar");
    end = System.currentTimeMillis() + 10000;
    JSONObject local;
    do {
      Thread.sleep(100);
      local = OfflineStore.get(c).job(job.getInt("id"));
    } while (!local.optString("status").equals("traveling") && System.currentTimeMillis() < end);
    assertEquals("traveling", local.getString("status"));
    assertTrue(local.getString("vehicle_name").contains("Fluxo Montana QA"));
    assertEquals(1, FleetOffline.queue(v).length());
    assertTrue(OfflineStore.get(c).pending() > 0);
    screenshot("fleet-continuation-offline-108.png");
    shell("svc wifi enable");
    shell("svc data enable");
    end = System.currentTimeMillis() + 60000;
    while (System.currentTimeMillis() < end
        && (FleetOffline.queue(v).length() > 0 || OfflineStore.get(c).pending() > 0)) {
      FleetOffline.request(c);
      OfflineSync.request(c);
      Thread.sleep(500);
    }
    assertEquals("Retirada enviada automaticamente", 0, FleetOffline.queue(v).length());
    assertEquals("Atendimento enviado sem desbloqueio manual", 0, OfflineStore.get(c).pending());
    JSONObject saved =
        (JSONObject) api.request("GET", "/api/appointments/" + job.getInt("id") + "/", null);
    assertEquals("traveling", saved.getString("status"));
    JSONObject history = (JSONObject) api.request("GET", "/api/fleet/history/", null);
    assertEquals(
        car.getInt("id"), history.getJSONArray("results").getJSONObject(0).getInt("vehicle"));
  }
}
