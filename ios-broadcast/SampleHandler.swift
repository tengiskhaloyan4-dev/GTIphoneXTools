import Foundation
import ReplayKit
import Vision
import CoreMedia
import CoreVideo

final class SampleHandler: RPBroadcastSampleHandler {
    private let baseAppGroup = "group.com.gtiphonextools.shared"
    private var lastOCRAt: TimeInterval = 0
    private var lastRecognizedText = ""
    private var frameCount = 0

    private var appGroupIdentifier: String {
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
            return baseAppGroup
        }
        return "\(baseAppGroup).\(teamID)"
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

    private func recordError(_ message: String) {
        guard let defaults = sharedDefaults() else { return }
        defaults.set("error", forKey: "gtiBroadcastStatus")
        defaults.set(message, forKey: "gtiBroadcastLastError")
        defaults.synchronize()
    }
}
