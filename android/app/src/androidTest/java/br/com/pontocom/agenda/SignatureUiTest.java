package br.com.pontocom.agenda;

import android.app.*;
import android.content.*;
import android.content.pm.ActivityInfo;
import android.graphics.*;
import android.view.*;
import android.widget.*;
import androidx.test.platform.app.InstrumentationRegistry;
import java.util.*;
import junit.framework.TestCase;

public class SignatureUiTest extends TestCase {
  Button firstButton(View view){
    if(view instanceof Button && ((Button)view).getText().toString().contains("Cliente QA"))return (Button)view;
    if(view instanceof ViewGroup)for(int i=0;i<((ViewGroup)view).getChildCount();i++){Button found=firstButton(((ViewGroup)view).getChildAt(i));if(found!=null)return found;}
    return null;
  }
  public void testCurrentAndLateBorders() throws Exception {
    Instrumentation instrument=InstrumentationRegistry.getInstrumentation();Context context=instrument.getTargetContext();new Vault(context).put("theme","dark");
    MainActivity activity=(MainActivity)instrument.startActivitySync(new Intent(context,MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));instrument.waitForIdleSync();
    for(String state:new String[]{"working","scheduled"}){
      org.json.JSONObject job=new org.json.JSONObject().put("id",1).put("status",state).put("starts_at",Gps.iso(System.currentTimeMillis()-30*60000)).put("ends_at",Gps.iso(System.currentTimeMillis()+30*60000)).put("client_name","Cliente QA").put("client_address","Endereço QA");
      instrument.runOnMainSync(()->{activity.screen("Bordas QA","");activity.jobButton(job);android.graphics.drawable.Drawable drawable=((View)firstButton(activity.findViewById(android.R.id.content)).getParent()).getBackground();Bitmap bitmap=Bitmap.createBitmap(200,100,Bitmap.Config.ARGB_8888);drawable.setBounds(0,0,200,100);drawable.draw(new Canvas(bitmap));assertEquals(Color.parseColor(state.equals("scheduled")?"#FF817D":"#84B9FF"),bitmap.getPixel(1,50));bitmap.recycle();});
    }
    instrument.runOnMainSync(activity::finish);context.stopService(new Intent(context,DispatchService.class));
  }
  void click(View view,String text){
    if(view instanceof Button && ((Button)view).getText().toString().equals(text)){view.performClick();return;}
    if(view instanceof ViewGroup)for(int i=0;i<((ViewGroup)view).getChildCount();i++)click(((ViewGroup)view).getChildAt(i),text);
  }
  SignatureView pad(View view){
    if(view instanceof SignatureView)return (SignatureView)view;
    if(view instanceof ViewGroup)for(int i=0;i<((ViewGroup)view).getChildCount();i++){SignatureView found=pad(((ViewGroup)view).getChildAt(i));if(found!=null)return found;}
    return null;
  }
  void draw(SignatureView pad){
    long at=android.os.SystemClock.uptimeMillis();pad.onTouchEvent(MotionEvent.obtain(at,at,0,30,40,0));
    for(int x=40;x<230;x+=10)pad.onTouchEvent(MotionEvent.obtain(at,at+x,2,x,50+x%60,0));
    pad.onTouchEvent(MotionEvent.obtain(at,at+250,1,240,60,0));
  }
  public void testLandscapeCancelAndAcceptWithoutChangingOriginalUntilAccepted() throws Exception {
    Instrumentation instrument=InstrumentationRegistry.getInstrumentation();Context context=instrument.getTargetContext();
    Vault vault=new Vault(context);vault.put("theme","dark");
    MainActivity activity=(MainActivity)instrument.startActivitySync(new Intent(context,MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));instrument.waitForIdleSync();
    instrument.runOnMainSync(()->activity.setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED));Thread.sleep(700);
    SignatureView[] original={null};Dialog[] dialog={null};String[] committed={""};int[] notifications={0};
    instrument.runOnMainSync(()->{
      activity.screen("Assinatura QA","");original[0]=new SignatureView(activity);original[0].layout(0,0,300,140);draw(original[0]);committed[0]=original[0].encode();
      original[0].changed=()->{notifications[0]++;committed[0]=original[0].encode();};dialog[0]=activity.fullSignature(original[0]);
    });
    Thread.sleep(900);instrument.waitForIdleSync();
    assertEquals(ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE,activity.getRequestedOrientation());
    instrument.runOnMainSync(()->{View root=dialog[0].getWindow().getDecorView();assertTrue(root.getWidth()>root.getHeight());pad(root).clear();draw(pad(root));click(root,"Cancelar");});
    assertFalse(dialog[0].isShowing());assertEquals(0,notifications[0]);assertTrue(committed[0].startsWith("data:image/png;base64,"));
    Thread.sleep(900);instrument.runOnMainSync(()->dialog[0]=activity.fullSignature(original[0]));Thread.sleep(900);instrument.waitForIdleSync();
    instrument.runOnMainSync(()->{View root=dialog[0].getWindow().getDecorView();pad(root).clear();draw(pad(root));click(root,"Aceitar");});
    instrument.waitForIdleSync();
    assertFalse(dialog[0].isShowing());assertEquals(1,notifications[0]);assertTrue(committed[0].startsWith("data:image/png;base64,"));
    assertEquals(ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED,activity.getRequestedOrientation());
    instrument.runOnMainSync(activity::finish);context.stopService(new Intent(context,DispatchService.class));
  }
}
