package br.com.pontocom.agenda;

import android.app.Instrumentation;
import android.content.Intent;
import android.os.SystemClock;
import android.view.*;
import android.widget.*;
import androidx.test.platform.app.InstrumentationRegistry;
import org.json.*;

/** Permission-isolated entry points and online fleet administration on disposable QA only. */
public class MobileNavigationTest extends MobileManagementTest {
  FleetAdminActivity admin;
  void loginMode(String mode) throws Exception {
    JSONObject auth = (JSONObject) new Api(vault).request("POST", "/api/mobile/login/",
        new JSONObject()
            .put("username", "apk-navigation-" + mode)
            .put("password", "QA-navigation-only-583027!")
            .put("api_key", vault.get("api_key")));
    vault.clearSession();
    vault.put("token", auth.getString("token"));
    vault.put("username", "apk-navigation-" + mode);
    vault.put("user", auth.getJSONObject("user").toString());
    vault.put("offline-policy", auth.getJSONObject("policy").toString());
    OfflineSync.pull(context);
  }
  void launchHome() throws Exception {
    main = (MainActivity) instrument.startActivitySync(
        new Intent(context, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
    Thread.sleep(1200);
    stop();
    instrument.waitForIdleSync();
  }
  void waitAdmin() throws Exception {
    long end = SystemClock.uptimeMillis() + 25000;
    while (true) {
      final boolean[] busy = {true};
      instrument.runOnMainSync(() -> busy[0] = admin.panel.busy);
      if (!busy[0])
        break;
      if (SystemClock.uptimeMillis() > end)
        fail("Administração não terminou consulta");
      Thread.sleep(50);
    }
    instrument.waitForIdleSync();
  }
  @Override
  protected void tearDown() throws Exception {
    if (admin != null)
      instrument.runOnMainSync(admin::finish);
    super.tearDown();
  }
  public void testThreeIndependentIconsAndSpacedDateControls() throws Exception {
    login("manager");
    for (String theme : new String[] {"light", "dark"}) {
      vault.put("theme", theme);
      launchHome();
      instrument.runOnMainSync(() -> {
        View root = main.getWindow().getDecorView();
        View car = find(root, "Abrir painel da frota"),
             managementIcon = find(root, "Abrir gerência"),
             clients = find(root, "Consultar clientes");
        assertTrue(car instanceof ImageButton);
        assertTrue(managementIcon instanceof ImageButton);
        assertTrue(clients instanceof ImageButton);
        assertSame(car.getParent(), managementIcon.getParent());
        assertSame(car.getParent(), clients.getParent());
        assertTrue(car.getRight() + MobileUi.dp(context, 6) <= managementIcon.getLeft());
        assertTrue(managementIcon.getRight() + MobileUi.dp(context, 6) <= clients.getLeft());
        assertEquals(car.getWidth(), clients.getWidth());
        find(root, "Próximo dia").performClick();
      });
      Thread.sleep(350);
      instrument.waitForIdleSync();
      instrument.runOnMainSync(() -> {
        View root = main.getWindow().getDecorView();
        View previous = find(root, "Dia anterior"), date = find(root, "Selecionar data"),
             today = find(root, "Hoje"), next = find(root, "Próximo dia");
        assertEquals(View.VISIBLE, today.getVisibility());
        assertTrue(date.getBackground() instanceof android.graphics.drawable.InsetDrawable);
        assertTrue(today.getBackground() instanceof android.graphics.drawable.InsetDrawable);
        assertTrue(previous.getRight() + MobileUi.dp(context, 4) <= date.getLeft());
        assertTrue(date.getRight() + MobileUi.dp(context, 4) <= today.getLeft());
        assertTrue(today.getRight() + MobileUi.dp(context, 4) <= next.getLeft());
        assertTrue(date.getWidth() >= MobileUi.dp(context, 48));
        assertEquals("Data geometricamente centralizada", previous.getLeft() + next.getRight(),
            date.getLeft() + date.getRight());
        assertEquals(previous.getHeight(), date.getHeight());
        assertEquals(date.getHeight(), today.getHeight());
        assertTrue(today.getHeight() >= MobileUi.dp(context, 48));
      });
      screenshot("navigation-home-" + theme + ".png");
      Instrumentation.ActivityMonitor monitor =
          instrument.addMonitor(ManagementActivity.class.getName(), null, false);
      instrument.runOnMainSync(
          () -> find(main.getWindow().getDecorView(), "Consultar clientes").performClick());
      management = (ManagementActivity) instrument.waitForMonitorWithTimeout(monitor, 10000);
      assertNotNull(management);
      waitManagement();
      instrument.runOnMainSync(() -> {
        assertTrue(management.clientsOnly);
        assertEquals("clients", management.section);
        assertEquals(View.GONE, management.tabs.getVisibility());
      });
      screenshot("navigation-clients-" + theme + ".png");
      instrument.runOnMainSync(management::finish);
      management = null;
      monitor = instrument.addMonitor(ManagementActivity.class.getName(), null, false);
      instrument.runOnMainSync(
          () -> find(main.getWindow().getDecorView(), "Abrir gerência").performClick());
      management = (ManagementActivity) instrument.waitForMonitorWithTimeout(monitor, 10000);
      assertNotNull(management);
      waitManagement();
      instrument.runOnMainSync(() -> {
        assertFalse(management.clientsOnly);
        assertNull(find(management.root, "Clientes na gerência"));
        assertNull(find(management.root, "Frota da empresa"));
        assertEquals(MobileUi.fleetAdmin(management.user),
            find(management.root, "Administrar frota") != null);
      });
      screenshot("navigation-management-" + theme + ".png");
      instrument.runOnMainSync(management::finish);
      management = null;
      instrument.runOnMainSync(main::finish);
      main = null;
    }
  }
  public void testClientsOnlyAndNonAdministrativeFleetStayIndependent() throws Exception {
    loginMode("clients-only");
    launchHome();
    instrument.runOnMainSync(() -> {
      assertNotNull(find(main.getWindow().getDecorView(), "Consultar clientes"));
      assertNull(find(main.getWindow().getDecorView(), "Abrir gerência"));
      assertNotNull(find(main.getWindow().getDecorView(), "Abrir painel da frota"));
    });
    management = (ManagementActivity) instrument.startActivitySync(
        new Intent(context, ManagementActivity.class)
            .putExtra("clients_only", true)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
    waitManagement();
    assertTrue(management.rows.size() > 0);
    instrument.runOnMainSync(management::finish);
    management = null;
    try {
      new Api(vault).request("PATCH", "/api/fleet/vehicles/36/",
          new JSONObject().put("version", 1).put("name", "Não autorizado"));
      fail("Servidor não pode aceitar escrita de quem só usa frota");
    } catch (Api.Failure denied) {
      assertEquals(403, denied.status);
    }
    instrument.runOnMainSync(main::finish);
    main = null;
    loginMode("viewer");
    launchHome();
    instrument.runOnMainSync(
        () -> assertNull(find(main.getWindow().getDecorView(), "Consultar clientes")));
    management = (ManagementActivity) instrument.startActivitySync(
        new Intent(context, ManagementActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
    waitManagement();
    instrument.runOnMainSync(() -> {
      assertNull(find(management.root, "Administrar frota"));
      assertNull(find(management.root, "Frota da empresa"));
      assertNull(find(management.root, "Clientes na gerência"));
    });
    try {
      new Api(vault).request("GET", "/api/mobile/management/?section=clients", null);
      fail("Consultar equipe não concede consultar clientes");
    } catch (Api.Failure denied) {
      assertEquals(403, denied.status);
    }
    instrument.runOnMainSync(management::finish);
    management = null;
    instrument.runOnMainSync(main::finish);
    main = null;
    loginMode("supervisor");
    launchHome();
    management = (ManagementActivity) instrument.startActivitySync(
        new Intent(context, ManagementActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
    waitManagement();
    Instrumentation.ActivityMonitor fleetMonitor =
        instrument.addMonitor(FleetAdminActivity.class.getName(), null, false);
    instrument.runOnMainSync(() -> {
      assertNull(find(management.root, "Frota da empresa"));
      assertNull(find(management.root, "Clientes na gerência"));
      Button access = (Button) find(management.root, "Administrar frota");
      assertNotNull(access);
      assertEquals("Rótulo da administração legível", 0, access.getLayout().getEllipsisCount(0));
      access.performClick();
    });
    admin = (FleetAdminActivity) instrument.waitForMonitorWithTimeout(fleetMonitor, 10000);
    assertNotNull(admin);
    waitAdmin();
    instrument.runOnMainSync(() -> assertNotNull(find(admin.panel.page, "Cadastrar veículo")));
  }
  public void testFleetAdministratorWithoutAgendaPermissionCanManageNativeForms() throws Exception {
    loginMode("admin-only");
    launchHome();
    Instrumentation.ActivityMonitor monitor =
        instrument.addMonitor(FleetAdminActivity.class.getName(), null, false);
    instrument.runOnMainSync(() -> {
      assertNull(find(main.getWindow().getDecorView(), "Consultar clientes"));
      find(main.getWindow().getDecorView(), "Abrir gerência").performClick();
    });
    admin = (FleetAdminActivity) instrument.waitForMonitorWithTimeout(monitor, 10000);
    assertNotNull(admin);
    waitAdmin();
    instrument.runOnMainSync(() -> {
      assertNotNull(find(admin.panel.page, "Cadastrar veículo"));
      assertNotNull(find(admin.panel.page, "Histórico da equipe"));
      assertNotNull(find(admin.panel.page, "Manutenções"));
      assertFalse(text(admin.panel.page, "Devolver veículo"));
    });
    screenshot("navigation-fleet-admin.png");
    JSONObject snapshot = (JSONObject) new Api(vault).request("GET", "/api/fleet/", null);
    JSONObject selected = null;
    for (int i = 0; i < snapshot.getJSONArray("vehicles").length(); i++) {
      JSONObject car = snapshot.getJSONArray("vehicles").getJSONObject(i);
      if (car.optString("plate").equals("NAVQA35"))
        selected = car;
    }
    assertNotNull(selected);
    final JSONObject car = selected;
    String name = "Frota navegação QA " + android.os.Build.VERSION.SDK_INT;
    instrument.runOnMainSync(() -> {
      admin.panel.vehicleForm(car);
      ((EditText) find(admin.panel.page, "Nome do veículo")).setText(name);
      find(admin.panel.page, "Salvar veículo").performClick();
    });
    waitAdmin();
    JSONObject fresh = (JSONObject) new Api(vault).request("GET", "/api/fleet/", null);
    boolean saved = false;
    for (int i = 0; i < fresh.getJSONArray("vehicles").length(); i++)
      if (fresh.getJSONArray("vehicles").getJSONObject(i).optInt("id") == car.optInt("id"))
        saved = name.equals(fresh.getJSONArray("vehicles").getJSONObject(i).optString("name"));
    assertTrue("Edição nativa confirmada no servidor: " + admin.panel.feedback.getText(), saved);
    JSONObject issue = null;
    JSONObject result = (JSONObject) new Api(vault).request(
        "GET", "/api/fleet/issues/?vehicle=" + car.optInt("id"), null);
    for (int i = 0; i < result.getJSONArray("results").length(); i++)
      if (result.getJSONArray("results")
              .getJSONObject(i)
              .optString("description")
              .equals("Avaria de navegação QA"))
        issue = result.getJSONArray("results").getJSONObject(i);
    assertNotNull(issue);
    final JSONObject item = issue;
    instrument.runOnMainSync(() -> {
      admin.panel.issueForm(item);
      ((Spinner) find(admin.panel.page, "Estado da avaria")).setSelection(3);
      ((EditText) find(admin.panel.page, "Resolução / observações"))
          .setText("Reparado e conferido em QA");
      find(admin.panel.page, "Salvar avaria").performClick();
    });
    waitAdmin();
    instrument.runOnMainSync(() -> {
      assertTrue(text(admin.panel.page, "Resolvida"));
      admin.panel.maintenanceForm(car);
      ((EditText) find(admin.panel.page, "Descrição da manutenção"))
          .setText("Manutenção nativa de teste QA");
      ((EditText) find(admin.panel.page, "Custo (R$)")).setText("22,90");
      find(admin.panel.page, "Registrar manutenção").performClick();
    });
    waitAdmin();
    instrument.runOnMainSync(() -> assertTrue(text(admin.panel.page, "22,90")));
    screenshot("navigation-fleet-maintenance.png");
    JSONObject history = (JSONObject) new Api(vault).request("GET", "/api/fleet/history/", null);
    JSONObject photographed = null, firstPhoto = null;
    for (int i = 0; i < history.getJSONArray("results").length() && firstPhoto == null; i++) {
      JSONObject row = history.getJSONArray("results").getJSONObject(i);
      JSONArray inspections = row.optJSONArray("inspections");
      if (inspections != null)
        for (int j = 0; j < inspections.length(); j++) {
          JSONArray photos = inspections.getJSONObject(j).optJSONArray("photos");
          if (photos != null && photos.length() > 0) {
            photographed = row;
            firstPhoto = photos.getJSONObject(0);
            break;
          }
        }
    }
    assertNotNull("Histórico QA com fotos de teste", firstPhoto);
    final JSONObject custody = photographed, photo = firstPhoto;
    instrument.runOnMainSync(() -> {
      admin.panel.inspections(custody);
      admin.panel.photo(photo.optString("url"), "Foto de inspeção QA");
    });
    waitAdmin();
    instrument.runOnMainSync(() -> {
      assertNotNull(admin.panel.photoDialog);
      assertTrue(admin.panel.photoDialog.isShowing());
      admin.panel.photoDialog.dismiss();
    });
  }
}
