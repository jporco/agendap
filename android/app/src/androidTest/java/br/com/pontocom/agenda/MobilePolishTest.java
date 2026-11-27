package br.com.pontocom.agenda;

import android.content.Intent;
import android.graphics.Color;
import android.view.*;
import android.widget.*;
import org.json.*;

/** Actual native layouts, small screens, themes and recycled rows on disposable emulators. */
public class MobilePolishTest extends MobileManagementTest {
  public void testHomeControlsAndLegacyRequestStyling() throws Exception {
    login("manager");
    vault.put("theme", "dark");
    main = (MainActivity) instrument.startActivitySync(
        new Intent(context, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
    Thread.sleep(1700);
    stop();
    instrument.runOnMainSync(() -> {
      ImageButton car = (ImageButton) find(main.getWindow().getDecorView(), "Abrir painel da frota");
      assertNotNull(car);
      assertNotNull(car.getDrawable());
      assertNotNull(find(main.getWindow().getDecorView(), "Agendar atendimento"));
      assertNotNull(find(main.getWindow().getDecorView(), "Meus avisos à administração"));
      Button today = (Button) find(main.getWindow().getDecorView(), "Hoje");
      assertTrue(today.getWidth() >= MobileUi.dp(context, 48));
      View date = find(main.getWindow().getDecorView(), "Selecionar data");
      ViewGroup row = (ViewGroup) date.getParent();
      assertTrue(date.getWidth() >= MobileUi.dp(context, 48));
      assertEquals(row.getWidth(), date.getLeft() + date.getRight());
    });
    screenshot("polish-home-dark.png");
    instrument.runOnMainSync(() -> {
      try {
        main.vehicleRequestCards(new JSONArray().put(new JSONObject()
                .put("received", true)
                .put("status", "pending")
                .put("requester_name", "Técnico QA")
                .put("vehicle_name", "Veículo QA")
                .put("client_name", "Cliente QA")));
      } catch (Exception e) {
        throw new AssertionError(e);
      }
    });
  }
  JSONObject job(String state, int id) throws Exception {
    return new JSONObject()
        .put("kind", "job")
        .put("id", id)
        .put("identifier", "00260" + id)
        .put("starts_at",
            state.equals("scheduled") && id == 1 ? "2000-01-01T09:00:00-03:00"
                                                 : "2099-01-01T14:00:00-03:00")
        .put("ends_at", "2099-01-01T15:00:00-03:00")
        .put("status", state)
        .put("client_name", "Cartório de Registro Civil · Unidade Centro")
        .put("client_address", "Av. General Neto, 1198 · Centro")
        .put("technician_name", "Elias Garcia Silva")
        .put("service_name", "Atendimento de manutenção preventiva")
        .put("execution_mode", "legacy");
  }
  public void testPolishedThemesStatesRecyclingAndFleetLayout() throws Exception {
    login("manager");
    for (String theme : new String[] {"light", "dark"}) {
      vault.put("theme", theme);
      management = (ManagementActivity) instrument.startActivitySync(
          new Intent(context, ManagementActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
      waitManagement();
      instrument.runOnMainSync(() -> {
        try {
          management.rows.clear();
          String[] states = {
              "scheduled", "traveling", "working", "paused", "completed", "cancelled", "scheduled"};
          for (int i = 0; i < states.length; i++) management.rows.add(job(states[i], i + 1));
          management.adapter.notifyDataSetChanged();
          String[] labels = {"Atrasado", "Em deslocamento", "Em atendimento", "Pausado",
              "Concluído", "Cancelado", "Agendado"};
          View reused = null;
          View firstText = null;
          for (int i = 0; i < labels.length; i++) {
            android.util.Log.i("PolishQA", "Bind " + i);
            View row = management.adapter.getView(i, reused, management.list);
            assertTrue(text(row, labels[i]));
            if (reused != null) {
              assertSame("Reciclagem não recria o item", reused, row);
              assertSame(
                  "Reciclagem não recria os textos", firstText, ((ViewGroup) row).getChildAt(0));
            }
            firstText = ((ViewGroup) row).getChildAt(0);
            reused = row;
            MobileUi.Status style = MobileUi.job(
                management.rows.get(i), theme.equals("dark"), System.currentTimeMillis());
            android.util.Log.i("PolishQA", "Contrast " + i);
            assertTrue("Contraste do estado >= 4,5:1", contrast(style.color, style.fill) >= 4.5);
          }
          android.util.Log.i("PolishQA", "Reset neutral");
          management.section = "clients";
          management.rows.set(
              0, new JSONObject().put("name", "Cliente teste").put("address", "Rua teste"));
          View neutral = management.adapter.getView(0, reused, management.list);
          assertEquals(View.GONE, ((ViewGroup) neutral).getChildAt(3).getVisibility());
          management.section = "agenda";
          management.rows.set(0, job("scheduled", 1));
          long began = android.os.SystemClock.uptimeMillis();
          for (int i = 0; i < 500; i++)
            reused = management.adapter.getView(i % 7, reused, management.list);
          android.util.Log.i("PolishQA",
              "500 recycled binds ms=" + (android.os.SystemClock.uptimeMillis() - began));
        } catch (Exception e) {
          throw new AssertionError(e);
        }
      });
      screenshot("polish-states-" + theme + "-top.png");
      instrument.runOnMainSync(() -> {
        for (int i = 0; i < management.tabs.getChildCount(); i++) {
          TextView tab = (TextView) management.tabs.getChildAt(i);
          assertTrue(tab.getHeight() >= MobileUi.dp(context, 48));
          assertNotNull(tab.getCompoundDrawables()[1]);
          assertNotNull(tab.getLayout());
          assertEquals("Rótulo do menu não truncado", 0, tab.getLayout().getEllipsisCount(0));
        }
        management.list.setSelection(3);
      });
      screenshot("polish-states-" + theme + "-bottom.png");
      instrument.runOnMainSync(management::finish);
      management = null;
      main = (MainActivity) instrument.startActivitySync(
          new Intent(context, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
      Thread.sleep(1500);
      stop();
      instrument.runOnMainSync(() -> {
        try {
          main.screen("Meus atendimentos", "");
          main.jobButton(job("traveling", 2));
          main.jobButton(job("paused", 4));
        } catch (Exception e) {
          throw new AssertionError(e);
        }
      });
      screenshot("polish-personal-" + theme + ".png");
      instrument.runOnMainSync(main::finish);
      main = null;
      fleet = (FleetActivity) instrument.startActivitySync(
          new Intent(context, FleetActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
      long deadline = android.os.SystemClock.uptimeMillis() + 20000;
      while (true) {
        final boolean[] busy = {true};
        instrument.runOnMainSync(() -> busy[0] = fleet.busy);
        if (!busy[0])
          break;
        if (android.os.SystemClock.uptimeMillis() > deadline)
          fail("Consulta de frota não terminou");
        Thread.sleep(50);
      }
      screenshot("polish-fleet-list-" + theme + ".png");
      instrument.runOnMainSync(() -> {
        assertEquals(View.GONE, fleet.message.getVisibility());
        fleet.openForm(fleet.json("id", 999999, "name", "Veículo de teste", "plate", "QA-UI",
                           "check_required", true, "odometer", 20310),
            "pickup");
      });
      screenshot("polish-fleet-" + theme + ".png");
      instrument.runOnMainSync(() -> {
        FuelPicker picker = fuel(fleet.page);
        assertNotNull(picker);
        assertEquals(5, picker.getChildCount());
        assertEquals(-1, picker.getCheckedRadioButtonId());
        for (int i = 0; i < 5; i++) {
          View radio = picker.getChildAt(i);
          assertTrue(radio.getHeight() >= MobileUi.dp(context, 48));
          assertTrue(radio.getRight() <= picker.getWidth());
        }
        ((RadioButton) picker.getChildAt(2)).performClick();
        assertEquals("half", fleet.form.optString("fuel"));
        vault.put(fleet.draftKey, "");
        fleet.form = null;
        vault.put("fleet-open-" + FleetActivity.scope(vault), "");
        fleet.finish();
      });
      fleet = null;
    }
  }
  FuelPicker fuel(View v) {
    if (v instanceof FuelPicker)
      return (FuelPicker) v;
    if (v instanceof ViewGroup) {
      for (int i = 0; i < ((ViewGroup) v).getChildCount(); i++) {
        FuelPicker found = fuel(((ViewGroup) v).getChildAt(i));
        if (found != null)
          return found;
      }
    }
    return null;
  }
  static double luminance(int color) {
    double result = 0;
    int[] channels = {Color.red(color), Color.green(color), Color.blue(color)};
    double[] weights = {.2126, .7152, .0722};
    for (int i = 0; i < 3; i++) {
      double n = channels[i] / 255.;
      result += weights[i] * (n <= .04045 ? n / 12.92 : Math.pow((n + .055) / 1.055, 2.4));
    }
    return result;
  }
  static double contrast(int a, int b) {
    double x = luminance(a), y = luminance(b);
    return (Math.max(x, y) + .05) / (Math.min(x, y) + .05);
  }
}
