package br.com.pontocom.agenda;

import android.app.PendingIntent;
import android.content.*;
import android.net.Uri;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Locale;
import org.json.JSONObject;

final class NotificationRoutes {
  static String description(JSONObject row){
    JSONObject c=row.optJSONObject("context");String message=row.optString("message");if(c==null)return message;
    if (row.optString("kind").startsWith("vehicle_distance_")) {
      String reason = c.optString("reason");
      if (!reason.isEmpty()) {
        String title = row.optString("kind").equals("vehicle_distance_contact")
            ? "Mensagem da gerência sobre o carro" : message.split(" · ", 3)[0];
        return title + "\n" + reason;
      }
    }
    StringBuilder text=new StringBuilder();String id=c.optString("identifier","");
    if(!id.isEmpty()&&!id.equals("null"))text.append("Atendimento #").append(id);
    String client=c.optString("client_name","");if(!client.isEmpty()&&!client.equals("null")){if(text.length()>0)text.append(" · ");text.append(client);}
    String when=when(c.optString("starts_at"));if(!when.isEmpty()){if(text.length()>0)text.append("\n");text.append("Agendado: ").append(when);}
    String tech=c.optString("technician_name","");if(!tech.isEmpty()&&!tech.equals("null")){if(text.length()>0)text.append(" · ");text.append("Técnico: ").append(tech);}
    String car=c.optString("vehicle_name","");if(!car.isEmpty()&&!car.equals("null")){if(text.length()>0)text.append("\n");text.append(car);String plate=c.optString("plate","");if(!plate.isEmpty())text.append(" · ").append(plate);}
    String prefix="Atendimento #"+id+": ";if(!id.isEmpty()&&message.startsWith(prefix))message=message.substring(prefix.length());
    String summary=c.optString("change_summary","");
    if(!summary.isEmpty()&&!summary.equals("null")&&!message.contains(summary.split("\n",2)[0])){
      if(text.length()>0)text.append("\n");
      text.append(summary.contains("\n")?summary.split("\n",2)[0]:summary);
    }
    if(text.length()>0)text.append("\n");text.append(message);
    String actor=c.optString("actor","");if(!actor.isEmpty()&&!actor.equals("null")&&!actor.equals("Sistema")&&!actor.equals(tech))text.append("\nRegistrado por ").append(actor);
    return text.toString();
  }
  static String title(JSONObject row) {
    switch (row.optString("kind")) {
      case "scheduled": return "Novo atendimento";
      case "cancelled": return "Atendimento cancelado";
      case "completed": return "Atendimento concluído";
      case "rescheduled": return "Horário ou técnico alterado";
      case "traveling": return "Deslocamento iniciado";
      case "working": return "Atendimento iniciado";
      case "paused": return "Atendimento pausado";
      case "updated": {
        String summary = "";
        JSONObject c = row.optJSONObject("context");
        if (c != null) summary = c.optString("change_summary", "").toLowerCase(Locale.ROOT);
        String message = row.optString("message").toLowerCase(Locale.ROOT);
        if (summary.contains("técnico") || message.contains("técnico")) return "Técnico alterado";
        if (summary.contains("início") || summary.contains("término") || message.contains("horário"))
          return "Horário alterado";
        if (summary.contains("endereço") || message.contains("endereço")) return "Endereço alterado";
        if (summary.contains("serviço") || message.contains("serviço")) return "Serviço alterado";
        return "Atendimento atualizado";
      }
      default: return "Agenda atualizada";
    }
  }
  static long stamp(String value) {
    try {return new java.text.SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ssZ",Locale.US).parse(value.replaceFirst("\\.[0-9]+","").replace("Z","+0000").replaceFirst("([+-][0-9]{2}):([0-9]{2})$","$1$2")).getTime();}
    catch(Exception ignored){return 0;}
  }
  static String when(String value) {
    java.text.SimpleDateFormat format=new java.text.SimpleDateFormat("dd/MM HH:mm",new Locale("pt","BR"));
    long at=stamp(value);format.setTimeZone(AgendaTime.zone(at));return at>0?format.format(new java.util.Date(at)):"";
  }
  static String account(Vault vault) {
    try {
      String value = Api.normalize(vault.get("server")) + "|" + new JSONObject(vault.get("user")).getInt("id");
      StringBuilder result = new StringBuilder();
      for (byte b : MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8))) result.append(String.format(Locale.US, "%02x", b & 255));
      return result.toString();
    } catch (Exception ignored) { return ""; }
  }
  static Intent intent(Context context, String kind, int job, String message, String key) {
    String account = account(new Vault(context));
    return new Intent(context, MainActivity.class)
        .setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP)
        .setData(Uri.parse("agenda://notice/" + kind + "/" + Uri.encode(key) + "/" + account))
        .putExtra("notice_kind", kind).putExtra("notice_job", job)
        .putExtra("notice_message", message).putExtra("notice_account", account).putExtra("notice_key",key);
  }
  static PendingIntent open(Context context, String kind, int job, String message, String key) {
    return PendingIntent.getActivity(context, 0, intent(context, kind, job, message, key), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
  }
}
