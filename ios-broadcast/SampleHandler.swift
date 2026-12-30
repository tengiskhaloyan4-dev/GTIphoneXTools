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
    private let reportStateQueue = DispatchQueue(label: "com.gtiphonextools.tracker-stability")
    private var reportStability: [String: (text: String, hits: Int, stableSince: TimeInterval, report: [String: Any])] = [:]
    private var reportStabilityTimers: [String: DispatchWorkItem] = [:]
    private var adminActionBaselineReady = false
    private var adminActionSeen = Set<String>()
    private var frameCount = 0
    private var lastVideoFrameAt: TimeInterval = 0
    private var assetWriter: AVAssetWriter?
    private var videoInput: AVAssetWriterInput?
    private var recordingURL: URL?
    private var recordingStartedAt: TimeInterval = 0
    private var recordingFinishing = false
    // Keep the completion signal available when ReplayKit calls finish twice
    // (REC was stopped, then the broadcast itself ended before the writer callback).
    private var recordingFinishSemaphore: DispatchSemaphore?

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

    private func clearTrackerReportPayload(_ defaults: UserDefaults) {
        defaults.set("", forKey: "trackerReport")
        defaults.set("", forKey: "lastTrackerReport")
        defaults.set("", forKey: "gtiTrackerActiveReport")
        defaults.set([], forKey: "gtiTrackerNativeQueue")
        defaults.set(0.0, forKey: "gtiBroadcastLastFrameAt")
        defaults.set(Date().timeIntervalSince1970, forKey: "gtiTrackerActiveReportUpdatedAt")
    }

    override func broadcastStarted(withSetupInfo setupInfo: [String : NSObject]?) {
        lastOCRAt = 0
        lastRecognizedText = ""
        reportStateQueue.sync {
            reportStabilityTimers.values.forEach { $0.cancel() }
            reportStabilityTimers.removeAll()
            reportStability.removeAll(keepingCapacity: true)
        }
        // Admin forms and their dedupe fingerprints live in the App Group.
        // Reopening/restarting the broadcast must not erase a form being reviewed
        // or make the same visible OCR line appear as a brand-new form.
        frameCount = 0
        lastVideoFrameAt = 0
        recordingFinishing = false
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
        adminActionSeen = Set(defaults.array(forKey: "gtiAdminActionSeenFingerprints") as? [String] ?? [])
        adminActionBaselineReady = defaults.bool(forKey: "gtiAdminActionBaselineReady")
        defaults.set(UUID().uuidString, forKey: "gtiAdminActionsVersion")
        // Pending reports survive a broadcast restart; the oldest unanswered
        // report is restored as the active App Group payload below.
        let existingQueue = defaults.array(forKey: "gtiTrackerNativeQueue") as? [[String: Any]] ?? []
        let pendingQueue = existingQueue
            .filter { ($0["status"] as? String ?? "unanswered") == "unanswered" }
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
        guard let defaults = sharedDefaults() else { return }
        defaults.set("paused", forKey: "gtiBroadcastStatus")
        if defaults.double(forKey: "gtiRecordingStartRequestedAt") > 0 {
            defaults.set(Date().timeIntervalSince1970, forKey: "gtiRecordingStartRequestedAt")
        }
        // A previous frame must not count as a live heartbeat after resume.
        defaults.set(0.0, forKey: "gtiBroadcastLastFrameAt")
        defaults.synchronize()
    }

    override func broadcastResumed() {
        guard let defaults = sharedDefaults() else { return }
        defaults.set("broadcasting", forKey: "gtiBroadcastStatus")
        if defaults.double(forKey: "gtiRecordingStartRequestedAt") > 0 {
            defaults.set(Date().timeIntervalSince1970, forKey: "gtiRecordingStartRequestedAt")
        }
        defaults.synchronize()
    }

    override func broadcastFinished() {
        guard let defaults = sharedDefaults() else { return }
        defaults.set("stopped", forKey: "gtiBroadcastStatus")
        defaults.set(false, forKey: "gtiTrackerEnabled")
        defaults.set(0.0, forKey: "trackerStartedAt")
        defaults.set(false, forKey: "gtiVideoRecordingEnabled")
        defaults.set(0.0, forKey: "gtiRecordingStartRequestedAt")
        reportStateQueue.sync {
            reportStabilityTimers.values.forEach { $0.cancel() }
            reportStabilityTimers.removeAll()
            reportStability.removeAll(keepingCapacity: true)
        }
        defaults.set(Date().timeIntervalSince1970, forKey: "gtiBroadcastStoppedAt")
        defaults.set(UUID().uuidString, forKey: "trackerSyncVersion")
        defaults.synchronize()
        finishVideoRecording(defaults: defaults, waitUntilFinished: true)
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

    private func finishVideoRecording(defaults: UserDefaults, waitUntilFinished: Bool = false) {
        guard let writer = assetWriter, let input = videoInput, let url = recordingURL else {
            if let url = recordingURL {
                try? FileManager.default.removeItem(at: url)
                if defaults.string(forKey: "gtiRecordingStatus") != "failed" {
                    let message = "ReplayKit не передал видеокадры: MP4 не создан. Проверь, что трансляция GT Screen Tracker действительно запущена."
                    defaults.set("failed", forKey: "gtiRecordingStatus")
                    defaults.set(message, forKey: "gtiRecordingLastError")
                    defaults.set(message, forKey: "gtiBroadcastLastError")
                }
            } else if defaults.string(forKey: "gtiRecordingStatus") != "failed" {
                defaults.set("stopped", forKey: "gtiRecordingStatus")
            }
            recordingURL = nil
            assetWriter = nil
            videoInput = nil
            defaults.set(false, forKey: "gtiVideoRecordingEnabled")
            defaults.synchronize()
            return
        }
        if recordingFinishing {
            if waitUntilFinished, let completion = recordingFinishSemaphore {
                _ = completion.wait(timeout: .now() + 8)
            }
            return
        }
        recordingFinishing = true
        input.markAsFinished()
        let startedAt = recordingStartedAt
        let completion = DispatchSemaphore(value: 0)
        recordingFinishSemaphore = completion
        writer.finishWriting { [weak self] in
            defer {
                self?.recordingFinishSemaphore = nil
                completion.signal()
            }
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
            self?.recordingFinishing = false
        }
        // ReplayKit may tear down the extension shortly after broadcastFinished.
        // Wait briefly there so the MP4 container is finalized before termination.
        if waitUntilFinished {
            _ = completion.wait(timeout: .now() + 8)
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
        if defaults.double(forKey: "gtiRecordingStartRequestedAt") > 0 {
            defaults.set(0.0, forKey: "gtiRecordingStartRequestedAt")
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
        guard defaults.bool(forKey: "gtiTrackerEnabled") else {
            reportStateQueue.sync {
                reportStabilityTimers.values.forEach { $0.cancel() }
                reportStabilityTimers.removeAll()
                reportStability.removeAll(keepingCapacity: true)
            }
            return
        }
        let now = Date().timeIntervalSince1970
        guard now - lastOCRAt >= 0.15 else { return }
        lastOCRAt = now
        frameCount += 1
        guard let pixelBuffer = CMSampleBufferGetImageBuffer(sampleBuffer) else {
            recordError("Не удалось получить видеокадр.")
            return
        }
        let request = VNRecognizeTextRequest()
        request.recognitionLevel = .accurate
        request.regionOfInterest = CGRect(x: 0, y: 0, width: 1, height: 1)
        request.recognitionLanguages = ["ru-RU", "en-US"]
        request.usesLanguageCorrection = true
        do {
            let handler = VNImageRequestHandler(cvPixelBuffer: pixelBuffer, orientation: .up, options: [:])
            try handler.perform([request])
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
            detectAdminActions(observations, defaults: defaults, capturedAt: now)
            detectColorValidatedReports(observations, pixelBuffer: pixelBuffer, defaults: defaults, capturedAt: now)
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


    // Admin commands are parsed from every OCR frame independently of report color checks.
    // The first non-empty OCR frame is the startup baseline: lines already visible
    // before tracking are remembered, while commands appearing in later frames are new.
    private func detectAdminActions(_ observations: [VNRecognizedTextObservation], defaults: UserDefaults, capturedAt: TimeInterval) {
        let lines = observations.compactMap { $0.topCandidates(1).first?.string }
        guard !lines.isEmpty else { return }
        if !adminActionBaselineReady {
            for line in lines {
                if let action = parseAdminActionLine(line) {
                    adminActionSeen.insert(action.fingerprint)
                }
            }
            adminActionBaselineReady = true
            defaults.set(true, forKey: "gtiAdminActionBaselineReady")
            defaults.set(Array(adminActionSeen.suffix(500)), forKey: "gtiAdminActionSeenFingerprints")
            defaults.synchronize()
            return
        }

        var queue = defaults.array(forKey: "gtiAdminActionQueue") as? [[String: Any]] ?? []
        var changed = false
        for line in lines {
            guard let action = parseAdminActionLine(line),
                  adminActionSeen.insert(action.fingerprint).inserted else { continue }
            var item: [String: Any] = [
                "fingerprint": action.fingerprint,
                "admLevel": action.admLevel,
                "adminNickname": action.adminNickname,
                "adminID": action.adminID,
                "commandName": action.commandName,
                "command": action.command,
                "buttonTitle": action.buttonTitle,
                "approvalState": "pending",
                "stage": "approval",
                "capturedAt": capturedAt
            ]
            item["line"] = line.trimmingCharacters(in: .whitespacesAndNewlines)
            queue.append(item)
            changed = true
        }
        guard changed else { return }
        queue = Array(queue.suffix(50))
        defaults.set(queue, forKey: "gtiAdminActionQueue")
        if let latest = queue.last,
           let data = try? JSONSerialization.data(withJSONObject: latest),
           let json = String(data: data, encoding: .utf8) {
            defaults.set(json, forKey: "gtiAdminActionLatest")
        }
        defaults.set(Array(adminActionSeen.suffix(500)), forKey: "gtiAdminActionSeenFingerprints")
        defaults.set(UUID().uuidString, forKey: "gtiAdminActionsVersion")
        defaults.synchronize()
    }

    private func parseAdminActionLine(_ rawLine: String) -> (admLevel: Int, adminNickname: String, adminID: String, commandName: String, command: String, buttonTitle: String, fingerprint: String)? {
        let line = rawLine.trimmingCharacters(in: .whitespacesAndNewlines)
        let pattern = #"^<ADM>\s+\((\d+)\)\s+([A-Za-z][A-Za-z0-9]*(?:_[A-Za-z][A-Za-z0-9]*)+)\[(\d{1,12})\]:\s+/(jail|mute|warn|ban|unjail|unmute|unwarn|offunban)(?:\s+(.+))?$"#
        guard let regex = try? NSRegularExpression(pattern: pattern, options: [.caseInsensitive]),
              let match = regex.firstMatch(in: line, range: NSRange(line.startIndex..<line.endIndex, in: line)),
              let levelRange = Range(match.range(at: 1), in: line),
              let nickRange = Range(match.range(at: 2), in: line),
              let adminIDRange = Range(match.range(at: 3), in: line),
              let commandRange = Range(match.range(at: 4), in: line) else { return nil }
        let admLevel = Int(line[levelRange]) ?? -1
        let adminNickname = String(line[nickRange])
        let adminID = String(line[adminIDRange])
        let commandName = String(line[commandRange]).lowercased()
        guard admLevel >= 0, Int(adminID).map({ $0 > 0 }) == true else { return nil }
        let args = match.range(at: 5).location == NSNotFound ? "" : (Range(match.range(at: 5), in: line).map { String(line[$0]).trimmingCharacters(in: .whitespacesAndNewlines) } ?? "")
        guard !args.isEmpty else { return nil }
        let isPunishment = ["jail", "mute", "warn", "ban"].contains(commandName)
        let command: String
        if isPunishment {
            let nameParts = adminNickname.split(separator: "_").map(String.init)
            guard nameParts.count >= 2 else { return nil }
            let signature = String(nameParts[0].prefix(1)).uppercased() + "." + nameParts.dropFirst().joined(separator: "_")
            // Keep the command arguments exactly as written in the admin form.
            // Different punishment commands may have different argument grammars.
            command = "/\(commandName) \(args) | \(signature)"
        } else {
            // In particular, preserve /offunban; it is not an alias for /unban.
            command = "/\(commandName) \(args)"
        }
        // Store the complete normalized source line as the identity. A short
        // 32-bit hash could theoretically collide and merge two different forms.
        let fingerprint = line.lowercased()
            .split(whereSeparator: { $0.isWhitespace })
            .joined(separator: " ")
        let title = isPunishment ? "ОДОБРИТЬ ФОРМУ АДМИНИСТРАТОРА" : "ОДОБРИТЬ СНЯТИЕ НАКАЗАНИЯ ИГРОКУ"
        return (admLevel, adminNickname, adminID, commandName, command, title, fingerprint)
    }

    // Preliminary HSV thresholds estimated from the one supplied compressed screenshot.
    // Recalibrate from original iPhone PNG/HEIC fixtures; keep all thresholds centralized here.
    private enum TrackerColorThresholds {
        static let minimumRedFraction = 0.08
        static let minimumYellowFraction = 0.08
        static let redSaturation = 0.42
        static let redValue = 0.22
        static let yellowSaturation = 0.42
        static let yellowValue = 0.24
    }

    private func detectColorValidatedReports(_ observations: [VNRecognizedTextObservation], pixelBuffer: CVPixelBuffer, defaults: UserDefaults, capturedAt: TimeInterval) {
        let pattern = #"^\s*(?:\[?(\d{1,2}:\d{2}(?::\d{2})?)\]?\s+)?([\p{L}\p{N}_.-]{1,32})\[(\d{1,12})\]\s*:?\s+(.{1,4000}?)\s*$"#
        let alternatePattern = #"^\s*(?:\[?(\d{1,2}:\d{2}(?::\d{2})?)\]?\s+)?([\p{L}\p{N}_.-]{1,32})\s*:\s*\[\s*(\d{1,12})\s*\]\s*:\s*(.{1,4000}?)\s*$"#
        guard let regex = try? NSRegularExpression(pattern: pattern),
              let alternateRegex = try? NSRegularExpression(pattern: alternatePattern) else {
            recordTrackerDiagnostic(defaults, "Отклонено: не удалось создать регулярное выражение структуры.")
            return
        }
        let allFrameCandidates = observations.compactMap { observation -> (text: String, confidence: Double)? in
            guard let candidate = observation.topCandidates(1).first else { return nil }
            return (candidate.string, Double(candidate.confidence))
        }
        let allFrameLines = allFrameCandidates.map { $0.text }
        let allFrameText = allFrameLines.joined(separator: " ")
        let configuredKeywords = defaults.stringArray(forKey: "gtiTrackerReportPatterns")?
            .filter { !$0.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
            ?? ["репорт", "жалоба", "/report"]
        func normalizeMarker(_ value: String) -> String {
            let compatible = value.precomposedStringWithCompatibilityMapping
                .lowercased(with: Locale(identifier: "ru_RU"))
                .replacingOccurrences(of: "ё", with: "е")
            let cleaned = compatible.replacingOccurrences(of: "[^\\p{L}\\p{N}_]+", with: " ", options: .regularExpression)
            return cleaned.split(whereSeparator: { $0.isWhitespace }).joined(separator: " ")
        }
        let normalizedFrame = normalizeMarker(allFrameText)
        let hasReportContext = configuredKeywords.contains { keyword in
            let marker = normalizeMarker(keyword)
            return !marker.isEmpty && normalizedFrame.contains(marker)
        }
        var acceptedLines: [String] = []
        var acceptedConfidences: [Double] = []
        var lastAcceptedBox: CGRect?

        // Grand Mobile's notification wraps the reporter, ID, and message in
        // brackets. OCR may split it into several observations, so parse the
        // joined frame as well as individual chat lines.
        let legacyPattern = #"(?is)\[\s*🟢?\s*вы не ответили на репорт\s*\]\s*[:：-]\s*\[\s*([\p{L}\p{N}_.-]{1,32})\s*\]\s*\[\s*(\d{1,12})\s*\]\s*[:：;-]\s*\[\s*([\s\S]{1,4000}?)\s*\]"#
        if let legacyRegex = try? NSRegularExpression(pattern: legacyPattern),
           let legacyMatch = legacyRegex.firstMatch(in: allFrameText, range: NSRange(allFrameText.startIndex..<allFrameText.endIndex, in: allFrameText)),
           let nicknameRange = Range(legacyMatch.range(at: 1), in: allFrameText),
           let idRange = Range(legacyMatch.range(at: 2), in: allFrameText),
           let bodyRange = Range(legacyMatch.range(at: 3), in: allFrameText) {
            let nickname = String(allFrameText[nicknameRange])
            let playerID = String(allFrameText[idRange])
            let body = String(allFrameText[bodyRange]).trimmingCharacters(in: .whitespacesAndNewlines)
            if Int(playerID).map({ $0 > 0 }) == true, !body.isEmpty {
                var offset = 0
                let matchingConfidences = allFrameCandidates.compactMap { candidate -> Double? in
                    let candidateRange = NSRange(location: offset, length: (candidate.text as NSString).length)
                    offset = NSMaxRange(candidateRange) + 1
                    return NSIntersectionRange(candidateRange, legacyMatch.range).length > 0 ? candidate.confidence : nil
                }
                let confidence = matchingConfidences.min() ?? 0
                detectReports(
                    in: "\(nickname)[\(playerID)]: \(body)",
                    defaults: defaults,
                    capturedAt: capturedAt,
                    confidence: confidence,
                    lineConfidences: [confidence]
                )
                return
            }
        }
        for observation in observations {
            guard let candidate = observation.topCandidates(1).first else { continue }
            let line = candidate.string
            if line.range(of: #"^\\s*<ADM>\\b"#, options: [.regularExpression, .caseInsensitive]) != nil {
                recordTrackerDiagnostic(defaults, "Пропущена строка <ADM>, она обрабатывается отдельно: \(line)")
                continue
            }
            let fullRange = NSRange(line.startIndex..<line.endIndex, in: line)
            let standardMatch = regex.firstMatch(in: line, range: fullRange)
            let alternateMatch = alternateRegex.firstMatch(in: line, range: fullRange)
            guard let match = standardMatch ?? alternateMatch,
                  let idRange = Range(match.range(at: 3), in: line),
                  Int(line[idRange]).map({ $0 > 0 }) == true else {
                let headerPattern = #"^\s*(?:\[?\d{1,2}:\d{2}(?::\d{2})?\]?\s+)?[\p{L}\p{N}_.-]{1,32}\s*\[\s*\d{1,12}\s*\]\s*[:：]?\s*$"#
                let isHeader = line.range(of: headerPattern, options: [.regularExpression, .caseInsensitive]) != nil
                if isHeader && hasReportContext {
                    acceptedLines.append(line)
                    acceptedConfidences.append(Double(candidate.confidence))
                    lastAcceptedBox = observation.boundingBox
                    continue
                }
                if !line.uppercased().contains("<ADM>"), let previousBox = lastAcceptedBox, !acceptedLines.isEmpty {
                    let box = observation.boundingBox
                    let gap = previousBox.minY - box.maxY
                    if gap >= -0.01 && gap <= max(previousBox.height * 1.8, 0.025) &&
                       abs(previousBox.minX - box.minX) <= 0.10 {
                        acceptedLines[acceptedLines.count - 1] += " " + line
                        acceptedConfidences[acceptedConfidences.count - 1] =
                            min(acceptedConfidences[acceptedConfidences.count - 1], Double(candidate.confidence))
                        lastAcceptedBox = box
                        continue
                    }
                }
                if line.contains("[") && line.contains("]") && !line.uppercased().contains("<ADM>") {
                    recordTrackerDiagnostic(defaults, "Отклонено: структура репорта не совпала: \(line)")
                }
                continue
            }
            guard hasReportContext else {
                continue
            }
            acceptedLines.append(line)
            acceptedConfidences.append(Double(candidate.confidence))
            lastAcceptedBox = observation.boundingBox
        }
        guard !acceptedLines.isEmpty else { return }
        let text = acceptedLines.joined(separator: "\n")
        let confidence = acceptedConfidences.reduce(0, +) / Double(acceptedConfidences.count)
        detectReports(in: text, defaults: defaults, capturedAt: capturedAt, confidence: confidence, lineConfidences: acceptedConfidences)
    }

    private func recordTrackerDiagnostic(_ defaults: UserDefaults, _ message: String) {
        NSLog("GTI Tracker OCR: %@", message)
        var entries = defaults.array(forKey: "gtiTrackerColorDiagnostics") as? [String] ?? []
        entries.append("[\(Date().timeIntervalSince1970)] \(message)")
        defaults.set(Array(entries.suffix(40)), forKey: "gtiTrackerColorDiagnostics")
    }

    private func colorFractions(pixelBuffer: CVPixelBuffer, redRect: CGRect, yellowRect: CGRect) -> (red: Double, yellow: Double)? {
        guard CVPixelBufferGetPixelFormatType(pixelBuffer) == kCVPixelFormatType_32BGRA else { return nil }
        CVPixelBufferLockBaseAddress(pixelBuffer, .readOnly)
        defer { CVPixelBufferUnlockBaseAddress(pixelBuffer, .readOnly) }
        guard let base = CVPixelBufferGetBaseAddress(pixelBuffer) else { return nil }
        let width = CVPixelBufferGetWidth(pixelBuffer)
        let height = CVPixelBufferGetHeight(pixelBuffer)
        let strideBytes = CVPixelBufferGetBytesPerRow(pixelBuffer)
        let bytes = base.assumingMemoryBound(to: UInt8.self)
        func fraction(_ rect: CGRect, yellow: Bool) -> Double? {
            let x0 = max(0, min(width - 1, Int(floor(rect.minX * Double(width)))))
            let x1 = max(0, min(width, Int(ceil(rect.maxX * Double(width)))))
            let y0 = max(0, min(height - 1, Int(floor((1 - rect.maxY) * Double(height)))))
            let y1 = max(0, min(height, Int(ceil((1 - rect.minY) * Double(height)))))
            guard x1 > x0, y1 > y0 else { return nil }
            var matches = 0
            var total = 0
            for y in stride(from: y0, to: y1, by: 2) {
                for x in stride(from: x0, to: x1, by: 2) {
                    let offset = y * strideBytes + x * 4
                    let b = Double(bytes[offset]) / 255
                    let g = Double(bytes[offset + 1]) / 255
                    let r = Double(bytes[offset + 2]) / 255
                    let maximum = max(r, g, b), minimum = min(r, g, b), delta = maximum - minimum
                    let saturation = maximum == 0 ? 0 : delta / maximum
                    var hue = 0.0
                    if delta > 0 {
                        if maximum == r { hue = ((g - b) / delta).truncatingRemainder(dividingBy: 6) / 6 }
                        else if maximum == g { hue = ((b - r) / delta + 2) / 6 }
                        else { hue = ((r - g) / delta + 4) / 6 }
                        if hue < 0 { hue += 1 }
                    }
                    total += 1
                    if saturation >= 0.42 && maximum >= 0.20 {
                        if yellow {
                            if saturation >= TrackerColorThresholds.yellowSaturation && maximum >= TrackerColorThresholds.yellowValue && hue >= 0.105 && hue <= 0.19 { matches += 1 }
                        } else if saturation >= TrackerColorThresholds.redSaturation && maximum >= TrackerColorThresholds.redValue && (hue <= 0.055 || hue >= 0.94) {
                            matches += 1
                        }
                    }
                }
            }
            return total > 0 ? Double(matches) / Double(total) : nil
        }
        guard let red = fraction(redRect, yellow: false), let yellow = fraction(yellowRect, yellow: true) else { return nil }
        return (red, yellow)
    }

    private func detectReports(in frameText: String, defaults: UserDefaults, capturedAt: TimeInterval, confidence: Double, lineConfidences: [Double]) {
        reportStateQueue.sync {
            detectReportsLocked(in: frameText, defaults: defaults, capturedAt: capturedAt, confidence: confidence, lineConfidences: lineConfidences, forceSingleFrame: false)
        }
    }

    private func detectReportsLocked(in frameText: String, defaults: UserDefaults, capturedAt: TimeInterval, confidence: Double, lineConfidences: [Double], forceSingleFrame: Bool) {
        guard defaults.bool(forKey: "gtiTrackerEnabled") else {
            reportStabilityTimers.values.forEach { $0.cancel() }
            reportStabilityTimers.removeAll()
            reportStability.removeAll()
            return
        }
        let rawLines = frameText.components(separatedBy: .newlines)
        let lineEntries: [(text: String, confidence: Double)] = rawLines.enumerated().compactMap { index, rawLine in
            let line = rawLine.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !line.isEmpty, index < lineConfidences.count else { return nil }
            return (line, lineConfidences[index])
        }
        let combined = lineEntries.map { $0.text }.joined(separator: " ")
        let reportKeywords = defaults.stringArray(forKey: "gtiTrackerReportPatterns")?
            .filter { !$0.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
            ?? ["репорт", "жалоба", "/report"]
        func normalizeReportMarker(_ value: String) -> String {
            let compatible = value.precomposedStringWithCompatibilityMapping
                .lowercased(with: Locale(identifier: "ru_RU"))
                .replacingOccurrences(of: "ё", with: "е")
            let cleaned = compatible.replacingOccurrences(of: "[^\\p{L}\\p{N}_]+", with: " ", options: .regularExpression)
            return cleaned.split(whereSeparator: { $0.isWhitespace }).joined(separator: " ")
        }
        func containsReportMarker(_ value: String) -> Bool {
            let normalized = normalizeReportMarker(value)
            return reportKeywords.contains { keyword in
                let normalizedKeyword = normalizeReportMarker(keyword)
                return !normalizedKeyword.isEmpty && normalized.contains(normalizedKeyword)
            }
        }
        let noActiveReport = try? NSRegularExpression(
            pattern: "нет\\s+активн(?:ых|ый|ого)\\s+репорт",
            options: [.caseInsensitive]
        )
        if let noActiveReport,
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

        let reportLinePattern = try? NSRegularExpression(
            pattern: #"^\s*(?:\[?(\d{1,2}:\d{2}(?::\d{2})?)\]?\s+)?([\p{L}\p{N}_.-]{1,32})\[(\d{1,12})\]\s*:?\s+(.{1,4000})\s*$"#,
            options: [.caseInsensitive]
        )
        let alternateReportLinePattern = try? NSRegularExpression(
            pattern: #"^\s*(?:\[?(\d{1,2}:\d{2}(?::\d{2})?)\]?\s+)?([\p{L}\p{N}_.-]{1,32})\s*:\s*\[\s*(\d{1,12})\s*\]\s*:\s*(.{1,4000})\s*$"#,
            options: [.caseInsensitive]
        )
        let headerOnlyPattern = try? NSRegularExpression(
            pattern: "^\\s*([\\p{L}\\p{N}_.-]{1,32})\\s*\\[\\s*(\\d{1,12})\\s*\\]\\s*[:：;]?\\s*$",
            options: [.caseInsensitive]
        )
        let confidenceThresholds = ["normal": 0.45, "high": 0.55, "maximum": 0.70]
        let sensitivity = defaults.string(forKey: "gtiTrackerSensitivity") ?? "high"
        let minimumConfidence = confidenceThresholds[sensitivity] ?? 0.55

        var parsedReports: [[String: Any]] = []
        var index = 0
        while index < lineEntries.count {
            let entry = lineEntries[index]
            index += 1
            let line = entry.text
            let range = NSRange(line.startIndex..<line.endIndex, in: line)
            let match = reportLinePattern?.firstMatch(in: line, range: range)
            let alternateMatch = alternateReportLinePattern?.firstMatch(in: line, range: range)
            var nickname = ""
            var playerID = ""
            var body = ""
            if let match,
               let nickRange = Range(match.range(at: 2), in: line),
               let idRange = Range(match.range(at: 3), in: line),
               let bodyRange = Range(match.range(at: 4), in: line) {
                nickname = String(line[nickRange])
                playerID = String(line[idRange])
                body = String(line[bodyRange]).trimmingCharacters(in: .whitespacesAndNewlines)
            } else if let alternateMatch,
                      let nickRange = Range(alternateMatch.range(at: 2), in: line),
                      let idRange = Range(alternateMatch.range(at: 3), in: line),
                      let bodyRange = Range(alternateMatch.range(at: 4), in: line) {
                nickname = String(line[nickRange])
                playerID = String(line[idRange])
                body = String(line[bodyRange]).trimmingCharacters(in: .whitespacesAndNewlines)
            } else if let header = headerOnlyPattern?.firstMatch(in: line, range: range),
                      index < lineEntries.count {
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
            guard !nickname.isEmpty, let numericPlayerID = Int(playerID), numericPlayerID > 0,
                  !body.isEmpty else { continue }
            guard entry.confidence >= minimumConfidence else {
                recordTrackerDiagnostic(defaults, "Отклонено: низкая уверенность OCR для репорта ID=\(playerID)")
                continue
            }
            parsedReports.append([
                "nickname": nickname,
                "id": playerID,
                "text": body,
                "createdAt": capturedAt + Double(parsedReports.count) * 0.0001,
                "frameOrder": parsedReports.count,
                "confidence": entry.confidence
            ])
        }

        // A second compatible OCR frame confirms immediately. If no further frame
        // arrives, a scheduled 0.75 s fallback publishes the single observation.
        // The timer is serialized with OCR updates and is cancelled when tracking stops.
        var stableReports: [[String: Any]] = []
        var seenIdentitiesThisFrame = Set<String>()
        for report in parsedReports {
            let id = report["id"] as? String ?? ""
            let nickname = report["nickname"] as? String ?? ""
            let body = report["text"] as? String ?? ""
            let identity = reportIdentity(id: id, nickname: nickname)
            guard !identity.isEmpty, seenIdentitiesThisFrame.insert(identity).inserted else { continue }
            if forceSingleFrame {
                reportStabilityTimers[identity]?.cancel()
                reportStabilityTimers.removeValue(forKey: identity)
                reportStability.removeValue(forKey: identity)
                stableReports.append(report)
                continue
            }
            if let previous = reportStability[identity],
               capturedAt - previous.stableSince <= 0.75,
               ocrTextVersionsCompatible(previous.text, body) {
                let preferredText = body.count >= previous.text.count ? body : previous.text
                let hits = min(previous.hits + 1, 3)
                var confirmed = report
                confirmed["text"] = preferredText
                reportStability[identity] = (text: preferredText, hits: hits, stableSince: previous.stableSince, report: confirmed)
                if hits >= 2 {
                    reportStabilityTimers[identity]?.cancel()
                    reportStabilityTimers.removeValue(forKey: identity)
                    reportStability.removeValue(forKey: identity)
                    stableReports.append(confirmed)
                }
            } else {
                reportStabilityTimers[identity]?.cancel()
                let candidate = (text: body, hits: 1, stableSince: capturedAt, report: report)
                reportStability[identity] = candidate
                let timer = DispatchWorkItem { [weak self] in
                    guard let self else { return }
                    defer { self.reportStabilityTimers.removeValue(forKey: identity) }
                    guard defaults.bool(forKey: "gtiTrackerEnabled") else {
                        self.reportStability.removeValue(forKey: identity)
                        self.reportStabilityTimers.removeValue(forKey: identity)
                        return
                    }
                    guard let pending = self.reportStability[identity],
                          pending.hits == 1,
                          pending.stableSince == capturedAt else { return }
                    self.reportStability.removeValue(forKey: identity)
                    self.reportStabilityTimers.removeValue(forKey: identity)
                    let saved = pending.report
                    let savedNick = saved["nickname"] as? String ?? nickname
                    let savedID = saved["id"] as? String ?? id
                    let savedBody = saved["text"] as? String ?? body
                    let syntheticLine = "\(savedNick)[\(savedID)] : \(savedBody)"
                    self.detectReportsLocked(
                        in: syntheticLine,
                        defaults: defaults,
                        capturedAt: Date().timeIntervalSince1970,
                        confidence: saved["confidence"] as? Double ?? 0,
                        lineConfidences: [saved["confidence"] as? Double ?? 0],
                        forceSingleFrame: true
                    )
                }
                reportStabilityTimers[identity] = timer
                reportStateQueue.asyncAfter(deadline: .now() + 0.75, execute: timer)
            }
        }
        let expiredKeys = reportStability.compactMap { key, value in
            capturedAt - value.stableSince > 0.75 && value.hits < 2 ? key : nil
        }
        for key in expiredKeys {
            reportStabilityTimers[key]?.cancel()
            reportStabilityTimers.removeValue(forKey: key)
            reportStability.removeValue(forKey: key)
        }
        if reportStability.count > 80 {
            let keep = reportStability.sorted { $0.value.stableSince > $1.value.stableSince }.prefix(80)
            let keepKeys = Set(keep.map { $0.key })
            for key in reportStability.keys where !keepKeys.contains(key) {
                reportStabilityTimers[key]?.cancel()
                reportStabilityTimers.removeValue(forKey: key)
            }
            reportStability = Dictionary(uniqueKeysWithValues: keep.map { ($0.key, $0.value) })
        }
        guard !stableReports.isEmpty else { return }
        parsedReports = stableReports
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
        var queueChanged = false
        for report in parsedReports {
            let id = report["id"] as? String ?? ""
            let nickname = report["nickname"] as? String ?? ""
            let body = report["text"] as? String ?? ""
            let hash = reportHash(id: id, nickname: nickname, text: body)
            // If an earlier OCR frame slipped through with a shorter prefix,
            // upgrade that same player's queued report instead of creating a
            // second, truncated ticket.
            if let existingIndex = queue.firstIndex(where: { item in
                let oldText = (item["text"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
                return (item["status"] as? String ?? "unanswered") == "unanswered" &&
                    (item["id"] as? String ?? "") == id &&
                    (item["nickname"] as? String ?? "").caseInsensitiveCompare(nickname) == .orderedSame &&
                    ocrTextVersionsCompatible(oldText, body)
            }) {
                let oldText = (queue[existingIndex]["text"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
                if body.count > oldText.count {
                    queue[existingIndex]["text"] = body
                    queue[existingIndex]["confidence"] = report["confidence"]
                    queueChanged = true
                }
                knownHashes.insert(hash)
                recordTrackerDiagnostic(defaults, "Повтор OCR объединён с существующим репортом ID=\(id)")
                continue
            }
            // A handled fingerprint suppresses only this exact report.
            // Suppressing by player identity would hide every later report from that player.
            if handled.contains(where: { ($0["hash"] as? String) == hash }) {
                recordTrackerDiagnostic(defaults, "Отклонено: репорт уже обработан, fingerprint=\(hash)")
                continue
            }
            guard knownHashes.insert(hash).inserted else {
                recordTrackerDiagnostic(defaults, "Отклонено: дубликат уже находится в очереди, fingerprint=\(hash)")
                continue
            }
            var item = report
            item["status"] = "unanswered"
            queue.append(item)
            newReports.append(item)
            queueChanged = true
        }

        if queueChanged {
            if !newReports.isEmpty {
                defaults.set(capturedAt, forKey: "gtiTrackerLastReportAt")
            }
            let pending = queue.filter { ($0["status"] as? String ?? "unanswered") == "unanswered" }
            let completed = queue.filter { ($0["status"] as? String ?? "unanswered") != "unanswered" }
            queue = pending + Array(completed.suffix(max(0, 200 - pending.count)))
            queue.sort {
                let leftSkipped = ($0["skippedAt"] as? Double) ?? 0
                let rightSkipped = ($1["skippedAt"] as? Double) ?? 0
                if (leftSkipped > 0) != (rightSkipped > 0) { return leftSkipped == 0 }
                return ($0["createdAt"] as? Double ?? 0) < ($1["createdAt"] as? Double ?? 0)
            }
            let activeQueue = queue.filter { ($0["status"] as? String ?? "unanswered") == "unanswered" }
            if let active = activeQueue.first,
               let data = try? JSONSerialization.data(withJSONObject: active),
               let json = String(data: data, encoding: .utf8) {
                defaults.set(json, forKey: "gtiTrackerActiveReport")
                defaults.set(json, forKey: "trackerReport")
                defaults.set(capturedAt, forKey: "gtiTrackerActiveReportUpdatedAt")
            }
            defaults.set(queue, forKey: "gtiTrackerNativeQueue")
            // Bump the same App Group version used by commands and Level only
            // when a report is actually added or its OCR text is upgraded.
            defaults.set(UUID().uuidString, forKey: "trackerSyncVersion")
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

    private func reportIdentity(id: String, nickname: String) -> String {
        func normalize(_ value: String) -> String {
            let compatible = value.precomposedStringWithCompatibilityMapping
                .lowercased(with: Locale(identifier: "ru_RU"))
                .replacingOccurrences(of: "ё", with: "е")
            let pattern = "[^\\p{L}\\p{N}_]+"
            let cleaned = compatible.replacingOccurrences(of: pattern, with: " ", options: .regularExpression)
            return cleaned.split(whereSeparator: { $0.isWhitespace }).joined(separator: " ")
        }
        return "\(id.trimmingCharacters(in: .whitespacesAndNewlines))|\(normalize(nickname))"
    }

    private func ocrTextVersionsCompatible(_ lhs: String, _ rhs: String) -> Bool {
        func normalize(_ value: String) -> String {
            value.precomposedStringWithCompatibilityMapping
                .lowercased(with: Locale(identifier: "ru_RU"))
                .replacingOccurrences(of: "ё", with: "е")
                .replacingOccurrences(of: #"[^\p{L}\p{N}]+"#, with: " ", options: .regularExpression)
                .split(whereSeparator: { $0.isWhitespace }).joined(separator: " ")
        }
        let left = normalize(lhs)
        let right = normalize(rhs)
        guard !left.isEmpty, !right.isEmpty else { return false }
        // Never fuzzy-merge changed numeric values or player/character nick tokens.
        func protectedTokens(_ value: String) -> [String] {
            let pattern = #"(?<![\p{L}\p{N}])[\p{L}\p{N}_.-]*\d[\p{L}\p{N}_.-]*|(?<![\p{L}\p{N}])[\p{L}]+_[\p{L}\p{N}_.-]+"#
            guard let regex = try? NSRegularExpression(pattern: pattern) else { return [] }
            let normalized = value.precomposedStringWithCompatibilityMapping
                .lowercased(with: Locale(identifier: "ru_RU"))
                .replacingOccurrences(of: "ё", with: "е")
            let range = NSRange(normalized.startIndex..<normalized.endIndex, in: normalized)
            return regex.matches(in: normalized, range: range).compactMap { Range($0.range, in: normalized).map { String(normalized[$0]) } }
        }
        if protectedTokens(lhs) != protectedTokens(rhs) { return false }
        if left == right || left.hasPrefix(right) || right.hasPrefix(left) { return true }
        let a = Array(left)
        let b = Array(right)
        guard max(a.count, b.count) <= 4000 else { return false }
        var previous = Array(0...b.count)
        var current = Array(repeating: 0, count: b.count + 1)
        for i in 1...a.count {
            current[0] = i
            for j in 1...b.count {
                current[j] = min(
                    previous[j] + 1,
                    current[j - 1] + 1,
                    previous[j - 1] + (a[i - 1] == b[j - 1] ? 0 : 1)
                )
            }
            swap(&previous, &current)
        }
        let similarity = 1.0 - Double(previous[b.count]) / Double(max(a.count, b.count))
        return similarity >= 0.78
    }

    private func reportHash(id: String, nickname: String, text: String) -> String {
        func normalize(_ value: String) -> String {
            let compatible = value.precomposedStringWithCompatibilityMapping
                .lowercased(with: Locale(identifier: "ru_RU"))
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
        defaults.set(false, forKey: "gtiVideoRecordingEnabled")
        defaults.set(message, forKey: "gtiBroadcastLastError")
        defaults.synchronize()
    }


}
