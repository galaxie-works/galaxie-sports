import UIKit
import WebKit

/// Um widget da Galaxie pela página hospedada (`/w/<id>`) num `WKWebView`. As ações do widget chegam em `onAction`,
/// na thread principal; a altura do conteúdo, em `contentHeight` (e em `onHeightChange`).
final class GalaxieWidgetView: UIView {
    /// Uma ação do widget, como a página manda: `{ source: "galaxie-sports", type, data }`.
    struct Action {
        let type: String
        let data: [String: Any]
    }

    /// Nome do script message handler que a página procura em `window.webkit.messageHandlers`.
    static let handlerName = "galaxie"

    var onAction: ((Action) -> Void)?
    var onHeightChange: ((CGFloat) -> Void)?
    /// A página não abriu: sem rede, id errado ou widget arquivado (404).
    var onLoadError: (() -> Void)?
    /// Links para fora da Galaxie. Padrão: abrir no Safari.
    var openOutside: (URL) -> Void = { UIApplication.shared.open($0) }

    /// Altura do conteúdo em pontos, da ação `resized` (a mesma unidade das constraints).
    private(set) var contentHeight: CGFloat = 0
    /// Widget aberto agora (o `updateUIView` troca a página quando ele muda).
    private(set) var widgetId: String?
    /// Recargas seguidas depois de o sistema matar a página; passou do teto, vira erro em vez de laço.
    private var crashReloads = 0
    private static let maxCrashReloads = 3

    let webView: WKWebView
    private let baseURL: URL
    private let key: String
    private let proxy = WeakMessageHandler()

    init(baseURL: URL, key: String) {
        self.baseURL = baseURL
        self.key = key
        let config = WKWebViewConfiguration()
        config.allowsInlineMediaPlayback = true
        // o handler segura quem ele chama: o proxy fraco evita o ciclo (a view nunca sairia da memória)
        config.userContentController.add(proxy, name: Self.handlerName)
        webView = WKWebView(frame: .zero, configuration: config)
        super.init(frame: .zero)
        proxy.target = self
        webView.navigationDelegate = self
        // com transparent=true, o fundo é o da sua tela
        webView.isOpaque = false
        webView.backgroundColor = .clear
        webView.scrollView.backgroundColor = .clear
        webView.translatesAutoresizingMaskIntoConstraints = false
        addSubview(webView)
        NSLayoutConstraint.activate([
            webView.topAnchor.constraint(equalTo: topAnchor),
            webView.bottomAnchor.constraint(equalTo: bottomAnchor),
            webView.leadingAnchor.constraint(equalTo: leadingAnchor),
            webView.trailingAnchor.constraint(equalTo: trailingAnchor),
        ])
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("init(coder:) não é usado") }

    deinit {
        webView.configuration.userContentController.removeScriptMessageHandler(forName: Self.handlerName)
    }

    /// Endereço da página hospedada do widget: no celular, com as ações para o app (`navigation=app`).
    func url(for widgetId: String) -> URL {
        var parts = URLComponents(url: baseURL, resolvingAgainstBaseURL: false)!
        parts.path = (parts.path.hasSuffix("/") ? String(parts.path.dropLast()) : parts.path) + "/w/" + widgetId
        parts.queryItems = [
            URLQueryItem(name: "key", value: key),
            URLQueryItem(name: "display", value: "mobile"),
            URLQueryItem(name: "navigation", value: "app"),
        ]
        return parts.url!
    }

    func show(widgetId: String) {
        self.widgetId = widgetId
        crashReloads = 0
        webView.load(URLRequest(url: url(for: widgetId)))
    }

    /// Porta efetiva: a padrão do esquema quando a URL não diz (o `securityOrigin` usa 0 para a padrão).
    static func port(_ port: Int?, scheme: String?) -> Int {
        if let port, port != 0 { return port }
        switch scheme { case "https": return 443; case "http": return 80; default: return 0 }
    }

    /// Mesma origem da plataforma: esquema, host e porta.
    func isGalaxie(_ url: URL?) -> Bool {
        guard let url else { return false }
        return url.scheme == baseURL.scheme && url.host == baseURL.host
            && Self.port(url.port, scheme: url.scheme) == Self.port(baseURL.port, scheme: baseURL.scheme)
    }

    /// Ação vinda da página. Só a do quadro principal e da origem da plataforma conta: o handler fica visível para
    /// qualquer página aberta neste WebView, iframes inclusive.
    fileprivate func receive(_ message: WKScriptMessage) {
        guard message.frameInfo.isMainFrame else { return }
        let origin = message.frameInfo.securityOrigin
        guard origin.protocol == baseURL.scheme, origin.host == baseURL.host,
              Self.port(origin.port, scheme: origin.protocol) == Self.port(baseURL.port, scheme: baseURL.scheme)
        else { return }
        handle(body: message.body)
    }

    /// Trata o corpo de uma ação (já chega como objeto). `resized` ajusta a altura; as demais vão para `onAction`.
    func handle(body: Any) {
        guard let action = body as? [String: Any],
              action["source"] as? String == "galaxie-sports",
              let type = action["type"] as? String else { return }
        let data = action["data"] as? [String: Any] ?? [:]
        if type == "resized", let height = (data["height"] as? NSNumber)?.doubleValue, height > 0 {
            contentHeight = CGFloat(height)
            invalidateIntrinsicContentSize()
            onHeightChange?(contentHeight)
        }
        onAction?(Action(type: type, data: data))
    }

    override var intrinsicContentSize: CGSize {
        CGSize(width: UIView.noIntrinsicMetric, height: contentHeight > 0 ? contentHeight : UIView.noIntrinsicMetric)
    }
}

extension GalaxieWidgetView: WKNavigationDelegate {
    // só a página da Galaxie abre aqui; link de fora vai para o Safari (ou o que `openOutside` fizer)
    func webView(
        _ webView: WKWebView,
        decidePolicyFor navigationAction: WKNavigationAction,
        decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
    ) {
        let url = navigationAction.request.url
        let mainFrame = navigationAction.targetFrame?.isMainFrame ?? true
        if !mainFrame || isGalaxie(url) || url?.scheme == "about" {
            decisionHandler(.allow)
            return
        }
        decisionHandler(.cancel)
        if let url, url.scheme == "https" || url.scheme == "http" { openOutside(url) }
    }

    // id errado ou widget arquivado: 404 com a página vazia
    func webView(
        _ webView: WKWebView,
        decidePolicyFor navigationResponse: WKNavigationResponse,
        decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void
    ) {
        if navigationResponse.isForMainFrame, let http = navigationResponse.response as? HTTPURLResponse,
           http.statusCode >= 400 {
            decisionHandler(.cancel)
            onLoadError?()
            return
        }
        decisionHandler(.allow)
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        if (error as NSError).code != NSURLErrorCancelled { onLoadError?() }
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        if (error as NSError).code != NSURLErrorCancelled { onLoadError?() }
    }

    // o sistema matou o processo da página (pouca memória): abrir de novo
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        guard crashReloads < Self.maxCrashReloads else { onLoadError?(); return }
        crashReloads += 1
        webView.reload()
    }
}

/// Repassa as mensagens sem segurar a view: o `WKUserContentController` guarda o handler com referência forte.
private final class WeakMessageHandler: NSObject, WKScriptMessageHandler {
    weak var target: GalaxieWidgetView?

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        target?.receive(message)
    }
}
