package com.galaxiesports.widgets

import android.annotation.SuppressLint
import android.annotation.TargetApi
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.net.Uri
import android.webkit.JavascriptInterface
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import org.json.JSONException
import org.json.JSONObject

/** Um widget da Galaxie pela página hospedada (`/w/<id>`). As ações chegam em [onAction], na thread da interface. */
@SuppressLint("SetJavaScriptEnabled", "ViewConstructor")
class GalaxieWidgetView(
    context: Context,
    private val baseUrl: String,
    private val key: String,
    private val tv: Boolean,
    private val onAction: (type: String, action: JSONObject) -> Unit,
    private val onLoadError: () -> Unit,
    private val onCrash: () -> Unit,
) : WebView(context) {

    init {
        settings.javaScriptEnabled = true
        settings.domStorageEnabled = true
        setBackgroundColor(Color.TRANSPARENT)
        addJavascriptInterface(Bridge(), "GalaxieBridge")
        webViewClient = object : WebViewClient() {
            // a ponte fica visível para tudo o que abrir nesta WebView, iframes inclusive: por isso só a página da
            // Galaxie abre aqui, e ela só libera iframe de vídeo do YouTube
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                if (sameOrigin(request.url, Uri.parse(baseUrl))) return false
                openOutside(request.url)
                return true
            }

            override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
                if (request.isForMainFrame) onLoadError()
            }

            // id errado ou widget arquivado: 404 com a página vazia
            override fun onReceivedHttpError(
                view: WebView,
                request: WebResourceRequest,
                response: WebResourceResponse,
            ) {
                if (request.isForMainFrame) onLoadError()
            }

            // TV com pouca memória mata o processo da página; sem o `true` o app inteiro cai junto
            @TargetApi(26)
            override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
                onCrash()
                return true
            }
        }
    }

    fun show(widgetId: String) {
        loadUrl(
            Uri.parse(baseUrl).buildUpon()
                .appendPath("w").appendPath(widgetId)
                .appendQueryParameter("key", key)
                .appendQueryParameter("display", if (tv) "tv" else "mobile")
                .appendQueryParameter("navigation", "app")
                .build().toString(),
        )
    }

    /**
     * Repassa o Voltar do controle ao widget. Se ele já está no começo, chega a ação `back`. Se ninguém na página tratou
     * a tecla (carregando, lista vazia, celular), chama [onUnhandled]: `dispatchEvent` só devolve `false` se trataram.
     */
    fun sendBack(onUnhandled: () -> Unit) {
        evaluateJavascript(
            "!document.activeElement || document.activeElement.dispatchEvent(" +
                "new KeyboardEvent('keydown', {key: 'GoBack', bubbles: true, cancelable: true}))",
        ) { result -> if (result != "false") onUnhandled() }
    }

    private fun openOutside(url: Uri) {
        if (url.scheme != "https" && url.scheme != "http") return
        try {
            context.startActivity(Intent(Intent.ACTION_VIEW, url))
        } catch (_: ActivityNotFoundException) {
            // TV sem navegador: não há onde abrir
        }
    }

    private fun sameOrigin(a: Uri, b: Uri) = a.scheme == b.scheme && a.authority == b.authority

    private inner class Bridge {
        /** Roda numa thread de fundo: volta à da interface antes de mexer em qualquer view. */
        @JavascriptInterface
        fun postMessage(json: String) {
            val action = try {
                JSONObject(json)
            } catch (_: JSONException) {
                return
            }
            if (action.optString("source") != "galaxie-sports") return
            post { onAction(action.optString("type"), action) }
        }
    }
}
