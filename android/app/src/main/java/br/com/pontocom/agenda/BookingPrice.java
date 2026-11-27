package br.com.pontocom.agenda;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.text.NumberFormat;
import java.util.Locale;
import org.json.JSONObject;

/** Same planned-minute rounding and discount ceiling as core.billing. */
final class BookingPrice {
  static String serviceName(JSONObject service) {
    int code = service.optInt("code");
    return code > 0 ? code + " · " + service.optString("name") : service.optString("name");
  }

  static boolean quota(JSONObject service,int client){
    if(!service.optString("billing_mode").equals("quantity"))return false;
    org.json.JSONArray clients=service.optJSONArray("quota_clients");if(clients!=null)for(int i=0;i<clients.length();i++)if(clients.optInt(i)==client)return true;return false;
  }
  static String label(JSONObject service){
    if(service.optString("billing_mode").equals("quantity"))return "Cota: "+service.optInt("quantity_limit")+" / "+(service.optString("quantity_period").equals("year")?"ano":"mês")+" · excedente "+money(new BigDecimal(service.optString("quantity_excess_price","0")));
    return money(new BigDecimal(service.optString("price","0")))+(service.optString("billing_mode").equals("hourly")?" / hora":" · valor fixo");
  }
  static BigDecimal total(JSONObject service, int minutes, int discountType, String value, String limit) {
    BigDecimal rate = new BigDecimal(service.optString("price","0"));
    BigDecimal gross = rate;
    if(service.optString("billing_mode").equals("hourly")) {
      int interval=Math.max(1,service.optInt("billing_interval",60));
      int billable=Math.max(service.optInt("minimum_minutes",60),minutes-service.optInt("tolerance_minutes",0));
      billable=((billable+interval-1)/interval)*interval;
      gross=rate.multiply(BigDecimal.valueOf(billable)).divide(BigDecimal.valueOf(60),2,RoundingMode.HALF_UP);
    }
    gross=gross.setScale(2,RoundingMode.HALF_UP);
    BigDecimal amount=discountType==0?BigDecimal.ZERO:new BigDecimal(value.trim().isEmpty()?"0":value.replace(',','.'));
    if(discountType==2)amount=gross.multiply(amount).divide(BigDecimal.valueOf(100));
    BigDecimal ceiling=gross.multiply(new BigDecimal(limit)).divide(BigDecimal.valueOf(100));
    if(amount.signum()<0||amount.compareTo(ceiling)>0)throw new IllegalArgumentException("Desconto acima do limite permitido.");
    amount=amount.min(ceiling).min(gross).max(BigDecimal.ZERO).setScale(2,RoundingMode.HALF_UP);
    return gross.subtract(amount);
  }
  static String money(BigDecimal value) { return NumberFormat.getCurrencyInstance(new Locale("pt","BR")).format(value); }
}
