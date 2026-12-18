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
    // Keep changing OCR fragments out of the queue until the complete body stabilizes.
    private var reportStability: [String: (text: String, hits: Int, stableSince: TimeInterval, firstSeenAtMs: Double)] = [:]
    private var frameCount = 0
    private var lastVideoFrameAt: TimeInterval = 0
    private var assetWriter: AVAssetWriter?
    private var videoInput: AVAssetWriterInput?
    private var recordingURL: URL?
    private var recordingStartedAt: TimeInterval = 0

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
        // Tracker and Video modes are selected explicitly before the broadcast.
        defaults.set(Date().timeIntervalSince1970, forKey: "gtiBroadcastStartedAt")
        defaults.set(0, forKey: "gtiBroadcastFrameCount")
        defaults.set(0, forKey: "gtiBroadcastLastFrameAt")
        defaults.set(0, forKey: "gtiBroadcastLastVideoFrameAt")
        defaults.set("", forKey: "gtiBroadcastLatestOCRText")
        defaults.set("", forKey: "gtiBroadcastLastError")
        defaults.set(defaults.bool(forKey: "gtiVideoRecordingEnabled") ? "starting" : "waiting", forKey: "gtiRecordingStatus")
        defaults.set("", forKey: "gtiRecordingLastError")
        defaults.set(0.0, forKey: "gtiBroadcastLatestOCRConfidence")
        defaults.set([], forKey: "gtiBroadcastOCRHistory")
        let existingQueue = defaults.array(forKey: "gtiTrackerNativeQueue") as? [[String: Any]] ?? []
        let pendingQueue = existingQueue
            .filter {
                ($0["status"] as? String ?? "unanswered") == "unanswered" &&
                    ($0["skippedAt"] as? Double ?? 0) <= 0
            }
            .sorted {
                let leftSkipped = ($0["skippedAt"] as? Double) ?? 0
                let rightSkipped = ($1["skippedAt"] as? Double) ?? 0
                if (leftSkipped > 0) != (rightSkipped > 0) { return leftSkipped == 0 }
                return ($0["createdAt"] as? Double ?? 0) < ($1["createdAt"] as? Double ?? 0)
            }
        if let active = pendingQueue.first,
           let data = try? JSONSerialization.data(withJSONObject: active),
           let json = String(data: data, encoding: .utf8) {
            defaults.set(json, forKey: "gtiTrackerActiveReport")
            defaults.set(json, forKey: "trackerReport")
        } else {
            defaults.set("", forKey: "gtiTrackerActiveReport")
            defaults.set("", forKey: "trackerReport")
        }
        defaults.set(Date().timeIntervalSince1970, forKey: "gtiTrackerActiveReportUpdatedAt")
        defaults.synchronize()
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
        defaults.set("stopped", forKey: "gtiBroadcastStatus")
        defaults.set(false, forKey: "gtiTrackerEnabled")
        defaults.set(false, forKey: "gtiVideoRecordingEnabled")
        defaults.set(Date().timeIntervalSince1970, forKey: "gtiBroadcastStoppedAt")
        defaults.synchronize()
        finishVideoRecording(defaults: defaults)
    }


    private func prepareRecordingDirectory(defaults: UserDefaults) {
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
            defaults.set("starting", forKey: "gtiRecordingStatus")
            defaults.set("", forKey: "gtiRecordingLastError")
        } catch {
            recordRecordingError("Не удалось создать папку записей: \(error.localizedDescription)")
        }
    }

    private func appendRecordingSample(_ sampleBuffer: CMSampleBuffer, defaults: UserDefaults) {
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
                defaults.set("recording", forKey: "gtiRecordingStatus")
                defaults.synchronize()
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

    private func finishVideoRecording(defaults: UserDefaults) {
        guard let writer = assetWriter, let input = videoInput, let url = recordingURL else {
            if let url = recordingURL { try? FileManager.default.removeItem(at: url) }
            recordingURL = nil
            assetWriter = nil
            videoInput = nil
            defaults.set(false, forKey: "gtiVideoRecordingEnabled")
            if defaults.string(forKey: "gtiRecordingStatus") != "failed" {
                defaults.set("stopped", forKey: "gtiRecordingStatus")
            }
            defaults.synchronize()
            return
        }
        input.markAsFinished()
        let startedAt = recordingStartedAt
        writer.finishWriting { [weak self] in
            if writer.status == .completed,
               let values = try? url.resourceValues(forKeys: [.fileSizeKey]),
               let fileSize = values.fileSize,
               fileSize > 0 {
                var recordings = defaults.array(forKey: "gtiScreenRecordings") as? [[String: Any]] ?? []
                recordings.removeAll { ($0["fileName"] as? String) == url.lastPathComponent }
                recordings.append([
                    "fileName": url.lastPathComponent,
                    "createdAt": startedAt,
                    "duration": max(0, Date().timeIntervalSince1970 - startedAt),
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
            defaults.set(false, forKey: "gtiVideoRecordingEnabled")
            defaults.synchronize()
            self?.assetWriter = nil
            self?.videoInput = nil
            self?.recordingURL = nil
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
        if defaults.bool(forKey: "gtiVideoRecordingEnabled") {
            if recordingURL == nil { prepareRecordingDirectory(defaults: defaults) }
            appendRecordingSample(sampleBuffer, defaults: defaults)
        } else if recordingURL != nil || assetWriter != nil {
            finishVideoRecording(defaults: defaults)
        }

        // OCR and local video saving are independent switches.
        guard defaults.bool(forKey: "gtiTrackerEnabled") else { return }
        let now = Date().timeIntervalSince1970
        let frameReceivedAtMs = now * 1000
        let previousOCRAt = lastOCRAt
        guard now - lastOCRAt >= 0.30 else { return }
        lastOCRAt = now
        frameCount += 1
        guard let pixelBuffer = CMSampleBufferGetImageBuffer(sampleBuffer) else {
            recordError("Не удалось получить видеокадр.")
            return
        }
        let request = VNRecognizeTextRequest()
        request.recognitionLevel = .accurate
        request.recognitionLanguages = ["ru-RU", "en-US"]
        request.usesLanguageCorrection = false
        let ocrStartedAtMs = Date().timeIntervalSince1970 * 1000
        let ocrStartedUptime = ProcessInfo.processInfo.systemUptime
        do {
            let handler = VNImageRequestHandler(cvPixelBuffer: pixelBuffer, orientation: .up, options: [:])
            try handler.perform([request])
            let ocrCompletedAtMs = Date().timeIntervalSince1970 * 1000
            let ocrDurationMs = (ProcessInfo.processInfo.systemUptime - ocrStartedUptime) * 1000
            let observations = (request.results ?? []).sorted {
                $0.boundingBox.midY > $1.boundingBox.midY
            }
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
            detectReports(
                in: text,
                defaults: defaults,
                capturedAt: now,
                confidence: averageConfidence,
                lineConfidences: lineConfidences,
                stageTiming: [
                    "replayKitReceivedAtMs": frameReceivedAtMs,
                    "ocrSamplingIntervalMs": previousOCRAt > 0 ? (now - previousOCRAt) * 1000 : 0,
                    "ocrStartedAtMs": ocrStartedAtMs,
                    "ocrCompletedAtMs": ocrCompletedAtMs,
                    "ocrDurationMs": ocrDurationMs
                ]
            )
            if !text.isEmpty && text != lastRecognizedText {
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

    private func detectReports(
        in frameText: String,
        defaults: UserDefaults,
        capturedAt: TimeInterval,
        confidence: Double,
        lineConfidences: [Double],
        stageTiming: [String: Double]
    ) {
        guard defaults.bool(forKey: "gtiTrackerEnabled") else { return }
        let parserStartedAtMs = Date().timeIntervalSince1970 * 1000
        let parserStartedUptime = ProcessInfo.processInfo.systemUptime
        let sensitivity = defaults.string(forKey: "gtiTrackerSensitivity") ?? "high"
        let threshold: Double = sensitivity == "normal" ? 0.35 : (sensitivity == "maximum" ? 0.55 : 0.40)
        let rawLines = frameText.components(separatedBy: .newlines)
        let lineEntries: [(text: String, confidence: Double)] = rawLines.enumerated().compactMap { index, rawLine in
            let line = rawLine.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !line.isEmpty, index < lineConfidences.count else { return nil }
            return (line, lineConfidences[index])
        }
        let combined = lineEntries.map { $0.text }.joined(separator: " ")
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
            return
        }

        let legacyPattern = try? NSRegularExpression(
            pattern: "\\[\\s*🟢?\\s*вы не ответили на репорт\\s*\\]\\s*[:：-]\\s*\\[\\s*([\\p{L}\\p{N}_.-]{1,32})\\s*\\]\\s*\\[\\s*(\\d{1,12})\\s*\\]\\s*[:：;-]\\s*\\[(.+)\\]\\s*$",
            options: [.caseInsensitive]
        )
        let reportLinePattern = try? NSRegularExpression(
            pattern: "^\\s*([\\p{L}\\p{N}_.-]{1,32})\\s*\\[\\s*(\\d{1,12})\\s*\\]\\s*[:：;]\\s*(.+)\\s*$",
            options: [.caseInsensitive]
        )
        let headerOnlyPattern = try? NSRegularExpression(
            pattern: "^\\s*([\\p{L}\\p{N}_.-]{1,32})\\s*\\[\\s*(\\d{1,12})\\s*\\]\\s*[:：;]?\\s*$",
            options: [.caseInsensitive]
        )
        let isReportHeader: (String) -> Bool = { candidate in
            let candidateRange = NSRange(candidate.startIndex..<candidate.endIndex, in: candidate)
            return legacyPattern?.firstMatch(in: candidate, range: candidateRange) != nil ||
                reportLinePattern?.firstMatch(in: candidate, range: candidateRange) != nil ||
                headerOnlyPattern?.firstMatch(in: candidate, range: candidateRange) != nil
        }

        var parsedReports: [[String: Any]] = []
        var index = 0
        while index < lineEntries.count {
            let entry = lineEntries[index]
            index += 1
            let line = entry.text
            let range = NSRange(line.startIndex..<line.endIndex, in: line)
            let match = legacyPattern?.firstMatch(in: line, range: range)
                ?? reportLinePattern?.firstMatch(in: line, range: range)
            var nickname = ""
            var playerID = ""
            var body = ""
            if let match, entry.confidence >= 0.16,
               let nickRange = Range(match.range(at: 1), in: line),
               let idRange = Range(match.range(at: 2), in: line),
               let bodyRange = Range(match.range(at: 3), in: line) {
                nickname = String(line[nickRange])
                playerID = String(line[idRange])
                body = String(line[bodyRange]).trimmingCharacters(in: .whitespacesAndNewlines)
            } else if let header = headerOnlyPattern?.firstMatch(in: line, range: range),
                      index < lineEntries.count,
                      lineEntries[index].confidence >= max(0.35, threshold * 0.75) {
                let nextLine = lineEntries[index].text.trimmingCharacters(in: .whitespacesAndNewlines)
                let nextRange = NSRange(nextLine.startIndex..<nextLine.endIndex, in: nextLine)
                if !nextLine.isEmpty && headerOnlyPattern?.firstMatch(in: nextLine, range: nextRange) == nil,
                   let nickRange = Range(header.range(at: 1), in: line),
                   let idRange = Range(header.range(at: 2), in: line) {
                    nickname = String(line[nickRange])
                    playerID = String(line[idRange])
                    body = nextLine
                    index += 1
                }
            }
            if !body.isEmpty {
                var continuation: [String] = []
                while index < lineEntries.count, !isReportHeader(lineEntries[index].text) {
                    continuation.append(lineEntries[index].text)
                    index += 1
                }
                if !continuation.isEmpty {
                    body += "\n" + continuation.joined(separator: "\n")
                }
            }
            guard !nickname.isEmpty, let numericPlayerID = Int(playerID), numericPlayerID > 0,
                  !body.isEmpty else { continue }
            parsedReports.append([
                "nickname": nickname,
                "id": playerID,
                "text": body,
                "createdAt": capturedAt + Double(parsedReports.count) * 0.0001,
                "frameOrder": parsedReports.count,
                "confidence": entry.confidence,
                "timing": stageTiming
            ])
        }
        let parserCompletedAtMs = Date().timeIntervalSince1970 * 1000
        let parserDurationMs = (ProcessInfo.processInfo.systemUptime - parserStartedUptime) * 1000
        for index in parsedReports.indices {
            var timing = parsedReports[index]["timing"] as? [String: Double] ?? [:]
            timing["parserStartedAtMs"] = parserStartedAtMs
            timing["parserCompletedAtMs"] = parserCompletedAtMs
            timing["parserDurationMs"] = parserDurationMs
            parsedReports[index]["timing"] = timing
        }

        // Vision can expose a report line progressively (e.g. "пом" -> "помогите, нужна помощь").
        // Do not publish the first fragment. Wait until the same full body is stable across
        // multiple OCR frames and has not changed for at least 0.75 seconds.
        var candidateOccurrences: [String: Int] = [:]
        let stabilityKeys = parsedReports.map { report -> String in
            let identity = reportIdentity(id: report["id"] as? String ?? "", nickname: report["nickname"] as? String ?? "")
            let occurrence = candidateOccurrences[identity, default: 0]
            candidateOccurrences[identity] = occurrence + 1
            return "\(identity)|\(occurrence)"
        }
        let candidateKeys = Set(stabilityKeys)
        for key in Array(reportStability.keys) where !candidateKeys.contains(key) {
            if let candidate = reportStability[key], capturedAt - candidate.stableSince > 3.0 {
                reportStability.removeValue(forKey: key)
            }
        }
        var stableReports: [[String: Any]] = []
        for (reportIndex, report) in parsedReports.enumerated() {
            let id = report["id"] as? String ?? ""
            let nickname = report["nickname"] as? String ?? ""
            let body = (report["text"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            let key = stabilityKeys[reportIndex]
            if let previous = reportStability[key] {
                // OCR text may grow while Vision finishes reading the same line.
                // Keep the longest prefix-compatible version instead of resetting
                // the stability counter on every small OCR improvement.
                if body == previous.text || body.hasPrefix(previous.text) || previous.text.hasPrefix(body) {
                    let bestBody = body.count >= previous.text.count ? body : previous.text
                    let hits = previous.hits + 1
                    reportStability[key] = (bestBody, hits, previous.stableSince, previous.firstSeenAtMs)
                    if hits >= 3 && capturedAt - previous.stableSince >= 0.55 {
                        var stableReport = report
                        stableReport["text"] = bestBody
                        var timing = stableReport["timing"] as? [String: Double] ?? [:]
                        timing["firstSeenAtMs"] = previous.firstSeenAtMs
                        stableReport["timing"] = timing
                        stableReports.append(stableReport)
                    }
                } else {
                    reportStability[key] = (
                        body,
                        1,
                        capturedAt,
                        stageTiming["replayKitReceivedAtMs"] ?? capturedAt * 1000
                    )
                }
            } else {
                reportStability[key] = (
                    body,
                    1,
                    capturedAt,
                    stageTiming["replayKitReceivedAtMs"] ?? capturedAt * 1000
                )
            }
        }
        parsedReports = stableReports
        guard !parsedReports.isEmpty else { return }
        let now = Date().timeIntervalSince1970
        let handled = (defaults.array(forKey: "gtiTrackerHandledFingerprints") as? [[String: Any]] ?? [])
            .filter { now - ($0["timestamp"] as? Double ?? 0) < 30 * 24 * 60 * 60 }
        var queue = defaults.array(forKey: "gtiTrackerNativeQueue") as? [[String: Any]] ?? []
        var knownHashes = Set(queue.map {
            reportHash(
                id: $0["id"] as? String ?? "",
                nickname: $0["nickname"] as? String ?? "",
                text: $0["text"] as? String ?? ""
            )
        })
        var newReports: [[String: Any]] = []
        var performanceReports: [[String: Any]] = []
        var queueChanged = false
        for report in parsedReports {
            let id = report["id"] as? String ?? ""
            let nickname = report["nickname"] as? String ?? ""
            let body = report["text"] as? String ?? ""
            let hash = reportHash(id: id, nickname: nickname, text: body)
            let answeredPrefixMatch = queue.contains { item in
                guard (item["status"] as? String) == "answered",
                      reportIdentity(id: item["id"] as? String ?? "", nickname: item["nickname"] as? String ?? "") ==
                        reportIdentity(id: id, nickname: nickname) else {
                    return false
                }
                let previousBody = (item["text"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
                return body == previousBody || body.hasPrefix(previousBody) || previousBody.hasPrefix(body)
            }
            guard !answeredPrefixMatch else { continue }
            // If an earlier OCR frame slipped through with a shorter prefix,
            // upgrade that same player's queued report instead of creating a
            // second, truncated ticket.
            if let existingIndex = queue.firstIndex(where: { item in
                let oldText = (item["text"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
                return (item["status"] as? String ?? "unanswered") == "unanswered" &&
                    reportIdentity(id: item["id"] as? String ?? "", nickname: item["nickname"] as? String ?? "") ==
                        reportIdentity(id: id, nickname: nickname) &&
                    body.count > oldText.count && body.hasPrefix(oldText)
            }) {
                queue[existingIndex]["text"] = body
                queue[existingIndex]["confidence"] = report["confidence"]
                queue[existingIndex]["performanceID"] = queue[existingIndex]["performanceID"] as? String ?? UUID().uuidString
                var timing = queue[existingIndex]["timing"] as? [String: Double] ?? [:]
                timing.merge(report["timing"] as? [String: Double] ?? [:]) { _, new in new }
                queue[existingIndex]["timing"] = timing
                knownHashes.insert(hash)
                queueChanged = true
                performanceReports.append(queue[existingIndex])
                continue
            }
            guard !handled.contains(where: {
                ($0["hash"] as? String) == hash
            }), knownHashes.insert(hash).inserted else { continue }
            var item = report
            item["status"] = "unanswered"
            item["performanceID"] = UUID().uuidString
            queue.append(item)
            newReports.append(item)
            performanceReports.append(item)
            queueChanged = true
        }
        let queuedAtMs = Date().timeIntervalSince1970 * 1000
        for index in performanceReports.indices {
            var report = performanceReports[index]
            var timing = report["timing"] as? [String: Double] ?? [:]
            timing["queuedAtMs"] = queuedAtMs
            report["timing"] = timing
            performanceReports[index] = report
            if let performanceID = report["performanceID"] as? String,
               let queueIndex = queue.firstIndex(where: {
                   ($0["performanceID"] as? String) == performanceID
               }) {
                queue[queueIndex]["timing"] = timing
            }
        }

        if queueChanged {
            queue.sort {
                let leftSkipped = ($0["skippedAt"] as? Double) ?? 0
                let rightSkipped = ($1["skippedAt"] as? Double) ?? 0
                if (leftSkipped > 0) != (rightSkipped > 0) { return leftSkipped == 0 }
                return ($0["createdAt"] as? Double ?? 0) < ($1["createdAt"] as? Double ?? 0)
            }
            let activeQueue = queue.filter {
                ($0["status"] as? String ?? "unanswered") == "unanswered" &&
                    ($0["skippedAt"] as? Double ?? 0) <= 0
            }
            if let active = activeQueue.first,
               let data = try? JSONSerialization.data(withJSONObject: active),
               let json = String(data: data, encoding: .utf8) {
                defaults.set(json, forKey: "gtiTrackerActiveReport")
                defaults.set(json, forKey: "trackerReport")
            } else {
                defaults.set("", forKey: "gtiTrackerActiveReport")
                defaults.set("", forKey: "trackerReport")
            }
            defaults.set(capturedAt, forKey: "gtiTrackerActiveReportUpdatedAt")
            let appGroupWriteStartedAtMs = Date().timeIntervalSince1970 * 1000
            let appGroupWriteStartedUptime = ProcessInfo.processInfo.systemUptime
            defaults.set(queue, forKey: "gtiTrackerNativeQueue")
            // Bump the same App Group version used by commands and Level only
            // when a report is actually added or its OCR text is upgraded.
            defaults.set(UUID().uuidString, forKey: "trackerSyncVersion")
            defaults.synchronize()
            let appGroupCommittedAtMs = Date().timeIntervalSince1970 * 1000
            let appGroupWriteDurationMs = (ProcessInfo.processInfo.systemUptime - appGroupWriteStartedUptime) * 1000
            var performanceEvents = defaults.array(forKey: "gtiTrackerPerformanceEvents") as? [[String: Any]] ?? []
            for report in performanceReports {
                guard let performanceID = report["performanceID"] as? String else { continue }
                var timing = report["timing"] as? [String: Double] ?? [:]
                timing["appGroupWriteStartedAtMs"] = appGroupWriteStartedAtMs
                timing["appGroupCommittedAtMs"] = appGroupCommittedAtMs
                timing["appGroupWriteDurationMs"] = appGroupWriteDurationMs
                var event: [String: Any] = [
                    "performanceID": performanceID,
                    "id": report["id"] as? String ?? "",
                    "nickname": report["nickname"] as? String ?? "",
                    "createdAt": report["createdAt"] as? Double ?? capturedAt,
                    "timing": timing
                ]
                if let index = performanceEvents.firstIndex(where: {
                    ($0["performanceID"] as? String) == performanceID
                }) {
                    let old = performanceEvents[index]
                    var mergedTiming = old["timing"] as? [String: Double] ?? [:]
                    mergedTiming.merge(timing) { _, new in new }
                    event["timing"] = mergedTiming
                    performanceEvents[index] = event
                } else {
                    performanceEvents.append(event)
                }
            }
            defaults.set(Array(performanceEvents.suffix(20)), forKey: "gtiTrackerPerformanceEvents")
            defaults.synchronize()
        }

        guard defaults.bool(forKey: "gtiTrackerNotificationsEnabled") else { return }
        var recent = defaults.dictionary(forKey: "gtiTrackerNotifiedReports") as? [String: TimeInterval] ?? [:]
        recent = recent.filter { capturedAt - $0.value < 86_400 }
        for report in newReports {
            let id = report["id"] as? String ?? ""
            let nickname = report["nickname"] as? String ?? "Игрок"
            let body = report["text"] as? String ?? ""
            let fingerprint = "\(id)|\(body.lowercased().folding(options: [.diacriticInsensitive], locale: Locale(identifier: "ru_RU")))"
            guard recent[fingerprint] == nil else { continue }
            recent[fingerprint] = capturedAt
            let content = UNMutableNotificationContent()
            content.title = "Новый репорт · \(nickname) (\(id))"
            content.body = String(body.prefix(220))
            content.sound = defaults.bool(forKey: "gtiTrackerSoundEnabled") ? .default : nil
            let request = UNNotificationRequest(identifier: "gti-broadcast-\(UUID().uuidString)", content: content, trigger: nil)
            UNUserNotificationCenter.current().add(request) { error in
                if let error { defaults.set(error.localizedDescription, forKey: "gtiBroadcastLastError") }
            }
        }
        defaults.set(recent, forKey: "gtiTrackerNotifiedReports")
    }

    private func normalizeNickname(_ value: String) -> String {
        value.precomposedStringWithCompatibilityMapping
            .lowercased()
            .replacingOccurrences(of: "ё", with: "е")
            .trimmingCharacters(in: .whitespacesAndNewlines)
    }

    private func reportIdentity(id: String, nickname: String) -> String {
        "\(id.trimmingCharacters(in: .whitespacesAndNewlines))|\(normalizeNickname(nickname))"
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
        let source = "\(id.trimmingCharacters(in: .whitespacesAndNewlines))|\(normalizeNickname(nickname))|\(normalize(text))"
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
        defaults.set(false, forKey: "gtiVideoRecordingEnabled")
        defaults.set(message, forKey: "gtiBroadcastLastError")
        defaults.synchronize()
    }


}
