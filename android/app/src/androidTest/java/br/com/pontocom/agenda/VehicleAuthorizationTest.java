package br.com.pontocom.agenda;

import android.app.*;
import android.content.*;
import android.os.Build;
import android.view.accessibility.AccessibilityNodeInfo;
import androidx.test.platform.app.InstrumentationRegistry;
import java.io.*;
import java.lang.reflect.Field;
import junit.framework.TestCase;
import org.json.*;

/** Dedicated disposable emulator and local-only fixture. No production host is accepted. */
public class VehicleAuthorizationTest extends TestCase {
  final Instrumentation instrument=InstrumentationRegistry.getInstrumentation();
  MainActivity activity; Context context; Vault vault;
  AccessibilityNodeInfo visible(String text) throws Exception {
    long end=System.currentTimeMillis()+7000;
    while(System.currentTimeMillis()<end){
      AccessibilityNodeInfo root=instrument.getUiAutomation().getRootInActiveWindow();
      if(root!=null)for(AccessibilityNodeInfo node:root.findAccessibilityNodeInfosByText(text))
        if(node.isVisibleToUser() && String.valueOf(node.getText()).toLowerCase(java.util.Locale.ROOT).contains(text.toLowerCase(java.util.Locale.ROOT)))return node;
      Thread.sleep(50);
    }
    fail("Controle não encontrado: "+text);return null;
  }
  void click(String text) throws Exception {assertTrue(visible(text).performAction(AccessibilityNodeInfo.ACTION_CLICK));instrument.waitForIdleSync();}
  void set(String name,Object value) throws Exception {Field field=MainActivity.class.getDeclaredField(name);field.setAccessible(true);field.set(activity,value);}
  void start(JSONObject job,JSONObject evidence) throws Exception {
    vault.put("server_online","false");
    OfflineSync.submit(context,job,"transition",evidence.put("status","working"),null);
    VehicleAuthorization.finished(context,job.getInt("id"));
    long until=System.currentTimeMillis()+15000;while(OfflineSync.running&&System.currentTimeMillis()<until)Thread.sleep(50);
    vault.put("server_online","true");
    OfflineSync.synchronize(context,false);
    assertEquals("working",((JSONObject)new Api(vault).request("GET","/api/appointments/"+job.getInt("id")+"/",null)).getString("status"));
  }
  public void testWaitingDecisionPersistenceAndOnlineOfflineStarts() throws Exception {
    assertTrue(Build.HARDWARE.contains("ranchu")||Build.HARDWARE.contains("goldfish"));
    context=instrument.getTargetContext();vault=new Vault(context);
    JSONObject fixture;
    try(InputStream in=new FileInputStream(new File(context.getExternalFilesDir(null),"vehicle-wait-qa.json"))){
      ByteArrayOutputStream data=new ByteArrayOutputStream();byte[] buffer=new byte[4096];int n;while((n=in.read(buffer))!=-1)data.write(buffer,0,n);
      fixture=new JSONObject(data.toString("UTF-8"));
    }
    assertEquals("http://127.0.0.1:8021",fixture.getString("server"));
    context.stopService(new Intent(context,DispatchService.class));
    vault.clearSession();vault.put("server",fixture.getString("server"));vault.put("token",fixture.getString("token"));
    vault.put("user",fixture.getJSONObject("user").toString());vault.put("theme","dark");vault.put("server_online","true");
    OfflineSync.pull(context);
    JSONArray jobs=fixture.getJSONArray("jobs");int vehicle=fixture.getInt("vehicle");
    JSONObject first=OfflineStore.get(context).resolvedJob(jobs.getInt(0));
    vault.put("server_online","false");
    JSONObject queued=VehicleAuthorization.queue(context,first,vehicle,"working","Transportar equipamento");
    assertEquals("queued",VehicleAuthorization.get(new Vault(context),first.getInt("id")).getString("state"));
    assertFalse(queued.getString("offline_reason").isEmpty());
    vault.put("server_online","true");VehicleAuthorization.flush(context);VehicleAuthorization.flush(context);
    JSONObject pending=VehicleAuthorization.get(vault,first.getInt("id"));assertEquals("pending",pending.getString("state"));
    activity=(MainActivity)instrument.startActivitySync(new Intent(context,MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
    instrument.waitForIdleSync();context.stopService(new Intent(context,DispatchService.class));
    ((NotificationManager)context.getSystemService(Context.NOTIFICATION_SERVICE)).cancelAll();
    instrument.runOnMainSync(()->activity.showVehicleAuthorization(pending));
    visible("Aguarde autorização");visible("Conferir solicitação");visible("Justificar e usar carro");visible("Ir sem carro");
    android.graphics.Bitmap screenshot=instrument.getUiAutomation().takeScreenshot();
    try(FileOutputStream out=new FileOutputStream(new File(context.getExternalFilesDir(null),"vehicle-wait-dialog.png"))){screenshot.compress(android.graphics.Bitmap.CompressFormat.PNG,100,out);}screenshot.recycle();
    click("Aguardar e fechar");
    instrument.runOnMainSync(()->activity.showList(false));
    visible("Aguardando autorização");
    instrument.runOnMainSync(()->activity.showVehicleAuthorization(pending));
    click("Justificar e usar carro");visible("Justificar uso do carro");visible("Usar com justificativa");click("Voltar");
    Api manager=new Api(vault,fixture.getString("server"),fixture.getString("manager_token"));
    manager.request("POST","/api/dispatch/vehicle-requests/"+pending.getInt("id")+"/",new JSONObject().put("action","approve"));
    OfflineSync.pull(context);instrument.runOnMainSync(activity::refreshVehicleAuthorizations);
    JSONObject approved=VehicleAuthorization.get(vault,first.getInt("id"));assertEquals("approved",approved.getString("state"));
    instrument.runOnMainSync(()->activity.showVehicleAuthorization(approved));visible("Carro autorizado");visible("Usar carro e iniciar");click("Aguardar e fechar");
    start(first,new JSONObject().put("vehicle",vehicle));
    JSONObject second=OfflineStore.get(context).resolvedJob(jobs.getInt(1));
    vault.put("server_online","false");VehicleAuthorization.queue(context,second,vehicle,"working","Equipamento");
    OfflineSync.submit(context,second,"transition",new JSONObject().put("status","working").put("vehicle",JSONObject.NULL),null);
    VehicleAuthorization.finished(context,second.getInt("id"));
    assertEquals("queued",VehicleAuthorization.get(vault,second.getInt("id")).getString("state"));
    vault.put("server_online","true");OfflineSync.synchronize(context,false);
    assertNull(VehicleAuthorization.get(vault,second.getInt("id")));
    JSONObject third=OfflineStore.get(context).resolvedJob(jobs.getInt(2));
    VehicleAuthorization.queue(context,third,vehicle,"working","Entrega");VehicleAuthorization.flush(context);
    start(third,new JSONObject().put("vehicle",vehicle).put("vehicle_distance_override",new JSONObject().put("reason","Entrega urgente combinada por telefone")));
    JSONObject fourth=OfflineStore.get(context).resolvedJob(jobs.getInt(3));
    vault.put("server_online","false");
    OfflineSync.submit(context,fourth,"transition",new JSONObject().put("status","working").put("vehicle",vehicle)
        .put("vehicle_distance_offline",new JSONObject().put("offline_reason","Sem sinal de internet").put("reason","Transportar equipamento pesado")),null);
    vault.put("server_online","true");OfflineSync.synchronize(context,false);
    JSONArray history=((JSONObject)manager.request("GET","/api/dispatch/vehicle-requests/?history=1",null)).getJSONArray("results");
    boolean noCar=false,justified=false,offline=false;
    for(int i=0;i<history.length();i++) {JSONObject row=history.getJSONObject(i);int job=row.optInt("appointment");String state=row.optString("state");
      if(job==second.getInt("id")&&state.equals("no_car"))noCar=true;
      if(job==third.getInt("id")&&state.equals("justified"))justified=true;
      if(job==fourth.getInt("id")&&state.equals("offline"))offline=!row.optString("offline_reason").isEmpty();
    }
    assertTrue("Início sem carro comunicado à gerência",noCar);
    assertTrue("Uso justificado distinto de autorização",justified);
    assertTrue("Uso offline preserva os dois motivos",offline);
  }
  protected void tearDown(){if(activity!=null)instrument.runOnMainSync(activity::finish);if(context!=null)context.stopService(new Intent(context,DispatchService.class));}
}
