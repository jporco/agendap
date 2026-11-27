package br.com.pontocom.agenda;

import android.app.Notification;
import android.content.Context;
import java.util.ArrayList;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONObject;

final class JobNotification {
  static final String PREFIX = "job-action-";

  enum Action {
    TRAVEL("Iniciar deslocamento", R.drawable.ic_car),
    START("Iniciar atendimento", R.drawable.ic_agenda),
    PAUSE("Pausar", android.R.drawable.ic_media_pause),
    RESUME("Retomar", android.R.drawable.ic_media_play),
    FINISH("Finalizar", R.drawable.ic_agenda),
    FLEET("Ver frota", R.drawable.ic_car),
    PICKUP("Pegar carro", R.drawable.ic_car),
    RETURN("Entregar carro", R.drawable.ic_car);

    final String label;
    final int icon;
    Action(String label, int icon) {
      this.label = label;
      this.icon = icon;
    }
  }

  static List<Action> actions(JSONObject job, JSONObject user, boolean fleet, boolean allowFuture) {
    List<Action> available = new ArrayList<>(3);
    if (job == null || !MobileUi.can(user, "execute_appointments")
        || !MobileUi.assigned(job, user) || MobileUi.participationEnded(job, user)) return available;
    String status = job.optString("status");
    if (!"scheduled".equals(status) && (!"joint".equals(job.optString("execution_mode"))
        && job.optInt("technician") != user.optInt("id"))) return available;
    switch (status) {
      case "scheduled":
        if (!allowFuture && MobileUi.isFutureDay(job)) return available;
        available.add(Action.TRAVEL);
        available.add(Action.START);
        break;
      case "traveling":
        available.add(Action.START);
        available.add(Action.PAUSE);
        break;
      case "working":
        available.add(Action.PAUSE);
        available.add(Action.FINISH);
        break;
      case "paused":
        String from = job.optString("paused_from");
        if ("traveling".equals(from) || "working".equals(from)) available.add(Action.RESUME);
        if ("joint".equals(job.optString("execution_mode")) && "working".equals(from)) available.add(Action.FINISH);
        break;
      default:
        return available;
    }
    if (!"scheduled".equals(status) && job.optInt("vehicle") > 0) available.add(Action.RETURN);
    else if (fleet && MobileUi.can(user, "fleet_view"))
      available.add("scheduled".equals(status) && MobileUi.can(user, "fleet_use") ? Action.PICKUP : Action.FLEET);
    return available;
  }

  static JSONObject active(JSONArray jobs, JSONObject user) {
    for (int i = 0; i < jobs.length(); i++) {
      JSONObject job = jobs.optJSONObject(i);
      if (job != null && DispatchService.isActive(job.optString("status"))
          && MobileUi.assigned(job, user) && !MobileUi.participationEnded(job, user))
        return job;
    }
    return null;
  }

  static void addActions(Context context, Notification.Builder builder, JSONObject job,
      JSONObject user, JSONObject policy, String key) {
    for (Action action : actions(job, user, policy.optBoolean("fleet_enabled"),
        !policy.optBoolean("block_future_day_starts", true))) {
      int id = job.optInt("id");
      builder.addAction(new Notification.Action.Builder(action.icon, action.label,
          NotificationRoutes.open(context, PREFIX + action.name(), id, "", key + "-" + id))
          .build());
    }
  }

  static String status(JSONObject job) {
    switch (job.optString("status")) {
      case "traveling": return "Em deslocamento";
      case "working": return "Em atendimento";
      case "paused": return "Atendimento pausado";
      default: return "Atendimento agendado";
    }
  }
}
