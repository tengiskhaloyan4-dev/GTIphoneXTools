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
    private var reportStability: [String: (text: String, hits: Int, stableSince: TimeInterval)] = [:]
    private var adminActionBaselineReady = false
    private var adminActionSeen = Set<String>()
    private var punishmentLookupBaselineReady = false
    private var punishmentLookupBaselineReports: [String: String] = [:]
    private var punishmentQuestionStability: [String: (text: String, hits: Int, stableSince: TimeInterval)] = [:]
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
        adminActionBaselineReady = false
        adminActionSeen = []
        punishmentLookupBaselineReady = false
        punishmentLookupBaselineReports = [:]
        punishmentQuestionStability = [:]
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
        defaults.set([], forKey: "gtiAdminActionQueue")
        defaults.set("", forKey: "gtiAdminActionLatest")
        defaults.set([], forKey: "gtiAdminActionSeenFingerprints")
        defaults.set(false, forKey: "gtiAdminActionBaselineReady")
        defaults.set(UUID().uuidString, forKey: "gtiAdminActionsVersion")
        defaults.set([], forKey: "gtiPunishmentLookupQueue")
        defaults.set(UUID().uuidString, forKey: "gtiPunishmentLookupVersion")
        adminActionSeen = []
        // Start each explicitly enabled Tracker broadcast with a clean live queue.
        // This prevents a stale unanswered report from a previous session appearing
        // immediately when the keyboard extension starts reading the App Group.
        if defaults.bool(forKey: "gtiTrackerEnabled") {
            clearTrackerReportPayload(defaults)
            // Preserve trackerStartedAt: it is the boundary for this enabled session.
            defaults.set(UUID().uuidString, forKey: "trackerSyncVersion")
        }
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
        // A previous frame must not count as a live heartbeat after resume.
        defaults.set(0.0, forKey: "gtiBroadcastLastFrameAt")
        defaults.synchronize()
    }

    override func broadcastResumed() {
        sharedDefaults()?.set("broadcasting", forKey: "gtiBroadcastStatus")
        sharedDefaults()?.synchronize()
    }

    override func broadcastFinished() {
        guard let defaults = sharedDefaults() else { return }
        defaults.set("stopped", forKey: "gtiBroadcastStatus")
        defaults.set(false, forKey: "gtiTrackerEnabled")
        defaults.set(0.0, forKey: "trackerStartedAt")
        defaults.set(false, forKey: "gtiVideoRecordingEnabled")
        defaults.set(Date().timeIntervalSince1970, forKey: "gtiBroadcastStoppedAt")
        clearTrackerReportPayload(defaults)
        defaults.set(UUID().uuidString, forKey: "trackerSyncVersion")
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
            if !punishmentLookupBaselineReady { rememberPunishmentLookupBaseline(observations) }
            detectColorValidatedReports(observations, pixelBuffer: pixelBuffer, defaults: defaults, capturedAt: now)
            detectPunishmentLookup(observations, defaults: defaults, capturedAt: now, pixelBuffer: pixelBuffer)
            if !text.isEmpty { punishmentLookupBaselineReady = true }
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
                "capturedAt": capturedAt
            ]
            item["line"] = line.trimmingCharacters(in: .whitespacesAndNewlines)
            queue.append(item)
            changed = true
        }
        guard changed else { return }
        queue = Array(queue.suffix(20))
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
        let pattern = #"^<ADM>\s+\((\d+)\)\s+([A-Za-z][A-Za-z0-9]*(?:_[A-Za-z][A-Za-z0-9]*)+)\[(\d{1,12})\]:\s+/(jail|mute|ban|unjail|unmute|unban)(?:\s+(.+))?$"#
        guard let regex = try? NSRegularExpression(pattern: pattern),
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
        let nameParts = adminNickname.split(separator: "_").map(String.init)
        guard nameParts.count >= 2 else { return nil }
        let signature = String(nameParts[0].prefix(1)).uppercased() + "." + nameParts.dropFirst().joined(separator: "_")
        let args = match.range(at: 5).location == NSNotFound ? "" : (Range(match.range(at: 5), in: line).map { String(line[$0]).trimmingCharacters(in: .whitespacesAndNewlines) } ?? "")
        let command: String
        if ["jail", "mute", "ban"].contains(commandName) {
            let argsPattern = #"^(\d{1,12})\s+(\d+)\s+(.+)$"#
            guard let argsRegex = try? NSRegularExpression(pattern: argsPattern),
                  let argsMatch = argsRegex.firstMatch(in: args, range: NSRange(args.startIndex..<args.endIndex, in: args)),
                  let idRange = Range(argsMatch.range(at: 1), in: args),
                  let timeRange = Range(argsMatch.range(at: 2), in: args),
                  let reasonRange = Range(argsMatch.range(at: 3), in: args) else { return nil }
            let targetID = String(args[idRange])
            let time = String(args[timeRange])
            let reason = String(args[reasonRange]).trimmingCharacters(in: .whitespacesAndNewlines)
            guard Int(targetID).map({ $0 > 0 }) == true,
                  Int(time).map({ $0 > 0 }) == true,
                  reason.range(of: #"^[A-Za-z][A-Za-z0-9 ,.!?'_-]*$"#, options: .regularExpression) != nil else { return nil }
            command = "/\(commandName) \(targetID) \(time) \(reason) | \(signature)"
        } else if ["unjail", "unmute"].contains(commandName) {
            guard args.range(of: #"^\d{1,12}$"#, options: .regularExpression) != nil,
                  Int(args).map({ $0 > 0 }) == true else { return nil }
            command = "/\(commandName) \(args)"
        } else {
            guard args.range(of: #"^[A-Za-z][A-Za-z0-9]*(?:_[A-Za-z][A-Za-z0-9]*)+$"#, options: .regularExpression) != nil else { return nil }
            command = "/unban \(args)"
        }
        let normalized = line.lowercased().split(whereSeparator: { $0.isWhitespace }).joined(separator: " ")
        var hash: UInt32 = 2166136261
        for byte in normalized.utf8 { hash ^= UInt32(byte); hash = hash &* 16777619 }
        let fingerprint = String(format: "%08x", hash)
        return (admLevel, adminNickname, adminID, commandName, command,
                ["jail", "mute", "ban"].contains(commandName) ? "Выдать наказание по форме админа" : "Снять наказание по форме админа",
                fingerprint)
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
        let pattern = #"^\s*\[?(\d{1,2}:\d{2}(?::\d{2})?)\]?\s+([\p{L}\p{N}_.-]{1,32})\[(\d{1,12})\]\s+(.{1,500}?)\s*$"#
        guard let regex = try? NSRegularExpression(pattern: pattern) else {
            recordTrackerDiagnostic(defaults, "Отклонено: не удалось создать регулярное выражение структуры.")
            return
        }
        var acceptedLines: [String] = []
        var acceptedConfidences: [Double] = []
        for observation in observations {
            guard let candidate = observation.topCandidates(1).first else { continue }
            let line = candidate.string
            let fullRange = NSRange(line.startIndex..<line.endIndex, in: line)
            guard let match = regex.firstMatch(in: line, range: fullRange),
                  let nickRange = Range(match.range(at: 2), in: line),
                  let idRange = Range(match.range(at: 3), in: line),
                  Int(line[idRange]).map({ $0 > 0 }) == true,
                  let textRange = Range(match.range(at: 4), in: line) else {
                if line.range(of: #"\d{1,2}:\d{2}.*\[[0-9]+\]"#, options: .regularExpression) != nil {
                    recordTrackerDiagnostic(defaults, "Отклонено: структура не совпала: \(line)")
                }
                continue
            }
            guard let nickObservation = try? candidate.boundingBox(for: nickRange),
                  let textObservation = try? candidate.boundingBox(for: textRange) else {
                recordTrackerDiagnostic(defaults, "Отклонено: рамки ника/текста не получены: \(line)")
                continue
            }
            let nickRect = nickObservation.boundingBox
            let textRect = textObservation.boundingBox
            guard let fractions = colorFractions(pixelBuffer: pixelBuffer, redRect: nickRect, yellowRect: textRect) else {
                recordTrackerDiagnostic(defaults, "Отклонено: кадр/цвет недоступен: \(line)")
                continue
            }
            guard fractions.red >= TrackerColorThresholds.minimumRedFraction,
                  fractions.yellow >= TrackerColorThresholds.minimumYellowFraction else {
                recordTrackerDiagnostic(defaults, String(format: "Отклонено: red=%.3f (min %.3f), yellow=%.3f (min %.3f): %@",
                    fractions.red, TrackerColorThresholds.minimumRedFraction,
                    fractions.yellow, TrackerColorThresholds.minimumYellowFraction, line))
                continue
            }
            acceptedLines.append(line)
            acceptedConfidences.append(Double(candidate.confidence))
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
        defaults.set(Array(entries.suffix(100)), forKey: "gtiTrackerColorDiagnostics")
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


    private func rememberPunishmentLookupBaseline(_ observations: [VNRecognizedTextObservation]) {
        let pattern = #"^\s*(?:\[?\d{1,2}:\d{2}(?::\d{2})?\]?\s+)?([\p{L}\p{N}_.-]{1,32})\[(\d{1,12})\]\s*[:：]?\s*(.{1,500}?)\s*$"#
        guard let regex = try? NSRegularExpression(pattern: pattern) else { return }
        for observation in observations {
            guard let line = observation.topCandidates(1).first?.string else { continue }
            let range = NSRange(line.startIndex..<line.endIndex, in: line)
            guard let match = regex.firstMatch(in: line, range: range),
                  let nickRange = Range(match.range(at: 1), in: line),
                  let idRange = Range(match.range(at: 2), in: line),
                  let bodyRange = Range(match.range(at: 3), in: line) else { continue }
            let id = String(line[idRange])
            let nickname = String(line[nickRange]).lowercased()
            let body = String(line[bodyRange]).trimmingCharacters(in: .whitespacesAndNewlines)
            punishmentLookupBaselineReports[id + "|" + nickname] = body
        }
    }
    private func normalizePunishmentQuestion(_ value: String) -> String {
        return value.precomposedStringWithCompatibilityMapping
            .lowercased(with: Locale(identifier: "ru_RU"))
            .replacingOccurrences(of: "ё", with: "е")
            .replacingOccurrences(of: "[^\\p{L}\\p{N}_]+", with: " ", options: .regularExpression)
            .split(whereSeparator: { $0.isWhitespace }).joined(separator: " ")
    }

    private func isPunishmentQuestion(_ input: String) -> Bool {
        let value = normalizePunishmentQuestion(input)
        guard !value.isEmpty else { return false }
        let padded = " " + value + " "
        let hasQuestionForm = input.contains("?") || input.contains("？") ||
            [" ли ", " какое ", " какой ", " какая ", " почему ", " сколько ", " за что ", " когда ", " у меня есть ", " на мне есть "].contains(where: { padded.contains($0) })
        guard hasQuestionForm else { return false }
        let patterns = [
            "(есть ли|имеется ли).{0,35}(наказан|мут|mute|джайл|jail|бан|ban)",
            "(какое|какой|какая|какие).{0,30}(наказан|мут|mute|джайл|jail|бан|ban)",
            "(у меня|на мне).{0,30}(наказан|мут|mute|джайл|jail|бан|ban)",
            "(за что).{0,35}(в тюрьме|в jail|в джайле|в муте|в мьюте|в бане)",
            "сколько.{0,30}(еще|мне|надо|нужно)?.{0,20}(сидеть|осталось|остался|осталась)",
            "почему.{0,30}(в муте|в мьюте|в бане|в джайле|в jail|в тюрьме)",
            "(наказан|мут|mute|джайл|jail|бан|ban).{0,30}(у меня|на мне|мне)",
            "когда.{0,30}(размут|выйду|выпустят|закончится)"
        ]
        return patterns.contains { pattern in
            (try? NSRegularExpression(pattern: pattern, options: [.caseInsensitive]))?
                .firstMatch(in: value, range: NSRange(value.startIndex..<value.endIndex, in: value)) != nil
        }
    }

    // Placeholder patterns until the user supplies an actual /getinfo screen sample.
    // The target ID is mandatory so one player's response cannot update another player's button.
    private func parsePunishmentInfo(_ text: String, expectedID: String) -> (hasPunishment: Bool, punishment: String, duration: String)? {
        guard expectedID.range(of: #"^\d{1,12}$"#, options: .regularExpression) != nil,
              Int(expectedID).map({ $0 > 0 }) == true else { return nil }
        let escapedID = NSRegularExpression.escapedPattern(for: expectedID)
        let idPatterns = [
            "(?:player\\s*id|игрок\\s*id|id\\s*игрока|id)\\s*[:#=]?\\s*" + escapedID + "\\b",
            "(?:игрок|player)[^\\n]{0,80}\\[" + escapedID + "\\]"
        ]
        let hasMatchingID = idPatterns.contains { pattern in
            (try? NSRegularExpression(pattern: pattern, options: [.caseInsensitive]))?
                .firstMatch(in: text, range: NSRange(text.startIndex..<text.endIndex, in: text)) != nil
        }
        guard hasMatchingID else { return nil }
        if let noPunishment = try? NSRegularExpression(pattern: "(?:наказаний\\s+нет|нет\\s+наказани[йя]|no\\s+punishments|punishment\\s*:\\s*none)", options: [.caseInsensitive]),
           noPunishment.firstMatch(in: text, range: NSRange(text.startIndex..<text.endIndex, in: text)) != nil {
            return (false, "", "")
        }
        func capture(_ pattern: String) -> String? {
            guard let regex = try? NSRegularExpression(pattern: pattern, options: [.caseInsensitive]),
                  let match = regex.firstMatch(in: text, range: NSRange(text.startIndex..<text.endIndex, in: text)),
                  match.numberOfRanges > 1, let range = Range(match.range(at: 1), in: text) else { return nil }
            return String(text[range]).trimmingCharacters(in: .whitespacesAndNewlines)
        }
        guard let punishment = capture("(?:наказание|punishment|тип наказания|тип)\\s*[:：]\\s*(jail|mute|ban|джайл|мут|бан|[a-zа-я_-]+)"),
              let duration = capture("(?:срок|время|duration|time left|осталось)\\s*[:：]\\s*([^\\r\\n,;]+)") else { return nil }
        return (true, punishment, duration)
    }

    private func detectPunishmentLookup(_ observations: [VNRecognizedTextObservation], defaults: UserDefaults, capturedAt: TimeInterval, pixelBuffer: CVPixelBuffer) {
        var queue = defaults.array(forKey: "gtiPunishmentLookupQueue") as? [[String: Any]] ?? []
        let questionPattern = #"^\s*(?:\[?\d{1,2}:\d{2}(?::\d{2})?\]?\s+)?([\p{L}\p{N}_.-]{1,32})\[(\d{1,12})\]\s*[:：]\s*(.{3,500}?)\s*$"#
        var changed = false
        if punishmentLookupBaselineReady, let regex = try? NSRegularExpression(pattern: questionPattern) {
            for observation in observations {
                guard let candidate = observation.topCandidates(1).first else { continue }
                let line = candidate.string
                let range = NSRange(line.startIndex..<line.endIndex, in: line)
                guard let match = regex.firstMatch(in: line, range: range),
                      let nickRange = Range(match.range(at: 1), in: line),
                      let idRange = Range(match.range(at: 2), in: line),
                      let bodyRange = Range(match.range(at: 3), in: line) else { continue }
                let nickname = String(line[nickRange])
                let id = String(line[idRange])
                let body = String(line[bodyRange]).trimmingCharacters(in: .whitespacesAndNewlines)
                guard Int(id).map({ $0 > 0 }) == true, isPunishmentQuestion(body),
                      let nickBox = try? candidate.boundingBox(for: nickRange),
                      let bodyBox = try? candidate.boundingBox(for: bodyRange),
                      let fractions = colorFractions(pixelBuffer: pixelBuffer, redRect: nickBox.boundingBox, yellowRect: bodyBox.boundingBox),
                      fractions.red >= TrackerColorThresholds.minimumRedFraction,
                      fractions.yellow >= TrackerColorThresholds.minimumYellowFraction else { continue }
                let key = id + "|" + nickname.lowercased()
                if let baselineBody = punishmentLookupBaselineReports[key], body.hasPrefix(baselineBody) || baselineBody.hasPrefix(body) { continue }
                if let previous = punishmentQuestionStability[key], body == previous.text || body.hasPrefix(previous.text) || previous.text.hasPrefix(body) {
                    let bestBody = body.count >= previous.text.count ? body : previous.text
                    let hits = previous.hits + 1
                    punishmentQuestionStability[key] = (bestBody, hits, previous.stableSince)
                    guard hits >= 3, capturedAt - previous.stableSince >= 0.55 else { continue }
                    let fingerprint = reportHash(id: id, nickname: nickname, text: bestBody)
                    guard !queue.contains(where: { ($0["fingerprint"] as? String) == fingerprint }) else { continue }
                    queue.append(["id": id, "nickname": nickname, "text": bestBody, "fingerprint": fingerprint, "stage": "step1", "createdAt": capturedAt, "punishment": "", "duration": ""])
                    changed = true
                } else {
                    punishmentQuestionStability[key] = (body, 1, capturedAt)
                }
            }
        }
        let text = observations.compactMap { $0.topCandidates(1).first?.string }.joined(separator: "\n")
        for index in queue.indices {
            let baselineOCR = queue[index]["requestBaselineOCR"] as? String ?? ""
            guard (queue[index]["stage"] as? String) == "waiting",
                  let id = queue[index]["id"] as? String,
                  capturedAt >= (queue[index]["requestedAt"] as? Double ?? 0),
                  text != baselineOCR,
                  let parsed = parsePunishmentInfo(text, expectedID: id) else { continue }
            queue[index]["stage"] = "ready"
            queue[index]["hasPunishment"] = parsed.hasPunishment
            queue[index]["punishment"] = parsed.punishment
            queue[index]["duration"] = parsed.duration
            queue[index]["infoObservedAt"] = capturedAt
            changed = true
        }
        if !queue.isEmpty && (changed || defaults.array(forKey: "gtiPunishmentLookupQueue")?.count != queue.count) {
            defaults.set(Array(queue.suffix(20)), forKey: "gtiPunishmentLookupQueue")
            defaults.set(UUID().uuidString, forKey: "gtiPunishmentLookupVersion")
            defaults.synchronize()
        }
    }
    private func detectReports(in frameText: String, defaults: UserDefaults, capturedAt: TimeInterval, confidence: Double, lineConfidences: [Double]) {
        guard defaults.bool(forKey: "gtiTrackerEnabled") else { return }
        let sensitivity = defaults.string(forKey: "gtiTrackerSensitivity") ?? "high"
        let threshold: Double = sensitivity == "normal" ? 0.35 : (sensitivity == "maximum" ? 0.55 : 0.40)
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
            pattern: "\\[\\s*🟢?\\s*вы не ответили на репорт\\s*\\]\\s*[:：-]\\s*\\[\\s*([\\p{L}\\p{N}_.-]{1,32})\\s*\\]\\s*\\[\\s*(\\d{1,12})\\s*\\]\\s*[:：;-]\\s*\\[\\s*(.{1,500}?)\\s*\\]",
            options: [.caseInsensitive]
        )
        let reportLinePattern = try? NSRegularExpression(
            pattern: #"^\s*\[?(\d{1,2}:\d{2}(?::\d{2})?)\]?\s+([\p{L}\p{N}_.-]{1,32})\[(\d{1,12})\]\s+(.{1,500})\s*$"#,
            options: [.caseInsensitive]
        )
        let headerOnlyPattern = try? NSRegularExpression(
            pattern: "^\\s*([\\p{L}\\p{N}_.-]{1,32})\\s*\\[\\s*(\\d{1,12})\\s*\\]\\s*[:：;]?\\s*$",
            options: [.caseInsensitive]
        )

        var parsedReports: [[String: Any]] = []
        var index = 0
        while index < lineEntries.count {
            let entry = lineEntries[index]
            index += 1
            let line = entry.text
            let range = NSRange(line.startIndex..<line.endIndex, in: line)
            let match = reportLinePattern?.firstMatch(in: line, range: range)
            var nickname = ""
            var playerID = ""
            var body = ""
            if let match, entry.confidence >= 0.16,
               let nickRange = Range(match.range(at: 2), in: line),
               let idRange = Range(match.range(at: 3), in: line),
               let bodyRange = Range(match.range(at: 4), in: line) {
                nickname = String(line[nickRange])
                playerID = String(line[idRange])
                body = String(line[bodyRange]).trimmingCharacters(in: .whitespacesAndNewlines)
            } else if let header = headerOnlyPattern?.firstMatch(in: line, range: range),
                      index < lineEntries.count,
                      lineEntries[index].confidence >= max(0.35, threshold * 0.75) {
                let nextLine = lineEntries[index].text.trimmingCharacters(in: .whitespacesAndNewlines)
                let nextRange = NSRange(nextLine.startIndex..<nextLine.endIndex, in: nextLine)
                if containsReportMarker(line) || containsReportMarker(nextLine),
                   !nextLine.isEmpty && headerOnlyPattern?.firstMatch(in: nextLine, range: nextRange) == nil,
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
            parsedReports.append([
                "nickname": nickname,
                "id": playerID,
                "text": body,
                "createdAt": capturedAt + Double(parsedReports.count) * 0.0001,
                "frameOrder": parsedReports.count,
                "confidence": entry.confidence
            ])
        }

        // Vision can expose a report line progressively (e.g. "пом" -> "помогите, нужна помощь").
        // Do not publish the first fragment. Wait until the same full body is stable across
        // multiple OCR frames and has not changed for at least 0.75 seconds.
        let candidateKeys = Set(parsedReports.map {
            "\(($0["id"] as? String ?? ""))|\(($0["nickname"] as? String ?? "").lowercased())"
        })
        for key in Array(reportStability.keys) where !candidateKeys.contains(key) {
            if let candidate = reportStability[key], capturedAt - candidate.stableSince > 3.0 {
                reportStability.removeValue(forKey: key)
            }
        }
        var stableReports: [[String: Any]] = []
        for report in parsedReports {
            let id = report["id"] as? String ?? ""
            let nickname = report["nickname"] as? String ?? ""
            let body = (report["text"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            let key = "\(id)|\(nickname.lowercased())"
            if let previous = reportStability[key] {
                // OCR text may grow while Vision finishes reading the same line.
                // Keep the longest prefix-compatible version instead of resetting
                // the stability counter on every small OCR improvement.
                if body == previous.text || body.hasPrefix(previous.text) || previous.text.hasPrefix(body) {
                    let bestBody = body.count >= previous.text.count ? body : previous.text
                    let hits = previous.hits + 1
                    reportStability[key] = (bestBody, hits, previous.stableSince)
                    if hits >= 3 && capturedAt - previous.stableSince >= 0.55 {
                        var stableReport = report
                        stableReport["text"] = bestBody
                        stableReports.append(stableReport)
                    }
                } else {
                    reportStability[key] = (body, 1, capturedAt)
                }
            } else {
                reportStability[key] = (body, 1, capturedAt)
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
                    body.count > oldText.count && body.hasPrefix(oldText)
            }) {
                queue[existingIndex]["text"] = body
                queue[existingIndex]["confidence"] = report["confidence"]
                knownHashes.insert(hash)
                queueChanged = true
                continue
            }
            // A handled fingerprint suppresses only this exact report.
            // Suppressing by player identity would hide every later report from that player.
            guard !handled.contains(where: { ($0["hash"] as? String) == hash }),
                  knownHashes.insert(hash).inserted else { continue }
            var item = report
            item["status"] = "unanswered"
            queue.append(item)
            newReports.append(item)
            queueChanged = true
        }

        if queueChanged {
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

        // Only newly enqueued report lines can create lookup buttons. Existing OCR lines
        // and duplicate fingerprints are already excluded by the report queue above.
        var lookupQueue = defaults.array(forKey: "gtiPunishmentLookupQueue") as? [[String: Any]] ?? []
        var lookupChanged = false
        if punishmentLookupBaselineReady {
        for report in newReports {
            let body = report["text"] as? String ?? ""
            guard isPunishmentQuestion(body) else { continue }
            let id = report["id"] as? String ?? ""
            let nickname = report["nickname"] as? String ?? ""
            let baselineKey = id + "|" + nickname.lowercased()
            if let baselineBody = punishmentLookupBaselineReports[baselineKey], body.hasPrefix(baselineBody) || baselineBody.hasPrefix(body) { continue }
            let fingerprint = reportHash(id: id, nickname: nickname, text: body)
            guard !lookupQueue.contains(where: { ($0["fingerprint"] as? String) == fingerprint }) else { continue }
            lookupQueue.append([
                "id": id, "nickname": nickname, "text": body,
                "fingerprint": fingerprint, "stage": "step1",
                "createdAt": capturedAt, "punishment": "", "duration": ""
            ])
            lookupChanged = true
        }
        }
        if lookupChanged {
            defaults.set(Array(lookupQueue.suffix(20)), forKey: "gtiPunishmentLookupQueue")
            defaults.set(UUID().uuidString, forKey: "gtiPunishmentLookupVersion")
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
