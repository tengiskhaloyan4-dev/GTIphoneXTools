import Foundation
import UIKit
import Capacitor
import UserNotifications
import CryptoKit

@objc(SharedCommandsPlugin)
public class SharedCommandsPlugin: CAPPlugin, CAPBridgedPlugin {
    // BariStore appends the Apple Team ID to each App Group it provisions.
    // The source IPA declares the base group; after signing the actual group is
    // group.com.gtiphonextools.shared.<TEAM_ID>.
    private var appGroupIdentifier: String {
        let base = "group.com.gtiphonextools.shared"
        let bundleID = Bundle.main.bundleIdentifier ?? ""
        let prefix = "com.gtiphonextools.app."
        let suffix = bundleID.hasPrefix(prefix)
            ? bundleID.dropFirst(prefix.count).split(separator: ".")
            : []
        guard let teamID = suffix.first(where: { component in
              component.count == 10 &&
              component == component.uppercased() &&
              component.allSatisfy({ $0.isLetter || $0.isNumber })
        }) else {
            return base
        }
        return "\(base).\(teamID)"
    }

    // Tracker uses the same App Group version/ack handshake as commands and Level.
    private func bumpTrackerSyncVersion(_ defaults: UserDefaults) {
        defaults.set(UUID().uuidString, forKey: "trackerSyncVersion")
        defaults.synchronize()
    }

    private func clearTrackerReportPayload(_ defaults: UserDefaults) {
        defaults.set("", forKey: "trackerReport")
        defaults.set("", forKey: "lastTrackerReport")
        defaults.set("", forKey: "gtiTrackerActiveReport")
        defaults.set([], forKey: "gtiTrackerNativeQueue")
        defaults.set(0.0, forKey: "gtiBroadcastLastFrameAt")
        defaults.set(Date().timeIntervalSince1970, forKey: "gtiTrackerActiveReportUpdatedAt")
    }

    public let identifier = "SharedCommandsPlugin"
    public let jsName = "SharedCommands"

