package br.com.pontocom.agenda;

import android.content.Context;
import android.content.Intent;
import androidx.test.platform.app.InstrumentationRegistry;
import junit.framework.TestCase;
import org.json.JSONObject;
import java.io.IOException;

/** Isolated encrypted offline fixture, never a production account/device. */
public class ParallelExecution111Test extends TestCase {
  public void testParallelTravelWorkingPermissionsAndPauseResumeWithoutDroppingRecords() throws Exception {
    assertTrue(android.os.Build.HARDWARE.contains("ranchu") || android.os.Build.HARDWARE.contains("goldfish"));
    Context c = InstrumentationRegistry.getInstrumentation().getTargetContext();
    c.stopService(new Intent(c, DispatchService.class));
    Vault v = new Vault(c);
    String[] keys = {"server", "user", "token", "offline-cache-scope", "offline-manifest", "offline-policy"};
    String[] before = new String[keys.length]; for(int i=0;i<keys.length;i++) before[i] = v.get(keys[i]);
    int a = 91831101, b = 91831102, d = 91831103;
    OfflineStore store = OfflineStore.get(c);
    try {
      assertEquals("Fixture must not consume an existing queue", 0, store.pending());
      v.put("server", "http://127.0.0.1:8021"); v.put("token", "");
      JSONObject caps = new JSONObject().put("multiple_traveling", true).put("multiple_working", true);
      JSONObject user = new JSONObject().put("id", 91831100).put("capabilities", caps); v.put("user", user.toString());
      for(int id:new int[]{a,b,d}) store.saveRemote(new JSONObject().put("id",id).put("version",1).put("technician",91831100).put("status","scheduled").put("offline_ticket","QA-only-parallel-"+id));
      store.enqueue(store.job(a), "transition", new JSONObject().put("status","traveling"), null);
      store.enqueue(store.job(b), "transition", new JSONObject().put("status","traveling"), null);
      assertEquals("traveling", store.job(a).getString("status")); assertEquals("traveling", store.job(b).getString("status"));
      caps.put("multiple_traveling", false); v.put("user",user.toString());
      try { store.enqueue(store.job(d), "transition", new JSONObject().put("status","traveling"), null); fail("Travel limit ignored"); } catch(IOException expected) {}
      store.enqueue(store.job(a), "transition", new JSONObject().put("status","working"), null);
      store.enqueue(store.job(b), "transition", new JSONObject().put("status","working"), null);
      assertEquals("working", store.job(a).getString("status")); assertEquals("working", store.job(b).getString("status"));
      caps.put("multiple_working", false); v.put("user",user.toString());
      try { store.enqueue(store.job(d), "transition", new JSONObject().put("status","working"), null); fail("Work limit ignored"); } catch(IOException expected) {}
      store.enqueue(store.job(a), "transition", new JSONObject().put("status","paused"), null);
      store.enqueue(store.job(a), "transition", new JSONObject().put("status","working"), null);
      assertEquals(6, store.pending());
      assertEquals("scheduled", store.job(d).getString("status"));
    } finally {
      for(String op:store.batch()) store.acknowledge(op);
      for(int id:new int[]{a,b,d}) store.getWritableDatabase().delete("jobs","id=?",new String[]{""+id});
      for(int i=0;i<keys.length;i++) v.put(keys[i],before[i]);
    }
  }
}
