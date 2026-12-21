import SwiftUI

/// Configuração do app, lida de `Galaxie.plist`.
struct GalaxieConfig {
    struct Widget: Identifiable, Hashable {
        let id: String
        let name: String
    }

    let url: URL
    let key: String
    let widgets: [Widget]

    static func load(bundle: Bundle = .main) -> GalaxieConfig {
        guard let path = bundle.path(forResource: "Galaxie", ofType: "plist"),
              let dict = NSDictionary(contentsOfFile: path) as? [String: Any],
              let url = (dict["url"] as? String).flatMap(URL.init(string:)),
              let key = dict["key"] as? String else {
            fatalError("Galaxie.plist sem url ou key")
        }
        let widgets = (dict["widgets"] as? [[String: String]] ?? []).compactMap { item -> Widget? in
            guard let id = item["id"], let name = item["name"] else { return nil }
            return Widget(id: id, name: name)
        }
        return GalaxieConfig(url: url, key: key, widgets: widgets)
    }
}

@main
struct GalaxieWidgetsApp: App {
    private let config = GalaxieConfig.load()

    var body: some Scene {
        WindowGroup {
            NavigationStack {
                List(config.widgets) { widget in
                    NavigationLink(widget.name, value: widget)
                }
                .navigationTitle("Widgets")
                .navigationDestination(for: GalaxieConfig.Widget.self) { widget in
                    WidgetScreen(config: config, widget: widget)
                }
            }
        }
    }
}

/// Um widget dentro de uma tela com rolagem, com texto do app antes e depois: a altura acompanha o conteúdo.
struct WidgetScreen: View {
    let config: GalaxieConfig
    let widget: GalaxieConfig.Widget
    @State private var height: CGFloat = 320
    @State private var failed = false
    @State private var lastAction = ""

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                Text("Conteúdo do app antes do widget").foregroundStyle(.secondary)
                if failed {
                    Text("Não deu para abrir o widget. Confira a rede, a chave e o id.")
                } else {
                    GalaxieWidget(
                        baseURL: config.url,
                        key: config.key,
                        widgetId: widget.id,
                        onHeightChange: { height = $0 },
                        onAction: { lastAction = $0.type },
                        onLoadError: { failed = true }
                    )
                    .frame(height: height)
                }
                if !lastAction.isEmpty { Text("Última ação: \(lastAction)").font(.footnote) }
                Text("Conteúdo do app depois do widget").foregroundStyle(.secondary)
            }
            .padding()
        }
        .navigationTitle(widget.name)
    }
}

/// `GalaxieWidgetView` no SwiftUI.
struct GalaxieWidget: UIViewRepresentable {
    let baseURL: URL
    let key: String
    let widgetId: String
    var onHeightChange: (CGFloat) -> Void = { _ in }
    var onAction: (GalaxieWidgetView.Action) -> Void = { _ in }
    var onLoadError: () -> Void = {}

    func makeUIView(context: Context) -> GalaxieWidgetView {
        let view = GalaxieWidgetView(baseURL: baseURL, key: key)
        view.show(widgetId: widgetId)
        return view
    }

    func updateUIView(_ view: GalaxieWidgetView, context: Context) {
        if view.widgetId != widgetId { view.show(widgetId: widgetId) }
        view.onHeightChange = onHeightChange
        view.onLoadError = onLoadError
        view.onAction = { action in
            // ações de navegação: aqui o app abriria a tela do jogo, o player ou o canal
            switch action.type {
            case "game_selected": print("abrir o jogo", action.data["event_id"] ?? "")
            case "video_selected": print("tocar o vídeo", action.data["url"] ?? "")
            default: break
            }
            onAction(action)
        }
    }
}
