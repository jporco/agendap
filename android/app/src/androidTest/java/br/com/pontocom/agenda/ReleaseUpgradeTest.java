package br.com.pontocom.agenda;

import android.content.Context;
import android.content.Intent;
import androidx.test.platform.app.InstrumentationRegistry;
import junit.framework.TestCase;
import org.json.JSONObject;

/** Original-signer release upgrade, exclusively on a disposable emulator. */
public class ReleaseUpgradeTest extends TestCase {
  static final int JOB = 91829941;
  Context context;
  Vault vault;
  protected void setUp() throws Exception {
    assertTrue(android.os.Build.HARDWARE.contains("ranchu") || android.os.Build.HARDWARE.contains("goldfish"));
    context = InstrumentationRegistry.getInstrumentation().getTargetContext();
    assertEquals("br.com.pontocom.agenda", context.getPackageName());
    context.stopService(new Intent(context, DispatchService.class));
    vault = new Vault(context);
  }
  public void testPreparePreviousRelease() throws Exception {
    assertEquals(Integer.parseInt(InstrumentationRegistry.getArguments().getString("previousCode", "42")), AppUpdates.installed(context));
    vault.put("server", "http://127.0.0.1:8021");
    vault.put("user", "{\"id\":91829941,\"username\":\"release-upgrade-qa\"}");
    vault.put("token", "QA-only-upgrade-preservation-marker");
    vault.put("qa-release-marker", "preserve-private-data-1.10.9-to-1.10.10");
    vault.put(FleetActivity.cacheKey(vault), "{\"own\":{\"vehicle\":9911042,\"vehicle_name\":\"Montana atualização QA\",\"plate\":\"QAUPD42\"},\"vehicles\":[]}");
    String account=NotificationRoutes.account(vault);
    vault.put("messages-cache-"+account,"[{\"id\":\"91829941-0000-4000-8000-000000000001\",\"sender\":1,\"subject\":\"Aviso preservado offline\",\"state\":\"active\"}]");
    vault.put("messages-unread-"+account,"");
    vault.put("messages-outbox-"+account,"[{\"id\":\"91829941-0000-4000-8000-000000000002\",\"body\":\"Mensagem offline preservada\"}]");
    vault.draft(JOB, "{\"resolution\":\"Rascunho QA preservado\",\"signature\":\"QA-signature-marker\"}");
    OfflineStore.get(context).saveRemote(new JSONObject().put("id", JOB).put("version", 1).put("status", "scheduled").put("client_name", "Cliente sintético de atualização"));
  }
  public void testUpdatedReleasePreservesEncryptedState() throws Exception {
    assertEquals(Integer.parseInt(InstrumentationRegistry.getArguments().getString("nextCode", "43")), AppUpdates.installed(context));
    assertEquals("Ponto Com Agenda", context.getApplicationInfo().loadLabel(context.getPackageManager()).toString());
    assertEquals("preserve-private-data-1.10.9-to-1.10.10", vault.get("qa-release-marker"));
    assertEquals("QA-only-upgrade-preservation-marker", vault.get("token"));
    assertEquals("http://127.0.0.1:8021", vault.get("server"));
    assertEquals("Montana atualização QA", new JSONObject(vault.get(FleetActivity.cacheKey(vault))).getJSONObject("own").getString("vehicle_name"));
    assertTrue(vault.draft(JOB).contains("QA-signature-marker"));
    assertEquals(1,TeamMessages.unreadCount(vault));
    assertTrue(vault.get("messages-outbox-"+NotificationRoutes.account(vault)).contains("Mensagem offline preservada"));
    assertEquals("Cliente sintético de atualização", OfflineStore.get(context).job(JOB).getString("client_name"));
    vault.put("token", "");
  }
}
