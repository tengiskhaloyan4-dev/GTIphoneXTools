import Foundation
import Capacitor

@objc(SharedCommandsPlugin)
public class SharedCommandsPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "SharedCommandsPlugin"
    public let jsName = "SharedCommands"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "save", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "saveKeyboardSettings", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "saveTrackerReport", returnType: CAPPluginReturnPromise)
    ]

    @objc func saveTrackerReport(_ call: CAPPluginCall) {
        let json = call.getString("json") ?? "{}"
        guard let data = json.data(using: .utf8),
              let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
            call.reject("Invalid tracker report JSON")
            return
        }
        guard let defaults = UserDefaults(suiteName: "group.com.gtiphonextools.shared") else {
            call.reject("App Group is unavailable")
            return
        }
        defaults.set(object["id"] == nil ? "" : json, forKey: "trackerReport")
        defaults.synchronize()
        call.resolve(["saved": true, "hasReport": object["id"] != nil])
    }

    @objc func saveKeyboardSettings(_ call: CAPPluginCall) {
        let height = min(max(call.getInt("height") ?? 280, 220), 360)
        guard let defaults = UserDefaults(suiteName: "group.com.gtiphonextools.shared") else {
            call.reject("App Group is unavailable")
            return
        }
        defaults.set(height, forKey: "keyboardHeight")
        defaults.synchronize()
        call.resolve(["saved": true, "height": height])
    }

    @objc func save(_ call: CAPPluginCall) {
        guard let json = call.getString("json"),
              let data = json.data(using: .utf8),
              let object = try? JSONSerialization.jsonObject(with: data) as? [String: [[String: Any]]] else {
            call.reject("Invalid commands JSON")
            return
        }
        guard let defaults = UserDefaults(suiteName: "group.com.gtiphonextools.shared") else {
            call.reject("App Group is unavailable")
            return
        }
        defaults.set(json, forKey: "commands")
        let synchronized = defaults.synchronize()
        let count = object.values.reduce(0) { $0 + $1.count }
        call.resolve(["saved": synchronized, "count": count])
    }
}
