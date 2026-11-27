package br.com.pontocom.agenda;

import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
import android.app.NotificationManager;
import android.content.Context;
import android.content.pm.PackageManager;
import android.content.res.ColorStateList;
import android.os.Build;
import android.service.notification.StatusBarNotification;
import android.widget.ImageButton;
import android.widget.LinearLayout;
import android.widget.Switch;
import android.widget.Toast;
import org.json.JSONObject;

final class ManagementNotifications {
  static String key(Vault vault) {
    return "management-notifications-" + NotificationRoutes.account(vault);
  }

  static String allKey(Vault vault) {
    return "all-notifications-" + NotificationRoutes.account(vault);
  }

  static boolean allEnabled(Vault vault) {
    return !"0".equals(vault.get(allKey(vault)));
  }

  static boolean enabled(Vault vault) {
    return allEnabled(vault) && MobileUi.management(TeamMessages.object(vault.get("user")))
        && "1".equals(vault.get(key(vault)));
  }

  static String query(Vault vault) {
    return "&management_notifications=" + (enabled(vault) ? "1" : "0");
  }

  static void reconcile(Context context) {
    Vault vault = new Vault(context);
    JSONObject user = TeamMessages.object(vault.get("user"));
    if (!MobileUi.management(user)) { set(context, false); return; }
    NotificationManager manager = context.getSystemService(NotificationManager.class);
    if (!MobileUi.can(user, "view_team")) manager.cancel("management_jobs", 9030);
    if (!MobileUi.fleetAdmin(user)) manager.cancel("management_fleet", 9031);
  }

  static void set(Context context, boolean enabled) {
    Vault vault = new Vault(context);
    vault.put(key(vault), enabled && MobileUi.management(TeamMessages.object(vault.get("user"))) ? "1" : "0");
    if (!enabled) {
      NotificationManager manager = context.getSystemService(NotificationManager.class);
      manager.cancel("management_jobs", 9030);
      manager.cancel("management_fleet", 9031);
    }
  }

  static void setAll(Context context, boolean enabled) {
    Vault vault = new Vault(context);
    synchronized (ManagementNotifications.class) {
      vault.put(allKey(vault), enabled ? "1" : "0");
      if (!enabled) {
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        for (StatusBarNotification notification : manager.getActiveNotifications()) {
          if (notification.getId() != DispatchService.DUTY_ID || notification.getTag() != null)
            manager.cancel(notification.getTag(), notification.getId());
        }
      }
    }
    DispatchService.refreshNotification(context);
  }

  static ImageButton button(Activity activity, boolean dark) {
    ImageButton button = MobileUi.icon(activity, dark, R.drawable.ic_bell_off, "Notificações", () -> {});
    Runnable refresh = () -> {
      Vault vault = new Vault(activity);
      boolean all = allEnabled(vault), management = enabled(vault);
      button.setImageResource(all ? R.drawable.ic_bell : R.drawable.ic_bell_off);
      button.setImageTintList(ColorStateList.valueOf(management ? MobileUi.blue(dark) : MobileUi.muted(dark)));
      button.setContentDescription(all ? "Notificações de gerência: " + (management ? "ativadas" : "desativadas")
                                       : "Todas as notificações silenciadas");
      button.setSelected(management);
    };
    refresh.run();
    button.setOnClickListener(view -> {
      Vault vault = new Vault(activity);
      String account = NotificationRoutes.account(vault);
      LinearLayout rows = new LinearLayout(activity);
      rows.setOrientation(LinearLayout.VERTICAL);
      int padding = MobileUi.dp(activity, 20);
      rows.setPadding(padding, 0, padding, padding / 2);
      Switch all = preference(activity, dark, "Todas as notificações", allEnabled(vault));
      Switch management = preference(activity, dark, "Alertas de gerência", "1".equals(vault.get(key(vault))));
      management.setEnabled(all.isChecked());
      rows.addView(all);
      rows.addView(management);
      all.setOnCheckedChangeListener((control, checked) -> {
        if (!account.equals(NotificationRoutes.account(new Vault(activity)))) return;
        setAll(activity, checked);
        management.setEnabled(checked);
        refresh.run();
      });
      management.setOnCheckedChangeListener((control, checked) -> {
        if (!account.equals(NotificationRoutes.account(new Vault(activity)))) return;
        set(activity, checked);
        refresh.run();
      });
      new AlertDialog.Builder(activity).setTitle("Notificações")
          .setMessage("Preferências desta conta neste celular.")
          .setView(rows).setPositiveButton("Concluir", (dialog, which) -> {
            if (account.equals(NotificationRoutes.account(new Vault(activity))) && all.isChecked())
              requestPermission(activity);
          }).show();
    });
    return button;
  }

  private static Switch preference(Activity activity, boolean dark, String label, boolean value) {
    Switch control = new Switch(activity);
    control.setText(label);
    control.setTextColor(MobileUi.ink(dark));
    control.setTextSize(14);
    control.setMinHeight(MobileUi.dp(activity, 48));
    control.setChecked(value);
    return control;
  }

  private static void requestPermission(Activity activity) {
    if (Build.VERSION.SDK_INT >= 33
        && activity.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED)
      activity.requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, 107);
    else if (Build.VERSION.SDK_INT >= 24 && !activity.getSystemService(NotificationManager.class).areNotificationsEnabled())
      Toast.makeText(activity, "Libere os avisos nas configurações de notificações do Android.", Toast.LENGTH_LONG).show();
  }
}
