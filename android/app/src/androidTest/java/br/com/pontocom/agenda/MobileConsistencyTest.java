package br.com.pontocom.agenda;

import android.app.*;
import android.content.*;
import android.graphics.Typeface;
import android.os.PatternMatcher;
import android.os.SystemClock;
import android.view.*;
import android.view.accessibility.AccessibilityNodeInfo;
import android.widget.*;
import org.json.*;

/** Geometry and real native interactions, not just minimum widths or successful HTTP requests. */
public class MobileConsistencyTest extends MobileManagementTest {
  @Override void screenshot(String name) throws Exception {
    instrument.waitForIdleSync();
    AccessibilityNodeInfo root = instrument.getUiAutomation().getRootInActiveWindow();
    assertNotNull(root);
    assertEquals("Captura pertence ao aplicativo, sem diálogo do sistema por cima",
        context.getPackageName(), String.valueOf(root.getPackageName()));
    root.recycle();
    super.screenshot(name);
  }
  TextView starts(View v, String prefix) {
    if (v instanceof TextView && ((TextView) v).getText().toString().startsWith(prefix))
      return (TextView) v;
    if (v instanceof ViewGroup) {
      ViewGroup g = (ViewGroup) v;
      for (int i = 0; i < g.getChildCount(); i++) {
        TextView t = starts(g.getChildAt(i), prefix);
        if (t != null) return t;
      }
    }
    return null;
  }
  ImageButton clock(View v) {
    if (v instanceof ImageButton && String.valueOf(v.getContentDescription()).startsWith("Horários do cliente:"))
      return (ImageButton) v;
    if (v instanceof ViewGroup) {
      ViewGroup g = (ViewGroup) v;
      for (int i = 0; i < g.getChildCount(); i++) {
        ImageButton b = clock(g.getChildAt(i));
        if (b != null) return b;
      }
    }
    return null;
  }
  void clickDialog(String text) throws Exception {
    instrument.waitForIdleSync();
    boolean clicked = false;
    long deadline = android.os.SystemClock.uptimeMillis() + 5000;
    while (!clicked && android.os.SystemClock.uptimeMillis() < deadline) {
      AccessibilityNodeInfo root = instrument.getUiAutomation().getRootInActiveWindow();
      if (root == null) { Thread.sleep(50); continue; }
      for (AccessibilityNodeInfo node : root.findAccessibilityNodeInfosByText(text)) {
      if (text.equalsIgnoreCase(String.valueOf(node.getText()))) {
        AccessibilityNodeInfo target = AccessibilityNodeInfo.obtain(node);
        while (target != null) {
          if (target.isClickable()) {
            clicked = target.performAction(AccessibilityNodeInfo.ACTION_CLICK);
            target.recycle();
            break;
          }
          AccessibilityNodeInfo parent = target.getParent();
          target.recycle(); target = parent;
        }
        node.recycle();
        if (clicked) break;
      }
      }
      root.recycle();
      if (!clicked) Thread.sleep(50);
    }
    assertTrue("Ação do diálogo: " + text, clicked);
    instrument.waitForIdleSync();
  }
  JSONObject client() throws Exception {
    return new JSONObject().put("name", "CARTÓRIO · Cliente de consulta QA")
        .put("code", "QA-CONSULTA").put("address", "Rua da Consulta, 123 · Centro, Bagé, RS")
        .put("phone", "53 3242-4663 ::Celular:(53)984543456::")
        .put("email", "consulta@example.invalid")
        .put("business_hours_enabled", true)
        .put("business_hours", new JSONObject().put("0", new JSONArray().put(new JSONObject()
            .put("open", "08:00").put("close", "12:00")).put(new JSONObject()
            .put("open", "13:30").put("close", "18:00"))))
        .put("business_on_call_days", new JSONArray().put(5).put(6))
        .put("business_hours_note", "Plantão somente de madrugada.");
  }
  void launchManagement(String theme, boolean clients) throws Exception {
    vault.put("theme", theme);
    management = (ManagementActivity) instrument.startActivitySync(new Intent(context,
        ManagementActivity.class).putExtra("clients_only", clients).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
    waitManagement();
    stop();
  }
  void assertGeometry(DayNavigation nav) {
    assertTrue(nav.getWidth() > 0);
    assertEquals("Mesma área nos dois lados da data", nav.getWidth(), nav.date.getLeft() + nav.date.getRight());
    assertEquals(nav.date.getLeft(), nav.getWidth() - nav.date.getRight());
    for (Button b : new Button[] {nav.previous, nav.date, nav.today, nav.next}) {
      assertTrue(b.getWidth() >= MobileUi.dp(context, 48));
      assertTrue(b.getHeight() >= MobileUi.dp(context, 48));
      if (b.getLayout() != null) {
        assertTrue("Texto visível na altura do controle", b.getLayout().getHeight()
            <= b.getHeight() - b.getCompoundPaddingTop() - b.getCompoundPaddingBottom());
        for (int i = 0; i < b.getLayout().getLineCount(); i++) {
          assertEquals("Sem texto cortado", 0, b.getLayout().getEllipsisCount(i));
          assertTrue("Texto cabe sem encolher a fonte", b.getLayout().getLineWidth(i)
              <= b.getWidth() - b.getPaddingLeft() - b.getPaddingRight() + 1);
        }
      }
    }
  }
  public void testExactDateCenterAtSmallAndWideWidthsWithTodayVisibleOrHidden() throws Exception {
    login("manager");
    for (String theme : new String[] {"light", "dark"}) {
      vault.put("theme", theme);
      main = (MainActivity) instrument.startActivitySync(new Intent(context, MainActivity.class)
          .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
      instrument.waitForIdleSync(); stop();
      final boolean dark = theme.equals("dark");
      instrument.runOnMainSync(() -> {
        for (int width : new int[] {288, 358, 390}) {
          DayNavigation nav = new DayNavigation(main, dark, Typeface.DEFAULT, true, "",
              () -> {}, () -> {}, () -> {}, () -> {});
          nav.styleForAgenda(dark);
          nav.setDay("2030-11-25", false);
          int exact = View.MeasureSpec.makeMeasureSpec(MobileUi.dp(context, width), View.MeasureSpec.EXACTLY);
          int height = View.MeasureSpec.makeMeasureSpec(MobileUi.dp(context, 120), View.MeasureSpec.AT_MOST);
          nav.measure(exact, height);
          nav.layout(0, 0, nav.getMeasuredWidth(), nav.getMeasuredHeight());
          // onSizeChanged may switch to two lines; measure the resulting real text layout again.
          nav.measure(exact, height);
          nav.layout(0, 0, nav.getMeasuredWidth(), nav.getMeasuredHeight());
          assertGeometry(nav);
          int left = nav.date.getLeft(), right = nav.date.getRight();
          nav.setDay("2030-11-25", true);
          nav.measure(exact, height);
          nav.layout(0, 0, nav.getMeasuredWidth(), nav.getMeasuredHeight());
          assertEquals(View.INVISIBLE, nav.today.getVisibility());
          assertEquals(left, nav.date.getLeft()); assertEquals(right, nav.date.getRight());
          assertGeometry(nav);
          assertEquals("25/11/2030", nav.date.getText().toString().replace('\n', '/'));
        }
        main.showList(false);
      });
      instrument.waitForIdleSync();
      screenshot("consistency-date-today-" + theme + ".png");
      instrument.runOnMainSync(() -> {
        View root = main.getWindow().getDecorView();
        View options = find(root, "Opções");
        View refresh = find(root, "Sincronizar agenda");
        if (refresh == null) refresh = find(root, "Atualizando agenda");
        assertNotNull(options);
        assertTrue(refresh instanceof ImageButton);
        assertEquals(MobileUi.dp(context, 48), refresh.getWidth());
        assertEquals(options.getHeight(), refresh.getHeight());
        int[] optionOrigin = new int[2], refreshOrigin = new int[2];
        options.getLocationOnScreen(optionOrigin);
        refresh.getLocationOnScreen(refreshOrigin);
        assertEquals(optionOrigin[1], refreshOrigin[1]);
        assertEquals(optionOrigin[0], refreshOrigin[0] + refresh.getWidth());
        DayNavigation nav = (DayNavigation) find(root, "Selecionar data").getParent();
        assertGeometry(nav);
        for (int i = 0; i < 4; i++) nav.next.performClick();
        assertGeometry(nav);
      });
      screenshot("consistency-date-" + theme + ".png");
      instrument.runOnMainSync(main::finish); main = null;
    }
  }
  private void waitForRefresh(Activity screen, String label) throws Exception {
    long deadline = SystemClock.uptimeMillis() + 15000;
    while (SystemClock.uptimeMillis() < deadline) {
      boolean[] ready = {false};
      instrument.runOnMainSync(() -> {
        View control = find(screen.getWindow().getDecorView(), label);
        ready[0] = control != null && control.isEnabled() && control.isShown();
      });
      if (ready[0]) return;
      Thread.sleep(60);
    }
    fail("Controle não ficou disponível: " + label);
  }
  private void exerciseRefresh(Activity screen, String idle, String working) throws Exception {
    waitForRefresh(screen, idle);
    instrument.runOnMainSync(() -> {
      View button = find(screen.getWindow().getDecorView(), idle);
      assertTrue(button.getParent() instanceof RefreshControl);
      assertEquals(MobileUi.dp(context, 48), button.getWidth());
      assertEquals(MobileUi.dp(context, 48), button.getHeight());
      assertTrue(button.performClick());
      assertFalse(button.isEnabled());
      assertEquals(working, String.valueOf(button.getContentDescription()));
    });
    waitForRefresh(screen, idle);
  }
  public void testSharedRefreshAcrossExistingMobileScreens() throws Exception {
    login("manager");
    vault.put("theme", "dark");
    main = (MainActivity) instrument.startActivitySync(new Intent(context, MainActivity.class)
        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
    stop();
    instrument.runOnMainSync(() -> TeamMessages.open(main, null));
    exerciseRefresh(main, "Atualizar avisos", "Consultando avisos");

    launchManagement("dark", false);
    exerciseRefresh(management, "Atualizar consulta de gerência", "Consultando gerência");
    instrument.runOnMainSync(management::finish);
    management = null;
    launchManagement("dark", true);
    exerciseRefresh(management, "Atualizar clientes", "Consultando clientes");

    PriceCatalogActivity catalog = (PriceCatalogActivity) instrument.startActivitySync(
        new Intent(context, PriceCatalogActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
    try {
      exerciseRefresh(catalog, "Atualizar valores", "Consultando valores");
    } finally {
      instrument.runOnMainSync(catalog::finish);
    }

    JSONArray clients = ((JSONObject)new Api(vault).request("GET",
        "/api/mobile/management/?section=clients&q=QA-ANDROID", null)).getJSONArray("items");
    assertTrue(clients.length() > 0);
    ClientContactActivity contact = (ClientContactActivity) instrument.startActivitySync(
        new Intent(context, ClientContactActivity.class).putExtra("client", clients.getJSONObject(0).toString())
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
    try {
      waitForRefresh(contact, "Conferir cadastro atual");
      instrument.runOnMainSync(() -> contact.fields.get("contact").setText("Rascunho QA de atualização"));
      exerciseRefresh(contact, "Conferir cadastro atual", "Consultando cadastro");
      instrument.runOnMainSync(() -> {
        assertEquals("Rascunho QA de atualização", contact.fields.get("contact").getText().toString());
        contact.cancel.performClick();
      });
    } finally {
      instrument.runOnMainSync(contact::finish);
    }

    fleet = (FleetActivity) instrument.startActivitySync(new Intent(context, FleetActivity.class)
        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
    exerciseRefresh(fleet, "Atualizar frota", "Consultando registros da frota");
    instrument.runOnMainSync(fleet::history);
    exerciseRefresh(fleet, "Atualizar histórico de veículos", "Consultando registros da frota");
    instrument.runOnMainSync(() -> {
      assertTrue(fleet.historyVisible);
      JSONArray rows = fleet.historyPage.optJSONArray("results");
      assertNotNull(rows);
      assertTrue("Histórico de inspeção QA", rows.length() > 0);
      fleet.historyInspection(rows.optJSONObject(0));
    });
    exerciseRefresh(fleet, "Atualizar inspeções do veículo", "Consultando registros da frota");
    instrument.runOnMainSync(() -> assertTrue(fleet.historyDetail));
  }
  Instrumentation.ActivityMonitor intercept(String action, String scheme, String value) {
    IntentFilter filter = new IntentFilter(action);
    filter.addDataScheme(scheme);
    filter.addDataSchemeSpecificPart(value, PatternMatcher.PATTERN_LITERAL);
    return instrument.addMonitor(filter, new Instrumentation.ActivityResult(Activity.RESULT_OK, null), true);
  }
  public void testDirectoryContactIntentsAndStructuredHoursInBothThemes() throws Exception {
    login("manager");
    JSONObject client = client();
    for (String theme : new String[] {"light", "dark"}) {
      launchManagement(theme, true);
      instrument.runOnMainSync(() -> {
        management.clientDetail(client);
        assertNotNull(starts(management.root, "CONTATO E LOCAL"));
        assertNotNull(starts(management.root, "HORÁRIOS DE FUNCIONAMENTO"));
        assertNotNull(starts(management.root, "Segunda"));
        assertNotNull(starts(management.root, "Domingo"));
        assertTrue(text(management.root, "08:00 – 12:00"));
        assertTrue(text(management.root, "13:30 – 18:00"));
        assertTrue(text(management.root, "Plantão somente de madrugada."));
        assertNull("Diretório não duplica relógio e tabela", clock(management.root));
      });
      screenshot("consistency-client-" + theme + ".png");
      instrument.runOnMainSync(() -> ((ScrollView) management.root.getChildAt(1)).fullScroll(View.FOCUS_DOWN));
      screenshot("consistency-client-hours-" + theme + ".png");
      instrument.runOnMainSync(() -> ((ScrollView) management.root.getChildAt(1)).fullScroll(View.FOCUS_UP));
      Instrumentation.ActivityMonitor map = intercept(Intent.ACTION_VIEW, "geo",
          "0,0?q=" + client.getString("address"));
      instrument.runOnMainSync(() -> starts(management.root, "⌖").performClick());
      clickDialog("Abrir mapa");
      assertEquals("Mapa recebe o endereço completo", 1, map.getHits());
      instrument.removeMonitor(map);
      Instrumentation.ActivityMonitor phone = intercept(Intent.ACTION_DIAL, "tel", "+555332424663");
      instrument.runOnMainSync(() -> starts(management.root, "☎").performClick());
      clickDialog("Ligar");
      assertEquals("Disca somente o número escolhido", 1, phone.getHits());
      instrument.removeMonitor(phone);
      Instrumentation.ActivityMonitor whatsapp = intercept(Intent.ACTION_VIEW, "https", "//wa.me/555332424663");
      instrument.runOnMainSync(() -> starts(management.root, "☎").performClick());
      clickDialog("Abrir WhatsApp");
      assertEquals(1, whatsapp.getHits());
      instrument.removeMonitor(whatsapp);
      instrument.runOnMainSync(management::finish); management = null;
    }
  }
  public void testManagementUsesAppointmentSectionsAndClockWithoutExecutionCache() throws Exception {
    login("manager");
    JSONObject job = client().put("id", 91938471).put("identifier", "QA-CONSISTENCIA")
        .put("client_name", "CARTÓRIO · Cliente de consulta QA").put("status", "working")
        .put("starts_at", "2030-11-25T14:00:00-03:00").put("ends_at", "2030-11-25T15:00:00-03:00")
        .put("technician_name", "Técnico QA").put("vehicle", "Veículo QA · ABC1234")
        .put("service_name", "ATENDIMENTO CONTRATO DE PRESTAÇÃO DE SERVIÇOS")
        .put("description", "Verificar conexão e testar a impressora do cliente.");
    int pending = OfflineStore.get(context).pending();
    for (String theme : new String[] {"light", "dark"}) {
      launchManagement(theme, false);
      instrument.runOnMainSync(() -> {
        assertGeometry(management.dayNavigation);
        management.jobDetail(job);
        for (String heading : new String[] {"AGENDA", "EXECUÇÃO", "CLIENTE E LOCAL", "O QUE DEVE SER FEITO", "SERVIÇO"})
          assertNotNull(starts(management.root, heading));
        assertFalse(text(management.root, "HORÁRIOS DE FUNCIONAMENTO"));
        assertFalse(text(management.root, "Plantão somente de madrugada."));
        assertFalse(text(management.root, "Iniciar atendimento"));
        assertFalse(text(management.root, "R$ 0,00"));
        ImageButton clock = clock(management.root); assertNotNull(clock);
        ViewGroup row = (ViewGroup) clock.getParent();
        assertSame(clock, row.getChildAt(0));
        assertEquals(job.optString("client_name"), ((TextView) row.getChildAt(1)).getText().toString());
      });
      screenshot("consistency-appointment-" + theme + ".png");
      instrument.runOnMainSync(() -> ((ScrollView) management.root.getChildAt(1)).fullScroll(View.FOCUS_DOWN));
      screenshot("consistency-appointment-service-" + theme + ".png");
      instrument.runOnMainSync(() -> ((ScrollView) management.root.getChildAt(1)).fullScroll(View.FOCUS_UP));
      instrument.runOnMainSync(() -> clock(management.root).performClick());
      instrument.waitForIdleSync();
      instrument.runOnMainSync(() -> {
        assertNotNull(management.businessHoursDialog);
        View dialog = management.businessHoursDialog.getWindow().getDecorView();
        assertTrue(text(dialog, "08:00 – 12:00"));
        assertTrue(text(dialog, "Fechado — Plantão disponível"));
        assertTrue(text(dialog, "Plantão somente de madrugada."));
      });
      screenshot("consistency-clock-" + theme + ".png");
      instrument.runOnMainSync(() -> management.businessHoursDialog.getButton(AlertDialog.BUTTON_POSITIVE).performClick());
      instrument.waitForIdleSync();
      instrument.runOnMainSync(() -> assertNull(management.businessHoursDialog));
      assertNull(OfflineStore.get(context).job(job.getInt("id")));
      assertEquals(pending, OfflineStore.get(context).pending());
      instrument.runOnMainSync(management::finish); management = null;
    }
  }
}
