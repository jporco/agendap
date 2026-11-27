package br.com.pontocom.agenda;

import java.util.TimeZone;

/** Business dates use the server's Sao Paulo zone, not obsolete device DST.
 * Brazil abolished DST in 2019. Pre-OTA Android tzdata may still invent it.
 * Operational records (2024 onward) are UTC-03; device/record instants are
 * untouched. Historical formatting before abolition keeps the legacy rules.
 */
final class AgendaTime {
  static TimeZone zone() { return zone(System.currentTimeMillis()); }
  static TimeZone zone(long at) {
    return TimeZone.getTimeZone(at >= 1556150400000L ? "GMT-03:00" : "America/Sao_Paulo");
  }
}
