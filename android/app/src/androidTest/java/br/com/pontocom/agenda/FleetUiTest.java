package br.com.pontocom.agenda;

import android.app.*;
import android.content.*;
import android.graphics.Bitmap;
import android.view.*;
import android.widget.*;
import androidx.test.platform.app.InstrumentationRegistry;
import java.io.*;
import java.util.*;
import junit.framework.TestCase;
import org.json.*;

public class FleetUiTest extends TestCase {
  android.app.Instrumentation instrument;
  MainActivity activity;
  Vault vault;
  Api api;
  JSONObject auth(String name,String password) throws Exception {
    JSONObject result=(JSONObject)api.request("POST","/api/mobile/login/",new JSONObject().put("username",name).put("password",password).put("api_key",vault.get("api_key")));
    vault.put("token",result.getString("token"));vault.put("user",result.getJSONObject("user").toString());return result;
  }
  void waitNetwork() throws Exception {
    java.lang.reflect.Field busy=MainActivity.class.getDeclaredField("busy");busy.setAccessible(true);
    long end=System.currentTimeMillis()+15000;
    while(busy.getBoolean(activity)&&System.currentTimeMillis()<end)Thread.sleep(50);
    instrument.waitForIdleSync();Thread.sleep(300);assertFalse(busy.getBoolean(activity));
  }
  void buttons(View v,List<Button> found){if(v instanceof Button)found.add((Button)v);if(v instanceof ViewGroup)for(int i=0;i<((ViewGroup)v).getChildCount();i++)buttons(((ViewGroup)v).getChildAt(i),found);}
  public void testOccupiedVehicleRequestCardAndRelease() throws Exception {
    instrument=InstrumentationRegistry.getInstrumentation();Context context=instrument.getTargetContext();vault=new Vault(context);
    vault.put("server","http://10.0.2.2:8021");vault.put("api_key","android-qa-key-only-not-for-production-123456789");api=new Api(vault);
    JSONObject holderAuth=auth("mobileqa","QA-only-test-934873!");
    int client=((JSONObject)api.request("POST","/api/clients/search/",new JSONObject().put("q","Android QA"))).getJSONArray("results").getJSONObject(0).getInt("id");
    int service=((JSONArray)api.request("GET","/api/services/",null)).getJSONObject(0).getInt("id");
    JSONArray cars=(JSONArray)api.request("GET","/api/vehicles/",null);int car=0;
    for(int i=0;i<cars.length();i++)if(cars.getJSONObject(i).getString("plate").equals("QATEST1"))car=cars.getJSONObject(i).getInt("id");
    assertTrue(car>0);
    long start=(System.currentTimeMillis()+320L*86400000)/60000*60000;
    JSONObject booked=(JSONObject)api.request("POST","/api/appointments/",new JSONObject().put("client",client).put("service",service).put("technician",holderAuth.getJSONObject("user").getInt("id")).put("vehicle",car).put("starts_at",Gps.iso(start)).put("ends_at",Gps.iso(start+3600000)).put("description","Frota QA entrega"));
    JSONObject point=new JSONObject().put("latitude",-31.3).put("longitude",-54.1).put("accuracy",10).put("captured_at",Gps.iso(System.currentTimeMillis()));
    JSONObject holder=(JSONObject)api.request("POST","/api/appointments/"+booked.getInt("id")+"/transition/",new JSONObject().put("version",booked.getInt("version")).put("status","traveling").put("location",point));
    JSONObject requesterAuth=auth("mobileqafleet","QA-only-fleet-934873!");
    JSONObject requester=(JSONObject)api.request("POST","/api/appointments/",new JSONObject().put("client",client).put("service",service).put("technician",requesterAuth.getJSONObject("user").getInt("id")).put("starts_at",Gps.iso(start+7200000)).put("ends_at",Gps.iso(start+10800000)).put("description","Frota QA próximo técnico"));
    JSONArray options=(JSONArray)api.request("GET","/api/mobile/appointments/"+requester.getInt("id")+"/vehicles/?details=1",null);
    JSONObject occupied=null;for(int i=0;i<options.length();i++)if(options.getJSONObject(i).getInt("id")==car)occupied=options.getJSONObject(i);
    assertNotNull(occupied);assertFalse(occupied.getBoolean("available"));assertEquals("Android QA",occupied.getString("busy_by"));
    JSONObject request=(JSONObject)api.request("POST","/api/mobile/appointments/"+requester.getInt("id")+"/vehicle-request/",new JSONObject().put("vehicle",car).put("version",requester.getInt("version")));
    auth("mobileqa","QA-only-test-934873!");
    JSONObject sync=(JSONObject)api.request("GET","/api/mobile/sync/",null);vault.put("cache",sync.toString());
    assertEquals(1,sync.getJSONArray("vehicle_requests").length());
    assertTrue(sync.getJSONArray("vehicle_requests").getJSONObject(0).getBoolean("received"));
    activity=(MainActivity)instrument.startActivitySync(new Intent(context,MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));waitNetwork();
    context.stopService(new Intent(context,DispatchService.class));
    instrument.runOnMainSync(()->{
      List<Button> found=new ArrayList<>();buttons(activity.findViewById(android.R.id.content),found);
      boolean visible=false;
      for(Button b:found)if(b.getText().toString().contains("Técnico Frota QA precisa do carro")){
        assertTrue(b.getText().toString().contains("QATEST1"));assertTrue(b.getText().toString().contains("Android QA"));assertNotNull(b.getBackground());visible=true;
      }
      assertTrue("Card de entrega visível com técnico, cliente e carro",visible);
    });
    Bitmap bitmap=instrument.getUiAutomation().takeScreenshot();try(FileOutputStream out=new FileOutputStream(new File(activity.getExternalFilesDir(null),"fleet-card.png"))){bitmap.compress(Bitmap.CompressFormat.PNG,100,out);}finally{bitmap.recycle();}
    JSONObject ack=(JSONObject)api.request("POST","/api/mobile/vehicle-requests/"+request.getInt("id")+"/",new JSONObject().put("action","acknowledge"));assertEquals("acknowledged",ack.getString("status"));
    point.put("captured_at",Gps.iso(System.currentTimeMillis()));
    api.request("POST","/api/mobile/appointments/"+holder.getInt("id")+"/vehicle-release/",new JSONObject().put("version",holder.getInt("version")).put("location",point));
    JSONObject updated=(JSONObject)api.request("GET","/api/appointments/"+holder.getInt("id")+"/",null);
    assertTrue(updated.isNull("vehicle"));assertEquals(1,updated.getJSONArray("vehicle_history").length());assertEquals("traveling",updated.getString("status"));
    auth("mobileqafleet","QA-only-fleet-934873!");
    JSONObject ready=(JSONObject)api.request("GET","/api/mobile/sync/",null);assertEquals("ready",ready.getJSONArray("vehicle_requests").getJSONObject(0).getString("status"));
    point.put("captured_at",Gps.iso(System.currentTimeMillis()));
    JSONObject claimed=(JSONObject)api.request("POST","/api/appointments/"+requester.getInt("id")+"/transition/",new JSONObject().put("version",requester.getInt("version")).put("status","traveling").put("vehicle",car).put("location",point));assertEquals(car,claimed.getInt("vehicle"));
    assertEquals(0,((JSONObject)api.request("GET","/api/mobile/sync/",null)).getJSONArray("vehicle_requests").length());
    instrument.runOnMainSync(activity::finish);context.stopService(new Intent(context,DispatchService.class));
  }
}