    // UserDefaults(suiteName:) can create a defaults domain even when the
    // signed process is not entitled to the shared container. Always verify
    // the actual App Group container before treating the suite as shared.
    private func sharedDefaults() -> UserDefaults? {
        guard FileManager.default.containerURL(
            forSecurityApplicationGroupIdentifier: appGroupIdentifier
        ) != nil else {
            return nil
        }
        return UserDefaults(suiteName: appGroupIdentifier)
    }
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "save", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getKeyboardSetupStatus", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "openAppSettings", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "saveKeyboardSettings", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "saveTrackerReport", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "saveTrackerQueue", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "markTrackerReportHandled", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "clearTrackerReports", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "saveTrackerQuickReplies", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "showBroadcastPicker", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getBroadcastStatus", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "shareRecording", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "deleteRecording", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "requestTrackerNotifications", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "requestAppNotifications", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "notifyTrackerReport", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "saveTrackerPatterns", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "saveTrackerSensitivity", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "saveTrackerSoundEnabled", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setTrackerEnabled", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setVideoRecordingEnabled", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getSyncStatus", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "downloadUpdate", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "shareUpdate", returnType: CAPPluginReturnPromise)
    ]

    @objc func getKeyboardSetupStatus(_ call: CAPPluginCall) {
        guard let defaults = sharedDefaults() else {
            call.resolve(["keyboardSeen": false, "hasFullAccess": false, "lastSeenAt": 0.0])
            return
        }
        call.resolve([
            "keyboardSeen": defaults.bool(forKey: "gtiKeyboardWasLaunched"),
            "hasFullAccess": defaults.bool(forKey: "gtiKeyboardHasFullAccess"),
            "lastSeenAt": defaults.double(forKey: "gtiKeyboardLastSeenAt")
        ])
    }

    @objc func openAppSettings(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            guard let url = URL(string: UIApplication.openSettingsURLString) else {
                call.reject("Не удалось сформировать ссылку на настройки iPhone")
                return
            }
            UIApplication.shared.open(url, options: [:]) { opened in
                if opened { call.resolve(["opened": true]) }
                else { call.reject("iOS не смог открыть настройки приложения") }
            }
        }
    }

    @objc func saveTrackerReport(_ call: CAPPluginCall) {
        let json = call.getString("json") ?? "{}"
        guard let data = json.data(using: .utf8),
              let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
            call.reject("Invalid tracker report JSON")
            return
        }
        guard let defaults = sharedDefaults() else {
            call.reject("App Group is unavailable")
            return
        }
        defaults.set(object["id"] == nil ? "" : json, forKey: "trackerReport")
        bumpTrackerSyncVersion(defaults)
        call.resolve(["saved": true, "hasReport": object["id"] != nil])
    }

    @objc func saveTrackerQueue(_ call: CAPPluginCall) {
        let json = call.getString("json") ?? "[]"
        guard let data = json.data(using: .utf8),
              let queue = try? JSONSerialization.jsonObject(with: data) as? [[String: Any]] else {
            call.reject("Invalid tracker queue JSON")
            return
        }
        guard let defaults = sharedDefaults() else {
            call.reject("App Group is unavailable")
            return
        }
        defaults.set(queue, forKey: "gtiTrackerNativeQueue")
        bumpTrackerSyncVersion(defaults)
        let saved = defaults.array(forKey: "gtiTrackerNativeQueue") as? [[String: Any]] ?? []
        guard saved.count == queue.count else {
            call.reject("Tracker queue was not confirmed in the shared App Group")
            return
        }
        call.resolve(["saved": true, "count": saved.count])
    }

    @objc func clearTrackerReports(_ call: CAPPluginCall) {
        guard let defaults = sharedDefaults() else {
            call.reject("App Group is unavailable")
            return
        }
        clearTrackerReportPayload(defaults)
        if !defaults.bool(forKey: "gtiTrackerEnabled") {
            defaults.set(0.0, forKey: "trackerStartedAt")
        }
        bumpTrackerSyncVersion(defaults)
        call.resolve(["cleared": true])
    }

    @objc func markTrackerReportHandled(_ call: CAPPluginCall) {
        guard let fingerprint = call.getString("fingerprint"), !fingerprint.isEmpty,
              let defaults = sharedDefaults() else {
            call.reject("A report fingerprint and shared App Group are required")
            return
        }
        let now = Date().timeIntervalSince1970
        var queue = defaults.array(forKey: "gtiTrackerNativeQueue") as? [[String: Any]] ?? []
        var handled = defaults.array(forKey: "gtiTrackerHandledFingerprints") as? [[String: Any]] ?? []
        handled = handled.filter { now - ($0["timestamp"] as? Double ?? 0) < 30 * 24 * 60 * 60 }
        let wasAlreadyHandled = handled.contains(where: { ($0["hash"] as? String) == fingerprint })
        if !wasAlreadyHandled {
            let entry: [String: Any] = ["hash": fingerprint, "timestamp": now]
            // Store only the exact report fingerprint. Player identity is not a
            // permanent handled key: the same player may submit a new report later.
            handled.append(entry)
            let formatter = DateFormatter()
            formatter.locale = Locale(identifier: "en_US_POSIX")
            formatter.timeZone = TimeZone.current
            formatter.dateFormat = "yyyy-MM-dd"
            let today = formatter.string(from: Date())
            if defaults.string(forKey: "gtiTrackerAnsweredCountDate") != today {
                defaults.set(today, forKey: "gtiTrackerAnsweredCountDate")
                defaults.set(0, forKey: "gtiTrackerAnsweredCount")
            }
            defaults.set(defaults.integer(forKey: "gtiTrackerAnsweredCount") + 1, forKey: "gtiTrackerAnsweredCount")
        }
        defaults.set(Array(handled.suffix(300)), forKey: "gtiTrackerHandledFingerprints")
        for index in queue.indices {
            let item = queue[index]
            let hash = trackerReportHash(
                id: item["id"] as? String ?? "",
                nickname: item["nickname"] as? String ?? "",
                text: item["text"] as? String ?? ""
            )
            if hash == fingerprint {
                queue[index]["status"] = "answered"
                queue[index]["answeredAt"] = now
            }
        }
        defaults.set(queue, forKey: "gtiTrackerNativeQueue")
        let pending = queue.filter { ($0["status"] as? String ?? "unanswered") == "unanswered" }.sorted {
            let leftSkipped = ($0["skippedAt"] as? Double) ?? 0
            let rightSkipped = ($1["skippedAt"] as? Double) ?? 0
            if (leftSkipped > 0) != (rightSkipped > 0) { return leftSkipped == 0 }
            return ($0["createdAt"] as? Double ?? 0) < ($1["createdAt"] as? Double ?? 0)
        }
        if let next = pending.first, let data = try? JSONSerialization.data(withJSONObject: next), let json = String(data: data, encoding: .utf8) {
            defaults.set(json, forKey: "gtiTrackerActiveReport")
            defaults.set(json, forKey: "trackerReport")
        } else {
            defaults.set("", forKey: "gtiTrackerActiveReport")
            defaults.set("", forKey: "trackerReport")
        }
        defaults.set(now, forKey: "gtiTrackerActiveReportUpdatedAt")
        bumpTrackerSyncVersion(defaults)
        call.resolve(["saved": true, "updatedQueue": true])
    }


    private func trackerReportIdentity(id: String, nickname: String) -> String {
        func normalize(_ value: String) -> String {
            let compatible = value.precomposedStringWithCompatibilityMapping.lowercased(with: Locale(identifier: "ru_RU")).replacingOccurrences(of: "ё", with: "е")
            let cleaned = compatible.replacingOccurrences(of: "[^\\p{L}\\p{N}_]+", with: " ", options: .regularExpression)
            return cleaned.split(whereSeparator: { $0.isWhitespace }).joined(separator: " ")
        }
        return "\(id.trimmingCharacters(in: .whitespacesAndNewlines))|\(normalize(nickname))"
    }

    private func trackerReportHash(id: String, nickname: String, text: String) -> String {
        func normalize(_ value: String) -> String {
            let compatible = value.precomposedStringWithCompatibilityMapping.lowercased(with: Locale(identifier: "ru_RU")).replacingOccurrences(of: "ё", with: "е")
            let cleaned = compatible.replacingOccurrences(of: "[^\\p{L}\\p{N}_]+", with: " ", options: .regularExpression)
            return cleaned.split(whereSeparator: { $0.isWhitespace }).joined(separator: " ")
        }
        let source = "\(id.trimmingCharacters(in: .whitespacesAndNewlines))|\(normalize(nickname))|\(normalize(text))"
        var hash: UInt32 = 2166136261
        for byte in source.utf8 { hash ^= UInt32(byte); hash = hash &* 16777619 }
        return String(format: "%08x", hash)
    }
    @objc func saveTrackerQuickReplies(_ call: CAPPluginCall) {
        let json = call.getString("json") ?? "[]"
        guard let data = json.data(using: .utf8),
              let items = try? JSONSerialization.jsonObject(with: data) as? [[String: Any]] else {
            call.reject("Invalid quick replies JSON")
            return
        }
        guard let defaults = sharedDefaults() else {
            call.reject("App Group is unavailable")
            return
        }
        defaults.set(items, forKey: "gtiTrackerQuickReplies")
        defaults.synchronize()
        let saved = defaults.array(forKey: "gtiTrackerQuickReplies") as? [[String: Any]] ?? []
        guard saved.count == items.count else {
            call.reject("Quick replies were not confirmed in the shared App Group")
            return
        }
        call.resolve(["saved": true, "count": saved.count])
    }


    @objc func showBroadcastPicker(_ call: CAPPluginCall) {
        sharedDefaults()?.set(false, forKey: "gtiBroadcastStartRequested")
        sharedDefaults()?.synchronize()
        DispatchQueue.main.async { [weak self] in
            guard let presenter = self?.bridge?.viewController else {
                call.reject("Не удалось открыть окно трансляции экрана")
                return
            }
            let picker = GTBroadcastPickerViewController()
            picker.modalPresentationStyle = .pageSheet
            presenter.present(picker, animated: true) {
                call.resolve(["presented": true])
            }
        }
    }

    @objc func getBroadcastStatus(_ call: CAPPluginCall) {
        guard let defaults = sharedDefaults() else {
            call.resolve([
                "available": false,
                "status": "unavailable",
                "frameCount": 0,
                "lastFrameAt": 0,
                "latestOCRText": "",
                "latestOCRConfidence": 0,
                "lastError": "",
                "trackerEnabled": false,
                "events": []
            ])
            return
        }
        let events = defaults.array(forKey: "gtiBroadcastOCRHistory") as? [[String: Any]] ?? []
        let storedStatus = defaults.string(forKey: "gtiBroadcastStatus") ?? "waiting"
        let lastVideoFrameAt = defaults.double(forKey: "gtiBroadcastLastVideoFrameAt")
        let lastFrameAt = defaults.double(forKey: "gtiBroadcastLastFrameAt")
        let now = Date().timeIntervalSince1970
        let recordingRequestedAt = defaults.double(forKey: "gtiRecordingStartRequestedAt")
        if defaults.bool(forKey: "gtiVideoRecordingEnabled"),
           recordingRequestedAt > 0,
           now - recordingRequestedAt >= 45 {
            let message = "Трансляция не запущена. Запусти GT Screen Tracker и подтверди системный запрос iOS; REC остановлен."
            defaults.set(false, forKey: "gtiVideoRecordingEnabled")
            defaults.set(0.0, forKey: "gtiRecordingStartRequestedAt")
            defaults.set("failed", forKey: "gtiRecordingStatus")
            defaults.set(message, forKey: "gtiRecordingLastError")
            defaults.synchronize()
        }
        let videoHeartbeatFresh = lastVideoFrameAt > 0 && now - lastVideoFrameAt < 8
        let trackerHeartbeatFresh = lastFrameAt > 0 && now - lastFrameAt < 8
        let trackerHeartbeatRequired = defaults.bool(forKey: "gtiTrackerEnabled")
        let liveHeartbeatFresh = trackerHeartbeatRequired ? trackerHeartbeatFresh : (defaults.bool(forKey: "gtiVideoRecordingEnabled") && videoHeartbeatFresh)
        let effectiveStatus = storedStatus == "broadcasting" && !liveHeartbeatFresh ? "stale" : storedStatus
        call.resolve([
            "available": true,
            "status": effectiveStatus,
            "frameCount": defaults.integer(forKey: "gtiBroadcastFrameCount"),
            "lastFrameAt": lastFrameAt,
            "trackerHeartbeatFresh": trackerHeartbeatFresh,
            "lastVideoFrameAt": lastVideoFrameAt,
            "latestOCRText": defaults.string(forKey: "gtiBroadcastLatestOCRText") ?? "",
            "latestOCRConfidence": defaults.double(forKey: "gtiBroadcastLatestOCRConfidence"),
            "lastError": defaults.string(forKey: "gtiBroadcastLastError") ?? "",
            "trackerEnabled": defaults.bool(forKey: "gtiTrackerEnabled") && effectiveStatus == "broadcasting",
            "videoRecordingEnabled": defaults.bool(forKey: "gtiVideoRecordingEnabled"),
            "recordingStatus": defaults.string(forKey: "gtiRecordingStatus") ?? "waiting",
            "recordingLastError": defaults.string(forKey: "gtiRecordingLastError") ?? "",
            "recordings": defaults.array(forKey: "gtiScreenRecordings") as? [[String: Any]] ?? [],
            "startRequested": defaults.bool(forKey: "gtiBroadcastStartRequested"),
            "events": events,
            "queue": defaults.array(forKey: "gtiTrackerNativeQueue") as? [[String: Any]] ?? [],
            "colorDiagnostics": defaults.array(forKey: "gtiTrackerColorDiagnostics") as? [String] ?? []
        ])
    }

    // In-app update: download the IPA natively (WKWebView fetch is blocked by CORS on
    // GitHub release redirects), verify SHA-256, keep the file for the share sheet.
    private var updateFileURL: URL { FileManager.default.temporaryDirectory.appendingPathComponent("GTIphoneXTools-update.ipa") }

    @objc func downloadUpdate(_ call: CAPPluginCall) {
        guard let urlString = call.getString("url"), let url = URL(string: urlString), url.scheme == "https",
              let expected = call.getString("sha256")?.lowercased(), expected.count == 64 else {
            call.reject("Некорректные данные обновления")
            return
        }
        let target = updateFileURL
        URLSession.shared.downloadTask(with: url) { location, response, error in
            if let error = error { call.reject("Загрузка не удалась: \(error.localizedDescription)"); return }
            if let http = response as? HTTPURLResponse, http.statusCode != 200 { call.reject("Сервер ответил \(http.statusCode)"); return }
            guard let location = location, let handle = try? FileHandle(forReadingFrom: location) else { call.reject("Файл не получен"); return }
            var hasher = SHA256()
            var size = 0
            while autoreleasepool(invoking: {
                let chunk = handle.readData(ofLength: 1 << 20)
                if chunk.isEmpty { return false }
                hasher.update(data: chunk); size += chunk.count
                return true
            }) {}
            try? handle.close()
            let actual = hasher.finalize().map { String(format: "%02x", $0) }.joined()
            guard actual == expected else { call.reject("SHA-256 не совпадает — файл не передан"); return }
            try? FileManager.default.removeItem(at: target)
            do { try FileManager.default.moveItem(at: location, to: target) } catch { call.reject("Не удалось сохранить файл"); return }
            call.resolve(["verified": true, "size": size])
        }.resume()
    }

    @objc func shareUpdate(_ call: CAPPluginCall) {
        let fileURL = updateFileURL
        guard FileManager.default.fileExists(atPath: fileURL.path) else { call.reject("Проверенный файл не найден"); return }
        DispatchQueue.main.async { [weak self] in
            guard let presenter = self?.bridge?.viewController else { call.reject("Не удалось открыть меню"); return }
            let activity = UIActivityViewController(activityItems: [fileURL], applicationActivities: nil)
            if let popover = activity.popoverPresentationController {
                popover.sourceView = presenter.view
                popover.sourceRect = CGRect(x: presenter.view.bounds.midX, y: presenter.view.bounds.midY, width: 1, height: 1)
            }
            presenter.present(activity, animated: true) { call.resolve(["presented": true]) }
        }
    }

    @objc func shareRecording(_ call: CAPPluginCall) {
        guard let fileName = call.getString("fileName"), !fileName.isEmpty,
              fileName == URL(fileURLWithPath: fileName).lastPathComponent,
              let container = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: appGroupIdentifier) else {
            call.reject("Некорректное имя или недоступна папка записей")
            return
        }
        let fileURL = container.appendingPathComponent("Recordings", isDirectory: true).appendingPathComponent(fileName)
        guard FileManager.default.fileExists(atPath: fileURL.path) else {
            call.reject("Запись не найдена")
            return
        }
        DispatchQueue.main.async { [weak self] in
            guard let presenter = self?.bridge?.viewController else {
                call.reject("Не удалось открыть меню сохранения")
                return
            }
            let activity = UIActivityViewController(activityItems: [fileURL], applicationActivities: nil)
            if let popover = activity.popoverPresentationController {
                popover.sourceView = presenter.view
                popover.sourceRect = CGRect(x: presenter.view.bounds.midX, y: presenter.view.bounds.midY, width: 1, height: 1)
            }
            presenter.present(activity, animated: true) { call.resolve(["presented": true]) }
        }
    }

    @objc func deleteRecording(_ call: CAPPluginCall) {
        guard let fileName = call.getString("fileName"), !fileName.isEmpty,
              fileName == URL(fileURLWithPath: fileName).lastPathComponent,
              let container = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: appGroupIdentifier),
              let defaults = sharedDefaults() else {
            call.reject("Некорректная запись или недоступна папка")
            return
        }
        let fileURL = container.appendingPathComponent("Recordings", isDirectory: true).appendingPathComponent(fileName)
        do {
            if FileManager.default.fileExists(atPath: fileURL.path) {
                try FileManager.default.removeItem(at: fileURL)
            }
            var recordings = defaults.array(forKey: "gtiScreenRecordings") as? [[String: Any]] ?? []
            recordings.removeAll { ($0["fileName"] as? String) == fileName }
            defaults.set(recordings, forKey: "gtiScreenRecordings")
            defaults.synchronize()
            call.resolve(["deleted": true, "count": recordings.count])
        } catch {
            call.reject("Не удалось удалить запись: \(error.localizedDescription)")
        }
    }

    @objc func requestTrackerNotifications(_ call: CAPPluginCall) {
        UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound, .badge]) { [weak self] granted, error in
            DispatchQueue.main.async {
                if let error = error {
                    call.reject("Не удалось запросить разрешение на уведомления: \(error.localizedDescription)")
                    return
                }
                if let defaults = self?.sharedDefaults() {
                    defaults.set(granted, forKey: "gtiTrackerNotificationsEnabled")
                    defaults.synchronize()
                }
                call.resolve(["authorized": granted])
            }
        }
    }

    @objc func requestAppNotifications(_ call: CAPPluginCall) {
        UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound, .badge]) { granted, error in
            DispatchQueue.main.async {
                if let error = error {
                    call.reject("Не удалось запросить разрешение на уведомления: \(error.localizedDescription)")
                    return
                }
                call.resolve(["authorized": granted])
            }
        }
    }

    @objc func setTrackerEnabled(_ call: CAPPluginCall) {
        guard let defaults = sharedDefaults() else {
            call.reject("App Group is unavailable")
            return
        }
        let enabled = call.getBool("enabled") ?? false
        let wasEnabled = defaults.bool(forKey: "gtiTrackerEnabled")
        // Repeated requests for the current state must be idempotent. Previously
        // every "enabled: true" call reset the idle timer and erased the live queue.
        if wasEnabled == enabled {
            call.resolve(["saved": true, "enabled": enabled, "trackerStartedAt": defaults.double(forKey: "trackerStartedAt"), "unchanged": true])
            return
        }
        // Quiesce OCR before changing state, but preserve unanswered reports
        // and the active report payload across pause, stop, and relaunch.
        defaults.set(false, forKey: "gtiTrackerEnabled")
        defaults.set(enabled ? Date().timeIntervalSince1970 : 0.0, forKey: "trackerStartedAt")
        if enabled {
            defaults.set(0.0, forKey: "gtiTrackerLastReportAt")
        }
        defaults.set(enabled, forKey: "gtiTrackerEnabled")
        // Handled fingerprints and daily answer statistics are deliberately preserved.
        bumpTrackerSyncVersion(defaults)
        call.resolve(["saved": true, "enabled": enabled, "trackerStartedAt": defaults.double(forKey: "trackerStartedAt")])
    }

    @objc func setVideoRecordingEnabled(_ call: CAPPluginCall) {
        guard let defaults = sharedDefaults() else {
            call.reject("App Group is unavailable")
            return
        }
        let enabled = call.getBool("enabled") ?? false
        defaults.set(enabled, forKey: "gtiVideoRecordingEnabled")
        defaults.set(enabled ? "starting" : "stopping", forKey: "gtiRecordingStatus")
        defaults.synchronize()
        call.resolve(["saved": true, "enabled": enabled])
    }

    @objc func saveTrackerPatterns(_ call: CAPPluginCall) {
        guard let defaults = sharedDefaults() else {
            call.reject("App Group is unavailable")
            return
        }
        let patterns = call.getArray("patterns", String.self) ?? []
        defaults.set(patterns, forKey: "gtiTrackerReportPatterns")
        defaults.synchronize()
        call.resolve(["saved": true, "count": patterns.count])
    }

    @objc func saveTrackerSensitivity(_ call: CAPPluginCall) {
        guard let defaults = sharedDefaults() else {
            call.reject("App Group is unavailable")
            return
        }
        let requested = call.getString("sensitivity") ?? "high"
        let allowed = ["normal", "high", "maximum"]
        guard allowed.contains(requested) else {
            call.reject("Invalid tracker sensitivity")
            return
        }
        defaults.set(requested, forKey: "gtiTrackerSensitivity")
        defaults.synchronize()
        call.resolve(["saved": true, "sensitivity": requested])
    }

    @objc func saveTrackerSoundEnabled(_ call: CAPPluginCall) {
        guard let defaults = sharedDefaults() else {
            call.reject("App Group is unavailable")
            return
        }
        let enabled = call.getBool("enabled") ?? true
        defaults.set(enabled, forKey: "gtiTrackerSoundEnabled")
        defaults.synchronize()
        call.resolve(["saved": true, "enabled": enabled])
    }

    @objc func notifyTrackerReport(_ call: CAPPluginCall) {
        let center = UNUserNotificationCenter.current()
        center.getNotificationSettings { settings in
            guard settings.authorizationStatus == .authorized || settings.authorizationStatus == .provisional else {
                call.resolve(["scheduled": false, "reason": "notifications_not_authorized"])
                return
            }
            let nickname = call.getString("nickname") ?? "Игрок"
            let playerID = call.getString("id") ?? "?"
            let reportText = call.getString("text") ?? "Новый репорт"
            let content = UNMutableNotificationContent()
            content.title = "Новый репорт · \(nickname) (\(playerID))"
            content.body = String(reportText.prefix(180))
            content.sound = .default
            let request = UNNotificationRequest(
                identifier: "gti-report-\(playerID)-\(UUID().uuidString)",
                content: content,
                trigger: nil
            )
            center.add(request) { error in
                if let error = error {
                    call.reject("Не удалось создать уведомление: \(error.localizedDescription)")
                } else {
                    call.resolve(["scheduled": true])
                }
            }
        }
    }

    @objc func saveKeyboardSettings(_ call: CAPPluginCall) {
        let height = min(max(call.getInt("height") ?? 225, 150), 300)
        guard let defaults = sharedDefaults() else {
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
        let containerAvailable = FileManager.default.containerURL(
            forSecurityApplicationGroupIdentifier: appGroupIdentifier
        ) != nil
        guard let defaults = sharedDefaults() else {
            call.resolve([
                "bundleIdentifier": Bundle.main.bundleIdentifier ?? "",
                "appGroupIdentifier": appGroupIdentifier,
                "containerAvailable": containerAvailable,
                "userDefaultsAvailable": false,
                "commandsValid": false,
                "syncVersion": "",
                "keyboardAckVersion": "",
                "keyboardBundleIdentifier": "",
                "keyboardAppGroupIdentifier": "",
                "keyboardContainerAvailable": false,
                "keyboardLastReadStatus": "",
                "keyboardCommandsCount": 0,
                "keyboardBuildLastStage": "",
                "keyboardBuildDiagnosticAt": 0,
                "keyboardBuildDiagnosticTrail": [],
                "adminLevel": 0,
                "commandsCount": 0
            ])
            return
        }
        let raw = defaults.string(forKey: "commands") ?? ""
        let parsed = try? JSONSerialization.jsonObject(with: Data(raw.utf8))
        let object = parsed as? [String: [[String: Any]]] ?? [:]
        let count = object.values.reduce(0) { $0 + $1.count }
        call.resolve([
            "bundleIdentifier": Bundle.main.bundleIdentifier ?? "",
            "appGroupIdentifier": appGroupIdentifier,
            "containerAvailable": containerAvailable,
            "userDefaultsAvailable": true,
            "commandsValid": parsed is [String: [[String: Any]]],
            "syncVersion": defaults.string(forKey: "syncVersion") ?? "",
            "keyboardAckVersion": defaults.string(forKey: "keyboardAckVersion") ?? "",
            "keyboardLastReadAt": defaults.double(forKey: "keyboardLastReadAt"),
            "keyboardLastReadLevel": defaults.integer(forKey: "keyboardLastReadLevel"),
            "keyboardBundleIdentifier": defaults.string(forKey: "keyboardBundleIdentifier") ?? "",
            "keyboardAppGroupIdentifier": defaults.string(forKey: "keyboardAppGroupIdentifier") ?? "",
            "keyboardContainerAvailable": defaults.bool(forKey: "keyboardContainerAvailable"),
            "keyboardLastReadStatus": defaults.string(forKey: "keyboardLastReadStatus") ?? "",
            "keyboardCommandsCount": defaults.integer(forKey: "keyboardCommandsCount"),
            "keyboardBuildLastStage": defaults.string(forKey: "keyboardBuildLastStage") ?? "",
            "keyboardBuildDiagnosticAt": defaults.double(forKey: "keyboardBuildDiagnosticAt"),
            "keyboardBuildDiagnosticTrail": defaults.array(forKey: "keyboardBuildDiagnosticTrail") as? [String] ?? [],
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
        guard let defaults = sharedDefaults() else {
            call.reject("App Group is unavailable")
            return
        }
        let currentVersion = defaults.string(forKey: "syncVersion") ?? ""
        if defaults.string(forKey: "commands") != json || currentVersion.isEmpty {
            defaults.set(json, forKey: "commands")
            defaults.set(UUID().uuidString, forKey: "syncVersion")
        }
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
