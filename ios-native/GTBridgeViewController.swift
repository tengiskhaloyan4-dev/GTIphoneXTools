import UIKit
import Capacitor

class GTBridgeViewController: CAPBridgeViewController {
    override open func capacitorDidLoad() {
        bridge?.registerPluginInstance(SharedCommandsPlugin())
    }
}
