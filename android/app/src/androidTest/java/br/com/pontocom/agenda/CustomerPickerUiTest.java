package br.com.pontocom.agenda;

import android.app.*;
import android.content.*;
import android.graphics.*;
import android.graphics.drawable.ColorDrawable;
import android.view.*;
import android.widget.*;
import androidx.test.platform.app.InstrumentationRegistry;
import java.io.*;
import junit.framework.TestCase;
import org.json.*;

/** Exercises the shared local/store picker on the actual native window. */
public class CustomerPickerUiTest extends TestCase {
  Instrumentation instrument=InstrumentationRegistry.getInstrumentation();
  MainActivity start(String theme) {
    Context context=instrument.getTargetContext();Vault vault=new Vault(context);
    vault.clearSession();vault.put("theme",theme);
    return (MainActivity)instrument.startActivitySync(new Intent(context,MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
  }
  void screenshot(MainActivity activity,String name) throws Exception {
    instrument.waitForIdleSync();android.os.SystemClock.sleep(350);
    String title=name.contains("-store-")?"Selecionar e importar da loja":"Selecionar cliente";
    long deadline=android.os.SystemClock.uptimeMillis()+5000;boolean visible=false;
    while(android.os.SystemClock.uptimeMillis()<deadline) {
      android.view.accessibility.AccessibilityNodeInfo root=instrument.getUiAutomation().getRootInActiveWindow();
      if(root!=null) {
        visible=!root.findAccessibilityNodeInfosByText(title).isEmpty();root.recycle();
        if(visible)break;
      }
      android.os.SystemClock.sleep(50);
    }
    assertTrue("Picker is the active visible window",visible);
    Bitmap bitmap=instrument.getUiAutomation().takeScreenshot();assertNotNull(bitmap);
    try(FileOutputStream out=new FileOutputStream(new File(activity.getExternalFilesDir(null),name+"-"+activity.getResources().getConfiguration().fontScale+".png"))){bitmap.compress(Bitmap.CompressFormat.PNG,100,out);}finally{bitmap.recycle();}
  }
  public void testLocalAndStoreRowsThemesLongListsAndCorrectSelection() throws Exception {
    for(String theme:new String[]{"dark","light"}) {
      MainActivity activity=start(theme);
      try {
        for(boolean store:new boolean[]{false,true}) {
          String[] rows=new String[store?30:3];
          rows[0]="035370 · TABELIONATO DE NOTAS\nAV. GENERAL JOÃO TELES, 1198, SALA 01 · CENTRO, Bagé, RS · 96400-030";
          rows[1]="008623 · COMÉRCIO DE SEMENTES LTDA\nRUA VISCONDE RIBEIRO DE MAGALHÃES, 2454 · PEDRA BRANCA, Bagé, RS · 96418-050";
          rows[2]="042668 · COMÉRCIO DE CONFECÇÕES LTDA\nAvenida Sete de Setembro, 842 · Centro, Bagé, RS · 96400-003";
          for(int i=3;i<rows.length;i++)rows[i]="00"+i+" · Cliente da loja "+i+"\nRua de teste, "+i+" · Centro, Cidade, RS";
          AlertDialog[] dialog={null};int[] chosen={-1};
          instrument.runOnMainSync(()->{
            activity.screen("Novo atendimento","");
            EditText query=activity.field("Pesquisar cliente na agenda","semente",android.text.InputType.TYPE_CLASS_TEXT);query.requestFocus();
            dialog[0]=activity.customerDialog(store?"Selecionar e importar da loja":"Selecionar cliente",rows,(d,index)->chosen[0]=index);
          });instrument.waitForIdleSync();android.os.SystemClock.sleep(300);
          instrument.runOnMainSync(()->{
            ListView list=dialog[0].getListView();assertEquals(rows.length,list.getCount());
            assertEquals(activity.dp(2),list.getDividerHeight());
            assertEquals(theme.equals("dark")?Color.rgb(101,128,158):Color.rgb(167,184,203),((ColorDrawable)list.getDivider()).getColor());
            assertTrue("Multiple visible clients",list.getChildCount()>=2);
            LinearLayout first=(LinearLayout)list.getChildAt(0);TextView name=(TextView)first.getChildAt(0),address=(TextView)first.getChildAt(1);
            assertTrue(name.getTypeface().isBold());assertFalse(address.getTypeface().isBold());
            assertEquals("035370 · TABELIONATO DE NOTAS",name.getText().toString());assertTrue(address.getText().toString().contains("SALA 01"));
            assertTrue(name.getCurrentTextColor()!=address.getCurrentTextColor());
            assertTrue("Space between name/address",address.getTop()>=name.getBottom()+activity.dp(6));
            assertTrue("Client touch target",first.getHeight()>=activity.dp(80));
            assertTrue("Address fully visible",address.getHeight()>=address.getLayout().getLineBottom(address.getLineCount()-1));
            View second=list.getChildAt(1);assertTrue("Visible separator between clients",second.getTop()>=first.getBottom()+activity.dp(2));
            assertEquals(WindowManager.LayoutParams.SOFT_INPUT_STATE_ALWAYS_HIDDEN,dialog[0].getWindow().getAttributes().softInputMode & WindowManager.LayoutParams.SOFT_INPUT_MASK_STATE);
          });
          screenshot(activity,"customer-picker-"+(store?"store":"local")+"-"+theme);
          int target=rows.length-1;
          instrument.runOnMainSync(()->dialog[0].getListView().setSelection(target));instrument.waitForIdleSync();android.os.SystemClock.sleep(150);
          instrument.runOnMainSync(()->{
            ListView list=dialog[0].getListView();View row=list.getChildAt(target-list.getFirstVisiblePosition());assertNotNull("Last result reachable",row);
            list.performItemClick(row,target,list.getAdapter().getItemId(target));
          });instrument.waitForIdleSync();assertEquals(target,chosen[0]);assertFalse(dialog[0].isShowing());
        }
      } finally {instrument.runOnMainSync(activity::finish);}
    }
  }
  public void testEmptyAndCancelDoNotChooseClient() throws Exception {
    MainActivity activity=start("dark");
    AlertDialog[] current={null};int[] chosen={-1};
    try {
      instrument.runOnMainSync(()->{
        AlertDialog empty=activity.customerDialog("Selecionar cliente",new String[0],(d,index)->chosen[0]=index);
        current[0]=empty;
        TextView message=empty.findViewById(android.R.id.message);assertNotNull(message);assertEquals("Nenhum cliente encontrado.",message.getText().toString());
        empty.getButton(AlertDialog.BUTTON_NEGATIVE).performClick();
      });instrument.waitForIdleSync();assertEquals(-1,chosen[0]);assertFalse(current[0].isShowing());
      instrument.runOnMainSync(()->{
        AlertDialog one=activity.customerDialog("Selecionar cliente",new String[]{"Cliente único\nEndereço não informado"},(d,index)->chosen[0]=index);
        current[0]=one;one.getButton(AlertDialog.BUTTON_NEGATIVE).performClick();
      });instrument.waitForIdleSync();assertEquals(-1,chosen[0]);assertFalse(current[0].isShowing());
    } finally {instrument.runOnMainSync(activity::finish);}
  }
  public void testStoreWhitespaceDoesNotMixNameAndAddress() throws Exception {
    assertEquals("004637 · PALÁCIO DAS FERRAMENTAS\nGALPÃO 08 · VILA SANTOS DUMONT, FRANCA",MainActivity.clientLabel(new JSONObject().put("code","004637").put("name"," \n PALÁCIO   DAS FERRAMENTAS\n ").put("address"," GALPÃO 08 ·  VILA SANTOS DUMONT,\nFRANCA ")));
    assertEquals("Cliente sem endereço\nEndereço não informado",MainActivity.clientLabel(new JSONObject().put("name","Cliente sem endereço")));
  }
}
