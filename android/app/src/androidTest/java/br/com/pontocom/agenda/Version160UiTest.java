package br.com.pontocom.agenda;

import android.app.*;
import android.content.*;
import android.graphics.*;
import android.os.SystemClock;
import android.view.*;
import android.widget.*;
import androidx.test.platform.app.InstrumentationRegistry;
import java.io.*;
import java.lang.reflect.Field;
import junit.framework.TestCase;

public class Version160UiTest extends TestCase {
  final Instrumentation instrument=InstrumentationRegistry.getInstrumentation();
  MainActivity start(String theme) {
    Context context=instrument.getTargetContext();Vault vault=new Vault(context);vault.clearSession();vault.put("theme",theme);
    return (MainActivity)instrument.startActivitySync(new Intent(context,MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
  }
  View find(View view,String label) {
    if(label.equals(view.getContentDescription()) || view instanceof Button && label.contentEquals(((Button)view).getText()))return view;
    if(view instanceof ViewGroup)for(int i=0;i<((ViewGroup)view).getChildCount();i++){View found=find(((ViewGroup)view).getChildAt(i),label);if(found!=null)return found;}
    return null;
  }
  int x(View view){int[] position=new int[2];view.getLocationOnScreen(position);return position[0];}
  void pinch(ZoomImageView view) {
    long start=SystemClock.uptimeMillis()+300;
    MotionEvent.PointerProperties[] props=new MotionEvent.PointerProperties[2];
    MotionEvent.PointerCoords[] coords=new MotionEvent.PointerCoords[2];
    for(int i=0;i<2;i++){props[i]=new MotionEvent.PointerProperties();props[i].id=i;props[i].toolType=MotionEvent.TOOL_TYPE_FINGER;coords[i]=new MotionEvent.PointerCoords();coords[i].y=view.getHeight()/2f;coords[i].pressure=1;coords[i].size=1;}
    for(int step=0;step<12;step++) {
      float half=(40+Math.max(0,step-1)*14)*view.getResources().getDisplayMetrics().density;
      coords[0].x=view.getWidth()/2f-half;coords[1].x=view.getWidth()/2f+half;
      int action=step==0?MotionEvent.ACTION_DOWN:step==1?MotionEvent.ACTION_POINTER_DOWN|(1<<MotionEvent.ACTION_POINTER_INDEX_SHIFT):step==10?MotionEvent.ACTION_POINTER_UP|(1<<MotionEvent.ACTION_POINTER_INDEX_SHIFT):step==11?MotionEvent.ACTION_UP:MotionEvent.ACTION_MOVE;
      MotionEvent event=MotionEvent.obtain(start,start+step*20,action,step==0||step==11?1:2,props,coords,0,0,1,1,0,0,android.view.InputDevice.SOURCE_TOUCHSCREEN,0);
      view.dispatchTouchEvent(event);event.recycle();
    }
  }
  void screenshot(MainActivity activity,String name) throws Exception {
    instrument.waitForIdleSync();
    String label=name.startsWith("photo")?"Fechar":"Meus atendimentos";
    long deadline=SystemClock.uptimeMillis()+5000;boolean visible=false;
    while(SystemClock.uptimeMillis()<deadline) {
      android.view.accessibility.AccessibilityNodeInfo root=instrument.getUiAutomation().getRootInActiveWindow();
      if(root!=null){visible=!root.findAccessibilityNodeInfosByText(label).isEmpty();root.recycle();if(visible)break;}
      SystemClock.sleep(50);
    }
    assertTrue("Expected foreground window",visible);SystemClock.sleep(700);
    Bitmap capture=instrument.getUiAutomation().takeScreenshot();assertNotNull(capture);
    try(FileOutputStream out=new FileOutputStream(new File(activity.getExternalFilesDir(null),name+".png"))){capture.compress(Bitmap.CompressFormat.PNG,100,out);}finally{capture.recycle();}
  }
  public void testDayArrowsDoNotMoveWhenTodayAppears() throws Exception {
    MainActivity activity=start("dark");
    try {
      instrument.runOnMainSync(()->activity.showList(false));instrument.waitForIdleSync();
      View root=activity.findViewById(android.R.id.content);int[] positions=new int[2];
      instrument.runOnMainSync(()->{positions[0]=x(find(root,"Dia anterior"));positions[1]=x(find(root,"Próximo dia"));assertEquals(View.INVISIBLE,find(root,"Hoje").getVisibility());});
      Field date=MainActivity.class.getDeclaredField("listDate");date.setAccessible(true);
      instrument.runOnMainSync(()->{try{date.set(activity,"2030-11-25");}catch(Exception e){throw new RuntimeException(e);}activity.showList(false);});instrument.waitForIdleSync();
      instrument.runOnMainSync(()->{
        View today=find(root,"Hoje"),next=find(root,"Próximo dia");
        assertEquals(View.VISIBLE,today.getVisibility());assertTrue(x(today)+today.getWidth()<=x(next));
        assertEquals(positions[0],x(find(root,"Dia anterior")));assertEquals(positions[1],x(next));
        View selected=find(root,"Selecionar data");
        assertTrue(selected.getWidth()>=activity.dp(48));
        assertEquals(x(find(root,"Dia anterior"))+x(next)+next.getWidth(),2*x(selected)+selected.getWidth());
      });screenshot(activity,"navigation-160");
    } finally {instrument.runOnMainSync(activity::finish);}
  }
  public void testFullscreenPhotoDoubleTapPinchAndPanBounds() throws Exception {
    for(String theme:new String[]{"light","dark"}) {
      MainActivity activity=start(theme);Bitmap bitmap=Bitmap.createBitmap(1200,800,Bitmap.Config.ARGB_8888);
      Canvas canvas=new Canvas(bitmap);canvas.drawColor(Color.WHITE);Paint ink=new Paint();ink.setColor(Color.BLUE);ink.setTextSize(65);canvas.drawText("Detalhes do equipamento",70,180,ink);ink.setColor(Color.rgb(240,140,20));canvas.drawRect(70,260,1050,660,ink);
      Dialog[] dialog={null};ZoomImageView[] image={null};
      try {
        instrument.runOnMainSync(()->{dialog[0]=activity.showPhoto(activity.json("name","Equipamento · foto QA"),bitmap);image[0]=(ZoomImageView)find(dialog[0].getWindow().getDecorView(),"Imagem ampliável: Equipamento · foto QA");});instrument.waitForIdleSync();
        instrument.runOnMainSync(()->{
          ZoomImageView view=image[0];assertTrue(view.getHeight()>activity.getResources().getDisplayMetrics().heightPixels*.5);
          View close=find(dialog[0].getWindow().getDecorView(),"Fechar");int[] closePosition=new int[2];close.getLocationOnScreen(closePosition);
          android.graphics.Rect visible=new android.graphics.Rect();dialog[0].getWindow().getDecorView().getWindowVisibleDisplayFrame(visible);
          assertTrue("Close button above system navigation",closePosition[1]+close.getHeight()<=visible.bottom);
          float[] values=new float[9];view.getImageMatrix().getValues(values);float original=values[0];
          long time=SystemClock.uptimeMillis();
          for(int tap=0;tap<2;tap++)for(int action:new int[]{MotionEvent.ACTION_DOWN,MotionEvent.ACTION_UP}){MotionEvent event=MotionEvent.obtain(time+tap*100,time+tap*100+(action==MotionEvent.ACTION_UP?40:0),action,view.getWidth()/2f,view.getHeight()/2f,0);view.dispatchTouchEvent(event);event.recycle();}
          view.getImageMatrix().getValues(values);assertTrue("Double tap magnifies image",values[0]>original*2);
          view.zoom(100,view.getWidth()/2f,view.getHeight()/2f);view.pan(100000,100000);
          view.getImageMatrix().getValues(values);assertEquals(original*8,values[0],.01f);
          RectF bounds=new RectF(0,0,view.getDrawable().getIntrinsicWidth(),view.getDrawable().getIntrinsicHeight());view.getImageMatrix().mapRect(bounds);
          assertTrue(bounds.left<=.01f && bounds.top<=.01f);assertTrue(bounds.right>=view.getWidth() && bounds.bottom>=view.getHeight());
          view.fit();
          pinch(view);view.getImageMatrix().getValues(values);assertTrue("Two finger gesture magnifies image",values[0]>original*1.3f);view.fit();
        });screenshot(activity,"photo-160-"+theme);
        instrument.runOnMainSync(()->dialog[0].dismiss());instrument.waitForIdleSync();assertTrue(bitmap.isRecycled());
      } finally {instrument.runOnMainSync(activity::finish);}
    }
  }
}
