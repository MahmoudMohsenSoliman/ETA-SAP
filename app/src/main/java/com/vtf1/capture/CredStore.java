package com.vtf1.capture;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;

import org.json.JSONArray;
import org.json.JSONObject;

import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.util.ArrayList;
import java.util.List;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/** حسابات الدخول: تُشفَّر بمفتاح AES-GCM داخل Android Keystore (لا يمكن استخراجه من الجهاز). */
final class CredStore {
    static final class Account {
        String label = "", user = "", pass = "";
        Account(String label, String user, String pass) { this.label = label; this.user = user; this.pass = pass; }
    }

    private static final String ALIAS = "vtf1_cred_key";
    private static final String PREF = "vtf1_creds";
    private final SharedPreferences sp;

    CredStore(Context c) { sp = c.getSharedPreferences(PREF, Context.MODE_PRIVATE); }

    private static SecretKey key() throws Exception {
        KeyStore ks = KeyStore.getInstance("AndroidKeyStore");
        ks.load(null);
        if (!ks.containsAlias(ALIAS)) {
            KeyGenerator g = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
            g.init(new KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                    .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                    .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                    .setKeySize(256).build());
            return g.generateKey();
        }
        return (SecretKey) ks.getKey(ALIAS, null);
    }

    private static String enc(String plain) throws Exception {
        Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
        c.init(Cipher.ENCRYPT_MODE, key());
        byte[] iv = c.getIV(), ct = c.doFinal(plain.getBytes(StandardCharsets.UTF_8));
        byte[] out = new byte[iv.length + ct.length];
        System.arraycopy(iv, 0, out, 0, iv.length);
        System.arraycopy(ct, 0, out, iv.length, ct.length);
        return Base64.encodeToString(out, Base64.NO_WRAP);
    }

    private static String dec(String b64) throws Exception {
        byte[] in = Base64.decode(b64, Base64.NO_WRAP);
        Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
        c.init(Cipher.DECRYPT_MODE, key(), new GCMParameterSpec(128, in, 0, 12));
        return new String(c.doFinal(in, 12, in.length - 12), StandardCharsets.UTF_8);
    }

    List<Account> list() {
        List<Account> out = new ArrayList<>();
        String blob = sp.getString("accounts", null);
        if (blob == null) return out;
        try {
            JSONArray a = new JSONArray(dec(blob));
            for (int i = 0; i < a.length(); i++) {
                JSONObject o = a.getJSONObject(i);
                out.add(new Account(o.optString("l"), o.optString("u"), o.optString("p")));
            }
        } catch (Exception e) { /* مفتاح تالف: نبدأ من جديد */ }
        return out;
    }

    void save(List<Account> list) {
        try {
            JSONArray a = new JSONArray();
            for (Account x : list) a.put(new JSONObject().put("l", x.label).put("u", x.user).put("p", x.pass));
            sp.edit().putString("accounts", enc(a.toString())).apply();
        } catch (Exception e) { throw new RuntimeException(e); }
    }

    int last() { return sp.getInt("last", 0); }
    void setLast(int i) { sp.edit().putInt("last", i).apply(); }
    boolean autoSubmit() { return sp.getBoolean("auto", true); }
    void setAutoSubmit(boolean v) { sp.edit().putBoolean("auto", v).apply(); }
    boolean desktop() { return sp.getBoolean("desktop", false); }
    void setDesktop(boolean v) { sp.edit().putBoolean("desktop", v).apply(); }
}
