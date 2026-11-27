package br.com.pontocom.agenda;

import org.json.*;

/** Known open cases are cached facts, never edits to submitted evidence. */
final class FleetKnownIssues {
  static void apply(JSONObject draft, JSONObject car) {
    if (draft.has("submitted")) return;
    JSONArray issues = car.optJSONArray("open_issues");
    if (issues == null) return; // Older servers/cached snapshots must not erase known cases.
    JSONArray previous = draft.optJSONArray("open_issues");
    JSONObject answers = draft.optJSONObject("answers");
    if (answers == null) { answers = new JSONObject(); FleetActivity.put(draft, "answers", answers); }
    for (int i = 0; i < issues.length(); i++) {
      JSONObject issue = issues.optJSONObject(i);
      if (issue == null) continue;
      boolean known = false;
      if (previous != null) for (int j = 0; j < previous.length(); j++)
        if (previous.optJSONObject(j) != null && previous.optJSONObject(j).optInt("id") == issue.optInt("id")) known = true;
      String key = issue.optString("item");
      if (!key.isEmpty() && FleetActivity.checklistItems(draft).has(key)
          && !known && !answers.has(key)) FleetActivity.put(answers, key, false);
    }
    // Clone because the draft and the overview have independent lifetimes.
    try { FleetActivity.put(draft, "open_issues", new JSONArray(issues.toString())); }
    catch (JSONException impossible) { throw new IllegalStateException(impossible); }
  }

  static boolean hasItem(JSONObject draft, String key) {
    JSONArray issues = draft.optJSONArray("open_issues");
    if (issues != null) for (int i = 0; i < issues.length(); i++) {
      JSONObject issue = issues.optJSONObject(i);
      if (issue != null && key.equals(issue.optString("item"))) return true;
    }
    return false;
  }
}
