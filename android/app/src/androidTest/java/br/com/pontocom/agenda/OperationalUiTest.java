package br.com.pontocom.agenda;

import android.app.*;
import android.content.*;
import android.provider.MediaStore;
import android.view.*;
import android.view.accessibility.AccessibilityNodeInfo;
import android.widget.*;
import androidx.test.platform.app.InstrumentationRegistry;
import java.lang.reflect.Field;
import org.json.JSONArray;
import org.json.JSONObject;
import junit.framework.TestCase;

/** Native flows with no operational database writes. */
public class OperationalUiTest extends TestCase {
  final Instrumentation instrument=InstrumentationRegistry.getInstrumentation();
  MainActivity activity;
  protected void setUp(){Context context=instrument.getTargetContext();new Vault(context).clearSession();new Vault(context).put("theme", InstrumentationRegistry.getArguments().getString("theme", "light"));activity=(MainActivity)instrument.startActivitySync(new Intent(context,MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));}
  protected void tearDown(){instrument.runOnMainSync(activity::finish);}
  void set(String name,Object value){try{Field field=MainActivity.class.getDeclaredField(name);field.setAccessible(true);field.set(activity,value);}catch(Exception error){throw new RuntimeException(error);}}
  View find(View root,String text){if(text.equals(root.getContentDescription())||root instanceof TextView&&text.contentEquals(((TextView)root).getText()))return root;if(root instanceof ViewGroup)for(int i=0;i<((ViewGroup)root).getChildCount();i++){View result=find(((ViewGroup)root).getChildAt(i),text);if(result!=null)return result;}return null;}
  public void testCameraOnlyByDefaultAndGalleryWhenAllowed() throws Exception {
    Instrumentation.ActivityMonitor camera=instrument.addMonitor(new IntentFilter(MediaStore.ACTION_IMAGE_CAPTURE),new Instrumentation.ActivityResult(Activity.RESULT_CANCELED,null),true);
    try{
      instrument.runOnMainSync(()->{set("user",activity.json("capabilities",activity.json("gallery_photos",false)));activity.photoSource();});instrument.waitForIdleSync();assertEquals(1,camera.getHits());
      instrument.runOnMainSync(()->{set("user",activity.json("capabilities",activity.json("gallery_photos",true)));activity.photoSource();});instrument.waitForIdleSync();
      long limit=android.os.SystemClock.uptimeMillis()+5000;boolean choice=false;
      while(android.os.SystemClock.uptimeMillis()<limit){android.view.accessibility.AccessibilityNodeInfo root=instrument.getUiAutomation().getRootInActiveWindow();if(root!=null){choice=!root.findAccessibilityNodeInfosByText("Escolher fotos da galeria").isEmpty();root.recycle();if(choice)break;}android.os.SystemClock.sleep(50);}
      assertTrue("Gallery offered only after permission",choice);assertEquals(1,camera.getHits());instrument.sendKeyDownUpSync(KeyEvent.KEYCODE_BACK);
    }finally{instrument.removeMonitor(camera);}
  }

  public void testCompletionChoicesAreClickableButtonsAndOptionsShowsInstalledVersion() {
    String question = "O equipamento foi testado?";
    instrument.runOnMainSync(() -> {
      set("selected", activity.json("id", 93136, "status", "working", "client_name", "Cliente QA",
          "completion_requirements", activity.json("minimum_photos", 0, "require_signature", false,
              "require_recipient_document", false, "checklist", new JSONArray().put(
                  activity.json("id", "qa", "label", question, "required", true)))));
      activity.renderFinishForm();
      View root = activity.findViewById(android.R.id.content);
      assertNull(find(root, "Ditar: Serviço realizado"));
      find(root, "Confirmar conclusão").performClick();
    });
    AccessibilityNodeInfo choice = awaitVisibleNode(question, "android.widget.Button");
    assertTrue(choice.isClickable());
    assertTrue(choice.performAction(AccessibilityNodeInfo.ACTION_CLICK));
    awaitVisibleNode("Sim", null);
    instrument.sendKeyDownUpSync(KeyEvent.KEYCODE_BACK);
    instrument.waitForIdleSync();
    instrument.runOnMainSync(activity::options);
    awaitVisibleNode("Versão instalada " + AppUpdates.installedName(activity), null);
    awaitVisibleNode("Verificar atualização", "android.widget.Button");
    instrument.sendKeyDownUpSync(KeyEvent.KEYCODE_BACK);
  }

