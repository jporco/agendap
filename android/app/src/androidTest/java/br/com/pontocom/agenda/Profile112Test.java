package br.com.pontocom.agenda;

import android.app.*;
import android.content.*;
import android.graphics.*;
import android.net.Uri;
import android.os.*;
import android.view.*;
import android.view.accessibility.AccessibilityNodeInfo;
import android.widget.*;
import androidx.test.platform.app.InstrumentationRegistry;
import java.io.*;
import junit.framework.TestCase;
import org.json.*;

/** Emulator-only; the operational database and physical devices are never used. */
public class Profile112Test extends TestCase {
  Instrumentation in;Context c;Vault vault;MainActivity main;ProfilePhotoActivity profile;ManagementActivity management;Api api;
  protected void setUp()throws Exception {
    in=InstrumentationRegistry.getInstrumentation();c=in.getTargetContext();
    assertTrue(Build.HARDWARE.contains("ranchu")||Build.HARDWARE.contains("goldfish"));
    shell("input keyevent 224");shell("input keyevent 82");c.stopService(new Intent(c,DispatchService.class));vault=new Vault(c);vault.put("server","http://10.0.2.2:8021");vault.put("api_key","android-qa-key-only-not-for-production-123456789");
    shell("pm grant "+c.getPackageName()+" android.permission.ACCESS_COARSE_LOCATION");shell("pm grant "+c.getPackageName()+" android.permission.ACCESS_FINE_LOCATION");if(Build.VERSION.SDK_INT>=33)shell("pm grant "+c.getPackageName()+" android.permission.POST_NOTIFICATIONS");
  }
  void login(String suffix)throws Exception {JSONObject result=(JSONObject)new Api(vault).request("POST","/api/mobile/login/",new JSONObject().put("username","profile112qa-"+suffix).put("password","QA-profile112-only-439482!").put("api_key",vault.get("api_key")));vault.clearSession();vault.put("token",result.getString("token"));vault.put("user",result.getJSONObject("user").toString());vault.put("username","profile112qa-"+suffix);api=new Api(vault);}
  void shell(String command)throws Exception {try(InputStream input=new ParcelFileDescriptor.AutoCloseInputStream(in.getUiAutomation().executeShellCommand(command))){byte[] b=new byte[2048];while(input.read(b)!=-1){}}}
  View described(View view,String label){if(label.equals(String.valueOf(view.getContentDescription())))return view;if(view instanceof ViewGroup){ViewGroup group=(ViewGroup)view;for(int i=0;i<group.getChildCount();i++){View result=described(group.getChildAt(i),label);if(result!=null)return result;}}return null;}
  boolean text(View view,String needle){if(view instanceof TextView&&((TextView)view).getText().toString().contains(needle))return true;if(view instanceof ViewGroup){ViewGroup group=(ViewGroup)view;for(int i=0;i<group.getChildCount();i++)if(text(group.getChildAt(i),needle))return true;}return false;}
  void waitPhoto()throws Exception {long end=SystemClock.uptimeMillis()+35000;while(profile.busy&&SystemClock.uptimeMillis()<end)Thread.sleep(50);in.waitForIdleSync();assertFalse("Profile operation finished",profile.busy);}
  File inputPhoto()throws Exception {File file=new File(c.getFilesDir(),"profile-112-input.png");Bitmap bitmap=Bitmap.createBitmap(1600,1200,Bitmap.Config.ARGB_8888);Canvas canvas=new Canvas(bitmap);canvas.drawColor(0xff245fc5);Paint paint=new Paint();paint.setColor(0xffee962c);canvas.drawCircle(800,500,300,paint);try(FileOutputStream output=new FileOutputStream(file)){bitmap.compress(Bitmap.CompressFormat.PNG,100,output);}bitmap.recycle();return file;}
  void screenshot(String name)throws Exception {in.waitForIdleSync();Thread.sleep(450);Bitmap bitmap=in.getUiAutomation().takeScreenshot();if(bitmap==null){try(InputStream input=new ParcelFileDescriptor.AutoCloseInputStream(in.getUiAutomation().executeShellCommand("screencap -p"));FileOutputStream output=new FileOutputStream(new File(c.getExternalFilesDir(null),name))){byte[] buffer=new byte[8192];int n;while((n=input.read(buffer))!=-1)output.write(buffer,0,n);}return;}try(FileOutputStream output=new FileOutputStream(new File(c.getExternalFilesDir(null),name))){bitmap.compress(Bitmap.CompressFormat.PNG,100,output);}bitmap.recycle();}
  void clickText(String text)throws Exception {long end=SystemClock.uptimeMillis()+5000;while(SystemClock.uptimeMillis()<end){AccessibilityNodeInfo root=in.getUiAutomation().getRootInActiveWindow();if(root!=null)for(AccessibilityNodeInfo node:root.findAccessibilityNodeInfosByText(text)){AccessibilityNodeInfo click=node;while(click!=null&&!click.isClickable())click=click.getParent();if(click!=null&&click.performAction(AccessibilityNodeInfo.ACTION_CLICK))return;}Thread.sleep(100);}fail("Missing action "+text);}
  public void testTechnicianManagementPermissionAndGenericNotificationStayOnAppointments()throws Exception {
    login("tech");Instrumentation.ActivityMonitor monitor=in.addMonitor(ManagementActivity.class.getName(),null,false);
    main=(MainActivity)in.startActivitySync(new Intent(c,MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));in.waitForIdleSync();c.stopService(new Intent(c,DispatchService.class));
    assertTrue(text(main.getWindow().getDecorView(),"Meus atendimentos"));assertEquals(0,monitor.getHits());
    in.runOnMainSync(()->main.onNewIntent(NotificationRoutes.intent(c,"list",0,"Aviso geral","qa112")));in.waitForIdleSync();assertEquals(0,monitor.getHits());
    assertNotNull(described(main.getWindow().getDecorView(),"Abrir gerência"));in.removeMonitor(monitor);
  }
  public void testManagementOnlyColdLoginOpensManagement()throws Exception {
    login("manager");Instrumentation.ActivityMonitor monitor=in.addMonitor(ManagementActivity.class.getName(),null,false);
    main=(MainActivity)in.startActivitySync(new Intent(c,MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));management=(ManagementActivity)monitor.waitForActivityWithTimeout(15000);assertNotNull(management);in.waitForIdleSync();assertTrue(text(management.getWindow().getDecorView(),"Gerência"));assertNotNull(described(management.getWindow().getDecorView(),"Opções"));in.removeMonitor(monitor);c.stopService(new Intent(c,DispatchService.class));
  }
  public void testAccountWithoutAppPermissionsCannotObtainSession()throws Exception {
    try{login("none");fail("Unprivileged login must fail");}catch(Api.Failure error){assertEquals(403,error.status);assertTrue(error.getMessage().contains("permissão"));}
  }
  public void testOwnPhotoThroughGearLight()throws Exception {photoFlow("light");}
  public void testOwnPhotoThroughGearDark()throws Exception {photoFlow("dark");}
  void photoFlow(String theme)throws Exception {
    login("tech");vault.put("theme",theme);
    JSONObject original=(JSONObject)api.request("GET","/api/profile/photo/",null);if(!original.isNull("avatar_revision"))api.request("PATCH","/api/profile/photo/",new JSONObject().put("avatar_remove",true).put("avatar_expected",original.get("avatar_revision")));
    main=(MainActivity)in.startActivitySync(new Intent(c,MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));in.waitForIdleSync();c.stopService(new Intent(c,DispatchService.class));
    Instrumentation.ActivityMonitor monitor=in.addMonitor(ProfilePhotoActivity.class.getName(),null,false);
    in.runOnMainSync(()->described(main.getWindow().getDecorView(),"Opções").performClick());clickText("Alterar minha foto");profile=(ProfilePhotoActivity)monitor.waitForActivityWithTimeout(10000);assertNotNull(profile);in.removeMonitor(monitor);waitPhoto();assertTrue(profile.ready);assertFalse(profile.save.isEnabled());
    File input=inputPhoto();byte[] normalized=ProfilePhotos.prepare(c,Uri.fromFile(input));assertTrue(normalized.length<=1024*1024);Bitmap decoded=BitmapFactory.decodeByteArray(normalized,0,normalized.length);assertEquals(512,decoded.getWidth());assertEquals(512,decoded.getHeight());decoded.recycle();
    in.runOnMainSync(()->profile.select(Uri.fromFile(input)));waitPhoto();clickText("Usar recorte");waitPhoto();assertNotNull(profile.draft);assertNotNull(profile.displayed);assertTrue(profile.save.isEnabled());screenshot("profile-112-"+theme+".png");
    String draftPath=profile.draft.getAbsolutePath();
    // Cancelling the actual system picker keeps the existing selection.
    in.runOnMainSync(()->profile.choose.performClick());Thread.sleep(700);shell("input keyevent 4");in.waitForIdleSync();assertNotNull(profile.draft);assertEquals(draftPath,profile.draft.getAbsolutePath());
    in.runOnMainSync(()->profile.save.performClick());waitPhoto();assertTrue(profile.status.getText().toString().contains("atualizada"));assertNull(profile.draft);
    JSONObject saved=(JSONObject)api.request("GET","/api/profile/photo/",null);assertFalse(saved.isNull("avatar_revision"));assertEquals(new JSONObject(vault.get("user")).getString("avatar_revision"),saved.getString("avatar_revision"));assertNotNull(ProfilePhotos.download(api,saved));
    in.runOnMainSync(()->profile.clear.performClick());assertTrue(profile.remove);in.runOnMainSync(()->profile.save.performClick());waitPhoto();assertTrue(((JSONObject)api.request("GET","/api/profile/photo/",null)).isNull("avatar_revision"));input.delete();
  }
  public void testSelectedPhotoSurvivesNetworkFailureAndConcurrentWebChange()throws Exception {
    login("tech");profile=(ProfilePhotoActivity)in.startActivitySync(new Intent(c,ProfilePhotoActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));waitPhoto();File input=inputPhoto();
    in.runOnMainSync(()->profile.select(Uri.fromFile(input)));waitPhoto();clickText("Usar recorte");waitPhoto();String pending=profile.draft.getAbsolutePath();
    Api online=profile.api;profile.api=new Api(vault,"http://10.0.2.2:1",vault.get("token"));
    try{in.runOnMainSync(()->profile.save.performClick());waitPhoto();assertNotNull(profile.draft);assertEquals(pending,profile.draft.getAbsolutePath());assertTrue(profile.save.isEnabled());}
    finally{profile.api=online;}
    JSONObject current=(JSONObject)api.request("GET","/api/profile/photo/",null);
    api.request("PATCH","/api/profile/photo/",new JSONObject().put("avatar_expected",current.opt("avatar_revision")).put("avatar_upload","data:image/jpeg;base64,"+android.util.Base64.encodeToString(ProfilePhotos.prepare(c,Uri.fromFile(input)),android.util.Base64.NO_WRAP)));
    in.runOnMainSync(()->profile.save.performClick());waitPhoto();assertNotNull(profile.draft);assertFalse(profile.ready);assertTrue(profile.status.getText().toString().contains("outro lugar"));
    in.runOnMainSync(()->profile.save.performClick());waitPhoto();assertNull(profile.draft);assertTrue(profile.status.getText().toString().contains("atualizada"));input.delete();
  }
  public void testInvalidImageAndOneMegabyteReadLimit()throws Exception {
    File invalid=new File(c.getFilesDir(),"profile-112-invalid.jpg");try(FileOutputStream output=new FileOutputStream(invalid)){output.write("not an image".getBytes("UTF-8"));}
    try{ProfilePhotos.prepare(c,Uri.fromFile(invalid));fail("Invalid file accepted");}catch(IOException expected){}finally{invalid.delete();}
    File large=new File(c.getFilesDir(),"profile-112-large.jpg");try(RandomAccessFile output=new RandomAccessFile(large,"rw")){output.setLength(ProfilePhotos.MAX_BYTES+1);}
    try{ProfilePhotoActivity.read(large);fail("Oversized file accepted");}catch(IOException expected){}finally{large.delete();}
  }
  protected void tearDown()throws Exception {c.stopService(new Intent(c,DispatchService.class));in.runOnMainSync(()->{if(profile!=null)profile.finish();if(management!=null)management.finish();if(main!=null)main.finish();});super.tearDown();}
}
