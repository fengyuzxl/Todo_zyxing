package com.shiyan.todo;

import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.SystemClock;
import android.util.Base64;
import android.webkit.WebView;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.concurrent.ExecutorService;
import javax.net.ssl.HttpsURLConnection;
import org.json.JSONObject;

/** The system browser handles OAuth. Only the public handle is persisted. */
final class CodeforcesLink {
    private static final String BASE =
        "https://vnlgknvjefcjcfluqnun.supabase.co/functions/v1/codeforces-auth";
    private static final String HANDLE = "[A-Za-z0-9_.-]{1,40}";
    private static final long TTL_MS = 600_000L;
    private final TodayActivity activity;
    private final TodayActivity.Store store;
    private final WebView web;
    private final ExecutorService network;
    private final SharedPreferences handles;

    // Survive activity recreation without putting the verifier in saved state,
    // preferences, a browser URL or the JavaScript bridge. Access on the UI thread.
    private static Pending pending;
    private static final class Pending {
        final String owner, verifier;
        final long started = SystemClock.elapsedRealtime();
        Pending(String owner, String verifier) {
            this.owner = owner;
            this.verifier = verifier;
        }
        boolean expired() { return SystemClock.elapsedRealtime() - started >= TTL_MS; }
    }

    CodeforcesLink(TodayActivity activity, TodayActivity.Store store, WebView web, ExecutorService network) {
        this.activity = activity;
        this.store = store;
        this.web = web;
        this.network = network;
        handles = activity.getSharedPreferences("codeforces-links", Context.MODE_PRIVATE);
    }

    private String owner() throws Exception {
        String name = new JSONObject(store.load()).optString("username", "");
        if (name.isEmpty()) return "@guest";
        if (!name.matches("[a-z0-9_]{3,32}")) throw new IOException();
        return name;
    }

    String handle() {
        try {
            String value = handles.getString(owner(), "");
            return value != null && value.matches(HANDLE) ? value : "";
        } catch (Exception ignored) { return ""; }
    }

    private void notifyPage(String message) {
        if (!activity.isFinishing() && !activity.isDestroyed()) {
            web.evaluateJavascript("window.codeforcesLinkChanged?.(" + JSONObject.quote(message) + ")", null);
        }
    }

    void profileChanged() {
        activity.runOnUiThread(() -> {
            pending = null;
            notifyPage("");
        });
    }

    private static String encode(byte[] bytes) {
        return Base64.encodeToString(bytes, Base64.URL_SAFE | Base64.NO_PADDING | Base64.NO_WRAP);
    }

    // Called from the local WebView's JavaScript bridge after the user taps Bind.
    void bind() {
        try {
            byte[] random = new byte[32];
            new SecureRandom().nextBytes(random);
            Pending attempt = new Pending(owner(), encode(random));
            String challenge = encode(MessageDigest.getInstance("SHA-256")
                .digest(attempt.verifier.getBytes(StandardCharsets.US_ASCII)));
            Uri uri = Uri.parse(BASE + "/start").buildUpon().appendQueryParameter("challenge", challenge).build();
            activity.runOnUiThread(() -> {
                if (activity.isDestroyed() || activity.isFinishing()) return;
                pending = attempt;
                try {
                    activity.startActivity(new Intent(Intent.ACTION_VIEW, uri).addCategory(Intent.CATEGORY_BROWSABLE));
                    notifyPage("请在浏览器中完成 Codeforces 授权后返回拾焰。");
                } catch (RuntimeException e) {
                    pending = null;
                    notifyPage("无法打开浏览器，请检查浏览器设置。");
                }
            });
        } catch (Exception e) {
            activity.runOnUiThread(() -> notifyPage("无法开始 Codeforces 绑定，请重试。"));
        }
    }

    // The HTTPS callback stays on the server. Check only after returning to the app.
    void resume() {
        Pending attempt = pending;
        if (attempt == null) return;
        if (attempt.expired()) {
            pending = null;
            notifyPage("Codeforces 授权已过期，请重新绑定。");
            return;
        }
        network.execute(() -> {
            try {
                if (!attempt.owner.equals(owner()) || attempt.expired()) return;
                String result = verify(attempt.verifier);
                activity.runOnUiThread(() -> {
                    if (pending != attempt || activity.isDestroyed() || activity.isFinishing()) return;
                    if (attempt.expired()) {
                        pending = null;
                        notifyPage("Codeforces 授权已过期，请重新绑定。");
                    } else if (result.isEmpty()) {
                        notifyPage("还未收到 Codeforces 授权，请在浏览器中完成后返回。");
                    } else {
                        pending = null;
                        handles.edit().putString(attempt.owner, result).apply();
                        notifyPage("");
                    }
                });
            } catch (Exception e) {
                activity.runOnUiThread(() -> {
                    if (pending == attempt) notifyPage("暂时无法确认 Codeforces 授权，请联网后重新进入拾焰。");
                });
            }
        });
    }

    private static String verify(String verifier) throws Exception {
        HttpsURLConnection conn = (HttpsURLConnection) new URL(BASE + "/verify").openConnection();
        try {
            conn.setInstanceFollowRedirects(false);
            conn.setUseCaches(false);
            conn.setConnectTimeout(10000);
            conn.setReadTimeout(12000);
            conn.setRequestMethod("POST");
            conn.setDoOutput(true);
            conn.setRequestProperty("Content-Type", "application/json");
            byte[] body = new JSONObject().put("verifier", verifier).toString().getBytes(StandardCharsets.UTF_8);
            conn.setFixedLengthStreamingMode(body.length);
            try (OutputStream out = conn.getOutputStream()) { out.write(body); }
            if (conn.getResponseCode() != 200) throw new IOException();
            try (InputStream in = conn.getInputStream(); ByteArrayOutputStream bytes = new ByteArrayOutputStream()) {
                byte[] block = new byte[512];
                int n;
                while ((n = in.read(block)) != -1) {
                    if (bytes.size() + n > 4096) throw new IOException();
                    bytes.write(block, 0, n);
                }
                Object handle = new JSONObject(bytes.toString("UTF-8")).get("handle");
                if (!(handle instanceof String)) throw new IOException();
                String value = (String) handle;
                if (!value.isEmpty() && !value.matches(HANDLE)) throw new IOException();
                return value;
            }
        } finally {
            conn.disconnect();
        }
    }
}