  public void testNotificationPauseOpensConfirmationBeforeChangingStatus() throws Exception {
    Vault vault = new Vault(activity);
    vault.put("server", "http://127.0.0.1:8021");
    vault.put("user", "{\"id\":81818,\"is_technician\":true,\"capabilities\":{\"execute_appointments\":true}}");
    vault.put("token", "qa-action-local");
    JSONObject user = new JSONObject(vault.get("user"));
    JSONObject job = activity.json("id", 911881, "technician", 81818, "status", "working",
        "client_name", "Cliente QA do atalho", "version", 1);
    OfflineStore store = OfflineStore.get(activity);
    store.saveRemote(job);
    Notification.Builder builder = DispatchService.builder(activity, "duty");
    JobNotification.addActions(activity, builder, job, user, new JSONObject(), "qa");
    try {
      builder.build().actions[0].actionIntent.send();
      awaitVisibleNode("Pausado", null);
      awaitVisibleNode("Confirmar", null);
      assertEquals("working", store.resolvedJob(job.optInt("id")).optString("status"));
      instrument.sendKeyDownUpSync(KeyEvent.KEYCODE_BACK);
    } finally {
      vault.put("token", "");
    }
  }

  public void testManagementBellKeepsSeparateNotificationControls() {
    Vault vault = new Vault(activity);
    vault.put("server", "http://127.0.0.1:8021");
    vault.put("user", "{\"id\":82218,\"capabilities\":{\"view_team\":true}}");
    String previous = vault.get(ManagementNotifications.allKey(vault));
    String previousManagement = vault.get(ManagementNotifications.key(vault));
    try {
      ManagementNotifications.setAll(activity, true);
      ManagementNotifications.set(activity, true);
      instrument.runOnMainSync(() -> ManagementNotifications.button(activity, true).performClick());
      AccessibilityNodeInfo all = awaitVisibleNode("Todas as notificações", "android.widget.Switch");
      assertTrue(all.isChecked());
      assertTrue(all.performAction(AccessibilityNodeInfo.ACTION_CLICK));
      instrument.waitForIdleSync();
      assertFalse(ManagementNotifications.allEnabled(vault));
      assertFalse(awaitVisibleNode("Alertas de gerência", "android.widget.Switch").isEnabled());
      assertTrue(awaitVisibleNode("Todas as notificações", "android.widget.Switch")
          .performAction(AccessibilityNodeInfo.ACTION_CLICK));
      instrument.waitForIdleSync();
      assertTrue(ManagementNotifications.enabled(vault));
      assertTrue(awaitVisibleNode("Alertas de gerência", "android.widget.Switch")
          .performAction(AccessibilityNodeInfo.ACTION_CLICK));
      instrument.waitForIdleSync();
      assertTrue(ManagementNotifications.allEnabled(vault));
      assertFalse(ManagementNotifications.enabled(vault));
      instrument.sendKeyDownUpSync(KeyEvent.KEYCODE_BACK);
    } finally {
      vault.put(ManagementNotifications.allKey(vault), previous);
      vault.put(ManagementNotifications.key(vault), previousManagement);
    }
  }

