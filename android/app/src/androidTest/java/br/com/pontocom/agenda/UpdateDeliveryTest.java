package br.com.pontocom.agenda;

import android.app.Activity;
import android.content.*;
import android.os.Build;
import androidx.test.platform.app.InstrumentationRegistry;
import java.io.IOException;
import junit.framework.TestCase;
import org.json.JSONObject;

public class UpdateDeliveryTest extends TestCase {
  public void testDownloadAndInstaller() throws Exception {
    android.app.Instrumentation instrumentation = InstrumentationRegistry.getInstrumentation();
    Context context = instrumentation.getTargetContext();
    Vault vault = new Vault(context);
    vault.put("server", "http://10.0.2.2:8021");
    vault.put("api_key", "android-qa-key-only-not-for-production-123456789");
    Api api = new Api(vault);
    JSONObject login = (JSONObject) api.request("POST", "/api/mobile/login/",
        new JSONObject()
            .put("username", "mobileqa")
            .put("password", "QA-only-test-934873!")
            .put("api_key", vault.get("api_key")));
    vault.put("token", login.getString("token"));
    vault.put("user", login.getJSONObject("user").toString());
    vault.put("upgrade-proof", "preserved-v1");
    JSONObject release = (JSONObject) api.request("GET", "/api/mobile/app-version/", null);
    assertTrue(release.getInt("version_code") > AppUpdates.installed(context));
    JSONObject bad = new JSONObject(release.toString()).put("sha256", "invalid");
    try {
      AppUpdates.download(context, api, bad);
      fail("Corrupted download should be rejected");
    } catch (IOException expected) {
    }
    assertTrue(AppUpdates.download(context, api, release).isFile());
    Activity activity = instrumentation.startActivitySync(
        new Intent(context, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
    instrumentation.runOnMainSync(() -> AppUpdates.install(activity));
    instrumentation.waitForIdleSync();
    boolean confirmation=false;long deadline=System.currentTimeMillis()+20000;
    while(System.currentTimeMillis()<deadline){android.view.accessibility.AccessibilityNodeInfo root=instrumentation.getUiAutomation().getRootInActiveWindow();if(root!=null){String pkg=String.valueOf(root.getPackageName());root.recycle();if(pkg.contains("packageinstaller")){confirmation=true;break;}}Thread.sleep(200);}
    assertTrue("Android installation confirmation opened",confirmation);
  }
  public void testUpdatedDataPreserved() throws Exception {
    Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
    assertEquals(8, AppUpdates.installed(context));
    Vault vault = new Vault(context);
    assertEquals("preserved-v1", vault.get("upgrade-proof"));
    assertEquals("http://10.0.2.2:8021", vault.get("server"));
    assertFalse(vault.get("token").isEmpty());
  }
}
