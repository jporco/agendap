package br.com.pontocom.agenda;

import java.text.SimpleDateFormat;
import java.util.*;
import org.json.*;

/** The same three rules as the server; recomputed locally across midnight. */
final class FleetRules {
  static String day(long at) {
    SimpleDateFormat f = new SimpleDateFormat("yyyy-MM-dd", Locale.US);
    f.setTimeZone(AgendaTime.zone(at));
    return f.format(new Date(at));
  }
  /** Mirrors core.fleet_ops.responsible_changed for handoff enforcement. */
  static boolean responsibleChanged(JSONObject state, JSONObject car) {
    int viewer = state.optInt("viewer");
    if (car.has("last_holder")) {
      if (!car.isNull("last_holder") && viewer != 0 && car.optInt("last_holder") != viewer)
        return true;
      long other = NotificationRoutes.stamp(car.optString("other_holder_at")),
           checked = NotificationRoutes.stamp(car.optString("user_check_at"));
      return other > 0 && (checked == 0 || other > checked);
    }
    if (car.optBoolean("responsible_changed"))
      return true;
    long other = NotificationRoutes.stamp(car.optString("other_holder_at")),
         checked = NotificationRoutes.stamp(car.optString("user_check_at"));
    // Older caches: trust server flag or timestamp gap (strict >).
    return car.optBoolean("check_required") || (other > 0 && other > checked);
  }
  static boolean required(JSONObject state, JSONObject car) {
    JSONObject policy = state.optJSONObject("checklist_policy");
    if (policy == null)
      return car.optBoolean("check_required", true); // old server compatibility
    boolean daily = policy.optBoolean("checklist_required")
        && !day(System.currentTimeMillis()).equals(car.optString("last_check_day"));
    boolean handoff = (policy.optBoolean("transfer_checklist_required")
            || policy.optBoolean("pass_checklist_required"))
        && responsibleChanged(state, car);
    return daily || handoff;
  }
  static Object odometer(JSONObject draft) throws java.io.IOException {
    String value=draft.isNull("odometer")?"":draft.optString("odometer").trim();
    if(value.isEmpty()){
      if(draft.optBoolean("required"))throw new java.io.IOException("Informe a quilometragem atual para concluir o checklist obrigatório.");
      return JSONObject.NULL;
    }
    try {long km=Long.parseLong(value);if(km<0||km>99999999)throw new NumberFormatException();String last=draft.optString("last_odometer");if(last.matches("[0-9]+")&&km<Long.parseLong(last))throw new java.io.IOException("Quilometragem menor que a última registrada ("+last+" km). Confira o painel.");return (int)km;}
    catch(NumberFormatException e){throw new java.io.IOException("Informe uma quilometragem válida.");}
  }
  static void update(JSONObject state) {
    JSONArray cars = state.optJSONArray("vehicles");
    JSONObject own = state.optJSONObject("own");
    if (cars == null)
      return;
    for (int i = 0; i < cars.length(); i++) {
      JSONObject car = cars.optJSONObject(i);
      if (car == null)
        continue;
      boolean needed = required(state, car);
      FleetActivity.put(car, "check_required", needed);
      if (own != null && own.optInt("vehicle") == car.optInt("id"))
        FleetActivity.put(own, "check_required", needed);
    }
  }
}