  private AccessibilityNodeInfo awaitVisibleNode(String text, String type) {
    long deadline = android.os.SystemClock.uptimeMillis() + 5000;
    do {
      AccessibilityNodeInfo root = instrument.getUiAutomation().getRootInActiveWindow();
      if (root != null) {
        for (AccessibilityNodeInfo node : root.findAccessibilityNodeInfosByText(text)) {
          if (text.equalsIgnoreCase(String.valueOf(node.getText())) && (type == null || type.contentEquals(node.getClassName()))
              && node.isVisibleToUser()) return node;
        }
      }
      android.os.SystemClock.sleep(50);
    } while (android.os.SystemClock.uptimeMillis() < deadline);
    throw new AssertionError("Controle não encontrado: " + text);
  }

  public void testRequiredPhotosAppearAsCompletionActions() throws Exception {
    instrument.runOnMainSync(() -> {
      set("user", activity.json("id", 891, "capabilities", activity.json("execute_appointments", true, "add_attachments", true)));
      set("selected", activity.json("id", 93236, "technician", 891, "status", "working", "client_name", "Cliente QA",
          "completion_requirements", activity.json("minimum_photos", 2, "require_before_photo", true,
              "require_after_photo", true, "require_signature", false, "require_recipient_document", false)));
      activity.renderFinishForm();
      find(activity.findViewById(android.R.id.content), "Confirmar conclusão").performClick();
    });
    awaitVisibleNode("Adicionar foto antes do atendimento", "android.widget.Button");
    AccessibilityNodeInfo after = awaitVisibleNode("Adicionar foto depois do atendimento", "android.widget.Button");
    android.graphics.Bitmap screenshot = instrument.getUiAutomation().takeScreenshot();
    try (java.io.FileOutputStream out = new java.io.FileOutputStream(new java.io.File(activity.getExternalFilesDir(null), "conclusao-fotos-dialogo.png"))) {
      screenshot.compress(android.graphics.Bitmap.CompressFormat.PNG, 100, out);
    }
    screenshot.recycle();
    assertTrue(after.performAction(AccessibilityNodeInfo.ACTION_CLICK));
    awaitVisibleNode("Adicionar foto depois", "android.widget.Button");
  }

  public void testReservedSlotAndHourLabels() {
    instrument.runOnMainSync(() -> {
      activity.screen("QA", "");
      activity.reservationRow(activity.json(
          "starts_at", "2026-10-14T17:00:00-03:00",
          "ends_at", "2026-10-14T18:10:00-03:00",
          "note", "Troca de nobreak",
          "creator_name", "Lua Jesus"));
      View root = activity.findViewById(android.R.id.content);
      assertNotNull(find(root, "17:00 – 18:10 · Reserva · horário não está livre"));
      assertNotNull(find(root, "Troca de nobreak"));
      assertNotNull(find(root, "Reservado por Lua Jesus"));
      assertEquals("17:00 · Atendimento · Cliente A", SlotOccupancy.hourLine(17, "Atendimento", "Cliente A"));
      assertEquals("08:00 · Reserva · Troca de nobreak", SlotOccupancy.hourLine(8, "Reserva", "Troca de nobreak"));
      assertTrue(SlotOccupancy.covers(0, 10, 5, 15));
      assertTrue(!SlotOccupancy.covers(0, 10, 10, 20));
    });
  }
  public void testCorrectionAndUndoScreensDoNotExposeEvidenceEditing(){
    instrument.runOnMainSync(()->{
      set("selected",activity.json("id",1,"version",3,"status","completed","description","Verificar equipamento","resolution","Serviço realizado"));activity.correctAppointment(false);View root=activity.findViewById(android.R.id.content);assertNull(find(root,"Ditar: Serviço realizado"));assertNotNull(find(root,"Motivo da alteração"));assertNotNull(find(root,"Salvar correção"));assertNull(find(root,"Assinar em tela cheia"));assertNull(find(root,"Valor do atendimento"));
      set("selected",activity.json("id",1,"version",4,"status","working"));activity.correctAppointment(true);assertNotNull(find(root,"Confirmar retorno a agendado"));assertNull(find(root,"Serviço realizado"));
    });
  }
}
