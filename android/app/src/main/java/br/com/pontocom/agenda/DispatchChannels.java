package br.com.pontocom.agenda;

import android.content.Context;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicBoolean;
import org.json.*;

/** Delivery receipts/notices never share the work/GPS version chain. */
final class DispatchChannels {
  private static final ExecutorService worker = Executors.newSingleThreadExecutor();
  private static final AtomicBoolean running = new AtomicBoolean();
  static void request(Context context) {
    FleetOffline.request(context);
    TeamMessages.request(context);
    Context app = context.getApplicationContext();
    try { if (new JSONObject(new Vault(app).get("offline-policy")).optInt("dispatch_protocol") < 1) return; }
    catch (Exception ignored) { return; }
    if (!running.compareAndSet(false, true)) return;
    worker.execute(() -> { try { flush(app); } finally { running.set(false); } });
  }
  static void flush(Context context) {
    Vault vault = new Vault(context); String token = vault.get("token");
    if (token.isEmpty()) return;
    OfflineStore store = OfflineStore.get(context); Api api = new Api(vault);
    try {
      JSONArray receipts = store.pendingSignals("delivery");
      if (receipts.length() > 0) {
        JSONObject result = (JSONObject)api.request("POST", "/api/mobile/delivery-ack/", new JSONObject().put("receipts", receipts));
        if (!token.equals(vault.get("token"))) return;
        for (String key : new String[]{"accepted", "rejected"}) {
          JSONArray ids = result.optJSONArray(key);
          if (ids != null) for (int i=0; i<ids.length(); i++) store.signalSent("delivery", ids.optString(i));
        }
      }
    } catch (Exception ignored) { /* Retried independently; work remains available. */ }
    try {
      JSONArray notices = store.pendingSignals("notice");
      for (int i=0; i<notices.length(); i++) {
        if (!token.equals(vault.get("token"))) return;
        JSONObject notice = notices.getJSONObject(i);
        JSONObject local=store.job(notice.optInt("appointment"));
        if(local!=null&&local.optBoolean("solo_pending"))continue; // Resolve the independent O.S. before addressing its notice.
        // Keep the authorization issued before the message was composed offline.
        // Replacing it with a fresh ticket would falsely reject its original time.
        try {
          api.request("POST", "/api/mobile/dispatch-notices/", notice);
          if (!token.equals(vault.get("token"))) return;
          store.signalSent("notice", notice.getString("id"));
          TeamMessages.forceRequest(context);
        } catch (Api.Failure error) {
          if (error.status==401||OfflineSync.connectionError(error)) throw error;
          if (!token.equals(vault.get("token"))) return;
          store.signalFailed("notice",notice.getString("id"));
          vault.put("dispatch_send_error",error.getMessage());
        }
      }
    } catch (Exception error) {
      if (token.equals(vault.get("token"))) vault.put("dispatch_send_error", "Aviso guardado; aguardando envio. " + error.getMessage());
    }
  }
}
