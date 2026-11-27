package br.com.pontocom.agenda;

import android.app.Notification;
import android.app.NotificationManager;
import android.content.Context;
import androidx.test.platform.app.InstrumentationRegistry;
import java.util.Arrays;
import junit.framework.TestCase;
import org.json.JSONObject;

public class JobNotificationTest extends TestCase {
  public void testActionsMatchExecutionStageAndPermissions() throws Exception {
    JSONObject user = new JSONObject("{\"id\":12,\"capabilities\":{\"execute_appointments\":true,\"fleet_view\":true,\"fleet_use\":true}}");
    JSONObject job = new JSONObject("{\"id\":51,\"technician\":12,\"status\":\"scheduled\"}");
    assertEquals(Arrays.asList(JobNotification.Action.TRAVEL, JobNotification.Action.START,
        JobNotification.Action.PICKUP), JobNotification.actions(job, user, true, false));
    job.put("status", "working").put("vehicle", 7);
    assertEquals(Arrays.asList(JobNotification.Action.PAUSE, JobNotification.Action.FINISH,
        JobNotification.Action.RETURN), JobNotification.actions(job, user, true, false));
    Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
    Notification.Builder builder = DispatchService.builder(context, "duty");
    JobNotification.addActions(context, builder, job, user, new JSONObject("{\"fleet_enabled\":true}"), "test");
    Notification.Action[] actions = builder.build().actions;
    assertEquals(3, actions.length);
    assertEquals("Pausar", actions[0].title);
    assertEquals("Finalizar", actions[1].title);
    assertEquals("Entregar carro", actions[2].title);
    assertFalse(actions[0].actionIntent.equals(actions[1].actionIntent));
    job.put("status", "paused").put("paused_from", "working");
    assertFalse(JobNotification.actions(job, user, true, false).contains(JobNotification.Action.FINISH));
    job.put("execution_mode", "joint");
    assertTrue(JobNotification.actions(job, user, true, false).contains(JobNotification.Action.FINISH));
    user.put("read_only", true);
    assertTrue(JobNotification.actions(job, user, true, false).isEmpty());
  }

  private boolean shown(NotificationManager manager) {
    return Arrays.stream(manager.getActiveNotifications()).anyMatch(row -> row.getId() == 9901);
  }

  public void testGlobalMuteRemovesOptionalAlertsAndStaysInAccount() throws Exception {
    android.app.Instrumentation instrument = InstrumentationRegistry.getInstrumentation();
    Context context = instrument.getTargetContext();

    Vault vault = new Vault(context);
    String previousUser = vault.get("user");
    vault.put("user", "{\"id\":98233}");
    String previousPreference = vault.get(ManagementNotifications.allKey(vault));
    NotificationManager manager = context.getSystemService(NotificationManager.class);
    try {
      ManagementNotifications.setAll(context, false);
      assertFalse(ManagementNotifications.allEnabled(vault));
      DispatchService.notice(context, 9901, "QA", "Aviso de teste");
      assertFalse(shown(manager));
      vault.put("user", "{\"id\":98234}");
      assertTrue(ManagementNotifications.allEnabled(vault));
      vault.put("user", "{\"id\":98233}");
      ManagementNotifications.setAll(context, true);
      DispatchService.notice(context, 9901, "QA", "Aviso de teste");
      long until = android.os.SystemClock.uptimeMillis() + 5000;
      while (!shown(manager) && android.os.SystemClock.uptimeMillis() < until)
        android.os.SystemClock.sleep(50);
      assertTrue(shown(manager));
      ManagementNotifications.setAll(context, false);
      until = android.os.SystemClock.uptimeMillis() + 5000;
      while (shown(manager) && android.os.SystemClock.uptimeMillis() < until)
        android.os.SystemClock.sleep(50);
      assertFalse(shown(manager));
    } finally {
      manager.cancel(9901);
      vault.put(ManagementNotifications.allKey(vault), previousPreference);
      vault.put("user", previousUser);
    }
  }
}
