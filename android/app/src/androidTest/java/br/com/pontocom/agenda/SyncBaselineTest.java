package br.com.pontocom.agenda;

import android.content.*;
import androidx.test.platform.app.InstrumentationRegistry;
import junit.framework.TestCase;
import org.json.*;
import java.io.IOException;

/** Emulator-only synthetic account; no production API or credentials. */
public class SyncBaselineTest extends TestCase {
  public void testRefreshedSnapshotClearsOnlyAcknowledgedTailAndPreservesPendingWork() throws Exception {
    assertTrue(android.os.Build.HARDWARE.contains("ranchu") || android.os.Build.HARDWARE.contains("goldfish"));
    Context c=InstrumentationRegistry.getInstrumentation().getTargetContext();
    c.stopService(new Intent(c,DispatchService.class));
    Vault v=new Vault(c);
    String[] keys={"server","user","token","offline-manifest","offline-policy","offline-cache-scope","offline-epoch-"};
    String[] before=new String[keys.length];for(int i=0;i<keys.length;i++)before[i]=v.get(keys[i]);
    OfflineStore store=OfflineStore.get(c);int id=91829915;
    try {
      v.put("token","");v.put("server","http://127.0.0.1:8021");v.put("user","{\"id\":91829915}");
      JSONObject original=new JSONObject().put("id",id).put("version",1).put("status","scheduled").put("offline_ticket","QA-signed-baseline-1");
      assertFalse(OfflineStore.canAddPhoto(original));
      assertFalse(OfflineStore.canAddPhoto(new JSONObject(original.toString()).put("status","traveling")));
      store.saveRemote(original);
      try { store.enqueue(original,"photo",new JSONObject(),new byte[]{1});fail("Photo accepted before start"); } catch(IOException expected) {}
      assertEquals(0,store.pending());
      JSONObject active=store.enqueue(original,"transition",new JSONObject().put("status","working"),null);
      assertTrue(OfflineStore.canAddPhoto(active));
      String first=store.batch().get(0);store.acknowledge(first);
      JSONObject fresh=new JSONObject(original.toString()).put("version",3).put("offline_ticket","QA-signed-baseline-3");
      JSONObject snapshot=new JSONObject().put("epoch",1).put("manifest",new JSONObject().put(""+id,"qa-rev-3"))
          .put("appointments",new JSONArray().put(fresh)).put("user",new JSONObject().put("id",id)).put("policy",new JSONObject());
      store.mergeChanges(snapshot);
      store.enqueue(store.job(id),"transition",new JSONObject().put("status","working"),null);
      String second=store.batch().get(0);JSONObject op=store.operation(second,false);
      assertTrue("Old acknowledgement must not downgrade fresh baseline",op.isNull("previous_id"));
      assertEquals("QA-signed-baseline-3",op.getString("ticket"));
      store.mergeChanges(snapshot);
      assertEquals("working",store.job(id).getString("status"));
      store.enqueue(store.job(id),"transition",new JSONObject().put("status","paused"),null);
      String third=store.batch().get(1);
      assertEquals("Unconfirmed chain must remain intact",second,store.operation(third,false).getString("previous_id"));
      assertTrue(OfflineStore.canAddPhoto(store.job(id)));
      assertFalse(OfflineStore.canAddPhoto(new JSONObject(active.toString()).put("status","completed")));
      assertFalse(OfflineStore.canAddPhoto(new JSONObject(active.toString()).put("status","cancelled")));
      assertNotNull("Pending operation preserved",store.operation(second,false));
    } finally {
      for(String op:store.batch())store.acknowledge(op);
      store.getWritableDatabase().delete("jobs","id=?",new String[]{""+id});
      for(int i=0;i<keys.length;i++)v.put(keys[i],before[i]);
    }
  }
}
