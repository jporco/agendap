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

/** No network, microphone or operational records; isolated emulator only. */
public class RecipientDocumentTest extends TestCase {
  public void testEmptyDocumentOnlyAcceptedWhenOptionalAndNonemptyStillValidated() {
    assertTrue(Documents.validForCompletion("CPF", "", false));
    assertTrue(Documents.validForCompletion("", "   ", false));
    assertFalse(Documents.validForCompletion("CPF", "", true));
    for(boolean required : new boolean[]{false,true}) {
      assertTrue(Documents.validForCompletion("CPF", "529.982.247-25", required));
      assertTrue(Documents.validForCompletion("RG", "12345678", required));
      assertTrue(Documents.validForCompletion("CNPJ", "04.252.011/0001-10", required));
      assertFalse(Documents.validForCompletion("CPF", "11111111111", required));
      assertFalse(Documents.validForCompletion("RG", "-", required));
    }
  }
  private View find(View root, String label) {
    if(label.equals(root.getContentDescription()) || root instanceof TextView && label.contentEquals(((TextView)root).getText())) return root;
    if(root instanceof ViewGroup) for(int i=0;i<((ViewGroup)root).getChildCount();i++) {
      View found=find(((ViewGroup)root).getChildAt(i),label); if(found!=null)return found;
    }
    return null;
  }
  public void testNativeCompletionLabelsFollowPolicyWithoutChangingSignature() throws Exception {
    assertTrue(Build.HARDWARE.contains("ranchu") || Build.HARDWARE.contains("goldfish"));
    Instrumentation instrument=InstrumentationRegistry.getInstrumentation();
    Context context=instrument.getTargetContext();context.stopService(new Intent(context,DispatchService.class));
    new Vault(context).clearSession();
    MainActivity activity=(MainActivity)instrument.startActivitySync(new Intent(context,MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
    try {
      Field selected=MainActivity.class.getDeclaredField("selected");selected.setAccessible(true);
      instrument.runOnMainSync(()->{
        try {
          for(boolean required : new boolean[]{false,true}) {
            selected.set(activity,activity.json("id",919921,"identifier","QA-document","delivery_mode","none",
                "completion_requirements",activity.json("minimum_photos",0,"require_signature",true,"require_recipient_document",required)));
            activity.finishForm();
            View root=activity.findViewById(android.R.id.content);
            assertNotNull(find(root,required ? "Número do documento *" : "Número do documento (opcional)"));
            assertNotNull(find(root,"Assinatura do recebedor *"));
          }
        } catch(Exception error) {throw new RuntimeException(error);}
      });
    } finally {instrument.runOnMainSync(activity::finish);context.stopService(new Intent(context,DispatchService.class));}
  }
}
