package br.com.pontocom.agenda;

import android.content.Context;
import android.graphics.Matrix;
import android.graphics.RectF;
import android.view.GestureDetector;
import android.view.MotionEvent;
import android.view.ScaleGestureDetector;
import android.widget.ImageView;

/** Bounded native pinch/pan viewer; no WebView or full-resolution bitmap copies. */
public final class ZoomImageView extends ImageView {
  private final Matrix transform = new Matrix();
  private final ScaleGestureDetector pinch;
  private final GestureDetector gestures;
  private float minimum = 1f;
  private float current = 1f;
  private int quarterTurns;
  public void rotateClockwise(){quarterTurns=(quarterTurns+1)%4;fit();}

  public ZoomImageView(Context context) {
    super(context);
    setScaleType(ScaleType.MATRIX);
    pinch = new ScaleGestureDetector(context, new ScaleGestureDetector.SimpleOnScaleGestureListener() {
      @Override public boolean onScale(ScaleGestureDetector detector) {
        zoom(detector.getScaleFactor(), detector.getFocusX(), detector.getFocusY());
        return true;
      }
    });
    pinch.setQuickScaleEnabled(false);
    gestures = new GestureDetector(context, new GestureDetector.SimpleOnGestureListener() {
      @Override public boolean onDown(MotionEvent event) { return true; }
      @Override public boolean onScroll(MotionEvent first, MotionEvent last, float dx, float dy) {
        if (!pinch.isInProgress()) pan(-dx, -dy);
        return true;
      }
      @Override public boolean onDoubleTap(MotionEvent event) {
        if (current > minimum * 1.5f) fit();
        else zoom(2.5f, event.getX(), event.getY());
        return true;
      }
      @Override public boolean onSingleTapConfirmed(MotionEvent event) { return performClick(); }
    });
  }

  @Override protected void onSizeChanged(int width, int height, int oldWidth, int oldHeight) {
    super.onSizeChanged(width, height, oldWidth, oldHeight);
    fit();
  }

  void fit() {
    if (getDrawable() == null || getWidth() == 0 || getHeight() == 0) return;
    float width=getDrawable().getIntrinsicWidth(),height=getDrawable().getIntrinsicHeight();
    minimum=Math.min(getWidth()/(quarterTurns%2==0?width:height),getHeight()/(quarterTurns%2==0?height:width));current=minimum;
    transform.reset();transform.postTranslate(-width/2,-height/2);transform.postRotate(quarterTurns*90);transform.postScale(minimum,minimum);transform.postTranslate(getWidth()/2f,getHeight()/2f);
    constrain();
  }

  void zoom(float factor, float x, float y) {
    float next = Math.max(minimum, Math.min(minimum * 8f, current * factor));
    transform.postScale(next/current, next/current, x, y);
    current = next;
    constrain();
  }

  void pan(float dx, float dy) { transform.postTranslate(dx, dy); constrain(); }

  private void constrain() {
    if (getDrawable() == null) return;
    RectF bounds = new RectF(0, 0, getDrawable().getIntrinsicWidth(), getDrawable().getIntrinsicHeight());
    transform.mapRect(bounds);
    float dx = bounds.width() <= getWidth() ? (getWidth()-bounds.width())/2f-bounds.left
        : bounds.left > 0 ? -bounds.left : bounds.right < getWidth() ? getWidth()-bounds.right : 0;
    float dy = bounds.height() <= getHeight() ? (getHeight()-bounds.height())/2f-bounds.top
        : bounds.top > 0 ? -bounds.top : bounds.bottom < getHeight() ? getHeight()-bounds.bottom : 0;
    transform.postTranslate(dx, dy);
    setImageMatrix(transform);
  }

  @Override public boolean onTouchEvent(MotionEvent event) {
    pinch.onTouchEvent(event);
    gestures.onTouchEvent(event);
    return true;
  }

  @Override public boolean performClick() { super.performClick(); return true; }
}
