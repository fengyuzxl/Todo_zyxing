package com.shiyan.todo;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.util.JsonReader;
import android.util.JsonToken;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;
import android.widget.Toast;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.Executor;
import java.util.concurrent.RejectedExecutionException;
import java.util.regex.Pattern;
import javax.net.ssl.HttpsURLConnection;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** Public practice catalogs and device-local practice history, separate from task sync. */
public class PracticeBridge {
    private static final String LUOGU = "https://www.luogu.com.cn";
    private static final String CODEFORCES = "https://codeforces.com";
    private static final String CF_CATALOG = "/api/problemset.problems";
    private static final String PID = "[A-Z][A-Z0-9_]{1,30}";
    private static final Pattern CF_ID = Pattern.compile("[0-9]{1,8}/[A-Z][A-Z0-9]{0,5}");
    private static final int MAX_BYTES = 4 * 1024 * 1024;
    private final Activity activity;
    private final WebView practiceView;
    private final Executor practiceExecutor;
    private final SharedPreferences preferences;

    PracticeBridge(Activity activity, WebView web, Executor network) {
        this.activity = activity;
        this.practiceView = web;
        this.practiceExecutor = network;
        preferences = activity.getSharedPreferences("daily-practice", Context.MODE_PRIVATE);
    }

    @JavascriptInterface public String dailyPractice() {
        return preferences.getString("state", "{}");
    }

    @JavascriptInterface public void saveDailyPractice(String value) {
        if (value == null || value.length() > MAX_BYTES) return;
        try {
            new JSONObject(value);
            preferences.edit().putString("state", value).apply();
        } catch (JSONException ignored) {
            // Leave the last readable history intact.
        }
    }

    @JavascriptInterface public void openLuoguProblem(String id) {
        if (id != null && id.matches(PID)) open(LUOGU + "/problem/" + id);
    }

    @JavascriptInterface public void openPracticePage(String platform, String id) {
        if (id == null || platform == null) return;
        switch (platform) {
            case "luogu-profile":
                if (id.matches("[0-9]{1,12}")) open(LUOGU + "/user/" + id);
                break;
            case "leetcode-profile":
                if (id.matches("[A-Za-z0-9_-]{1,40}")) open("https://leetcode.cn/u/" + id + "/");
                break;
            case "leetcode":
                if (id.matches("[a-z0-9-]{1,100}")) open("https://leetcode.cn/problems/" + id + "/");
                break;
            case "codeforces":
                if (CF_ID.matcher(id).matches()) open(CODEFORCES + "/problemset/problem/" + id);
                break;
        }
    }

    private void open(String url) {
        activity.runOnUiThread(() -> {
            if (activity.isFinishing() || activity.isDestroyed()) return;
            try {
                activity.startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url)));
            } catch (ActivityNotFoundException | SecurityException e) {
                Toast.makeText(activity, "无法打开网页，请检查浏览器", Toast.LENGTH_SHORT).show();
            }
        });
    }

    private static boolean allowed(String path) {
        return path != null && (CF_CATALOG.equals(path)
            || path.matches("/problem/" + PID)
            || path.matches("/training/[1-9][0-9]{0,9}")
            || path.matches("/problem/list\\?type=luogu(?:&difficulty=[1-8])?&page=[1-9][0-9]{0,5}")
            || path.matches("/training/list\\?type=(?:srqc-jc|srqc-jj|month-algo|month-lang)&page=[1-9][0-9]{0,5}"));
    }

    @JavascriptInterface public void luoguRequest(String path, int id) {
        if (!allowed(path)) { reply(id, null); return; }
        try {
            practiceExecutor.execute(() -> {
                try { reply(id, fetch(path)); }
                catch (IOException | JSONException | RuntimeException e) { reply(id, null); }
            });
        } catch (RejectedExecutionException ignored) {
            // Activity teardown has already stopped network work.
        }
    }

    private void reply(int id, String body) {
        String value = body == null ? "null" : JSONObject.quote(body);
        activity.runOnUiThread(() -> {
            if (!activity.isFinishing() && !activity.isDestroyed())
                practiceView.evaluateJavascript("window.luoguReply(" + id + "," + value + ")", null);
        });
    }

    private static String fetch(String path) throws IOException, JSONException {
        boolean cf = CF_CATALOG.equals(path);
        HttpsURLConnection connection = (HttpsURLConnection)new URL((cf ? CODEFORCES : LUOGU) + path).openConnection();
        try {
            connection.setInstanceFollowRedirects(false);
            connection.setConnectTimeout(5000);
            connection.setReadTimeout(11000);
            connection.setRequestProperty("Accept", "application/json");
            if (!cf) connection.setRequestProperty("X-Lentille-Request", "content-only");
            if (connection.getResponseCode() != 200) throw new IOException();
            try (InputStream in = connection.getInputStream()) {
                if (cf) return catalog(in);
                ByteArrayOutputStream bytes = new ByteArrayOutputStream();
                byte[] block = new byte[8192];
                int n;
                while ((n = in.read(block)) != -1) {
                    if (bytes.size() + n > MAX_BYTES) throw new IOException();
                    bytes.write(block, 0, n);
                }
                JSONObject data = new JSONObject(bytes.toString("UTF-8")).getJSONObject("data");
                String field = path.startsWith("/problem/list?") ? "problems"
                    : path.startsWith("/problem/") ? "problem"
                    : path.startsWith("/training/list?") ? "trainings" : "training";
                return new JSONObject().put("data", new JSONObject().put(field, data.getJSONObject(field))).toString();
            }
        } finally {
            connection.disconnect();
        }
    }

    // Read only the fields used by daily-practice.js, skipping the large problemStatistics array.
    private static String catalog(InputStream in) throws IOException, JSONException {
        JSONArray rows = new JSONArray();
        boolean ok = false;
        try (JsonReader reader = new JsonReader(new InputStreamReader(in, StandardCharsets.UTF_8))) {
            reader.beginObject();
            while (reader.hasNext()) {
                String key = reader.nextName();
                if ("status".equals(key)) ok = "OK".equals(reader.nextString());
                else if ("result".equals(key)) {
                    reader.beginObject();
                    while (reader.hasNext()) {
                        if (!"problems".equals(reader.nextName())) { reader.skipValue(); continue; }
                        reader.beginArray();
                        while (reader.hasNext()) readProblem(reader, rows);
                        reader.endArray();
                    }
                    reader.endObject();
                } else reader.skipValue();
            }
            reader.endObject();
        }
        if (!ok || rows.length() == 0) throw new IOException();
        return new JSONObject().put("data", rows).toString();
    }

    private static void readProblem(JsonReader reader, JSONArray rows) throws IOException {
        int contest = 0, rating = 0;
        String index = "", title = "";
        reader.beginObject();
        while (reader.hasNext()) {
            String field = reader.nextName();
            if (reader.peek() == JsonToken.NULL) { reader.nextNull(); continue; }
            switch (field) {
                case "contestId": contest = reader.nextInt(); break;
                case "index": index = reader.nextString(); break;
                case "name": title = reader.nextString(); break;
                case "rating": rating = reader.nextInt(); break;
                default: reader.skipValue();
            }
        }
        reader.endObject();
        if (contest <= 0 || !CF_ID.matcher(contest + "/" + index).matches() || title.isEmpty()) return;
        if (rows.length() >= 50000 || title.length() > 512) throw new IOException();
        JSONArray row = new JSONArray().put(contest).put(index).put(title);
        if (rating > 0) row.put(rating); else row.put("未评级");
        rows.put(row);
    }
}
