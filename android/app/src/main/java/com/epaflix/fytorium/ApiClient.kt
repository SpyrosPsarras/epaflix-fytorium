package com.epaflix.fytorium

import okhttp3.ConnectionPool
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import okhttp3.ResponseBody.Companion.toResponseBody
import java.io.IOException
import org.json.JSONObject
import java.util.concurrent.TimeUnit
import java.util.Locale

fun phoneLanguage(locale: Locale = Locale.getDefault()): String = locale.toLanguageTag()

// The server's origin from what someone typed or pasted, or null. Plain http works only for the server a test build names.
fun serverAddress(text: String): String? {
    val typed = text.trim()
    val url = (if ("://" in typed) typed else "https://$typed").toHttpUrlOrNull() ?: return null
    val origin = url.newBuilder().username("").password("").encodedPath("/").query(null).fragment(null).build().toString().trimEnd('/')
    return origin.takeIf { url.isHttps || it == BuildConfig.SERVER_URL }
}

class ApiClient(baseUrl: String, private val store: CredentialStore, private val onSessionLost: () -> Unit) {
    // Empty until the first login names a server.
    @Volatile var baseUrl: String = baseUrl
        private set
    // The name Devices shows for this phone after a login; the server keeps up to 100 characters.
    var deviceName: String = "Fytorium Android"
    companion object {
        // Refresh tokens rotate once. All clients in this process must share this lock.
        private val refreshLock = Any()
    }
    // A transport retry could replay a refresh token already consumed by the server.
    // shortcut: with several server addresses a timed-out route stays preferred and a refusing one keeps failing; upgrade to OkHttp 5 or retry idempotent reads.
    private val http = OkHttpClient.Builder().retryOnConnectionFailure(false).followRedirects(false).followSslRedirects(false)
        // Retire idle sockets before Node's five-second timeout without replaying a failed write.
        .connectionPool(ConnectionPool(5, 1, TimeUnit.SECONDS))
        .connectTimeout(10, TimeUnit.SECONDS).readTimeout(10, TimeUnit.SECONDS).callTimeout(20, TimeUnit.SECONDS).build()
    // Single-use grants cannot retry if a pooled socket expires during browser login.
    private val tokenHttp = http.newBuilder().connectionPool(ConnectionPool(0, 1, TimeUnit.SECONDS)).build()
    fun networkLost() {
        // Airplane mode can abort idle sockets without making them look closed to OkHttp.
        http.connectionPool.evictAll()
    }
    // Only while logged out, so one server's tokens never reach another.
    fun useServer(url: String) = synchronized(refreshLock) {
        check(store.tokens == null) { "Log out before changing the server" }
        store.pending = null
        baseUrl = url
    }
    fun loginUrl(): String {
        val attempt = Pkce.create()
        store.pending = attempt
        return (baseUrl + "/auth/login").toHttpUrl().newBuilder()
            .addQueryParameter("app", "android").addQueryParameter("redirect_uri", REDIRECT_URI)
            .addQueryParameter("code_challenge", attempt.challenge).addQueryParameter("code_challenge_method", "S256")
            .addQueryParameter("state", attempt.state).build().toString()
    }
    // Null when logged in; otherwise the server's error code, or "invalid" for a redirect or exchange it refused.
    @Synchronized fun completeLogin(redirect: String): String? {
        val base = baseUrl
        val attempt = store.pending ?: return "invalid"
        val now = System.currentTimeMillis()
        attempt.errorFrom(redirect, now)?.let { store.pending = null; return it }
        val code = attempt.codeFrom(redirect, now) ?: return "invalid"
        store.pending = null // Only a validated redirect may consume the current attempt.
        val result = exchange(base, JSONObject().put("grant_type", "authorization_code").put("code", code)
            .put("code_verifier", attempt.verifier).put("device_name", deviceName.take(100))) ?: return "invalid"
        synchronized(refreshLock) { if (base != baseUrl) return "invalid"; store.tokens = result }
        return null
    }
    private fun exchange(base: String, body: JSONObject, refreshing: Boolean = false): Tokens? {
        val request = Request.Builder().url(base + "/api/app/token").header("Accept-Language", phoneLanguage())
            .post(body.toString().toRequestBody("application/json".toMediaType())).build()
        return tokenHttp.newCall(request).execute().use { response ->
            if (!response.isSuccessful) {
                if (!refreshing) return null
                val error = runCatching { JSONObject(response.body?.string().orEmpty()).optString("error") }.getOrNull()
                if (response.code in listOf(400, 401) && error in listOf("invalid_grant", "invalid_token")) return null
                throw IOException("Refresh unavailable. Please retry.")
            }
            val json = JSONObject(response.body?.string() ?: throw IOException("Token response unavailable"))
            if (json.optString("token_type") != "Bearer") throw IOException("Invalid token response")
            val access = json.getString("access_token")
            val refresh = json.getString("refresh_token")
            if (access.isBlank() || refresh.isBlank()) throw IOException("Invalid token response")
            Tokens(access, refresh)
        }
    }
    fun request(path: String, post: Boolean = false, method: String = if (post) "POST" else "GET",
                body: JSONObject? = null, query: Map<String, String> = emptyMap(), requestBody: okhttp3.RequestBody? = null): Response {
        require(path.startsWith("/api/") && !path.contains("..") && !path.contains('?') && !path.contains('#'))
        require(method in listOf("GET", "POST", "PUT", "PATCH", "DELETE"))
        val base = baseUrl
        if (base.isEmpty()) throw IOException("No server address")
        val original = store.tokens
        // A logout, a new address and a login between the two reads would pair one server with the other's tokens.
        if (base != baseUrl) throw IOException("The server address changed")
        fun send(tokens: Tokens?): Response {
            val url = (base + path).toHttpUrl().newBuilder().apply {
                query.forEach { (key, value) -> addQueryParameter(key, value) }
            }.build()
            val builder = Request.Builder().url(url).header("X-App-Version", BuildConfig.VERSION_NAME).header("Accept", "application/json")
                .header("Accept-Language", phoneLanguage())
            tokens?.let { builder.header("Authorization", "Bearer " + it.access) }
            if (method != "GET") builder.method(method, requestBody ?: body?.toString()?.toRequestBody("application/json".toMediaType())
                ?: ByteArray(0).toRequestBody(null))
            return http.newCall(builder.build()).execute()
        }
        val response = send(original)
        if (response.code != 401 || original == null) return response
        val rejected = response.newBuilder().body(ByteArray(0).toResponseBody(null)).build()
        response.close()
        val refreshed = try {
            synchronized(refreshLock) {
                val current = store.tokens
                when {
                    current == null || base != baseUrl -> null
                    current.refresh != original.refresh -> current
                    else -> exchange(base, JSONObject().put("grant_type", "refresh_token").put("refresh_token", current.refresh), refreshing = true)
                        .also { if (it == null) loseSession() else store.tokens = it }
                }
            }
        } catch (error: Exception) {
            rejected.close()
            throw if (error is IOException) error else IOException("Refresh unavailable. Please retry.", error)
        }
        // No unauthenticated replay and no recursive refresh.
        if (refreshed == null) return rejected
        rejected.close()
        return send(refreshed)
    }
    private fun loseSession() { store.clear(); onSessionLost() }
    fun logout() = synchronized(refreshLock) {
        try { if (store.tokens != null) request("/api/app/logout", post = true).close() }
        finally { loseSession() }
    }
}

fun requiresUpdate(status: Int, body: String, current: String): Boolean {
    if (status == 426) return true
    if (status == 404 || status !in 200..299) return false
    val minimum = JSONObject(body).optString("minAppVersion", "0.0.0")
    // Android release tags are stable versions. Compare their core against semver minima.
    fun version(value: String) = value.substringBefore('+').substringBefore('-').split('.').map { it.toLongOrNull() ?: 0L }
    val required = version(minimum)
    val own = version(current)
    for (i in 0 until maxOf(required.size, own.size)) {
        val comparison = required.getOrElse(i) { 0 }.compareTo(own.getOrElse(i) { 0 })
        if (comparison != 0) return comparison > 0
    }
    return false
}
