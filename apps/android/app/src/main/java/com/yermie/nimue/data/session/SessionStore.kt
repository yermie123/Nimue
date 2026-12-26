package com.yermie.nimue.data.session

import android.content.Context
import android.content.SharedPreferences
import androidx.security.crypto.EncryptedSharedPreferences
import androidx.security.crypto.MasterKey
import com.yermie.nimue.BuildConfig
import com.yermie.nimue.data.NimueJson
import com.yermie.nimue.data.UpdateCacheDto
import com.yermie.nimue.data.UserSettingsDto
import kotlinx.serialization.encodeToString

class SessionStore(context: Context) {
    private val prefs: SharedPreferences = runCatching {
        val masterKey = MasterKey.Builder(context)
            .setKeyScheme(MasterKey.KeyScheme.AES256_GCM)
            .build()
        EncryptedSharedPreferences.create(
            context,
            "nimue_session",
            masterKey,
            EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV,
            EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM,
        ) as SharedPreferences
    }.getOrElse {
        context.getSharedPreferences("nimue_session_plain", Context.MODE_PRIVATE)
    }

    var serverUrl: String?
        get() = prefs.getString(KEY_SERVER_URL, null)
        set(value) = prefs.edit().putString(KEY_SERVER_URL, value?.trim()?.trimEnd('/')).apply()

    var token: String?
        get() = prefs.getString(KEY_TOKEN, null)
        set(value) = prefs.edit().putString(KEY_TOKEN, value).apply()

    var userEmail: String?
        get() = prefs.getString(KEY_EMAIL, null)
        set(value) = prefs.edit().putString(KEY_EMAIL, value).apply()

    var userId: String?
        get() = prefs.getString(KEY_USER_ID, null)
        set(value) = prefs.edit().putString(KEY_USER_ID, value).apply()

    var lastSync: String?
        get() = prefs.getString(KEY_LAST_SYNC, null)
        set(value) = prefs.edit().putString(KEY_LAST_SYNC, value).apply()

    var hasOpenRouterKey: Boolean
        get() = prefs.getBoolean(KEY_HAS_AI_KEY, false)
        set(value) = prefs.edit().putBoolean(KEY_HAS_AI_KEY, value).apply()

    var settingsJson: String?
        get() = prefs.getString(KEY_SETTINGS, null)
        set(value) = prefs.edit().putString(KEY_SETTINGS, value).apply()

    var scheduledAlarmIds: String
        get() = prefs.getString(KEY_ALARM_IDS, "") ?: ""
        set(value) = prefs.edit().putString(KEY_ALARM_IDS, value).apply()

    var updateRepo: String
        get() = prefs.getString(KEY_UPDATE_REPO, BuildConfig.UPDATE_REPO) ?: BuildConfig.UPDATE_REPO
        set(value) = prefs.edit().putString(KEY_UPDATE_REPO, value).apply()

    fun updateCheckCache(): UpdateCacheDto? {
        val raw = prefs.getString(KEY_UPDATE_CACHE, null) ?: return null
        return runCatching { NimueJson.decodeFromString<UpdateCacheDto>(raw) }.getOrNull()
    }

    fun saveUpdateCheckCache(cache: UpdateCacheDto) {
        prefs.edit().putString(KEY_UPDATE_CACHE, NimueJson.encodeToString(cache)).apply()
    }

    fun isLoggedIn(): Boolean = !token.isNullOrBlank() && !serverUrl.isNullOrBlank()

    fun settings(): UserSettingsDto {
        val raw = settingsJson ?: return UserSettingsDto()
        return runCatching { NimueJson.decodeFromString<UserSettingsDto>(raw) }.getOrDefault(UserSettingsDto())
    }

    fun saveSettings(settings: UserSettingsDto) {
        settingsJson = NimueJson.encodeToString(settings)
    }

    fun saveAuth(serverUrl: String, token: String, userId: String, email: String, settings: UserSettingsDto, hasKey: Boolean) {
        this.serverUrl = serverUrl
        this.token = token
        this.userId = userId
        this.userEmail = email
        saveSettings(settings)
        hasOpenRouterKey = hasKey
        lastSync = null
    }

    fun clearAuth() {
        prefs.edit()
            .remove(KEY_TOKEN)
            .remove(KEY_EMAIL)
            .remove(KEY_USER_ID)
            .remove(KEY_SETTINGS)
            .remove(KEY_LAST_SYNC)
            .remove(KEY_HAS_AI_KEY)
            .apply()
    }

    companion object {
        private const val KEY_SERVER_URL = "server_url"
        private const val KEY_TOKEN = "token"
        private const val KEY_EMAIL = "email"
        private const val KEY_USER_ID = "user_id"
        private const val KEY_LAST_SYNC = "last_sync"
        private const val KEY_SETTINGS = "settings_json"
        private const val KEY_HAS_AI_KEY = "has_ai_key"
        private const val KEY_ALARM_IDS = "scheduled_alarm_ids"
        private const val KEY_UPDATE_REPO = "update_repo"
        private const val KEY_UPDATE_CACHE = "update_check_cache"
    }
}
