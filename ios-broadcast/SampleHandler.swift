import Foundation
import ReplayKit
import Vision
import CoreMedia
import CoreVideo
import UserNotifications

final class SampleHandler: RPBroadcastSampleHandler {
    private let baseAppGroup = "group.com.gtiphonextools.shared"
    private var lastOCRAt: TimeInterval = 0
    private var lastRecognizedText = ""
    private var frameCount = 0

    // Resolve the same Team-ID-suffixed App Group used by the containing app.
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

    private func sharedDefaults() -> UserDefaults? {
        guard FileManager.default.containerURL(
            forSecurityApplicationGroupIdentifier: appGroupIdentifier
        ) != nil else {
            return nil
        }
        return UserDefaults(suiteName: appGroupIdentifier)
    }

    override func broadcastStarted(withSetupInfo setupInfo: [String : NSObject]?) {
        lastOCRAt = 0
        lastRecognizedText = ""
        frameCount = 0
        guard let defaults = sharedDefaults() else { return }
        defaults.set("broadcasting", forKey: "gtiBroadcastStatus")
        defaults.set(Date().timeIntervalSince1970, forKey: "gtiBroadcastStartedAt")
        defaults.set(0, forKey: "gtiBroadcastFrameCount")
        defaults.set(0, forKey: "gtiBroadcastLastFrameAt")
        defaults.set("", forKey: "gtiBroadcastLatestOCRText")
        defaults.set("", forKey: "gtiBroadcastLastError")
        defaults.set([], forKey: "gtiBroadcastOCRHistory")
        defaults.set("", forKey: "gtiTrackerActiveReport")
        defaults.set(Date().timeIntervalSince1970, forKey: "gtiTrackerActiveReportUpdatedAt")
        defaults.synchronize()
    }

    override func broadcastPaused() {
        sharedDefaults()?.set("paused", forKey: "gtiBroadcastStatus")
    }

    override func broadcastResumed() {
        sharedDefaults()?.set("broadcasting", forKey: "gtiBroadcastStatus")
    }

    override func broadcastFinished() {
        guard let defaults = sharedDefaults() else { return }
        defaults.set("stopped", forKey: "gtiBroadcastStatus")
        defaults.set(Date().timeIntervalSince1970, forKey: "gtiBroadcastStoppedAt")
        defaults.synchronize()
    }

    override func processSampleBuffer(_ sampleBuffer: CMSampleBuffer, with sampleBufferType: RPSampleBufferType) {
        guard sampleBufferType == .video else { return }

        let now = Date().timeIntervalSince1970
        // OCR at most once every 0.8 seconds to limit CPU and battery use.
        guard now - lastOCRAt >= 0.8 else { return }
        lastOCRAt = now
        frameCount += 1

        guard let pixelBuffer = CMSampleBufferGetImageBuffer(sampleBuffer) else {
            recordError("Не удалось получить видеокадр.")
            return
        }

        let request = VNRecognizeTextRequest()
        request.recognitionLevel = .accurate
        request.recognitionLanguages = ["ru-RU", "en-US"]
        request.usesLanguageCorrection = true

        do {
            let handler = VNImageRequestHandler(cvPixelBuffer: pixelBuffer, orientation: .up, options: [:])
            try handler.perform([request])
            let observations = request.results ?? []
            let candidates = observations.compactMap { $0.topCandidates(1).first }
            let text = candidates.map { $0.string }.joined(separator: "\n")
            let averageConfidence = candidates.isEmpty ? 0.0 :
                candidates.map { Double($0.confidence) }.reduce(0.0, +) / Double(candidates.count)

            guard let defaults = sharedDefaults() else {
                recordError("Нет доступа к общей папке приложения (App Group).")
                return
            }

            defaults.set("broadcasting", forKey: "gtiBroadcastStatus")
            defaults.set(frameCount, forKey: "gtiBroadcastFrameCount")
            defaults.set(now, forKey: "gtiBroadcastLastFrameAt")
            defaults.set(text, forKey: "gtiBroadcastLatestOCRText")
            defaults.set("", forKey: "gtiBroadcastLastError")
            detectReports(in: text, defaults: defaults, capturedAt: now)

            if !text.isEmpty && text != lastRecognizedText {
                var history = defaults.array(forKey: "gtiBroadcastOCRHistory") as? [[String: Any]] ?? []
                history.append([
                    "id": UUID().uuidString,
                    "capturedAt": now,
                    "confidence": averageConfidence,
                    "text": text
                ])
                if history.count > 120 {
                    history = Array(history.suffix(120))
                }
                defaults.set(history, forKey: "gtiBroadcastOCRHistory")
                lastRecognizedText = text
            }
            defaults.synchronize()
        } catch {
            recordError("Ошибка распознавания: \(error.localizedDescription)")
        }
    }

