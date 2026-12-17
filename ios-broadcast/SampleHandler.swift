import Foundation
import ReplayKit
import Vision
import CoreMedia
import CoreVideo
import AVFoundation
import UserNotifications

final class SampleHandler: RPBroadcastSampleHandler {
    private let baseAppGroup = "group.com.gtiphonextools.shared"
    private var lastOCRAt: TimeInterval = 0
    private var lastRecognizedText = ""
    private var frameCount = 0
    private var assetWriter: AVAssetWriter?
    private var videoInput: AVAssetWriterInput?
    private var recordingURL: URL?
    private var recordingStartedAt: TimeInterval = 0
    private var lastVideoFrameAt: TimeInterval = 0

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
        lastVideoFrameAt = 0
        guard let defaults = sharedDefaults() else { return }
        defaults.set("starting", forKey: "gtiBroadcastStatus")
        defaults.set("starting", forKey: "gtiRecordingStatus")
        defaults.set("", forKey: "gtiRecordingLastError")
        defaults.set(true, forKey: "gtiTrackerEnabled")
        defaults.set(Date().timeIntervalSince1970, forKey: "gtiBroadcastStartedAt")
        defaults.set(0, forKey: "gtiBroadcastFrameCount")
        defaults.set(0, forKey: "gtiBroadcastLastFrameAt")
        defaults.set(0, forKey: "gtiBroadcastLastVideoFrameAt")
        defaults.set("", forKey: "gtiBroadcastLatestOCRText")
        defaults.set("", forKey: "gtiBroadcastLastError")
        defaults.set(0.0, forKey: "gtiBroadcastLatestOCRConfidence")
        defaults.set([], forKey: "gtiBroadcastOCRHistory")
        defaults.set("", forKey: "gtiTrackerActiveReport")
        defaults.set(Date().timeIntervalSince1970, forKey: "gtiTrackerActiveReportUpdatedAt")
        defaults.synchronize()
        prepareRecordingDirectory()
    }

    override func broadcastPaused() {
        sharedDefaults()?.set("paused", forKey: "gtiBroadcastStatus")
        sharedDefaults()?.synchronize()
    }

    override func broadcastResumed() {
        sharedDefaults()?.set("broadcasting", forKey: "gtiBroadcastStatus")
        sharedDefaults()?.synchronize()
    }

    override func broadcastFinished() {
        guard let defaults = sharedDefaults() else { return }
        defaults.set("stopping", forKey: "gtiBroadcastStatus")
        defaults.set(false, forKey: "gtiTrackerEnabled")
        defaults.set(Date().timeIntervalSince1970, forKey: "gtiBroadcastStoppedAt")
        defaults.synchronize()
        finishRecording(defaults: defaults)
    }


    private func prepareRecordingDirectory() {
        guard let container = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: appGroupIdentifier) else {
            recordRecordingError("Не удалось открыть папку записей App Group.")
            return
        }
        let directory = container.appendingPathComponent("Recordings", isDirectory: true)
        do {
            try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
            let formatter = DateFormatter()
            formatter.locale = Locale(identifier: "en_US_POSIX")
            formatter.dateFormat = "yyyyMMdd-HHmmss"
            let filename = "GTI-\(formatter.string(from: Date()))-\(UUID().uuidString.prefix(8)).mp4"
            recordingURL = directory.appendingPathComponent(filename)
            recordingStartedAt = Date().timeIntervalSince1970
            assetWriter = nil
            videoInput = nil
        } catch {
            recordRecordingError("Не удалось создать папку записей: \(error.localizedDescription)")
        }
    }

    private func appendRecordingSample(_ sampleBuffer: CMSampleBuffer) {
        guard let url = recordingURL,
              let format = CMSampleBufferGetFormatDescription(sampleBuffer) else { return }
        let dimensions = CMVideoFormatDescriptionGetDimensions(format)

        if assetWriter == nil {
            do {
                let writer = try AVAssetWriter(outputURL: url, fileType: .mp4)
                let input = AVAssetWriterInput(
                    mediaType: .video,
                    outputSettings: [
                        AVVideoCodecKey: AVVideoCodecType.h264,
                        AVVideoWidthKey: Int(dimensions.width),
                        AVVideoHeightKey: Int(dimensions.height)
                    ],
                    sourceFormatHint: format
                )
                input.expectsMediaDataInRealTime = true
                guard writer.canAdd(input) else {
                    recordRecordingError("Не удалось подготовить видеокодек для записи.")
                    return
                }
                writer.add(input)
                guard writer.startWriting() else {
                    recordRecordingError("Не удалось начать запись видео: \(writer.error?.localizedDescription ?? "ошибка")")
                    return
                }
                writer.startSession(atSourceTime: CMSampleBufferGetPresentationTimeStamp(sampleBuffer))
                assetWriter = writer
                videoInput = input
                if let defaults = sharedDefaults() {
                    defaults.set("recording", forKey: "gtiRecordingStatus")
                    defaults.synchronize()
                }
            } catch {
                recordRecordingError("Ошибка создания видео: \(error.localizedDescription)")
                return
            }
        }

        guard let input = videoInput, let writer = assetWriter,
              writer.status == .writing, input.isReadyForMoreMediaData else { return }
        if !input.append(sampleBuffer) {
            recordRecordingError("Не удалось записать видеокадр: \(writer.error?.localizedDescription ?? "ошибка")")
        }
    }

    private func finishRecording(defaults: UserDefaults) {
        guard let writer = assetWriter, let input = videoInput, let url = recordingURL else {
            if let url = recordingURL { try? FileManager.default.removeItem(at: url) }
            defaults.set("failed", forKey: "gtiRecordingStatus")
            defaults.set("Запись не содержит видеокадров и не была сохранена.", forKey: "gtiRecordingLastError")
            defaults.set("stopped", forKey: "gtiBroadcastStatus")
            defaults.set(false, forKey: "gtiTrackerEnabled")
            defaults.synchronize()
            return
        }
        input.markAsFinished()
        writer.finishWriting { [weak self] in
            guard let self else { return }
            if writer.status == .completed,
               let values = try? url.resourceValues(forKeys: [.fileSizeKey]),
               let fileSize = values.fileSize,
               fileSize > 0 {
                var recordings = defaults.array(forKey: "gtiScreenRecordings") as? [[String: Any]] ?? []
                recordings.removeAll { ($0["fileName"] as? String) == url.lastPathComponent }
                recordings.append([
                    "fileName": url.lastPathComponent,
                    "createdAt": self.recordingStartedAt,
                    "duration": max(0, Date().timeIntervalSince1970 - self.recordingStartedAt),
                    "fileSize": fileSize
                ])
                defaults.set(recordings.sorted { ($0["createdAt"] as? Double ?? 0) > ($1["createdAt"] as? Double ?? 0) }, forKey: "gtiScreenRecordings")
                defaults.set("saved", forKey: "gtiRecordingStatus")
                defaults.set("", forKey: "gtiRecordingLastError")
            } else {
                let message = writer.error?.localizedDescription ?? "Видео не удалось завершить или файл пустой."
                defaults.set(message, forKey: "gtiRecordingLastError")
                defaults.set("failed", forKey: "gtiRecordingStatus")
                defaults.set(message, forKey: "gtiBroadcastLastError")
                try? FileManager.default.removeItem(at: url)
            }
            defaults.set("stopped", forKey: "gtiBroadcastStatus")
            defaults.set(false, forKey: "gtiTrackerEnabled")
            defaults.synchronize()
            self.assetWriter = nil
            self.videoInput = nil
            self.recordingURL = nil
        }
    }

    override func processSampleBuffer(_ sampleBuffer: CMSampleBuffer, with sampleBufferType: RPSampleBufferType) {
        guard sampleBufferType == .video else { return }
        guard let defaults = sharedDefaults() else { return }
        let videoNow = Date().timeIntervalSince1970
        if videoNow - lastVideoFrameAt >= 1 {
            defaults.set(videoNow, forKey: "gtiBroadcastLastVideoFrameAt")
            lastVideoFrameAt = videoNow
        }
        if defaults.string(forKey: "gtiBroadcastStatus") == "starting" {
            defaults.set("broadcasting", forKey: "gtiBroadcastStatus")
        }
        appendRecordingSample(sampleBuffer)
        // Video recording continues independently; OCR is controlled by the Tracker switch.
        guard defaults.bool(forKey: "gtiTrackerEnabled") else { return }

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
        // Preserve player nicknames and numeric IDs exactly; language correction
        // can rewrite usernames and IDs into ordinary words/numbers.
        request.usesLanguageCorrection = false

        do {
            let handler = VNImageRequestHandler(cvPixelBuffer: pixelBuffer, orientation: .up, options: [:])
            try handler.perform([request])
            let observations = request.results ?? []
            let candidates = observations.compactMap { $0.topCandidates(1).first }
            let text = candidates.map { $0.string }.joined(separator: "\n")
            let lineConfidences = candidates.map { Double($0.confidence) }
            let averageConfidence = lineConfidences.isEmpty ? 0.0 :
                lineConfidences.reduce(0.0, +) / Double(lineConfidences.count)

            defaults.set(frameCount, forKey: "gtiBroadcastFrameCount")
            defaults.set(now, forKey: "gtiBroadcastLastFrameAt")
            defaults.set(text, forKey: "gtiBroadcastLatestOCRText")
            defaults.set(averageConfidence, forKey: "gtiBroadcastLatestOCRConfidence")
            defaults.set("", forKey: "gtiBroadcastLastError")
            detectReports(in: text, defaults: defaults, capturedAt: now, confidence: averageConfidence, lineConfidences: lineConfidences)

            if !text.isEmpty && text != lastRecognizedText {
                // Keep only the latest OCR frame. Pending reports live in the
                // unanswered queue; completed report text is not retained as history.
                let latest = [[
                    "id": UUID().uuidString,
                    "capturedAt": now,
                    "confidence": averageConfidence,
                    "text": text
                ]] as [[String: Any]]
                defaults.set(latest, forKey: "gtiBroadcastOCRHistory")
                lastRecognizedText = text
            }
            defaults.synchronize()
        } catch {
            recordError("Ошибка распознавания: \(error.localizedDescription)")
        }
    }

    private func detectReports(in frameText: String, defaults: UserDefaults, capturedAt: TimeInterval, confidence: Double, lineConfidences: [Double]) {
        guard defaults.bool(forKey: "gtiTrackerEnabled") else { return }
        let sensitivity = defaults.string(forKey: "gtiTrackerSensitivity") ?? "high"
        // The previous 0.96/0.985 cutoffs were too strict for real game UI
        // captures and caused every report to be silently discarded.
        let threshold: Double = sensitivity == "normal" ? 0.62 : (sensitivity == "maximum" ? 0.86 : 0.74)
        let rawLines = frameText.components(separatedBy: .newlines)
        let lineEntries: [(text: String, confidence: Double)] = rawLines.enumerated().compactMap { index, rawLine in
            let line = rawLine.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !line.isEmpty, index < lineConfidences.count else { return nil }
            return (line, lineConfidences[index])
        }
        let lines = lineEntries.map { $0.text }
        let combined = lines.joined(separator: " ")
        let combinedConfidence = lineEntries.map { $0.confidence }.min() ?? confidence
        let noActiveReport = try? NSRegularExpression(
            pattern: "нет\\s+активн(?:ых|ый|ого)\\s+репорт",
            options: [.caseInsensitive]
        )
        if confidence >= threshold, let noActiveReport,
           noActiveReport.firstMatch(in: combined, range: NSRange(combined.startIndex..<combined.endIndex, in: combined)) != nil {
            defaults.set(capturedAt, forKey: "gtiTrackerNoActiveBannerAt")
            let queue = defaults.array(forKey: "gtiTrackerNativeQueue") as? [[String: Any]] ?? []
            if !queue.contains(where: { ($0["status"] as? String ?? "unanswered") == "unanswered" }) {
                defaults.set("", forKey: "gtiTrackerActiveReport")
                defaults.set("", forKey: "trackerReport")
            }
            defaults.set(capturedAt, forKey: "gtiTrackerActiveReportUpdatedAt")
            defaults.synchronize()
            return
        }

        let legacyPattern = try? NSRegularExpression(
            pattern: "\\[\\s*🟢?\\s*вы не ответили на репорт\\s*\\]\\s*[:：-]\\s*\\[\\s*([A-Za-zА-Яа-яЁё0-9_]{2,24})\\s*\\]\\s*\\[\\s*(\\d{1,12})\\s*\\]\\s*[:：-]\\s*\\[\\s*(.+?)\\s*\\]",
            options: [.caseInsensitive]
        )
        // Grand Mobile report-section OCR format: Nickname[ID] : report text.
        let reportLinePattern = try? NSRegularExpression(
            pattern: "^\\s*([A-Za-zА-Яа-яЁё0-9_]{2,24})\\s*\\[\\s*(\\d{1,12})\\s*\\]\\s*[:：]\\s*(.{1,500})\\s*$",
            options: [.caseInsensitive]
        )
        let headerOnlyPattern = try? NSRegularExpression(
            pattern: "^\\s*([A-Za-zА-Яа-яЁё0-9_]{2,24})\\s*\\[\\s*(\\d{1,12})\\s*\\]\\s*[:：]?\\s*$",
            options: [.caseInsensitive]
        )
        var parsedReport: [String: Any]?
        var parsedConfidence = 0.0
        for (index, entry) in lineEntries.enumerated() {
            guard entry.confidence >= threshold else { continue }
            let line = entry.text
            let range = NSRange(line.startIndex..<line.endIndex, in: line)
            let legacyMatch = legacyPattern?.firstMatch(in: line, range: range)
            let fullMatch = reportLinePattern?.firstMatch(in: line, range: range)
            let headerMatch = headerOnlyPattern?.firstMatch(in: line, range: range)
            let match = legacyMatch ?? fullMatch
            var nickname = ""
            var playerID = ""
            var body = ""
            if let match,
               let nickRange = Range(match.range(at: 1), in: line),
               let idRange = Range(match.range(at: 2), in: line),
               let bodyRange = Range(match.range(at: 3), in: line) {
                nickname = String(line[nickRange])
                playerID = String(line[idRange])
                body = String(line[bodyRange]).trimmingCharacters(in: .whitespacesAndNewlines)
            } else if let headerMatch,
                      index + 1 < lineEntries.count,
                      lineEntries[index + 1].confidence >= threshold {
                let nextLine = lineEntries[index + 1].text.trimmingCharacters(in: .whitespacesAndNewlines)
                if nextLine.count >= 1 && headerOnlyPattern?.firstMatch(in: nextLine, range: NSRange(nextLine.startIndex..<nextLine.endIndex, in: nextLine)) == nil {
                    if let nickRange = Range(headerMatch.range(at: 1), in: line),
                       let idRange = Range(headerMatch.range(at: 2), in: line) {
                        nickname = String(line[nickRange])
                        playerID = String(line[idRange])
                        body = nextLine
                    }
                }
            }
            guard !nickname.isEmpty, let numericPlayerID = Int(playerID), numericPlayerID > 0,
                  !body.isEmpty else { continue }
            parsedReport = ["nickname": nickname, "id": playerID, "text": body, "createdAt": capturedAt]
            parsedConfidence = entry.confidence
            break
        }


        guard let report = parsedReport,
              let playerID = report["id"] as? String,
              let body = report["text"] as? String,
              !playerID.isEmpty, !body.isEmpty else { return }

        let handledHash = reportHash(id: playerID, nickname: report["nickname"] as? String ?? "", text: body)
        let now = Date().timeIntervalSince1970
        var handled = defaults.array(forKey: "gtiTrackerHandledFingerprints") as? [[String: Any]] ?? []
        handled = handled.filter { now - ($0["timestamp"] as? Double ?? 0) < 7 * 24 * 60 * 60 }
        defaults.set(handled, forKey: "gtiTrackerHandledFingerprints")
        if handled.contains(where: { ($0["hash"] as? String) == handledHash }) { return }

        var queue = defaults.array(forKey: "gtiTrackerNativeQueue") as? [[String: Any]] ?? []
        let reportNickname = report["nickname"] as? String ?? ""
        let queueFingerprint = "\(playerID)|\(reportNickname.lowercased())|\(body.lowercased())"
        let alreadyQueued = queue.contains { item in
            let itemID = item["id"] as? String ?? ""
            let itemNickname = (item["nickname"] as? String ?? "").lowercased()
            let itemText = (item["text"] as? String ?? "").lowercased()
            let itemFingerprint = "\(itemID)|\(itemNickname)|\(itemText)"
            return itemFingerprint == queueFingerprint
        }
        if !alreadyQueued {
            var queuedReport = report
            queuedReport["confidence"] = parsedConfidence
            queuedReport["status"] = "unanswered"
            queue.append(queuedReport)
            defaults.set(queue, forKey: "gtiTrackerNativeQueue")
        }

        // Publish the oldest unanswered report to the keyboard. Queue order is
        // maintained by the app so skipped reports can remain pending behind others.
        let activeQueue = queue
            .filter { ($0["status"] as? String ?? "unanswered") == "unanswered" }
            .sorted {
                let leftSkipped = ($0["skippedAt"] as? Double) ?? 0
                let rightSkipped = ($1["skippedAt"] as? Double) ?? 0
                if (leftSkipped > 0) != (rightSkipped > 0) {
                    return leftSkipped == 0
                }
                return ($0["createdAt"] as? Double ?? 0) < ($1["createdAt"] as? Double ?? 0)
            }
        if let active = activeQueue.first,
           let data = try? JSONSerialization.data(withJSONObject: active),
           let json = String(data: data, encoding: .utf8) {
            defaults.set(json, forKey: "gtiTrackerActiveReport")
            defaults.set(json, forKey: "trackerReport")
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
        content.sound = defaults.bool(forKey: "gtiTrackerSoundEnabled") ? .default : nil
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


    private func reportHash(id: String, nickname: String, text: String) -> String {
        func normalize(_ value: String) -> String {
            let compatible = value.precomposedStringWithCompatibilityMapping
                .lowercased()
                .replacingOccurrences(of: "ё", with: "е")
            let pattern = "[^\\p{L}\\p{N}_]+"
            let cleaned = compatible.replacingOccurrences(of: pattern, with: " ", options: .regularExpression)
            return cleaned.split(whereSeparator: { $0.isWhitespace }).joined(separator: " ")
        }
        let source = "\(id.trimmingCharacters(in: .whitespacesAndNewlines))|\(normalize(nickname))|\(normalize(text))"
        var hash: UInt32 = 2166136261
        for byte in source.utf8 {
            hash ^= UInt32(byte)
            hash = hash &* 16777619
        }
        return String(format: "%08x", hash)
    }

    private func recordError(_ message: String) {
        guard let defaults = sharedDefaults() else { return }
        defaults.set(message, forKey: "gtiBroadcastLastError")
        defaults.synchronize()
    }

    private func recordRecordingError(_ message: String) {
        guard let defaults = sharedDefaults() else { return }
        defaults.set("failed", forKey: "gtiRecordingStatus")
        defaults.set(message, forKey: "gtiRecordingLastError")
        defaults.set(message, forKey: "gtiBroadcastLastError")
        defaults.synchronize()
    }
}
