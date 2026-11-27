package br.com.pontocom.agenda;
import android.app.*;
import android.content.*;
import android.graphics.*;
import android.view.*;
import android.widget.*;
import java.io.*;
import java.util.*;
import org.json.*;

/** Isolated QA HTTP plus real native hierarchy, bitmap decoding and gallery navigation. */
public class PhotoHub117Test extends ContactsCatalog115Test {
  Object field(MainActivity a,String name){try{java.lang.reflect.Field f=MainActivity.class.getDeclaredField(name);f.setAccessible(true);return f.get(a);}catch(Exception e){throw new AssertionError(e);}}
  TextView text(View v,String value){if(v instanceof TextView&&((TextView)v).getText().toString().equals(value))return (TextView)v;if(v instanceof ViewGroup)for(int i=0;i<((ViewGroup)v).getChildCount();i++){TextView found=text(((ViewGroup)v).getChildAt(i),value);if(found!=null)return found;}return null;}
  JSONObject job() throws Exception {JSONArray jobs=(JSONArray)api.request("GET","/api/appointments/",null);for(int i=0;i<jobs.length();i++)if(jobs.getJSONObject(i).optString("description").equals("QA117-galeria-"+sdk))return jobs.getJSONObject(i);throw new AssertionError("Own QA117 job missing");}
  MainActivity detail() throws Exception {MainActivity a=launch(MainActivity.class,new Intent());waitFor(()->find(root(a),"Consultar serviços e valores")!=null);JSONObject job=job();main(()->a.detail(job));return a;}
  ImageView image(View v){if(v instanceof ImageView&&String.valueOf(v.getContentDescription()).startsWith("Abrir foto"))return(ImageView)v;if(v instanceof ViewGroup)for(int i=0;i<((ViewGroup)v).getChildCount();i++){ImageView found=image(((ViewGroup)v).getChildAt(i));if(found!=null)return found;}return null;}
  int loaded(View v){int n=v instanceof ImageView&&String.valueOf(v.getContentDescription()).startsWith("Abrir foto")&&((ImageView)v).getDrawable()!=null?1:0;if(v instanceof ViewGroup)for(int i=0;i<((ViewGroup)v).getChildCount();i++)n+=loaded(((ViewGroup)v).getChildAt(i));return n;}
  ZoomImageView zoom(View v){if(v instanceof ZoomImageView)return(ZoomImageView)v;if(v instanceof ViewGroup)for(int i=0;i<((ViewGroup)v).getChildCount();i++){ZoomImageView found=zoom(((ViewGroup)v).getChildAt(i));if(found!=null)return found;}return null;}
  public void testDedicatedHubGroupedRealThumbnailsAndSymmetricTabs() throws Exception {
    MainActivity a=detail();waitFor(()->image(root(a))!=null&&image(root(a)).getDrawable()!=null);assertTrue(String.valueOf(image(root(a)).getContentDescription()).startsWith("Abrir foto de referência"));assertNull(text(root(a),"Foto antes · obrigatória (1)"));TextView button=text(root(a),"Fotos do atendimento");assertNotNull(button);main(button::performClick);
    waitFor(()->a.photoHubVisible&&a.photoItems.length()==4);assertEquals("before",a.photoPhase);assertTrue(contains(root(a),"Foto obrigatória"));int width=-1,height=-1;
    for(String label:new String[]{"Início","Durante","Depois","Todas"}){View tab=find(root(a),"Fotos: "+label);assertNotNull(tab);if(width<0){width=tab.getWidth();height=tab.getHeight();}assertTrue(Math.abs(width-tab.getWidth())<=1);assertEquals(height,tab.getHeight());}
    main(()->find(root(a),"Fotos: Todas").performClick());waitFor(()->contains(root(a),"Agendamento / referência")&&image(root(a))!=null&&image(root(a)).getDrawable()!=null);assertTrue(contains(root(a),"Início do atendimento"));assertTrue(contains(root(a),"Durante o atendimento"));assertTrue(contains(root(a),"Depois do atendimento"));waitFor(()->loaded(root(a))>=4);screenshot(a,"qa117-gallery-"+sdk+".png");
    main(a::photoBack);waitFor(()->!a.photoHubVisible&&text(root(a),"Fotos do atendimento")!=null&&!a.photoHubVisible);screenshot(a,"qa117-reference-"+sdk+".png");
  }
  public void testFinishDraftReturnsIntactAndViewerZoomRotation() throws Exception {
    MainActivity a=detail();main(a::finishForm);waitFor(()->firstEdit(root(a))!=null);final EditText[] field={null};main(()->{field[0]=firstEdit(root(a));assertNotNull(field[0]);field[0].setText("Relato QA117 preservado ao consultar fotos");});
    main(()->text(root(a),"Fotos do atendimento").performClick());waitFor(()->a.photoHubVisible&&a.photoItems.length()==4);assertTrue(a.photoHubFromFinish);main(a::photoBack);waitFor(()->firstEdit(root(a))!=null);assertTrue(contains(root(a),"Relato QA117 preservado"));
    Bitmap bitmap=Bitmap.createBitmap(400,240,Bitmap.Config.ARGB_8888);final Dialog[] dialog={null};JSONArray files=(JSONArray)api.request("GET","/api/appointments/"+job().getInt("id")+"/attachments/",null);main(()->dialog[0]=a.showPhoto(files.optJSONObject(0),bitmap));waitFor(()->dialog[0].isShowing());ZoomImageView view=zoom(dialog[0].getWindow().getDecorView());assertNotNull(view);float[] before=new float[9],after=new float[9];view.getImageMatrix().getValues(before);main(view::rotateClockwise);view.getImageMatrix().getValues(after);assertFalse(Arrays.equals(before,after));main(()->view.zoom(2f,view.getWidth()/2f,view.getHeight()/2f));main(dialog[0]::dismiss);
  }
  EditText firstEdit(View v){if(v instanceof EditText)return(EditText)v;if(v instanceof ViewGroup)for(int i=0;i<((ViewGroup)v).getChildCount();i++){EditText field=firstEdit(((ViewGroup)v).getChildAt(i));if(field!=null)return field;}return null;}
  public void testThumbnailCacheRemainsBoundedOnOldAndroid() throws Exception {
    MainActivity a=detail();AppointmentPhotos data=a.photos();for(int n=0;n<68;n++)data.write(data.cached("qa117-cache-"+n),new byte[]{1,2,3});File[] files=new File(a.getCacheDir(),"appointment-thumbs").listFiles((dir,name)->name.endsWith(".thumb"));assertNotNull(files);assertTrue(files.length<=64);
  }
  public void testCachedGalleryOfflineAndReadOnlyNeverOffersCapture() throws Exception {
    MainActivity a=detail();main(()->text(root(a),"Fotos do atendimento").performClick());waitFor(()->a.photoItems.length()==4&&image(root(a))!=null&&image(root(a)).getDrawable()!=null);main(a::photoBack);
    vault.put("server_online","false");main(()->{try{((JSONObject)field(a,"user")).put("read_only",true);}catch(Exception e){throw new RuntimeException(e);}a.photoHub((JSONObject)field(a,"selected"),false);});waitFor(()->a.photoItems.length()==4);assertFalse(find(root(a),"Adicionar foto: before").isEnabled());assertFalse(a.can("add_attachments"));assertFalse(a.canExecute((JSONObject)field(a,"selected")));assertTrue(a.can("fleet_view"));screenshot(a,"qa117-offline-"+sdk+".png");vault.put("server_online","true");
  }
}