    private func detectReports(in frameText: String, defaults: UserDefaults, capturedAt: TimeInterval) {
        guard defaults.bool(forKey: "gtiTrackerEnabled") else { return }

        let lines = frameText.components(separatedBy: .newlines)
            .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
            .filter { !$0.isEmpty }
        let combined = lines.joined(separator: " ")
        let noActiveReport = try? NSRegularExpression(
            pattern: "нет\\s+активн(?:ых|ый|ого)\\s+репорт",
            options: [.caseInsensitive]
        )
        if let noActiveReport,
           noActiveReport.firstMatch(in: combined, range: NSRange(combined.startIndex..<combined.endIndex, in: combined)) != nil {
            defaults.set("", forKey: "gtiTrackerActiveReport")
            defaults.set(capturedAt, forKey: "gtiTrackerActiveReportUpdatedAt")
            defaults.synchronize()
            return
        }

        let bracketedPattern = try? NSRegularExpression(
            pattern: "\\[\\s*🟢?\\s*вы не ответили на репорт\\s*\\]\\s*[:：-]\\s*\\[\\s*([A-Za-zА-Яа-яЁё0-9_]{2,24})\\s*\\]\\s*\\[\\s*(\\d{1,12})\\s*\\]\\s*[:：-]\\s*\\[\\s*(.+?)\\s*\\]",
            options: [.caseInsensitive]
        )
        let namedPatterns = [
            try? NSRegularExpression(pattern: "(?:приш(?:[её])?л[ао]?\\s+)?(?:новый\\s+)?репорт\\s+от\\s+игрока\\s+([A-Za-zА-Яа-яЁё0-9_]{2,24})\\s*\\(?\\s*(\\d{1,12})\\s*\\)?\\s*[:：-]\\s*(.+)", options: [.caseInsensitive]),
            try? NSRegularExpression(pattern: "(?:новый\\s+)?репорт\\s+от\\s+([A-Za-zА-Яа-яЁё0-9_]{2,24})\\s*\\[(\\d{1,12})\\]\\s*[:：-]\\s*(.+)", options: [.caseInsensitive])
        ].compactMap { $0 }
        let idPatterns = [
            try? NSRegularExpression(pattern: "репорт\\s*\\(?\\s*(\\d{1,12})\\s*\\)?\\s*[:：-]\\s*(.+)", options: [.caseInsensitive])
        ].compactMap { $0 }

        var parsedReport: [String: Any]?
        for line in lines + (combined.isEmpty ? [] : [combined]) {
            let range = NSRange(line.startIndex..<line.endIndex, in: line)
            if let regex = bracketedPattern,
               let match = regex.firstMatch(in: line, range: range),
               let nickRange = Range(match.range(at: 1), in: line),
               let idRange = Range(match.range(at: 2), in: line),
               let bodyRange = Range(match.range(at: 3), in: line) {
                let nickname = String(line[nickRange])
                let playerID = String(line[idRange])
                let body = String(line[bodyRange]).trimmingCharacters(in: .whitespacesAndNewlines)
                if !body.isEmpty {
                    parsedReport = ["nickname": nickname, "id": playerID, "text": body, "createdAt": capturedAt]
                    break
                }
            }

            for regex in namedPatterns {
                guard let match = regex.firstMatch(in: line, range: range),
                      let nickRange = Range(match.range(at: 1), in: line),
                      let idRange = Range(match.range(at: 2), in: line),
                      let bodyRange = Range(match.range(at: 3), in: line) else { continue }
                let body = String(line[bodyRange]).trimmingCharacters(in: .whitespacesAndNewlines)
                if !body.isEmpty {
                    parsedReport = [
                        "nickname": String(line[nickRange]),
                        "id": String(line[idRange]),
                        "text": body.trimmingCharacters(in: CharacterSet(charactersIn: "[] ")),
                        "createdAt": capturedAt
                    ]
                    break
                }
            }
            if parsedReport != nil { break }

            for regex in idPatterns {
                guard let match = regex.firstMatch(in: line, range: range),
                      let idRange = Range(match.range(at: 1), in: line),
                      let bodyRange = Range(match.range(at: 2), in: line) else { continue }
                let body = String(line[bodyRange]).trimmingCharacters(in: .whitespacesAndNewlines)
                if !body.isEmpty {
                    parsedReport = [
                        "nickname": "Игрок",
                        "id": String(line[idRange]),
                        "text": body,
                        "createdAt": capturedAt
                    ]
                    break
                }
            }
            if parsedReport != nil { break }
        }

        if parsedReport == nil {
            let customPatterns = defaults.stringArray(forKey: "gtiTrackerReportPatterns") ?? []
            if let matchedLine = lines.first(where: { line in
                let lower = line.lowercased()
                return customPatterns.contains { !$0.isEmpty && lower.contains($0.lowercased()) }
            }) {
                let idRegex = try? NSRegularExpression(pattern: "(?:ID\\s*[:#]?\\s*|#|\\[|\\()?([0-9]{1,12})", options: [.caseInsensitive])
                if let idRegex,
                   let match = idRegex.firstMatch(in: matchedLine, range: NSRange(matchedLine.startIndex..<matchedLine.endIndex, in: matchedLine)),
                   let idRange = Range(match.range(at: 1), in: matchedLine) {
                    let body = matchedLine
                        .replacingOccurrences(of: customPatterns.first(where: { matchedLine.lowercased().contains($0.lowercased()) }) ?? "", with: "", options: [.caseInsensitive])
                        .trimmingCharacters(in: .whitespacesAndNewlines)
                    parsedReport = ["nickname": "Игрок", "id": String(matchedLine[idRange]), "text": body.isEmpty ? matchedLine : body, "createdAt": capturedAt]
                }
            }
        }

        guard let report = parsedReport,
              let playerID = report["id"] as? String,
              let body = report["text"] as? String,
              !playerID.isEmpty, !body.isEmpty else { return }

        let existingRaw = defaults.string(forKey: "gtiTrackerActiveReport") ?? ""
        let existingData = existingRaw.data(using: .utf8)
        let existing = existingData.flatMap {
            try? JSONSerialization.jsonObject(with: $0) as? [String: Any]
        }
        let sameActiveReport =
            (existing?["id"] as? String) == playerID &&
            (existing?["nickname"] as? String ?? "Игрок") == (report["nickname"] as? String ?? "Игрок") &&
            (existing?["text"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
                == body.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()

        // Avoid rewriting an unchanged report every OCR frame. The keyboard
        // watches this value and should rebuild only when the report changes.
        if !sameActiveReport,
           let data = try? JSONSerialization.data(withJSONObject: report),
           let json = String(data: data, encoding: .utf8) {
            defaults.set(json, forKey: "gtiTrackerActiveReport")
            defaults.set(capturedAt, forKey: "gtiTrackerActiveReportUpdatedAt")
            defaults.synchronize()
        }

        // Notifications are optional. Report detection and keyboard sync above
        // continue to work even when the user has not granted notification access.
        guard defaults.bool(forKey: "gtiTrackerNotificationsEnabled") else { return }
        let fingerprint = "\(playerID)|\(body.lowercased().folding(options: [.diacriticInsensitive], locale: Locale(identifier: "ru_RU")))"
        var recent = defaults.dictionary(forKey: "gtiTrackerNotifiedReports") as? [String: TimeInterval] ?? [:]
        recent = recent.filter { capturedAt - $0.value < 86_400 }
        guard recent[fingerprint] == nil else { return }
        recent[fingerprint] = capturedAt
        defaults.set(recent, forKey: "gtiTrackerNotifiedReports")

        let content = UNMutableNotificationContent()
        let nickname = report["nickname"] as? String ?? "Игрок"
        content.title = "Новый репорт · \(nickname) (\(playerID))"
        content.body = String(body.prefix(220))
        content.sound = .default
        let request = UNNotificationRequest(
            identifier: "gti-broadcast-\(UUID().uuidString)",
            content: content,
            trigger: nil
        )
        UNUserNotificationCenter.current().add(request) { error in
            if let error {
                defaults.set(error.localizedDescription, forKey: "gtiBroadcastLastError")
            }
        }
    }

    private func recordError(_ message: String) {
        guard let defaults = sharedDefaults() else { return }
        defaults.set("error", forKey: "gtiBroadcastStatus")
        defaults.set(message, forKey: "gtiBroadcastLastError")
        defaults.synchronize()
    }
}
