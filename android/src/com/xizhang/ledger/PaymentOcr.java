package com.xizhang.ledger;

import android.content.Context;
import android.graphics.Bitmap;

import com.googlecode.tesseract.android.TessBaseAPI;

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;

/**
 * On-device OCR fallback for WeChat payment result pages.
 *
 * WeChat 8.0.81+ hides its view tree from third-party accessibility services (the server asks
 * the client to clear node info for apps outside WeChat's whitelist), so reading nodes is no
 * longer possible. The accessibility service can still take a screenshot of the payment page;
 * this helper recognizes the text of that screenshot locally with Tesseract (chi_sim), without
 * any network access.
 */
final class PaymentOcr {
    private static final String ASSET_MODEL = "tessdata/chi_sim.traineddata";
    private static final String LANG = "chi_sim";

    /** 0 = not initialised, 1 = ready, 2 = failed (do not retry every call). */
    private static int initState = 0;
    private static TessBaseAPI engine;

    private PaymentOcr() {
    }

    static synchronized boolean init(Context ctx) {
        if (initState == 1) return engine != null;
        if (initState == 2) return false;
        try {
            File dir = new File(ctx.getFilesDir(), "tessdata");
            if (!dir.exists() && !dir.mkdirs()) {
                initState = 2;
                return false;
            }
            File model = new File(dir, "chi_sim.traineddata");
            if (!model.exists() || model.length() < 100000L) {
                InputStream in = ctx.getAssets().open(ASSET_MODEL);
                FileOutputStream out = new FileOutputStream(model);
                byte[] buf = new byte[16 * 1024];
                int n;
                try {
                    while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
                    out.flush();
                } finally {
                    try {
                        out.close();
                    } catch (Exception ignored) {
                    }
                    try {
                        in.close();
                    } catch (Exception ignored) {
                    }
                }
            }
            // Tesseract expects <datapath>/tessdata/<lang>.traineddata, so datapath is filesDir.
            TessBaseAPI api = new TessBaseAPI();
            boolean ok = api.init(ctx.getFilesDir().getAbsolutePath(), LANG);
            if (!ok) {
                try {
                    api.recycle();
                } catch (Throwable ignored) {
                }
                android.util.Log.i("XiZhang", "OCR init=false model=" + model.length() + " dir=" + dir);
                initState = 2;
                return false;
            }
            try {
                api.setPageSegMode(TessBaseAPI.PageSegMode.PSM_AUTO);
            } catch (Throwable ignored) {
            }
            engine = api;
            initState = 1;
            return true;
        } catch (Throwable t) {
            android.util.Log.i("XiZhang", "OCR init异常 " + t.getClass().getSimpleName() + ":" + t.getMessage());
            initState = 2;
            return false;
        }
    }

    /** Recognize text of a software bitmap. Returns null on failure. Not thread-safe: call from one worker. */
    static synchronized String recognize(Bitmap bmp) {
        TessBaseAPI api = engine;
        if (api == null || bmp == null) return null;
        try {
            api.setImage(bmp);
            String text = api.getUTF8Text();
            try {
                api.clear();
            } catch (Throwable ignored) {
            }
            return text;
        } catch (Throwable t) {
            try {
                api.clear();
            } catch (Throwable ignored) {
            }
            return null;
        }
    }

    static synchronized void release() {
        try {
            if (engine != null) engine.recycle();
        } catch (Throwable ignored) {
        }
        engine = null;
        initState = 0;
    }
}
