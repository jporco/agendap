package br.com.pontocom.agenda;

import android.app.*;
import android.content.*;
import android.graphics.Bitmap;
import android.os.ParcelFileDescriptor;
import android.view.*;
import android.widget.*;
import androidx.test.platform.app.InstrumentationRegistry;
import java.io.*;
import java.util.*;
import junit.framework.TestCase;
import org.json.*;

public class FleetCustodyTest extends TestCase {
  Instrumentation instrument;
  Context context;
  Vault vault;
  Api api;
  FleetActivity fleet;
  MainActivity main;
  void waitFleet() throws Exception {
    long until = System.currentTimeMillis() + 35000;
    while (fleet.busy && System.currentTimeMillis() < until) Thread.sleep(50);
    instrument.waitForIdleSync();
    Thread.sleep(200);
    assertFalse("Rede da frota terminou", fleet.busy);
  }
  Button find(View view, String label) {
    if (view instanceof Button && ((Button) view).getText().toString().equals(label))
      return (Button) view;
    if (view instanceof ViewGroup) {
      ViewGroup g = (ViewGroup) view;
      for (int i = 0; i < g.getChildCount(); i++) {
        Button result = find(g.getChildAt(i), label);
        if (result != null)
          return result;
      }
    }
    return null;
  }
  View carButton(View view) {
    if (view instanceof ImageButton
        && "Abrir painel da frota".equals(String.valueOf(view.getContentDescription())))
      return view;
    if (view instanceof ViewGroup) {
      ViewGroup g = (ViewGroup) view;
      for (int i = 0; i < g.getChildCount(); i++) {
        View result = carButton(g.getChildAt(i));
        if (result != null)
          return result;
      }
    }
    return null;
  }
  void shell(String command) throws Exception {
    ParcelFileDescriptor fd = instrument.getUiAutomation().executeShellCommand(command);
    try (InputStream in = new ParcelFileDescriptor.AutoCloseInputStream(fd)) {
      byte[] bytes = new byte[256];
      while (in.read(bytes) != -1) {
      }
    }
  }
  void awaitOnline() throws Exception {
    long until = System.currentTimeMillis() + 20000;
    while (true) {
      try {
        api.request("GET", "/api/fleet/", null, 1000, 1000);
        return;
      } catch (Exception e) {
        if (System.currentTimeMillis() > until)
          throw e;
        Thread.sleep(300);
      }
    }
  }
  public void testNativePanelCaptureDraftOfflineRetryAndReturn() throws Exception {
    instrument = InstrumentationRegistry.getInstrumentation();
    context = instrument.getTargetContext();
    vault = new Vault(context);
    api = new Api(vault);
    assertTrue("APK separado da produção", context.getPackageName().endsWith(".fleetlocal"));
    vault.put("server", "http://10.1.1.6:8019");
    try {
      api.open("/api/fleet/", "GET");
      fail("Preview não deve usar servidor de produção");
    } catch (IOException expected) {
    }
    vault.put("server", "http://10.0.2.2:8021");
    vault.put("api_key", "android-qa-key-only-not-for-production-123456789");
    String username = InstrumentationRegistry.getArguments().getString("fleetUser");
    assertNotNull(username);
    JSONObject auth = (JSONObject) api.request("POST", "/api/mobile/login/",
        new JSONObject()
            .put("username", username)
            .put("password", "QA-fleet-native-934873!")
            .put("api_key", vault.get("api_key")));
    vault.put("username", username);
    vault.put("token", auth.getString("token"));
    vault.put("user", auth.getJSONObject("user").toString());
    vault.put("policy", auth.getJSONObject("policy").toString());
    JSONObject initial = (JSONObject) api.request("GET", "/api/fleet/", null);
    vault.put(FleetActivity.cacheKey(vault), initial.toString());
    JSONObject car = null;
    int carId = Integer.parseInt(InstrumentationRegistry.getArguments().getString("fleetCar"));
    JSONArray cars = initial.getJSONArray("vehicles");
    for (int i = 0; i < cars.length(); i++)
      if (cars.getJSONObject(i).getInt("id") == carId)
        car = cars.getJSONObject(i);
    assertNotNull(car);
    final JSONObject chosen = car;
    main = (MainActivity) instrument.startActivitySync(
        new Intent(context, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
    Thread.sleep(1200);
    instrument.waitForIdleSync();
    Instrumentation.ActivityMonitor monitor =
        instrument.addMonitor(FleetActivity.class.getName(), null, false);
    instrument.runOnMainSync(() -> {
      View b = carButton(main.findViewById(android.R.id.content));
      assertNotNull("Ícone de frota no cabeçalho", b);
      b.performClick();
    });
    fleet = (FleetActivity) instrument.waitForMonitorWithTimeout(monitor, 12000);
    assertNotNull(fleet);
    waitFleet();
    instrument.runOnMainSync(() -> {
      fleet.openForm(chosen, "pickup");
      Button normal = find(fleet.page, "Tudo normal");
      assertNotNull(normal);
      normal.performClick();
      fleet.put(fleet.form, "odometer", "1000");
      fleet.put(fleet.form, "notes", "Rascunho nativo antes do período offline");
    });
    instrument.waitForIdleSync();
    instrument.runOnMainSync(() -> {
      RadioButton half = (RadioButton) find(fleet.page, "1/2");
      assertNotNull(half);
      half.performClick();
    });
    instrument.waitForIdleSync();
    assertEquals("half", fleet.form.getString("fuel"));
    String receipt = fleet.form.getString("request_id");
    JSONObject files = new JSONObject();
    for (String pos : new String[] {"front", "rear", "left", "right", "panel"}) {
      String filename = "fleet-" + receipt + "-" + pos + ".jpg";
      Bitmap bitmap = Bitmap.createBitmap(96, 64, Bitmap.Config.ARGB_8888);
      bitmap.eraseColor(android.graphics.Color.BLUE);
      try (FileOutputStream out = new FileOutputStream(new File(context.getFilesDir(), filename))) {
        bitmap.compress(Bitmap.CompressFormat.JPEG, 85, out);
      }
      bitmap.recycle();
      files.put(pos, filename);
    }
    final JSONObject captured = files;
    instrument.runOnMainSync(() -> {
      fleet.put(fleet.form, "files", captured);
      fleet.persist();
      fleet.finish();
    });
    Thread.sleep(400);
    fleet = (FleetActivity) instrument.startActivitySync(
        new Intent(context, FleetActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
    instrument.waitForIdleSync();
    assertEquals(receipt, fleet.form.getString("request_id"));
    assertEquals(5, fleet.form.getJSONObject("files").length());
    assertEquals(9, fleet.form.getJSONObject("answers").length());
    try {
      shell("svc wifi disable");
      shell("svc data disable");
      Thread.sleep(800);
      try {
        api.request("GET", "/api/fleet/", null, 600, 600);
        fail("Teste deve ficar realmente offline");
      } catch (IOException expected) {
      }
      instrument.runOnMainSync(() -> fleet.submit());
      waitFleet();
      assertNotNull(fleet.form);
      assertEquals(
          receipt, FleetActivity.object(vault.get(fleet.draftKey)).getString("request_id"));
      assertEquals(5, fleet.form.getJSONObject("files").length());
    } finally {
      shell("svc wifi enable");
      shell("svc data enable");
    }
    awaitOnline();
    assertTrue(((JSONObject) api.request("GET", "/api/fleet/", null)).isNull("own"));
    instrument.runOnMainSync(() -> fleet.submit());
    waitFleet();
    assertNull(fleet.form);
    JSONObject held = (JSONObject) api.request("GET", "/api/fleet/", null);
    assertEquals(chosen.getInt("id"), held.getJSONObject("own").getInt("vehicle"));
    JSONObject ownCar = null;
    for (int i = 0; i < held.getJSONArray("vehicles").length(); i++)
      if (held.getJSONArray("vehicles").getJSONObject(i).getInt("id") == chosen.getInt("id"))
        ownCar = held.getJSONArray("vehicles").getJSONObject(i);
    assertNotNull(ownCar);
    final JSONObject returning = ownCar;
    Bitmap screenshot = instrument.getUiAutomation().takeScreenshot();
    try (FileOutputStream out = new FileOutputStream(
             new File(context.getExternalFilesDir(null), "fleet-native.png"))) {
      screenshot.compress(Bitmap.CompressFormat.PNG, 100, out);
    }
    screenshot.recycle();
    instrument.runOnMainSync(() -> {
      fleet.openForm(returning, "return");
      assertFalse(fleet.form.optBoolean("required"));
      fleet.put(fleet.form, "odometer", "1010");
      fleet.put(fleet.form, "fuel", "half");
      fleet.submit();
    });
    waitFleet();
    assertNull(fleet.form);
    JSONObject history = (JSONObject) api.request("GET", "/api/fleet/history/", null);
    JSONObject row = history.getJSONArray("results").getJSONObject(0);
    assertEquals(1010, row.getInt("end_km"));
    assertEquals(1, row.getJSONArray("inspections").length());
    assertEquals(
        5, row.getJSONArray("inspections").getJSONObject(0).getJSONArray("photos").length());
    assertTrue(((JSONObject) api.request("GET", "/api/fleet/", null)).isNull("own"));
    instrument.runOnMainSync(() -> fleet.finish());
    instrument.waitForIdleSync();
    instrument.removeMonitor(monitor);
    Instrumentation.ActivityMonitor noticeMonitor = instrument.addMonitor(FleetActivity.class.getName(), null, false);
    instrument.runOnMainSync(() -> main.onNewIntent(NotificationRoutes.intent(context, "fleet", 0, "Carro liberado QA", "fleet-qa")));
    fleet = (FleetActivity) instrument.waitForMonitorWithTimeout(noticeMonitor, 12000);
    assertNotNull("Aviso da frota abre seu painel", fleet);
    waitFleet();
    instrument.runOnMainSync(() -> { fleet.finish(); main.finish(); });
    context.stopService(new Intent(context, DispatchService.class));
  }
}
