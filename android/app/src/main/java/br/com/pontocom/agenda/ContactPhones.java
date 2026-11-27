package br.com.pontocom.agenda;

import com.google.i18n.phonenumbers.PhoneNumberMatch;
import com.google.i18n.phonenumbers.PhoneNumberUtil;
import com.google.i18n.phonenumbers.Phonenumber.PhoneNumber;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** Interpret the contact field without rewriting store data or guessing a DDD. */
final class ContactPhones {
  private static final Pattern EXTENSION = Pattern.compile("(?i)^\\s*(?:ramal|ext\\.?|x)\\s*[:.-]?\\s*([0-9]{1,6})(?![0-9])");
  static final class Number {
    final String label, dial, whatsapp;
    Number(String label, String dial, String whatsapp) {
      this.label=label;this.dial=dial;this.whatsapp=whatsapp;
    }
  }
  static List<Number> parse(String value) {
    LinkedHashMap<String,Number> found=new LinkedHashMap<>();
    if(value==null || value.trim().isEmpty())return new ArrayList<>();
    PhoneNumberUtil util=PhoneNumberUtil.getInstance();
    for(PhoneNumberMatch match:util.findNumbers(value,"BR",PhoneNumberUtil.Leniency.POSSIBLE,100)) {
      PhoneNumber phone=match.number();
      String extension=phone.hasExtension()?phone.getExtension():"";
      Matcher suffix=EXTENSION.matcher(value.substring(match.end()));
      if(extension.isEmpty() && suffix.find())extension=suffix.group(1);
      if(util.isValidNumber(phone)) {
        String dial=util.format(phone,PhoneNumberUtil.PhoneNumberFormat.E164);
        String display=util.format(phone,phone.getCountryCode()==55?PhoneNumberUtil.PhoneNumberFormat.NATIONAL:PhoneNumberUtil.PhoneNumberFormat.INTERNATIONAL);
        PhoneNumberUtil.PhoneNumberType type=util.getNumberType(phone);
        String kind=type==PhoneNumberUtil.PhoneNumberType.MOBILE?"Celular":type==PhoneNumberUtil.PhoneNumberType.FIXED_LINE?"Fixo":"Telefone";
        if(!extension.isEmpty() && !phone.hasExtension())display+=" · ramal "+extension;
        found.put(dial+"x"+extension,new Number(kind+" · "+display,dial,dial.substring(1)));
      } else {
        // A local Brazilian number is dialable, but cannot become a WhatsApp
        // international number without an explicit area code in the source.
        String digits=match.rawString().replaceAll("[^0-9]","");
        if(!match.rawString().contains("+") && digits.matches("(?:[2-5][0-9]{7}|9[0-9]{8})")) {
          String display=digits.substring(0,digits.length()-4)+"-"+digits.substring(digits.length()-4);
          found.put(digits,new Number("Telefone sem DDD · "+display,digits,""));
        }
      }
    }
    return new ArrayList<>(found.values());
  }
}
