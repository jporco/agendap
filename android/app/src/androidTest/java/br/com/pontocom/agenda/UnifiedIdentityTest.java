package br.com.pontocom.agenda;

import android.app.Instrumentation;
import android.content.Intent;
import android.text.method.PasswordTransformationMethod;
import android.view.View;
import android.view.ViewGroup;
import android.widget.EditText;
import android.widget.ImageButton;
import android.widget.TextView;
import androidx.test.platform.app.InstrumentationRegistry;
import junit.framework.TestCase;
import org.json.JSONObject;

public class UnifiedIdentityTest extends TestCase {
  public void testSharedPdfNamePreservesCommercialLettersAndZeros() {
    android.content.Context context=InstrumentationRegistry.getInstrumentation().getTargetContext();
    android.net.Uri uri=android.net.Uri.parse("content://"+context.getPackageName()+".photo/report-AT0026001.pdf");
    assertEquals("application/pdf",context.getContentResolver().getType(uri));
    try(android.database.Cursor cursor=context.getContentResolver().query(uri,null,null,null,null)) {
      assertNotNull(cursor);assertTrue(cursor.moveToFirst());
      assertEquals("report-AT0026001.pdf",cursor.getString(cursor.getColumnIndexOrThrow(android.provider.OpenableColumns.DISPLAY_NAME)));
    }
  }
  public void testCommercialNumberAndPrefixDoNotChangeInternalId() throws Exception {
    JSONObject job=new JSONObject().put("id",61).put("report_number",54).put("identifier","0026001");
    assertEquals("0026001",AppointmentIdentity.of(job));
    assertEquals(61,job.getInt("id"));
    assertEquals(54,job.getInt("report_number"));
    job.put("identifier","AT0026001");
    assertEquals("AT0026001",AppointmentIdentity.of(job));
  }
  public void testOldCacheFallbackPreservesZerosAndNeverUsesReportCounter() throws Exception {
    JSONObject job=new JSONObject().put("id",61).put("report_number",54);
    assertEquals("00061",AppointmentIdentity.of(job));
    job.put("appointment_number",26001).put("number_prefix","AT").put("number_width",7);
    assertEquals("AT0026001",AppointmentIdentity.of(job));
    job.put("identifier",JSONObject.NULL);
    assertEquals("AT0026001",AppointmentIdentity.of(job));
  }
  boolean contains(View node,String text) {
    if(node instanceof TextView&&text.contentEquals(((TextView)node).getText()))return true;
    if(node instanceof ViewGroup)for(int i=0;i<((ViewGroup)node).getChildCount();i++)if(contains(((ViewGroup)node).getChildAt(i),text))return true;
    return false;
  }
  public void testNativeDetailAndPasswordToggle() throws Exception {
    Instrumentation instrument=InstrumentationRegistry.getInstrumentation();
    MainActivity activity=(MainActivity)instrument.startActivitySync(new Intent(instrument.getTargetContext(),MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
    try {
      instrument.runOnMainSync(()->{
        JSONObject job=new JSONObject();
        try {job.put("id",61).put("identifier","0026001").put("report_number",54).put("status","completed").put("starts_at","2026-10-10T17:00:00-03:00").put("ends_at","2026-10-10T18:00:00-03:00");}catch(Exception e){throw new RuntimeException(e);}
        activity.detail(job);
        assertTrue(contains(activity.getWindow().getDecorView(),"Atendimento #0026001"));
        assertFalse(contains(activity.getWindow().getDecorView(),"Atendimento #61"));
        activity.login();
        EditText input=activity.passwordField("Senha QA","Abcd1234!");
        input.setSelection(3);
        assertTrue(input.getTransformationMethod() instanceof PasswordTransformationMethod);
        ViewGroup row=(ViewGroup)input.getParent();ImageButton eye=(ImageButton)row.getChildAt(1);
        assertEquals("Mostrar senha",eye.getContentDescription());
        eye.performClick();
        assertFalse(input.getTransformationMethod() instanceof PasswordTransformationMethod);
        assertEquals("Abcd1234!",input.getText().toString());assertEquals(3,input.getSelectionStart());
        assertEquals("Ocultar senha",eye.getContentDescription());
        eye.performClick();
        assertTrue(input.getTransformationMethod() instanceof PasswordTransformationMethod);
        assertEquals("Abcd1234!",input.getText().toString());
      });
    }finally{instrument.runOnMainSync(activity::finish);}
  }
}
