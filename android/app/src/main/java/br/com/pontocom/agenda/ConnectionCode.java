package br.com.pontocom.agenda;

import android.util.Base64;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import org.json.JSONObject;

final class ConnectionCode {
  private static final String PREFIX = "AGENDA1:";

  static JSONObject decode(String value) throws Exception {
    String code = value.trim();
    if (!code.startsWith(PREFIX) || code.length() > 8192)
      throw new IOException("Código de conexão inválido.");
    try {
      byte[] bytes = Base64.decode(code.substring(PREFIX.length()), Base64.NO_WRAP);
      JSONObject config = new JSONObject(new String(bytes, StandardCharsets.UTF_8));
      String server = Api.normalize(config.getString("server"));
      String key = config.getString("key").trim();
      if (key.length() < 32 || key.length() > 1024)
        throw new IOException("Chave de acesso inválida.");
      return new JSONObject().put("server", server).put("key", key);
    } catch (Exception invalid) {
      throw new IOException("Código de conexão inválido. Confira o código recebido.");
    }
  }
}
