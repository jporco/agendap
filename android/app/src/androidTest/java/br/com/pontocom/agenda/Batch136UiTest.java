package br.com.pontocom.agenda;

import android.app.Instrumentation;
import android.content.*;
import android.os.Build;
import android.view.*;
import android.widget.*;
import androidx.test.platform.app.InstrumentationRegistry;
import java.lang.reflect.Field;
import java.util.UUID;
import junit.framework.TestCase;
import org.json.*;

/** Synthetic hierarchy only; no operational account, API call, or message send. */
public class Batch136UiTest extends TestCase {
  Instrumentation instrument;Context context;Vault vault;MainActivity activity;
  void set(String name,Object value)throws Exception{Field f=MainActivity.class.getDeclaredField(name);f.setAccessible(true);f.set(activity,value);}
  TextView text(View view,String value){if(view instanceof TextView&&value.contentEquals(((TextView)view).getText()))return(TextView)view;if(view instanceof ViewGroup)for(int i=0;i<((ViewGroup)view).getChildCount();i++){TextView match=text(((ViewGroup)view).getChildAt(i),value);if(match!=null)return match;}return null;}
  View root(){return activity.findViewById(android.R.id.content);}
  @Override protected void setUp()throws Exception{
    assertTrue(Build.HARDWARE.contains("ranchu")||Build.HARDWARE.contains("goldfish"));instrument=InstrumentationRegistry.getInstrumentation();context=instrument.getTargetContext();context.stopService(new Intent(context,DispatchService.class));vault=new Vault(context);vault.clearSession();vault.put("server","http://127.0.0.1:1");
    JSONObject user=new JSONObject().put("id",1360).put("username","qa136").put("first_name","Técnico QA").put("is_technician",true).put("capabilities",new JSONObject().put("execute_appointments",true).put("update_client_contacts",true));vault.put("user",user.toString());
    activity=(MainActivity)instrument.startActivitySync(new Intent(context,MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));set("user",user);
  }
  @Override protected void tearDown(){if(activity!=null)instrument.runOnMainSync(activity::finish);context.stopService(new Intent(context,DispatchService.class));vault.clearSession();}
  public void testAbsenceOkOnlyPersistsReadReceipt()throws Exception{
    String account=NotificationRoutes.account(vault),id=UUID.randomUUID().toString();JSONObject row=new JSONObject().put("id",id).put("sender",1).put("sender_name","Gerência QA").put("absence_technician",1360).put("subject","Férias registrada").put("body","De 10/11/2037 até 20/11/2037. Marcado por Gerência QA.").put("state","active").put("can_reply",true).put("created_at",Gps.iso(System.currentTimeMillis()));
    vault.put(TeamMessages.key(account,"cache"),new JSONArray().put(row).toString());vault.put(TeamMessages.key(account,"outbox"),"[]");
    instrument.runOnMainSync(()->{TeamMessages.render(activity,id);assertNotNull(text(root(),"OK"));assertNotNull(text(root(),"Responder a Gerência QA"));text(root(),"OK").performClick();});
    assertEquals(0,new JSONArray(vault.get(TeamMessages.key(account,"outbox"))).length());
    JSONObject receipt=new JSONObject(vault.get(TeamMessages.key(account,"receipts"))).getJSONObject(id);assertTrue(receipt.has("viewed_at"));
  }
  public void testFixedEmailShowsRecipientAndEditableOnceOrPermanent()throws Exception{
    JSONObject job=new JSONObject().put("id",1360).put("technician",1360).put("status","working").put("identifier","QA1360").put("client_email","cliente@example.invalid").put("client_contact_version",4).put("delivery_mode","email").put("completion_requirements",new JSONObject().put("minimum_photos",0).put("require_signature",false).put("require_recipient_document",false));set("selected",job);
    instrument.runOnMainSync(()->{activity.finishForm();TextView email=text(root(),"cliente@example.invalid");assertNotNull(email);assertTrue(email instanceof EditText);assertTrue(email.isEnabled());});
  }
}
