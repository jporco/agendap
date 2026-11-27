package br.com.pontocom.agenda;

import android.content.*;
import android.view.*;
import android.widget.*;
import org.json.*;

/** Actual native header; synthetic custody, isolated QA, offline projection. */
public class HeaderFleet110Test extends Notice106Test {
  public void testFirstFleetSnapshotLoadsBeforeEverOpeningFleetPanel() throws Exception {
    String key=FleetActivity.cacheKey(v),queue=FleetOffline.key(v),before=v.get(key),oldQueue=v.get(queue);
    try {v.put(key,"");v.put(queue,"[]");FleetOffline.flush(c);assertTrue(new JSONObject(v.get(key)).has("vehicles"));}
    finally {v.put(key,before);v.put(queue,oldQueue);}
  }
  public void testHeaderTracksCurrentVehicleOfflinePickupAndReturnWithoutRedrawingAgenda() throws Exception {
    JSONObject sync=(JSONObject)api.request("GET","/api/mobile/sync/",null);
    v.put("cache",sync.toString());
    main=(MainActivity)instrument.startActivitySync(new Intent(c,MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
    Thread.sleep(1200);c.stopService(new Intent(c,DispatchService.class));
    shell("svc wifi disable");shell("svc data disable");v.put("server_online","false");
    String key=FleetActivity.cacheKey(v),queue=FleetOffline.key(v),before=v.get(key),oldQueue=v.get(queue),oldUser=v.get("user");
    try {
      v.put(queue,"[]");
      JSONObject car=new JSONObject().put("id",9911042).put("name","Montana QA").put("plate","QADEL42").put("active",true).put("state","available");
      JSONObject state=new JSONObject().put("vehicles",new JSONArray().put(car)).put("own",new JSONObject().put("vehicle",9911042).put("vehicle_name","Montana QA").put("plate","QADEL42"));
      v.put(key,state.toString());
      JSONObject visibleUser=new JSONObject(oldUser);visibleUser.getJSONObject("capabilities").put("view_team",true).put("mobile_view_clients",true);v.put("user",visibleUser.toString());
      instrument.runOnMainSync(()->{try{java.lang.reflect.Field user=MainActivity.class.getDeclaredField("user");user.setAccessible(true);user.set(main,visibleUser);java.lang.reflect.Field listed=MainActivity.class.getDeclaredField("listVisible");listed.setAccessible(true);listed.set(main,false);main.showList(false);}catch(Exception error){throw new RuntimeException(error);}});
      instrument.runOnMainSync(()->{main.refreshIdentityVehicle();View label=described(main.getWindow().getDecorView(),"Veículo atual: Montana QA · QADEL42");assertNotNull(label);assertEquals(View.VISIBLE,label.getVisibility());});
      instrument.waitForIdleSync();Thread.sleep(300);
      instrument.runOnMainSync(()->{View label=described(main.getWindow().getDecorView(),"Veículo atual: Montana QA · QADEL42");assertTrue(label.getHeight()>0);assertTrue(label.isShown());LinearLayout row=(LinearLayout)label.getParent();assertEquals(LinearLayout.HORIZONTAL,row.getOrientation());assertTrue(row.getChildAt(0).getRight()<=label.getLeft());});
      screenshot("header-fleet-110.png");
      state.put("own",JSONObject.NULL);v.put(key,state.toString());
      JSONObject entry=new JSONObject().put("id","00000000-0000-4000-8000-000000000042").put("record",new JSONObject().put("occurred_at",Gps.iso(System.currentTimeMillis())).put("operation",new JSONObject().put("vehicle",9911042).put("action","pickup").put("odometer",100)));
      v.put(queue,new JSONArray().put(entry).toString());
      instrument.runOnMainSync(()->{main.refreshIdentityVehicle();View label=described(main.getWindow().getDecorView(),"Veículo atual: Montana QA · QADEL42 · offline");assertNotNull(label);assertEquals(View.VISIBLE,label.getVisibility());});
      instrument.waitForIdleSync();Thread.sleep(300);screenshot("header-fleet-offline-110.png");
      v.put(queue,"[]");
      instrument.runOnMainSync(()->{main.refreshIdentityVehicle();try{java.lang.reflect.Field field=MainActivity.class.getDeclaredField("identityVehicle");field.setAccessible(true);assertEquals(View.GONE,((View)field.get(main)).getVisibility());}catch(Exception error){throw new RuntimeException(error);}});
    } finally {v.put(key,before);v.put(queue,oldQueue);v.put("user",oldUser);}
  }
}
