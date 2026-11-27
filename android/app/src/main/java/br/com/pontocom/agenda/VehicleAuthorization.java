package br.com.pontocom.agenda;

import android.content.Context;
import java.util.UUID;
import org.json.*;

/** Account-scoped encrypted requests; never infer approval from connectivity or local intent. */
final class VehicleAuthorization {
  static String key(Vault vault) { return "vehicle-authorization-" + NotificationRoutes.account(vault); }
  static synchronized JSONArray all(Vault vault) {
    String saved = vault.get(key(vault));
    try { return saved.isEmpty() ? new JSONArray() : new JSONArray(saved); }
    catch (JSONException error) { throw new IllegalStateException("Não foi possível ler as solicitações salvas.", error); }
  }
  static synchronized JSONObject get(Vault vault, int job) {
    JSONArray rows = all(vault);
    for (int i=rows.length()-1; i>=0; i--) {
      JSONObject row = rows.optJSONObject(i);
      if (row.optInt("appointment") == job) return row;
    }
    return null;
  }
  static synchronized void save(Vault vault, JSONObject row) throws JSONException {
    JSONArray rows = all(vault), next = new JSONArray();
    for (int i=0; i<rows.length(); i++)
      if (rows.getJSONObject(i).optInt("appointment") != row.getInt("appointment")) next.put(rows.get(i));
    next.put(row);
    vault.put(key(vault), next.toString());
  }
  static synchronized JSONObject queue(Context context, JSONObject job, int vehicle, String target, String reason) throws Exception {
    Vault vault = new Vault(context);
    JSONObject old = get(vault, job.getInt("id"));
    if (old != null && old.optInt("vehicle") == vehicle
        && (old.optString("state").equals("queued") || old.optString("state").equals("pending"))) {
      old.put("target",target); save(vault,old); return old;
    }
    JSONObject row = new JSONObject().put("request_id", UUID.randomUUID().toString())
        .put("appointment", job.getInt("id")).put("client", job.optString("client_name"))
        .put("identifier", AppointmentIdentity.of(job)).put("vehicle", vehicle).put("target", target)
        .put("requested_at", Gps.iso(System.currentTimeMillis())).put("request_reason", reason)
        .put("address",job.optString("client_address")).put("booking_date",FleetRules.day(NotificationRoutes.stamp(job.optString("starts_at"))))
        .put("offline_reason", "true".equals(vault.get("server_online")) ? "" : "Sem acesso ao servidor ao solicitar autorização")
        .put("state", "queued");
    save(vault, row);
    return row;
  }
  static synchronized void remember(Context context, JSONObject job, int vehicle, String target, JSONObject result) throws Exception {
    Vault vault = new Vault(context);
    JSONObject row = get(vault, job.getInt("id"));
    if (row == null || row.optInt("vehicle") != vehicle) row = new JSONObject();
    row.put("appointment", job.getInt("id")).put("client", job.optString("client_name"))
        .put("identifier", AppointmentIdentity.of(job)).put("vehicle", vehicle).put("target", target);
    for (String name : new String[]{"state","reason","can_use","request_id","id","allow_start_without_wait"})
      if (result.has(name)) row.put(name, result.get(name));
    save(vault, row);
  }
  static void flush(Context context) throws Exception {
    Vault vault = new Vault(context);
    String account = NotificationRoutes.account(vault), token = vault.get("token");
    Api api = new Api(vault, vault.get("server"), token);
    JSONArray rows = all(vault);
    for (int i=0; i<rows.length(); i++) {
      JSONObject row = rows.getJSONObject(i);
      if (!row.optString("state").equals("queued")) continue;
      if (!account.equals(NotificationRoutes.account(vault)) || !token.equals(vault.get("token"))) return;
      JSONObject body = new JSONObject().put("vehicle", row.getInt("vehicle"))
          .put("request_id", row.getString("request_id")).put("reason", row.getString("request_reason"))
          .put("requested_at", row.getString("requested_at"));
      if(row.has("address"))body.put("address",row.get("address"));
      if(row.has("booking_date"))body.put("booking_date",row.get("booking_date"));
      if (!row.optString("offline_reason").isEmpty()) body.put("offline_reason", row.getString("offline_reason"));
      try {
        JSONObject result = (JSONObject) api.request("POST", "/api/dispatch/appointments/" + row.getInt("appointment") + "/vehicle/", body, 2500, 3500);
        if (!account.equals(NotificationRoutes.account(vault)) || !token.equals(vault.get("token"))) return;
        synchronized (VehicleAuthorization.class) {
          JSONObject current = get(vault, row.getInt("appointment"));
          if (current == null || !row.getString("request_id").equals(current.optString("request_id"))) continue;
          for (String name : new String[]{"state","reason","can_use","id","allow_start_without_wait"}) if (result.has(name)) current.put(name, result.get(name));
          if (result.optBoolean("can_use")) current.put("state", "approved");
          save(vault, current);
        }
      } catch (Api.Failure error) {
        if (OfflineSync.connectionError(error) || error.status == 401) throw error;
        if (!account.equals(NotificationRoutes.account(vault)) || !token.equals(vault.get("token"))) return;
        row.put("state", "error").put("reason", error.getMessage());
        save(vault, row);
      } catch (Exception error) {
        if (OfflineSync.connectionError(error) && account.equals(NotificationRoutes.account(vault))
            && token.equals(vault.get("token")) && row.optString("offline_reason").isEmpty()) {
          row.put("offline_reason", "Sem acesso ao servidor ao enviar a solicitação"); save(vault,row);
        }
        throw error;
      }
    }
  }
  static synchronized void merge(Context context, JSONArray remote) throws Exception {
    if (remote == null) return;
    Vault vault = new Vault(context);
    JSONArray local = all(vault), next = new JSONArray();
    for (int i=0; i<local.length(); i++) {
      JSONObject row = local.getJSONObject(i);
      if (row.optString("state").equals("queued") || row.optString("state").equals("error")) next.put(row);
    }
    for (int i=0; i<remote.length(); i++) {
      JSONObject row = remote.getJSONObject(i), old = get(vault, row.getInt("appointment"));
      // An offline start has already consumed this choice locally. Keep its queued transition authoritative.
      JSONObject job = OfflineStore.get(context).resolvedJob(row.getInt("appointment"));
      if (job != null && !job.optString("status").equals("scheduled")) continue;
      if (old != null && old.optString("state").equals("queued")) continue;
      row.put("target", old == null ? "working" : old.optString("target", "working"));
      next.put(row);
    }
    vault.put(key(vault), next.toString());
  }
  static synchronized void finished(Context context, int job) throws JSONException {
    Vault vault = new Vault(context); JSONArray rows = all(vault), next = new JSONArray();
    for (int i=0; i<rows.length(); i++) {
      JSONObject row=rows.getJSONObject(i);
      // A request not sent yet must reach the server before the queued start without a car.
      if (row.optInt("appointment") != job || row.optString("state").equals("queued")) next.put(row);
    }
    vault.put(key(vault), next.toString());
  }
}
