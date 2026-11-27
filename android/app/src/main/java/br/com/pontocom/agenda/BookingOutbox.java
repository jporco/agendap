package br.com.pontocom.agenda;

import android.content.Context;
import java.io.IOException;
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicBoolean;
import org.json.*;

/**
 * Offline appointment creates. Idempotent request_id; overlap 409 stays queued as conflict
 * without inventing a server appointment. Separate from execution OfflineStore.
 */
final class BookingOutbox {
  private static final ExecutorService worker = Executors.newSingleThreadExecutor();
  private static final AtomicBoolean running = new AtomicBoolean();
  private static final ChannelRetry retry = new ChannelRetry();

  static String key(Vault v) { return "booking-outbox-" + NotificationRoutes.account(v); }

  static synchronized JSONArray queue(Vault v) throws Exception {
    String data = v.get(key(v));
    return data.isEmpty() ? new JSONArray() : new JSONArray(data);
  }

  static synchronized void save(Vault v, JSONArray queue) { v.put(key(v), queue.toString()); }

  static synchronized JSONObject enqueue(Context c, JSONObject body, JSONObject preview) throws Exception {
    Vault v = new Vault(c);
    JSONArray queue = queue(v);
    if (queue.length() >= 40)
      throw new IOException("Fila de agendamentos cheia. Conecte para enviar os anteriores.");
    String id = body.optString("request_id");
    if (id.isEmpty()) throw new IOException("Identificador do agendamento ausente.");
    for (int i = 0; i < queue.length(); i++)
      if (queue.getJSONObject(i).getString("id").equals(id)) return queue.getJSONObject(i);
    JSONObject entry = new JSONObject()
        .put("id", id)
        .put("account", NotificationRoutes.account(v))
        .put("state", "queued")
        .put("created_at", Gps.iso(System.currentTimeMillis()))
        .put("body", body)
        .put("preview", preview == null ? new JSONObject() : preview);
    queue.put(entry);
    save(v, queue);
    retry.reset(NotificationRoutes.account(v));
    OfflineSync.broadcast(c);
    if ("true".equals(v.get("server_online"))) request(c);
    return entry;
  }

  static synchronized void update(Vault v, JSONObject entry) throws Exception {
    JSONArray all = queue(v);
    for (int i = 0; i < all.length(); i++)
      if (all.getJSONObject(i).getString("id").equals(entry.getString("id"))) {
        all.put(i, entry);
        save(v, all);
        return;
      }
  }

  static synchronized void remove(Vault v, String id) throws Exception {
    JSONArray all = queue(v), remaining = new JSONArray();
    for (int i = 0; i < all.length(); i++)
      if (!all.getJSONObject(i).getString("id").equals(id)) remaining.put(all.get(i));
    save(v, remaining);
  }

  /** Provisional cards for the selected agenda day (negative local ids). */
  static JSONArray forDay(Context c, String dayKey) {
    JSONArray out = new JSONArray();
    try {
      Vault v = new Vault(c);
      JSONArray all = queue(v);
      for (int i = 0; i < all.length(); i++) {
        JSONObject entry = all.getJSONObject(i);
        JSONObject preview = entry.optJSONObject("preview");
        if (preview == null) continue;
        String starts = preview.optString("starts_at");
        if (starts.isEmpty()) starts = entry.optJSONObject("body").optString("starts_at");
        if (!dayKey.equals(dayOf(starts))) continue;
        JSONObject card = new JSONObject(preview.toString());
        card.put("id", -1 - i);
        card.put("pending_booking", true);
        card.put("booking_request_id", entry.getString("id"));
        card.put("status", "scheduled");
        card.put("offline_booking_state", entry.optString("state", "queued"));
        if (!entry.optString("error").isEmpty()) card.put("offline_booking_error", entry.optString("error"));
        out.put(card);
      }
    } catch (Exception ignored) {}
    return out;
  }

  static String dayOf(String iso) {
    long at = NotificationRoutes.stamp(iso);
    if (at <= 0) return "";
    java.text.SimpleDateFormat day = new java.text.SimpleDateFormat("yyyy-MM-dd", Locale.US);
    day.setTimeZone(AgendaTime.zone(at));
    return day.format(new java.util.Date(at));
  }

  static void request(Context context) {
    Context c = context.getApplicationContext();
    String scope = NotificationRoutes.account(new Vault(c));
    if (!retry.ready(scope) || !running.compareAndSet(false, true)) return;
    worker.execute(() -> {
      try { flush(c); retry.success(scope); }
      catch (Exception ignored) { retry.failed(scope); }
      finally { running.set(false); }
    });
  }

  static void flush(Context c) throws Exception {
    Vault v = new Vault(c);
    String token = v.get("token");
    if (token.isEmpty()) return;
    Api api = new Api(v, v.get("server"), token);
    JSONArray all = queue(v);
    for (int i = 0; i < all.length(); i++) {
      if (!token.equals(v.get("token"))) return;
      JSONObject entry = all.getJSONObject(i);
      if ("conflict".equals(entry.optString("state"))) continue;
      try {
        JSONObject body = entry.getJSONObject("body");
        JSONObject created = (JSONObject) api.request("POST", "/api/appointments/", body, 12000, 25000);
        OfflineStore.get(c).saveRemote(created);
        remove(v, entry.getString("id"));
        OfflineSync.broadcast(c);
      } catch (Api.Failure error) {
        if (OfflineSync.connectionError(error)) throw error;
        String message = error.getMessage() == null ? "" : error.getMessage();
        String lower = message.toLowerCase(Locale.ROOT);
        boolean overlap = error.status == 409 || lower.contains("conflito") || lower.contains("ocupado");
        if (overlap || (error.status >= 400 && error.status < 500)) {
          entry.put("state", "conflict");
          entry.put("error", message.isEmpty()
              ? "Horário conflitante com outro atendimento. Escolha outro horário."
              : message);
          update(v, entry);
          OfflineSync.broadcast(c);
          continue;
        }
        throw error;
      }
    }
  }
}
