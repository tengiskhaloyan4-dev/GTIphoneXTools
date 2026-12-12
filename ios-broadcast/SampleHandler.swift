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
            let text = (request.results ?? [])
                .compactMap { $0.topCandidates(1).first?.string }
                .joined(separator: "\n")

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
        guard defaults.bool(forKey: "gtiTrackerEnabled"),
              defaults.bool(forKey: "gtiTrackerNotificationsEnabled") else { return }
        let customPatterns = defaults.stringArray(forKey: "gtiTrackerReportPatterns") ?? []
        let lines = frameText.components(separatedBy: .newlines).map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }.filter { !$0.isEmpty } + [frameText.components(separatedBy: .newlines).joined(separator: " ").trimmingCharacters(in: .whitespacesAndNewlines)]
        let regexes = [
            try? NSRegularExpression(pattern: "(?:приш(?:[её])?л[ао]?\\s+)?(?:новый\\s+)?репорт\\s+от\\s+игрока\\s+([A-Za-zА-Яа-яЁё0-9_]{2,24})\\s*\\(?\\s*(\\d{1,12})\\s*\\)?\\s*[:：-]\\s*(.+)", options: [.caseInsensitive]),
            try? NSRegularExpression(pattern: "репорт\\s*\\(?\\s*(\\d{1,12})\\s*\\)?\\s*[:：-]\\s*(.+)", options: [.caseInsensitive])
        ].compactMap { $0 }

        for line in lines {
            let lower = line.lowercased()
            let matchesCustom = customPatterns.contains { !$0.isEmpty && lower.contains($0.lowercased()) }
            var nickname = "Игрок"
            var playerID: String?
            var body = line
            for regex in regexes {
                let range = NSRange(line.startIndex..<line.endIndex, in: line)
                guard let match = regex.firstMatch(in: line, range: range) else { continue }
                if match.numberOfRanges == 4, let nickRange = Range(match.range(at: 1), in: line),
                   let idRange = Range(match.range(at: 2), in: line),
                   let bodyRange = Range(match.range(at: 3), in: line) {
                    nickname = String(line[nickRange])
                    playerID = String(line[idRange])
                    body = String(line[bodyRange]).trimmingCharacters(in: .whitespacesAndNewlines)
                } else if match.numberOfRanges >= 3, let idRange = Range(match.range(at: 1), in: line),
                          let bodyRange = Range(match.range(at: 2), in: line) {
                    playerID = String(line[idRange])
                    body = String(line[bodyRange]).trimmingCharacters(in: .whitespacesAndNewlines)
                }
                break
            }
            if playerID == nil, matchesCustom {
                let idRegex = try? NSRegularExpression(pattern: "(?:ID\\s*[:#]?\\s*|#|\\[|\\()?([0-9]{1,12})", options: [.caseInsensitive])
                if let match = idRegex?.firstMatch(in: line, range: NSRange(line.startIndex..<line.endIndex, in: line)),
                   let idRange = Range(match.range(at: 1), in: line) {
                    playerID = String(line[idRange])
                }
            }
            guard let id = playerID, !body.isEmpty else { continue }
            let fingerprint = "\(id)|\(body.lowercased().folding(options: [.diacriticInsensitive], locale: Locale(identifier: "ru_RU")))"
            var recent = defaults.dictionary(forKey: "gtiTrackerNotifiedReports") as? [String: TimeInterval] ?? [:]
            recent = recent.filter { capturedAt - $0.value < 86_400 }
            guard recent[fingerprint] == nil else { continue }
            recent[fingerprint] = capturedAt
            defaults.set(recent, forKey: "gtiTrackerNotifiedReports")

            let content = UNMutableNotificationContent()
            content.title = "Новый репорт · \(nickname) (\(id))"
            content.body = String(body.prefix(220))
            content.sound = .default
            let request = UNNotificationRequest(
                identifier: "gti-broadcast-\(UUID().uuidString)",
                content: content,
                trigger: nil
            )
            UNUserNotificationCenter.current().add(request) { error in
                if let error = error {
                    defaults.set(error.localizedDescription, forKey: "gtiBroadcastLastError")
                }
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
