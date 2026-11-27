package br.com.pontocom.agenda;

import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.view.*;
import android.widget.*;
import java.util.*;
import org.json.*;

/** Bounded native conversations; text, parties and delivery always share a row. */
final class MessagesUi {
  final MainActivity m;
  final Vault v;
  final boolean dark;
  final int user;
  final Typeface font;
  final LinkedHashMap<String,JSONObject> messages=new LinkedHashMap<>();
  final LinkedHashMap<String,List<JSONObject>> conversations=new LinkedHashMap<>();
  MessagesUi(MainActivity activity){
    m=activity;v=m.messageVault();dark=v.get("theme").equals("dark");user=m.messageUser().optInt("id");font=Typeface.createFromAsset(m.getAssets(),"NotoSans-Regular.ttf");
    String account=NotificationRoutes.account(v);
    JSONArray cache=TeamMessages.array(v.get(TeamMessages.key(account,"cache"))),out=TeamMessages.array(v.get(TeamMessages.key(account,"outbox")));
    for(int i=0;i<cache.length();i++){JSONObject row=cache.optJSONObject(i);if(row!=null&&(!row.optBoolean("office_only_to_me")||row.optInt("sender")==user||m.can("receive_dispatch_notices")))messages.put(row.optString("id"),row);}
    for(int i=0;i<out.length();i++){JSONObject queued=out.optJSONObject(i);if(queued==null)continue;JSONObject row=TeamMessages.object(queued.toString());try{row.put("local_outbox",true);}catch(JSONException ignored){}if(!messages.containsKey(row.optString("id")))messages.put(row.optString("id"),row);}
    try{JSONArray notices=OfflineStore.get(m).noticeMessages();for(int i=0;i<notices.length();i++){JSONObject n=notices.getJSONObject(i);String id=n.optString("id");if(messages.containsKey(id))continue;JSONObject context=n.optJSONObject("context");if(context==null)context=new JSONObject();int local=n.optInt("local_status");JSONObject row=new JSONObject().put("id",id).put("sender",user).put("sender_name","Você").put("subject","Atendimento #"+context.optString("identifier")+" · "+context.optString("client_name")).put("body",n.optString("message")).put("created_at",n.optString("created_at")).put("to_office",true).put("state","active").put("can_reply",true).put("dispatch_source",n).put("local_dispatch",true).put("local_dispatch_status",local);messages.put(id,row);}}catch(Exception ignored){}
    for(JSONObject row:new ArrayList<>(messages.values())){JSONObject source=row.optJSONObject("dispatch_source");if(source==null||messages.containsKey(source.optString("id")))continue;try{JSONObject context=source.optJSONObject("context");if(context==null)context=new JSONObject();JSONObject original=new JSONObject().put("id",source.optString("id")).put("sender",source.optInt("technician")).put("sender_name",source.optString("technician_name")).put("subject","Atendimento #"+context.optString("identifier")+" · "+context.optString("client_name")).put("body",source.optString("message")).put("created_at",source.optString("device_created_at")).put("to_office",true).put("state","active").put("can_reply",true).put("dispatch_source",source);messages.put(original.optString("id"),original);}catch(Exception ignored){}}
    for(JSONObject row:messages.values()){String root=root(row);List<JSONObject> group=conversations.get(root);if(group==null){group=new ArrayList<>();conversations.put(root,group);}group.add(row);}
    for(List<JSONObject> group:conversations.values())sortConversation(group);
  }
  static void sortConversation(List<JSONObject> group){
    List<JSONObject> pending=new ArrayList<>(group);Collections.sort(pending,(a,b)->Long.compare(time(a),time(b)));Set<String> remaining=new HashSet<>();for(JSONObject row:pending)remaining.add(row.optString("id"));group.clear();
    while(!pending.isEmpty()){int chosen=0;for(int i=0;i<pending.size();i++){if(!remaining.contains(pending.get(i).optString("parent"))){chosen=i;break;}}JSONObject row=pending.remove(chosen);remaining.remove(row.optString("id"));group.add(row);}
  }
  int dp(int value){return MobileUi.dp(m,value);}
  static long time(JSONObject row){long at=NotificationRoutes.stamp(row.optString("created_at"));return at>0?at:NotificationRoutes.stamp(row.optString("server_received_at"));}
  String root(JSONObject row){String id=row.optString("id");Set<String> visited=new HashSet<>();while(row!=null&&visited.add(id)){String parent=row.optString("parent");if(parent.isEmpty()||parent.equals("null"))return id;id=parent;row=messages.get(parent);}return id;}
  TextView text(LinearLayout host,String value,int size,boolean bold,boolean muted){TextView t=new TextView(m);t.setText(value);t.setTypeface(font,bold?Typeface.BOLD:Typeface.NORMAL);t.setTextSize(size);t.setTextColor(muted?MobileUi.muted(dark):MobileUi.ink(dark));t.setLineSpacing(dp(2),1f);LinearLayout.LayoutParams p=new LinearLayout.LayoutParams(-1,-2);p.topMargin=dp(3);host.addView(t,p);return t;}
  LinearLayout surface(boolean mine,boolean unread){LinearLayout box=new LinearLayout(m);box.setOrientation(LinearLayout.VERTICAL);box.setPadding(dp(12),dp(10),dp(12),dp(10));GradientDrawable shape=new GradientDrawable();shape.setColor(mine?(dark?0xff1b3049:0xffedf4ff):(dark?0xff192739:0xfff9fbfd));shape.setCornerRadius(dp(10));shape.setStroke(dp(1),unread?MobileUi.blue(dark):(dark?0xff34475c:0xffccd7e3));box.setBackground(MobileUi.ripple(dark,shape));return box;}
  void add(LinearLayout box,boolean mine,boolean bubble){LinearLayout.LayoutParams p=new LinearLayout.LayoutParams(-1,-2);p.topMargin=dp(8);if(bubble){p.leftMargin=mine?dp(20):0;p.rightMargin=mine?0:dp(20);}box.setLayoutParams(p);m.messageControl(box);}
  String from(JSONObject row){return row.optInt("sender")==user?"Você":row.optString("sender_name","Equipe");}
  String to(JSONObject row){
    if(row.optBoolean("to_office"))return "Administração";
    if(row.optInt("sender")!=user)return "Você";
    JSONObject original=messages.get(root(row)),source=row.optJSONObject("dispatch_source");if(source==null&&original!=null)source=original.optJSONObject("dispatch_source");
    if(source!=null)return source.optInt("technician",original==null?0:original.optInt("sender"))==user?"Administração":source.optString("technician_name","Técnico do atendimento");
    JSONArray receipts=row.optJSONArray("receipts");List<String> names=new ArrayList<>();
    if(receipts!=null)for(int i=0;i<receipts.length();i++)names.add(receipts.optJSONObject(i).optString("name"));
    if(names.isEmpty()){
      JSONArray targets=row.optJSONArray("recipients"),contacts=TeamMessages.array(v.get(TeamMessages.key(NotificationRoutes.account(v),"contacts")));
      if(targets!=null)for(int i=0;i<targets.length();i++){String name="Usuário #"+targets.optInt(i);for(int j=0;j<contacts.length();j++)if(contacts.optJSONObject(j).optInt("id")==targets.optInt(i))name=contacts.optJSONObject(j).optString("name");names.add(name);}
    }
    if(names.isEmpty()){JSONObject parent=messages.get(row.optString("parent"));if(parent!=null)return from(parent);}
    return names.isEmpty()?"Administração":android.text.TextUtils.join(", ",names);
  }
  String title(String id,List<JSONObject> group){JSONObject first=messages.get(id);return (first==null?group.get(0):first).optString("subject").replaceFirst("(?i)^(Re: ?)+","");}
  String state(JSONObject row){JSONObject source=row.optJSONObject("dispatch_source");if(source!=null&&row.optString("id").equals(source.optString("id"))){if(source.optString("state").equals("accepted"))return "Aviso aceito · conversa disponível";if(source.optString("state").equals("contact"))return "Contato solicitado · conversa disponível";}if(row.optBoolean("local_dispatch"))return row.optInt("local_dispatch_status")==1?"Enviado · aguardando sincronizar conversa":row.optInt("local_dispatch_status")==-1?"Falha no envio · aviso preservado no celular":"Guardado no celular · aguardando envio";if(row.optBoolean("local_outbox")){String error=v.get(TeamMessages.key(NotificationRoutes.account(v),"error-"+row.optString("id")));return error.isEmpty()?"Guardado no celular · aguardando envio":error;}if(!TeamMessages.active(row))return row.optString("state").equals("cancelled")?"Aviso cancelado":"Fechado pela equipe";return row.optInt("sender")==user?"Envio confirmado no servidor":TeamMessages.unread(row,user)?"Não lido":"Recebido no celular";}
  static void render(MainActivity m,String selected){new MessagesUi(m).draw(selected);}
  void draw(String selected){
    String account=NotificationRoutes.account(v);m.screen("Avisos","Conversas da equipe");m.messageScreen=true;m.messageSelection=selected;
    m.messageToolbar(()->TeamMessages.compose(m,null),selected==null?()->m.showList(false):()->TeamMessages.open(m,null));
    if(selected==null)inbox();else chat(selected);
    m.messageRevision=v.get(TeamMessages.key(account,"cache"))+v.get(TeamMessages.key(account,"outbox"));
  }
  void inbox(){
    List<String> ids=new ArrayList<>(conversations.keySet());Collections.sort(ids,(a,b)->Long.compare(time(conversations.get(b).get(conversations.get(b).size()-1)),time(conversations.get(a).get(conversations.get(a).size()-1))));
    int shown=Math.min(m.messageListLimit,ids.size());
    for(int i=0;i<shown;i++){
      String id=ids.get(i);List<JSONObject> group=conversations.get(id);JSONObject last=group.get(group.size()-1);int count=0;for(JSONObject row:group)if(!row.optBoolean("local_outbox")&&TeamMessages.unread(row,user))count++;
      LinearLayout box=surface(false,count>0);box.setContentDescription("Conversa: "+title(id,group));box.setFocusable(true);box.setClickable(true);
      TextView title=text(box,title(id,group)+(count>0?"  ·  "+count+" não lido(s)":""),16,true,false);title.setMaxLines(2);title.setEllipsize(android.text.TextUtils.TruncateAt.END);
      text(box,"De "+from(last)+"  →  Para "+to(last),12,true,true);
      TextView preview=text(box,last.optString("body"),14,false,false);preview.setMaxLines(2);preview.setEllipsize(android.text.TextUtils.TruncateAt.END);
      text(box,NotificationRoutes.when(last.optString("created_at"))+"  ·  "+group.size()+" mensagem(ns)  ·  "+state(last),11,false,true);
      box.setOnClickListener(view->{m.messageThreadLimit=30;TeamMessages.open(m,id);});add(box,false,false);
    }
    if(shown<ids.size())m.button("Ver mais conversas",()->{ScrollView before=m.messageScroll();int y=before==null?0:before.getScrollY();m.messageListLimit+=50;render(m,null);ScrollView after=m.messageScroll();if(after!=null)after.post(()->after.scrollTo(0,y));});
    if(ids.isEmpty()){LinearLayout empty=surface(false,false);text(empty,"Nenhuma conversa",16,true,false);text(empty,"Os avisos recebidos e enviados ficam organizados aqui, inclusive sem internet.",13,false,true);add(empty,false,false);}
    m.button("Conferir envios pendentes de atendimentos",m::legacyNotices);
  }
  void chat(String selected){
    JSONObject message=messages.get(selected);String id=message==null?selected:root(message);List<JSONObject> group=conversations.get(id);
    if(group==null){LinearLayout missing=surface(false,false);text(missing,"Conversa indisponível",16,true,false);text(missing,"O aviso pode ter sido apagado, retirado desta conta ou ainda não ter chegado ao celular.",13,false,true);add(missing,false,false);m.button("Todos os avisos",()->TeamMessages.open(m,null));return;}
    LinearLayout heading=new LinearLayout(m);heading.setOrientation(LinearLayout.VERTICAL);text(heading,title(id,group),18,true,false);text(heading,group.size()+" mensagem(ns)",12,false,true);add(heading,false,false);
    int first=Math.max(0,group.size()-m.messageThreadLimit);if(first>0)m.button("Ver mensagens anteriores",()->{ScrollView before=m.messageScroll();int y=before==null?0:before.getScrollY(),height=before==null?0:before.getChildAt(0).getHeight();m.messageThreadLimit+=30;render(m,id);ScrollView after=m.messageScroll();if(after!=null)after.post(()->after.scrollTo(0,y+Math.max(0,after.getChildAt(0).getHeight()-height)));});
    List<JSONObject> read=new ArrayList<>();JSONObject reply=null;
    for(int i=first;i<group.size();i++){
      JSONObject row=group.get(i);boolean mine=row.optInt("sender")==user;LinearLayout box=surface(mine,false);box.setContentDescription("Mensagem de "+from(row));
      text(box,"De "+from(row)+"  →  Para "+to(row),12,true,true);
      text(box,row.optString("body"),15,false,false).setTextIsSelectable(true);
      text(box,NotificationRoutes.when(row.optString("created_at"))+"  ·  "+(!mine&&TeamMessages.active(row)?"Recebido no celular":state(row)),11,false,true);
      JSONArray receipts=row.optJSONArray("receipts");if(mine&&receipts!=null)for(int j=0;j<receipts.length();j++){
        JSONObject r=receipts.optJSONObject(j);String received=NotificationRoutes.when(r.optString("mobile_delivered_at")),seen=NotificationRoutes.when(r.optString("mobile_viewed_at"));
        text(box,r.optString("name")+" · "+(received.isEmpty()?"Aguardando recebimento no celular":"Recebido "+received)+(seen.isEmpty()?" · Não visualizado no celular":" · Visualizado "+seen),11,false,true);
      }
      JSONObject source=row.optJSONObject("dispatch_source");if(source!=null&&source.optString("state").equals("accepted"))text(box,"Aceito por "+source.optString("handled_by")+" · "+NotificationRoutes.when(source.optString("handled_at")),11,true,true);else if(source!=null&&source.optString("state").equals("contact"))text(box,"Contato solicitado por "+source.optString("handled_by")+" · "+NotificationRoutes.when(source.optString("handled_at")),11,true,true);
      add(box,mine,true);
      if(row.optBoolean("can_reply")&&row.optString("state","active").equals("active"))reply=row;
      if(!mine&&!row.optBoolean("local_outbox")){read.add(row);if(row.optBoolean("can_reply")&&row.optString("state","active").equals("active"))reply=row;}
    }
    if(!read.isEmpty())try{TeamMessages.viewedMany(m,read);TeamMessages.request(m);}catch(Exception e){m.error(e);}
    if(message!=null&&message.optInt("absence_technician") == user)m.button("OK",()->TeamMessages.open(m,null));
    if(reply!=null){final JSONObject parent=reply;m.button(parent.has("dispatch_source")?"Continuar conversa":"Responder a "+from(parent),()->TeamMessages.compose(m,parent));}
  }
}
