package br.com.pontocom.agenda;

import android.app.*;
import android.content.*;
import android.graphics.*;
import android.net.Uri;
import android.view.*;
import android.view.accessibility.AccessibilityNodeInfo;
import android.widget.*;
import android.os.Bundle;
import androidx.test.platform.app.InstrumentationRegistry;
import java.io.*;
import junit.framework.TestCase;
import org.json.*;

/** Exercises native screens and real API uploads only against the isolated QA server. */
public class ServicePhotosUiTest extends TestCase {
  Instrumentation instrument;
  MainActivity activity;
  Vault vault;
  Api api;

  void waitNetwork() throws Exception {
    java.lang.reflect.Field busy=MainActivity.class.getDeclaredField("busy");busy.setAccessible(true);
    long deadline=System.currentTimeMillis()+25000;
    do {Thread.sleep(100);instrument.waitForIdleSync();} while(busy.getBoolean(activity) && System.currentTimeMillis()<deadline);
    assertFalse("Network finished",busy.getBoolean(activity));
    Thread.sleep(300);instrument.waitForIdleSync();
  }
  AccessibilityNodeInfo node(String label) throws Exception {
    long deadline=System.currentTimeMillis()+8000;
    while(System.currentTimeMillis()<deadline) {
      AccessibilityNodeInfo root=instrument.getUiAutomation().getRootInActiveWindow();
      if(root!=null) {
        for(AccessibilityNodeInfo item:root.findAccessibilityNodeInfosByText(label))
          if(label.equalsIgnoreCase(String.valueOf(item.getText())))return item;
      }
      Thread.sleep(100);
    }
    throw new AssertionError("Visible label: "+label);
  }
  void click(String label) throws Exception {assertTrue(node(label).performAction(AccessibilityNodeInfo.ACTION_CLICK));instrument.waitForIdleSync();}
  AccessibilityNodeInfo edit(AccessibilityNodeInfo root) {
    if(root==null)return null;
    if("android.widget.EditText".equals(String.valueOf(root.getClassName())))return root;
    for(int i=0;i<root.getChildCount();i++) {AccessibilityNodeInfo found=edit(root.getChild(i));if(found!=null)return found;}
    return null;
  }
  void setInput(String value) throws Exception {
    AccessibilityNodeInfo input=edit(instrument.getUiAutomation().getRootInActiveWindow());assertNotNull(input);
    Bundle args=new Bundle();args.putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE,value);
    assertTrue(input.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT,args));instrument.waitForIdleSync();
  }
  File capture(int job, String category) throws Exception {
    File file=new File(activity.getFilesDir(),"photo-"+System.currentTimeMillis()+".jpg");
    Bitmap bitmap=Bitmap.createBitmap(320,180,Bitmap.Config.ARGB_8888);bitmap.eraseColor(Color.rgb(20,90,190));
    try(FileOutputStream out=new FileOutputStream(file)){bitmap.compress(Bitmap.CompressFormat.JPEG,82,out);}finally{bitmap.recycle();}
    vault.put("pending_photo",new JSONObject().put("file",file.getName()).put("appointment",job).put("category",category).toString());
    instrument.runOnMainSync(()->activity.onActivityResult(31,Activity.RESULT_OK,null));waitNetwork();
    return file;
  }
  void screenshot(String name) throws Exception {
    instrument.waitForIdleSync();Bitmap bitmap=instrument.getUiAutomation().takeScreenshot();
    try(FileOutputStream out=new FileOutputStream(new File(activity.getExternalFilesDir(null),name))){bitmap.compress(Bitmap.CompressFormat.PNG,100,out);}finally{bitmap.recycle();}
  }
  JSONArray awaitPhotos(int id, int count) throws Exception {
    long deadline = System.currentTimeMillis() + 25000;
    JSONArray items;
    do {
      items = (JSONArray) api.request("GET","/api/appointments/"+id+"/attachments/",null);
      if (items.length() == count) return items;
      Thread.sleep(300);
    } while (System.currentTimeMillis() < deadline);
    assertEquals(count, items.length());
    return items;
  }
  void assertStartGuidance() throws Exception {
    long deadline = System.currentTimeMillis() + 8000;
    do {
      instrument.waitForIdleSync();
      AccessibilityNodeInfo tree = instrument.getUiAutomation().getRootInActiveWindow();
      if (tree != null && !tree.findAccessibilityNodeInfosByText(
          "Inicie o atendimento antes de adicionar foto.").isEmpty()) {
        assertTrue(tree.findAccessibilityNodeInfosByText("Adicionar foto do início").isEmpty());
        return;
      }
      Thread.sleep(100);
    } while (System.currentTimeMillis() < deadline);
    fail("Orientação de início ausente na galeria.");
  }
  public void testServicePermissionCompactDetailsAndPhotoReview() throws Exception {
    instrument=InstrumentationRegistry.getInstrumentation();Context context=instrument.getTargetContext();
    vault=new Vault(context);vault.put("server","http://10.0.2.2:8021");vault.put("api_key","android-qa-key-only-not-for-production-123456789");
    api=new Api(vault);
    JSONObject auth=(JSONObject)api.request("POST","/api/mobile/login/",new JSONObject().put("username","photos138qa").put("password","QA-only-test-934873!").put("api_key",vault.get("api_key")));
    vault.put("token",auth.getString("token"));vault.put("user",auth.getJSONObject("user").toString());
    assertTrue(auth.getJSONObject("user").getJSONObject("capabilities").getBoolean("change_service"));
    assertTrue(auth.getJSONObject("user").getJSONObject("capabilities").getBoolean("manage_own_attachments"));
    int client=((JSONObject)api.request("POST","/api/clients/search/",new JSONObject().put("q","Android QA"))).getJSONArray("results").getJSONObject(0).getInt("id");
    JSONArray services=(JSONArray)api.request("GET","/api/services/",null);JSONObject contract=null,visit=null;
    for(int i=0;i<services.length();i++) {
      JSONObject service=services.getJSONObject(i);
      if(service.getString("name").equals("Contrato Android QA"))contract=service;
      if(service.getString("name").equals("Serviço Android QA"))visit=service;
    }
    assertNotNull(contract);assertNotNull(visit);
    long starts=System.currentTimeMillis()+50*86400000L+android.os.Build.VERSION.SDK_INT*3600000L;
    JSONObject job=null;
    for(int attempt=0;attempt<20;attempt++) {
      try {job=(JSONObject)api.request("POST","/api/appointments/",new JSONObject().put("client",client).put("service",contract.getInt("id"))
        .put("technician",auth.getJSONObject("user").getInt("id")).put("starts_at",Gps.iso(starts)).put("ends_at",Gps.iso(starts+3600000L))
        .put("description","UI fotos: verificar impressora, testar impressão e registrar antes e depois."));break;}
      catch(Api.Failure failure){if(failure.status!=400)throw failure;starts+=86400000L;}
    }
    assertNotNull(job);int id=job.getInt("id");
    JSONObject point=new JSONObject().put("latitude",-29.5).put("longitude",-51.1).put("accuracy",12).put("captured_at",Gps.iso(System.currentTimeMillis()));
    job=(JSONObject)api.request("POST","/api/appointments/"+id+"/change_service/",new JSONObject().put("service",visit.getInt("id")).put("version",job.getInt("version")).put("location",point));
    assertEquals("180.00",job.getString("price"));
    activity=(MainActivity)instrument.startActivitySync(new Intent(context,MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));waitNetwork();
    final JSONObject scheduled = job;
    instrument.runOnMainSync(() -> activity.photoHub(scheduled, false));
    assertStartGuidance();
    click("Todas");
    assertStartGuidance();
    job=(JSONObject)api.request("POST","/api/appointments/"+id+"/transition/",
        new JSONObject().put("status","working").put("version",job.getInt("version")).put("location",point));
    final JSONObject selected=job;
    instrument.runOnMainSync(()->activity.detail(selected));instrument.waitForIdleSync();
    assertNotNull(node("Alterar tipo de serviço"));
    screenshot("service-details-compact.png");
    instrument.runOnMainSync(()->activity.changeService(selected));waitNetwork();
    assertNotNull(node("Alterar tipo de serviço"));
    instrument.sendKeyDownUpSync(KeyEvent.KEYCODE_BACK);
    File cancelled=capture(id,"before");screenshot("photo-review.png");
    click("Cancelar");assertFalse(cancelled.exists());
    assertEquals(0,((JSONArray)api.request("GET","/api/appointments/"+id+"/attachments/",null)).length());
    File retaken=capture(id,"before");
    Instrumentation.ActivityMonitor camera=instrument.addMonitor(new IntentFilter(android.provider.MediaStore.ACTION_IMAGE_CAPTURE),new Instrumentation.ActivityResult(Activity.RESULT_CANCELED,null),true);
    click("Tirar outra");Thread.sleep(500);assertTrue(camera.getHits()>0);instrument.removeMonitor(camera);assertFalse(retaken.exists());
    assertEquals(0,((JSONArray)api.request("GET","/api/appointments/"+id+"/attachments/",null)).length());
    File kept=capture(id,"before");click("Manter");setInput("Impressora antes da manutenção");click("Enviar");waitNetwork();
    assertFalse(kept.exists());
    JSONArray photos=awaitPhotos(id, 1);
    assertEquals(1,photos.length());assertEquals("Impressora antes da manutenção",photos.getJSONObject(0).getString("name"));
    final JSONObject photo=photos.getJSONObject(0);
    instrument.runOnMainSync(()->activity.previewAttachment(photo));waitNetwork();screenshot("photo-own-controls.png");
    for(String action:new String[]{"Fechar","Descrição","Remover"}) {
      Rect bounds=new Rect();node(action).getBoundsInScreen(bounds);
      Rect visible=new Rect();activity.getWindow().getDecorView().getWindowVisibleDisplayFrame(visible);
      assertTrue("Photo action fits above navigation: "+action+" "+bounds+" / "+visible,bounds.bottom<=visible.bottom);
    }
    click("Descrição");setInput("Impressora revisada");click("Salvar");waitNetwork();click("OK");
    photos=(JSONArray)api.request("GET","/api/appointments/"+id+"/attachments/",null);assertEquals("Impressora revisada",photos.getJSONObject(0).getString("name"));
    final JSONObject renamed=photos.getJSONObject(0);
    instrument.runOnMainSync(()->activity.previewAttachment(renamed));waitNetwork();click("Remover");click("Remover");waitNetwork();
    assertEquals(0,((JSONArray)api.request("GET","/api/appointments/"+id+"/attachments/",null)).length());
    // A photo can be added from the conclusion without submitting or losing its draft.
    vault.put("draft-"+id,new JSONObject().put("resolution","Texto do rascunho preservado").put("recipient_name","Recebedor QA").toString());
    instrument.runOnMainSync(activity::finishForm);waitNetwork();
    assertNotNull(node("Fotos do atendimento"));
    vault.put("return_finish","true");capture(id,"after");click("Manter");click("Enviar");waitNetwork();
    assertNotNull(node("Texto do rascunho preservado"));
    JSONObject current=(JSONObject)api.request("GET","/api/appointments/"+id+"/",null);assertEquals("working",current.getString("status"));
    photos=awaitPhotos(id, 1);assertEquals("after",photos.getJSONObject(0).getString("category"));assertEquals("Foto 2",photos.getJSONObject(0).getString("name"));
    vault.put("pending_photo", new JSONObject().put("appointment",id)
        .put("category","during").put("source","gallery").toString());
    vault.put("return_finish","false");
    vault.put("return_photos","false");
    ClipData batch = null;
    for (int index = 0; index < 2; index++) {
      File local = new File(activity.getFilesDir(), "gallery-qa-" + index + ".jpg");
      Bitmap frame = Bitmap.createBitmap(320, 240, Bitmap.Config.ARGB_8888);
      try (FileOutputStream out = new FileOutputStream(local)) {
        assertTrue(frame.compress(Bitmap.CompressFormat.JPEG, 90, out));
      } finally {
        frame.recycle();
      }
      Uri uri = Uri.fromFile(local);
      if (batch == null) batch = ClipData.newRawUri("QA gallery", uri);
      else batch.addItem(new ClipData.Item(uri));
    }
    final Intent galleryResult = new Intent();
    galleryResult.setClipData(batch);
    instrument.runOnMainSync(() -> {
      activity.onActivityResult(32, Activity.RESULT_OK, galleryResult);
    });
    waitNetwork();
    JSONArray galleryPhotos = awaitPhotos(id, 3);
    int duringCount = 0;
    for (int index = 0; index < galleryPhotos.length(); index++) {
      JSONObject item = galleryPhotos.getJSONObject(index);
      if (item.optString("category").equals("during")) {
        assertEquals("", item.optString("description"));
        assertTrue(item.optBoolean("can_edit"));
        duringCount++;
      }
    }
    assertEquals(2, duringCount);
    instrument.runOnMainSync(activity::finish);context.stopService(new Intent(context,DispatchService.class));
    for(String theme:new String[]{"dark","light"}) {
      vault.put("theme",theme);
      activity=(MainActivity)instrument.startActivitySync(new Intent(context,MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));waitNetwork();
      final JSONObject detail=current;
      instrument.runOnMainSync(()->activity.detail(detail));instrument.waitForIdleSync();Thread.sleep(350);
      assertNotNull(node("O QUE DEVE SER FEITO"));
      screenshot("service-details-"+theme+".png");
      final JSONObject remaining=photos.getJSONObject(0);
      instrument.runOnMainSync(()->activity.previewAttachment(remaining));waitNetwork();
      screenshot("photo-controls-"+theme+".png");click("Fechar");
      instrument.runOnMainSync(activity::finish);context.stopService(new Intent(context,DispatchService.class));
    }
  }
}
