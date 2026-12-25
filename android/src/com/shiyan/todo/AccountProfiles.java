package com.shiyan.todo;

import android.content.ContentValues;
import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import org.json.*;

final class AccountProfiles {
    private static synchronized SecretKey deviceKey() throws Exception {
        KeyStore keys=KeyStore.getInstance("AndroidKeyStore");
        keys.load(null);
        if(keys.containsAlias("shiyan-session"))return (SecretKey)keys.getKey("shiyan-session",null);
        KeyGenerator generator=KeyGenerator.getInstance("AES","AndroidKeyStore");
        generator.init(new KeyGenParameterSpec.Builder("shiyan-session",
            KeyProperties.PURPOSE_ENCRYPT|KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes("GCM").setEncryptionPaddings("NoPadding").build());
        return generator.generateKey();
    }
    static String seal(String value) {
        try {
            JSONObject data=new JSONObject(value);
            if(!data.optString("key").startsWith("a1:"))return value;
            Cipher cipher=Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.ENCRYPT_MODE,deviceKey());
            byte[] encrypted=cipher.doFinal(data.getString("key").getBytes(StandardCharsets.UTF_8));
            data.remove("key");
            return data.put("sealedSession",Base64.encodeToString(cipher.getIV(),2)+":"+Base64.encodeToString(encrypted,2)).toString();
        }catch(Exception e){throw new IllegalStateException("无法保存设备会话",e);}
    }
    static String unseal(String value)throws JSONException {
        JSONObject data=new JSONObject(value);
        if(!data.has("sealedSession"))return value;
        try {
            String[] parts=data.getString("sealedSession").split(":",2);
            Cipher cipher=Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.DECRYPT_MODE,deviceKey(),new GCMParameterSpec(128,Base64.decode(parts[0],2)));
            data.put("key",new String(cipher.doFinal(Base64.decode(parts[1],2)),StandardCharsets.UTF_8));
        }catch(Exception e){data.put("key","");}
        data.remove("sealedSession");return data.toString();
    }
    static String select(TodayActivity.Store store,String name,String token)throws JSONException {
        SQLiteDatabase db=store.getWritableDatabase();
        db.beginTransaction();
        try {
            JSONObject current=new JSONObject(store.load());
            String old=current.optString("username",""),first=current.optString("firstAccount","");
            if(!name.isEmpty()&&!old.isEmpty()&&!old.equals(name))throw new IllegalStateException("请先退出当前账号");
            current.remove("key");
            JSONObject next;
            if(first.isEmpty()&&!name.isEmpty()){
                first=name;
                JSONObject data=current.has("data")?current.getJSONObject("data"):current;
                next=new JSONObject().put("data",data).put("theme",current.optString("theme","系统"));
            }else{
                ContentValues cached=new ContentValues();
                cached.put("name",old.isEmpty()?"@guest":old);cached.put("payload",current.toString());
                if(db.insertWithOnConflict("profiles",null,cached,SQLiteDatabase.CONFLICT_REPLACE)<0)throw new IllegalStateException();
                try(Cursor c=db.rawQuery("SELECT payload FROM profiles WHERE name=?",new String[]{name.isEmpty()?"@guest":name})){
                    next=c.moveToFirst()?new JSONObject(c.getString(0)):new JSONObject().put("data",new JSONObject().put("tasks",new JSONArray()).put("lists",new JSONArray()));
                }
            }
            if(!name.isEmpty()&&next.optJSONObject("base")==null)
                next.put("base",new JSONObject().put("tasks",new JSONArray()).put("lists",new JSONArray()));
            next.put("username",name).put("firstAccount",first).put("key",token);
            store.save(next.toString());db.setTransactionSuccessful();return next.toString();
        }finally{db.endTransaction();}
    }
}
