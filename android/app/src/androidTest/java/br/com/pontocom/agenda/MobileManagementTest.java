package br.com.pontocom.agenda;

import android.app.*;
import android.content.*;
import android.graphics.Bitmap;
import android.os.*;
import android.view.*;
import android.widget.*;
import androidx.test.platform.app.InstrumentationRegistry;
import java.io.*;
import junit.framework.TestCase;
import org.json.*;

/** Read-only supervision on disposable QA; never targets a physical phone or production. */
public class MobileManagementTest extends TestCase {
  Instrumentation instrument;
  Context context;
  Vault vault;
  MainActivity main;
  ManagementActivity management;
  FleetActivity fleet;
  @Override
  protected void setUp() throws Exception {
    instrument = InstrumentationRegistry.getInstrumentation();
    context = instrument.getTargetContext();
    assertTrue(android.os.Build.HARDWARE.contains("ranchu")
        || android.os.Build.HARDWARE.contains("goldfish"));
    context.stopService(new Intent(context, DispatchService.class));
    vault = new Vault(context);
    vault.put("server", "http://10.0.2.2:8021");
    vault.put("api_key", "android-qa-key-only-not-for-production-123456789");
    shell("pm grant " + context.getPackageName() + " android.permission.ACCESS_COARSE_LOCATION");
    shell("pm grant " + context.getPackageName() + " android.permission.ACCESS_FINE_LOCATION");
    if (android.os.Build.VERSION.SDK_INT >= 33)
      shell("pm grant " + context.getPackageName() + " android.permission.POST_NOTIFICATIONS");
  }
  void login(String suffix) throws Exception {
    JSONObject auth = (JSONObject) new Api(vault).request("POST", "/api/mobile/login/",
        new JSONObject()
            .put("username", "apk-management-qa-" + suffix)
            .put("password", "QA-management-only-8327!")
            .put("api_key", vault.get("api_key")));
    vault.clearSession();
    vault.put("token", auth.getString("token"));
    vault.put("user", auth.getJSONObject("user").toString());
    vault.put("username", "apk-management-qa-" + suffix);
    vault.put("offline-policy", auth.getJSONObject("policy").toString());
    OfflineSync.pull(context);
  }
  View find(View v, String description) {
    if (description.equals(String.valueOf(v.getContentDescription())))
      return v;
    if (v instanceof ViewGroup) {
      ViewGroup g = (ViewGroup) v;
      for (int i = 0; i < g.getChildCount(); i++) {
        View found = find(g.getChildAt(i), description);
        if (found != null)
          return found;
      }
    }
    return null;
  }
  boolean text(View v, String needle) {
    if (v instanceof TextView && ((TextView) v).getText().toString().contains(needle))
      return true;
    if (v instanceof ViewGroup) {
      ViewGroup g = (ViewGroup) v;
      for (int i = 0; i < g.getChildCount(); i++)
        if (text(g.getChildAt(i), needle))
          return true;
    }
    return false;
  }
  void waitManagement() throws Exception {
    long end = SystemClock.uptimeMillis() + 20000;
    while (management.loading && SystemClock.uptimeMillis() < end) Thread.sleep(50);
    instrument.waitForIdleSync();
    Thread.sleep(200);
    assertFalse("Consulta de gerência deve terminar", management.loading);
  }
  void screenshot(String name) throws Exception {
    instrument.waitForIdleSync();
    Thread.sleep(1000);
    Bitmap b = instrument.getUiAutomation().takeScreenshot();
    try (FileOutputStream out =
             new FileOutputStream(new File(context.getExternalFilesDir(null), name))) {
      b.compress(Bitmap.CompressFormat.PNG, 100, out);
    } finally {
      b.recycle();
    }
  }
  void shell(String command) throws Exception {
    try (InputStream in = new ParcelFileDescriptor.AutoCloseInputStream(
             instrument.getUiAutomation().executeShellCommand(command))) {
      byte[] buffer = new byte[1024];
      while (in.read(buffer) != -1) {
      }
    }
  }
  void stop() {
    context.stopService(new Intent(context, DispatchService.class));
  }
  @Override
  protected void tearDown() throws Exception {
    shell("svc wifi enable");
    shell("svc data enable");
    if (management != null)
      instrument.runOnMainSync(management::finish);
    if (fleet != null)
      instrument.runOnMainSync(fleet::finish);
    if (main != null)
      instrument.runOnMainSync(main::finish);
    stop();
    super.tearDown();
  }
  public void testManagerViewsClientContactsNavigationNotificationAndOfflineIsolation()
      throws Exception {
    login("manager");
    vault.put("theme", "dark");
    main = (MainActivity) instrument.startActivitySync(
        new Intent(context, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
    Thread.sleep(1200);
    stop();
    instrument.waitForIdleSync();
    instrument.runOnMainSync(() -> {
      View sync = find(main.getWindow().getDecorView(), "Sincronizar agenda");
      assertTrue(sync instanceof ImageButton);
      assertTrue(sync.getWidth() >= MobileUi.dp(context, 48));
      assertFalse(text(main.getWindow().getDecorView(), "Atualizar agenda"));
      assertNotNull(find(main.getWindow().getDecorView(), "Abrir gerência"));
    });
    int other = Integer.parseInt(InstrumentationRegistry.getArguments().getString("otherJob"));
    assertNull(
        "Outro técnico não entra no cache de execução", OfflineStore.get(context).job(other));
    int pending = OfflineStore.get(context).pending();
    Instrumentation.ActivityMonitor monitor =
        instrument.addMonitor(ManagementActivity.class.getName(), null, false);
    instrument.runOnMainSync(
        () -> find(main.getWindow().getDecorView(), "Abrir gerência").performClick());
    management = (ManagementActivity) instrument.waitForMonitorWithTimeout(monitor, 10000);
    assertNotNull(management);
    waitManagement();
    screenshot("management-dark.png");
    instrument.runOnMainSync(()
                                 -> assertTrue("Lista não sobrepõe os menus",
                                     management.list.getBottom() <= management.tabs.getTop()));
    instrument.runOnMainSync(() -> {
      assertTrue(management.rows.size() > 0);
      long began = SystemClock.uptimeMillis();
      for (int i = 0; i < 4; i++) management.changeDay(1);
      assertTrue("Quatro toques não esperam rede", SystemClock.uptimeMillis() - began < 700);
      assertEquals(ManagementActivity.dateLabel(management.date),
          management.dateButton.getText().toString().replace('\n', '/'));
    });
    waitManagement();
    instrument.runOnMainSync(() -> find(management.root, "Em campo na gerência").performClick());
    waitManagement();
    instrument.runOnMainSync(() -> assertTrue(management.rows.size() > 0));
    instrument.runOnMainSync(() -> find(management.root, "Serviços na gerência").performClick());
    waitManagement();
    instrument.runOnMainSync(() -> assertTrue(management.rows.size() > 0));
    instrument.runOnMainSync(management::finish);
    management = null;
    monitor = instrument.addMonitor(ManagementActivity.class.getName(), null, false);
    instrument.runOnMainSync(() -> find(main.getWindow().getDecorView(), "Consultar clientes").performClick());
    management = (ManagementActivity) instrument.waitForMonitorWithTimeout(monitor, 10000);
    assertNotNull(management);
    waitManagement();
    assertTrue(management.clientsOnly);
    instrument.runOnMainSync(() -> {
      management.query = "consulta movel cartorio";
      management.load(false);
    });
    waitManagement();
    instrument.runOnMainSync(() -> {
      assertEquals(1, management.rows.size());
      management.clientDetail(management.rows.get(0));
      assertTrue(text(management.root, "Rua da Consulta, 123"));
      assertTrue(text(management.root, "3241-1168"));
      assertTrue(text(management.root, "Plantão somente de madrugada."));
    });
    screenshot("client-readonly-dark.png");
    instrument.runOnMainSync(() -> { management.onBackPressed(); });
    waitManagement();
    try {
      shell("svc wifi disable");
      shell("svc data disable");
      Thread.sleep(900);
      try {
        new Api(vault).request("GET", "/api/mobile/management/?section=clients", null, 700, 700);
        fail("Rede deve estar realmente indisponível");
      } catch (IOException expected) {
      }
      instrument.runOnMainSync(() -> management.load(false));
      waitManagement();
      instrument.runOnMainSync(() -> {
        assertEquals(1, management.rows.size());
        assertTrue(management.state.getText().toString().contains("Sem conexão"));
      });
    } finally {
      shell("svc wifi enable");
      shell("svc data enable");
    }
    long deadline = SystemClock.uptimeMillis() + 20000;
    while (true) {
      try {
        new Api(vault).request("GET", "/api/mobile/management/", null, 700, 700);
        break;
      } catch (Exception e) {
        if (SystemClock.uptimeMillis() > deadline)
          throw e;
        Thread.sleep(200);
      }
    }
    instrument.runOnMainSync(() -> management.finish());
    management = null;
    Thread.sleep(300);
    monitor = instrument.addMonitor(ManagementActivity.class.getName(), null, false);
    JSONObject remote =
        (JSONObject) new Api(vault).request("GET", "/api/appointments/" + other + "/", null);
    instrument.runOnMainSync(() -> main.noticeJob(remote, false));
    management = (ManagementActivity) instrument.waitForMonitorWithTimeout(monitor, 10000);
    assertNotNull("Aviso de outro técnico abre gerência", management);
    Thread.sleep(1600);
    instrument.waitForIdleSync();
    assertNull(
        "Consulta gerencial não grava autorização offline", OfflineStore.get(context).job(other));
    assertEquals(pending, OfflineStore.get(context).pending());
    instrument.runOnMainSync(() -> assertFalse(text(management.root, "Iniciar atendimento")));
  }
  public void testOrdinaryTechnicianHasNoManagementAndFuelUsesFiveNativeRadios() throws Exception {
    login("tech");
    vault.put("theme", "light");
    main = (MainActivity) instrument.startActivitySync(
        new Intent(context, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
    Thread.sleep(1100);
    stop();
    instrument.waitForIdleSync();
    instrument.runOnMainSync(() -> {
      assertNull(find(main.getWindow().getDecorView(), "Abrir gerência"));
      assertNotNull(find(main.getWindow().getDecorView(), "Sincronizar agenda"));
    });
    try {
      new Api(vault).request("GET", "/api/mobile/management/?section=clients", null);
      fail("Permissão não deve ser ampliada pelo APK");
    } catch (Api.Failure denied) {
      assertEquals(403, denied.status);
    }
    instrument.runOnMainSync(() -> {
      final String[] chosen = {""};
      FuelPicker picker = new FuelPicker(
          main, false, android.graphics.Typeface.DEFAULT, "", true, value -> chosen[0] = value);
      assertEquals(5, picker.getChildCount());
      assertEquals(-1, picker.getCheckedRadioButtonId());
      ((RadioButton) picker.getChildAt(2)).performClick();
      assertEquals("half", chosen[0]);
      assertTrue(((RadioButton) picker.getChildAt(2)).isChecked());
      ((RadioButton) picker.getChildAt(4)).performClick();
      assertEquals("reserve", chosen[0]);
      assertFalse(((RadioButton) picker.getChildAt(2)).isChecked());
      FuelPicker locked = new FuelPicker(main, true, android.graphics.Typeface.DEFAULT, "quarter",
          false, value -> fail("Tentativa já enviada é imutável"));
      assertFalse(locked.getChildAt(0).isEnabled());
    });
    JSONObject state = (JSONObject) new Api(vault).request("GET", "/api/fleet/", null);
    JSONObject chosen = null;
    for (int i = 0; i < state.getJSONArray("vehicles").length(); i++) {
      JSONObject car = state.getJSONArray("vehicles").getJSONObject(i);
      if (car.optString("plate").equals("QAMGT33"))
        chosen = car;
    }
    assertNotNull(chosen);
    final JSONObject car = chosen;
    fleet = (FleetActivity) instrument.startActivitySync(
        new Intent(context, FleetActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
    long until = SystemClock.uptimeMillis() + 20000;
    java.util.concurrent.atomic.AtomicBoolean loadingFleet =
        new java.util.concurrent.atomic.AtomicBoolean(true);
    while (loadingFleet.get() && SystemClock.uptimeMillis() < until) {
      instrument.runOnMainSync(() -> loadingFleet.set(fleet.busy));
      Thread.sleep(50);
    }
    instrument.waitForIdleSync();
    instrument.runOnMainSync(() -> fleet.openForm(car, "pickup"));
    screenshot("fuel-levels-light.png");
  }
}
