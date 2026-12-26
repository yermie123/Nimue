package com.yermie.nimue.update

import android.content.Context
import android.content.Intent
import androidx.core.content.FileProvider
import com.yermie.nimue.BuildConfig
import com.yermie.nimue.data.AppUpdateDto
import com.yermie.nimue.data.UpdateCacheDto
import com.yermie.nimue.data.session.SessionStore
import kotlinx.coroutines.CancellationException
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
    private const val CACHE_TTL_MS = 6 * 60 * 60 * 1000L

    suspend fun checkForUpdate(
        context: Context,
        repo: String,
        forceRefresh: Boolean = false,
        serverFetch: (suspend () -> AppUpdateDto?)? = null,
    ): UpdateInfo? {
        val normalized = repo.trim().trim('/')
        if (normalized.isEmpty()) return null
        val store = SessionStore(context.applicationContext)
        val now = System.currentTimeMillis()
        val cached = store.updateCheckCache()?.takeIf { it.repo == normalized }
        val cacheFresh = cached != null && now - cached.checkedAt < CACHE_TTL_MS

        var latest: UpdateInfo? = null
        if (!forceRefresh && cacheFresh && cached != null) {
            latest = cached.toInfo()
        } else {
            var serverError: String? = null
            if (serverFetch != null) {
                try {
                    val dto = serverFetch()
                    val info = dto?.toInfo()
                    if (info != null) {
                        latest = info
                        store.saveUpdateCheckCache(info.toCache(normalized, now))
                    }
                } catch (err: CancellationException) {
                    throw err
                } catch (err: Exception) {
                    serverError = err.message
                }
            }
            if (latest == null) {
                try {
                    val info = fetchLatestDirect(normalized)
                    latest = info
                    store.saveUpdateCheckCache(info.toCache(normalized, now))
                } catch (err: CancellationException) {
                    throw err
                } catch (err: Exception) {
                    if (cached != null) {
                        latest = cached.toInfo()
                    } else {
                        val detail = listOfNotNull(serverError, err.message)
                            .map { it.trim() }
                            .filter { it.isNotEmpty() }
                            .distinct()
                            .joinToString(" · ")
                        throw IllegalStateException(
                            detail.ifBlank { "Could not check for updates." },
                        )
                    }
                }
            }
        }

        val release = latest ?: return null
        return if (isNewer(release.version, BuildConfig.VERSION_NAME)) release else null
    }

    private fun AppUpdateDto.toInfo(): UpdateInfo? {
        if (version.isBlank() || tagName.isBlank() || downloadUrl.isBlank()) return null
        return UpdateInfo(
            version = version,
            tagName = tagName,
            downloadUrl = downloadUrl,
            notes = notes,
        )
    }

    private fun UpdateCacheDto.toInfo(): UpdateInfo = UpdateInfo(
        version = version,
        tagName = tagName,
        downloadUrl = downloadUrl,
        notes = notes,
    )

    private fun UpdateInfo.toCache(repo: String, checkedAt: Long): UpdateCacheDto = UpdateCacheDto(
        repo = repo,
        checkedAt = checkedAt,
        version = version,
        tagName = tagName,
        downloadUrl = downloadUrl,
        notes = notes,
    )

    /**
     * Fallback that avoids api.github.com entirely (so it is not subject to the
     * 60-requests/hour unauthenticated API limit): follow the public
     * /releases/latest redirect to the tag, then use the workflow's asset naming.
     */
    private suspend fun fetchLatestDirect(repo: String): UpdateInfo = withContext(Dispatchers.IO) {
        val connection = URL("https://github.com/$repo/releases/latest")
            .openConnection() as HttpURLConnection
        try {
            connection.instanceFollowRedirects = false
            connection.connectTimeout = 15_000
            connection.readTimeout = 20_000
            connection.requestMethod = "GET"
            connection.setRequestProperty("User-Agent", "Nimue-Android/${BuildConfig.VERSION_NAME}")
            connection.setRequestProperty("Accept", "text/html,application/xhtml+xml")
            val code = connection.responseCode
            if (code == 404) throw IllegalStateException("No releases found for $repo.")
            if (code == 403 || code == 429) {
                throw IllegalStateException("GitHub rate limit reached. Try again later.")
            }
            if (code !in 300..399) {
                throw IllegalStateException("Update check failed (HTTP $code).")
            }
            val location = connection.getHeaderField("Location")
            if (location.isNullOrBlank()) {
                throw IllegalStateException("GitHub did not return a latest-release redirect.")
            }
            val tag = location
                .substringAfter("/releases/tag/", "")
                .substringBefore("?")
                .substringBefore("#")
                .trim('/')
            if (tag.isBlank()) {
                throw IllegalStateException("Could not read the latest release tag.")
            }
            val version = tag.removePrefix("v").removePrefix("V").trim()
            if (version.isBlank()) {
                throw IllegalStateException("The latest release tag has no version.")
            }
            UpdateInfo(
                version = version,
                tagName = tag,
                downloadUrl = "https://github.com/$repo/releases/download/$tag/nimue-$version.apk",
                notes = "",
            )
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
