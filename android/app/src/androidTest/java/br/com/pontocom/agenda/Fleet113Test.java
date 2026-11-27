package br.com.pontocom.agenda;
import android.app.*;
import android.content.*;
import android.widget.*;
import org.json.*;
import java.io.*;
import java.util.*;

/** Isolated emulator scenarios; no real vehicle identifiers or operational writes. */
public class Fleet113Test extends Profile112Test {
  FleetActivity fleet;
  public void testMandatoryReadingStartsEmptyAndSurvivesDraftResume()throws Exception {
    login("tech");JSONObject user=new JSONObject(vault.get("user"));user.getJSONObject("capabilities").put("fleet_view",true).put("fleet_use",true);vault.put("user",user.toString());
    fleet=(FleetActivity)in.startActivitySync(new Intent(c,FleetActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
    long end=System.currentTimeMillis()+10000;while(fleet.busy&&System.currentTimeMillis()<end)Thread.sleep(50);in.waitForIdleSync();
    JSONObject car=new JSONObject().put("id",999801).put("name","Carro QA obrigatório").put("plate","QA113").put("version",1).put("odometer",12345).put("check_required",true);
    String key="fleet-draft-"+FleetActivity.scope(vault)+"-999801-pickup";vault.put(key,"");
    in.runOnMainSync(()->{fleet.state=new JSONObject();FleetActivity.put(fleet.state,"items",FleetActivity.legacyItems());fleet.openForm(car,"pickup");});
    EditText reading=(EditText)described(fleet.getWindow().getDecorView(),"Quilometragem (obrigatória)");assertNotNull(reading);assertEquals("",reading.getText().toString());assertTrue(reading.getHint().toString().contains("12345"));
    String before=vault.get(FleetOffline.key(vault));fleet.form.put("fuel","half");
    try{FleetOffline.enqueue(c,fleet.form);fail("Required blank reading was accepted");}catch(IOException expected){assertTrue(expected.getMessage().contains("quilometragem"));}
    assertEquals(before,vault.get(FleetOffline.key(vault)));
    final String file = "fleet-" + UUID.randomUUID() + "-left.jpg";
    android.graphics.Bitmap cameraPhoto = android.graphics.Bitmap.createBitmap(
        400, 300, android.graphics.Bitmap.Config.ARGB_8888);
    try (FileOutputStream out = new FileOutputStream(new File(fleet.getFilesDir(), file))) {
      assertTrue(cameraPhoto.compress(android.graphics.Bitmap.CompressFormat.JPEG, 90, out));
    } finally {
      cameraPhoto.recycle();
    }
    in.runOnMainSync(() -> {
      FleetActivity.put(fleet.form, "camera_file", file);
      FleetActivity.put(fleet.form, "camera_position", "left");
      fleet.onActivityResult(51, Activity.RESULT_OK, null);
    });
    end = System.currentTimeMillis() + 10000;
    while (fleet.busy && System.currentTimeMillis() < end) Thread.sleep(50);
    in.waitForIdleSync();
    assertEquals(file, fleet.form.getJSONObject("files").getString("left"));
    assertFalse(fleet.form.has("camera_file"));
    assertTrue(new File(fleet.getFilesDir(), file).length() > 0);
    screenshot("fleet-113-required.png");
    in.runOnMainSync(()->reading.setText("12345"));in.runOnMainSync(()->fleet.openForm(car,"pickup"));
    assertEquals("12345",((EditText)described(fleet.getWindow().getDecorView(),"Quilometragem (obrigatória)")).getText().toString());vault.put(key,"");
  }
  public void testOptionalOfflineReadingIsUnknownAndDoesNotFabricateZero()throws Exception {
    login("tech");String key=FleetOffline.key(vault),before=vault.get(key);
    try {
      vault.put(key,"");JSONObject draft=new JSONObject().put("request_id",UUID.randomUUID().toString()).put("vehicle",999802).put("version",1).put("action","pickup").put("odometer","").put("fuel","half").put("required",false).put("observed",new JSONObject().put("odometer",12345));
      JSONObject queued=FleetOffline.enqueue(c,draft);assertTrue(queued.getJSONObject("record").getJSONObject("operation").isNull("odometer"));assertEquals(1,FleetOffline.queue(vault).length());assertEquals(12345,queued.getJSONObject("record").getJSONObject("observed").getInt("odometer"));
      draft.put("request_id",UUID.randomUUID().toString()).put("required",true);
      try{FleetOffline.enqueue(c,draft);fail("Mandatory checklist bypassed offline");}catch(IOException expected){}
      assertEquals(1,FleetOffline.queue(vault).length());
    }finally{vault.put(key,before);}
  }
  public void testPolicyAndReadingRulesDoNotRepeatChecklistOnEveryJob()throws Exception {
    JSONObject policy=new JSONObject().put("checklist_required",true).put("transfer_checklist_required",false).put("pass_checklist_required",false),state=new JSONObject().put("checklist_policy",policy);
    JSONObject car=new JSONObject().put("last_check_day",FleetRules.day(System.currentTimeMillis())).put("check_required",false);
    assertFalse(FleetRules.required(state,car));car.put("last_check_day","2000-01-01");assertTrue(FleetRules.required(state,car));
    policy.put("checklist_required",false).put("transfer_checklist_required",true).put("pass_checklist_required",false);car.put("other_holder_at",Gps.iso(System.currentTimeMillis())).put("user_check_at",Gps.iso(System.currentTimeMillis()-60000));assertTrue(FleetRules.required(state,car));
    String same=Gps.iso(System.currentTimeMillis());
    state.put("viewer",7);car.put("last_holder",16).put("other_holder_at",same).put("user_check_at",same).put("check_required",false);
    assertTrue(FleetRules.required(state,car));
    car.put("last_holder",7);assertFalse(FleetRules.required(state,car));
    policy.put("transfer_checklist_required",false).put("pass_checklist_required",false);assertFalse(FleetRules.required(state,car));
    car.put("last_holder",16);policy.put("pass_checklist_required",true);assertTrue(FleetRules.required(state,car));
    policy.put("pass_checklist_required",false);assertFalse(FleetRules.required(state,car));
    JSONObject reading=new JSONObject().put("required",true).put("odometer","0");assertEquals(0,FleetRules.odometer(reading));
    for(String invalid:new String[]{"-1","100000000","abc"}){reading.put("odometer",invalid);try{FleetRules.odometer(reading);fail("Invalid reading accepted");}catch(IOException expected){}}
  }
  protected void tearDown()throws Exception {if(fleet!=null)in.runOnMainSync(fleet::finish);super.tearDown();}
}
