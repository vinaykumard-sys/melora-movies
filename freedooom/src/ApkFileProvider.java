package com.freedooom.tv;

import android.content.ContentProvider;
import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.provider.OpenableColumns;

import java.io.File;
import java.io.FileNotFoundException;

/**
 * Minimal read-only ContentProvider that exposes only the verified OTA APK
 * (cacheDir/updates/melora-update.apk) to Android's PackageInstaller.
 */
public final class ApkFileProvider extends ContentProvider {
    static final String AUTHORITY = "com.melora.movies.tv.apkprovider";
    static final String APK_NAME = "melora-update.apk";
    static final String APK_MIME = "application/vnd.android.package-archive";

    static File apkFile(Context context) {
        File dir = new File(context.getCacheDir(), "updates");
        if (!dir.exists()) dir.mkdirs();
        return new File(dir, APK_NAME);
    }

    static Uri apkUri(Context context) {
        return Uri.parse("content://" + AUTHORITY + "/" + APK_NAME);
    }

    @Override public boolean onCreate() { return true; }

    @Override public String getType(Uri uri) {
        return APK_NAME.equals(uri.getLastPathSegment()) ? APK_MIME : null;
    }

    @Override public Cursor query(Uri uri, String[] projection, String selection, String[] selectionArgs, String sortOrder) {
        Context ctx = getContext();
        if (ctx == null || !APK_NAME.equals(uri.getLastPathSegment())) return null;
        File file = apkFile(ctx);
        String[] cols = projection != null && projection.length > 0
            ? projection
            : new String[]{OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE};
        MatrixCursor cursor = new MatrixCursor(cols, 1);
        Object[] row = new Object[cols.length];
        for (int i = 0; i < cols.length; i++) {
            if (OpenableColumns.DISPLAY_NAME.equals(cols[i])) row[i] = APK_NAME;
            else if (OpenableColumns.SIZE.equals(cols[i])) row[i] = file.exists() ? file.length() : 0L;
        }
        cursor.addRow(row);
        return cursor;
    }

    @Override public ParcelFileDescriptor openFile(Uri uri, String mode) throws FileNotFoundException {
        Context ctx = getContext();
        if (ctx == null || !APK_NAME.equals(uri.getLastPathSegment())) {
            throw new FileNotFoundException("Unknown update URI: " + uri);
        }
        if (mode != null && !mode.equals("r")) {
            throw new SecurityException("Read-only update provider");
        }
        File file = apkFile(ctx);
        if (!file.isFile()) throw new FileNotFoundException("Update APK missing");
        return ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY);
    }

    @Override public Uri insert(Uri uri, ContentValues values) { throw new UnsupportedOperationException(); }
    @Override public int delete(Uri uri, String selection, String[] selectionArgs) { throw new UnsupportedOperationException(); }
    @Override public int update(Uri uri, ContentValues values, String selection, String[] selectionArgs) { throw new UnsupportedOperationException(); }
}
