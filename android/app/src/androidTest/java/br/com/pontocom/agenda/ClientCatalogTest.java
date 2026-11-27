package br.com.pontocom.agenda;
import android.content.*;
import android.os.Build;
import androidx.test.platform.app.InstrumentationRegistry;
import org.json.*;
import junit.framework.TestCase;

public class ClientCatalogTest extends TestCase {
 public void testEncryptedOfflineCatalogDeltasAndAccountIsolation() throws Exception {
  assertTrue(Build.HARDWARE.contains("ranchu")||Build.HARDWARE.contains("goldfish"));
  Context c=InstrumentationRegistry.getInstrumentation().getTargetContext();Vault v=new Vault(c);
  v.put("server","http://127.0.0.1:8021");v.put("token","");
  v.put("user","{\"id\":991200,\"capabilities\":{\"mobile_view_clients\":true}}");String scope=NotificationRoutes.account(v);
  JSONArray batch=new JSONArray();
  for(int i=1;i<=1000;i++)batch.put(new JSONObject().put("id",i).put("name","Cliente Catálogo "+i).put("code",""+i)
    .put("data",new JSONObject().put("name","Cliente Catálogo "+i)).put("coordinates",new JSONArray().put(new JSONObject().put("latitude",-31).put("longitude",-54))));
  try(ClientCatalog db=new ClientCatalog(c)){
   db.apply(scope,new JSONObject().put("items",batch).put("cursor","first").put("has_more",false));assertTrue(db.ready());
   long at=System.currentTimeMillis();JSONObject found=db.search("catalogo 999",1);assertEquals(1,found.getInt("total"));
   assertTrue("Consulta local em segundo plano",System.currentTimeMillis()-at<5000);
   assertEquals(-31.,found.getJSONArray("results").getJSONObject(0).getJSONArray("coordinates").getJSONObject(0).getDouble("latitude"));
   try(android.database.Cursor raw=db.getReadableDatabase().rawQuery("SELECT body FROM clients WHERE scope=? LIMIT 1",new String[]{scope})) {assertTrue(raw.moveToFirst());assertFalse(raw.getString(0).contains("Cliente"));}
   db.apply(scope,new JSONObject().put("items",new JSONArray().put(new JSONObject().put("id",999).put("deleted",true))).put("cursor","second").put("has_more",true));
   assertTrue(db.ready());assertEquals(0,db.search("catalogo 999",1).getInt("total"));assertEquals("second",db.cursor());
   v.put("user","{\"id\":991201,\"capabilities\":{\"mobile_view_clients\":true}}");assertFalse(db.ready());assertEquals(0,db.search("",1).getInt("total"));
   v.put("user","{\"id\":991200,\"capabilities\":{\"mobile_view_clients\":false}}");assertFalse(db.ready());
  }
 }
}
