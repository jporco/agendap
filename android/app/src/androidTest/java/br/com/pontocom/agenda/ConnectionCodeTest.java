package br.com.pontocom.agenda;

import android.util.Base64;
import java.nio.charset.StandardCharsets;
import junit.framework.TestCase;
import org.json.JSONObject;

public class ConnectionCodeTest extends TestCase {
  private String encode(String server, String key) throws Exception {
    JSONObject data = new JSONObject().put("server", server).put("key", key);
    return "AGENDA1:" + Base64.encodeToString(
        data.toString().getBytes(StandardCharsets.UTF_8), Base64.NO_WRAP);
  }

  public void testImportAndNormalize() throws Exception {
    String key = "chave-ficticia-01234567890123456789";
    JSONObject connection = ConnectionCode.decode(" " + encode("https://agenda.example/", key) + " ");
    assertEquals("https://agenda.example", connection.getString("server"));
    assertEquals(key, connection.getString("key"));
  }

  public void testRejectMalformedAndUnsafeCodes() throws Exception {
    for (String code : new String[] {"quebrado", "AGENDA1:%%%",
        encode("https://agenda.example", "curta"),
        encode("http://agenda.example", "chave-ficticia-01234567890123456789")}) {
      try {
        ConnectionCode.decode(code);
        fail("Aceitou código inválido.");
      } catch (java.io.IOException expected) {}
    }
  }
}
