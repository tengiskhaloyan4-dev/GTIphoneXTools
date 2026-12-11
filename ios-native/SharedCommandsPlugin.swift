import Foundation
import Capacitor

@objc(SharedCommandsPlugin)
public class SharedCommandsPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "SharedCommandsPlugin"
    public let jsName = "SharedCommands"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "save", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "saveKeyboardSettings", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "saveTrackerReport", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getSyncStatus", returnType: CAPPluginReturnPromise)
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
        let height = min(max(call.getInt("height") ?? 220, 210), 220)
        guard let defaults = UserDefaults(suiteName: "group.com.gtiphonextools.shared") else {
            call.reject("App Group is unavailable")
            return
        }
        let currentLevel = defaults.integer(forKey: "adminLevel")
        let requestedLevel = call.getInt("adminLevel") ?? (currentLevel == 0 ? 1 : currentLevel)
        let adminLevel = min(max(requestedLevel, 1), 5)
        defaults.set(height, forKey: "keyboardHeight")
        defaults.set(adminLevel, forKey: "adminLevel")
        defaults.set(UUID().uuidString, forKey: "syncVersion")
        defaults.synchronize()
        call.resolve(["saved": true, "height": height, "adminLevel": adminLevel])
    }

    @objc func getSyncStatus(_ call: CAPPluginCall) {
        let group = "group.com.gtiphonextools.shared"
        let containerAvailable = FileManager.default.containerURL(
            forSecurityApplicationGroupIdentifier: group
        ) != nil
        guard let defaults = UserDefaults(suiteName: group) else {
            call.resolve([
                "containerAvailable": false,
                "syncVersion": "",
                "keyboardAckVersion": "",
                "adminLevel": 0,
                "commandsCount": 0
            ])
            return
        }
        let raw = defaults.string(forKey: "commands") ?? ""
        let object = (try? JSONSerialization.jsonObject(with: Data(raw.utf8)))
            as? [String: [[String: Any]]] ?? [:]
        let count = object.values.reduce(0) { $0 + $1.count }
        call.resolve([
            "containerAvailable": containerAvailable,
            "syncVersion": defaults.string(forKey: "syncVersion") ?? "",
            "keyboardAckVersion": defaults.string(forKey: "keyboardAckVersion") ?? "",
            "keyboardLastReadAt": defaults.double(forKey: "keyboardLastReadAt"),
            "keyboardLastReadLevel": defaults.integer(forKey: "keyboardLastReadLevel"),
            "adminLevel": defaults.integer(forKey: "adminLevel"),
            "commandsCount": count
        ])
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
        defaults.set(UUID().uuidString, forKey: "syncVersion")
        _ = defaults.synchronize()

        // Verify the exact payload can be read back from the shared App Group.
        // This catches a failed shared-container write before the app reports success.
        guard defaults.string(forKey: "commands") == json else {
            call.reject("Commands were not confirmed in the shared App Group")
            return
        }

        let count = object.values.reduce(0) { $0 + $1.count }
        call.resolve(["saved": true, "verified": true, "count": count])
    }
}
