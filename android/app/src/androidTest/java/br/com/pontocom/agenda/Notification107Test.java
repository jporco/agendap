package br.com.pontocom.agenda;

import android.app.*;
import android.content.*;
import android.view.*;
import android.view.accessibility.AccessibilityNodeInfo;
import android.widget.*;
import java.util.*;
import org.json.*;

/** Disposable emulators/QA only; actual layouts, HTTP feed and OS notifications. */
public class Notification107Test extends Notice106Test {
  protected void setUp() throws Exception {
    c=instrument.getTargetContext();shell("svc wifi enable");shell("svc data enable");
    shell("pm grant "+c.getPackageName()+" android.permission.ACCESS_COARSE_LOCATION");shell("pm grant "+c.getPackageName()+" android.permission.ACCESS_FINE_LOCATION");
    if(android.os.Build.VERSION.SDK_INT>=33)shell("pm grant "+c.getPackageName()+" android.permission.POST_NOTIFICATIONS");
    Vault vault=new Vault(c);long until=System.currentTimeMillis()+20000;
    while(true)try{new Api(vault,"http://10.0.2.2:8021","").request("GET","/api/session/",null,1000,1000);break;}catch(Exception error){if(System.currentTimeMillis()>until)throw error;Thread.sleep(100);}
    super.setUp();
  }
  void launchHome() throws Exception {main=(MainActivity)instrument.startActivitySync(new Intent(c,MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));Thread.sleep(1000);instrument.waitForIdleSync();c.stopService(new Intent(c,DispatchService.class));}
  boolean shownNotification(String tag,int id){for(android.service.notification.StatusBarNotification n:((NotificationManager)c.getSystemService(Context.NOTIFICATION_SERVICE)).getActiveNotifications())if(n.getId()==id&&Objects.equals(tag,n.getTag()))return true;return false;}
  boolean clickWord(String word) throws Exception {AccessibilityNodeInfo root=instrument.getUiAutomation().getRootInActiveWindow();if(root==null)return false;try{for(AccessibilityNodeInfo node:root.findAccessibilityNodeInfosByText(word))if(word.equalsIgnoreCase(String.valueOf(node.getText()))&&node.performAction(AccessibilityNodeInfo.ACTION_CLICK))return true;return false;}finally{root.recycle();}}
  public void testHomeSymmetryAndConversationRowsAndOfflineRead() throws Exception {
    sync();String account=NotificationRoutes.account(v),cache=TeamMessages.key(account,"cache"),out=TeamMessages.key(account,"outbox"),count=TeamMessages.key(account,"unread"),receipts=TeamMessages.key(account,"receipts");
    String oldCache=v.get(cache),oldOut=v.get(out),oldCount=v.get(count),oldReceipts=v.get(receipts),oldTheme=v.get("theme");
    shell("svc wifi disable");shell("svc data disable");
    try{
      for(String theme:new String[]{"dark","light"}){
        v.put("theme",theme);String root=UUID.randomUUID().toString(),reply=UUID.randomUUID().toString(),second=UUID.randomUUID().toString();int uid=new JSONObject(v.get("user")).getInt("id");
        JSONArray rows=new JSONArray().put(new JSONObject().put("id",root).put("sender",uid).put("subject","Peça para o cliente").put("body","Preciso de um monitor para o atendimento.").put("created_at","2026-10-21T12:00:00Z").put("to_office",true))
          .put(new JSONObject().put("id",reply).put("parent",root).put("sender",-100).put("sender_name","Lua Jesus").put("subject","Re: Peça para o cliente").put("body","O monitor já está separado. Pode retirar na recepção antes do atendimento.").put("can_reply",true).put("created_at","2026-10-21T12:05:00Z").put("local_delivered_at","2026-10-21T12:05:05Z"))
          .put(new JSONObject().put("id",second).put("sender",-100).put("sender_name","Lua Jesus").put("subject","Conferir endereço").put("body","Confirmar o endereço com o cliente antes de sair.").put("created_at","2026-10-21T12:10:00Z").put("local_delivered_at","2026-10-21T12:10:05Z"));
        v.put(cache,rows.toString());v.put(out,"[]");v.put(count,"2");v.put(receipts,"{}");launchHome();
        instrument.runOnMainSync(()->{main.showList(false);View decor=main.getWindow().getDecorView(),schedule=described(decor,"Agendar atendimento"),notice=described(decor,"Meus avisos à administração");assertNotNull(schedule);assertNotNull(notice);assertEquals(schedule.getHeight(),notice.getHeight());assertTrue(Math.abs(schedule.getWidth()-notice.getWidth())<=1);int[] a=new int[2],b=new int[2];schedule.getLocationOnScreen(a);notice.getLocationOnScreen(b);assertEquals(a[1],b[1]);});
        screenshot("home-107-"+theme+".png");
        instrument.runOnMainSync(()->{TeamMessages.render(main,null);View conversation=described(main.getWindow().getDecorView(),"Conversa: Peça para o cliente");assertNotNull(conversation);assertNotNull(conversation.getBackground());assertEquals(2,new MessagesUi(main).conversations.size());assertEquals(2,TeamMessages.unreadCount(v));});
        instrument.waitForIdleSync();screenshot("inbox-107-"+theme+".png");
        instrument.runOnMainSync(()->TeamMessages.render(main,root));instrument.waitForIdleSync();
        assertEquals(1,TeamMessages.unreadCount(v));assertTrue(cached(reply).has("local_viewed_at"));assertFalse(cached(second).has("local_viewed_at"));
        instrument.runOnMainSync(()->{View bubble=described(main.getWindow().getDecorView(),"Mensagem de Lua Jesus");assertNotNull(bubble);assertNotNull(bubble.getBackground());});screenshot("conversation-107-"+theme+".png");
        instrument.runOnMainSync(main::finish);main=null;
      }
    }finally{
      long until=System.currentTimeMillis()+35000;while(TeamMessages.isRunning()&&System.currentTimeMillis()<until)Thread.sleep(50);
      v.put(cache,oldCache);v.put(out,oldOut);v.put(count,oldCount);v.put(receipts,oldReceipts);v.put("theme",oldTheme);
      shell("svc wifi enable");shell("svc data enable");
    }
  }
  public void testManagementPreferenceScopeDeliveryAndBell() throws Exception {
    JSONObject auth=login("notice106managerqa","QA-only-notice106-765432!");String techUser=v.get("user"),techToken=v.get("token");
    v.put("user",auth.getJSONObject("user").toString());v.put("token",auth.getString("token"));v.put(ManagementNotifications.key(v),"");
    if(android.os.Build.VERSION.SDK_INT>=33)shell("pm grant "+c.getPackageName()+" android.permission.POST_NOTIFICATIONS");
    Api api=new Api(v);assertFalse(ManagementNotifications.enabled(v));
    JSONObject personal=(JSONObject)api.request("GET","/api/mobile/sync/?compact=1"+ManagementNotifications.query(v),null);JSONArray normal=personal.getJSONArray("notifications");boolean own=false;
    for(int i=0;i<normal.length();i++){assertFalse(normal.getJSONObject(i).getBoolean("management"));if(normal.getJSONObject(i).optString("message").equals("QA107 pessoal"))own=true;}assertTrue(own);
    NotificationManager nm=(NotificationManager)c.getSystemService(Context.NOTIFICATION_SERVICE);nm.cancelAll();DispatchService.deliverNotifications(c,v,normal);assertTrue(shownNotification(null,3));assertFalse(shownNotification("management_jobs",9030));
    ManagementNotifications.set(c,true);assertTrue(ManagementNotifications.enabled(v));String managerUser=v.get("user"),managerToken=v.get("token");v.put("user",techUser);v.put("token",techToken);assertFalse(ManagementNotifications.enabled(v));v.put("user",managerUser);v.put("token",managerToken);assertTrue(ManagementNotifications.enabled(v));
    JSONObject all=(JSONObject)api.request("GET","/api/mobile/sync/?compact=1"+ManagementNotifications.query(v),null);JSONArray messages=all.getJSONArray("notifications"),general=new JSONArray();for(int i=0;i<messages.length();i++)if(messages.getJSONObject(i).optBoolean("management"))general.put(messages.get(i));assertTrue(general.length()>0);
    int signals=OfflineStore.get(c).pendingSignals("delivery").length();OfflineStore.get(c).recordNotifications(general,System.currentTimeMillis());assertEquals(signals,OfflineStore.get(c).pendingSignals("delivery").length());
    DispatchService.deliverNotifications(c,v,messages);assertTrue(shownNotification("management_jobs",9030));assertTrue(shownNotification(null,3));
    JSONObject limited=new JSONObject(managerUser);limited.getJSONObject("capabilities").put("view_team",false);v.put("user",limited.toString());ManagementNotifications.reconcile(c);
    assertFalse("Revogar agenda retira seu alerta sem afetar frota",shownNotification("management_jobs",9030));assertTrue(shownNotification(null,3));v.put("user",managerUser);DispatchService.deliverNotifications(c,v,messages);
    ManagementActivity activity=(ManagementActivity)instrument.startActivitySync(new Intent(c,ManagementActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
    try{
      Thread.sleep(1000);instrument.waitForIdleSync();
      instrument.runOnMainSync(()->{View bell=described(activity.getWindow().getDecorView(),"Notificações de gerência: ativadas");assertNotNull("Sino visível",bell);bell.performClick();});
      boolean clicked=false;long until=System.currentTimeMillis()+5000;while(!clicked&&System.currentTimeMillis()<until){clicked=clickWord("Alertas de gerência");if(!clicked)Thread.sleep(50);}assertTrue("Controle de alertas de gerência acessível",clicked);
      until=System.currentTimeMillis()+3000;while(ManagementNotifications.enabled(v)&&System.currentTimeMillis()<until)Thread.sleep(50);
      instrument.waitForIdleSync();assertFalse("Preferência desabilitada",ManagementNotifications.enabled(v));assertFalse("Alerta gerencial removido",shownNotification("management_jobs",9030));assertTrue("Alerta pessoal preservado",shownNotification(null,3));screenshot("management-bell-107.png");
    }
    finally{instrument.runOnMainSync(activity::finish);ManagementNotifications.set(c,false);}
  }
}
