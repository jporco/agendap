package br.com.pontocom.agenda;
import android.content.*;
import android.database.*;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.provider.OpenableColumns;
import java.io.*;

public class PhotoProvider extends ContentProvider {
  @Override
  public boolean onCreate() {
    return true;
  }
  private File file(Uri uri) throws FileNotFoundException {
    String name = uri.getLastPathSegment();
    if (name == null || !(name.matches("photo-[0-9]+\\.jpg") || name.matches("avatar-camera-[A-Za-z0-9-]+\\.jpg") || name.matches("fleet-[A-Za-z0-9-]+\\.jpg") || name.matches("report-[A-Za-z0-9]+\\.pdf") || name.equals("update.apk")))
      throw new FileNotFoundException();
    return new File(getContext().getFilesDir(), name);
  }
  @Override
  public ParcelFileDescriptor openFile(Uri uri, String mode) throws FileNotFoundException {
    if (!uri.getLastPathSegment().startsWith("photo-") && !uri.getLastPathSegment().startsWith("fleet-") && !uri.getLastPathSegment().startsWith("avatar-camera-") && !"r".equals(mode))
      throw new FileNotFoundException();
    return ParcelFileDescriptor.open(file(uri),
        mode.contains("w") ? ParcelFileDescriptor.MODE_READ_WRITE | ParcelFileDescriptor.MODE_CREATE
                | ParcelFileDescriptor.MODE_TRUNCATE
                           : ParcelFileDescriptor.MODE_READ_ONLY);
  }
  @Override
  public String getType(Uri uri) {
    return "update.apk".equals(uri.getLastPathSegment())
        ? "application/vnd.android.package-archive"
        : uri.getLastPathSegment().startsWith("report-") ? "application/pdf" : "image/jpeg";
  }
  @Override
  public Cursor query(Uri uri, String[] p, String s, String[] a, String sort) {
    MatrixCursor c =
        new MatrixCursor(new String[] {OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE});
    try {
      File f = file(uri);
      c.addRow(new Object[] {f.getName(), f.length()});
    } catch (Exception ignored) {
    }
    return c;
  }
  @Override
  public Uri insert(Uri uri, ContentValues v) {
    throw new UnsupportedOperationException();
  }
  @Override
  public int update(Uri u, ContentValues v, String s, String[] a) {
    throw new UnsupportedOperationException();
  }
  @Override
  public int delete(Uri u, String s, String[] a) {
    throw new UnsupportedOperationException();
  }
}
