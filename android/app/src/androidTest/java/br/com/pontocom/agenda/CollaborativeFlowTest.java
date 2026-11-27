package br.com.pontocom.agenda;

import android.app.*;
import android.graphics.*;
import android.os.*;
import android.view.*;
import android.view.accessibility.AccessibilityNodeInfo;
import android.widget.*;
import androidx.test.platform.app.InstrumentationRegistry;
import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.concurrent.*;
import junit.framework.TestCase;
import org.json.*;

/** Emulator + isolated QA only. Real touch events exercise retained navigation controls. */
public class CollaborativeFlowTest extends TestCase {
  DispatchFlowTest h;MainActivity activity;Api api;String peer;
  protected void setUp() throws Exception {h=new DispatchFlowTest();h.setUp();api=new Api(h.vault);h.launch();activity=h.activity;}
  protected void tearDown() throws Exception {h.tearDown();super.tearDown();}
  interface Check {boolean run() throws Exception;}
  void await(String message,Check check) throws Exception {long end=System.currentTimeMillis()+25000;while(System.currentTimeMillis()<end){if(check.run())return;Thread.sleep(100);}fail(message);}
  Object peer(String method,String path,JSONObject body) throws Exception {
    if(peer==null){JSONObject login=(JSONObject)api.request("POST","/api/mobile/login/",new JSONObject().put("username","jointqa-peer").put("password","QA-only-peer-739825!").put("api_key",h.vault.get("api_key")));peer=login.getString("token");}
    HttpURLConnection c=(HttpURLConnection)new URL("http://10.0.2.2:8021"+path).openConnection();
    try {c.setConnectTimeout(8000);c.setReadTimeout(15000);c.setRequestMethod(method);c.setRequestProperty("Authorization","Bearer "+peer);c.setRequestProperty("X-Offline-Protocol","4");
      if(body!=null){byte[] data=body.toString().getBytes(StandardCharsets.UTF_8);c.setDoOutput(true);c.setRequestProperty("Content-Type","application/json");try(OutputStream out=c.getOutputStream()){out.write(data);}}
      int code=c.getResponseCode();ByteArrayOutputStream out=new ByteArrayOutputStream();try(InputStream in=code<400?c.getInputStream():c.getErrorStream()){byte[] buffer=new byte[4096];int n;while((n=in.read(buffer))!=-1)out.write(buffer,0,n);}String response=out.toString("UTF-8");assertTrue(code+": "+response,code>=200&&code<300);return new JSONTokener(response).nextValue();
    }finally{c.disconnect();}
  }
  View find(View view,String label) {
    if(label.equals(String.valueOf(view.getContentDescription()))||(view instanceof Button&&label.equals(((Button)view).getText().toString())))return view;
    if(view instanceof ViewGroup)for(int i=0;i<((ViewGroup)view).getChildCount();i++){View found=find(((ViewGroup)view).getChildAt(i),label);if(found!=null)return found;}return null;
  }
  void button(String name) {h.instrument.runOnMainSync(()->{View found=find(activity.findViewById(android.R.id.content),name);assertNotNull(name,found);found.performClick();});}
  void type(String name,String value) {h.instrument.runOnMainSync(()->{EditText field=(EditText)find(activity.findViewById(android.R.id.content),name);assertNotNull(name,field);field.setText(value);});}
  String field(String name) {String[] value={""};h.instrument.runOnMainSync(()->{View view=find(activity.findViewById(android.R.id.content),name);if(view instanceof EditText)value[0]=((EditText)view).getText().toString();});return value[0];}
  boolean click(AccessibilityNodeInfo node,String label) {
    if(node==null)return false;
    if(node.getText()!=null&&label.equalsIgnoreCase(node.getText().toString())){if(node.performAction(AccessibilityNodeInfo.ACTION_CLICK))return true;AccessibilityNodeInfo parent=node.getParent();if(parent!=null){boolean result=parent.performAction(AccessibilityNodeInfo.ACTION_CLICK);parent.recycle();if(result)return true;}}
    for(int i=0;i<node.getChildCount();i++){AccessibilityNodeInfo child=node.getChild(i);boolean found=click(child,label);if(child!=null)child.recycle();if(found)return true;}return false;
  }
  void dialog(String label) throws Exception {String[] shown={""};try{await("Dialog action "+label,()->{AccessibilityNodeInfo root=h.instrument.getUiAutomation().getRootInActiveWindow();shown[0]=h.windowText(root);boolean found=click(root,label);if(root!=null)root.recycle();return found;});}catch(AssertionError error){fail(error.getMessage()+"\n"+shown[0]);}h.instrument.waitForIdleSync();}
  JSONObject job(int id) throws Exception{return (JSONObject)api.request("GET","/api/appointments/"+id+"/",null);}
  int fixture(String key){String value=InstrumentationRegistry.getArguments().getString(key+"_job");assertNotNull("Seed QA and supply "+key+"_job",value);return Integer.parseInt(value);}
  SharedCompletion editor() throws Exception {java.lang.reflect.Field f=MainActivity.class.getDeclaredField("sharedCompletion");f.setAccessible(true);return (SharedCompletion)f.get(activity);}
  void start(int id,boolean together) throws Exception {
    JSONObject job=job(id);h.instrument.runOnMainSync(()->activity.detail(job));button("Iniciar atendimento sem deslocamento");h.waitWindow("Como iniciar este atendimento?");
    dialog(together?"Iniciar em conjunto":"Iniciar sozinho");
    await("Vehicle choice or confirmation",()->{AccessibilityNodeInfo root=h.instrument.getUiAutomation().getRootInActiveWindow();String shown=h.windowText(root);if(root!=null)root.recycle();return shown.contains("Sem veículo da empresa")||shown.toLowerCase().contains("confirmar esta etapa");});
    AccessibilityNodeInfo active=h.instrument.getUiAutomation().getRootInActiveWindow();String shown=h.windowText(active);if(active!=null)active.recycle();if(shown.contains("Sem veículo da empresa"))dialog("Sem veículo da empresa");dialog("Confirmar");
    await("Started QA job",()->job(id).optString("status").equals("working"));
  }
  public void testRapidRealTapsKeepAllDaysWhileLocalStoreIsBusy() throws Exception {
    h.instrument.waitForIdleSync();View[] right={null};String[] first={null};
    java.lang.reflect.Field date=MainActivity.class.getDeclaredField("listDate");date.setAccessible(true);
    h.instrument.runOnMainSync(()->{right[0]=find(activity.findViewById(android.R.id.content),"Próximo dia");if(right[0]!=null)right[0].requestRectangleOnScreen(new Rect(0,0,right[0].getWidth(),right[0].getHeight()),true);try{first[0]=(String)date.get(activity);}catch(Exception e){throw new RuntimeException(e);}});
    assertNotNull(right[0]);CountDownLatch locked=new CountDownLatch(1),release=new CountDownLatch(1);OfflineStore store=OfflineStore.get(h.context);
    Thread holder=new Thread(()->{synchronized(store){locked.countDown();try{release.await(10,TimeUnit.SECONDS);}catch(Exception ignored){}}});holder.start();assertTrue(locked.await(5,TimeUnit.SECONDS));
    long started=SystemClock.uptimeMillis();
    try {
      int[] pos=new int[2];h.instrument.runOnMainSync(()->right[0].getLocationOnScreen(pos));float x=pos[0]+right[0].getWidth()/2f,y=pos[1]+right[0].getHeight()/2f;
      for(int i=0;i<3;i++){long at=SystemClock.uptimeMillis();MotionEvent down=MotionEvent.obtain(at,at,MotionEvent.ACTION_DOWN,x,y,0),up=MotionEvent.obtain(at,at+25,MotionEvent.ACTION_UP,x,y,0);h.instrument.sendPointerSync(down);h.instrument.sendPointerSync(up);down.recycle();up.recycle();}
      Calendar expected=Calendar.getInstance(TimeZone.getTimeZone("America/Sao_Paulo"));String[] parts=first[0].split("-");expected.set(Integer.parseInt(parts[0]),Integer.parseInt(parts[1])-1,Integer.parseInt(parts[2]),12,0,0);expected.add(Calendar.DAY_OF_MONTH,3);String target=activity.dayKey(expected.getTimeInMillis());
      assertEquals("Every real tap must advance one day",target,date.get(activity));
      h.instrument.runOnMainSync(()->assertSame("Navigation button must not be rebuilt",right[0],find(activity.findViewById(android.R.id.content),"Próximo dia")));
      long elapsed=SystemClock.uptimeMillis()-started;android.util.Log.i("AgendaPerf","three_real_taps_busy_store_ms="+elapsed);assertTrue("Navigation waited on storage: "+elapsed,elapsed<2500);
    } finally {release.countDown();holder.join(5000);}
    h.screenshot("collaboration-rapid-days.png");
  }
  public void testJointEditingConflictTwoAuthorsAndSharedCompletion() throws Exception {
    int id=fixture("joint");start(id,true);h.instrument.runOnMainSync(activity::finishForm);
    await("Joint completion form",()->editor()!=null);
    type("Serviço realizado","Cabo trocado pelo técnico A");
    await("Shared text saved",()->((JSONObject)peer("GET","/api/appointments/"+id+"/joint-draft/",null)).getJSONObject("fields").optString("resolution").contains("técnico A"));
    peer("PATCH","/api/appointments/"+id+"/joint-draft/",new JSONObject().put("changes",new JSONObject().put("internal_notes","Conferido pelo técnico B")).put("base",new JSONObject().put("internal_notes","")));
    await("Peer's field appears without replacing local text",()->field("Observações internas (não enviadas ao cliente)").equals("Conferido pelo técnico B"));
    assertEquals("Cabo trocado pelo técnico A",field("Serviço realizado"));
    SharedCompletion active=editor();h.instrument.runOnMainSync(()->active.handler.removeCallbacksAndMessages(null));
    peer("PATCH","/api/appointments/"+id+"/joint-draft/",new JSONObject().put("changes",new JSONObject().put("resolution","Cabo trocado e validado por B")).put("base",new JSONObject().put("resolution","Cabo trocado pelo técnico A")));
    type("Serviço realizado","Texto local que não pode ser perdido");h.instrument.runOnMainSync(()->active.sync(null));
    await("Simultaneous edit is protected",()->active.blocked);
    assertEquals("Texto local que não pode ser perdido",field("Serviço realizado"));
    h.screenshot("collaboration-conflict.png");button("Ver preenchimento compartilhado");dialog("Confirmar");
    await("Confirmed remote text",()->field("Serviço realizado").equals("Cabo trocado e validado por B"));
    String sign=signature();String image=sign.substring(sign.indexOf(',')+1);
    for(boolean teammate:new boolean[]{false,true}){
      JSONObject current=teammate?(JSONObject)peer("GET","/api/appointments/"+id+"/",null):job(id);
      JSONObject op=new JSONObject().put("id",UUID.randomUUID().toString()).put("appointment",id).put("kind","photo").put("ticket",current.getString("offline_ticket")).put("occurred_at",Gps.iso(System.currentTimeMillis())).put("payload",new JSONObject().put("category","after").put("source","camera").put("description",teammate?"Foto do parceiro":"Foto do responsável").put("image",image));
      if(teammate)peer("POST","/api/mobile/offline-replay/",op);else api.request("POST","/api/mobile/offline-replay/",op);
    }
    assertEquals(2,job(id).optInt("photo_count"));
    JSONObject snapshot=(JSONObject)peer("GET","/api/appointments/"+id+"/joint-draft/",null),basis=snapshot.getJSONObject("fields"),changes=new JSONObject().put("recipient_name","Recebedor QA").put("signature",sign);
    JSONObject answers=new JSONObject();JSONArray checklist=job(id).getJSONObject("completion_requirements").getJSONArray("checklist");for(int i=0;i<checklist.length();i++)answers.put(checklist.getJSONObject(i).getString("id"),1);changes.put("answers",answers);
    if(job(id).optString("delivery_mode").equals("ask"))changes.put("delivery_index",3);
    peer("PATCH","/api/appointments/"+id+"/joint-draft/",new JSONObject().put("changes",changes).put("base",basis));
    await("Signature and recipient shared",()->field("Nome de quem recebeu o serviço").equals("Recebedor QA"));
    await("No active draft request",()->!active.running);
    button("Confirmar conclusão");h.screenshot("collaboration-before-completion.png");dialog("Confirmar");await("Closed for everyone",()->job(id).optString("status").equals("completed"));
    assertEquals("completed",((JSONObject)peer("GET","/api/appointments/"+id+"/",null)).getString("status"));h.screenshot("collaboration-completed.png");
  }
  public void testSoloHasAnotherOrderAndDoesNotStartTheOtherTechnician() throws Exception {
    int id=fixture("solo");start(id,false);JSONObject own=job(id);assertEquals("solo",own.getString("execution_mode"));
    JSONArray jobs=(JSONArray)peer("GET","/api/appointments/?start="+android.net.Uri.encode(own.getString("starts_at"))+"&end="+android.net.Uri.encode(own.getString("ends_at")),null);JSONObject other=null;for(int i=0;i<jobs.length();i++){JSONObject row=jobs.getJSONObject(i);if(row.optString("execution_group").equals(own.getString("execution_group")))other=row;}
    assertNotNull(other);assertTrue(other.getInt("id")!=id);assertEquals("scheduled",other.getString("status"));assertEquals("solo",other.getString("execution_mode"));h.screenshot("collaboration-solo.png");
  }
  public void testChecklistMergeKeepsTypingWithoutRevertingPartnersOtherAnswer() throws Exception {
    JSONObject basis=new JSONObject("{answers:{a:0,b:0}}"),sent=new JSONObject("{answers:{a:1,b:0}}"),live=new JSONObject("{answers:{a:2,b:0}}"),remote=new JSONObject("{answers:{a:1,b:1}}"),next=SharedCompletion.copy(live),base=SharedCompletion.copy(basis);
    SharedCompletion.mergeAnswers(next,base,live,sent,basis,remote,true,false);
    assertEquals(2,next.getJSONObject("answers").getInt("a"));assertEquals(1,next.getJSONObject("answers").getInt("b"));assertTrue(SharedCompletion.same(remote,base));
    live=SharedCompletion.copy(sent);next=SharedCompletion.copy(live);base=SharedCompletion.copy(basis);remote=new JSONObject("{answers:{a:2,b:1}}");
    SharedCompletion.mergeAnswers(next,base,live,sent,basis,remote,false,true);
    assertEquals(1,next.getJSONObject("answers").getInt("a"));assertEquals(1,next.getJSONObject("answers").getInt("b"));assertEquals(0,base.getJSONObject("answers").getInt("a"));assertEquals(1,base.getJSONObject("answers").getInt("b"));
  }
  String signature() throws Exception {Bitmap image=Bitmap.createBitmap(500,150,Bitmap.Config.ARGB_8888);Canvas canvas=new Canvas(image);canvas.drawColor(Color.WHITE);Paint ink=new Paint();ink.setColor(Color.BLACK);ink.setStrokeWidth(6);canvas.drawLine(30,90,120,30,ink);canvas.drawLine(120,30,250,100,ink);canvas.drawLine(250,100,420,20,ink);ByteArrayOutputStream out=new ByteArrayOutputStream();image.compress(Bitmap.CompressFormat.PNG,100,out);image.recycle();return "data:image/png;base64,"+android.util.Base64.encodeToString(out.toByteArray(),android.util.Base64.NO_WRAP);}
}
