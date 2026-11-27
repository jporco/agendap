package br.com.pontocom.agenda;

import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.view.MotionEvent;
import android.view.View;

/** Square viewport in source-image coordinates. */
final class AvatarCropView extends View {
  private final Bitmap bitmap;
  private final Paint paint = new Paint(Paint.FILTER_BITMAP_FLAG);
  private float touchX, touchY;
  float x, y, side;

  AvatarCropView(Context context, Bitmap bitmap) {
    super(context);
    this.bitmap = bitmap;
    side = Math.min(bitmap.getWidth(), bitmap.getHeight());
    position((bitmap.getWidth() - side) / 2, (bitmap.getHeight() - side) / 2);
    setContentDescription("Prévia quadrada da foto");
    setFocusable(true);
  }

  @Override protected void onMeasure(int width, int height) {
    int size = Math.min(MeasureSpec.getSize(width), MobileUi.dp(getContext(), 320));
    setMeasuredDimension(size, size);
  }

  private void position(float left, float top) {
    x = Math.max(0, Math.min(left, bitmap.getWidth() - side));
    y = Math.max(0, Math.min(top, bitmap.getHeight() - side));
    invalidate();
  }

  void zoom(float zoom) {
    float centerX = x + side / 2, centerY = y + side / 2;
    side = Math.min(bitmap.getWidth(), bitmap.getHeight()) / zoom;
    position(centerX - side / 2, centerY - side / 2);
  }

  @Override protected void onDraw(Canvas canvas) {
    if (bitmap.isRecycled()) return;
    canvas.drawColor(Color.WHITE);
    float scale = getWidth() / side;
    canvas.save();
    canvas.scale(scale, scale);
    canvas.drawBitmap(bitmap, -x, -y, paint);
    canvas.restore();
  }

  @Override public boolean onTouchEvent(MotionEvent event) {
    switch (event.getActionMasked()) {
      case MotionEvent.ACTION_DOWN:
        touchX = event.getX();
        touchY = event.getY();
        getParent().requestDisallowInterceptTouchEvent(true);
        return true;
      case MotionEvent.ACTION_MOVE:
        float factor = side / getWidth();
        position(x - (event.getX() - touchX) * factor, y - (event.getY() - touchY) * factor);
        touchX = event.getX();
        touchY = event.getY();
        return true;
      case MotionEvent.ACTION_UP:
      case MotionEvent.ACTION_CANCEL:
        getParent().requestDisallowInterceptTouchEvent(false);
        return true;
      default:
        return super.onTouchEvent(event);
    }
  }
}
