package br.com.pontocom.agenda;

import android.app.AlertDialog;
import android.app.Instrumentation;
import android.content.Context;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.Rect;
import android.os.Build;
import android.view.Choreographer;
import android.view.View;
import android.view.ViewGroup;
import android.widget.ScrollView;
import android.widget.TextView;
import androidx.test.platform.app.InstrumentationRegistry;
import java.io.File;
import java.io.FileOutputStream;
import java.lang.reflect.Field;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import junit.framework.TestCase;
import org.json.JSONArray;
import org.json.JSONObject;

public class ChecklistUiTest extends TestCase {
  final Instrumentation instrument=InstrumentationRegistry.getInstrumentation();
  MainActivity activity;
  final int job=919941;
  final String question="Perguntou ao cliente se precisa de algo mais antes de encerrar o atendimento?";
  void set(String name,Object value) throws Exception {Field f=MainActivity.class.getDeclaredField(name);f.setAccessible(true);f.set(activity,value);}
  View find(View root,String label) {
    if(label.equals(root.getContentDescription()) || root instanceof TextView && label.contentEquals(((TextView)root).getText()))return root;
    if(root instanceof ViewGroup)for(int i=0;i<((ViewGroup)root).getChildCount();i++){View found=find(((ViewGroup)root).getChildAt(i),label);if(found!=null)return found;}
    return null;
  }
  void collect(View root,List<ChecklistAnswer> groups) {
    if(root instanceof ChecklistAnswer)groups.add((ChecklistAnswer)root);
    else if(root instanceof ViewGroup)for(int i=0;i<((ViewGroup)root).getChildCount();i++)collect(((ViewGroup)root).getChildAt(i),groups);
  }
  protected void setUp() throws Exception {
    assertTrue(Build.HARDWARE.contains("ranchu") || Build.HARDWARE.contains("goldfish"));
    Context context=instrument.getTargetContext();context.stopService(new Intent(context,DispatchService.class));new Vault(context).clearSession();
    activity=(MainActivity)instrument.startActivitySync(new Intent(context,MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
  }
  protected void tearDown(){instrument.runOnMainSync(activity::finish);}
  public void testBorderedDynamicChecklistKeepsLegacyAnswersAndValidation() throws Exception {
    Vault vault=new Vault(instrument.getTargetContext());
    vault.draft(job,new JSONObject().put("answers",new JSONObject().put("required",1).put("optional",2)).toString());
    for(boolean dark:new boolean[]{false,true}) {
      instrument.runOnMainSync(()->{
        try {
          set("dark",dark);
          set("selected",activity.json("id",job,"identifier","QA-checklist","delivery_mode","none","photo_count",0,
              "completion_requirements",activity.json("minimum_photos",0,"require_signature",false,"require_recipient_document",false,
                  "checklist",new JSONArray().put(activity.json("id","required","label",question,"required",true)).put(activity.json("id","optional","label","Cliente recebeu as orientações?","required",false)))));
          activity.finishForm();
        }catch(Exception e){throw new RuntimeException(e);}
      });
      instrument.waitForIdleSync();
      List<ChecklistAnswer> groups=new ArrayList<>();
      collect(activity.findViewById(android.R.id.content),groups);
      assertEquals(2,groups.size());assertEquals(1,groups.get(0).selection());assertEquals(2,groups.get(1).selection());
      View area=find(activity.findViewById(android.R.id.content),"Área do checklist de conclusão");
      assertNotNull(area);assertNotNull(area.getBackground());assertTrue(area.getHeight()>groups.get(0).getHeight()+groups.get(1).getHeight());
      TextView label=(TextView)find(area,"1. "+question);
      assertNull(label.getEllipsize());assertTrue(label.getLineCount()>1);
      assertTrue(groups.get(0).getChildAt(0).getHeight()>=48*activity.getResources().getDisplayMetrics().density);
      instrument.runOnMainSync(()->{
        ScrollView scroll=(ScrollView)area.getParent().getParent();scroll.scrollTo(0,area.getTop()-20);
      });
      instrument.waitForIdleSync();
      CountDownLatch frames=new CountDownLatch(1);
      instrument.runOnMainSync(()->Choreographer.getInstance().postFrameCallback(first->
          Choreographer.getInstance().postFrameCallback(second->
              Choreographer.getInstance().postFrameCallback(third->frames.countDown()))));
      assertTrue("Checklist frame rendered",frames.await(3,TimeUnit.SECONDS));
      instrument.waitForIdleSync();
      Rect bounds=new Rect();
      assertTrue(area.getGlobalVisibleRect(bounds));
      assertTrue("Checklist visible in viewport",bounds.height()>=area.getHeight()-2);
      // Let the Android activity/window transition settle before visual evidence.
      android.os.SystemClock.sleep(350);
      Bitmap screenshot=instrument.getUiAutomation().takeScreenshot();
      try(FileOutputStream out=new FileOutputStream(new File(instrument.getTargetContext().getExternalFilesDir(null),dark ? "checklist-dark.png":"checklist-light.png"))){screenshot.compress(Bitmap.CompressFormat.PNG,100,out);}
      screenshot.recycle();
      instrument.runOnMainSync(()->{
        groups.get(0).selection(2);
        find(activity.findViewById(android.R.id.content),"Confirmar conclusão").performClick();
      });
      Field field=MainActivity.class.getDeclaredField("errorDialog");field.setAccessible(true);
      AlertDialog error=(AlertDialog)field.get(activity);
      assertTrue(error.isShowing());assertTrue(((TextView)error.findViewById(android.R.id.message)).getText().toString().contains("Confirme o item obrigatório"));
      final AlertDialog requiredError=error;
      instrument.runOnMainSync(()->{
        requiredError.dismiss();groups.get(0).selection(0);
        find(activity.findViewById(android.R.id.content),"Confirmar conclusão").performClick();
      });
      error=(AlertDialog)field.get(activity);
      assertTrue(((TextView)error.findViewById(android.R.id.message)).getText().toString().contains("Responda todos os itens"));
      final AlertDialog unanswered=error;
      instrument.runOnMainSync(()->{unanswered.dismiss();groups.get(0).selection(1);activity.finishForm();});
      instrument.waitForIdleSync();
      JSONObject saved=new JSONObject(vault.draft(job)).getJSONObject("answers");
      assertEquals(1,saved.getInt("required"));assertEquals(2,saved.getInt("optional"));
    }
    instrument.runOnMainSync(()->{
      try {set("selected",activity.json("id",919942,"completion_requirements",activity.json("checklist",new JSONArray())));activity.finishForm();}
      catch(Exception e){throw new RuntimeException(e);}
    });
    assertNull(find(activity.findViewById(android.R.id.content),"Área do checklist de conclusão"));
  }
}
