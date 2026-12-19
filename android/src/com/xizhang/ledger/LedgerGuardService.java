package com.xizhang.ledger;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Intent;
import android.os.Build;
import android.os.IBinder;

/**
 * Low-importance foreground service that keeps this app's process alive while the accessibility
 * service is enabled. On Xiaomi/HyperOS the system kills background processes aggressively and
 * then silently drops the accessibility service; a foreground service with a persistent
 * notification makes that far less likely.
 */
public class LedgerGuardService extends Service {
    public static final String CHANNEL_ID = "xizhang_guard";
    private static final int NOTIFICATION_ID = 7001;

    @Override
    public void onCreate() {
        super.onCreate();
        try {
            NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
            if (Build.VERSION.SDK_INT >= 26) {
                NotificationChannel ch = new NotificationChannel(
                        CHANNEL_ID, "自动记账运行中", NotificationManager.IMPORTANCE_LOW);
                ch.setShowBadge(false);
                ch.setSound(null, null);
                ch.enableVibration(false);
                nm.createNotificationChannel(ch);
            }
            Intent open = new Intent(this, MainActivity.class);
            PendingIntent pi = PendingIntent.getActivity(this, 0, open,
                    PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
            Notification.Builder b;
            if (Build.VERSION.SDK_INT >= 26) b = new Notification.Builder(this, CHANNEL_ID);
            else b = new Notification.Builder(this);
            b.setSmallIcon(R.drawable.ic_stat_guard)
                    .setContentTitle("汐账自动记账运行中")
                    .setContentText("别关掉无障碍，点这里回到汐账")
                    .setContentIntent(pi)
                    .setOngoing(true);
            startForeground(NOTIFICATION_ID, b.build());
        } catch (Exception e) {
            stopSelf();
        }
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        return START_STICKY;
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
