package com.epaflix.fytorium

import android.app.Application
import android.content.Intent
import android.os.Process
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import androidx.room.Room
import com.epaflix.fytorium.photos.clearCameraCaptures
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import java.io.File
import kotlin.system.exitProcess

class FytoriumApplication : Application(), androidx.work.Configuration.Provider {
    override val workManagerConfiguration: androidx.work.Configuration
        get() = androidx.work.Configuration.Builder().setMinimumLoggingLevel(android.util.Log.ERROR).build()
    lateinit var capturesCleared: Job
        private set
    internal var captureDeleter: (File) -> Boolean = { it.delete() }
    val push: com.epaflix.fytorium.notifications.PushRegistration by lazy { com.epaflix.fytorium.notifications.PushRegistration(api, store) }
    val store: CredentialStore by lazy { KeystoreCredentialStore(this) }
    val session: SessionController by lazy { SessionController(store, api, Diagnostics(this), ::saveServer) }
    // Kept apart from the credentials, so the address is still filled in after a logout.
    private val serverPrefs by lazy { getSharedPreferences("server", MODE_PRIVATE) }
    private fun saveServer(url: String) { check(serverPrefs.edit().putString("url", url).commit()) { "Server address storage unavailable" } }
    // Logged in without a saved address means an update from a version that knew only its built-in server.
    internal fun savedServer(): String = serverPrefs.getString("url", null)
        ?: if (store.tokens != null) BuildConfig.SERVER_URL.also(::saveServer) else BuildConfig.LOGIN_SERVER
    private fun connected() = getSystemService(ConnectivityManager::class.java).let {
        it.getNetworkCapabilities(it.activeNetwork)?.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED) == true
    }
    val thumbnails: Thumbnails by lazy { Thumbnails(api, ThumbnailCache(File(cacheDir, "thumbnails")), ::connected) }
    private val careCache: CareCache by lazy {
        CareCache(Room.databaseBuilder(this, CareDatabase::class.java, "care-cache.db").fallbackToDestructiveMigration(dropAllTables = true).build())
    }
    val repository: Repository by lazy { Repository(api, careCache, ::connected, wipeThumbnails = thumbnails::wipe) }
    val feed: com.epaflix.fytorium.feed.FeedRepository by lazy { com.epaflix.fytorium.feed.FeedRepository(api, ::connected, repository::undoBatch, careCache) }
    private val careInstance = lazy { CareController(this, store, repository, api, feed) }
    val care: CareController get() = careInstance.value
    val api: ApiClient by lazy {
        ApiClient(savedServer(), store) {
            try {
                clearCameraCaptures(cacheDir, delete = captureDeleter)
                // Identify photos kept for a plant not saved yet (W6-P19).
                java.io.File(noBackupFilesDir, "photo-drafts").deleteRecursively()
                contentResolver.persistedUriPermissions.toList().forEach { permission ->
                    runCatching { contentResolver.releasePersistableUriPermission(permission.uri, Intent.FLAG_GRANT_READ_URI_PERMISSION) }
                }
            } finally { repository.wipe(); feed.wipe() }
            care.cancelRefresh()
            Diagnostics(this).apply { clear(); record(ErrorEvent.SESSION_ENDED) }
            com.epaflix.fytorium.notifications.NotificationRepositories.clear()
            com.epaflix.fytorium.household.InviteLinks.clear()
        }.apply {
            deviceName = (android.provider.Settings.Global.getString(contentResolver, android.provider.Settings.Global.DEVICE_NAME) ?: android.os.Build.MODEL)
                .orEmpty().trim().ifEmpty { deviceName }
        }
    }
    override fun onTerminate() { if (careInstance.isInitialized()) care.close(); super.onTerminate() }
    override fun onCreate() {
        super.onCreate()
        com.epaflix.fytorium.notifications.PushMessages.channels(this)
        capturesCleared = CoroutineScope(Dispatchers.IO).launch { clearCameraCaptures(cacheDir, startup = true, delete = captureDeleter) }
        Thread.setDefaultUncaughtExceptionHandler { _, _ ->
            runCatching { Diagnostics(this).record(ErrorEvent.APP_CRASH) }
            // Throwable text can contain credentials. Do not send it to logcat or a remote collector.
            Process.killProcess(Process.myPid())
            exitProcess(10)
        }
    }
}
