package br.com.pontocom.agenda;
import android.app.*;
import android.content.*;
import android.os.Build;
import android.view.accessibility.AccessibilityNodeInfo;
import androidx.test.platform.app.InstrumentationRegistry;
import java.io.*;
import org.json.*;
import junit.framework.TestCase;

public class ClientCatalogIntegrationTest extends TestCase {
 public void testServerDeltaAndOfflineClientMenu() throws Exception {
  assertTrue(Build.HARDWARE.contains("ranchu")||Build.HARDWARE.contains("goldfish"));
  Instrumentation in=InstrumentationRegistry.getInstrumentation();Context c=in.getTargetContext();Vault v=new Vault(c);
  JSONObject f;try(InputStream stream=new FileInputStream(new File(c.getExternalFilesDir(null),"client-catalog-qa.json"))){ByteArrayOutputStream out=new ByteArrayOutputStream();byte[] b=new byte[4096];int n;while((n=stream.read(b))!=-1)out.write(b,0,n);f=new JSONObject(out.toString("UTF-8"));}
  assertEquals("http://127.0.0.1:8021",f.getString("server"));c.stopService(new Intent(c,DispatchService.class));
  v.clearSession();v.put("server",f.getString("server"));v.put("token",f.getString("token"));v.put("user",f.getJSONObject("user").toString());v.put("theme","dark");
  ClientCatalog.sync(c);
  JSONObject client;try(ClientCatalog db=new ClientCatalog(c)){
   assertTrue(db.ready());JSONObject found=db.search("QA Catálogo Integração",1);assertEquals(1,found.getInt("total"));
   client=found.getJSONArray("results").getJSONObject(0);assertEquals(2,client.getJSONArray("service_addresses").length());
   assertTrue(client.getJSONArray("coordinates").getJSONObject(0).getBoolean("located"));
  }
  new Api(v).request("PATCH","/api/clients/"+f.getInt("client")+"/contact/",new JSONObject().put("version",client.getInt("version")).put("changes",new JSONObject().put("phone","5555")));
  ClientCatalog.sync(c);
  try(ClientCatalog db=new ClientCatalog(c)){assertEquals("5555",db.search("QA Catálogo Integração",1).getJSONArray("results").getJSONObject(0).getString("phone"));}
  ManagementActivity activity=(ManagementActivity)in.startActivitySync(new Intent(c,ManagementActivity.class).putExtra("clients_only",true).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
  in.waitForIdleSync();c.stopService(new Intent(c,DispatchService.class));
  // Make the legacy page API unreachable: this query must still use SQLite.
  in.runOnMainSync(()->{activity.api=new Api(v,"http://127.0.0.1:1",f.optString("token"));activity.query="QA Catálogo Integração";activity.load(false);});
  long until=System.currentTimeMillis()+10000;boolean visible=false;
  while(System.currentTimeMillis()<until){AccessibilityNodeInfo root=in.getUiAutomation().getRootInActiveWindow();if(root!=null&&!root.findAccessibilityNodeInfosByText("QA Catálogo Integração").isEmpty()){visible=true;break;}Thread.sleep(50);}
  assertTrue("Cliente exibido com API de consulta indisponível",visible);
  JSONObject detail;try(ClientCatalog db=new ClientCatalog(c)){detail=db.search("QA Catálogo Integração",1).getJSONArray("results").getJSONObject(0);}
  in.runOnMainSync(()->activity.clientDetail(detail));in.waitForIdleSync();
  AccessibilityNodeInfo root=in.getUiAutomation().getRootInActiveWindow();assertFalse(root.findAccessibilityNodeInfosByText("Depósito QA").isEmpty());
  ((NotificationManager)c.getSystemService(Context.NOTIFICATION_SERVICE)).cancelAll();Thread.sleep(600);
  android.graphics.Bitmap image=in.getUiAutomation().takeScreenshot();try(FileOutputStream out=new FileOutputStream(new File(c.getExternalFilesDir(null),"client-catalog-detail.png"))){image.compress(android.graphics.Bitmap.CompressFormat.PNG,100,out);}image.recycle();
  in.runOnMainSync(activity::finish);
 }
}
