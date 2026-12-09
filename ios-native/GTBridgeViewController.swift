import UIKit
import Capacitor

class GTBridgeViewController: CAPBridgeViewController {
    private func notifyKeyboardBridgeReady() {
        bridge?.webView?.evaluateJavaScript(
            "window.dispatchEvent(new Event('gtiSharedCommandsReady'))",
            completionHandler: nil
        )
    }

    override open func capacitorDidLoad() {
        super.capacitorDidLoad()
        bridge?.registerPluginInstance(SharedCommandsPlugin())
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) { [weak self] in
            self?.notifyKeyboardBridgeReady()
        }
    }

    override open func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.2) { [weak self] in
            self?.notifyKeyboardBridgeReady()
        }
    }
}
