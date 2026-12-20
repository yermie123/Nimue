package com.yermie.nimue.update

import android.content.Context
import android.content.Intent
import androidx.core.content.FileProvider
import com.yermie.nimue.BuildConfig
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.io.File
import java.net.HttpURLConnection
import java.net.URL

data class UpdateInfo(
    val version: String,
    val tagName: String,
    val downloadUrl: String,
    val notes: String,
)

object UpdateManager {
    suspend fun checkForUpdate(repo: String): UpdateInfo? = withContext(Dispatchers.IO) {
        val trimmed = repo.trim().trim('/')
        if (trimmed.isEmpty()) return@withContext null
        val connection = URL("https://api.github.com/repos/$trimmed/releases/latest")
            .openConnection() as HttpURLConnection
        try {
            connection.connectTimeout = 15_000
            connection.readTimeout = 20_000
            connection.requestMethod = "GET"
            connection.setRequestProperty("Accept", "application/vnd.github+json")
            connection.setRequestProperty("User-Agent", "Nimue-Android/${BuildConfig.VERSION_NAME}")
            val code = connection.responseCode
            if (code == 404) return@withContext null
            if (code != 200) throw IllegalStateException("GitHub returned HTTP $code")
            val body = connection.inputStream.bufferedReader().use { it.readText() }
            val json = JSONObject(body)
            val tag = json.optString("tag_name")
            val version = tag.removePrefix("v").trim()
            val assets = json.optJSONArray("assets")
            var downloadUrl: String? = null
            if (assets != null) {
                for (i in 0 until assets.length()) {
                    val asset = assets.getJSONObject(i)
                    val name = asset.optString("name")
                    if (name.endsWith(".apk", ignoreCase = true)) {
                        downloadUrl = asset.optString("browser_download_url")
                        break
                    }
                }
            }
            if (version.isBlank() || downloadUrl.isNullOrBlank()) return@withContext null
            if (isNewer(version, BuildConfig.VERSION_NAME)) {
                UpdateInfo(
                    version = version,
                    tagName = tag,
                    downloadUrl = downloadUrl,
                    notes = json.optString("body"),
                )
            } else {
                null
            }
        } finally {
            connection.disconnect()
        }
    }

    suspend fun downloadApk(
        context: Context,
        url: String,
        version: String,
        onProgress: (Int) -> Unit = {},
    ): File = withContext(Dispatchers.IO) {
        val dir = File(context.cacheDir, "updates").apply { mkdirs() }
        val target = File(dir, "nimue-$version.apk")
        val temp = File(dir, "nimue-$version.apk.part")
        var currentUrl = url
        var redirects = 0
        var connection: HttpURLConnection
        while (true) {
            connection = (URL(currentUrl).openConnection() as HttpURLConnection).apply {
                instanceFollowRedirects = false
                connectTimeout = 15_000
                readTimeout = 120_000
                requestMethod = "GET"
                setRequestProperty("User-Agent", "Nimue-Android/${BuildConfig.VERSION_NAME}")
            }
            val code = connection.responseCode
            if (code in 300..399) {
                val location = connection.getHeaderField("Location")
                connection.disconnect()
                if (location.isNullOrBlank() || redirects >= 5) {
                    throw IllegalStateException("Download redirect failed")
                }
                redirects += 1
                currentUrl = if (location.startsWith("http")) {
                    location
                } else {
                    URL(URL(currentUrl), location).toString()
                }
                continue
            }
            if (code != 200) {
                connection.disconnect()
                throw IllegalStateException("Download failed (HTTP $code)")
            }
            break
        }
        try {
            val length = connection.contentLengthLong
            connection.inputStream.use { input ->
                temp.outputStream().use { output ->
                    val buffer = ByteArray(8192)
                    var total = 0L
                    var read: Int = input.read(buffer)
                    while (read > 0) {
                        output.write(buffer, 0, read)
                        total += read
                        if (length > 0) {
                            onProgress(((total * 100) / length).toInt().coerceIn(0, 100))
                        }
                        read = input.read(buffer)
                    }
                }
            }
        } finally {
            connection.disconnect()
        }
        if (target.exists()) target.delete()
        if (!temp.renameTo(target)) {
            temp.copyTo(target, overwrite = true)
            temp.delete()
        }
        target
    }

    fun installApk(context: Context, file: File) {
        val uri = FileProvider.getUriForFile(
            context,
            "${context.packageName}.fileprovider",
            file,
        )
        val intent = Intent(Intent.ACTION_VIEW).apply {
            setDataAndType(uri, "application/vnd.android.package-archive")
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        context.startActivity(intent)
    }

    fun isNewer(candidate: String, current: String): Boolean {
        fun parse(value: String): List<Int> = value
            .trim()
            .removePrefix("v")
            .substringBefore('-')
            .split('.')
            .mapNotNull { it.toIntOrNull() }

        val a = parse(candidate)
        val b = parse(current)
        for (i in 0 until maxOf(a.size, b.size)) {
            val x = a.getOrElse(i) { 0 }
            val y = b.getOrElse(i) { 0 }
            if (x != y) return x > y
        }
        return false
    }
}
