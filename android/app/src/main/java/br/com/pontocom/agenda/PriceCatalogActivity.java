package br.com.pontocom.agenda;

import android.app.*;
import android.graphics.Typeface;
import android.os.*;
import android.text.*;
import android.view.*;
import android.widget.*;
import java.net.URLEncoder;
import java.text.NumberFormat;
import java.math.BigDecimal;
import java.util.*;
import java.util.concurrent.*;
import org.json.*;

/** Bounded paginated catalogue with immediate encrypted cache and personal notes. */
public class PriceCatalogActivity extends Activity {
  Vault vault;Api api;String account,token,source="agenda",query="";boolean dark,loading,closed;Typeface font;
  AlertDialog noteDialog;EditText searchField;
  int page=1,next,generation;TextView state;ListView list;Button agenda,general;CatalogAdapter adapter;
  RefreshControl refresh;
  final ArrayList<JSONObject> rows=new ArrayList<>();
  final ExecutorService worker=Executors.newFixedThreadPool(2);final Handler handler=new Handler(Looper.getMainLooper());
  final LinkedHashMap<String,JSONObject> memory=new LinkedHashMap<String,JSONObject>(12,.75f,true){protected boolean removeEldestEntry(Map.Entry<String,JSONObject> entry){return size()>12;}};
  Runnable search;Future<?> request;
  int dp(int n){return MobileUi.dp(this,n);}
  @Override public void onCreate(Bundle saved){
    vault=new Vault(this);dark=vault.get("theme").equals("dark");setTheme(dark?R.style.AppThemeDark:R.style.AppTheme);super.onCreate(saved);
    JSONObject user=ManagementActivity.object(vault.get("user"));if(vault.get("token").isEmpty()||!MobileUi.technician(user)&&!MobileUi.management(user)){finish();return;}
    account=NotificationRoutes.account(vault);token=vault.get("token");api=new Api(vault,vault.get("server"),token);font=Typeface.createFromAsset(getAssets(),"NotoSans-Regular.ttf");
    if(saved!=null){source=saved.getString("source","agenda");query=saved.getString("query","");}build();load(false);
  }
  @Override protected void onSaveInstanceState(Bundle out){out.putString("source",source);out.putString("query",query);super.onSaveInstanceState(out);}
  @Override protected void onDestroy(){closed=true;generation++;if(noteDialog!=null)noteDialog.dismiss();handler.removeCallbacksAndMessages(null);worker.shutdownNow();super.onDestroy();}
  TextView text(String value,int size,boolean bold){TextView t=new TextView(this);t.setText(value);t.setTextSize(size);t.setTextColor(MobileUi.ink(dark));t.setTypeface(font,bold?Typeface.BOLD:Typeface.NORMAL);return t;}
  void build(){
    LinearLayout root=new LinearLayout(this);root.setOrientation(LinearLayout.VERTICAL);root.setPadding(dp(12),0,dp(12),0);root.setBackgroundColor(dark?0xff111d2c:0xfff4f7fb);root.setFocusableInTouchMode(true);
    root.setOnApplyWindowInsetsListener((v,i)->{v.setPadding(dp(12)+i.getSystemWindowInsetLeft(),i.getSystemWindowInsetTop(),dp(12)+i.getSystemWindowInsetRight(),i.getSystemWindowInsetBottom());return i;});setContentView(root);
    LinearLayout heading=new LinearLayout(this);heading.setGravity(Gravity.CENTER_VERTICAL);heading.addView(MobileUi.icon(this,dark,R.drawable.ic_back,"Voltar dos serviços",this::finish),new LinearLayout.LayoutParams(dp(48),dp(48)));heading.addView(text("Serviços e valores",21,true),new LinearLayout.LayoutParams(0,-2,1));
    refresh = new RefreshControl(this, dark, "Atualizar valores", "Consultando valores",
        () -> load(false, !rows.isEmpty()));
    heading.addView(refresh,new LinearLayout.LayoutParams(dp(48),dp(48)));root.addView(heading);
    LinearLayout tabs=new LinearLayout(this);agenda=tab("agenda","Serviços da agenda");general=tab("general","Valores gerais");tabs.addView(agenda,new LinearLayout.LayoutParams(0,dp(52),1));tabs.addView(general,new LinearLayout.LayoutParams(0,dp(52),1));root.addView(tabs);markTabs();
    EditText field=new EditText(this);searchField=field;field.setSingleLine(true);field.setTextSize(14);field.setTypeface(font);field.setTextColor(MobileUi.ink(dark));field.setHintTextColor(MobileUi.muted(dark));field.setHint(source.equals("general")?"Pesquisar em todos, inclusive favoritos":"Pesquisar serviços da agenda");field.setContentDescription("Pesquisar serviços e valores");field.setPadding(dp(12),dp(8),dp(12),dp(8));field.setBackground(MobileUi.surface(this,dark,false));field.setFilters(new InputFilter[]{new InputFilter.LengthFilter(120)});field.setText(query);LinearLayout.LayoutParams searchSize=new LinearLayout.LayoutParams(-1,dp(48));searchSize.setMargins(0,dp(8),0,0);root.addView(field,searchSize);
    state=text("",12,false);state.setTextColor(MobileUi.muted(dark));state.setPadding(dp(2),dp(8),dp(2),dp(8));root.addView(state);
    list=new ListView(this);list.setDivider(new android.graphics.drawable.ColorDrawable(0x00000000));list.setDividerHeight(dp(8));list.setCacheColorHint(0);adapter=new CatalogAdapter();list.setAdapter(adapter);root.addView(list,new LinearLayout.LayoutParams(-1,0,1));
    list.setOnItemClickListener((p,v,position,id)->{JSONObject row=rows.get(position);if(row.optBoolean("more")){page=next;load(true);}else if(source.equals("general")) note(row);});
    field.addTextChangedListener(new TextWatcher(){public void beforeTextChanged(CharSequence s,int a,int c,int d){}public void afterTextChanged(Editable e){}public void onTextChanged(CharSequence s,int a,int b,int c){query=s.toString();page=1;generation++;if(request!=null)request.cancel(true);if(search!=null)handler.removeCallbacks(search);search=()->load(false);handler.postDelayed(search,300);}});root.requestFocus();
  }
  Button tab(String key,String caption){Button b=new Button(this);MobileUi.button(b,dark);b.setText(caption);b.setTextSize(12);b.setOnClickListener(v->{if(search!=null)handler.removeCallbacks(search);source=key;page=1;markTabs();load(false);});return b;}
  void markTabs(){MobileUi.navigation(agenda,dark,source.equals("agenda"),R.drawable.ic_services);MobileUi.navigation(general,dark,source.equals("general"),R.drawable.ic_services);if(searchField!=null)searchField.setHint(source.equals("general")?"Pesquisar em todos, inclusive favoritos":"Pesquisar serviços da agenda");}
  String storage(String area){return "price-catalog-"+account+"-"+area;}
  boolean valid(int version){return !closed&&!isFinishing()&&!isDestroyed()&&version==generation&&token.equals(vault.get("token"))&&account.equals(NotificationRoutes.account(vault));}
  void show(JSONObject data,boolean append,boolean cached,String area){
    if(!append)rows.clear();else if(!rows.isEmpty()&&rows.get(rows.size()-1).optBoolean("more"))rows.remove(rows.size()-1);
    JSONArray items=data.optJSONArray("items");if(items!=null)for(int i=0;i<items.length();i++){
      JSONObject item=PricePreferences.apply(vault,account,area,items.optJSONObject(i));if(!area.equals("general"))try{item.put("favorite",false).put("note","");}catch(JSONException ignored){}int found=-1;
      for(int index=0;index<rows.size();index++)if(rows.get(index).optInt("id")==item.optInt("id")){found=index;break;}
      if(found>=0)rows.set(found,item);else rows.add(item);
    }
    if(area.equals("general")&&cached&&!append&&query.trim().isEmpty()) {JSONArray personal=PricePreferences.saved(vault,account,area);for(int i=0;i<personal.length();i++){JSONObject item=personal.optJSONObject(i);boolean found=false;for(JSONObject row:rows)if(row.optInt("id")==item.optInt("id")){found=true;break;}if(!found)rows.add(item);}}
    sortRows();
    next=data.optInt("next_page");if(next>0)try{rows.add(new JSONObject().put("more",true));}catch(JSONException ignored){}
    adapter.notifyDataSetChanged();String message=data.optInt("total")+" itens · busca em todos";
    if(!data.optBoolean("available",true))message="Catálogo da loja ainda indisponível";
    else if(cached)message+=" · cópia salva no celular";
    else if(data.optBoolean("stale"))message+=" · última cópia da loja";
    if(!data.optString("updated_at").isEmpty()&&!data.isNull("updated_at"))message+="\nAtualizado: "+ManagementActivity.when(data.optString("updated_at"));
    if(area.equals("general")&&PricePreferences.hasPendingGeneral(vault,account))message+="\nPreferências pessoais salvas no celular; aguardando confirmação.";
    state.setText(message);
  }
  void sortRows(){
    final boolean favoritesFirst=source.equals("general")&&query.trim().isEmpty();
    Collections.sort(rows,(a,b)->{if(a.optBoolean("more")!=b.optBoolean("more"))return a.optBoolean("more")?1:-1;int pinned=favoritesFirst?Boolean.compare(b.optBoolean("favorite"),a.optBoolean("favorite")):0;int name=a.optString("name").compareToIgnoreCase(b.optString("name"));return pinned!=0?pinned:name!=0?name:Integer.compare(a.optInt("id"),b.optInt("id"));});
  }
  void rememberVisiblePreference(JSONObject row){
    memory.clear();PricePreferences.remember(vault,account,"general",row);
    JSONObject cached=ManagementActivity.object(vault.get(storage("general")));JSONArray items=cached.optJSONArray("items");
    if(items!=null)for(int i=0;i<items.length();i++)if(items.optJSONObject(i).optInt("id")==row.optInt("id"))try{items.put(i,ManagementActivity.object(row.toString()));}catch(JSONException ignored){}
    if(items!=null)vault.put(storage("general"),cached.toString());
  }
  void favorite(JSONObject row){
    if(!source.equals("general"))return;
    try{boolean selected=!row.optBoolean("favorite");PricePreferences.change(vault,account,"general",row.optInt("id"),new JSONObject().put("favorite",selected));row.put("favorite",selected);rememberVisiblePreference(row);sortRows();adapter.notifyDataSetChanged();if(selected&&query.trim().isEmpty())list.setSelection(0);Toast.makeText(this,selected?"Adicionado aos favoritos":"Retirado dos favoritos",Toast.LENGTH_SHORT).show();load(false,true);}
    catch(Exception e){Toast.makeText(this,"Não foi possível salvar o favorito. Tente novamente.",Toast.LENGTH_SHORT).show();}
  }
  void load(boolean append){load(append,false);}
  void load(boolean append,boolean keepVisible){
    if(!append)page=1;final int version=++generation;final String area=source,q=query,key=area+"|"+query+"|"+page;final int number=page;
    if(request!=null)request.cancel(true);loading=true;
    refresh.setBusy(true);
    JSONObject cached=memory.get(key);if(cached==null&&q.isEmpty()&&number==1)cached=ManagementActivity.object(vault.get(storage(area)));
    if(!keepVisible&&cached!=null&&cached.has("items"))show(cached,append,true,area);else if(!append&&!keepVisible){rows.clear();adapter.notifyDataSetChanged();state.setText("Consultando…");}
    final boolean hadCache=keepVisible||cached!=null&&cached.has("items");
    request=worker.submit(()->{try{
      if(area.equals("general"))PricePreferences.flush(api,account,token);
      JSONObject result=(JSONObject)api.request("GET","/api/price-catalog/?source="+area+"&page="+number+"&q="+URLEncoder.encode(q,"UTF-8"),null,5000,10000);
      runOnUiThread(()->{if(!valid(version))return;loading=false;refresh.setBusy(false);memory.put(key,result);if(q.isEmpty()&&number==1)vault.put(storage(area),result.toString());show(result,append,false,area);});
    }catch(Exception error){runOnUiThread(()->{if(!valid(version))return;loading=false;refresh.setBusy(false);state.setText(hadCache?(area.equals("general")?"Sem atualização agora · mostrando a cópia salva.\nFavoritos e notas deste usuário permanecem no celular.":"Sem atualização agora · mostrando os serviços salvos no celular."):"Não foi possível consultar agora. Reconecte e toque em atualizar.");});}});
  }
  void note(JSONObject row){
    if(!source.equals("general"))return;
    final String area=source;final int id=row.optInt("id");JSONObject pending=PricePreferences.get(vault,account,area,id);boolean conflict=pending.optBoolean("conflict");
    LinearLayout body=new LinearLayout(this);body.setOrientation(LinearLayout.VERTICAL);body.setPadding(dp(20),dp(8),dp(20),dp(4));
    TextView description=text(row.optString("description"),13,false);if(!row.optString("description").isEmpty())body.addView(description);
    TextView personal=text("Minha nota · visível somente para minha conta",12,true);personal.setPadding(0,dp(10),0,dp(6));body.addView(personal);
    EditText input=new EditText(this);input.setTypeface(font);input.setTextSize(15);input.setInputType(InputType.TYPE_CLASS_TEXT|InputType.TYPE_TEXT_FLAG_MULTI_LINE|InputType.TYPE_TEXT_FLAG_CAP_SENTENCES);input.setMinLines(3);input.setMaxLines(7);input.setFilters(new InputFilter[]{new InputFilter.LengthFilter(2000)});input.setText(row.optString("note"));input.setContentDescription("Minha nota do item");body.addView(input,new LinearLayout.LayoutParams(-1,-2));
    if(conflict)body.addView(text("Outra versão da sua nota: "+pending.optString("server_note")+"\nAo salvar, as duas versões serão juntadas.",13,false));
    ScrollView scroll=new ScrollView(this);scroll.addView(body);
    AlertDialog dialog=new AlertDialog.Builder(this).setTitle(row.optString("name")).setView(scroll).setNegativeButton("Cancelar",null).setPositiveButton(conflict?"Juntar e salvar":"Salvar nota",null).create();
    noteDialog=dialog;dialog.setOnDismissListener(v->noteDialog=null);
    dialog.setOnShowListener(v->dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(button->{try{String typed=input.getText().toString().trim();if(conflict&&!pending.optString("server_note").isEmpty()&&!pending.optString("server_note").equals(typed))typed=pending.optString("server_note")+"\n\n"+typed;if(typed.length()>2000){input.setError("A nota deve ter até 2.000 caracteres.");return;}
      JSONObject change=new JSONObject().put("note",typed).put("note_version",conflict?pending.optInt("server_note_version"):pending.has("note")?pending.optInt("note_version"):row.optInt("note_version")).put("conflict",false);
      PricePreferences.change(vault,account,area,id,change);row.put("note",typed);row.put("note_conflict",false);rememberVisiblePreference(row);adapter.notifyDataSetChanged();dialog.dismiss();load(false,true);
    }catch(Exception error){input.setError("Não foi possível preservar a nota. Tente novamente.");}}));dialog.show();
  }
  String amount(String raw){try{return NumberFormat.getCurrencyInstance(new Locale("pt","BR")).format(new BigDecimal(raw));}catch(Exception e){return "Consultar valor";}}
  final class CatalogAdapter extends BaseAdapter {
    final class Holder {
      final LinearLayout box,content;
      final TextView title,price,description,personal;
      final ImageButton star,note;
      JSONObject row;String area;
      Holder(){
        box=new LinearLayout(PriceCatalogActivity.this);box.setGravity(Gravity.CENTER_VERTICAL);box.setPadding(dp(12),dp(10),dp(4),dp(10));box.setBackground(MobileUi.surface(PriceCatalogActivity.this,dark,false));
        content=new LinearLayout(PriceCatalogActivity.this);content.setOrientation(LinearLayout.VERTICAL);
        title=text("",14,true);price=text("",15,true);price.setTextColor(dark?0xff9de3ce:0xff166e55);price.setPadding(0,dp(4),0,dp(4));
        description=text("",12,false);description.setMaxLines(3);description.setEllipsize(TextUtils.TruncateAt.END);
        personal=text("",13,false);personal.setTextColor(dark?0xffe8c56c:0xff826000);personal.setMaxLines(4);personal.setEllipsize(TextUtils.TruncateAt.END);personal.setPadding(0,dp(4),0,0);
        content.addView(title);content.addView(price);content.addView(description);content.addView(personal);box.addView(content,new LinearLayout.LayoutParams(0,-2,1));
        star=MobileUi.icon(PriceCatalogActivity.this,dark,android.R.drawable.btn_star_big_off,"Favoritar item",()->PriceCatalogActivity.this.favorite(row));
        note=MobileUi.icon(PriceCatalogActivity.this,dark,R.drawable.ic_note,"Minha nota",()->PriceCatalogActivity.this.note(row));
        box.addView(star,new LinearLayout.LayoutParams(dp(44),dp(48)));box.addView(note,new LinearLayout.LayoutParams(dp(44),dp(48)));box.setTag(this);
      }
      void bind(JSONObject value){
        row=value;area=source;title.setText(row.optString("name"));price.setText(amount(row.optString("price"))+" · "+row.optString("unit"));description.setText(row.optString("description"));description.setVisibility(row.optString("description").isEmpty()?View.GONE:View.VISIBLE);personal.setText(row.optString("note"));personal.setVisibility(row.optString("note").isEmpty()?View.GONE:View.VISIBLE);
        boolean personalEnabled=source.equals("general");star.setVisibility(personalEnabled?View.VISIBLE:View.GONE);note.setVisibility(personalEnabled?View.VISIBLE:View.GONE);personal.setVisibility(personalEnabled&&!row.optString("note").isEmpty()?View.VISIBLE:View.GONE);
        star.setImageResource(row.optBoolean("favorite")?android.R.drawable.btn_star_big_on:android.R.drawable.btn_star_big_off);star.clearColorFilter();star.setImageTintList(android.content.res.ColorStateList.valueOf(row.optBoolean("favorite")?(dark?0xffe8c56c:0xff826000):MobileUi.muted(dark)));
        star.setContentDescription((row.optBoolean("favorite")?"Retirar favorito de ":"Favoritar ")+row.optString("name"));note.setContentDescription((row.optBoolean("note_conflict")?"Revisar minha nota de ":"Minha nota de ")+row.optString("name"));
      }
    }
    public int getCount(){return rows.size();}public Object getItem(int p){return rows.get(p);}public long getItemId(int p){return rows.get(p).optInt("id",p);}
    public View getView(int position,View reused,android.view.ViewGroup parent){
      JSONObject row=rows.get(position);
      if(row.optBoolean("more")){Button more=reused instanceof Button?(Button)reused:new Button(PriceCatalogActivity.this);MobileUi.button(more,dark);more.setText("Carregar mais");more.setOnClickListener(v->{page=next;load(true);});return more;}
      Holder h=reused!=null&&reused.getTag() instanceof CatalogAdapter.Holder?(Holder)reused.getTag():new Holder();h.bind(row);return h.box;
    }
  }
}
