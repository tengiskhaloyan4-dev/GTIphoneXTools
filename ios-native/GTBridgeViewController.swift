import UIKit
import Capacitor

class GTBridgeViewController: CAPBridgeViewController {
    override func capacitorDidLoad() {
        bridge?.registerPluginInstance(SharedCommandsPlugin())
    }
}
