package br.com.pontocom.agenda;

import java.util.Locale;

/** Mirrors server validation so an invalid document is not placed in the durable outbox. */
final class Documents {
  static boolean validForCompletion(String type, String raw, boolean required) {
    return raw.trim().isEmpty() ? !required : valid(type, raw);
  }
  static boolean valid(String type, String raw) {
    String value = raw.replaceAll("[^0-9A-Za-z]", "").toUpperCase(Locale.US);
    if (type.equals("RG"))
      return value.matches("[0-9A-Z]{5,14}");
    if (value.matches("(.)\\1+"))
      return false;
    if (type.equals("CPF")) {
      if (!value.matches("[0-9]{11}"))
        return false;
      for (int n : new int[] {9, 10}) {
        int sum = 0;
        for (int i = 0; i < n; i++) sum += (value.charAt(i) - 48) * (n + 1 - i);
        int check = (sum * 10) % 11;
        if (value.charAt(n) - 48 != (check == 10 ? 0 : check))
          return false;
      }
      return true;
    }
    if (type.equals("CNPJ")) {
      if (!value.matches("[0-9A-Z]{12}[0-9]{2}"))
        return false;
      int[][] weights = {
          {5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2}, {6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2}};
      for (int[] row : weights) {
        int sum = 0;
        for (int i = 0; i < row.length; i++) sum += (value.charAt(i) - 48) * row[i];
        int mod = sum % 11;
        if (value.charAt(row.length) - 48 != (mod < 2 ? 0 : 11 - mod))
          return false;
      }
      return true;
    }
    return false;
  }
}
