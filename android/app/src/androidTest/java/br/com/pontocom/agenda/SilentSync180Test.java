package br.com.pontocom.agenda;
import android.content.*;
import android.app.*;
import android.view.*;
import androidx.test.platform.app.InstrumentationRegistry;
import junit.framework.TestCase;
import org.json.*;

/** Runs after Offline170 A/B/C with the QA server available. Never touches a physical device. */
public class SilentSync180Test extends TestCase {
  int countButton(View view,String label){
    int count=view instanceof android.widget.Button&&(label.contentEquals(((android.widget.Button)view).getText())||label.contentEquals(view.getContentDescription()==null?"":view.getContentDescription()))?1:0;
    if(view instanceof ViewGroup){ViewGroup group=(ViewGroup)view;for(int i=0;i<group.getChildCount();i++)count+=countButton(group.getChildAt(i),label);}
    return count;
  }
  public void testConnectionErrorsRemainSeparateFromValidation(){
    assertTrue(OfflineSync.connectionError(new java.net.SocketException("Connection reset")));
    assertTrue(OfflineSync.connectionError(new java.io.EOFException()));
    assertTrue(OfflineSync.connectionError(new Api.Failure(503,"Unavailable")));
    assertFalse(OfflineSync.connectionError(new Api.Failure(400,"Campo obrigatório")));
    assertFalse(OfflineSync.connectionError(new java.io.IOException("Sem espaço local")));
  }
  android.view.accessibility.AccessibilityNodeInfo root(Instrumentation instrument){
    long until=android.os.SystemClock.uptimeMillis()+5000;
    while(android.os.SystemClock.uptimeMillis()<until){
      android.view.accessibility.AccessibilityNodeInfo root=instrument.getUiAutomation().getRootInActiveWindow();
      if(root!=null)return root;android.os.SystemClock.sleep(50);
    }
    fail("UI did not become available");return null;
  }
  public void testNavigationOfflineStatusAndSilentInstructionRefresh() throws Exception {
    Instrumentation instrument=InstrumentationRegistry.getInstrumentation();
    Context c=instrument.getTargetContext();Vault v=new Vault(c);Api api=new Api(v);
    c.stopService(new Intent(c,DispatchService.class));
    JSONObject auth=(JSONObject)api.request("POST","/api/mobile/login/",new JSONObject().put("username","mobileqa").put("password","QA-only-test-934873!").put("api_key","android-qa-key-only-not-for-production-123456789"));
    v.put("token",auth.getString("token"));v.put("user",auth.getJSONObject("user").toString());OfflineSync.pull(c);
    MainActivity activity=(MainActivity)instrument.startActivitySync(new Intent(c,MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
    try{
      c.stopService(new Intent(c,DispatchService.class));
      // Wait for startup communication to settle before simulating unavailable status.
      long deadline=android.os.SystemClock.uptimeMillis()+10000;
      while(OfflineSync.running&&android.os.SystemClock.uptimeMillis()<deadline)android.os.SystemClock.sleep(100);
      v.put("server_online","false");v.put("sync_error","Conexão indisponível");v.put("sync_waiting","true");
      JSONArray jobs=OfflineStore.get(c).jobs();assertTrue(jobs.length()>0);
      JSONObject selected=jobs.getJSONObject(0);
      instrument.runOnMainSync(()->{
        activity.showList(false);
        assertEquals(0,countButton(activity.getWindow().getDecorView(),"Atualizar agenda"));
        assertEquals(1,countSyncIcon(activity.getWindow().getDecorView()));
        assertEquals(0,countButton(activity.getWindow().getDecorView(),"⟳"));
      });
      instrument.runOnMainSync(()->{activity.showList(false);activity.changeListDay(-1);activity.changeListDay(1);activity.detail(selected);activity.updateSyncStatus();});
      instrument.waitForIdleSync();
      android.view.accessibility.AccessibilityNodeInfo root=root(instrument);
      assertTrue(root.findAccessibilityNodeInfosByText("Sincronizar agora?").isEmpty());
      assertTrue(root.findAccessibilityNodeInfosByText("Confira os dados").isEmpty());
      assertFalse(root.findAccessibilityNodeInfosByText("Servidor indisponível").isEmpty());root.recycle();
      JSONObject updated=new JSONObject(selected.toString()).put("description","Instruções novas recebidas em segundo plano");
      v.put("instruction_revisions","{}");
      OfflineStore.get(c).saveRemote(updated);
      instrument.runOnMainSync(()->activity.refreshInstructions());instrument.waitForIdleSync();
      root=root(instrument);
      assertFalse(root.findAccessibilityNodeInfosByText("Instruções novas recebidas em segundo plano").isEmpty());root.recycle();
      v.put("sync_error","");v.put("server_online","true");
    }finally{instrument.runOnMainSync(activity::finish);c.stopService(new Intent(c,DispatchService.class));}
  }
  int countSyncIcon(View view){int n=view instanceof android.widget.ImageButton&&"Sincronizar agenda".contentEquals(view.getContentDescription())?1:0;if(view instanceof ViewGroup){ViewGroup g=(ViewGroup)view;for(int i=0;i<g.getChildCount();i++)n+=countSyncIcon(g.getChildAt(i));}return n;}
}
