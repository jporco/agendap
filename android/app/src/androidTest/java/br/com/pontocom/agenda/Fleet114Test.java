package br.com.pontocom.agenda;
import android.app.*;
import android.content.*;
import android.widget.*;
import org.json.*;
import java.io.*;
import java.util.*;

/** Rules refreshed against a saved draft, all stages mandatory, compact own history. */
public class Fleet114Test extends Fleet113Test {
  public void testResumedDraftAdoptsMandatoryRuleWithoutLosingEnteredFacts()throws Exception {
    login("tech");JSONObject user=new JSONObject(vault.get("user"));user.getJSONObject("capabilities").put("fleet_view",true).put("fleet_use",true);vault.put("user",user.toString());
    fleet=(FleetActivity)in.startActivitySync(new Intent(c,FleetActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));long end=System.currentTimeMillis()+15000;while(fleet.busy&&System.currentTimeMillis()<end)Thread.sleep(50);in.waitForIdleSync();
    JSONObject car=new JSONObject().put("id",999846).put("name","Veículo QA114").put("plate","QA114").put("version",1).put("odometer",12345).put("last_check_day","2000-01-01").put("check_required",false);
    JSONObject state=new JSONObject().put("vehicles",new JSONArray().put(car)).put("items",FleetActivity.legacyItems()).put("checklist_policy",new JSONObject().put("checklist_required",false).put("transfer_checklist_required",false).put("pass_checklist_required",false));String key="fleet-draft-"+FleetActivity.scope(vault)+"-999846-pickup";vault.put(key,"");
    in.runOnMainSync(()->{fleet.state=state;fleet.openForm(car,"pickup");});assertNotNull(described(fleet.getWindow().getDecorView(),"Quilometragem (opcional)"));fleet.form.put("notes","Observação já digitada");
    state.getJSONObject("checklist_policy").put("checklist_required",true);in.runOnMainSync(fleet::drawForm);assertTrue(fleet.form.getBoolean("required"));assertEquals("Observação já digitada",fleet.form.getString("notes"));assertNotNull(described(fleet.getWindow().getDecorView(),"Quilometragem (obrigatória)"));assertFalse(text(fleet.getWindow().getDecorView(),"Registrar novo checklist e fotos (opcional)"));
    String before=vault.get(FleetOffline.key(vault));
    for(String missing:new String[]{"fuel","odometer","answers","photos"}){
      JSONObject draft=new JSONObject(fleet.form.toString()).put("fuel","half").put("odometer","12345");JSONObject answers=new JSONObject();for(String item:FleetActivity.checklistKeys(draft))answers.put(item,true);draft.put("answers",answers);
      if(missing.equals("fuel"))draft.put("fuel","");if(missing.equals("odometer"))draft.put("odometer","");if(missing.equals("answers"))draft.put("answers",new JSONObject());
      try{FleetOffline.enqueue(c,draft);fail("Required stage accepted without "+missing);}catch(IOException expected){}assertEquals(before,vault.get(FleetOffline.key(vault)));
    }
    JSONObject lower=new JSONObject().put("required",true).put("odometer","12000").put("last_odometer","12345");try{FleetRules.odometer(lower);fail("Decreasing reading accepted");}catch(IOException expected){assertTrue(expected.getMessage().contains("menor"));}
    vault.put(key,"");
  }
  public void testOwnHistoryUsesSeparatedRowsAndPreservesPreviousAndNewReadings()throws Exception {
    login("tech");JSONObject user=new JSONObject(vault.get("user"));user.getJSONObject("capabilities").put("fleet_view",true);vault.put("user",user.toString());fleet=(FleetActivity)in.startActivitySync(new Intent(c,FleetActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));long end=System.currentTimeMillis()+15000;while(fleet.busy&&System.currentTimeMillis()<end)Thread.sleep(50);in.waitForIdleSync();
    JSONObject inspection=new JSONObject().put("kind","pickup").put("created_at","2026-10-29T12:00:00Z").put("actor","Técnico QA").put("previous_odometer",12345).put("odometer",12360).put("fuel","half").put("answers",new JSONObject().put("oil",true).put("tires",false)).put("items",new JSONObject().put("oil","Óleo").put("tires","Pneus")).put("notes","").put("photos",new JSONArray());
    JSONObject row=new JSONObject().put("vehicle_name","Montana QA").put("plate","QA114").put("started_at","2026-10-29T12:00:00Z").put("ended_at","2026-10-29T14:00:00Z").put("previous_km",12345).put("start_km",12360).put("end_km",12410).put("inspections",new JSONArray().put(inspection));JSONObject history=new JSONObject().put("results",new JSONArray().put(row)).put("next",JSONObject.NULL);
    in.runOnMainSync(()->fleet.renderHistory(history));assertTrue(fleet.historyVisible);assertFalse(fleet.historyDetail);assertTrue(text(fleet.getWindow().getDecorView(),"Anterior → retirada"));assertTrue(text(fleet.getWindow().getDecorView(),"12.345 km → 12.360 km"));assertTrue(text(fleet.getWindow().getDecorView(),"Devolvido"));screenshot("fleet-history-114.png");
    in.runOnMainSync(()->fleet.historyInspection(row));assertTrue(text(fleet.getWindow().getDecorView(),"Pneus · Problema"));assertFalse(text(fleet.getWindow().getDecorView(),"Observação (opcional)"));in.runOnMainSync(fleet::onBackPressed);assertFalse(fleet.historyDetail);assertTrue(fleet.historyVisible);
  }
}
