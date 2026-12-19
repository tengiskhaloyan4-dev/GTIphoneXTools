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
        let reportJSON = object["id"] == nil ? "" : json
        if defaults.string(forKey: "trackerReport") != reportJSON {
            defaults.set(reportJSON, forKey: "trackerReport")
            bumpTrackerSyncVersion(defaults)
        }
        guard defaults.string(forKey: "trackerReport") == reportJSON else {
            call.reject("Tracker report was not confirmed in the shared App Group")
            return
        }
        call.resolve(["saved": true, "verified": true, "hasReport": object["id"] != nil])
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
        let existing = defaults.array(forKey: "gtiTrackerNativeQueue") as? [[String: Any]] ?? []
        var merged = existing
        for item in queue {
            let id = item["id"] as? String ?? ""
            let nickname = item["nickname"] as? String ?? ""
            let text = item["text"] as? String ?? ""
            guard let index = merged.firstIndex(where: { existingItem in
                let sameIdentity = trackerReportIdentity(
                    id: existingItem["id"] as? String ?? "",
                    nickname: existingItem["nickname"] as? String ?? ""
                ) == trackerReportIdentity(id: id, nickname: nickname)
                let existingText = existingItem["text"] as? String ?? ""
                return sameIdentity && trackerReportBodiesMatch(existingText, text)
            }) else {
                merged.append(item)
                continue
            }
            let old = merged[index]
            var combined = old
            if text.count > (old["text"] as? String ?? "").count {
                for (key, value) in item { combined[key] = value }
            }
            if old["status"] as? String == "answered" || item["status"] as? String == "answered" {
                combined["status"] = "answered"
                combined["answeredAt"] = old["answeredAt"] ?? item["answeredAt"] ?? Date().timeIntervalSince1970
            }
            let skippedAt = max(old["skippedAt"] as? Double ?? 0, item["skippedAt"] as? Double ?? 0)
            if skippedAt > 0 { combined["skippedAt"] = skippedAt }
            merged[index] = combined
        }
        if !NSDictionary(dictionary: ["queue": existing]).isEqual(to: ["queue": merged]) {
            defaults.set(merged, forKey: "gtiTrackerNativeQueue")
            bumpTrackerSyncVersion(defaults)
        }
        let saved = defaults.array(forKey: "gtiTrackerNativeQueue") as? [[String: Any]] ?? []
        guard saved.count == merged.count,
              NSDictionary(dictionary: ["queue": saved]).isEqual(to: ["queue": merged]) else {
            call.reject("Tracker queue was not confirmed in the shared App Group")
            return
        }
        call.resolve(["saved": true, "verified": true, "count": saved.count])
    }

    @objc func clearTrackerReports(_ call: CAPPluginCall) {
        guard let defaults = sharedDefaults() else {
            call.reject("App Group is unavailable")
            return
        }
        defaults.set([], forKey: "gtiTrackerNativeQueue")
        defaults.set("", forKey: "gtiTrackerActiveReport")
        defaults.set("", forKey: "trackerReport")
        defaults.set(Date().timeIntervalSince1970, forKey: "gtiTrackerActiveReportUpdatedAt")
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
        var handled = defaults.array(forKey: "gtiTrackerHandledFingerprints") as? [[String: Any]] ?? []
        handled = handled.filter { now - ($0["timestamp"] as? Double ?? 0) < 30 * 24 * 60 * 60 }
        var queue = defaults.array(forKey: "gtiTrackerNativeQueue") as? [[String: Any]] ?? []
        let matchingReport = queue.first(where: {
            trackerReportHash(
                id: $0["id"] as? String ?? "",
                nickname: $0["nickname"] as? String ?? "",
                text: $0["text"] as? String ?? ""
            ) == fingerprint
        })
        let report = matchingReport ?? (defaults.string(forKey: "trackerReport")?.data(using: .utf8)
            .flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] })
        let identity = report.map {
            trackerReportIdentity(id: $0["id"] as? String ?? "", nickname: $0["nickname"] as? String ?? "")
        } ?? ""
        let reportText = report?["text"] as? String ?? ""
        let wasAlreadyHandled = handled.contains(where: { ($0["hash"] as? String) == fingerprint }) ||
            queue.contains(where: { item in
                identity == trackerReportIdentity(
                    id: item["id"] as? String ?? "",
                    nickname: item["nickname"] as? String ?? ""
                ) &&
                (item["status"] as? String) == "answered" &&
                trackerReportBodiesMatch(item["text"] as? String ?? "", reportText)
            })
        if !wasAlreadyHandled {
            var entry: [String: Any] = ["hash": fingerprint, "timestamp": now]
            if !identity.isEmpty { entry["identity"] = identity }
            if let text = report?["text"] as? String { entry["text"] = text }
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
            if (!identity.isEmpty &&
                trackerReportIdentity(id: item["id"] as? String ?? "", nickname: item["nickname"] as? String ?? "") == identity &&
                trackerReportBodiesMatch(item["text"] as? String ?? "", reportText)) ||
                hash == fingerprint {
                queue[index]["status"] = "answered"
                queue[index]["answeredAt"] = now
            }
        }
        defaults.set(queue, forKey: "gtiTrackerNativeQueue")
        let pending = queue.filter {
            ($0["status"] as? String ?? "unanswered") == "unanswered" &&
                ($0["skippedAt"] as? Double ?? 0) <= 0
        }.sorted { ($0["createdAt"] as? Double ?? 0) < ($1["createdAt"] as? Double ?? 0) }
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


    private func trackerReportHash(id: String, nickname: String, text: String) -> String {
        func normalize(_ value: String) -> String {
            let compatible = value.precomposedStringWithCompatibilityMapping.lowercased().replacingOccurrences(of: "ё", with: "е")
            let cleaned = compatible.replacingOccurrences(of: "[^\\p{L}\\p{N}_]+", with: " ", options: .regularExpression)
            return cleaned.split(whereSeparator: { $0.isWhitespace }).joined(separator: " ")
        }
        let normalizedNickname = nickname.precomposedStringWithCompatibilityMapping
            .lowercased()
            .replacingOccurrences(of: "ё", with: "е")
            .trimmingCharacters(in: .whitespacesAndNewlines)
        let source = "\(id.trimmingCharacters(in: .whitespacesAndNewlines))|\(normalizedNickname)|\(normalize(text))"
        var hash: UInt32 = 2166136261
        for byte in source.utf8 { hash ^= UInt32(byte); hash = hash &* 16777619 }
        return String(format: "%08x", hash)
    }

    private func trackerReportIdentity(id: String, nickname: String) -> String {
        let normalizedNickname = nickname.precomposedStringWithCompatibilityMapping
            .lowercased()
            .replacingOccurrences(of: "ё", with: "е")
            .trimmingCharacters(in: .whitespacesAndNewlines)
        return "\(id.trimmingCharacters(in: .whitespacesAndNewlines))|\(normalizedNickname)"
    }

    private func trackerReportBodiesMatch(_ left: String, _ right: String) -> Bool {
        left == right || left.hasPrefix(right) || right.hasPrefix(left)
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
                "trackerSyncVersion": "",
                "keyboardTrackerAckVersion": "",
                "keyboardTrackerLastReadAt": 0,
                "keyboardTrackerLastReadReportID": "",
                "performanceEvents": [],
                "events": []
            ])
            return
        }
        let events = defaults.array(forKey: "gtiBroadcastOCRHistory") as? [[String: Any]] ?? []
        let storedStatus = defaults.string(forKey: "gtiBroadcastStatus") ?? "waiting"
        let lastVideoFrameAt = defaults.double(forKey: "gtiBroadcastLastVideoFrameAt")
        let frameIsFresh = lastVideoFrameAt > 0 && Date().timeIntervalSince1970 - lastVideoFrameAt < 8
        let effectiveStatus = storedStatus == "broadcasting" && !frameIsFresh ? "stale" : storedStatus
        call.resolve([
            "available": true,
            "status": effectiveStatus,
            "frameCount": defaults.integer(forKey: "gtiBroadcastFrameCount"),
            "lastFrameAt": defaults.double(forKey: "gtiBroadcastLastFrameAt"),
            "lastVideoFrameAt": lastVideoFrameAt,
            "latestOCRText": defaults.string(forKey: "gtiBroadcastLatestOCRText") ?? "",
            "latestOCRConfidence": defaults.double(forKey: "gtiBroadcastLatestOCRConfidence"),
            "lastError": defaults.string(forKey: "gtiBroadcastLastError") ?? "",
            "trackerEnabled": defaults.bool(forKey: "gtiTrackerEnabled") && effectiveStatus == "broadcasting",
            "trackerSyncVersion": defaults.string(forKey: "trackerSyncVersion") ?? "",
            "keyboardTrackerAckVersion": defaults.string(forKey: "keyboardTrackerAckVersion") ?? "",
            "keyboardTrackerLastReadAt": defaults.double(forKey: "keyboardTrackerLastReadAt"),
            "keyboardTrackerLastReadReportID": defaults.string(forKey: "keyboardTrackerLastReadReportID") ?? "",
            "performanceEvents": defaults.array(forKey: "gtiTrackerPerformanceEvents") as? [[String: Any]] ?? [],
            "videoRecordingEnabled": defaults.bool(forKey: "gtiVideoRecordingEnabled"),
            "recordingStatus": defaults.string(forKey: "gtiRecordingStatus") ?? "waiting",
            "recordingLastError": defaults.string(forKey: "gtiRecordingLastError") ?? "",
            "recordings": defaults.array(forKey: "gtiScreenRecordings") as? [[String: Any]] ?? [],
            "startRequested": defaults.bool(forKey: "gtiBroadcastStartRequested"),
            "events": events,
            "queue": defaults.array(forKey: "gtiTrackerNativeQueue") as? [[String: Any]] ?? []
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
        defaults.set(enabled, forKey: "gtiTrackerEnabled")
        defaults.synchronize()
        call.resolve(["saved": true, "enabled": enabled])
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
        let height = min(max(call.getInt("height") ?? 225, 210), 225)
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
                "trackerSyncVersion": "",
                "keyboardTrackerAckVersion": "",
                "keyboardTrackerLastReadAt": 0,
                "keyboardTrackerLastReadReportID": "",
                "keyboardBundleIdentifier": "",
                "keyboardAppGroupIdentifier": "",
                "keyboardContainerAvailable": false,
                "keyboardLastReadStatus": "",
                "keyboardCommandsCount": 0,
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
            "trackerSyncVersion": defaults.string(forKey: "trackerSyncVersion") ?? "",
            "keyboardTrackerAckVersion": defaults.string(forKey: "keyboardTrackerAckVersion") ?? "",
            "keyboardTrackerLastReadAt": defaults.double(forKey: "keyboardTrackerLastReadAt"),
            "keyboardTrackerLastReadReportID": defaults.string(forKey: "keyboardTrackerLastReadReportID") ?? "",
            "keyboardLastReadAt": defaults.double(forKey: "keyboardLastReadAt"),
            "keyboardLastReadLevel": defaults.integer(forKey: "keyboardLastReadLevel"),
            "keyboardBundleIdentifier": defaults.string(forKey: "keyboardBundleIdentifier") ?? "",
            "keyboardAppGroupIdentifier": defaults.string(forKey: "keyboardAppGroupIdentifier") ?? "",
            "keyboardContainerAvailable": defaults.bool(forKey: "keyboardContainerAvailable"),
            "keyboardLastReadStatus": defaults.string(forKey: "keyboardLastReadStatus") ?? "",
            "keyboardCommandsCount": defaults.integer(forKey: "keyboardCommandsCount"),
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
