import Foundation
import Capacitor

@objc(SharedCommandsPlugin)
public class SharedCommandsPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "SharedCommandsPlugin"
    public let jsName = "SharedCommands"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "save", returnType: CAPPluginReturnPromise)
    ]

    @objc func save(_ call: CAPPluginCall) {
        guard let json = call.getString("json") else {
            call.reject("Missing commands JSON")
            return
        }
        guard let defaults = UserDefaults(suiteName: "group.com.gtiphonextools.shared") else {
            call.reject("App Group is unavailable")
            return
        }
        defaults.set(json, forKey: "commands")
        call.resolve()
    }
}
