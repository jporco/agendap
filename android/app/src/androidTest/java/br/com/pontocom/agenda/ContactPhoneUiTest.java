package br.com.pontocom.agenda;

import android.app.*;
import android.content.*;
import android.graphics.Bitmap;
import android.view.*;
import android.view.accessibility.AccessibilityNodeInfo;
import android.widget.*;
import androidx.test.platform.app.InstrumentationRegistry;
import java.io.*;
import java.util.*;
import junit.framework.TestCase;

public class ContactPhoneUiTest extends TestCase {
  AccessibilityNodeInfo dialog(Instrumentation instrument,String text) {
    long limit=android.os.SystemClock.uptimeMillis()+5000;
    while(android.os.SystemClock.uptimeMillis()<limit) {
      AccessibilityNodeInfo root=instrument.getUiAutomation().getRootInActiveWindow();
      if(root!=null) {
        if(!root.findAccessibilityNodeInfosByText(text).isEmpty())return root;
        root.recycle();
      }
      android.os.SystemClock.sleep(50);
    }
    fail("Dialog not visible: "+text);return null;
  }
  void phones(View view,List<TextView> found) {
    if(view instanceof TextView && ((TextView)view).getText().toString().startsWith("☎"))found.add((TextView)view);
    if(view instanceof ViewGroup)for(int i=0;i<((ViewGroup)view).getChildCount();i++)phones(((ViewGroup)view).getChildAt(i),found);
  }
  public void testSeparateRowsAndSelectedNumberActions() throws Exception {
    Instrumentation instrument=InstrumentationRegistry.getInstrumentation();Context context=instrument.getTargetContext();Vault vault=new Vault(context);vault.clearSession();
    List<ContactPhones.Number> parsed=ContactPhones.parse("53 3242-4663 ::Celular:(53)984543456::");
    assertEquals(Intent.ACTION_DIAL,MainActivity.phoneIntent(parsed.get(0),false).getAction());
    assertEquals("+555332424663",MainActivity.phoneIntent(parsed.get(0),false).getData().getSchemeSpecificPart());
    assertEquals("https://wa.me/5553984543456",MainActivity.phoneIntent(parsed.get(1),true).getDataString());
    for(String theme:new String[]{"dark","light"}) {
      vault.put("theme",theme);
      MainActivity activity=(MainActivity)instrument.startActivitySync(new Intent(context,MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
      instrument.runOnMainSync(()->{activity.screen("Contatos","");activity.contactDetails(activity.json("client_phone","53 3242-4663 ::Celular:(53)984543456::"));List<TextView> rows=new ArrayList<>();phones(activity.findViewById(android.R.id.content),rows);assertEquals(2,rows.size());assertTrue(rows.get(0).getText().toString().contains("3242-4663"));assertFalse(rows.get(0).getText().toString().contains("98454"));assertTrue(rows.get(1).getText().toString().contains("98454-3456"));rows.get(1).performClick();});
      instrument.waitForIdleSync();
      AccessibilityNodeInfo root=dialog(instrument,"Abrir WhatsApp");
      assertFalse(root.findAccessibilityNodeInfosByText("Abrir WhatsApp").isEmpty());
      assertFalse(root.findAccessibilityNodeInfosByText("98454-3456").isEmpty());
      assertTrue(root.findAccessibilityNodeInfosByText("3242-4663").isEmpty());
      Bitmap image=instrument.getUiAutomation().takeScreenshot();try(FileOutputStream out=new FileOutputStream(new File(activity.getExternalFilesDir(null),"phone-actions-"+theme+".png"))){image.compress(Bitmap.CompressFormat.PNG,100,out);}finally{image.recycle();}
      root.findAccessibilityNodeInfosByViewId("android:id/button2").get(0).performAction(AccessibilityNodeInfo.ACTION_CLICK);root.recycle();instrument.waitForIdleSync();
      instrument.runOnMainSync(()->{activity.screen("Contatos","");activity.contactDetails(activity.json("client_phone","3242-4663"));List<TextView> rows=new ArrayList<>();phones(activity.findViewById(android.R.id.content),rows);assertEquals(1,rows.size());rows.get(0).performClick();});instrument.waitForIdleSync();
      root=dialog(instrument,"Ligar");assertTrue(root.findAccessibilityNodeInfosByText("Abrir WhatsApp").isEmpty());assertFalse(root.findAccessibilityNodeInfosByText("Ligar").isEmpty());root.findAccessibilityNodeInfosByViewId("android:id/button2").get(0).performAction(AccessibilityNodeInfo.ACTION_CLICK);root.recycle();instrument.waitForIdleSync();
      instrument.runOnMainSync(()->{activity.screen("Contatos","");activity.contactDetails(activity.json("client_phone","Nenhum"));List<TextView> rows=new ArrayList<>();phones(activity.findViewById(android.R.id.content),rows);assertEquals(0,rows.size());activity.finish();});
    }
  }
}
