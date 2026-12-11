package org.drivewood.link

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

object Config {
    // Address of the account server (server/ in the repo); set with drivewoodApi in gradle.properties.
    val API_URL = BuildConfig.API_URL.trimEnd('/')
    const val TERMS_VERSION = "1.0"
    const val PRIVACY_VERSION = "1.0"
    const val TCP_PORT = 47800
    const val UDP_PORT = 47801
    const val APP_ID = "dwlink"
    const val PROTOCOL = 1
}

/** status is the HTTP status, 0 when the server could not be reached. */
class ApiException(msg: String, val status: Int = 0) : Exception(msg)

/** Client for the Drivewood account server. Network calls: never on the main thread. */
class Api(ctx: Context) {
    private val prefs = ctx.getSharedPreferences("account", Context.MODE_PRIVATE)

    init {
        // sign-in from versions that used Supabase
        ctx.getSharedPreferences("session", Context.MODE_PRIVATE).edit().clear().apply()
    }

    val userId: String? get() = prefs.getString("user_id", null)
    val signedIn: Boolean get() = prefs.getString("refresh_token", null) != null

    private fun store(s: JSONObject) {
        prefs.edit()
            .putString("access_token", s.getString("access_token"))
            .putString("refresh_token", s.getString("refresh_token"))
            .putLong("expires_at", System.currentTimeMillis() / 1000 + s.optLong("expires_in", 3600) - 60)
            .putString("user_id", s.getJSONObject("user").getString("id"))
            .apply()
    }

    private fun clear() = prefs.edit().clear().apply()

    // --- account ---------------------------------------------------------------------
    /** Creates the account. The email must be confirmed before signing in. */
    fun signUp(email: String, password: String, username: String) {
        request("POST", "/v1/signup", JSONObject()
            .put("email", email).put("password", password).put("username", username.lowercase())
            .put("age_confirmed", true).put("accepted_legal", true)
            .put("terms_version", Config.TERMS_VERSION).put("privacy_version", Config.PRIVACY_VERSION))
    }

    fun signIn(email: String, password: String) =
        store(request("POST", "/v1/login", JSONObject().put("email", email).put("password", password)) as JSONObject)

    fun signOut() {
        try { call("POST", "/v1/logout") } catch (e: Exception) { }
        clear()
    }

    /** A valid access token. `rejected` is one the server just refused, so it is replaced. */
    fun token(rejected: String? = null): String = synchronized(LOCK) {
        val refresh = prefs.getString("refresh_token", null) ?: throw ApiException("Not signed in")
        val current = prefs.getString("access_token", "")!!
        if (current != rejected && System.currentTimeMillis() / 1000 < prefs.getLong("expires_at", 0)) return current
        try {
            store(request("POST", "/v1/refresh", JSONObject().put("refresh_token", refresh)) as JSONObject)
        } catch (e: ApiException) {
            if (e.status == 401) clear()  // signed out on the server: ask to sign in again
            throw e
        }
        prefs.getString("access_token", "")!!
    }

    private fun call(method: String, path: String, body: JSONObject? = null): Any? {
        val t = token()
        try {
            return request(method, path, body, t)
        } catch (e: ApiException) {
            if (e.status != 401) throw e
        }
        return request(method, path, body, token(rejected = t))
    }

    // --- data ------------------------------------------------------------------------
    /** The profile, or null when the account has none. */
    fun profile(): JSONObject? = orNull { call("GET", "/v1/profile") as JSONObject }

    fun acceptLegal() {
        call("POST", "/v1/accept-legal", JSONObject().put("terms", Config.TERMS_VERSION).put("privacy", Config.PRIVACY_VERSION))
    }

    fun devices() = call("GET", "/v1/devices") as JSONArray
    fun addDevice(row: JSONObject) = call("POST", "/v1/devices", row) as JSONObject

    /** The changed device, or null when it is no longer in the account. */
    fun updateDevice(id: String, row: JSONObject): JSONObject? = orNull { call("PATCH", "/v1/devices/$id", row) as JSONObject }
    fun removeDevice(id: String) { orNull { call("DELETE", "/v1/devices/$id") } }

    fun transfers() = call("GET", "/v1/transfers?limit=200") as JSONArray
    fun addTransfer(row: JSONObject) { call("POST", "/v1/transfers", row) }
    fun clearTransfers() { call("DELETE", "/v1/transfers") }

    fun export() = call("GET", "/v1/export") as JSONObject
    fun deleteAccount() { call("DELETE", "/v1/account"); clear() }

    private fun <T> orNull(f: () -> T): T? = try { f() } catch (e: ApiException) { if (e.status == 404) null else throw e }

    companion object {
        /** The activity and the service each have an Api; they must not refresh at the same time. */
        private val LOCK = Any()

        private fun request(method: String, path: String, body: JSONObject? = null, token: String? = null): Any? {
            if (Config.API_URL.isEmpty()) throw ApiException("This version of DriveWood Link has no account server set")
            val c = URL(Config.API_URL + path).openConnection() as HttpURLConnection
            try {
                c.requestMethod = method  // Android's HttpURLConnection supports PATCH
                c.connectTimeout = 15000; c.readTimeout = 15000
                c.setRequestProperty("Content-Type", "application/json")
                if (token != null) c.setRequestProperty("Authorization", "Bearer $token")
                if (body != null) {
                    c.doOutput = true
                    c.outputStream.use { it.write(body.toString().toByteArray()) }
                }
                val code = c.responseCode
                val text = (if (code >= 400) c.errorStream else c.inputStream)?.bufferedReader()?.readText() ?: ""
                if (code >= 400) {
                    val msg = try { JSONObject(text).getString("message") }
                              catch (e: Exception) { "The account server answered with an error ($code)" }
                    throw ApiException(msg, code)
                }
                if (text.isBlank()) return null
                return if (text.trimStart().startsWith("[")) JSONArray(text) else JSONObject(text)
            } catch (e: java.io.IOException) {
                throw ApiException("No connection to the account server")
            } catch (e: org.json.JSONException) {
                throw ApiException("The account server sent an answer that could not be read")
            } finally {
                c.disconnect()
            }
        }

        /** Which user owns this access token? Used to check devices that connect to us. */
        fun verifyToken(token: String): String? = try {
            (request("GET", "/v1/me", token = token) as JSONObject).getString("id")
        } catch (e: Exception) { null }
    }
}
