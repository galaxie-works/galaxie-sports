package com.galaxiesports.widgets

import android.app.Activity
import android.app.UiModeManager
import android.content.res.Configuration
import android.graphics.Color
import android.os.Bundle
import android.util.Log
import android.view.View
import android.view.ViewGroup
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.widget.Button
import android.widget.HorizontalScrollView
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import org.json.JSONObject

/**
 * Os widgets num menu, um por vez, e as ações que eles mandam embaixo. Na TV o menu fica à esquerda e o widget ocupa a
 * tela; no celular o menu fica em cima e o widget cresce dentro de uma tela com rolagem (ação `resized`).
 */
class MainActivity : Activity() {
    private lateinit var widget: GalaxieWidgetView
    private lateinit var log: TextView
    private lateinit var menu: LinearLayout
    private var tv = false

    override fun onCreate(state: Bundle?) {
        super.onCreate(state)
        val uiMode = getSystemService(UiModeManager::class.java).currentModeType
        tv = uiMode == Configuration.UI_MODE_TYPE_TELEVISION
        val widgets = parseWidgets(BuildConfig.WIDGETS)
        log = TextView(this).apply {
            setText(R.string.no_action)
            setTextColor(Color.LTGRAY)
            setPadding(dp(16), dp(8), dp(16), dp(8))
            maxLines = 2
        }
        if (BuildConfig.KEY.isEmpty() || widgets.isEmpty()) {
            setContentView(log)
            log.setText(R.string.missing)
            return
        }
        widget = GalaxieWidgetView(
            context = this,
            baseUrl = BuildConfig.BASE_URL,
            key = BuildConfig.KEY,
            tv = tv,
            onAction = ::onAction,
            onLoadError = { log.setText(R.string.load_error) },
            onCrash = ::recreate,
        )
        menu = LinearLayout(this).apply {
            orientation = if (tv) LinearLayout.VERTICAL else LinearLayout.HORIZONTAL
            widgets.forEach { (name, id) ->
                addView(Button(this@MainActivity).apply {
                    text = name
                    setOnClickListener { widget.show(id) }
                })
            }
        }
        setContentView(if (tv) tvLayout() else phoneLayout())
        widget.show(widgets.first().second)
        menu.getChildAt(0).requestFocus()
    }

    private fun tvLayout(): View = column(
        LinearLayout(this).apply {
            addView(ScrollView(context).apply { addView(menu) }, LinearLayout.LayoutParams(dp(200), MATCH_PARENT))
            addView(widget, LinearLayout.LayoutParams(0, MATCH_PARENT, 1f))
        },
    )

    private fun phoneLayout(): View = column(
        LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            addView(HorizontalScrollView(context).apply { addView(menu) })
            addView(
                // o ScrollView ignora a altura do filho direto: a WebView fica dentro de um LinearLayout
                ScrollView(context).apply {
                    addView(
                        LinearLayout(context).apply {
                            // altura inicial até o primeiro `resized`
                            addView(widget, LinearLayout.LayoutParams(MATCH_PARENT, dp(320)))
                        },
                    )
                },
                LinearLayout.LayoutParams(MATCH_PARENT, 0, 1f),
            )
        },
    )

    /** O conteúdo e, embaixo, a linha com a última ação. */
    private fun column(content: View) = LinearLayout(this).apply {
        orientation = LinearLayout.VERTICAL
        setBackgroundColor(Color.rgb(10, 12, 18))
        fitsSystemWindows = true
        addView(content, LinearLayout.LayoutParams(MATCH_PARENT, 0, 1f))
        addView(log, LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT))
    }

    private fun onAction(type: String, action: JSONObject) {
        Log.i(TAG, action.toString())
        val data = action.optJSONObject("data")
        when (type) {
            // pixels CSS para pixels da tela
            "resized" -> if (!tv && data != null) {
                val height = (data.optInt("height") * resources.displayMetrics.density).toInt()
                widget.layoutParams = widget.layoutParams.apply { this.height = height.coerceAtLeast(1) }
            }
            "back" -> leaveWidget()
            else -> log.text = "$type  $data"
        }
    }

    @Deprecated("O guia usa a mesma chamada; no Android 13+ dá para trocar por OnBackInvokedCallback")
    override fun onBackPressed() {
        if (::widget.isInitialized && widget.hasFocus()) widget.sendBack(::leaveWidget) else finish()
    }

    private fun leaveWidget() {
        if (tv) menu.getChildAt(0).requestFocus() else finish()
    }

    // fora da tela o widget para de buscar dados
    override fun onPause() {
        if (::widget.isInitialized) widget.onPause()
        super.onPause()
    }

    override fun onResume() {
        super.onResume()
        if (::widget.isInitialized) widget.onResume()
    }

    override fun onDestroy() {
        // a WebView segura a Activity até ser destruída
        if (::widget.isInitialized) {
            (widget.parent as? ViewGroup)?.removeView(widget)
            widget.destroy()
        }
        super.onDestroy()
    }

    private fun dp(value: Int) = (value * resources.displayMetrics.density).toInt()

    /** `Jogos do dia=<id>,Onde assistir=<id>` */
    private fun parseWidgets(raw: String) = raw.split(',').mapNotNull { item ->
        val (name, id) = item.split('=', limit = 2).takeIf { it.size == 2 } ?: return@mapNotNull null
        if (name.isBlank() || id.isBlank()) null else name.trim() to id.trim()
    }

    private companion object {
        const val TAG = "GalaxieWidgets"
    }
}
