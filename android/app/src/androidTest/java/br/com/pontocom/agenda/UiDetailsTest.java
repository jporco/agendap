package br.com.pontocom.agenda;

import android.app.*;
import android.content.*;
import android.graphics.*;
import android.text.Spanned;
import android.text.style.ForegroundColorSpan;
import android.util.TypedValue;
import android.view.*;
import android.widget.*;
import androidx.test.platform.app.InstrumentationRegistry;
import java.io.*;
import java.util.*;
import junit.framework.TestCase;
import org.json.*;

public class UiDetailsTest extends TestCase {
  Instrumentation instrument;
  MainActivity activity;
  Vault vault;
  void waitNetwork() throws Exception {
    java.lang.reflect.Field busy = MainActivity.class.getDeclaredField("busy");
    busy.setAccessible(true);
    long deadline = System.currentTimeMillis()+15000;
    while (busy.getBoolean(activity) && System.currentTimeMillis()<deadline) Thread.sleep(50);
    instrument.waitForIdleSync();
    assertFalse("Network completed", busy.getBoolean(activity));
    Thread.sleep(350);
  }
  AlertDialog errorDialog() throws Exception {
    java.lang.reflect.Field field = MainActivity.class.getDeclaredField("errorDialog");
    field.setAccessible(true);
    return (AlertDialog)field.get(activity);
  }
  void buttons(View view, List<Button> result) {
    if (view instanceof Button) result.add((Button)view);
    if (view instanceof ViewGroup) for(int i=0;i<((ViewGroup)view).getChildCount();i++) buttons(((ViewGroup)view).getChildAt(i),result);
  }
  EditText input(View view) {
    if (view instanceof EditText) return (EditText)view;
    if (view instanceof ViewGroup) for(int i=0;i<((ViewGroup)view).getChildCount();i++) {
      EditText found=input(((ViewGroup)view).getChildAt(i));if(found!=null)return found;
    }
    return null;
  }
  ScrollView scroll(View view) {
    if (view instanceof ScrollView) return (ScrollView)view;
    if (view instanceof ViewGroup) for(int i=0;i<((ViewGroup)view).getChildCount();i++) {
      ScrollView found=scroll(((ViewGroup)view).getChildAt(i));if(found!=null)return found;
    }
    return null;
  }
  void screenshot(String name) throws Exception {
    Thread.sleep(650);
    instrument.waitForIdleSync();
    Bitmap bitmap = instrument.getUiAutomation().takeScreenshot();
    try (FileOutputStream out = new FileOutputStream(new File(activity.getFilesDir(),name))) {
      bitmap.compress(Bitmap.CompressFormat.PNG,100,out);
    } finally { bitmap.recycle(); }
  }
  android.view.accessibility.AccessibilityNodeInfo rootWithText(String text) throws Exception {
    long deadline=System.currentTimeMillis()+8000;
    while(System.currentTimeMillis()<deadline) {
      android.view.accessibility.AccessibilityNodeInfo root=instrument.getUiAutomation().getRootInActiveWindow();
      if(root!=null) {
        if(!root.findAccessibilityNodeInfosByText(text).isEmpty())return root;
        root.recycle();
      }
      Thread.sleep(100);
    }
    throw new AssertionError("Visible window containing: "+text);
  }
  public void testHistoryShowsWhoChanged() {
    assertEquals("14/10 · 09:40 · Agendado · Giovani Martins",
        MainActivity.historyText("14/10 · 09:40", "Agendado", "Giovani Martins", ""));
    assertEquals("14/10 · 10:14 · Reagendado · Diogo Meinardo",
        MainActivity.historyText("14/10 · 10:14", "Reagendado", "Diogo Meinardo", ""));
    assertEquals("Reagendado", MainActivity.status("rescheduled"));
    assertEquals("Alterado", MainActivity.status("updated"));
  }
  String visibleText(android.view.accessibility.AccessibilityNodeInfo node) {
    if (node == null) return "";
    StringBuilder out = new StringBuilder();
    CharSequence value = node.getText();
    if (value != null) out.append(value).append('\n');
    for (int i = 0; i < node.getChildCount(); i++) out.append(visibleText(node.getChild(i)));
    return out.toString();
  }
  public void testDetailSectionsAndHistory() throws Exception {
    instrument = InstrumentationRegistry.getInstrumentation();
    Context context = instrument.getTargetContext();
    new Vault(context).put("theme", "dark");
    activity = (MainActivity) instrument.startActivitySync(new Intent(context, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
    JSONObject job = new JSONObject()
        .put("id", 7).put("status", "scheduled")
        .put("starts_at", "2026-10-14T12:40:00-03:00")
        .put("ends_at", "2026-10-14T13:40:00-03:00")
        .put("client_name", "COOPERSUL").put("client_code", "001783")
        .put("client_address", "Rua Exemplo, 10")
        .put("service_name", "Visita técnica").put("price", "0.00")
        .put("technician_name", "Diogo Meinardo").put("description", "Trocar toner")
        .put("creator_name", "Giovani Martins")
        .put("events", new JSONArray()
            .put(new JSONObject().put("kind", "scheduled").put("at", "2026-10-14T09:40:00-03:00").put("actor_name", "Giovani Martins"))
            .put(new JSONObject().put("kind", "rescheduled").put("at", "2026-10-14T10:14:00-03:00").put("actor_name", "Diogo Meinardo")))
        .put("technician", 4);
    java.lang.reflect.Field user = MainActivity.class.getDeclaredField("user");
    user.setAccessible(true);
    user.set(activity, new JSONObject().put("id", 4).put("capabilities", new JSONObject()
        .put("execute_appointments", true).put("edit_appointments", true)
        .put("reschedule_appointments", true).put("cancel_appointments", true)));
    instrument.runOnMainSync(() -> activity.detail(job));
    instrument.waitForIdleSync();
    screenshot("detail-top.png");
    instrument.runOnMainSync(() -> {
      ScrollView sc = scroll(activity.getWindow().getDecorView());
      if (sc != null) sc.scrollTo(0, 4000);
    });
    instrument.waitForIdleSync();
    android.view.accessibility.AccessibilityNodeInfo root = rootWithText("HISTÓRICO");
    String shown = visibleText(root);
    int agenda = shown.indexOf("AGENDA");
    int execution = shown.indexOf("EXECUÇÃO");
    int travel = shown.indexOf("Iniciar deslocamento");
    int client = shown.indexOf("CLIENTE E LOCAL");
    int request = shown.indexOf("O QUE DEVE SER FEITO");
    int service = shown.indexOf("SERVIÇO", request);
    assertTrue(shown, agenda >= 0 && execution > agenda && travel > execution && client > travel && request > client && service > request);
    assertTrue(shown, shown.contains("14/10 · 09:40 · Agendado · Giovani Martins"));
    assertTrue(shown, shown.contains("14/10 · 10:14 · Reagendado · Diogo Meinardo"));
    screenshot("detail-history.png");
  }
  public void testStoreHoursOmitMinutes() throws Exception {
    JSONObject period = new JSONObject().put("on_call", false);
    JSONArray monday = new JSONArray()
        .put(new JSONObject(period.toString()).put("open", "08:00").put("close", "12:00"))
        .put(new JSONObject(period.toString()).put("open", "13:30").put("close", "18:00"));
    JSONObject agenda = new JSONObject().put("0", monday)
        .put("5", new JSONArray().put(new JSONObject().put("open", "08:00").put("close", "12:00").put("on_call", true)))
        .put("6", new JSONArray());
    JSONArray jobs = new JSONArray().put(new JSONObject()
        .put("status", "scheduled").put("client_name", "COOPERSUL")
        .put("starts_at", "2026-10-12T09:00:00-03:00").put("ends_at", "2026-10-12T10:00:00-03:00"));
    List<ScheduleHours.Offer> rows = ScheduleHours.offers("2026-10-12", agenda, jobs, new JSONArray()
        .put(new JSONObject().put("starts_at", "2026-10-12T11:00:00-03:00").put("ends_at", "2026-10-12T12:00:00-03:00")
            .put("note", "Troca de nobreak").put("creator_name", "Ana")));
    StringBuilder labels = new StringBuilder();
    for (ScheduleHours.Offer row : rows) labels.append(row.label).append('\n');
    String shown = labels.toString();
    assertFalse(shown.toLowerCase(Locale.ROOT), shown.toLowerCase(Locale.ROOT).contains("livre"));
    assertFalse(shown, shown.contains("120"));
    assertFalse(shown, shown.contains("07:00"));
    assertFalse(shown, shown.contains("18:00"));
    assertTrue(shown, shown.contains("08:00\n"));
    assertTrue(shown, shown.contains("12:00\n"));
    assertTrue(shown, shown.contains("09:00 · Atendimento · COOPERSUL"));
    assertTrue(shown, shown.contains("11:00 · Reserva · Troca de nobreak · Reservado por Ana"));
    assertTrue(shown, shown.endsWith("Personalizado\n"));
    assertEquals("Personalizado", ScheduleHours.offers("2026-10-18", agenda, new JSONArray(), new JSONArray()).get(0).label);
    JSONArray late = new JSONArray().put(new JSONObject().put("status", "scheduled").put("client_name", "Noite")
        .put("starts_at", "2026-10-12T20:00:00-03:00").put("ends_at", "2026-10-12T21:00:00-03:00"));
    String outside = "";
    for (ScheduleHours.Offer row : ScheduleHours.offers("2026-10-12", agenda, late, new JSONArray())) outside += row.label + "\n";
    assertTrue(outside, outside.contains("20:00 · Atendimento · Noite"));
    assertFalse(outside, outside.contains("21:00"));
    assertFalse(outside, outside.contains("07:00"));
    instrument = InstrumentationRegistry.getInstrumentation();
    Context context = instrument.getTargetContext();
    activity = (MainActivity) instrument.startActivitySync(new Intent(context, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
    String visible = shown;
    instrument.runOnMainSync(() -> {
      activity.screen("Horários", "");
      for (String line : visible.split("\n")) activity.text(line, 16, false);
    });
    instrument.waitForIdleSync();
    android.view.accessibility.AccessibilityNodeInfo root = rootWithText("Personalizado");
    String window = visibleText(root);
    assertFalse(window.toLowerCase(Locale.ROOT), window.toLowerCase(Locale.ROOT).contains("livre"));
    assertFalse(window, window.contains("120"));
    assertTrue(window, window.indexOf("08:00") < window.indexOf("Personalizado"));
    assertTrue(window, window.contains("09:00 · Atendimento · COOPERSUL"));
  }
  public void testThemesVisibleErrorsAddressColorsAndPhotoPreview() throws Exception {
    instrument = InstrumentationRegistry.getInstrumentation();
    Context context = instrument.getTargetContext();
    vault = new Vault(context);
    vault.put("server","http://10.0.2.2:8021");
    vault.put("api_key","android-qa-key-only-not-for-production-123456789");
    Api api = new Api(vault);
    JSONObject auth = (JSONObject)api.request("POST","/api/mobile/login/",new JSONObject()
        .put("username","mobileqa").put("password","QA-only-test-934873!").put("api_key",vault.get("api_key")));
    vault.put("token",auth.getString("token"));
    vault.put("user",auth.getJSONObject("user").toString());
    JSONObject local = new JSONObject().put("code","123").put("data",new JSONObject().put("name","Cliente igual").put("address","Rua A, 42 · Centro"));
    JSONObject store = new JSONObject().put("code","456").put("name","Cliente igual").put("address","Rua B, 99 · Bairro");
    assertEquals("123 · Cliente igual\nRua A, 42 · Centro",MainActivity.clientLabel(local));
    assertEquals("456 · Cliente igual\nRua B, 99 · Bairro",MainActivity.clientLabel(store));
    assertEquals("Envie uma foto.\nInforme o nome.",Api.validationMessage(new JSONArray().put("Envie uma foto.").put("Informe o nome.")));
    int id = Integer.parseInt(vault.get("qa-photo-job"));
    JSONObject job = (JSONObject)api.request("GET","/api/appointments/"+id+"/",null);
    JSONArray items = (JSONArray)api.request("GET","/api/appointments/"+id+"/attachments/",null);
    assertTrue(items.length()>0);
    assertTrue(api.downloadPhoto(items.getJSONObject(0).getInt("id")).length>0);
    for (String theme : new String[]{"dark","light"}) {
      vault.put("theme",theme);
      activity=(MainActivity)instrument.startActivitySync(new Intent(context,MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
      waitNetwork();
      context.stopService(new Intent(context,DispatchService.class));
      context.getSystemService(NotificationManager.class).cancel(3);
      instrument.runOnMainSync(activity::newAppointment);waitNetwork();
      instrument.runOnMainSync(()->{
        input(activity.findViewById(android.R.id.content)).setText("Android QA");
        List<Button> found=new ArrayList<>();buttons(activity.findViewById(android.R.id.content),found);
        for(Button button:found)if(button.getText().toString().equals("Buscar cliente"))button.performClick();
      });waitNetwork();
      android.view.accessibility.AccessibilityNodeInfo customerRoot=rootWithText("Rua QA, 20");
      assertFalse(customerRoot.findAccessibilityNodeInfosByText("Rua QA, 20").isEmpty());customerRoot.recycle();
      screenshot("ui-customer-"+theme+".png");
      java.lang.reflect.Field pickerField=MainActivity.class.getDeclaredField("customerPicker");pickerField.setAccessible(true);
      AlertDialog customerDialog=(AlertDialog)pickerField.get(activity);
      assertTrue(customerDialog.getListView().getDividerHeight()>0);
      instrument.runOnMainSync(()->customerDialog.getListView().performItemClick(customerDialog.getListView().getChildAt(0),0,0));instrument.waitForIdleSync();
      assertFalse(customerDialog.isShowing());
      instrument.runOnMainSync(()->{
        View root=activity.findViewById(android.R.id.content);assertFalse(input(root).isShown());
        List<Button> found=new ArrayList<>();buttons(root,found);boolean changed=false;
        for(Button b:found)if(b.getContentDescription()!=null && b.getContentDescription().equals("Alterar cliente")){assertTrue(b.isShown());b.performClick();changed=true;}
        assertTrue(changed);assertTrue(input(root).isShown());
      });
      instrument.runOnMainSync(()->{
        activity.screen("Teste da interface","");
        activity.jobButton(job);
        List<Button> found=new ArrayList<>();buttons(activity.findViewById(android.R.id.content),found);
        Spanned text=null;for(Button candidate:found)if(candidate.getText() instanceof Spanned && candidate.getText().toString().contains(job.optString("client_name")))text=(Spanned)candidate.getText();assertNotNull(text);
        ForegroundColorSpan[] spans=text.getSpans(0,text.length(),ForegroundColorSpan.class);
        assertTrue(spans.length>=4);assertNotSame(spans[0],spans[1]);assertTrue(spans[0].getForegroundColor()!=spans[1].getForegroundColor());
        for(int i=0;i<25;i++)activity.text("Linha para testar rolagem "+i,16,false);
      });
      instrument.waitForIdleSync();
      instrument.runOnMainSync(()->{
        scroll(activity.findViewById(android.R.id.content)).fullScroll(View.FOCUS_DOWN);
        activity.error(new Api.Failure(400,"Envie ao menos uma foto antes de concluir."));
      });
      instrument.waitForIdleSync();
      AlertDialog dialog=errorDialog();
      assertTrue(dialog.isShowing());assertEquals("OK",dialog.getButton(AlertDialog.BUTTON_POSITIVE).getText().toString());
      TypedValue color=new TypedValue();dialog.getContext().getTheme().resolveAttribute(android.R.attr.colorBackground,color,true);
      assertEquals(theme.equals("dark"),Color.red(color.data)<128);
      screenshot("ui-error-"+theme+".png");
      instrument.runOnMainSync(dialog::dismiss);
      instrument.runOnMainSync(()->activity.showAttachments(job));waitNetwork();
      android.view.accessibility.AccessibilityNodeInfo root=rootWithText("Fotos e anexos");
      assertFalse(root.findAccessibilityNodeInfosByText("Fotos e anexos").isEmpty());root.recycle();
      screenshot("ui-attachments-"+theme+".png");
      instrument.sendKeyDownUpSync(KeyEvent.KEYCODE_BACK);
      instrument.runOnMainSync(()->activity.previewAttachment(items.optJSONObject(0)));waitNetwork();
      root=rootWithText("Fechar");
      assertFalse(root.findAccessibilityNodeInfosByText("Fechar").isEmpty());root.recycle();
      screenshot("ui-photo-"+theme+".png");
      instrument.sendKeyDownUpSync(KeyEvent.KEYCODE_BACK);
      instrument.runOnMainSync(activity::finish);
      context.stopService(new Intent(context,DispatchService.class));
    }
  }
}
