package br.com.pontocom.agenda;

import android.app.*;
import android.content.*;
import android.graphics.*;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.os.*;
import android.provider.MediaStore;
import android.util.Base64;
import android.view.*;
import android.widget.*;
import java.io.*;
import java.util.UUID;
import java.util.concurrent.*;
import org.json.*;

/** Own-photo editor. It never shares the appointment camera draft or offline queue. */
public class ProfilePhotoActivity extends Activity {
  Vault vault;Api api;JSONObject user;boolean dark,busy,remove,ready,saving,preparing;
  String account,token,expected;File draft,camera;
  ImageView image;TextView initials,status,name;Button choose,capture,clear,save;Bitmap displayed;
  AlertDialog cropDialog;
  final ExecutorService worker=Executors.newSingleThreadExecutor();
  int dp(int n){return MobileUi.dp(this,n);}
  int ink(){return dark?0xffedf3fb:0xff172b45;}
  @Override public void onCreate(Bundle state){
    vault=new Vault(this);dark="dark".equals(vault.get("theme"));setTheme(dark?R.style.AppThemeDark:R.style.AppTheme);super.onCreate(state);
    user=ManagementActivity.object(vault.get("user"));account=NotificationRoutes.account(vault);token=vault.get("token");
    if(token.isEmpty()||user.optInt("id")==0){finish();return;}
    api=new Api(vault,vault.get("server"),token);
    if(state!=null){draft=owned(state.getString("draft",""));camera=owned(state.getString("camera",""));remove=state.getBoolean("remove");expected=state.getString("expected");ready=state.getBoolean("ready");}
    build();
    if(draft!=null||remove){try{show(draft==null?null:read(draft));}catch(Exception error){message("Escolha a foto novamente.");}controls();}
    else load();
  }
  File owned(String name){if(!name.matches("avatar-[A-Za-z0-9-]+\\.jpg"))return null;File f=new File(getFilesDir(),name);return f.exists()?f:null;}
  TextView text(String value,int size,boolean bold){TextView v=new TextView(this);v.setText(value);v.setTextSize(size);v.setTextColor(ink());v.setTypeface(Typeface.createFromAsset(getAssets(),"NotoSans-Regular.ttf"),bold?Typeface.BOLD:Typeface.NORMAL);return v;}
  Button button(String label,Runnable action){Button b=new Button(this);b.setText(label);b.setAllCaps(false);b.setTextSize(14);b.setTypeface(Typeface.createFromAsset(getAssets(),"NotoSans-Regular.ttf"));MobileUi.button(b,dark);b.setOnClickListener(v->action.run());return b;}
  void build(){
    LinearLayout root=new LinearLayout(this);root.setOrientation(LinearLayout.VERTICAL);root.setBackgroundColor(dark?0xff111d2c:0xfff4f7fb);
    root.setOnApplyWindowInsetsListener((v,insets)->{v.setPadding(insets.getSystemWindowInsetLeft(),insets.getSystemWindowInsetTop(),insets.getSystemWindowInsetRight(),insets.getSystemWindowInsetBottom());return insets;});
    LinearLayout heading=new LinearLayout(this);heading.setGravity(Gravity.CENTER_VERTICAL);heading.setPadding(dp(8),dp(4),dp(16),0);
    heading.addView(MobileUi.icon(this,dark,R.drawable.ic_back,"Voltar",this::onBackPressed),new LinearLayout.LayoutParams(dp(48),dp(48)));heading.addView(text("Minha foto",21,true));root.addView(heading);
    ScrollView scroll=new ScrollView(this);LinearLayout content=new LinearLayout(this);content.setOrientation(LinearLayout.VERTICAL);content.setPadding(dp(20),dp(20),dp(20),dp(24));scroll.addView(content);root.addView(scroll,new LinearLayout.LayoutParams(-1,0,1));setContentView(root);
    FrameLayout portrait=new FrameLayout(this);GradientDrawable circle=new GradientDrawable();circle.setCornerRadius(dp(12));circle.setColor(dark?0xff203651:0xffe2ecf8);portrait.setBackground(circle);portrait.setClipToOutline(true);
    initials=text(initials(user.optString("name")),36,true);initials.setGravity(Gravity.CENTER);portrait.addView(initials,new FrameLayout.LayoutParams(-1,-1));
    image=new ImageView(this);image.setContentDescription("Foto de perfil");image.setScaleType(ImageView.ScaleType.CENTER_CROP);portrait.addView(image,new FrameLayout.LayoutParams(-1,-1));LinearLayout.LayoutParams size=new LinearLayout.LayoutParams(dp(144),dp(144));size.gravity=Gravity.CENTER_HORIZONTAL;content.addView(portrait,size);
    name=text(user.optString("name"),17,true);name.setGravity(Gravity.CENTER);LinearLayout.LayoutParams nameSize=new LinearLayout.LayoutParams(-1,-2);nameSize.setMargins(0,dp(14),0,dp(7));content.addView(name,nameSize);
    TextView hint=text("Escolha uma imagem ou tire uma foto. A imagem é otimizada para até 1 MB.",13,false);hint.setGravity(Gravity.CENTER);content.addView(hint);
    LinearLayout actions=new LinearLayout(this);LinearLayout.LayoutParams actionSize=new LinearLayout.LayoutParams(-1,dp(52));actionSize.setMargins(0,dp(22),0,dp(8));content.addView(actions,actionSize);
    choose=button("Escolher foto",this::choose);capture=button("Tirar foto",this::capture);LinearLayout.LayoutParams left=new LinearLayout.LayoutParams(0,-1,1);left.rightMargin=dp(4);actions.addView(choose,left);LinearLayout.LayoutParams right=new LinearLayout.LayoutParams(0,-1,1);right.leftMargin=dp(4);actions.addView(capture,right);
    clear=button("Remover foto",()->{remove=true;discardDraft();show(null);message("Remoção ainda não salva.");controls();});content.addView(clear,new LinearLayout.LayoutParams(-1,dp(48)));
    status=text("",13,false);status.setPadding(0,dp(14),0,dp(14));status.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);content.addView(status,new LinearLayout.LayoutParams(-1,-2));
    save=button("Salvar foto",this::save);GradientDrawable primary=new GradientDrawable();primary.setColor(0xffeb7517);primary.setCornerRadius(dp(9));save.setBackground(primary);save.setTextColor(Color.WHITE);content.addView(save,new LinearLayout.LayoutParams(-1,dp(52)));controls();
  }
  static String initials(String name){StringBuilder s=new StringBuilder();for(String part:name.trim().split("\\s+")){if(!part.isEmpty())s.append(part.charAt(0));if(s.length()==2)break;}return s.length()==0?"?":s.toString().toUpperCase(java.util.Locale.ROOT);}
  boolean same(){return token.equals(vault.get("token"))&&account.equals(NotificationRoutes.account(vault));}
  void controls(){choose.setEnabled(!busy);capture.setEnabled(!busy);clear.setEnabled(!busy&&(draft!=null||(!remove&&!user.isNull("avatar_revision"))));save.setEnabled(!busy&&(draft!=null||remove));save.setAlpha(save.isEnabled()?1f:.45f);}
  void message(String value){status.setText(value);}
  void show(byte[] bytes){Bitmap next=bytes==null?null:BitmapFactory.decodeByteArray(bytes,0,bytes.length);image.setImageBitmap(next);initials.setVisibility(next==null?View.VISIBLE:View.GONE);Bitmap old=displayed;displayed=next;if(old!=null&&old!=next)old.recycle();}
  interface Work{Object run()throws Exception;}interface Done{void run(Object result)throws Exception;}
  void run(Work task,Done done){if(busy)return;final boolean preparation=preparing;preparing=false;busy=true;controls();worker.execute(()->{try{Object result=task.run();runOnUiThread(()->{if(isFinishing()||isDestroyed()||!same()){if(result instanceof Bitmap)((Bitmap)result).recycle();if(!isFinishing()&&!isDestroyed())finish();return;}busy=false;saving=false;try{done.run(result);}catch(Exception e){message(e.getMessage());}controls();});}catch(Exception e){runOnUiThread(()->{if(isFinishing()||isDestroyed())return;busy=false;saving=false;if(e instanceof Api.Failure&&((Api.Failure)e).status==400&&e.getMessage().contains("foto mudou")){ready=false;message("A foto foi alterada em outro lugar. Toque em salvar novamente para substituir pela seleção atual.");}else message(preparation?"Não foi possível abrir esta foto. Escolha JPEG, PNG ou WebP.":e instanceof Api.Failure?e.getMessage():"Sem conexão ou não foi possível concluir. A seleção foi mantida; tente novamente.");controls();});}});}
  void load(){message("Carregando foto atual…");run(()->{JSONObject fresh=(JSONObject)api.request("GET","/api/profile/photo/",null);byte[] picture=null;try{picture=ProfilePhotos.download(api,fresh);}catch(IOException ignored){}return new Object[]{fresh,picture};},result->{Object[] pair=(Object[])result;user=(JSONObject)pair[0];expected=user.isNull("avatar_revision")?null:user.optString("avatar_revision");ready=true;name.setText(user.optString("name"));show((byte[])pair[1]);message("");});}
  void choose(){try{startActivityForResult(new Intent(Intent.ACTION_OPEN_DOCUMENT).setType("image/*").addCategory(Intent.CATEGORY_OPENABLE),71);}catch(ActivityNotFoundException e){message("Nenhum aplicativo disponível para escolher uma foto.");}}
  void capture(){try{camera=new File(getFilesDir(),"avatar-camera-"+UUID.randomUUID()+".jpg");Uri uri=Uri.parse("content://"+getPackageName()+".photo/"+camera.getName());Intent intent=new Intent(MediaStore.ACTION_IMAGE_CAPTURE).putExtra(MediaStore.EXTRA_OUTPUT,uri).addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION|Intent.FLAG_GRANT_READ_URI_PERMISSION);intent.setClipData(ClipData.newRawUri("foto de perfil",uri));startActivityForResult(intent,72);}catch(Exception e){if(camera!=null)camera.delete();camera=null;message("Câmera indisponível. Escolha uma imagem do celular.");}}
  @Override protected void onActivityResult(int request,int result,Intent data){super.onActivityResult(request,result,data);if(request!=71&&request!=72)return;if(result!=RESULT_OK){if(request==72&&camera!=null){camera.delete();camera=null;}return;}Uri uri=request==72&&camera!=null?Uri.fromFile(camera):data==null?null:data.getData();if(uri!=null)select(uri);}
  void select(Uri uri) {
    preparing = true;
    message("Preparando foto…");
    File captured = camera;
    run(() -> {
      try { return ProfilePhotos.decode(this, uri); }
      finally { if (captured != null) captured.delete(); }
    }, result -> {
      camera = null;
      message("");
      showCrop((Bitmap)result);
    });
  }

  private void showCrop(Bitmap bitmap) {
    AvatarCropView crop = new AvatarCropView(this, bitmap);
    LinearLayout content = new LinearLayout(this);
    content.setOrientation(LinearLayout.VERTICAL);
    content.setPadding(dp(20),dp(8),dp(20),dp(8));
    TextView hint = text("Arraste a foto para ajustar a posição.", 13, false);
    content.addView(hint);
    LinearLayout.LayoutParams preview = new LinearLayout.LayoutParams(-1, -2);
    preview.setMargins(0, dp(8), 0, dp(8));
    content.addView(crop, preview);
    TextView zoomLabel = text("Zoom", 13, true);
    content.addView(zoomLabel);
    SeekBar zoom = new SeekBar(this);
    zoom.setContentDescription("Zoom da foto");
    zoom.setMax(200);
    zoom.setOnSeekBarChangeListener(new SeekBar.OnSeekBarChangeListener() {
      public void onProgressChanged(SeekBar bar, int progress, boolean user) {
        crop.zoom(1f + progress / 100f);
      }
      public void onStartTrackingTouch(SeekBar bar) {}
      public void onStopTrackingTouch(SeekBar bar) {}
    });
    content.addView(zoom);
    ScrollView scroll = new ScrollView(this);
    scroll.addView(content);
    boolean[] encoding = {false};
    AlertDialog dialog = new AlertDialog.Builder(this).setTitle("Enquadrar foto")
        .setView(scroll).setNegativeButton("Cancelar", null)
        .setPositiveButton("Usar recorte", (window, which) -> {
          float x = crop.x, y = crop.y, side = crop.side;
          encoding[0] = true;
          message("Preparando recorte…");
          run(() -> {
            byte[] bytes;
            try { bytes = ProfilePhotos.square(bitmap, x, y, side); }
            finally { bitmap.recycle(); }
            return bytes;
          }, result -> {
            byte[] bytes = (byte[])result;
            File file = new File(getFilesDir(), "avatar-draft-" + UUID.randomUUID() + ".jpg");
            try (FileOutputStream output = new FileOutputStream(file)) { output.write(bytes); }
            discardDraft();
            draft = file;
            remove = false;
            show(bytes);
            message("Recorte pronto. Salve para confirmar.");
          });
        }).create();
    dialog.setOnDismissListener(window -> {
      if (!encoding[0]) bitmap.recycle();
      cropDialog = null;
    });
    cropDialog = dialog;
    dialog.show();
  }
  static byte[] read(File file)throws IOException{if(file.length()>ProfilePhotos.MAX_BYTES)throw new IOException("A foto deve ter até 1 MB.");try(InputStream in=new FileInputStream(file);ByteArrayOutputStream out=new ByteArrayOutputStream()){byte[] b=new byte[4096];int n;while((n=in.read(b))!=-1){out.write(b,0,n);if(out.size()>ProfilePhotos.MAX_BYTES)throw new IOException("Foto maior que 1 MB.");}return out.toByteArray();}}
  void save(){saving=true;message("Salvando foto…");final File file=draft;final boolean deleting=remove;final boolean known=ready;final String revision=expected;run(()->{String base=revision;if(!known){JSONObject current=(JSONObject)api.request("GET","/api/profile/photo/",null);base=current.isNull("avatar_revision")?null:current.optString("avatar_revision");}JSONObject body=new JSONObject().put("avatar_expected",base==null?JSONObject.NULL:base);if(deleting)body.put("avatar_remove",true);else body.put("avatar_upload","data:image/jpeg;base64,"+Base64.encodeToString(read(file),Base64.NO_WRAP));return api.request("PATCH","/api/profile/photo/",body);},result->{user=(JSONObject)result;vault.put("user",user.toString());discardDraft();remove=false;expected=user.isNull("avatar_revision")?null:user.optString("avatar_revision");ready=true;message("Foto de perfil atualizada.");setResult(RESULT_OK);});}
  void discardDraft(){if(draft!=null)draft.delete();draft=null;}
  @Override public void onBackPressed(){if(busy&&saving){Toast.makeText(this,"Aguarde a operação terminar.",Toast.LENGTH_SHORT).show();return;}if(draft!=null||remove)new AlertDialog.Builder(this).setTitle("Sair sem salvar?").setMessage("A alteração da foto ainda não foi salva.").setNegativeButton("Continuar editando",null).setPositiveButton("Descartar",(d,w)->finish()).show();else super.onBackPressed();}
  @Override protected void onSaveInstanceState(Bundle out){if(draft!=null)out.putString("draft",draft.getName());if(camera!=null)out.putString("camera",camera.getName());out.putString("expected",expected);out.putBoolean("remove",remove);out.putBoolean("ready",ready);super.onSaveInstanceState(out);}
  @Override protected void onDestroy(){if(cropDialog!=null)cropDialog.dismiss();worker.shutdownNow();if(image!=null)image.setImageDrawable(null);if(displayed!=null)displayed.recycle();if(isFinishing()){discardDraft();if(camera!=null)camera.delete();}super.onDestroy();}
}
