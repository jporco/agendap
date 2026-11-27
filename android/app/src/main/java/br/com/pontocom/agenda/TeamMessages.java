package br.com.pontocom.agenda;

import android.content.Context;
import android.text.*;
import android.view.View;
import android.widget.*;
import java.io.IOException;
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicBoolean;
import org.json.*;

/** Operational inbox/outbox. Persist content before delivery receipts; opening is separate. */
final class TeamMessages {
  private static final ExecutorService worker=Executors.newSingleThreadExecutor();
  private static final AtomicBoolean running=new AtomicBoolean();
  private static final List<RefreshResult> refreshCallbacks = new ArrayList<>();
  private static final ChannelRetry retry=new ChannelRetry();
  static String key(String account,String type){return "messages-"+type+"-"+account;}
  static JSONArray array(String value){try{return new JSONArray(value);}catch(Exception ignored){return new JSONArray();}}
  static JSONObject object(String value){try{return new JSONObject(value);}catch(Exception ignored){return new JSONObject();}}
  static boolean active(JSONObject row){return row.optString("state","active").equals("active")&&(row.isNull("closed_at")||row.optString("closed_at").isEmpty());}
  static boolean unread(JSONObject row,int user){return row!=null&&active(row)&&row.optInt("sender")!=user&&!row.optBoolean("mobile_viewed_to_me")&&!row.has("local_viewed_at");}
  static int unreadCount(Vault v){
    String account=NotificationRoutes.account(v),saved=v.get(key(account,"unread"));
    try{if(!saved.isEmpty())return Math.max(0,Integer.parseInt(saved));}catch(Exception ignored){}
    // Updating while offline must retain a useful badge for the previous cache.
    int count=0,user=object(v.get("user")).optInt("id");JSONArray rows=array(v.get(key(account,"cache")));
    for(int i=0;i<rows.length();i++)if(unread(rows.optJSONObject(i),user))count++;
    return count;
  }
  static void recount(Vault v,String account,int total) throws Exception {
    int local=0,user=new JSONObject(v.get("user")).getInt("id");JSONArray rows=array(v.get(key(account,"cache")));
    for(int i=0;i<rows.length();i++){JSONObject row=rows.getJSONObject(i);if(active(row)&&row.optInt("sender")!=user&&row.has("local_viewed_at")&&!row.optBoolean("mobile_viewed_to_me"))local++;}
    v.put(key(account,"unread"),String.valueOf(Math.max(0,total-local)));
  }
  static synchronized JSONObject enqueue(Context c,JSONObject body) throws Exception {
    return enqueue(c,body,NotificationRoutes.account(new Vault(c)));
  }
  static synchronized JSONObject enqueue(Context c,JSONObject body,String expectedAccount) throws Exception {
    Vault v=new Vault(c);String account=NotificationRoutes.account(v);
    if(!account.equals(expectedAccount))throw new IOException("Conta ou servidor alterado. O rascunho foi preservado.");
    if(body.getInt("sender")!=new JSONObject(v.get("user")).getInt("id"))throw new IOException("Conta alterada. Volte à agenda.");
    JSONArray out=array(v.get(key(account,"outbox")));
    if(out.length()>=500)throw new IOException("Envie os avisos anteriores antes de continuar. Nenhuma mensagem foi apagada.");
    for(int i=0;i<out.length();i++)if(out.getJSONObject(i).getString("id").equals(body.getString("id")))return body;
    out.put(body);v.put(key(account,"outbox"),out.toString());retry.reset(account);return body;
  }
  static synchronized boolean delivered(Vault v,String account,JSONObject message) throws Exception {
    if(!account.equals(NotificationRoutes.account(v)))return false;
    JSONArray cache=array(v.get(key(account,"cache")));LinkedHashMap<String,JSONObject> rows=new LinkedHashMap<>();
    for(int i=0;i<cache.length();i++)rows.put(cache.getJSONObject(i).getString("id"),cache.getJSONObject(i));
    JSONObject prior=rows.get(message.getString("id"));
    if(prior!=null)for(String field:new String[]{"local_delivered_at","local_viewed_at"})if(prior.has(field))message.put(field,prior.get(field));
    if(!message.has("local_delivered_at"))message.put("local_delivered_at",Gps.iso(System.currentTimeMillis()));
    rows.put(message.getString("id"),message);JSONArray bounded=new JSONArray();List<JSONObject> values=new ArrayList<>(rows.values());
    int userId=new JSONObject(v.get("user")).getInt("id");
    Collections.sort(values,(a,b)->{boolean au=unread(a,userId),bu=unread(b,userId);return au!=bu?(au?-1:1):b.optString("server_received_at").compareTo(a.optString("server_received_at"));});
    boolean kept=false;
    for(int i=0;i<Math.min(500,values.size());i++){bounded.put(values.get(i));if(values.get(i).optString("id").equals(message.getString("id")))kept=true;}
    v.put(key(account,"cache"),bounded.toString());
    if(!kept)return false;
    if(message.optInt("sender")!=new JSONObject(v.get("user")).getInt("id")&&(!message.optBoolean("mobile_delivered_to_me")||message.has("local_viewed_at")&&!message.optBoolean("mobile_viewed_to_me")))receipt(v,account,message);
    return true;
  }
  static void receipt(Vault v,String account,JSONObject message) throws Exception {
    JSONObject pending=object(v.get(key(account,"receipts")));
    JSONObject ack=new JSONObject().put("id",message.getString("id")).put("delivered_at",message.getString("local_delivered_at"));
    if(message.has("local_viewed_at"))ack.put("viewed_at",message.getString("local_viewed_at"));
    pending.put(message.getString("id"),ack);v.put(key(account,"receipts"),pending.toString());
  }
  static synchronized void viewed(Context c,JSONObject message) throws Exception {
    Vault v=new Vault(c);String account=NotificationRoutes.account(v);
    boolean cached=false;JSONArray rows=array(v.get(key(account,"cache")));
    for(int i=0;i<rows.length();i++)if(rows.getJSONObject(i).getString("id").equals(message.getString("id")))cached=true;
    if(!cached)throw new IOException("Mensagem não disponível nesta conta.");
    boolean wasUnread=unread(message,new JSONObject(v.get("user")).getInt("id"));int count=unreadCount(v);
    if(!message.has("local_delivered_at"))message.put("local_delivered_at",Gps.iso(System.currentTimeMillis()));
    if(!message.has("local_viewed_at"))message.put("local_viewed_at",Gps.iso(System.currentTimeMillis()));
    delivered(v,account,message);
    if(wasUnread)v.put(key(account,"unread"),String.valueOf(Math.max(0,count-1)));
    if(message.optString("id").equals(v.get(key(account,"notification"))))((android.app.NotificationManager)c.getSystemService(Context.NOTIFICATION_SERVICE)).cancel("team_messages",9011);
    OfflineSync.broadcast(c);
    retry.reset(account);
  }
  interface RefreshResult { void done(boolean success); }
  static void request(Context context) { request(context, null); }
  private static void request(Context context, RefreshResult callback) {
    Context app = context.getApplicationContext();
    synchronized (refreshCallbacks) {
      if (callback != null) refreshCallbacks.add(callback);
      if (!running.compareAndSet(false, true)) return;
    }
    worker.execute(() -> {
      boolean success = false;
      try { success = flush(app); }
      finally {
        final boolean result = success;
        List<RefreshResult> completed;
        synchronized (refreshCallbacks) {
          completed = new ArrayList<>(refreshCallbacks);
          refreshCallbacks.clear();
          running.set(false);
        }
        if (!completed.isEmpty()) new android.os.Handler(android.os.Looper.getMainLooper())
            .post(() -> { for (RefreshResult item : completed) item.done(result); });
      }
    });
  }
  static void forceRequest(Context context){forceRequest(context, null);}
  static void forceRequest(Context context, RefreshResult callback) {
    retry.reset(NotificationRoutes.account(new Vault(context)));
    request(context, callback);
  }
  static boolean isRunning(){return running.get();}
  static boolean flush(Context c){
    Vault v=new Vault(c);String server=v.get("server"),token=v.get("token"),account=NotificationRoutes.account(v);
    if(token.isEmpty()||account.isEmpty()||!retry.ready(account))return false;
    try {
      int userId=new JSONObject(v.get("user")).getInt("id");
      Api api=new Api(v,server,token);JSONArray out=array(v.get(key(account,"outbox")));
      int unreadTotal=-1;
      Set<String> blocked=new HashSet<>();JSONArray originalNotices=OfflineStore.get(c).noticeMessages();for(int n=0;n<originalNotices.length();n++){JSONObject original=originalNotices.getJSONObject(n);if(original.optInt("local_status")!=1)blocked.add(original.optString("id"));}
      for(int i=0;i<out.length();i++){
        if(!token.equals(v.get("token")))return false;
        JSONObject body=out.getJSONObject(i);
        if(blocked.contains(body.optString("parent"))){blocked.add(body.optString("id"));continue;}
        try{
          JSONObject result=(JSONObject)api.request("POST","/api/team-messages/",body);
          if(!token.equals(v.get("token")))return false;
          synchronized(TeamMessages.class){JSONArray current=array(v.get(key(account,"outbox"))),remaining=new JSONArray();for(int j=0;j<current.length();j++)if(!current.getJSONObject(j).getString("id").equals(body.getString("id")))remaining.put(current.get(j));v.put(key(account,"outbox"),remaining.toString());delivered(v,account,result);}
        }catch(Api.Failure error){blocked.add(body.optString("id"));if(error.status==401||OfflineSync.connectionError(error))throw error;v.put(key(account,"error-"+body.getString("id")),error.getMessage());}
      }
      for(String suffix:new String[]{"?history=1","?undelivered=1&history=1"}){
        JSONObject data=(JSONObject)api.request("GET","/api/team-messages/"+suffix,null);
        if(!token.equals(v.get("token")))return false;
        JSONArray messages=data.getJSONArray("results");
        unreadTotal=data.optInt("unread_count",unreadTotal);
        for(int i=0;i<messages.length();i++){
          JSONObject message=messages.getJSONObject(i);boolean fresh=true,kept;
          synchronized(TeamMessages.class){JSONArray cached=array(v.get(key(account,"cache")));for(int j=0;j<cached.length();j++)if(cached.getJSONObject(j).optString("id").equals(message.optString("id")))fresh=false;kept=delivered(v,account,message);}
          if(kept&&fresh&&unread(message,userId)&&token.equals(v.get("token"))){DispatchService.noticeAction(c,"team_messages",9011,message.optString("subject"),message.optString("sender_name")+": "+message.optString("body"),"team_message",0,message.getString("id"));v.put(key(account,"notification"),message.getString("id"));}
        }
      }
      JSONArray known=new JSONArray();synchronized(TeamMessages.class){JSONArray cached=array(v.get(key(account,"cache")));for(int i=0;i<cached.length();i++)known.put(cached.getJSONObject(i).getString("id"));}
      if(known.length()>0){
        JSONObject data=(JSONObject)api.request("POST","/api/team-messages/state/",new JSONObject().put("ids",known));
        if(!token.equals(v.get("token")))return false;
        unreadTotal=data.optInt("unread_count",unreadTotal);
        synchronized(TeamMessages.class){
          JSONObject states=new JSONObject();JSONArray changes=data.getJSONArray("results");for(int i=0;i<changes.length();i++)states.put(changes.getJSONObject(i).getString("id"),changes.getJSONObject(i));
          JSONArray remaining=new JSONArray(),cached=array(v.get(key(account,"cache")));JSONObject pending=object(v.get(key(account,"receipts")));
          for(int i=0;i<cached.length();i++){JSONObject row=cached.getJSONObject(i),state=states.optJSONObject(row.getString("id"));
            if(state!=null&&state.optBoolean("removed")){pending.remove(row.getString("id"));}
            else {if(state!=null)for(Iterator<String> it=state.keys();it.hasNext();){String field=it.next();row.put(field,state.get(field));}remaining.put(row);}
            if(state!=null&&(state.optBoolean("removed")||!active(row))&&row.getString("id").equals(v.get(key(account,"notification"))))((android.app.NotificationManager)c.getSystemService(Context.NOTIFICATION_SERVICE)).cancel("team_messages",9011);
          }
          v.put(key(account,"cache"),remaining.toString());v.put(key(account,"receipts"),pending.toString());
        }
      }
      if(unreadTotal>=0)recount(v,account,unreadTotal);
      if(new JSONObject(v.get("user")).optJSONObject("capabilities")!=null&&new JSONObject(v.get("user")).getJSONObject("capabilities").optBoolean("send_team_messages")){
        JSONArray contacts=(JSONArray)api.request("GET","/api/team-messages/contacts/",null);if(token.equals(v.get("token")))v.put(key(account,"contacts"),contacts.toString());
      }
      JSONObject pending; synchronized(TeamMessages.class){pending=object(v.get(key(account,"receipts")));}
      JSONArray batch=new JSONArray();for(Iterator<String> it=pending.keys();it.hasNext()&&batch.length()<100;)batch.put(pending.getJSONObject(it.next()));
      if(batch.length()>0){
        JSONObject result=(JSONObject)api.request("POST","/api/team-messages/receipts/",new JSONObject().put("user",userId).put("receipts",batch));
        if(!token.equals(v.get("token")))return false;
        synchronized(TeamMessages.class){JSONObject current=object(v.get(key(account,"receipts")));for(String type:new String[]{"accepted","rejected"}){JSONArray ids=result.optJSONArray(type);if(ids!=null)for(int i=0;i<ids.length();i++){String id=ids.getString(i);JSONObject before=pending.optJSONObject(id),after=current.optJSONObject(id);if(before!=null&&after!=null&&before.optString("viewed_at").equals(after.optString("viewed_at")))current.remove(id);}}v.put(key(account,"receipts"),current.toString());}
      }
      retry.success(account);OfflineSync.broadcast(c);
      return true;
    }catch(Exception ignored){retry.failed(account);return false;}
  }
  static void open(MainActivity m,String selected){
    boolean changed=!m.messageScreen||!Objects.equals(selected,m.messageSelection);
    request(m);render(m,selected);
    if(changed&&selected!=null){ScrollView scroll=m.messageScroll();if(scroll!=null)scroll.post(()->scroll.fullScroll(View.FOCUS_DOWN));}
  }
  static void refresh(MainActivity m){
    Vault v=m.messageVault();String account=NotificationRoutes.account(v);
    String revision=v.get(key(account,"cache"))+v.get(key(account,"outbox"));
    if(!revision.equals(m.messageRevision)){ScrollView before=m.messageScroll();int y=before==null?0:before.getScrollY();render(m,m.messageSelection);ScrollView after=m.messageScroll();if(after!=null)after.post(()->after.scrollTo(0,y));}
  }
  static void render(MainActivity m,String selected){
    MessagesUi.render(m,selected);
  }
  static synchronized void viewedMany(Context c,List<JSONObject> shown) throws Exception {
    Vault v=new Vault(c);String account=NotificationRoutes.account(v);int user=object(v.get("user")).optInt("id"),count=unreadCount(v),read=0;
    Set<String> ids=new HashSet<>();for(JSONObject row:shown)ids.add(row.getString("id"));
    JSONArray cached=array(v.get(key(account,"cache")));JSONObject pending=object(v.get(key(account,"receipts")));boolean changed=false;
    String now=Gps.iso(System.currentTimeMillis());
    for(int i=0;i<cached.length();i++){JSONObject row=cached.getJSONObject(i);if(!ids.contains(row.getString("id"))||row.optInt("sender")==user||row.has("local_viewed_at"))continue;
      if(unread(row,user))read++;
      if(!row.has("local_delivered_at"))row.put("local_delivered_at",now);row.put("local_viewed_at",now);
      pending.put(row.getString("id"),new JSONObject().put("id",row.getString("id")).put("delivered_at",row.getString("local_delivered_at")).put("viewed_at",now));changed=true;
    }
    // Content was already cached before opening. Persist the new read intent
    // first so process death cannot lose it between the two preference commits.
    if(changed){v.put(key(account,"receipts"),pending.toString());v.put(key(account,"cache"),cached.toString());v.put(key(account,"unread"),String.valueOf(Math.max(0,count-read)));retry.reset(account);if(ids.contains(v.get(key(account,"notification"))))((android.app.NotificationManager)c.getSystemService(Context.NOTIFICATION_SERVICE)).cancel("team_messages",9011);OfflineSync.broadcast(c);}
  }
  static void compose(MainActivity m,JSONObject parent){
    String account=NotificationRoutes.account(m.messageVault()),draftKey=key(account,"draft-"+(parent==null?"new":parent.optString("id")));
    final int senderId=m.messageUser().optInt("id");
    JSONObject draft=object(m.messageVault().get(draftKey));
    m.screen(parent==null?"Novo aviso / pedido":"Responder aviso","O texto fica guardado no celular até o envio confirmado.");
    m.messageComposing=true;m.messageComposeParent=parent==null?null:parent.optString("id");
    m.button(parent==null?"Voltar aos avisos":"Voltar à conversa",()->open(m,m.messageComposeParent));
    EditText subject=m.field("Assunto",draft.optString("subject",parent==null?"":"Re: "+parent.optString("subject")),android.text.InputType.TYPE_CLASS_TEXT);
    EditText body=m.field("Mensagem",draft.optString("body"),android.text.InputType.TYPE_CLASS_TEXT|android.text.InputType.TYPE_TEXT_FLAG_MULTI_LINE);
    JSONArray targets=draft.optJSONArray("recipients");if(targets==null)targets=new JSONArray();final JSONArray recipients=targets;
    CheckBox office=new CheckBox(m);office.setText("Administração habilitada para receber avisos");office.setChecked(!m.can("send_team_messages")||draft.optBoolean("to_office",false));
    if(parent!=null){JSONObject source=parent.optJSONObject("dispatch_source");m.text("Para: "+(parent.optInt("absence_technician")==senderId?"Administração habilitada para receber avisos":source!=null?(source.optInt("technician")==senderId||parent.optInt("sender")==senderId?"Administração":source.optString("technician_name")):parent.optString("sender_name")),13,true);}
    else if(m.can("send_team_messages")){
      m.messageControl(office);Button choose=m.button(recipients.length()+" destinatário(s) selecionado(s)",()->{});
      office.setOnCheckedChangeListener((button,checked)->{try{if(checked){while(recipients.length()>0)recipients.remove(0);choose.setText("0 destinatário(s) selecionado(s)");}draft.put("to_office",checked).put("recipients",recipients);m.messageVault().put(draftKey,draft.toString());}catch(Exception e){m.error(e);}});
      choose.setOnClickListener(view->{JSONArray contacts=array(m.messageVault().get(key(account,"contacts")));if(contacts.length()==0){m.alert("Conecte uma vez para carregar os destinatários. O texto permanece guardado.");request(m);return;}
        List<JSONObject> people=new ArrayList<>();for(int i=0;i<contacts.length();i++)if(contacts.optJSONObject(i).optInt("id")!=m.messageUser().optInt("id"))people.add(contacts.optJSONObject(i));
        String[] names=new String[people.size()];boolean[] selected=new boolean[people.size()];
        for(int i=0;i<people.size();i++){names[i]=people.get(i).optString("name");for(int j=0;j<recipients.length();j++)if(recipients.optInt(j)==people.get(i).optInt("id"))selected[i]=true;}
        new android.app.AlertDialog.Builder(m).setTitle("Destinatários").setMultiChoiceItems(names,selected,(dialog,index,checked)->selected[index]=checked).setNegativeButton("Voltar",null).setPositiveButton("Selecionar",(dialog,which)->{
          while(recipients.length()>0)recipients.remove(0);for(int i=0;i<selected.length;i++)if(selected[i])recipients.put(people.get(i).optInt("id"));
          if(recipients.length()>0)office.setChecked(false);choose.setText(recipients.length()+" destinatário(s) selecionado(s)");
          try{draft.put("recipients",recipients);m.messageVault().put(draftKey,draft.toString());}catch(Exception e){m.error(e);}
        }).show();
      });
    }else m.text("Para: administração habilitada para receber avisos",13,true);
    Spinner kind=new Spinner(m);kind.setAdapter(new ArrayAdapter<String>(m,android.R.layout.simple_spinner_dropdown_item,new String[]{"Informação / aviso","Pedido / solicitação"}));kind.setSelection(draft.optString("kind").equals("request")?1:0);m.messageControl(kind);
    kind.setOnItemSelectedListener(new AdapterView.OnItemSelectedListener(){public void onNothingSelected(AdapterView<?> view){}public void onItemSelected(AdapterView<?> view,View selected,int position,long id){try{draft.put("kind",position==1?"request":"information");m.messageVault().put(draftKey,draft.toString());}catch(Exception e){m.error(e);}}});
    TextWatcher watcher=new TextWatcher(){public void beforeTextChanged(CharSequence s,int a,int count,int after){}public void onTextChanged(CharSequence s,int a,int before,int count){try{draft.put("subject",subject.getText().toString()).put("body",body.getText().toString());m.messageVault().put(draftKey,draft.toString());}catch(Exception e){m.error(e);}}public void afterTextChanged(Editable text){}};subject.addTextChangedListener(watcher);body.addTextChangedListener(watcher);
    m.button("Guardar e enviar aviso",()->{
      String title=subject.getText().toString().trim(),text=body.getText().toString().trim();
      String selectedKind=kind.getSelectedItemPosition()==1?"request":"information";
      boolean toOffice=parent==null&&office.isChecked();final JSONArray selectedRecipients=array(recipients.toString());
      if(title.isEmpty()||title.length()>100||text.isEmpty()||text.length()>3000){m.alert("Informe assunto de até 100 caracteres e mensagem de até 3.000 caracteres.");return;}
      if(parent==null&&!toOffice&&selectedRecipients.length()==0){m.alert("Selecione ao menos um destinatário.");return;}
      m.run(()->{JSONObject payload=new JSONObject().put("id",UUID.randomUUID().toString()).put("sender",senderId).put("subject",title).put("body",text).put("created_at",Gps.iso(System.currentTimeMillis())).put("kind",selectedKind).put("to_office",toOffice).put("recipients",parent==null?selectedRecipients:new JSONArray());if(parent!=null)payload.put("parent",parent.getString("id"));return enqueue(m,payload,account);},value->{m.messageVault().put(draftKey,"");if(account.equals(NotificationRoutes.account(m.messageVault()))){request(m);open(m,null);}});
    });
  }
}
