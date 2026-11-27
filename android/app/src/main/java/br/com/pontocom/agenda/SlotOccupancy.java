package br.com.pontocom.agenda;

import java.util.Locale;

/** Labels for a schedule hour already loaded with the day. */
final class SlotOccupancy {
  static boolean covers(long start, long end, long slotStart, long slotEnd) {
    return start < slotEnd && end > slotStart;
  }

  static String hourLine(int hour, String kind, String detail) {
    String time = String.format(Locale.US, "%02d:00", hour);
    if (kind == null || kind.isEmpty())
      return time;
    String line = time + " · " + kind;
    if (detail != null && !detail.isEmpty()) line += " · " + detail;
    return line;
  }
}
