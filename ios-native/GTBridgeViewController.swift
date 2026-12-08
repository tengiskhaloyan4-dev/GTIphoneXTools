import UIKit
import Capacitor

class GTBridgeViewController: CAPBridgeViewController {
    override open func capacitorDidLoad() {
        super.capacitorDidLoad()
        bridge?.registerPluginInstance(SharedCommandsPlugin())
        DispatchQueue.main.async { [weak self] in
            self?.bridge?.webView?.evaluateJavaScript(
                "window.dispatchEvent(new Event('gtiSharedCommandsReady'))",
                completionHandler: nil
            )
        }
    }
}
