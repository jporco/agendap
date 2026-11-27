package br.com.pontocom.agenda;

import java.util.ArrayList;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONObject;

/** Same rules as web serviceAddressOptions: primary + local extras. */
final class ServiceAddresses {
  static final class Option {
    final String id;
    final String label;
    final String address;
    Option(String id, String label, String address) {
      this.id = id;
      this.label = label;
      this.address = address;
    }
    String line() {
      return label + ": " + address;
    }
  }

  static List<Option> options(JSONObject client) {
    List<Option> rows = new ArrayList<>();
    if (client == null) return rows;
    JSONArray listed = client.optJSONArray("service_addresses");
    if (listed != null && listed.length() > 0) {
      for (int i = 0; i < listed.length(); i++) {
        JSONObject row = listed.optJSONObject(i);
        if (row == null) continue;
        String address = row.optString("address").trim();
        if (address.isEmpty()) continue;
        String label = row.optString("label").trim();
        if (label.isEmpty()) label = "primary".equals(row.optString("id")) ? "Principal" : "Adicional";
        rows.add(new Option(row.optString("id", "addr-" + i), label, address));
      }
      return rows;
    }
    JSONObject data = client.optJSONObject("data");
    String primary = client.optString("address").trim();
    if (primary.isEmpty() && data != null) primary = data.optString("address").trim();
    if (!primary.isEmpty()) rows.add(new Option("primary", "Principal", primary));
    JSONArray extras = client.optJSONArray("extra_addresses");
    if (extras != null) for (int i = 0; i < extras.length(); i++) {
      JSONObject row = extras.optJSONObject(i);
      if (row == null) continue;
      String address = row.optString("address").trim();
      if (address.isEmpty()) continue;
      String label = row.optString("label").trim();
      if (label.isEmpty()) label = "Adicional";
      String id = row.optString("id").trim();
      if (id.isEmpty()) id = "extra-" + i;
      rows.add(new Option(id, label, address));
    }
    return rows;
  }

  /** Empty when the technician must pick among several addresses. */
  static String defaultAddress(JSONObject client, String current) {
    List<Option> rows = options(client);
    if (rows.isEmpty()) return "";
    if (current != null) {
      String wanted = current.trim();
      for (Option row : rows) if (row.address.equals(wanted)) return wanted;
    }
    return rows.size() == 1 ? rows.get(0).address : "";
  }

  static String[] labels(List<Option> rows) {
    String[] labels = new String[rows.size()];
    for (int i = 0; i < rows.size(); i++) labels[i] = rows.get(i).line();
    return labels;
  }

  static JSONArray extrasPayload(JSONArray draft) throws Exception {
    JSONArray out = new JSONArray();
    if (draft == null) return out;
    for (int i = 0; i < draft.length(); i++) {
      JSONObject row = draft.optJSONObject(i);
      if (row == null) continue;
      String address = row.optString("address").trim();
      if (address.isEmpty()) continue;
      JSONObject item = new JSONObject().put("label", row.optString("label").trim()).put("address", address);
      String id = row.optString("id").trim();
      if (!id.isEmpty() && !"primary".equals(id)) item.put("id", id);
      out.put(item);
    }
    return out;
  }
}
