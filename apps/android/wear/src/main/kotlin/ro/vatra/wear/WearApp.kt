package ro.vatra.wear

import android.app.Application
import android.content.Context
import ro.vatra.core.hub.HubStore
import ro.vatra.core.home.HomeView
import ro.vatra.core.model.HomeState
import ro.vatra.core.model.Water
import ro.vatra.core.net.ApiResult
import ro.vatra.core.net.HubClient

/** The watch keeps its own paired hub (its own `vmd_` token as a separate device of the same member). */
class WearApp : Application() {
    lateinit var hubs: HubStore
        private set

    override fun onCreate() {
        super.onCreate()
        hubs = HubStore(this)
    }

    suspend fun client(): HubClient? = hubs.current().active?.let { HubClient(it.baseUrl, it.token, language(this)) }

    /** Small summary the tile and complications draw; null when not paired, else carries the hub's refusal code when it answered with one. */
    suspend fun glance(): Glance? {
        val c = client() ?: return null
        val s = c.state()
        val w = c.water()
        val sv = (s as? ApiResult.Ok)?.value
        val wv = (w as? ApiResult.Ok)?.value
        val refused = listOf<ApiResult<*>>(s, w).filterIsInstance<ApiResult.Refused>().firstOrNull()?.code
        if (sv == null && wv == null) return Glance(null, null, null, refused)
        return Glance(sv?.let(HomeView::lightsOn), wv, sv)
    }

    data class Glance(val lightsOn: Int?, val water: Water?, val state: HomeState?, val refusedCode: String? = null)

    companion object {
        fun from(c: Context): WearApp = c.applicationContext as WearApp
        fun language(c: Context): String = if (c.resources.configuration.locales[0].language == "ro") "ro" else "en"
    }
}
