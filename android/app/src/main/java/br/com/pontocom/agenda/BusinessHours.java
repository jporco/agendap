package br.com.pontocom.agenda;

import java.util.*;
import org.json.*;

final class BusinessHours {
  static JSONObject forClient(JSONObject client, String prefix) {
    JSONObject hours = client.optJSONObject(prefix + "business_hours");
    try {
      JSONObject result = hours == null ? new JSONObject() : new JSONObject(hours.toString());
      result.put("on_call_days", client.optJSONArray(prefix + "business_on_call_days"));
      result.put("note", client.optString(prefix + "business_hours_note", ""));
      return result;
    } catch (JSONException exception) {
      return new JSONObject();
    }
  }
  static boolean onCall(JSONObject hours, int day) {
    JSONArray days = hours.optJSONArray("on_call_days");
    if (days != null) for (int i=0; i<days.length(); i++) if (days.optInt(i,-1)==day) return true;
    return false;
  }
  static final String[] DAYS = {"Segunda-feira", "Terça-feira", "Quarta-feira", "Quinta-feira",
      "Sexta-feira", "Sábado", "Domingo"};
  static int minute(String s) {
    String[] p = s.split(":");
    return Integer.parseInt(p[0]) * 60 + Integer.parseInt(p[1]);
  }
  static String status(JSONObject hours, long now) {
    Calendar c = Calendar.getInstance(AgendaTime.zone());
    c.setTimeInMillis(now);
    int point = ((c.get(Calendar.DAY_OF_WEEK) + 5) % 7) * 1440 + c.get(Calendar.HOUR_OF_DAY) * 60
        + c.get(Calendar.MINUTE);
    for (int d = 0; d < 7; d++) {
      JSONArray rows = hours.optJSONArray("" + d);
      if (rows == null)
        continue;
      for (int i = 0; i < rows.length(); i++) {
        JSONObject row = rows.optJSONObject(i);
        int start = d * 1440 + minute(row.optString("open")),
            end = d * 1440 + minute(row.optString("close"));
        if (end < start)
          end += 1440;
        if (start <= point && point < end || start <= point + 10080 && point + 10080 < end)
          return row.optBoolean("on_call") ? "Em plantão" : "Aberto";
      }
    }
    return onCall(hours, point / 1440) ? "Plantão disponível" : "Fechado";
  }
  static String periods(JSONObject hours, int day) {
    JSONArray rows=hours.optJSONArray(""+day);
    if(rows==null||rows.length()==0)return "Fechado"+(onCall(hours,day)?" — Plantão disponível":"");
    StringBuilder text=new StringBuilder();
    for(int i=0;i<rows.length();i++){
      JSONObject row=rows.optJSONObject(i);
      if(i>0)text.append('\n');
      text.append(row.optString("open")).append(" – ").append(row.optString("close"));
      if(minute(row.optString("close"))<minute(row.optString("open")))text.append(" (dia seguinte)");
      if(row.optBoolean("on_call"))text.append(" · Plantão");
    }
    if(onCall(hours,day))text.append(" — Plantão disponível");
    return text.toString();
  }
  static String schedule(JSONObject hours) {
    StringBuilder text = new StringBuilder("Horário de Brasília\n\n");
    for (int d = 0; d < 7; d++) {
      text.append(DAYS[d]).append("\n");
      text.append(periods(hours,d)).append("\n\n");
    }
    if(!hours.optString("note").isEmpty())text.append(hours.optString("note"));
    return text.toString().trim();
  }
}
