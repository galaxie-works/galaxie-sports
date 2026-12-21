import WebKit
import XCTest
@testable import GalaxieWidgets

/// A ponte do widget de ponta a ponta no WebKit de verdade: uma página na origem da plataforma manda as ações pelo
/// `window.webkit.messageHandlers.galaxie`, como a página hospedada faz (packages/widgets, `postAction`).
@MainActor
final class GalaxieWidgetViewTests: XCTestCase {
    private let base = URL(string: "https://platform.example.test")!

    private func makeView() -> (GalaxieWidgetView, UIWindow) {
        let view = GalaxieWidgetView(baseURL: base, key: "gs_pk_test_x")
        // o WebKit só roda a página numa view dentro de uma janela
        let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
        view.frame = window.bounds
        window.addSubview(view)
        window.makeKeyAndVisible()
        return (view, window)
    }

    private func page(_ script: String) -> String {
        "<!doctype html><html><body><script>\(script)</script></body></html>"
    }

    func testEnderecoDaPaginaHospedada() {
        let (view, _) = makeView()
        let url = view.url(for: "abc")
        XCTAssertEqual(url.host, "platform.example.test")
        XCTAssertEqual(url.path, "/w/abc")
        let query = URLComponents(url: url, resolvingAgainstBaseURL: false)!.queryItems!
        XCTAssertEqual(query.first { $0.name == "key" }?.value, "gs_pk_test_x")
        XCTAssertEqual(query.first { $0.name == "display" }?.value, "mobile")
        XCTAssertEqual(query.first { $0.name == "navigation" }?.value, "app")
    }

    func testAcaoChegaPeloHandlerEAlturaAcompanhaResized() {
        let (view, window) = makeView()
        let game = expectation(description: "game_selected")
        let resized = expectation(description: "resized")
        var types: [String] = []
        view.onAction = { action in
            types.append(action.type)
            if action.type == "game_selected" {
                XCTAssertEqual(action.data["event_id"] as? String, "evt-1")
                game.fulfill()
            }
        }
        view.onHeightChange = { height in
            XCTAssertEqual(height, 412)
            resized.fulfill()
        }
        view.webView.loadHTMLString(
            page("""
            const h = window.webkit.messageHandlers.galaxie;
            h.postMessage({ source: 'outra-coisa', type: 'game_selected', data: { event_id: 'nao' } });
            h.postMessage({ source: 'galaxie-sports', type: 'resized', data: { height: 412 } });
            h.postMessage({ source: 'galaxie-sports', type: 'game_selected', data: { event_id: 'evt-1' } });
            """),
            baseURL: base
        )
        wait(for: [resized, game], timeout: 15)
        // a mensagem de outra origem de `source` foi ignorada
        XCTAssertEqual(types, ["resized", "game_selected"])
        XCTAssertEqual(view.contentHeight, 412)
        XCTAssertEqual(view.intrinsicContentSize.height, 412)
        _ = window
    }

    func testPaginaDeOutraOrigemNaoAbreNoWebView() {
        let (view, window) = makeView()
        let opened = expectation(description: "foi para fora")
        let nothing = expectation(description: "nenhuma ação")
        nothing.isInverted = true
        view.openOutside = { _ in opened.fulfill() }
        view.onAction = { _ in nothing.fulfill() }
        view.webView.loadHTMLString(
            page("window.webkit.messageHandlers.galaxie.postMessage({ source: 'galaxie-sports', type: 'game_selected', data: {} });"),
            baseURL: URL(string: "https://outro-site.example.test")!
        )
        wait(for: [opened, nothing], timeout: 3)
        _ = window
    }

    func testLinkDeForaAbreFora() {
        let (view, window) = makeView()
        let opened = expectation(description: "abriu fora")
        view.openOutside = { url in
            XCTAssertEqual(url.host, "loja.example.test")
            opened.fulfill()
        }
        view.webView.loadHTMLString(
            page("setTimeout(() => { location.href = 'https://loja.example.test/camisa'; }, 50);"),
            baseURL: base
        )
        wait(for: [opened], timeout: 15)
        // a página da plataforma continua no WebView
        XCTAssertEqual(view.webView.url?.host, "platform.example.test")
        _ = window
    }

    func testViewSaiDaMemoria() {
        weak var weakView: GalaxieWidgetView?
        autoreleasepool {
            let view = GalaxieWidgetView(baseURL: base, key: "gs_pk_test_x")
            weakView = view
        }
        XCTAssertNil(weakView, "o script message handler não pode segurar a view")
    }

    func testPortaPadraoExplicitaContaComoAMesmaOrigem() {
        XCTAssertEqual(GalaxieWidgetView.port(nil, scheme: "https"), 443)
        XCTAssertEqual(GalaxieWidgetView.port(0, scheme: "https"), 443)
        XCTAssertEqual(GalaxieWidgetView.port(443, scheme: "https"), 443)
        XCTAssertEqual(GalaxieWidgetView.port(3500, scheme: "http"), 3500)
        let view = GalaxieWidgetView(baseURL: URL(string: "https://plataforma.exemplo.test:443")!, key: "gs_pk_test_x")
        XCTAssertTrue(view.isGalaxie(URL(string: "https://plataforma.exemplo.test/w/1")))
        XCTAssertFalse(view.isGalaxie(URL(string: "https://plataforma.exemplo.test:8443/w/1")))
    }
}
