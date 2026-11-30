package com.buttermilkstudios;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.CookieHandler;
import java.net.CookieManager;
import java.net.CookiePolicy;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Iterator;

/**
 * GET a URL natively and hand back the body as text, untouched. Capacitor's own HTTP plugin parses any reply sent
 * as JSON, and fails on Google Trends' replies, which start with ")]}'". Cookies a site sets are kept for the next
 * request (the cookie handler Capacitor installs, or a fresh one), as Google Trends needs.
 * Loaded through assets/capacitor.plugins.json, which scripts/apk.mjs fills in after `cap sync`.
 */
@CapacitorPlugin(name = "RawHttp")
public class RawHttpPlugin extends Plugin {

    @PluginMethod
    public void get(PluginCall call) {
        String url = call.getString("url");
        if (url == null) {
            call.reject("url is required");
            return;
        }
        JSObject headers = call.getObject("headers", new JSObject());
        int timeout = call.getInt("timeout", 30000);
        new Thread(() -> {
            HttpURLConnection conn = null;
            try {
                if (CookieHandler.getDefault() == null) CookieHandler.setDefault(new CookieManager(null, CookiePolicy.ACCEPT_ALL));
                conn = (HttpURLConnection) new URL(url).openConnection();
                conn.setConnectTimeout(timeout);
                conn.setReadTimeout(timeout);
                conn.setInstanceFollowRedirects(true);
                for (Iterator<String> it = headers.keys(); it.hasNext(); ) {
                    String key = it.next();
                    conn.setRequestProperty(key, headers.getString(key));
                }
                int status = conn.getResponseCode();
                InputStream in = status >= 400 ? conn.getErrorStream() : conn.getInputStream();
                String body = "";
                if (in != null) {
                    ByteArrayOutputStream out = new ByteArrayOutputStream();
                    byte[] buf = new byte[16384];
                    int n;
                    while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
                    in.close();
                    body = new String(out.toByteArray(), StandardCharsets.UTF_8);
                }
                JSObject ret = new JSObject();
                ret.put("status", status);
                ret.put("body", body);
                ret.put("url", conn.getURL().toString());
                call.resolve(ret);
            } catch (Exception e) {
                call.reject(e.getMessage() == null ? e.toString() : e.getMessage());
            } finally {
                if (conn != null) conn.disconnect();
            }
        }).start();
    }
}
