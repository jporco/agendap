package br.com.pontocom.agenda;

import android.app.Activity;
import android.content.*;
import android.view.*;
import android.widget.*;
import androidx.test.platform.app.InstrumentationRegistry;
import java.util.*;
import junit.framework.TestCase;
import org.json.*;

public class NewWorkflowUiTest extends TestCase {
  private void collect(View v,List<EditText> result){if(v instanceof EditText)result.add((EditText)v);if(v instanceof ViewGroup){ViewGroup group=(ViewGroup)v;for(int i=0;i<group.getChildCount();i++)collect(group.getChildAt(i),result);}}
  private SignatureView signature(View v){if(v instanceof SignatureView)return (SignatureView)v;if(v instanceof ViewGroup){ViewGroup group=(ViewGroup)v;for(int i=0;i<group.getChildCount();i++){SignatureView found=signature(group.getChildAt(i));if(found!=null)return found;}}return null;}
  public void testDraftSurvivesReturnAndAutomaticConnection() throws Exception {
    android.app.Instrumentation instrument=InstrumentationRegistry.getInstrumentation();Context context=instrument.getTargetContext();Vault vault=new Vault(context);
    vault.put("server","http://10.0.2.2:8021");vault.put("api_key","android-qa-key-only-not-for-production-123456789");Api api=new Api(vault);
    JSONObject auth=(JSONObject)api.request("POST","/api/mobile/login/",new JSONObject().put("username","mobileqa").put("password","QA-only-test-934873!").put("api_key",vault.get("api_key")));
    vault.put("token",auth.getString("token"));vault.put("user",auth.getJSONObject("user").toString());
    JSONObject clients=(JSONObject)api.request("POST","/api/clients/search/",new JSONObject().put("q","Android QA").put("page",1));JSONArray services=(JSONArray)api.request("GET","/api/services/",null);
    long start=System.currentTimeMillis()+60L*86400000;start=start/60000*60000;
    JSONObject booked=null;
    for(int attempt=0;attempt<15;attempt++){
      try{booked=(JSONObject)api.request("POST","/api/appointments/",new JSONObject().put("client",clients.getJSONArray("results").getJSONObject(0).getInt("id")).put("service",services.getJSONObject(0).getInt("id")).put("technician",auth.getJSONObject("user").getInt("id")).put("starts_at",Gps.iso(start)).put("ends_at",Gps.iso(start+3600000)).put("description","Teste isolado de rascunho"));break;}catch(Api.Failure e){if(e.status!=400)throw e;start+=86400000L;}
    }
    assertNotNull(booked);final JSONObject job=booked;
    MainActivity activity=(MainActivity)instrument.startActivitySync(new Intent(context,MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
    instrument.waitForIdleSync();
    java.lang.reflect.Field busy=MainActivity.class.getDeclaredField("busy");busy.setAccessible(true);long deadline=System.currentTimeMillis()+10000;while(busy.getBoolean(activity)&&System.currentTimeMillis()<deadline)Thread.sleep(50);instrument.waitForIdleSync();
    instrument.runOnMainSync(()->{activity.detail(job);activity.finishForm();});instrument.waitForIdleSync();
    instrument.runOnMainSync(()->{List<EditText> fields=new ArrayList<>();collect(activity.findViewById(android.R.id.content),fields);assertEquals(4,fields.size());fields.get(0).setText("Descrição preservada ao corrigir foto");fields.get(1).setText("Observação interna preservada");fields.get(2).setText("Recebedor QA");fields.get(3).setText("12345678");});
    android.app.Dialog[] signing={null};
    instrument.runOnMainSync(()->{assertNull(signature(activity.findViewById(android.R.id.content)));click(activity.findViewById(android.R.id.content),"⛶  Assinar em tela cheia");signing[0]=activity.signatureDialog;assertNotNull(signing[0]);});
    Thread.sleep(800);instrument.waitForIdleSync();
    instrument.runOnMainSync(()->{assertTrue(signing[0].isShowing());click(signing[0].getWindow().getDecorView(),"Cancelar");});Thread.sleep(700);
    // Commit through the actual fullscreen flow; the conclusion has no touch pad.
    SignatureView[] pad={null};
    instrument.runOnMainSync(()->{click(activity.findViewById(android.R.id.content),"⛶  Assinar em tela cheia");signing[0]=activity.signatureDialog;});
    Thread.sleep(700);instrument.waitForIdleSync();
    instrument.runOnMainSync(()->{pad[0]=signature(signing[0].getWindow().getDecorView());long time=android.os.SystemClock.uptimeMillis();pad[0].onTouchEvent(MotionEvent.obtain(time,time,MotionEvent.ACTION_DOWN,20,50,0));for(int x=30;x<250;x+=15)pad[0].onTouchEvent(MotionEvent.obtain(time,time+x,MotionEvent.ACTION_MOVE,x,40+x%50,0));pad[0].onTouchEvent(MotionEvent.obtain(time,time+300,MotionEvent.ACTION_UP,250,70,0));click(signing[0].getWindow().getDecorView(),"Aceitar");});
    assertTrue(new JSONObject(vault.get("draft-"+job.getInt("id"))).getString("signature").startsWith("data:image/png;base64,"));
    instrument.runOnMainSync(()->{activity.detail(job);activity.finishForm();});instrument.waitForIdleSync();
    instrument.runOnMainSync(()->{List<EditText> fields=new ArrayList<>();collect(activity.findViewById(android.R.id.content),fields);assertEquals("Descrição preservada ao corrigir foto",fields.get(0).getText().toString());assertEquals("Observação interna preservada",fields.get(1).getText().toString());assertEquals("Recebedor QA",fields.get(2).getText().toString());assertEquals("12345678",fields.get(3).getText().toString());});
    instrument.runOnMainSync(()->assertNull(signature(activity.findViewById(android.R.id.content))));
    assertEquals("true",vault.get("onDuty"));
    instrument.runOnMainSync(()->activity.error(new Api.Failure(400,"Envie uma foto antes de concluir.")));
    assertEquals("true",vault.get("server_online"));
    instrument.runOnMainSync(()->activity.error(new Api.Failure(401,"Sessão expirada.")));
    assertEquals("",vault.get("draft-"+job.getInt("id")));
    assertEquals("",vault.get("token"));
    instrument.runOnMainSync(activity::finish);context.stopService(new Intent(context,DispatchService.class));
  }
  void click(View view,String text){if(view instanceof Button && ((Button)view).getText().toString().equals(text)){view.performClick();return;}if(view instanceof ViewGroup)for(int i=0;i<((ViewGroup)view).getChildCount();i++)click(((ViewGroup)view).getChildAt(i),text);}
}
