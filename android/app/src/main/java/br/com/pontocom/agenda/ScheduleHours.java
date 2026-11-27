package br.com.pontocom.agenda;

import java.text.SimpleDateFormat;
import java.util.*;
import org.json.*;

/** Bookable hours for one day, matching the web day grid. */
final class ScheduleHours {
  static final TimeZone ZONE = AgendaTime.zone();

  static final class Offer {
    final int hour;
    final String label;
    final boolean held;
    final boolean occupied;

    Offer(int hour, String label, boolean held, boolean occupied) {
      this.hour = hour;
      this.label = label;
      this.held = held;
      this.occupied = occupied;
    }
  }

  static List<Offer> offers(String date, JSONObject agenda, JSONArray jobs, JSONArray reservations) {
    JSONArray spans = new JSONArray();
    if (jobs != null)
      for (int i = 0; i < jobs.length(); i++) {
        JSONObject job = jobs.optJSONObject(i);
        if (job != null && !"cancelled".equals(job.optString("status")))
          spans.put(job);
      }
    if (reservations != null)
      for (int i = 0; i < reservations.length(); i++) {
        JSONObject row = reservations.optJSONObject(i);
        if (row != null)
          spans.put(row);
      }
    List<Offer> rows = new ArrayList<>();
    for (int hour : range(date, agenda, spans)) {
      String appointment = "";
      String reserved = "";
      long start = slotStart(date, hour);
      long hourEnd = start + 3600000L;
      if (jobs != null)
        for (int i = 0; i < jobs.length(); i++) {
          JSONObject job = jobs.optJSONObject(i);
          if (job == null || "cancelled".equals(job.optString("status")))
            continue;
          long a = stamp(job.optString("starts_at"));
          long b = stamp(job.optString("occupied_until", job.optString("ends_at")));
          if (SlotOccupancy.covers(a, b, start, hourEnd))
            appointment = job.optString("client_name");
        }
      if (reservations != null)
        for (int i = 0; i < reservations.length(); i++) {
          JSONObject row = reservations.optJSONObject(i);
          if (row == null)
            continue;
          long a = stamp(row.optString("starts_at"));
          long b = stamp(row.optString("ends_at"));
          if (SlotOccupancy.covers(a, b, start, hourEnd)) {
            String who = row.optString("creator_name");
            reserved = row.optString("note") + (who.isEmpty() ? "" : " · Reservado por " + who);
          }
        }
      boolean held = !reserved.isEmpty();
      String label = !appointment.isEmpty()
          ? SlotOccupancy.hourLine(hour, "Atendimento", appointment)
          : held ? SlotOccupancy.hourLine(hour, "Reserva", reserved)
                 : SlotOccupancy.hourLine(hour, "", "");
      rows.add(new Offer(hour, label, held, !appointment.isEmpty()));
    }
    rows.add(new Offer(-1, "Personalizado", false, false));
    return rows;
  }

  static int[] range(String date, JSONObject agenda, JSONArray spans) {
    long dayStart = at(date).getTimeInMillis();
    long dayEnd = dayStart + 86400000L;
    long[][] periods = periods(date, agenda == null ? new JSONObject() : agenda);
    Integer from = null;
    Integer to = null;
    boolean any = false;
    long firstStart = 0;
    long maxEnd = 0;
    for (long[] row : periods) {
      if (row[0] >= dayEnd || row[1] <= dayStart)
        continue;
      if (!any || row[0] < firstStart)
        firstStart = row[0];
      if (!any || row[1] > maxEnd)
        maxEnd = row[1];
      any = true;
    }
    if (any) {
      from = Math.max(0, (int) Math.floor((firstStart - dayStart) / 3600000d));
      to = Math.min(24, (int) Math.ceil((maxEnd - dayStart) / 3600000d));
    }
    if (spans != null)
      for (int i = 0; i < spans.length(); i++) {
        JSONObject item = spans.optJSONObject(i);
        if (item == null)
          continue;
        long start = stamp(item.optString("starts_at"));
        long end = stamp(item.optString("ends_at"));
        if (start == 0 || end == 0)
          continue;
        long begin = Math.max(dayStart, start);
        long finish = Math.min(dayEnd, end);
        if (finish <= dayStart || begin >= dayEnd)
          continue;
        int first = hourOf(begin);
        int last = Math.min(24, (int) Math.ceil((finish - dayStart) / 3600000d));
        from = from == null ? first : Math.min(from, first);
        to = to == null ? last : Math.max(to, last);
      }
    if (from == null || to == null || to <= from)
      return new int[0];
    int[] hours = new int[to - from];
    for (int i = 0; i < hours.length; i++)
      hours[i] = from + i;
    return hours;
  }

  private static long[][] periods(String date, JSONObject agenda) {
    List<long[]> rows = new ArrayList<>();
    Calendar base = at(date);
    for (int offset = -1; offset <= 1; offset++) {
      Calendar day = (Calendar) base.clone();
      day.add(Calendar.DAY_OF_MONTH, offset);
      int index = (day.get(Calendar.DAY_OF_WEEK) + 5) % 7;
      JSONArray list = agenda.optJSONArray("" + index);
      if (list == null)
        continue;
      for (int i = 0; i < list.length(); i++) {
        JSONObject row = list.optJSONObject(i);
        if (row == null || row.optBoolean("on_call"))
          continue;
        int open = minutes(row.optString("open"));
        int close = minutes(row.optString("close"));
        if (open < 0 || close < 0 || open == close)
          continue;
        long origin = day.getTimeInMillis();
        rows.add(new long[] {origin + open * 60000L, origin + (close < open ? close + 1440 : close) * 60000L});
      }
    }
    Collections.sort(rows, (left, right) -> Long.compare(left[0], right[0]));
    return rows.toArray(new long[0][]);
  }

  private static int minutes(String value) {
    if (value == null || !value.matches("\\d{1,2}:\\d{2}"))
      return -1;
    String[] parts = value.split(":");
    int hour = Integer.parseInt(parts[0]);
    int minute = Integer.parseInt(parts[1]);
    if (hour == 24 && minute == 0)
      return 1440;
    if (hour > 23 || minute > 59)
      return -1;
    return hour * 60 + minute;
  }

  private static Calendar at(String date) {
    String[] parts = date.split("-");
    Calendar calendar = Calendar.getInstance(ZONE);
    calendar.clear();
    calendar.set(Integer.parseInt(parts[0]), Integer.parseInt(parts[1]) - 1, Integer.parseInt(parts[2]), 0, 0, 0);
    calendar.set(Calendar.MILLISECOND, 0);
    return calendar;
  }

  private static long slotStart(String date, int hour) {
    Calendar calendar = at(date);
    calendar.set(Calendar.HOUR_OF_DAY, hour);
    return calendar.getTimeInMillis();
  }

  private static int hourOf(long millis) {
    Calendar calendar = Calendar.getInstance(ZONE);
    calendar.setTimeInMillis(millis);
    return calendar.get(Calendar.HOUR_OF_DAY);
  }

  static long stamp(String value) {
    try {
      String normalized = value.replaceFirst("\\.[0-9]+", "").replace("Z", "+0000")
          .replaceFirst("([+-][0-9]{2}):([0-9]{2})$", "$1$2");
      SimpleDateFormat format = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ssZ", Locale.US);
      return format.parse(normalized).getTime();
    } catch (Exception error) {
      return 0;
    }
  }
}
