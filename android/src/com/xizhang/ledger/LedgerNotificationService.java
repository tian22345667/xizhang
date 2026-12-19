package com.xizhang.ledger;

import android.app.Notification;
import android.content.SharedPreferences;
import android.os.Bundle;
import android.service.notification.NotificationListenerService;
import android.service.notification.StatusBarNotification;

import org.json.JSONArray;
import org.json.JSONObject;

public class LedgerNotificationService extends NotificationListenerService {
    public static final Object QUEUE_LOCK = new Object();
    private static final String PREFS = "xizhang_notify";
    private static final String KEY = "queue";
    private static final int MAX_QUEUE = 60;

    @Override
    public void onNotificationPosted(StatusBarNotification sbn) {
        if (sbn == null || sbn.getNotification() == null) return;
        String pkg = sbn.getPackageName();
        if ("com.xizhang.ledger".equals(pkg)) return;
        try {
            Notification n = sbn.getNotification();
            Bundle extras = n.extras;
            if (extras == null) return;
            CharSequence title = extras.getCharSequence(Notification.EXTRA_TITLE);
            CharSequence text = extras.getCharSequence(Notification.EXTRA_TEXT);
            CharSequence big = extras.getCharSequence(Notification.EXTRA_BIG_TEXT);
            CharSequence sub = extras.getCharSequence(Notification.EXTRA_SUB_TEXT);
            if (isEmpty(title) && isEmpty(text) && isEmpty(big) && isEmpty(sub)) return;

            JSONObject o = new JSONObject();
            o.put("pkg", pkg == null ? "" : pkg);
            o.put("title", str(title));
            o.put("text", str(text));
            o.put("big", str(big));
            o.put("sub", str(sub));
            o.put("time", sbn.getPostTime());
            o.put("key", sbn.getKey() == null ? "" : sbn.getKey());

            synchronized (QUEUE_LOCK) {
                SharedPreferences sp = getSharedPreferences(PREFS, MODE_PRIVATE);
                JSONArray arr;
                try {
                    arr = new JSONArray(sp.getString(KEY, "[]"));
                } catch (Exception e) {
                    arr = new JSONArray();
                }
                arr.put(o);
                while (arr.length() > MAX_QUEUE) arr.remove(0);
                sp.edit().putString(KEY, arr.toString()).commit();
            }
        } catch (Exception ignored) {}
    }

    private static boolean isEmpty(CharSequence c) {
        return c == null || c.toString().trim().isEmpty();
    }

    private static String str(CharSequence c) {
        return c == null ? "" : c.toString();
    }
}
