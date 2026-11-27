package br.com.pontocom.agenda;
import android.content.*;
import android.os.*;
import java.util.*;
import org.json.*;

public class DispatchConversation125Test extends DispatchFlowTest {
 void shell(String cmd)throws Exception{ParcelFileDescriptor fd=instrument.getUiAutomation().executeShellCommand(cmd);try(java.io.InputStream in=new ParcelFileDescriptor.AutoCloseInputStream(fd)){byte[] b=new byte[1024];while(in.read(b)!=-1){}}}
 void syncMessages()throws Exception{long until=System.currentTimeMillis()+45000;while(TeamMessages.isRunning()&&System.currentTimeMillis()<until)Thread.sleep(100);TeamMessages.forceRequest(context);while(TeamMessages.isRunning()&&System.currentTimeMillis()<until)Thread.sleep(100);assertFalse(TeamMessages.isRunning());}
 public void testOfflineNoticeAndFollowupBecomeOneConversation()throws Exception{
  shell("svc wifi enable");shell("svc data enable");JSONObject j=job();OfflineStore store=OfflineStore.get(context);store.saveRemote(j);launch();context.stopService(new Intent(context,DispatchService.class));
  String account=NotificationRoutes.account(vault);String notice=store.queueNotice(j,"Pergunta nativa QA125 sobre o atendimento");String follow=UUID.randomUUID().toString();
  try{
   shell("svc wifi disable");shell("svc data disable");
   instrument.runOnMainSync(()->{MessagesUi.render(activity,notice);String text=text(activity.findViewById(android.R.id.content));assertTrue(text.contains("Pergunta nativa QA125"));assertTrue(text.contains("Continuar conversa"));});
   TeamMessages.enqueue(context,new JSONObject().put("id",follow).put("sender",new JSONObject(vault.get("user")).getInt("id")).put("parent",notice).put("subject","Re: atendimento QA125").put("body","Complemento offline QA125").put("created_at",Gps.iso(System.currentTimeMillis())).put("recipients",new JSONArray()).put("to_office",false));
   instrument.runOnMainSync(()->{MessagesUi ui=new MessagesUi(activity);assertNotNull(ui.conversations.get(notice));assertEquals(2,ui.conversations.get(notice).size());assertEquals(notice,ui.conversations.get(notice).get(0).optString("id"));MessagesUi.render(activity,notice);assertFalse(text(activity.findViewById(android.R.id.content)).contains("Para Você"));});Thread.sleep(300);screenshot("dispatch125-offline.png");
   shell("svc wifi enable");shell("svc data enable");Thread.sleep(800);DispatchChannels.flush(context);syncMessages();
   JSONObject original=(JSONObject)new Api(vault).request("GET","/api/team-messages/?id="+notice+"&history=1",null);assertEquals(notice,original.getJSONArray("results").getJSONObject(0).getString("id"));
   JSONObject replies=(JSONObject)new Api(vault).request("GET","/api/team-messages/?thread="+notice+"&history=1",null);assertEquals(2,replies.getJSONArray("results").length());
   assertFalse(vault.get(TeamMessages.key(account,"outbox")).contains(follow));
   instrument.runOnMainSync(()->{MessagesUi ui=new MessagesUi(activity);assertNotNull(ui.conversations.get(notice));assertEquals(2,ui.conversations.get(notice).size());assertEquals(notice,ui.conversations.get(notice).get(0).optString("id"));MessagesUi.render(activity,notice);});Thread.sleep(300);screenshot("dispatch125-online.png");
  }finally{shell("svc wifi enable");shell("svc data enable");}
 }
}
