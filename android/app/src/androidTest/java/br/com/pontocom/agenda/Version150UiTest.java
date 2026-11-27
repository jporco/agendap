package br.com.pontocom.agenda;

import android.app.*;
import android.content.*;
import android.view.*;
import android.widget.*;
import androidx.test.platform.app.InstrumentationRegistry;
import java.io.*;
import java.lang.reflect.Field;
import java.util.*;
import junit.framework.TestCase;
import org.json.*;

public class Version150UiTest extends TestCase {
  Button button(View node,String text){if(node instanceof Button && ((Button)node).getText().toString().contains(text))return (Button)node;if(node instanceof ViewGroup)for(int i=0;i<((ViewGroup)node).getChildCount();i++){Button found=button(((ViewGroup)node).getChildAt(i),text);if(found!=null)return found;}return null;}
  public void testDayNavigationContainedAttachmentsPendingAndContacts() throws Exception {
    Instrumentation instrument=InstrumentationRegistry.getInstrumentation();Context context=instrument.getTargetContext();Vault vault=new Vault(context);
    vault.put("server","http://10.0.2.2:8021");vault.put("api_key","android-qa-key-only-not-for-production-123456789");Api api=new Api(vault);
    JSONObject auth=(JSONObject)api.request("POST","/api/mobile/login/",new JSONObject().put("username","mobileqa").put("password","QA-only-test-934873!").put("api_key",vault.get("api_key")));
    vault.put("token",auth.getString("token"));vault.put("user",auth.getJSONObject("user").toString());
    MainActivity activity=(MainActivity)instrument.startActivitySync(new Intent(context,MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
    Field busy=MainActivity.class.getDeclaredField("busy");busy.setAccessible(true);Thread.sleep(700);long deadline=System.currentTimeMillis()+15000;while(busy.getBoolean(activity)&&System.currentTimeMillis()<deadline)Thread.sleep(50);instrument.waitForIdleSync();context.stopService(new Intent(context,DispatchService.class));
    Field listDate=MainActivity.class.getDeclaredField("listDate");listDate.setAccessible(true);
    long now=System.currentTimeMillis();String today=activity.dayKey(now),tomorrow=activity.dayKey(now+86400000L);
    JSONObject current=new JSONObject().put("id",987001).put("status","scheduled").put("starts_at",Gps.iso(now)).put("ends_at",Gps.iso(now+3600000)).put("client_name","Cliente do dia selecionado").put("client_address","Rua QA, 42").put("attachment_count",2);
    JSONObject previous=new JSONObject(current.toString()).put("id",987002).put("client_name","Cliente pendente antigo").put("starts_at",Gps.iso(now-86400000L)).put("ends_at",Gps.iso(now-82800000L)).put("status","paused");
    vault.put("cache-"+today,new JSONObject().put("appointments",new JSONArray().put(current)).put("pending_appointments",new JSONArray().put(previous)).toString());
    vault.put("cache-"+tomorrow,new JSONObject().put("appointments",new JSONArray()).put("pending_appointments",new JSONArray().put(previous)).toString());
    instrument.runOnMainSync(()->{try{listDate.set(activity,today);}catch(Exception e){throw new RuntimeException(e);}activity.showList(false);View root=activity.findViewById(android.R.id.content);assertNull(button(root,"Opções"));assertNotNull(button(root,"⚙"));Button card=button(root,"Cliente do dia selecionado"),files=button(root,"Fotos e anexos (2)");assertNotNull(card);assertSame(card.getParent(),files.getParent());assertNull(button(root,"Cliente pendente antigo"));button(root,"Pendências de dias anteriores").performClick();assertNotNull(button(activity.findViewById(android.R.id.content),"Cliente pendente antigo"));});
    instrument.runOnMainSync(()->{try{listDate.set(activity,tomorrow);}catch(Exception e){throw new RuntimeException(e);}activity.showList(false);View root=activity.findViewById(android.R.id.content);assertNull(button(root,"Cliente do dia selecionado"));assertNotNull(button(root,"Hoje"));assertNotNull(button(root,"‹"));assertNotNull(button(root,"›"));});
    assertEquals("https://agenda.cominformatica.com",Api.normalize("agenda.cominformatica.com"));assertEquals("http://10.1.1.6:8019",Api.normalize("10.1.1.6:8019"));
    instrument.runOnMainSync(()->{activity.screen("Contatos QA","");activity.contactDetails(activity.json("client_address","Rua QA, 42","client_phone","(53) 99999-8888","client_email","qa@example.invalid"));});
    File output=new File(context.getFilesDir(),"report-1.pdf");try(FileOutputStream stream=new FileOutputStream(output)){stream.write("%PDF-1.4\n".getBytes("UTF-8"));}
    android.net.Uri uri=android.net.Uri.parse("content://"+context.getPackageName()+".photo/report-1.pdf");assertEquals("application/pdf",context.getContentResolver().getType(uri));try(InputStream input=context.getContentResolver().openInputStream(uri)){assertTrue(input.read()>=0);}
    try{context.getContentResolver().openOutputStream(uri);fail("Report must be read-only");}catch(FileNotFoundException expected){}
    instrument.runOnMainSync(activity::finish);
  }
}
