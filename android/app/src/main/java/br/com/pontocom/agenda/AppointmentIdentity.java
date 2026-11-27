package br.com.pontocom.agenda;

import java.util.Locale;
import org.json.JSONObject;

/** Display identity only. Database IDs remain the keys for requests and offline queues. */
final class AppointmentIdentity {
  static String of(JSONObject job) {
    if (job == null) return "";
    String identifier = job.isNull("identifier") ? "" : job.optString("identifier", "");
    if (!identifier.isEmpty()) return identifier;
    long number = job.optLong("appointment_number", 0);
    if (number > 0) {
      return job.optString("number_prefix", "") + String.format(Locale.ROOT, "%0" + job.optInt("number_width", 7) + "d", number);
    }
    return String.format(Locale.ROOT, "%05d", job.optLong("id"));
  }
}
