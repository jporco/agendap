package br.com.pontocom.agenda;

import android.app.Instrumentation;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.view.View;
import android.view.ViewGroup;
import android.widget.TextView;
import androidx.test.platform.app.InstrumentationRegistry;
import java.lang.reflect.Field;
import junit.framework.TestCase;

/** Synthetic data only, no server calls or delivery. */
public class ServiceOrderUiTest extends TestCase {
  boolean contains(View root,String text){
    if(root instanceof TextView && text.contentEquals(((TextView)root).getText()))return true;
    if(root instanceof ViewGroup)for(int i=0;i<((ViewGroup)root).getChildCount();i++)if(contains(((ViewGroup)root).getChildAt(i),text))return true;
    return false;
  }
  public void testServiceOrderLabelsKeepIdentifierAndDeliveryPolicy() throws Exception {
    assertTrue(Build.HARDWARE.contains("ranchu")||Build.HARDWARE.contains("goldfish"));
    Instrumentation instrument=InstrumentationRegistry.getInstrumentation();
    Context context=instrument.getTargetContext();context.stopService(new Intent(context,DispatchService.class));new Vault(context).clearSession();
    MainActivity activity=(MainActivity)instrument.startActivitySync(new Intent(context,MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
    try{
      Field selected=MainActivity.class.getDeclaredField("selected");selected.setAccessible(true);
      instrument.runOnMainSync(()->{
        try{
          org.json.JSONObject job=activity.json("id",919951,"identifier","0026006","status","completed","delivery_mode","email","client_email","client@example.invalid",
              "completion_requirements",activity.json("minimum_photos",0,"require_signature",false,"require_recipient_document",false));
          activity.detail(job);
          View root=activity.findViewById(android.R.id.content);
          assertTrue(contains(root,"Atendimento #0026006"));
          assertTrue(contains(root,"Compartilhar ordem de serviço do cliente"));
          assertFalse(contains(root,"Compartilhar relatório do cliente"));
          selected.set(activity,job);activity.finishForm();
          root=activity.findViewById(android.R.id.content);
          assertTrue(contains(root,"Envio automático da ordem de serviço do cliente: client@example.invalid"));
          assertTrue(contains(root,"O envio da ordem de serviço interna segue a configuração da empresa, independentemente da escolha acima."));
        }catch(Exception e){throw new RuntimeException(e);}
      });
    }finally{instrument.runOnMainSync(activity::finish);context.stopService(new Intent(context,DispatchService.class));}
  }
}
