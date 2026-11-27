package br.com.pontocom.agenda;

import android.content.Context;
import java.text.ParseException;
import java.text.SimpleDateFormat;
import java.util.Locale;
import java.util.TimeZone;
import org.json.JSONObject;

/** Confirmed conclusion kept on the phone until a fresh GPS fix can be sent. */
final class HeldCompletion {
  private static final String HOLD = "held_completion";
  private static final String FIX = "last_fix";
  static final long FRESH_MS = 120_000L;

  static boolean fresh(long capturedAt, long now, long maxAgeMs) {
    return capturedAt <= now + 60_000L && now - capturedAt <= maxAgeMs;
  }

  static void remember(Context context, JSONObject location) {
    if (location == null) return;
    new Vault(context).put(FIX, location.toString());
  }

  static JSONObject recent(Context context, long now) {
    try {
      String raw = new Vault(context).get(FIX);
      if (raw.isEmpty()) return null;
      JSONObject fix = new JSONObject(raw);
      long at = stamp(fix.optString("captured_at"));
      return at > 0 && fresh(at, now, FRESH_MS) ? fix : null;
    } catch (Exception ignored) {
      return null;
    }
  }

  static void hold(Context context, int jobId, JSONObject body) throws Exception {
    JSONObject copy = new JSONObject(body.toString());
    copy.remove("status");
    copy.remove("version");
    copy.remove("location");
    new Vault(context).put(HOLD, new JSONObject().put("appointment", jobId).put("body", copy).toString());
  }

  static void clear(Context context) {
    new Vault(context).put(HOLD, "");
  }

  static int pending(Context context) {
    try {
      String raw = new Vault(context).get(HOLD);
      return raw.isEmpty() ? 0 : new JSONObject(raw).optInt("appointment");
    } catch (Exception ignored) {
      return 0;
    }
  }

  static boolean flush(Context context, JSONObject location) throws Exception {
    remember(context, location);
    if (location == null) return false;
    Vault vault = new Vault(context);
    String raw = vault.get(HOLD);
    if (raw.isEmpty()) return false;
    JSONObject held = new JSONObject(raw);
    int id = held.getInt("appointment");
    JSONObject job = OfflineStore.get(context).job(id);
    if (job == null || job.optString("status").equals("completed") || job.optString("status").equals("cancelled")) {
      vault.put(HOLD, "");
      return false;
    }
    JSONObject body = new JSONObject(held.getJSONObject("body").toString());
    body.put("status", "completed");
    body.put("version", job.getInt("version"));
    body.put("location", location);
    OfflineSync.submit(context, job, "transition", body, null);
    vault.put(HOLD, "");
    return true;
  }

  private static long stamp(String value) {
    if (value.isEmpty()) return 0;
    SimpleDateFormat format = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US);
    format.setTimeZone(TimeZone.getTimeZone("UTC"));
    try {
      return format.parse(value).getTime();
    } catch (ParseException ignored) {
      return 0;
    }
  }
}
