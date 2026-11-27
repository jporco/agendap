package br.com.pontocom.agenda;

import android.content.Context;
import android.content.Intent;
import android.os.Build;
import androidx.test.platform.app.InstrumentationRegistry;
import java.util.Calendar;
import junit.framework.TestCase;
import org.json.JSONObject;

/** Emulator-only: future-day gate before enqueue; queue stays empty on block. */
public class FutureDayStartTest extends TestCase {
  public void testIsFutureDayUsesAgendaZoneCalendarDay() throws Exception {
    Calendar today = Calendar.getInstance(AgendaTime.zone());
    today.set(Calendar.HOUR_OF_DAY, 12);
    today.set(Calendar.MINUTE, 0);
    today.set(Calendar.SECOND, 0);
    today.set(Calendar.MILLISECOND, 0);
    Calendar tomorrow = (Calendar) today.clone();
    tomorrow.add(Calendar.DAY_OF_YEAR, 1);
    Calendar yesterday = (Calendar) today.clone();
    yesterday.add(Calendar.DAY_OF_YEAR, -1);
    assertTrue(MobileUi.isFutureDay(new JSONObject().put("starts_at", iso(tomorrow))));
    assertFalse(MobileUi.isFutureDay(new JSONObject().put("starts_at", iso(today))));
    assertFalse(MobileUi.isFutureDay(new JSONObject().put("starts_at", iso(yesterday))));
  }

  public void testEnqueueBlocksFollowingDayStartWhenPolicyOn() throws Exception {
    assertTrue(Build.HARDWARE.contains("ranchu") || Build.HARDWARE.contains("goldfish"));
    Context c = InstrumentationRegistry.getInstrumentation().getTargetContext();
    c.stopService(new Intent(c, DispatchService.class));
    Vault v = new Vault(c);
    String user = v.get("user"), server = v.get("server"), token = v.get("token"),
        policy = v.get("offline-policy");
    v.put("server", "http://10.0.2.2:8021");
    v.put("user", "{\"id\":91827899}");
    v.put("token", "");
    v.put("offline-policy", "{\"block_future_day_starts\":true}");
    try {
      OfflineStore store = OfflineStore.get(c);
      Calendar day = Calendar.getInstance(AgendaTime.zone());
      day.add(Calendar.DAY_OF_YEAR, 1);
      day.set(Calendar.HOUR_OF_DAY, 10);
      JSONObject row = new JSONObject()
          .put("id", 91827899)
          .put("offline_ticket", "QA-future-day")
          .put("status", "scheduled")
          .put("version", 1)
          .put("starts_at", iso(day));
      store.saveRemote(row);
      try {
        store.enqueue(store.job(91827899), "transition",
            new JSONObject().put("status", "traveling"), null);
        fail("future day start must not enter the queue");
      } catch (java.io.IOException blocked) {
        assertEquals(MobileUi.FUTURE_DAY_BLOCK, blocked.getMessage());
      }
      assertEquals(0, store.pending());
    } finally {
      v.put("server", server);
      v.put("user", user);
      v.put("token", token);
      v.put("offline-policy", policy);
    }
  }

  static String iso(Calendar value) {
    java.text.SimpleDateFormat format =
        new java.text.SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ssZ", java.util.Locale.US);
    format.setTimeZone(AgendaTime.zone());
    return format.format(value.getTime()).replaceFirst("([+-][0-9]{2})([0-9]{2})$", "$1:$2");
  }
}
