package br.com.pontocom.agenda;

import android.app.*;
import android.content.*;
import android.graphics.Bitmap;
import android.os.*;
import android.view.*;
import android.widget.*;
import androidx.test.platform.app.InstrumentationRegistry;
import java.io.*;
import java.util.*;
import junit.framework.TestCase;
import org.json.*;

/** Real native UI and QA HTTP only; refuses physical devices and operational origins. */
public class ContactsCatalog115Test extends TestCase {
  Instrumentation instrument;Context context;Vault vault;Api api;
  final ArrayList<Activity> opened=new ArrayList<>();
  String sdk;
  interface Check{boolean ready() throws Exception;}
  void waitFor(Check check) throws Exception {long until=System.currentTimeMillis()+18000;while(!check.ready()&&System.currentTimeMillis()<until){Thread.sleep(80);instrument.waitForIdleSync();}assertTrue("Expected native state before timeout",check.ready());}
  void main(Runnable run){instrument.runOnMainSync(run);instrument.waitForIdleSync();}
  View find(View view,String name){if(name.equals(String.valueOf(view.getContentDescription())))return view;if(view instanceof ViewGroup)for(int i=0;i<((ViewGroup)view).getChildCount();i++){View result=find(((ViewGroup)view).getChildAt(i),name);if(result!=null)return result;}return null;}
  boolean contains(View view,String value){if(view instanceof TextView&&((TextView)view).getText().toString().contains(value))return true;if(view instanceof ViewGroup)for(int i=0;i<((ViewGroup)view).getChildCount();i++)if(contains(((ViewGroup)view).getChildAt(i),value))return true;return false;}
  View root(Activity activity){return activity.getWindow().getDecorView();}
  <T extends Activity>T launch(Class<T> type,Intent intent){T activity=(T)instrument.startActivitySync(intent.setClass(context,type).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));opened.add(activity);return activity;}
  @Override protected void setUp() throws Exception {
    instrument=InstrumentationRegistry.getInstrumentation();context=instrument.getTargetContext();
    assertTrue(Build.HARDWARE.contains("ranchu")||Build.HARDWARE.contains("goldfish"));sdk=String.valueOf(Build.VERSION.SDK_INT);
    vault=new Vault(context);vault.put("server","http://10.0.2.2:8021");vault.put("api_key","android-qa-key-only-not-for-production-123456789");
    assertTrue(vault.get("server").endsWith(":8021"));
    context.stopService(new Intent(context,DispatchService.class));
    for(String permission:new String[]{"android.permission.ACCESS_COARSE_LOCATION","android.permission.ACCESS_FINE_LOCATION"})shell("pm grant "+context.getPackageName()+" "+permission);
    if(Build.VERSION.SDK_INT>=33)shell("pm grant "+context.getPackageName()+" android.permission.POST_NOTIFICATIONS");
    login("manager");
  }
  void shell(String command) throws Exception {try(ParcelFileDescriptor result=instrument.getUiAutomation().executeShellCommand(command);InputStream input=new ParcelFileDescriptor.AutoCloseInputStream(result)){byte[] chunk=new byte[1024];while(input.read(chunk)!=-1){}}}
  void login(String role) throws Exception {
    JSONObject result=(JSONObject)new Api(vault).request("POST","/api/mobile/login/",new JSONObject().put("username","qa115-"+role+sdk).put("password","QA-only-115-83927!").put("api_key",vault.get("api_key")));
    vault.clearSession();vault.put("token",result.getString("token"));vault.put("user",result.getJSONObject("user").toString());vault.put("username","qa115-"+role+sdk);vault.put("offline-policy",result.getJSONObject("policy").toString());vault.put("theme","dark");api=new Api(vault);OfflineSync.pull(context);
  }
  JSONObject client() throws Exception {JSONArray rows=((JSONObject)api.request("GET","/api/mobile/management/?section=clients&q=QA115",null)).getJSONArray("items");assertTrue(rows.length()>0);return rows.getJSONObject(0);}
  JSONObject item() throws Exception {JSONArray rows=((JSONObject)api.request("GET","/api/price-catalog/?source=general&q=QA115%20item%20000",null)).getJSONArray("items");assertEquals(1,rows.length());return rows.getJSONObject(0);}
  PriceCatalogActivity catalogue() throws Exception {PriceCatalogActivity activity=launch(PriceCatalogActivity.class,new Intent());waitFor(()->!activity.loading&&activity.rows.size()>0);main(()->activity.general.performClick());waitFor(()->!activity.loading&&activity.rows.size()>0);return activity;}
  void screenshot(Activity activity,String name) throws Exception {
    waitFor(activity::hasWindowFocus);instrument.waitForIdleSync();
    final Bitmap[] frame={null};main(()->{View screen=root(activity);assertTrue(screen.getWidth()>0&&screen.getHeight()>0);frame[0]=Bitmap.createBitmap(screen.getWidth(),screen.getHeight(),Bitmap.Config.ARGB_8888);screen.draw(new android.graphics.Canvas(frame[0]));});
    try(FileOutputStream output=new FileOutputStream(new File(activity.getFilesDir(),name))){assertTrue(frame[0].compress(Bitmap.CompressFormat.PNG,100,output));}finally{frame[0].recycle();}
  }
  @Override protected void tearDown() throws Exception {for(Activity activity:opened)main(activity::finish);context.stopService(new Intent(context,DispatchService.class));super.tearDown();}

  public void testHomeServicesShortcutMatchesClientsAndRemainsOutsideManagement() throws Exception {
    MainActivity activity=launch(MainActivity.class,new Intent());
    waitFor(()->find(root(activity),"Consultar serviços e valores")!=null);
    View services=find(root(activity),"Consultar serviços e valores"),clients=find(root(activity),"Consultar clientes");
    assertNotNull(clients);assertEquals(services.getWidth(),clients.getWidth());assertEquals(services.getHeight(),clients.getHeight());
    int[] servicePoint=new int[2],clientPoint=new int[2];services.getLocationOnScreen(servicePoint);clients.getLocationOnScreen(clientPoint);assertTrue(servicePoint[0]<clientPoint[0]);
    Instrumentation.ActivityMonitor monitor=instrument.addMonitor(PriceCatalogActivity.class.getName(),null,false);main(services::performClick);
    Activity prices=monitor.waitForActivityWithTimeout(8000);assertNotNull(prices);opened.add(prices);instrument.removeMonitor(monitor);
    screenshot(prices,"qa115-services-"+sdk+".png");
  }

  public void testClientContactUpdatesAndReturnsToSameClient() throws Exception {
    JSONObject row=client();ManagementActivity management=launch(ManagementActivity.class,new Intent().putExtra("clients_only",true));
    waitFor(()->!management.loading);main(()->management.clientDetail(row));
    View edit=find(root(management),"Atualizar contato do cliente");assertNotNull(edit);
    Instrumentation.ActivityMonitor monitor=instrument.addMonitor(ClientContactActivity.class.getName(),null,false);main(edit::performClick);
    ClientContactActivity form=(ClientContactActivity)monitor.waitForActivityWithTimeout(8000);assertNotNull(form);opened.add(form);instrument.removeMonitor(monitor);waitFor(()->!form.busy);
    String email="tecnico-"+sdk+"@example.invalid",person="Contato QA API "+sdk;
    main(()->{form.fields.get("email").setText(email);form.fields.get("contact").setText(person);});
    screenshot(form,"qa115-client-form-"+sdk+".png");main(form.save::performClick);waitFor(form::isFinishing);
    waitFor(()->contains(root(management),person)&&contains(root(management),email));
    JSONObject actual=(JSONObject)api.request("GET","/api/clients/"+row.getInt("id")+"/contact/",null);assertEquals(email,actual.getString("email"));assertEquals(person,actual.getString("contact"));
  }

  public void testContactDraftSurvivesFailedSaveAndReopen() throws Exception {
    JSONObject row=client();ClientContactActivity form=launch(ClientContactActivity.class,new Intent().putExtra("client",row.toString()));waitFor(()->!form.busy);
    String person="Rascunho preservado API "+sdk;
    main(()->{form.fields.get("contact").setText(person);form.api=new Api(vault,"http://127.0.0.1:8021",vault.get("token"));form.save.performClick();});
    waitFor(()->!form.busy&&contains(root(form),"Rascunho mantido"));
    assertEquals(person,ManagementActivity.object(vault.get(form.draftKey)).getJSONObject("values").getString("contact"));main(form::finish);
    ClientContactActivity restored=launch(ClientContactActivity.class,new Intent().putExtra("client",row.toString()));waitFor(()->!restored.busy);assertEquals(person,restored.fields.get("contact").getText().toString());
    main(restored.save::performClick);waitFor(restored::isFinishing);assertEquals("",vault.get(restored.draftKey));
  }

  public void testTeamIdentityOnlyAndFleetStaysInSameActivity() throws Exception {
    ManagementActivity activity=launch(ManagementActivity.class,new Intent());waitFor(()->!activity.loading);
    // Use the real tab button rather than creating a synthetic screen.
    main(()->{for(int i=0;i<activity.tabs.getChildCount();i++){View tab=activity.tabs.getChildAt(i);if(tab instanceof Button&&((Button)tab).getText().toString().equals("Equipe")){tab.performClick();break;}}});
    waitFor(()->!activity.loading&&activity.rows.size()>0);JSONObject member=activity.rows.get(0);assertTrue(member.has("role_label"));assertFalse(member.has("status"));assertFalse(member.has("presence"));
    assertFalse(contains(activity.tabs,"Serviços"));
    main(()->{for(int i=0;i<activity.tabs.getChildCount();i++){View tab=activity.tabs.getChildAt(i);if(tab instanceof Button&&((Button)tab).getText().toString().equals("Admin. frota")){tab.performClick();break;}}});
    waitFor(()->activity.fleetPanel!=null&&!activity.fleetPanel.busy&&activity.fleetPanel.page.getChildCount()>0);
    assertEquals("fleet",activity.section);assertTrue(activity.fleetPanel.embedded);assertEquals(activity,activity.fleetPanel.host);assertNotNull(activity.tabs.getParent());assertTrue(activity.fleetPanel.page.isShown());assertTrue(activity.fleetPanel.root.getHeight()>activity.dp(150));
    screenshot(activity,"qa115-fleet-inline-"+sdk+".png");
  }

  public void testFavoritesNotesAndSearchArePersonal() throws Exception {
    PriceCatalogActivity activity=catalogue();
    main(()->{EditText search=(EditText)find(root(activity),"Pesquisar serviços e valores");search.setText("QA115 item 000");});
    waitFor(()->!activity.loading&&activity.rows.size()==1);JSONObject row=activity.rows.get(0);
    main(()->activity.note(row));waitFor(()->activity.noteDialog!=null&&activity.noteDialog.isShowing());
    String note="Lembrar do rack API "+sdk;
    main(()->{EditText input=(EditText)find(activity.noteDialog.getWindow().getDecorView(),"Minha nota do item");input.setText(note);activity.noteDialog.getButton(AlertDialog.BUTTON_POSITIVE).performClick();});
    waitFor(()->!activity.loading&&activity.rows.size()==1&&activity.rows.get(0).optString("note").equals(note));
    waitFor(()->PricePreferences.get(vault,NotificationRoutes.account(vault),"general",row.optInt("id")).length()==0);
    assertEquals(note,item().getString("note"));
    if(item().optBoolean("favorite")){main(()->{View star=find(root(activity),"Retirar favorito de "+row.optString("name"));assertNotNull(star);star.performClick();});waitFor(()->!item().optBoolean("favorite"));waitFor(()->!activity.loading);}
    main(()->{View star=find(root(activity),"Favoritar "+row.optString("name"));assertNotNull(star);star.performClick();});
    waitFor(()->item().optBoolean("favorite"));screenshot(activity,"qa115-personal-note-"+sdk+".png");main(activity::finish);
    login("other");JSONObject other=item();assertEquals("",other.optString("note"));assertFalse(other.optBoolean("favorite"));
  }

  public void testPersonalPreferencesRemainEncryptedAfterNetworkFailure() throws Exception {
    JSONObject row=item();String account=NotificationRoutes.account(vault),note="Preferência offline API "+sdk;
    PricePreferences.change(vault,account,"general",row.getInt("id"),new JSONObject().put("favorite",true).put("note",note).put("note_version",row.optInt("note_version")));
    row.put("favorite",true).put("note",note);PricePreferences.remember(vault,account,"general",row);
    try{PricePreferences.flush(new Api(vault,"http://127.0.0.1:8021",vault.get("token")),account,vault.get("token"));fail("No server runs inside emulator loopback");}catch(IOException expected){}
    Vault reopened=new Vault(context);assertEquals(note,PricePreferences.get(reopened,account,"general",row.getInt("id")).getString("note"));assertTrue(PricePreferences.saved(reopened,account,"general").length()>0);
    PricePreferences.flush(api,account,vault.get("token"));assertEquals(note,item().getString("note"));
    assertFalse(PricePreferences.get(vault,account,"general",row.getInt("id")).has("note"));
  }
}
