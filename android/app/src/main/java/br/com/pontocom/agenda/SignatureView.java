package br.com.pontocom.agenda;
import android.content.Context;
import android.graphics.*;
import android.util.Base64;
import android.view.*;
import java.io.ByteArrayOutputStream;

final class SignatureView extends View {
  private final Path path = new Path();
  private final Paint paint = new Paint(3);
  private int strokes;
  private Bitmap saved;
  Runnable changed;
  SignatureView(Context c) {
    super(c);
    paint.setColor(Color.BLACK);
    paint.setStyle(Paint.Style.STROKE);
    paint.setStrokeWidth(4);
    paint.setStrokeCap(Paint.Cap.ROUND);
    paint.setStrokeJoin(Paint.Join.ROUND);
    setBackgroundColor(Color.WHITE);
    setContentDescription("Área para assinatura do cliente com o dedo");
  }
  @Override
  protected void onDraw(Canvas c) {
    super.onDraw(c);
    if(saved!=null)c.drawBitmap(saved,null,fit(saved),null);
    c.drawPath(path, paint);
  }
  @Override
  public boolean onTouchEvent(android.view.MotionEvent e) {
    if(getParent()!=null)getParent().requestDisallowInterceptTouchEvent(true);
    if (e.getAction() == MotionEvent.ACTION_DOWN)
      path.moveTo(e.getX(), e.getY());
    else if (e.getAction() == MotionEvent.ACTION_MOVE) {
      path.lineTo(e.getX(), e.getY());
      strokes++;
    } else if (e.getAction() == MotionEvent.ACTION_UP) {
      if(getParent()!=null)getParent().requestDisallowInterceptTouchEvent(false);
      performClick();
      if(changed!=null)changed.run();
    }
    invalidate();
    return true;
  }
  @Override
  public boolean performClick() {
    super.performClick();
    return true;
  }
  void clear() {
    path.reset();
    strokes = 0;
    if(saved!=null){saved.recycle();saved=null;}
    invalidate();
    if(changed!=null)changed.run();
  }
  void restore(String encoded){
    if(encoded==null||encoded.isEmpty())return;
    try{byte[] bytes=Base64.decode(encoded.substring(encoded.indexOf(',')+1),Base64.DEFAULT);saved=BitmapFactory.decodeByteArray(bytes,0,bytes.length);}catch(Exception ignored){}
  }
  private RectF fit(Bitmap bitmap) {
    float scale=Math.min((float)getWidth()/bitmap.getWidth(),(float)getHeight()/bitmap.getHeight());
    float width=bitmap.getWidth()*scale,height=bitmap.getHeight()*scale;
    return new RectF((getWidth()-width)/2,(getHeight()-height)/2,(getWidth()+width)/2,(getHeight()+height)/2);
  }
  void replace(String encoded) {
    path.reset();strokes=0;
    if(saved!=null){saved.recycle();saved=null;}
    restore(encoded);invalidate();
    if(changed!=null)changed.run();
  }
  String encode() {
    if(getWidth()<=0 || getHeight()<=0)return "";
    if (strokes < 3 && saved==null)
      return "";
    Bitmap raw = Bitmap.createBitmap(getWidth(), getHeight(), Bitmap.Config.ARGB_8888);
    Canvas c = new Canvas(raw);
    c.drawColor(Color.WHITE);
    if(saved!=null)c.drawBitmap(saved,null,fit(saved),null);
    c.drawPath(path, paint);
    int width = Math.min(1000, raw.getWidth());
    Bitmap b = Bitmap.createScaledBitmap(
        raw, width, Math.max(40, raw.getHeight() * width / raw.getWidth()), true);
    ByteArrayOutputStream out = new ByteArrayOutputStream();
    b.compress(Bitmap.CompressFormat.PNG, 100, out);
    String result =
        "data:image/png;base64," + Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP);
    if (b != raw)
      b.recycle();
    raw.recycle();
    return result;
  }
}
