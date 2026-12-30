
import UIKit
import ReplayKit

private struct TeleportMapCoordinate: Decodable {
    let id: Int
    let x: Double
    let y: Double
    let z: Double
}

private struct TeleportMapBoundaryPoint: Decodable {
    let x: Double
    let y: Double
}

private struct TeleportMapCalibration: Decodable {
    let referenceImageSize: Double
    let androidSourceImageSize: Double
    let iosToAndroidHomography: [Double]
    let androidPixelToWorld: [Double]
}

private struct TeleportMapData: Decodable {
    let schemaVersion: Int
    let calibration: TeleportMapCalibration
    let coordinates: [TeleportMapCoordinate]
    let playableArea: [TeleportMapBoundaryPoint]
}

final class KeyboardViewController: UIInputViewController {
    // BariStore provisions App Groups with the Apple Team ID appended.
    // Resolve the installed identifier from this extension's signed bundle ID.
    private var appGroup: String {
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

    private var broadcastExtensionIdentifier: String {
        let bundleID = Bundle.main.bundleIdentifier ?? ""
        let prefix = "com.gtiphonextools.app."
        let components = bundleID.hasPrefix(prefix)
            ? bundleID.dropFirst(prefix.count).split(separator: ".")
            : []
        if let teamID = components.first(where: {
            $0.count == 10 && $0 == $0.uppercased() && $0.allSatisfy({ $0.isLetter || $0.isNumber })
        }) {
            return "com.gtiphonextools.app.\(teamID).broadcast"
        }
        return "com.gtiphonextools.app.broadcast"
    }

    private let categoryTabs: [(String, String)] = [
        ("Обычный", "commands"),
        ("Admin", "admin"),
        ("Наказания", "punishment"),
        ("Fam-War", "famwar"),
        ("Teleport", "teleport"),
        ("Трекер", "tracker")
    ]

    private var isHolidayTheme: Bool { Calendar.current.component(.month, from: Date()) == 12 }

    private var selectedCategory = "commands"
    private var quickValues: [String: String] = [
        "id": "", "time": "", "inicial": ""
    ]
    private var activeQuickField = ""
    private var isShifted = false
    private var isNumbers = false
    private var smartMode = false
    private var smartCommand: [String: Any]?
    private var smartFields: [(token: String, key: String, optional: Bool)] = []
    private var smartValues: [String: String] = [:]
    private var smartFieldIndex = 0
    private var smartInput = ""
    private var pendingSpectateID: String?
    private var keyboardHeight: CGFloat = 225
    // Space reserved below the typing row for iOS-owned globe/dictation controls.
    // Keep this small (0–8 pt) unless device testing shows overlap with iOS controls.
    private let bottomSystemInset: CGFloat = 6
    private var adminLevel: Int = 1
    private var keyboardHeightConstraint: NSLayoutConstraint?
    private var sharedSettingsTimer: Timer?
    private var trackerRefreshWorkItem: DispatchWorkItem?
    private var lastSeenSyncVersion: String?
    private var lastSeenTrackerSyncVersion: String?
    private var lastSeenAdminActionsVersion: String?
    private var trackerAdminActions: [[String: Any]] = []
    private var lastTrackerBroadcastLive = false
    private var lastVideoRecordingUIState = ""
    private let trackerStateQueue = DispatchQueue(label: "com.gtiphonextools.keyboard.tracker-state", qos: .userInitiated)
    private let sharedSettingsQueue = DispatchQueue(label: "com.gtiphonextools.keyboard.shared-settings", qos: .utility)
    private var lastSyncDiagnostic = ""
    private var lastSharedCommands = ""
    private var cachedCommandsJSON = ""
    private var cachedCommandsVersion = ""
    private var cachedCommandsObject: [String: [[String: Any]]] = [:]
    private var lastTrackerReport = ""
    private var trackerReport: [String: Any]?
    private var trackerActionsExpanded = false
    private weak var videoRecordingButton: UIButton?
    private weak var videoRecordingStatusLabel: UILabel?
    private weak var trackerIdleLabel: UILabel?
    private weak var keyboardBodyScroll: UIScrollView?
    private weak var keyboardContentStack: UIStackView?
    private weak var keyboardFixedTypingStack: UIStackView?
    private weak var keyboardBottomTypingStack: UIStackView?
    private weak var keyboardBrandButton: UIButton?
    private var keyboardCategoryButtons: [String: UIButton] = [:]
    private weak var broadcastPickerView: RPSystemBroadcastPickerView?
    private var selectedMapCommand: String?
    private var mapCoordinateLabel: UILabel?
    private var mapInsertButton: UIButton?
    private weak var teleportMapImageView: UIImageView?
    private weak var teleportMapScrollView: UIScrollView?
    private var teleportMapZoomScale: CGFloat = 1
    private lazy var teleportMapData = loadTeleportMapData()

    private let letters = [
        ["q","w","e","r","t","y","u","i","o","p"],
        ["a","s","d","f","g","h","j","k","l"],
        ["⇧","z","x","c","v","b","n","m","⌫"]
    ]

    private let numbers = [
        ["1","2","3","4","5","6","7","8","9","0"],
        ["@","#","$","&","-","+","(",")","/","*"],
        ["⇧","=","_",":",";","!","?","⌫"]
    ]

    override func viewDidLoad() {
        super.viewDidLoad()
        view.insetsLayoutMarginsFromSafeArea = false
        view.layoutMargins = .zero
        let keyboardBackground = isHolidayTheme
            ? UIColor(red: 0.012, green: 0.075, blue: 0.045, alpha: 1)
            : UIColor(red: 0.008, green: 0.024, blue: 0.067, alpha: 1)
        view.backgroundColor = keyboardBackground
        view.isOpaque = true
        if let inputView = view as? UIInputView {
            inputView.backgroundColor = keyboardBackground
            inputView.isOpaque = true
        }
        if FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: appGroup) != nil,
           let shared = UserDefaults(suiteName: appGroup) {
            shared.set(true, forKey: "gtiKeyboardWasLaunched")
            shared.set(hasFullAccess, forKey: "gtiKeyboardHasFullAccess")
            shared.set(Date().timeIntervalSince1970, forKey: "gtiKeyboardLastSeenAt")
            shared.synchronize()
        }
        selectedMapCommand = UserDefaults.standard.string(forKey: "lastSelectedMapCommand")
        let defaults = UserDefaults(suiteName: appGroup)
        let savedLevel = defaults?.integer(forKey: "adminLevel") ?? 1
        adminLevel = min(max(savedLevel == 0 ? 1 : savedLevel, 1), 5)
        applySavedKeyboardHeight()
        buildKeyboard()
    }

    override func viewWillAppear(_ animated: Bool) {
        super.viewWillAppear(animated)

        // Refresh the setup handshake every time the keyboard becomes active.
        // This lets the host app observe a Full Access change after returning from Settings.
        if FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: appGroup) != nil,
           let shared = UserDefaults(suiteName: appGroup) {
            shared.set(true, forKey: "gtiKeyboardWasLaunched")
            shared.set(hasFullAccess, forKey: "gtiKeyboardHasFullAccess")
            shared.set(Date().timeIntervalSince1970, forKey: "gtiKeyboardLastSeenAt")
            shared.synchronize()
        }

        // The keyboard UI and its height are initialized in viewDidLoad.
        // Rebuilding the entire input view during the system's keyboard
        // transition can interrupt activation and make iOS dismiss it.
        // Keep this lifecycle callback limited to starting shared-data sync.
        startSharedSettingsWatcher()
    }

    override func viewWillDisappear(_ animated: Bool) {
        super.viewWillDisappear(animated)
        sharedSettingsTimer?.invalidate()
        sharedSettingsTimer = nil
        trackerRefreshWorkItem?.cancel()
        trackerRefreshWorkItem = nil
    }

    private func startSharedSettingsWatcher() {
        sharedSettingsTimer?.invalidate()
        lastSeenSyncVersion = nil
        lastSeenTrackerSyncVersion = nil

        let timer = Timer(timeInterval: 0.5, repeats: true) { [weak self] _ in
            guard let self else { return }
            guard FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: self.appGroup) != nil,
                  let defaults = UserDefaults(suiteName: self.appGroup) else {
                self.logSyncDiagnostic("App Group container unavailable: bundle=\(Bundle.main.bundleIdentifier ?? "unknown"), group=\(self.appGroup)")
                return
            }

            // The main-thread timer reads only small state/version values. Payload
            // parsing and queue filtering run on a serial utility queue.
            let syncVersion = defaults.string(forKey: "syncVersion") ?? ""
            if self.lastSeenSyncVersion != syncVersion {
                self.lastSeenSyncVersion = syncVersion
                self.sharedSettingsQueue.async { [weak self] in
                    guard let self else { return }
                    let commands = defaults.string(forKey: "commands") ?? ""
                    let storedLevel = defaults.integer(forKey: "adminLevel")
                    let normalizedLevel = min(max(storedLevel == 0 ? 1 : storedLevel, 1), 5)
                    let decodedCommands = commands.data(using: .utf8).flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: [[String: Any]]] }
                    var diagnosticsChanged = false
                    if let decodedCommands, !syncVersion.isEmpty, defaults.string(forKey: "keyboardAckVersion") != syncVersion {
                        defaults.set(decodedCommands.values.reduce(0) { $0 + $1.count }, forKey: "keyboardCommandsCount")
                        defaults.set(syncVersion, forKey: "keyboardAckVersion")
                        defaults.set(Date().timeIntervalSince1970, forKey: "keyboardLastReadAt")
                        defaults.set(normalizedLevel, forKey: "keyboardLastReadLevel")
                        diagnosticsChanged = true
                    }
                    let readStatus: String
                    if commands.isEmpty { readStatus = "commands_missing" }
                    else if decodedCommands == nil { readStatus = "commands_invalid_json" }
                    else if syncVersion.isEmpty { readStatus = "sync_version_missing" }
                    else if defaults.string(forKey: "keyboardAckVersion") == syncVersion { readStatus = "acknowledged" }
                    else { readStatus = "payload_read_ack_pending" }
                    let bundleIdentifier = Bundle.main.bundleIdentifier ?? ""
                    if defaults.string(forKey: "keyboardBundleIdentifier") != bundleIdentifier { defaults.set(bundleIdentifier, forKey: "keyboardBundleIdentifier"); diagnosticsChanged = true }
                    if defaults.string(forKey: "keyboardAppGroupIdentifier") != self.appGroup { defaults.set(self.appGroup, forKey: "keyboardAppGroupIdentifier"); diagnosticsChanged = true }
                    if !defaults.bool(forKey: "keyboardContainerAvailable") { defaults.set(true, forKey: "keyboardContainerAvailable"); diagnosticsChanged = true }
                    if defaults.string(forKey: "keyboardLastReadStatus") != readStatus { defaults.set(readStatus, forKey: "keyboardLastReadStatus"); diagnosticsChanged = true }
                    if diagnosticsChanged { defaults.set(Date().timeIntervalSince1970, forKey: "keyboardDiagnosticsUpdatedAt") }
                    DispatchQueue.main.async {
                        guard self.sharedSettingsTimer != nil else { return }
                        let commandsChanged = commands != self.lastSharedCommands
                        if commandsChanged { self.lastSharedCommands = commands }
                        let normalizedHeight = 225
                        let heightChanged = CGFloat(normalizedHeight) != self.keyboardHeight
                        let adminLevelChanged = normalizedLevel != self.adminLevel
                        if adminLevelChanged { self.adminLevel = normalizedLevel }
                        if heightChanged { self.applySavedKeyboardHeight() }
                        if commandsChanged || heightChanged || adminLevelChanged { self.buildKeyboard() }
                        self.logSyncDiagnostic("Read stage=\(readStatus), bundle=\(bundleIdentifier), group=\(self.appGroup), commands=\(decodedCommands?.values.reduce(0) { $0 + $1.count } ?? 0)")
                    }
                }
            }

            let trackerVersion = defaults.string(forKey: "trackerSyncVersion") ?? ""
            let trackerEnabled = defaults.bool(forKey: "gtiTrackerEnabled")
            let broadcastStatus = defaults.string(forKey: "gtiBroadcastStatus") ?? "waiting"
            let lastFrameAt = defaults.double(forKey: "gtiBroadcastLastFrameAt")
            let now = Date().timeIntervalSince1970
            let trackerStartedAt = defaults.double(forKey: "trackerStartedAt")
            let lastReportAt = defaults.double(forKey: "gtiTrackerLastReportAt")
            let idleSince = lastReportAt > 0 ? lastReportAt : trackerStartedAt
            let idleSeconds = trackerEnabled && idleSince > 0 ? max(0, Int(now - idleSince)) : 0
            DispatchQueue.main.async {
                guard self.sharedSettingsTimer != nil, self.selectedCategory == "tracker" else { return }
                self.trackerIdleLabel?.text = String(format: "🔴 Нет активных репортов\n⏰ Ожидание нового обращения — %02d:%02d:%02d", idleSeconds / 3600, (idleSeconds % 3600) / 60, idleSeconds % 60)
            }
            let trackerLive = trackerEnabled && broadcastStatus == "broadcasting" && lastFrameAt > 0 && now - lastFrameAt < 8
            if self.lastSeenTrackerSyncVersion != trackerVersion || self.lastTrackerBroadcastLive != trackerLive {
                self.lastSeenTrackerSyncVersion = trackerVersion
                self.lastTrackerBroadcastLive = trackerLive
                self.trackerStateQueue.async { [weak self] in
                    guard let self else { return }
                    let report = trackerLive ? self.latestTrackerReportPayload(from: defaults) : ""
                    let decodedReport = self.decodeTrackerReport(report)
                    if !trackerVersion.isEmpty && defaults.string(forKey: "keyboardTrackerAckVersion") != trackerVersion {
                        defaults.set(trackerVersion, forKey: "keyboardTrackerAckVersion")
                        defaults.set(now, forKey: "keyboardTrackerLastReadAt")
                        defaults.set(decodedReport?["id"] as? String ?? "", forKey: "keyboardTrackerLastReadReportID")
                    }
                    DispatchQueue.main.async {
                        guard self.sharedSettingsTimer != nil else { return }
                        if report != self.lastTrackerReport {
                            self.lastTrackerReport = report
                            self.trackerReport = decodedReport
                            self.trackerActionsExpanded = false
                            if self.selectedCategory == "tracker" { self.scheduleTrackerKeyboardRefresh() }
                        }
                    }
                }
            }


            let adminActionsVersion = defaults.string(forKey: "gtiAdminActionsVersion") ?? ""
            if self.lastSeenAdminActionsVersion != adminActionsVersion {
                self.lastSeenAdminActionsVersion = adminActionsVersion
                self.trackerStateQueue.async { [weak self] in
                    guard let self else { return }
                    let actions = defaults.array(forKey: "gtiAdminActionQueue") as? [[String: Any]] ?? []
                    DispatchQueue.main.async {
                        guard self.sharedSettingsTimer != nil else { return }
                        self.trackerAdminActions = Array(actions.filter { ($0["stage"] as? String) != "closed" }.suffix(10))
                        if self.selectedCategory == "tracker" { self.scheduleTrackerKeyboardRefresh() }
                    }
                }
            }

            let videoEnabled = defaults.bool(forKey: "gtiVideoRecordingEnabled")
            let recordingRequestedAt = defaults.double(forKey: "gtiRecordingStartRequestedAt")
            if videoEnabled, recordingRequestedAt > 0,
               now - recordingRequestedAt >= 45 {
                let message = "Трансляция не запущена. Запусти GT Screen Tracker и подтверди системный запрос iOS; REC остановлен."
                defaults.set(false, forKey: "gtiVideoRecordingEnabled")
                defaults.set(0.0, forKey: "gtiRecordingStartRequestedAt")
                defaults.set("failed", forKey: "gtiRecordingStatus")
                defaults.set(message, forKey: "gtiRecordingLastError")
                defaults.synchronize()
                self.showKeyboardNotice(message)
            }
            let lastVideoFrameAt = defaults.double(forKey: "gtiBroadcastLastVideoFrameAt")
            let videoLive = broadcastStatus == "broadcasting" && lastVideoFrameAt > 0 && now - lastVideoFrameAt < 8
            let recordingStatus = defaults.string(forKey: "gtiRecordingStatus") ?? "waiting"
            let recordingError = defaults.string(forKey: "gtiRecordingLastError") ?? ""
            let videoUIState = "\(defaults.bool(forKey: "gtiVideoRecordingEnabled"))|\(videoLive)|\(recordingStatus)|\(recordingError)"
            if videoUIState != self.lastVideoRecordingUIState {
                self.lastVideoRecordingUIState = videoUIState
                self.updateVideoRecordingUI(enabled: defaults.bool(forKey: "gtiVideoRecordingEnabled"), live: videoLive)
            }
        }
        RunLoop.main.add(timer, forMode: .common)
        sharedSettingsTimer = timer
    }

    private func scheduleTrackerKeyboardRefresh() {
        trackerRefreshWorkItem?.cancel()
        let work = DispatchWorkItem { [weak self] in
            guard let self, self.selectedCategory == "tracker", self.isViewLoaded else { return }
            self.buildKeyboard()
        }
        trackerRefreshWorkItem = work
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.35, execute: work)
    }

    private func latestTrackerReportPayload(from defaults: UserDefaults) -> String {
        guard defaults.object(forKey: "gtiTrackerNativeQueue") != nil else { return "" }
        let queue = defaults.array(forKey: "gtiTrackerNativeQueue") as? [[String: Any]] ?? []
        let now = Date().timeIntervalSince1970
        let handled = Set(
            (defaults.array(forKey: "gtiTrackerHandledFingerprints") as? [[String: Any]] ?? [])
                .filter { now - ($0["timestamp"] as? Double ?? 0) < 30 * 24 * 60 * 60 }
                .compactMap { $0["hash"] as? String }
        )
        let pending = queue.filter { item in
            guard (item["status"] as? String ?? "unanswered") == "unanswered" else { return false }
            let fingerprint = trackerFingerprint(id: item["id"] as? String ?? "", nickname: item["nickname"] as? String ?? "", text: item["text"] as? String ?? "")
            return !handled.contains(fingerprint)
        }
        guard let next = pending.min(by: {
            let leftSkipped = ($0["skippedAt"] as? Double) ?? 0
            let rightSkipped = ($1["skippedAt"] as? Double) ?? 0
            if (leftSkipped > 0) != (rightSkipped > 0) { return leftSkipped == 0 }
            return ($0["createdAt"] as? Double ?? 0) < ($1["createdAt"] as? Double ?? 0)
        }),
              let data = try? JSONSerialization.data(withJSONObject: next),
              let json = String(data: data, encoding: .utf8) else { return "" }
        return json
    }

    private func updateVideoRecordingUI(enabled: Bool, live: Bool) {
        let recordingStatus = UserDefaults(suiteName: appGroup)?.string(forKey: "gtiRecordingStatus") ?? "waiting"
        let recordingError = UserDefaults(suiteName: appGroup)?.string(forKey: "gtiRecordingLastError") ?? ""
        let isRecording = enabled && recordingStatus == "recording"
        videoRecordingButton?.setTitle(isRecording ? "■ СТОП ВИДЕО" : enabled ? "🎥 REC…" : "🎥 ВИДЕО REC", for: .normal)
        videoRecordingButton?.backgroundColor = enabled
            ? UIColor(red: 0.55, green: 0.08, blue: 0.12, alpha: 1)
            : UIColor(red: 0.02, green: 0.27, blue: 0.56, alpha: 1)
        if isRecording {
            videoRecordingStatusLabel?.text = live ? "Видеозапись включена" : "Нет свежих кадров ReplayKit"
        } else if enabled {
            videoRecordingStatusLabel?.text = live ? "Ожидание кадров ReplayKit…" : "Подтверди трансляцию в iOS"
        } else if recordingStatus == "stopping" {
            videoRecordingStatusLabel?.text = "Остановка записи…"
        } else if recordingStatus == "failed", !recordingError.isEmpty {
            videoRecordingStatusLabel?.text = String(recordingError.prefix(80))
        } else {
            videoRecordingStatusLabel?.text = "Видео выключено"
        }
        videoRecordingStatusLabel?.textColor = enabled
            ? UIColor(red: 0.45, green: 1, blue: 0.70, alpha: 1)
            : UIColor(white: 0.78, alpha: 1)
    }

    private func toggleVideoRecording() {
        guard FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: appGroup) != nil,
              let defaults = UserDefaults(suiteName: appGroup) else {
            showKeyboardNotice("Общая папка GTIphoneXTools недоступна. Проверь подпись приложения и клавиатуры.")
            return
        }
        let enabled = !defaults.bool(forKey: "gtiVideoRecordingEnabled")
        defaults.set(enabled, forKey: "gtiVideoRecordingEnabled")
        defaults.set(enabled ? "starting" : "stopping", forKey: "gtiRecordingStatus")
        defaults.set(enabled ? Date().timeIntervalSince1970 : 0.0, forKey: "gtiRecordingStartRequestedAt")
        let status = defaults.string(forKey: "gtiBroadcastStatus") ?? "waiting"
        let lastFrame = defaults.double(forKey: "gtiBroadcastLastVideoFrameAt")
        let live = status == "broadcasting" && Date().timeIntervalSince1970 - lastFrame < 8
        if enabled && !live {
            // A video-only broadcast must not enable OCR.
            defaults.set(false, forKey: "gtiTrackerEnabled")
        }
        defaults.synchronize()
        updateVideoRecordingUI(enabled: enabled, live: live)
        if enabled && !live {
            // This REC tap is an explicit user action: open Apple's confirmation.
            guard let picker = broadcastPickerView,
                  triggerBroadcastPicker(in: picker) else {
                defaults.set(false, forKey: "gtiVideoRecordingEnabled")
                defaults.set(0.0, forKey: "gtiRecordingStartRequestedAt")
                defaults.set("failed", forKey: "gtiRecordingStatus")
                defaults.set("Не удалось открыть системный запуск записи экрана. Нажми значок трансляции рядом с кнопкой REC.", forKey: "gtiRecordingLastError")
                defaults.synchronize()
                updateVideoRecordingUI(enabled: false, live: false)
                showKeyboardNotice("Не удалось открыть трансляцию. Нажми значок экрана рядом с Видео REC и выбери GT Screen Tracker.")
                return
            }
            showKeyboardNotice("Подтверди запуск GT Screen Tracker в системном окне iOS. После подтверждения начнётся запись MP4; Chat Tracker останется выключен.")
        }
    }

    private func triggerBroadcastPicker(in view: UIView) -> Bool {
        if let button = view as? UIButton {
            button.sendActions(for: .touchUpInside)
            return true
        }
        for child in view.subviews {
            if triggerBroadcastPicker(in: child) { return true }
        }
        return false
    }

    private func logSyncDiagnostic(_ message: String) {
        guard message != lastSyncDiagnostic else { return }
        lastSyncDiagnostic = message
        NSLog("GTIphonexTools keyboard sync: %@", message)
    }

    // Persist the last build step in the shared App Group so a keyboard
    // extension termination can be diagnosed from the app without a Mac.
    private func recordKeyboardBuildDiagnostic(_ stage: String, flush: Bool = false) {
        guard let defaults = UserDefaults(suiteName: appGroup) else {
            NSLog("GTIphonexTools keyboard build diagnostic unavailable: %@", stage)
            return
        }
        let timestamp = Date().timeIntervalSince1970
        defaults.set(stage, forKey: "keyboardBuildLastStage")
        defaults.set(timestamp, forKey: "keyboardBuildDiagnosticAt")
        var trail = defaults.array(forKey: "keyboardBuildDiagnosticTrail") as? [String] ?? []
        trail.append(String(format: "%.3f %@", timestamp, stage))
        defaults.set(Array(trail.suffix(80)), forKey: "keyboardBuildDiagnosticTrail")
        if flush { _ = defaults.synchronize() }
        NSLog("GTIphonexTools keyboard build: %@", stage)
    }

    private func updateCategoryTabAppearance() {
        for (key, button) in keyboardCategoryButtons {
            let tabColor: UIColor
            switch key {
            case "commands":
                tabColor = UIColor(red: 0.02, green: 0.72, blue: 1.0, alpha: 1)
            case "admin":
                tabColor = UIColor(red: 0.25, green: 0.48, blue: 1.0, alpha: 1)
            case "punishment":
                tabColor = UIColor(red: 1.0, green: 0.20, blue: 0.28, alpha: 1)
            case "famwar":
                tabColor = UIColor(red: 1.0, green: 0.48, blue: 0.08, alpha: 1)
            case "teleport":
                tabColor = UIColor(red: 0.68, green: 0.38, blue: 1.0, alpha: 1)
            default:
                tabColor = UIColor(red: 0.02, green: 0.72, blue: 1.0, alpha: 1)
            }
            let selected = selectedCategory == key
            button.backgroundColor = selected ? tabColor.withAlphaComponent(0.48) : tabColor.withAlphaComponent(0.20)
            button.layer.borderColor = tabColor.cgColor
            button.layer.borderWidth = selected ? 2.4 : 1.5
            button.layer.shadowColor = tabColor.cgColor
            button.layer.shadowRadius = selected ? 8 : 4
            button.layer.shadowOpacity = selected ? 1.0 : 0.65
        }
    }

    private func applySavedKeyboardHeight() {
        // Keep one stable extension height across every category. The middle
        // content scrolls; only the body region changes when tabs are switched.
        keyboardHeight = 225

        recordKeyboardBuildDiagnostic("height: apply=\(keyboardHeight) existingConstraint=\(keyboardHeightConstraint != nil)")
        if let constraint = keyboardHeightConstraint {
            constraint.constant = keyboardHeight
        } else {
            let constraint = view.heightAnchor.constraint(
                equalToConstant: keyboardHeight
            )
            constraint.priority = UILayoutPriority(999)
            constraint.isActive = true
            keyboardHeightConstraint = constraint
        }

        if let inputView = view as? UIInputView {
            inputView.backgroundColor = isHolidayTheme
                ? UIColor(red: 0.012, green: 0.075, blue: 0.045, alpha: 1)
                : UIColor(red: 0.008, green: 0.024, blue: 0.067, alpha: 1)
            inputView.isOpaque = true
            inputView.allowsSelfSizing = true
        }

        preferredContentSize = CGSize(
            width: 440,
            height: keyboardHeight
        )

        view.invalidateIntrinsicContentSize()
    }

    private func trackerTodayKey() -> String {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.calendar = Calendar.current
        formatter.timeZone = TimeZone.current
        formatter.dateFormat = "yyyy-MM-dd"
        return formatter.string(from: Date())
    }

    private func trackerNormalize(_ value: String) -> String {
        let compatible = value.precomposedStringWithCompatibilityMapping.lowercased(with: Locale(identifier: "ru_RU")).replacingOccurrences(of: "ё", with: "е")
        let cleaned = compatible.replacingOccurrences(of: "[^\\p{L}\\p{N}_]+", with: " ", options: .regularExpression)
        return cleaned.split(whereSeparator: { $0.isWhitespace }).joined(separator: " ")
    }

    private func trackerIdentity(id: String, nickname: String) -> String {
        return "\(id.trimmingCharacters(in: .whitespacesAndNewlines))|\(trackerNormalize(nickname))"
    }

    private func trackerFingerprint(id: String, nickname: String, text: String) -> String {
        let source = "\(trackerIdentity(id: id, nickname: nickname))|\(trackerNormalize(text))"
        var hash: UInt32 = 2166136261
        for byte in source.utf8 { hash ^= UInt32(byte); hash = hash &* 16777619 }
        return String(format: "%08x", hash)
    }

    private func syncTrackerActiveReport(_ defaults: UserDefaults, queue: [[String: Any]]) {
        let pending = queue.filter { ($0["status"] as? String ?? "unanswered") == "unanswered" }
            .sorted {
                let leftSkipped = ($0["skippedAt"] as? Double ?? 0) > 0
                let rightSkipped = ($1["skippedAt"] as? Double ?? 0) > 0
                if leftSkipped != rightSkipped { return !leftSkipped }
                return ($0["createdAt"] as? Double ?? 0) < ($1["createdAt"] as? Double ?? 0)
            }
        if let next = pending.first,
           let data = try? JSONSerialization.data(withJSONObject: next),
           let json = String(data: data, encoding: .utf8) {
            defaults.set(json, forKey: "gtiTrackerActiveReport")
            defaults.set(json, forKey: "trackerReport")
        } else {
            defaults.set("", forKey: "gtiTrackerActiveReport")
            defaults.set("", forKey: "trackerReport")
        }
        defaults.set(Date().timeIntervalSince1970, forKey: "gtiTrackerActiveReportUpdatedAt")
    }

    private func markTrackerReportAnswered() {
        guard let report = trackerReport,
              let id = report["id"] as? String,
              let nickname = report["nickname"] as? String,
              let text = report["text"] as? String,
              let defaults = UserDefaults(suiteName: appGroup) else { return }
        trackerStateQueue.async { [weak self] in
            guard let self else { return }
            var queue = defaults.array(forKey: "gtiTrackerNativeQueue") as? [[String: Any]] ?? []
            let fingerprint = self.trackerFingerprint(id: id, nickname: nickname, text: text)
            let now = Date().timeIntervalSince1970
            var handled = defaults.array(forKey: "gtiTrackerHandledFingerprints") as? [[String: Any]] ?? []
            if !handled.contains(where: { ($0["hash"] as? String) == fingerprint }) {
                handled.append(["hash": fingerprint, "timestamp": now])
                let today = self.trackerTodayKey()
                if defaults.string(forKey: "gtiTrackerAnsweredCountDate") != today {
                    defaults.set(today, forKey: "gtiTrackerAnsweredCountDate")
                    defaults.set(0, forKey: "gtiTrackerAnsweredCount")
                }
                defaults.set(defaults.integer(forKey: "gtiTrackerAnsweredCount") + 1, forKey: "gtiTrackerAnsweredCount")
            }
            defaults.set(Array(handled.suffix(300)), forKey: "gtiTrackerHandledFingerprints")
            for index in queue.indices {
                let item = queue[index]
                if self.trackerFingerprint(id: item["id"] as? String ?? "", nickname: item["nickname"] as? String ?? "", text: item["text"] as? String ?? "") == fingerprint {
                    queue[index]["status"] = "answered"
                    queue[index]["answeredAt"] = now
                }
            }
            defaults.set(queue, forKey: "gtiTrackerNativeQueue")
            self.syncTrackerActiveReport(defaults, queue: queue)
            defaults.set(UUID().uuidString, forKey: "trackerSyncVersion")
            defaults.synchronize()
        }
    }

    private func skipTrackerReport() {
        guard let report = trackerReport,
              let id = report["id"] as? String,
              let nickname = report["nickname"] as? String,
              let text = report["text"] as? String,
              let defaults = UserDefaults(suiteName: appGroup) else { return }
        trackerStateQueue.async { [weak self] in
            guard let self else { return }
            var queue = defaults.array(forKey: "gtiTrackerNativeQueue") as? [[String: Any]] ?? []
            let fingerprint = self.trackerFingerprint(id: id, nickname: nickname, text: text)
            let now = Date().timeIntervalSince1970
            var handled = defaults.array(forKey: "gtiTrackerHandledFingerprints") as? [[String: Any]] ?? []
            handled = handled.filter { now - ($0["timestamp"] as? Double ?? 0) < 30 * 24 * 60 * 60 }
            if !handled.contains(where: { ($0["hash"] as? String) == fingerprint }) {
                handled.append(["hash": fingerprint, "timestamp": now])
            }
            defaults.set(Array(handled.suffix(300)), forKey: "gtiTrackerHandledFingerprints")
            for index in queue.indices {
                let item = queue[index]
                if self.trackerFingerprint(id: item["id"] as? String ?? "", nickname: item["nickname"] as? String ?? "", text: item["text"] as? String ?? "") == fingerprint {
                    queue[index]["status"] = "skipped"
                    queue[index]["skippedAt"] = now
                }
            }
            defaults.set(queue, forKey: "gtiTrackerNativeQueue")
            self.syncTrackerActiveReport(defaults, queue: queue)
            defaults.set(UUID().uuidString, forKey: "trackerSyncVersion")
            defaults.synchronize()
        }
    }

    private func trackerEventKey(_ report: [String: Any]) -> String {
        if let eventID = report["eventId"] as? String, !eventID.isEmpty { return "event:" + eventID }
        return trackerFingerprint(id: report["id"] as? String ?? "", nickname: report["nickname"] as? String ?? "", text: report["text"] as? String ?? "")
    }

    private func setTrackerReviewing(_ reviewing: Bool) {
        guard let report = trackerReport,
              let defaults = UserDefaults(suiteName: appGroup) else { return }
        trackerStateQueue.async { [weak self] in
            guard let self else { return }
            let eventKey = self.trackerEventKey(report)
            var queue = defaults.array(forKey: "gtiTrackerNativeQueue") as? [[String: Any]] ?? []
            let fingerprint = self.trackerFingerprint(id: report["id"] as? String ?? "", nickname: report["nickname"] as? String ?? "", text: report["text"] as? String ?? "")
            for index in queue.indices {
                let item = queue[index]
                let itemFingerprint = self.trackerFingerprint(id: item["id"] as? String ?? "", nickname: item["nickname"] as? String ?? "", text: item["text"] as? String ?? "")
                if itemFingerprint == fingerprint {
                    queue[index]["reviewing"] = reviewing
                    queue[index]["reviewingUpdatedAt"] = Date().timeIntervalSince1970
                }
            }
            defaults.set(queue, forKey: "gtiTrackerNativeQueue")
            self.syncTrackerActiveReport(defaults, queue: queue)
            defaults.set(reviewing ? eventKey : "", forKey: "gtiTrackerReviewingReportKey")
            defaults.set(UUID().uuidString, forKey: "trackerSyncVersion")
            defaults.synchronize()
            DispatchQueue.main.async { [weak self] in
                guard let self,
                      let current = self.trackerReport,
                      self.trackerFingerprint(
                        id: current["id"] as? String ?? "",
                        nickname: current["nickname"] as? String ?? "",
                        text: current["text"] as? String ?? ""
                      ) == fingerprint else { return }
                var updated = current
                updated["reviewing"] = reviewing
                self.trackerReport = updated
                self.trackerActionsExpanded = reviewing
                self.scheduleTrackerKeyboardRefresh()
            }
        }
    }

    private func updateAdminActionQueue(_ queue: [[String: Any]], defaults: UserDefaults) {
        defaults.set(queue, forKey: "gtiAdminActionQueue")
        defaults.set(UUID().uuidString, forKey: "gtiAdminActionsVersion")
        defaults.synchronize()
        trackerAdminActions = queue.filter { ($0["stage"] as? String) != "closed" }
        scheduleTrackerKeyboardRefresh()
    }

    private func decideAdminAction(fingerprint: String, approve: Bool) {
        guard let defaults = UserDefaults(suiteName: appGroup) else { return }
        var queue = defaults.array(forKey: "gtiAdminActionQueue") as? [[String: Any]] ?? []
        guard let index = queue.firstIndex(where: { ($0["fingerprint"] as? String) == fingerprint }) else { return }
        guard (queue[index]["approvalState"] as? String ?? "pending") == "pending" else { return }
        if approve {
            guard let command = queue[index]["command"] as? String, !command.isEmpty else { return }
            queue[index]["approvalState"] = "approved"
            queue[index]["stage"] = "step2"
            updateAdminActionQueue(queue, defaults: defaults)
            // The first approval tap inserts the administrator's form command.
            // The second tap inserts the follow-up confirmation; neither sends it.
            textDocumentProxy.insertText(command)
            return
        } else {
            // Reject only this admin form. The independent player-report queue is untouched.
            queue.remove(at: index)
        }
        updateAdminActionQueue(queue, defaults: defaults)
    }

    private func pressApprovedAdminAction(fingerprint: String) {
        guard let defaults = UserDefaults(suiteName: appGroup) else { return }
        var queue = defaults.array(forKey: "gtiAdminActionQueue") as? [[String: Any]] ?? []
        guard let index = queue.firstIndex(where: { ($0["fingerprint"] as? String) == fingerprint }),
              (queue[index]["approvalState"] as? String) == "approved" else { return }
        let stage = queue[index]["stage"] as? String ?? "step1"
        if stage == "step1" {
            guard let command = queue[index]["command"] as? String, !command.isEmpty else { return }
            queue[index]["stage"] = "step2"
            updateAdminActionQueue(queue, defaults: defaults)
            textDocumentProxy.insertText(command)
        } else if stage == "step2" {
            let template = defaults.string(forKey: "gtiAdminActionFollowupTemplate") ?? "/a [ATOOLS]: +"
            queue[index]["stage"] = "closed"
            updateAdminActionQueue(queue, defaults: defaults)
            textDocumentProxy.insertText(template)
        }
    }

    private func insertTrackerCommand(_ template: String) {
        guard let report = trackerReport,
              let id = report["id"] as? String,
              let nickname = report["nickname"] as? String,
              let text = report["text"] as? String else { return }
        let message = template
            .replacingOccurrences(of: "{id}", with: id)
            .replacingOccurrences(of: "{Nickname}", with: nickname)
            .replacingOccurrences(of: "{Text}", with: text)
        DispatchQueue.main.async { [weak self] in
            self?.textDocumentProxy.insertText(message)
        }
    }

    private func insertHelpPlayerMessage() {
        guard let report = trackerReport,
              let id = report["id"] as? String,
              let nickname = report["nickname"] as? String,
              let text = report["text"] as? String,
              let defaults = UserDefaults(suiteName: appGroup) else { return }
        trackerStateQueue.async { [weak self] in
            guard let self else { return }
            let eventKey = self.trackerEventKey(report)
            if defaults.string(forKey: "gtiTrackerHelpReportKey") != eventKey {
                defaults.set(eventKey, forKey: "gtiTrackerHelpReportKey")
                defaults.set(0, forKey: "gtiTrackerHelpStep")
            }
            let step = defaults.integer(forKey: "gtiTrackerHelpStep") % 3
            let message: String
            switch step {
            case 0:
                message = "/ans \(id) Приветствую, передал ваш вопрос/жалобу, ожидайте."
            case 1:
                message = "/a [ATOOLS]: Нужна помощь!"
            default:
                message = "/a [ATOOLS]: \(nickname)[\(id)]: \(text)"
            }
            defaults.set((step + 1) % 3, forKey: "gtiTrackerHelpStep")
            defaults.synchronize()
            DispatchQueue.main.async { [weak self] in
                self?.textDocumentProxy.insertText(message)
            }
        }
    }

    private func makeLargeTrackerButton(_ title: String, color: UIColor, action: @escaping () -> Void) -> UIButton {
        let button = makeKey(title, special: true, action: action)
        button.titleLabel?.font = .systemFont(ofSize: 9, weight: .heavy)
        button.titleLabel?.numberOfLines = 2
        button.titleLabel?.textAlignment = .center
        button.titleLabel?.adjustsFontSizeToFitWidth = true
        button.titleLabel?.minimumScaleFactor = 0.72
        button.layer.cornerRadius = 9
        button.layer.borderWidth = 1.5
        button.backgroundColor = color.withAlphaComponent(0.34)
        button.layer.borderColor = color.cgColor
        button.layer.shadowColor = color.cgColor
        button.layer.shadowRadius = 4
        button.layer.shadowOpacity = 0.5
        button.layer.shadowOffset = .zero
        button.heightAnchor.constraint(equalToConstant: 28).isActive = true
        return button
    }

    private func decodeTrackerReport(_ raw: String) -> [String: Any]? {
        guard !raw.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
              let data = raw.data(using: .utf8),
              let object = try? JSONSerialization.jsonObject(with: data)
                as? [String: Any],
              let id = object["id"] as? String,
              let numericID = Int(id),
              numericID > 0,
              let nickname = object["nickname"] as? String,
              nickname.count >= 1,
              nickname.count <= 32,
              nickname.range(of: #"^[\p{L}\p{N}_.-]+$"#, options: .regularExpression) != nil,
              let rawText = object["text"] as? String else {
            return nil
        }

        let text = rawText.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else { return nil }

        // Never render placeholder reports such as "Игрок / 0".
        // A report is actionable only when all three OCR fields are valid.
        return ["id": String(numericID), "nickname": nickname, "text": text]
    }

    private func showKeyboardNotice(_ message: String) {
        let alert = UIAlertController(title: "GTIphoneXTools", message: message, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "Понятно", style: .default))
        present(alert, animated: true)
    }

    private func savedObject() -> [String: [[String: Any]]] {
        guard let defaults = UserDefaults(suiteName: appGroup) else {
            recordKeyboardBuildDiagnostic("commands: App Group недоступна", flush: true)
            cachedCommandsJSON = ""
            cachedCommandsVersion = ""
            cachedCommandsObject = [:]
            return [:]
        }

        let raw = defaults.string(forKey: "commands") ?? ""
        let version = defaults.string(forKey: "syncVersion") ?? ""
        if raw == cachedCommandsJSON && version == cachedCommandsVersion {
            recordKeyboardBuildDiagnostic("commands: cache hit version=\(version)")
            return cachedCommandsObject
        }

        recordKeyboardBuildDiagnostic("commands: читаю JSON bytes=\(raw.utf8.count) version=\(version)", flush: true)
        guard !raw.isEmpty, let data = raw.data(using: .utf8) else {
            cachedCommandsJSON = raw
            cachedCommandsVersion = version
            cachedCommandsObject = [:]
            recordKeyboardBuildDiagnostic("commands: JSON отсутствует или пуст")
            return [:]
        }

        do {
            let decoded = try JSONSerialization.jsonObject(with: data)
            guard let object = decoded as? [String: Any] else {
                cachedCommandsJSON = raw
                cachedCommandsVersion = version
                cachedCommandsObject = [:]
                recordKeyboardBuildDiagnostic("commands: JSON root не является объектом")
                return [:]
            }
            var result: [String: [[String: Any]]] = [:]
            for (key, value) in object {
                if let items = value as? [[String: Any]] {
                    result[key] = items
                } else {
                    recordKeyboardBuildDiagnostic("commands: пропущена категория с неверным типом key=\(key)")
                }
            }
            cachedCommandsJSON = raw
            cachedCommandsVersion = version
            cachedCommandsObject = result
            let count = result.values.reduce(0) { $0 + $1.count }
            recordKeyboardBuildDiagnostic("commands: JSON прочитан категорий=\(result.count) команд=\(count)")
            return result
        } catch {
            cachedCommandsJSON = raw
            cachedCommandsVersion = version
            cachedCommandsObject = [:]
            recordKeyboardBuildDiagnostic("commands: ошибка JSON: \(error.localizedDescription)", flush: true)
            return [:]
        }
    }

    private func savedCommands() -> [[String: Any]] {
        let category = selectedCategory
        recordKeyboardBuildDiagnostic("commands: filter start category=\(category) adminLevel=\(adminLevel)")
        // Quick replies are stored under "replies" but shown inside the Tracker tab.
        let storageKey = category == "tracker" ? "replies" : category
        let items = savedObject()[storageKey] ?? []
        guard ["admin", "punishment", "famwar"].contains(category) else {
            recordKeyboardBuildDiagnostic("commands: filter skipped category=\(category) count=\(items.count)")
            return items
        }
        // NSNumber handles JSON integer values consistently across Foundation versions.
        let filtered = items.filter { item in
            let storedMinimumLevel = (item["minlevel"] as? NSNumber)?.intValue ?? 1
            let minimumLevel = (1...5).contains(storedMinimumLevel) ? storedMinimumLevel : 1
            return minimumLevel <= adminLevel
        }
        recordKeyboardBuildDiagnostic("commands: filter done category=\(category) level=\(adminLevel) total=\(items.count) visible=\(filtered.count)")
        return filtered
    }

    private func buildKeyboard() {
        recordKeyboardBuildDiagnostic("build: start category=\(selectedCategory) level=\(adminLevel)", flush: true)
        // A rebuilt keyboard may create a new video button; let the next cheap
        // watcher tick apply the cached live/idle state to that new view.
        lastVideoRecordingUIState = ""
        mapCoordinateLabel = nil
        mapInsertButton = nil
        if let existingStack = keyboardContentStack,
           let existingBodyScroll = keyboardBodyScroll,
           existingStack.superview != nil,
           existingBodyScroll.superview != nil {
            recordKeyboardBuildDiagnostic("build: reuse fixed keyboard shell")
            keyboardBrandButton?.setTitle("[👑 GTIphoneXTools ур. \(adminLevel)]", for: .normal)
            updateCategoryTabAppearance()
            for child in existingStack.arrangedSubviews {
                existingStack.removeArrangedSubview(child)
                child.removeFromSuperview()
            }
            buildKeyboardContent(in: existingStack, bodyScroll: existingBodyScroll)
            if let typingStack = keyboardFixedTypingStack {
                typingStack.arrangedSubviews.forEach { child in
                    typingStack.removeArrangedSubview(child)
                    child.removeFromSuperview()
                }
                buildFixedTypingRows(in: typingStack)
            }
            if let bottomStack = keyboardBottomTypingStack {
                bottomStack.arrangedSubviews.forEach { child in
                    bottomStack.removeArrangedSubview(child)
                    child.removeFromSuperview()
                }
                buildBottomTypingRow(in: bottomStack)
            }
            return
        }

        keyboardCategoryButtons.removeAll()
        keyboardBrandButton = nil
        keyboardContentStack = nil
        keyboardBodyScroll = nil
        recordKeyboardBuildDiagnostic("build: removing old root views")
        view.subviews.forEach {
            $0.removeFromSuperview()
        }
        recordKeyboardBuildDiagnostic("build: old root views removed")

        // Header, category tabs and bottom typing row stay fixed. Only the
        // middle content region scrolls when a category has more content.
        let rootStack = UIStackView()
        rootStack.axis = .vertical
        rootStack.spacing = 1
        rootStack.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(rootStack)

        NSLayoutConstraint.activate([
            rootStack.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            rootStack.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            rootStack.topAnchor.constraint(equalTo: view.topAnchor),
            rootStack.bottomAnchor.constraint(equalTo: view.bottomAnchor)
        ])
        rootStack.isLayoutMarginsRelativeArrangement = false
        rootStack.layoutMargins = .zero

        let brandTitle = "[👑 GTIphoneXTools ур. \(adminLevel)]"
        let brand = makeKey(brandTitle, special: true) { }
        brand.titleLabel?.font = .systemFont(ofSize: 11, weight: .heavy)
        brand.titleLabel?.adjustsFontSizeToFitWidth = true
        brand.titleLabel?.minimumScaleFactor = 0.72
        brand.layer.cornerRadius = 12
        brand.layer.borderWidth = 2
        brand.layer.borderColor = UIColor(red: 0.07, green: 0.81, blue: 1.0, alpha: 1).cgColor
        keyboardBrandButton = brand
        brand.heightAnchor.constraint(equalToConstant: 18).isActive = true
        rootStack.addArrangedSubview(brand)

        // Video saving is a separate user-controlled feature. The ReplayKit
        // picker starts the system stream; the REC toggle only saves frames
        // after the user explicitly enables it.
        let videoRow = UIStackView()
        videoRow.axis = .horizontal
        videoRow.alignment = .center
        videoRow.spacing = 6
        videoRow.distribution = .fill
        videoRow.heightAnchor.constraint(equalToConstant: 20).isActive = true

        let broadcastPicker = RPSystemBroadcastPickerView(frame: .zero)
        broadcastPicker.preferredExtension = broadcastExtensionIdentifier
        broadcastPicker.showsMicrophoneButton = false
        self.broadcastPickerView = broadcastPicker
        broadcastPicker.tintColor = UIColor(red: 0.02, green: 0.86, blue: 1, alpha: 1)
        broadcastPicker.backgroundColor = UIColor(red: 0.015, green: 0.20, blue: 0.42, alpha: 1)
        broadcastPicker.layer.cornerRadius = 7
        broadcastPicker.layer.borderWidth = 1
        broadcastPicker.layer.borderColor = UIColor(red: 0.02, green: 0.86, blue: 1, alpha: 1).cgColor
        broadcastPicker.translatesAutoresizingMaskIntoConstraints = false
        NSLayoutConstraint.activate([
            broadcastPicker.widthAnchor.constraint(equalToConstant: 28),
            broadcastPicker.heightAnchor.constraint(equalToConstant: 22)
        ])
        videoRow.addArrangedSubview(broadcastPicker)

        let videoButton = makeKey("🎥 ВИДЕО REC", special: true) { [weak self] in
            self?.toggleVideoRecording()
        }
        videoButton.titleLabel?.font = .systemFont(ofSize: 9, weight: .heavy)
        videoButton.heightAnchor.constraint(equalToConstant: 19).isActive = true
        videoButton.widthAnchor.constraint(equalToConstant: 92).isActive = true
        self.videoRecordingButton = videoButton
        videoRow.addArrangedSubview(videoButton)

        let videoStatus = UILabel()
        videoStatus.text = "Видео выключено"
        videoStatus.textColor = UIColor(white: 0.78, alpha: 1)
        videoStatus.font = .systemFont(ofSize: 9, weight: .medium)
        videoStatus.adjustsFontSizeToFitWidth = true
        videoStatus.minimumScaleFactor = 0.75
        videoStatus.textAlignment = .left
        self.videoRecordingStatusLabel = videoStatus
        videoRow.addArrangedSubview(videoStatus)
        rootStack.addArrangedSubview(videoRow)

        let tabsScroll = UIScrollView()
        tabsScroll.showsHorizontalScrollIndicator = false
        // UIStackView fills arranged subviews horizontally by default.
        // Attach the scroll view before constraining its content guides.
        tabsScroll.heightAnchor.constraint(
            equalToConstant: 26
        ).isActive = true
        rootStack.addArrangedSubview(tabsScroll)

        let tabs = UIStackView()
        tabs.axis = .horizontal
        tabs.spacing = 4
        tabs.distribution = .fill
        tabs.translatesAutoresizingMaskIntoConstraints = false
        tabsScroll.addSubview(tabs)

        NSLayoutConstraint.activate([
            tabs.leadingAnchor.constraint(
                equalTo: tabsScroll.contentLayoutGuide.leadingAnchor
            ),
            tabs.trailingAnchor.constraint(
                equalTo: tabsScroll.contentLayoutGuide.trailingAnchor
            ),
            tabs.topAnchor.constraint(
                equalTo: tabsScroll.contentLayoutGuide.topAnchor
            ),
            tabs.bottomAnchor.constraint(
                equalTo: tabsScroll.contentLayoutGuide.bottomAnchor
            ),
            tabs.heightAnchor.constraint(
                equalTo: tabsScroll.frameLayoutGuide.heightAnchor
            ),
        ])

        for (title, key) in categoryTabs {
            let button = makeKey(
                title,
                special: selectedCategory == key
            ) { [weak self] in
                guard let self else { return }
                // Switching tabs must not renegotiate the iOS keyboard height:
                // doing so can make the host input view dismiss itself.
                self.selectedCategory = key
                self.smartMode = false
                self.recordKeyboardBuildDiagnostic("tab: selected category=\(key) level=\(self.adminLevel)", flush: true)
                // Let UIKit finish dispatching the tab button touch before replacing its view hierarchy.
                DispatchQueue.main.async { [weak self] in
                    guard let self, self.isViewLoaded else { return }
                    self.buildKeyboard()
                }
            }

            button.widthAnchor.constraint(equalToConstant: 106).isActive = true
            button.titleLabel?.font = .systemFont(ofSize: 10, weight: .bold)
            button.titleLabel?.numberOfLines = 2
            button.titleLabel?.lineBreakMode = .byWordWrapping
            button.titleLabel?.textAlignment = .center
            button.titleLabel?.adjustsFontSizeToFitWidth = true
            button.titleLabel?.minimumScaleFactor = 0.62
            let symbolName: String
            switch key {
            case "commands":
                symbolName = "keyboard"
            case "admin":
                symbolName = "shield.lefthalf.filled"
            case "punishment":
                symbolName = "hammer.fill"
            case "famwar":
                symbolName = "flame.fill"
            case "teleport":
                symbolName = "location.north.circle.fill"
            case "tracker":
                symbolName = "dot.radiowaves.left.and.right"
            default:
                symbolName = "bubble.left.and.bubble.right.fill"
            }
            button.setImage(UIImage(systemName: symbolName), for: .normal)
            button.tintColor = .white
            button.imageView?.contentMode = .scaleAspectFit
            button.imageEdgeInsets = UIEdgeInsets(top: 0, left: -1, bottom: 0, right: 2)
            button.titleEdgeInsets = UIEdgeInsets(top: 0, left: 2, bottom: 0, right: -1)
            let tabColor: UIColor
            switch key {
            case "commands":
                tabColor = UIColor(red: 0.02, green: 0.72, blue: 1.0, alpha: 1) // cyan
            case "admin":
                tabColor = UIColor(red: 0.25, green: 0.48, blue: 1.0, alpha: 1) // blue
            case "punishment":
                tabColor = UIColor(red: 1.0, green: 0.20, blue: 0.28, alpha: 1) // red
            case "famwar":
                tabColor = UIColor(red: 1.0, green: 0.48, blue: 0.08, alpha: 1) // orange
            case "teleport":
                tabColor = UIColor(red: 0.68, green: 0.38, blue: 1.0, alpha: 1) // violet
            case "tracker":
                tabColor = UIColor(red: 0.02, green: 0.72, blue: 1.0, alpha: 1) // neon cyan
            default:
                tabColor = UIColor(red: 0.08, green: 0.86, blue: 0.52, alpha: 1) // green
            }
            button.backgroundColor = selectedCategory == key
                ? tabColor.withAlphaComponent(0.48)
                : tabColor.withAlphaComponent(0.20)
            button.layer.borderColor = tabColor.cgColor
            button.layer.borderWidth = selectedCategory == key ? 2.4 : 1.5
            button.layer.shadowColor = tabColor.cgColor
            button.layer.shadowRadius = selectedCategory == key ? 8 : 4
            button.layer.shadowOpacity = selectedCategory == key ? 1.0 : 0.65
            button.layer.shadowOffset = .zero
            keyboardCategoryButtons[key] = button

            tabs.addArrangedSubview(button)
        }

        let bodyScroll = UIScrollView()
        bodyScroll.showsVerticalScrollIndicator = true
        bodyScroll.showsHorizontalScrollIndicator = false
        bodyScroll.alwaysBounceVertical = true
        bodyScroll.delaysContentTouches = true
        bodyScroll.canCancelContentTouches = true
        bodyScroll.decelerationRate = .fast
        bodyScroll.translatesAutoresizingMaskIntoConstraints = false
        rootStack.addArrangedSubview(bodyScroll)

        // Keep ID and Time directly above the fixed letter keyboard in
        // Admin, Punishment and Fam-War tabs.
        if ["admin", "punishment", "famwar"].contains(selectedCategory) {
            rootStack.addArrangedSubview(buildQuickFieldsRow())
        }

        // Letter keys and the bottom action row are siblings of the command
        // scroll view. They remain pinned while only saved command buttons scroll.
        let fixedTyping = UIStackView()
        fixedTyping.axis = .vertical
        fixedTyping.spacing = 1
        fixedTyping.translatesAutoresizingMaskIntoConstraints = false
        keyboardFixedTypingStack = fixedTyping
        rootStack.addArrangedSubview(fixedTyping)
        buildFixedTypingRows(in: fixedTyping)

        let bottomTyping = UIStackView()
        bottomTyping.axis = .horizontal
        bottomTyping.spacing = 4
        bottomTyping.distribution = .fillEqually
        let bottomRowHeight: CGFloat = (selectedCategory == "tracker" || selectedCategory == "teleport") ? 0 : 26
        bottomTyping.heightAnchor.constraint(equalToConstant: bottomRowHeight).isActive = true
        keyboardBottomTypingStack = bottomTyping
        rootStack.addArrangedSubview(bottomTyping)
        buildBottomTypingRow(in: bottomTyping)

        let systemControlsClearance = UIView()
        systemControlsClearance.translatesAutoresizingMaskIntoConstraints = false
        systemControlsClearance.heightAnchor.constraint(equalToConstant: 2).isActive = true
        systemControlsClearance.backgroundColor = .clear
        systemControlsClearance.isUserInteractionEnabled = false
        rootStack.addArrangedSubview(systemControlsClearance)

        let stack = UIStackView()
        stack.axis = .vertical
        stack.spacing = 2
        stack.translatesAutoresizingMaskIntoConstraints = false
        bodyScroll.addSubview(stack)
        NSLayoutConstraint.activate([
            stack.leadingAnchor.constraint(equalTo: bodyScroll.contentLayoutGuide.leadingAnchor),
            stack.trailingAnchor.constraint(equalTo: bodyScroll.contentLayoutGuide.trailingAnchor),
            stack.topAnchor.constraint(equalTo: bodyScroll.contentLayoutGuide.topAnchor),
            stack.bottomAnchor.constraint(equalTo: bodyScroll.contentLayoutGuide.bottomAnchor),
            stack.widthAnchor.constraint(equalTo: bodyScroll.frameLayoutGuide.widthAnchor),
            stack.heightAnchor.constraint(greaterThanOrEqualTo: bodyScroll.frameLayoutGuide.heightAnchor)
        ])

        keyboardBodyScroll = bodyScroll
        keyboardContentStack = stack
        buildKeyboardContent(in: stack, bodyScroll: bodyScroll)
    }

    private func buildQuickFieldsRow() -> UIStackView {
        let fieldsRow = UIStackView()
        fieldsRow.axis = .horizontal
        fieldsRow.spacing = 5
        fieldsRow.distribution = .fillEqually
        fieldsRow.heightAnchor.constraint(equalToConstant: 20).isActive = true
        for (key, title) in [("id", "ID"), ("time", "Time")] {
            let value = quickValues[key] ?? ""
            let shownValue = value.isEmpty ? " " : value
            let fieldButton = makeKey("[\(title): \(shownValue)]", special: activeQuickField == key) { [weak self] in
                guard let self else { return }
                self.activeQuickField = self.activeQuickField == key ? "" : key
                self.smartMode = false
                self.buildKeyboard()
            }
            fieldButton.titleLabel?.font = .systemFont(ofSize: 10, weight: .bold)
            fieldButton.titleLabel?.adjustsFontSizeToFitWidth = true
            fieldButton.titleLabel?.minimumScaleFactor = 0.65
            fieldButton.heightAnchor.constraint(equalToConstant: 20).isActive = true
            fieldsRow.addArrangedSubview(fieldButton)
        }
        return fieldsRow
    }

    private func buildKeyboardContent(in stack: UIStackView, bodyScroll: UIScrollView) {
        if selectedCategory == "teleport" {
            buildTeleportMap(in: stack)
            return
        }

        // Dedicated keyboard Tracker tab. It reads the same single current
        // unanswered report delivered by the app through the shared App Group.
        // The action only inserts /ans <id> into the game chat field; it never
        // sends the message or marks the report answered.
        if selectedCategory == "tracker" {
            let heading = UILabel()
            heading.text = "◉ CHAT TRACKER"
            heading.textColor = UIColor(red: 0.12, green: 0.82, blue: 1.0, alpha: 1)
            heading.font = .systemFont(ofSize: 13, weight: .heavy)
            heading.textAlignment = .center
            heading.heightAnchor.constraint(equalToConstant: 24).isActive = true
            stack.addArrangedSubview(heading)

            if lastTrackerBroadcastLive {
                for action in trackerAdminActions.suffix(10) {
                    guard let fingerprint = action["fingerprint"] as? String,
                          let command = action["command"] as? String, !command.isEmpty,
                          let buttonTitle = action["buttonTitle"] as? String else { continue }
                    let approval = action["approvalState"] as? String ?? "pending"
                    let stage = action["stage"] as? String ?? "approval"
                    if approval == "pending" {
                        let isPunishment = ["jail", "mute", "warn", "ban"].contains((action["commandName"] as? String ?? "").lowercased())
                        let originalLine = action["line"] as? String ?? ""
                        if !originalLine.isEmpty {
                            let formDetails = UILabel()
                            formDetails.text = originalLine
                            formDetails.textColor = .white
                            formDetails.font = .systemFont(ofSize: 10, weight: .semibold)
                            formDetails.textAlignment = .center
                            formDetails.numberOfLines = 0
                            formDetails.lineBreakMode = .byWordWrapping
                            formDetails.backgroundColor = UIColor(red: 0.035, green: 0.10, blue: 0.17, alpha: 1)
                            formDetails.layer.cornerRadius = 7
                            formDetails.layer.masksToBounds = true
                            stack.addArrangedSubview(formDetails)
                        }
                        let row = UIStackView()
                        row.axis = .horizontal
                        row.spacing = 6
                        row.distribution = .fillEqually
                        let approveTitle = isPunishment ? "ОДОБРИТЬ ФОРМУ\nАДМИНИСТРАТОРА" : "ОДОБРИТЬ СНЯТИЕ\nНАКАЗАНИЯ ИГРОКУ"
                        let rejectTitle = isPunishment ? "ОТКАЗАТЬ В ФОРМЕ\nАДМИНИСТРАТОРА" : "ОТКАЗАТЬ В СНЯТИИ\nНАКАЗАНИЯ ИГРОКУ"
                        row.addArrangedSubview(makeLargeTrackerButton(approveTitle, color: UIColor(red: 0.08, green: 0.62, blue: 0.30, alpha: 1)) { [weak self] in
                            self?.decideAdminAction(fingerprint: fingerprint, approve: true)
                        })
                        row.addArrangedSubview(makeLargeTrackerButton(rejectTitle, color: UIColor(red: 0.72, green: 0.16, blue: 0.18, alpha: 1)) { [weak self] in
                            self?.decideAdminAction(fingerprint: fingerprint, approve: false)
                        })
                        stack.addArrangedSubview(row)
                    } else if approval == "approved" && stage == "step1" {
                        stack.addArrangedSubview(makeLargeTrackerButton(buttonTitle + "\n" + command, color: UIColor(red: 0.96, green: 0.55, blue: 0.12, alpha: 1)) { [weak self] in
                            self?.pressApprovedAdminAction(fingerprint: fingerprint)
                        })
                    } else if approval == "approved" && stage == "step2" {
                        stack.addArrangedSubview(makeLargeTrackerButton("Вставить /a [ATOOLS]: +", color: UIColor(red: 0.02, green: 0.72, blue: 1.0, alpha: 1)) { [weak self] in
                            self?.pressApprovedAdminAction(fingerprint: fingerprint)
                        })
                    }
                }
            }



            if let report = trackerReport,
               let playerID = report["id"] as? String,
               let reportText = report["text"] as? String,
               let nickname = report["nickname"] as? String,
               Int(playerID).map({ $0 > 0 }) == true,
               !reportText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                let card = UIView()
                card.backgroundColor = UIColor(red: 0.015, green: 0.13, blue: 0.23, alpha: 1)
                card.layer.cornerRadius = 10
                card.layer.borderWidth = 1.5
                card.layer.borderColor = UIColor(red: 0.02, green: 0.72, blue: 1, alpha: 1).cgColor

                let details = UILabel()
                details.numberOfLines = 3
                details.textAlignment = .center
                details.textColor = .white
                details.font = .systemFont(ofSize: 11, weight: .semibold)
                let reviewState = (report["reviewing"] as? Bool == true) ? "[✅ РАССМОТРЕНИЕ ОДОБРЕНО]" : "[🟢 НЕОТВЕЧЕННЫЙ РЕПОРТ]"
                details.text = "\(reviewState)\n\(nickname)[\(playerID)]: \(reportText)"
                details.translatesAutoresizingMaskIntoConstraints = false
                card.addSubview(details)
                NSLayoutConstraint.activate([
                    details.leadingAnchor.constraint(equalTo: card.leadingAnchor, constant: 8),
                    details.trailingAnchor.constraint(equalTo: card.trailingAnchor, constant: -8),
                    details.topAnchor.constraint(equalTo: card.topAnchor, constant: 5),
                    details.bottomAnchor.constraint(equalTo: card.bottomAnchor, constant: -5)
                ])
                card.heightAnchor.constraint(equalToConstant: 58).isActive = true
                stack.addArrangedSubview(card)
                let normalizedReportText = reportText.lowercased().replacingOccurrences(of: "ё", with: "е")
                let isPunishmentInquiry = normalizedReportText.range(
                    of: #"(проверь(?:те)?\s+мое\s+наказан|есть\s+ли\s+у\s+меня\s+наказан)"#,
                    options: .regularExpression
                ) != nil
                if isPunishmentInquiry {
                    let inquiryFingerprint = "\(nickname.lowercased())|\(playerID)|\(normalizedReportText)"
                    let defaults = UserDefaults(suiteName: appGroup)
                    if defaults?.string(forKey: "gtiTrackerPunishmentInquiryFingerprint") != inquiryFingerprint {
                        defaults?.set(inquiryFingerprint, forKey: "gtiTrackerPunishmentInquiryFingerprint")
                        defaults?.set(0, forKey: "gtiTrackerPunishmentInquiryStep")
                    }
                    let step = defaults?.integer(forKey: "gtiTrackerPunishmentInquiryStep") ?? 0
                    let title = step == 0 ? "ПРОВЕРИТЬ НАКАЗАНИЕ · /getinfo" : "ОТВЕТИТЬ ИГРОКУ · /ans"
                    stack.addArrangedSubview(makeLargeTrackerButton(title, color: UIColor(red: 0.88, green: 0.22, blue: 0.20, alpha: 1)) { [weak self] in
                        guard let self, let defaults = UserDefaults(suiteName: self.appGroup) else { return }
                        let currentStep = defaults.string(forKey: "gtiTrackerPunishmentInquiryFingerprint") == inquiryFingerprint
                            ? defaults.integer(forKey: "gtiTrackerPunishmentInquiryStep") : 0
                        let command = currentStep == 0
                            ? "/getinfo \(playerID)"
                            : "/ans \(playerID) Приветствую, какое наказание и на какой срок?"
                        defaults.set(inquiryFingerprint, forKey: "gtiTrackerPunishmentInquiryFingerprint")
                        defaults.set(currentStep == 0 ? 1 : 0, forKey: "gtiTrackerPunishmentInquiryStep")
                        defaults.synchronize()
                        self.textDocumentProxy.insertText(command)
                        self.recordKeyboardBuildDiagnostic("tracker: punishment inquiry inserted step=\(currentStep + 1) id=\(playerID)", flush: true)
                        self.scheduleTrackerKeyboardRefresh()
                    })
                }
                stack.addArrangedSubview(makeLargeTrackerButton("ОДОБРИТЬ В РАССМОТРЕНИИ", color: UIColor(red: 0.05, green: 0.78, blue: 0.35, alpha: 1)) { [weak self] in
                    self?.setTrackerReviewing(true)
                    self?.trackerActionsExpanded = true
                    self?.scheduleTrackerKeyboardRefresh()
                })
                stack.addArrangedSubview(makeLargeTrackerButton("ОТКАЗАТЬ В РАССМОТРЕНИИ", color: UIColor(red: 0.92, green: 0.16, blue: 0.27, alpha: 1)) { [weak self] in
                    self?.skipTrackerReport()
                })
                stack.addArrangedSubview(makeLargeTrackerButton("ПОМОГИТЕ ИГРОКУ", color: UIColor(red: 0.08, green: 0.48, blue: 1, alpha: 1)) { [weak self] in
                    self?.insertHelpPlayerMessage()
                })
                if trackerActionsExpanded {
                    stack.addArrangedSubview(makeLargeTrackerButton("СЛЕДИТЬ ЗА ИГРОКОМ", color: UIColor.systemBlue) { [weak self] in
                        self?.insertTrackerCommand("/sp \(playerID)")
                    })
                    stack.addArrangedSubview(makeLargeTrackerButton("ПРЕКРАТИТЬ СЛЕЖКУ", color: UIColor.systemBlue) { [weak self] in
                        self?.insertTrackerCommand("/spoff \(playerID)")
                    })
                    for item in savedCommands() {
                        let title = item["title"] as? String ?? item["name"] as? String ?? "Быстрый ответ"
                        let command = item["command"] as? String ?? item["text"] as? String ?? ""
                        if !command.isEmpty {
                            stack.addArrangedSubview(makeLargeTrackerButton(title, color: UIColor(red: 0.10, green: 0.65, blue: 1, alpha: 1)) { [weak self] in
                                self?.insertTrackerCommand(command)
                            })
                        }
                    }
                    stack.addArrangedSubview(makeLargeTrackerButton("ОТВЕТИЛ", color: UIColor.systemGreen) { [weak self] in
                        self?.markTrackerReportAnswered()
                    })
                }

            } else {
                let empty = UILabel()
                empty.text = "🔴 Нет активных репортов\n⏰ Ожидание нового обращения — 00:00:00"
                empty.textColor = .white
                empty.font = .systemFont(ofSize: 11, weight: .semibold)
                empty.textAlignment = .center
                empty.numberOfLines = 2
                empty.adjustsFontSizeToFitWidth = true
                empty.minimumScaleFactor = 0.78
                empty.backgroundColor = UIColor(red: 0.30, green: 0.04, blue: 0.09, alpha: 1)
                empty.layer.cornerRadius = 9
                empty.clipsToBounds = true
                empty.heightAnchor.constraint(equalToConstant: 34).isActive = true
                trackerIdleLabel = empty
                stack.addArrangedSubview(empty)
            }
            let trackerActionRow = UIStackView()
            trackerActionRow.axis = .horizontal
            trackerActionRow.spacing = 5
            trackerActionRow.alignment = .fill
            trackerActionRow.distribution = .fill
            trackerActionRow.heightAnchor.constraint(equalToConstant: 31).isActive = true

            let countBox = UILabel()
            let sharedDefaults = UserDefaults(suiteName: appGroup)
            let today = trackerTodayKey()
            let answeredCount = sharedDefaults?.string(forKey: "gtiTrackerAnsweredCountDate") == today
                ? (sharedDefaults?.integer(forKey: "gtiTrackerAnsweredCount") ?? 0) : 0
            countBox.text = "[📊 репорт: \(answeredCount)]"
            countBox.textAlignment = .center
            countBox.textColor = UIColor(red: 0.25, green: 1.0, blue: 0.68, alpha: 1)
            countBox.font = .systemFont(ofSize: 10, weight: .heavy)
            countBox.backgroundColor = UIColor(red: 0.02, green: 0.20, blue: 0.15, alpha: 1)
            countBox.layer.cornerRadius = 7
            countBox.layer.borderWidth = 1.3
            countBox.layer.borderColor = UIColor(red: 0.20, green: 0.95, blue: 0.58, alpha: 1).cgColor
            countBox.widthAnchor.constraint(equalToConstant: 112).isActive = true
            trackerActionRow.addArrangedSubview(countBox)

            if trackerReport != nil {
                let answeredButton = makeKey("✓ ОТВЕТИЛ", special: true) { [weak self] in
                    self?.markTrackerReportAnswered()
                }
                answeredButton.backgroundColor = UIColor(red: 0.02, green: 0.42, blue: 0.23, alpha: 1)
                answeredButton.layer.borderColor = UIColor(red: 0.20, green: 1.0, blue: 0.55, alpha: 1).cgColor
                answeredButton.titleLabel?.font = .systemFont(ofSize: 10, weight: .heavy)
                trackerActionRow.addArrangedSubview(answeredButton)

                let notAnsweredButton = makeKey("✕ НЕ ОТВЕТИЛ", special: true) { [weak self] in
                    self?.skipTrackerReport()
                }
                notAnsweredButton.backgroundColor = UIColor(red: 0.40, green: 0.05, blue: 0.10, alpha: 1)
                notAnsweredButton.layer.borderColor = UIColor(red: 1.0, green: 0.20, blue: 0.32, alpha: 1).cgColor
                notAnsweredButton.titleLabel?.font = .systemFont(ofSize: 9, weight: .heavy)
                trackerActionRow.addArrangedSubview(notAnsweredButton)
            } else {
                let waiting = UILabel()
                waiting.text = "ОТВЕТОВ СЕГОДНЯ"
                waiting.textColor = UIColor(white: 0.72, alpha: 1)
                waiting.font = .systemFont(ofSize: 9, weight: .bold)
                waiting.textAlignment = .center
                trackerActionRow.addArrangedSubview(waiting)
            }
            stack.addArrangedSubview(trackerActionRow)

            // Tracker is a control-only surface: never append letter or number rows.
            return
        }

        // ID and Time fields are pinned above bodyScroll by buildKeyboard().

        // The outer bodyScroll already provides vertical scrolling. Keep the
        // command grid directly in its content stack to avoid nested scroll views
        // with competing fixed-height constraints during category changes.
        let commandsGrid = UIStackView()
        commandsGrid.axis = .vertical
        commandsGrid.spacing = 4
        commandsGrid.translatesAutoresizingMaskIntoConstraints = false

        var commandRow: UIStackView?
        var commandCount = 0

        func addCommandButton(_ button: UIButton) {
            if commandCount % 3 == 0 {
                let row = UIStackView()
                row.axis = .horizontal
                row.spacing = 4
                row.distribution = .fillEqually
                row.heightAnchor.constraint(equalToConstant: 33).isActive = true
                commandsGrid.addArrangedSubview(row)
                commandRow = row
            }
            commandRow?.addArrangedSubview(button)
            commandCount += 1
        }

        // Quick-reply buttons must remain hidden until a report is detected.
        // Other keyboard categories continue to show their saved commands.
        if selectedCategory != "tracker" || trackerReport != nil {
            let visibleCommands = savedCommands()
            recordKeyboardBuildDiagnostic("build: creating command buttons count=\(visibleCommands.count) category=\(selectedCategory)")
            for (index, item) in visibleCommands.enumerated() {
                let name = item["name"] as? String ?? "Кнопка"
                recordKeyboardBuildDiagnostic("build: create button \(index + 1)/\(visibleCommands.count) name=\(name)")
                let button = makeKey(name, special: true) { [weak self] in
                    self?.runCommand(item)
                }
                button.titleLabel?.font = .systemFont(ofSize: 10, weight: .semibold)
                button.titleLabel?.numberOfLines = 2
                button.titleLabel?.lineBreakMode = .byWordWrapping
                button.titleLabel?.textAlignment = .center
                button.titleLabel?.adjustsFontSizeToFitWidth = true
                button.titleLabel?.minimumScaleFactor = 0.72
                recordKeyboardBuildDiagnostic("build: add button \(index + 1)/\(visibleCommands.count) name=\(name)")
                addCommandButton(button)
                recordKeyboardBuildDiagnostic("build: button added \(index + 1)/\(visibleCommands.count)")
            }
        }

        if (selectedCategory != "tracker" || trackerReport != nil),
           let playerID = pendingSpectateID {
            let spec = makeKey("/sp \(playerID)", special: true) { [weak self] in
                guard let self else { return }
                self.textDocumentProxy.insertText("/sp \(playerID)")
                self.pendingSpectateID = nil
                self.buildKeyboard()
            }
            addCommandButton(spec)
        }

        if commandCount == 0 && selectedCategory != "tracker" {
            let hint = UILabel()
            hint.text = "Нет кнопок в этой категории"
            hint.textColor = UIColor(white: 0.68, alpha: 1)
            hint.font = .systemFont(ofSize: 11)
            hint.textAlignment = .center
            hint.heightAnchor.constraint(equalToConstant: 33).isActive = true
            commandsGrid.addArrangedSubview(hint)
        } else if let lastRow = commandRow, commandCount % 3 != 0 {
            while lastRow.arrangedSubviews.count < 3 {
                let spacer = UIView()
                spacer.isUserInteractionEnabled = false
                lastRow.addArrangedSubview(spacer)
            }
        }

        stack.addArrangedSubview(commandsGrid)

        if smartMode, smartFieldIndex < smartFields.count {
            let field = smartFields[smartFieldIndex]

            let prompt = UILabel()
            prompt.text = "Введите \(field.key): " + smartInput
            prompt.textColor = UIColor(
                red: 1, green: 0.45, blue: 0.62, alpha: 1
            )
            prompt.font = .systemFont(
                ofSize: 12, weight: .semibold
            )
            prompt.heightAnchor.constraint(
                equalToConstant: 20
            ).isActive = true

            stack.addArrangedSubview(prompt)

            let actions = UIStackView()
            actions.axis = .horizontal
            actions.spacing = 6

            let next = makeKey(
                smartFieldIndex == smartFields.count - 1
                    ? "Готово ✓"
                    : "Далее →",
                special: true
            ) { [weak self] in
                self?.completeSmartField()
            }

            let skip = makeKey(
                "Пропустить",
                special: true
            ) { [weak self] in
                self?.skipSmartField()
            }

            next.heightAnchor.constraint(
                equalToConstant: 26
            ).isActive = true

            skip.heightAnchor.constraint(
                equalToConstant: 26
            ).isActive = true

            actions.addArrangedSubview(next)

            if field.optional {
                actions.addArrangedSubview(skip)
            }

            stack.addArrangedSubview(actions)
        }

        recordKeyboardBuildDiagnostic("build: complete category=\(selectedCategory) level=\(adminLevel)")
    }

    // Fixed typing keys live outside the scroll view. Only command buttons
    // are allowed to move vertically; the keyboard itself never scrolls.
    private func buildFixedTypingRows(in container: UIStackView) {
        guard ["commands", "admin", "punishment", "famwar"].contains(selectedCategory) || smartMode else {
            return
        }
        let rows = isNumbers ? numbers : letters
        for keys in rows {
            let row = UIStackView()
            row.axis = .horizontal
            row.spacing = 3
            row.distribution = .fillEqually
            row.heightAnchor.constraint(equalToConstant: 25).isActive = true
            for key in keys {
                let shown = isNumbers ? key : (key == "⇧" || key == "⌫" ? key : (isShifted ? key.uppercased() : key.lowercased()))
                let button = makeKey(shown, special: ["⇧", "⌫"].contains(key)) { [weak self] in
                    self?.handle(key)
                }
                button.titleLabel?.font = .systemFont(ofSize: 14, weight: .bold)
                button.layer.cornerRadius = 8
                row.addArrangedSubview(button)
            }
            container.addArrangedSubview(row)
        }
    }

    private func buildBottomTypingRow(in container: UIStackView) {
        // Tracker and Teleport must never show 123, Space, dot or Return.
        guard selectedCategory != "tracker" && selectedCategory != "teleport" else {
            return
        }
        for key in ["123", "space", ".", "↵"] {
            let title = key == "space" ? "Space" : key
            let button = makeKey(title, special: true) { [weak self] in self?.handle(key) }
            button.heightAnchor.constraint(equalToConstant: 26).isActive = true
            button.layer.cornerRadius = 8
            button.layer.borderWidth = 1.5
            button.layer.borderColor = (isHolidayTheme
                ? UIColor(red: 0.92, green: 0.76, blue: 0.38, alpha: 0.98)
                : UIColor(red: 0.07, green: 0.81, blue: 1.0, alpha: 0.95)).cgColor
            container.addArrangedSubview(button)
        }
    }

    // Загрузка новой карты из ресурсов клавиатуры.
    // Старая встроенная Base64-карта больше не используется.
    private func loadTeleportMapImage() -> UIImage? {
        let bundles = [
            Bundle.main,
            Bundle(for: KeyboardViewController.self)
        ]

        for bundle in bundles {
            if let url = bundle.url(
                forResource: "GrandMap",
                withExtension: "jpg"
            ),
            let data = try? Data(contentsOf: url),
            let image = UIImage(
                data: data,
                scale: UIScreen.main.scale
            ) {
                NSLog(
                    "GTKeyboard: NEW GrandMap.jpg loaded (%@)",
                    NSCoder.string(for: image.size)
                )
                return image
            }
        }

        NSLog(
            "GTKeyboard ERROR: GrandMap.jpg missing or could not be decoded"
        )

        return nil
    }

    private func loadTeleportMapData() -> TeleportMapData? {
        guard let url = Bundle.main.url(
            forResource: "teleport-coordinates",
            withExtension: "json"
        ) else {
            NSLog("GTKeyboard ERROR: teleport-coordinates.json is missing from the keyboard bundle")
            return nil
        }

        do {
            let data = try Data(contentsOf: url)
            let decoded = try JSONDecoder().decode(TeleportMapData.self, from: data)
            let calibration = decoded.calibration
            let validCoordinates = decoded.coordinates.enumerated().allSatisfy { index, coordinate in
                coordinate.id == index + 1 &&
                    coordinate.x.isFinite &&
                    coordinate.y.isFinite &&
                    coordinate.z.isFinite
            }
            let validCalibration = calibration.referenceImageSize > 0 &&
                calibration.androidSourceImageSize > 0 &&
                calibration.iosToAndroidHomography.count == 9 &&
                calibration.androidPixelToWorld.count == 6 &&
                calibration.iosToAndroidHomography.allSatisfy(\.isFinite) &&
                calibration.androidPixelToWorld.allSatisfy(\.isFinite)

            guard decoded.schemaVersion == 1,
                  decoded.coordinates.count == 1891,
                  validCoordinates,
                  decoded.playableArea.count >= 3,
                  validCalibration,
                  decoded.playableArea.allSatisfy({ $0.x.isFinite && $0.y.isFinite }) else {
                NSLog("GTKeyboard ERROR: teleport coordinate database failed validation")
                return nil
            }
            return decoded
        } catch {
            NSLog("GTKeyboard ERROR: unable to read teleport coordinate database: %@", error.localizedDescription)
            return nil
        }
    }

    private func buildTeleportMap(in stack: UIStackView) {
        let hasCoordinateData = teleportMapData != nil
        stack.alignment = .center
        // Широкая область карты: изображение целиком остаётся внутри рамки.
        let mapWidth = min(max(view.bounds.width - 24, 240), 266)
        let mapHeight: CGFloat = 140

        let container = UIView()
        container.translatesAutoresizingMaskIntoConstraints = false
        container.heightAnchor.constraint(equalToConstant: mapHeight).isActive = true
        container.widthAnchor.constraint(equalToConstant: mapWidth).isActive = true

        let scroll = UIScrollView()
        scroll.translatesAutoresizingMaskIntoConstraints = false
        scroll.minimumZoomScale = 1
        scroll.maximumZoomScale = 5
        scroll.bouncesZoom = false
        scroll.showsHorizontalScrollIndicator = false
        scroll.showsVerticalScrollIndicator = false
        scroll.contentInsetAdjustmentBehavior = .never
        scroll.clipsToBounds = true
        scroll.bounces = false
        scroll.delegate = self
        scroll.backgroundColor = .black
        container.addSubview(scroll)

        NSLayoutConstraint.activate([
            scroll.leadingAnchor.constraint(equalTo: container.leadingAnchor),
            scroll.trailingAnchor.constraint(equalTo: container.trailingAnchor),
            scroll.topAnchor.constraint(equalTo: container.topAnchor),
            scroll.bottomAnchor.constraint(equalTo: container.bottomAnchor)
        ])

        if let image = loadTeleportMapImage() {
            let imageView = UIImageView(image: image)
            imageView.frame = CGRect(x: 0, y: 0, width: mapWidth, height: mapHeight)
            imageView.contentMode = .scaleAspectFit
            imageView.backgroundColor = .black
            imageView.isOpaque = true
            imageView.layer.magnificationFilter = .trilinear
            imageView.layer.minificationFilter = .trilinear
            imageView.isUserInteractionEnabled = true
            imageView.accessibilityLabel = "Карта телепортов"
            scroll.addSubview(imageView)
            scroll.contentSize = imageView.bounds.size
            teleportMapImageView = imageView
            teleportMapScrollView = scroll
            scroll.minimumZoomScale = 1
            scroll.maximumZoomScale = 5
            scroll.zoomScale = min(max(teleportMapZoomScale, 1), 5)

            imageView.addGestureRecognizer(
                UITapGestureRecognizer(target: self, action: #selector(handleTeleportMapTap(_:)))
            )
            let doubleTap = UITapGestureRecognizer(target: self, action: #selector(handleTeleportMapDoubleTap(_:)))
            doubleTap.numberOfTapsRequired = 2
            imageView.addGestureRecognizer(doubleTap)
        } else {
            let missing = UILabel()
            missing.text = "Карта не декодирована"
            missing.textColor = .white
            missing.textAlignment = .center
            missing.frame = CGRect(x: 0, y: 0, width: mapWidth, height: mapHeight)
            scroll.addSubview(missing)
            scroll.contentSize = missing.bounds.size
        }

        stack.addArrangedSubview(container)

        let zoomRow = UIStackView()
        zoomRow.axis = .horizontal
        zoomRow.spacing = 8
        zoomRow.distribution = .fillEqually
        for (title, delta) in [("−", CGFloat(-1)), ("Сбросить масштаб", CGFloat(0)), ("+", CGFloat(1))] {
            let button = makeTrackerKey(title) { [weak self] in
                guard let self, let scroll = self.teleportMapScrollView else { return }
                if delta == 0 {
                    self.teleportMapZoomScale = 1
                    scroll.setZoomScale(1, animated: true)
                } else {
                    let next = min(max(scroll.zoomScale + delta, scroll.minimumZoomScale), scroll.maximumZoomScale)
                    self.teleportMapZoomScale = next
                    scroll.setZoomScale(next, animated: true)
                }
            }
            button.heightAnchor.constraint(equalToConstant: 27).isActive = true
            zoomRow.addArrangedSubview(button)
        }
        stack.addArrangedSubview(zoomRow)

        let coordinate = UILabel()
        coordinate.text = "Коснись карты, чтобы выбрать /pos"
        if let command = selectedMapCommand {
            coordinate.text = "Координаты: " + command
        } else if !hasCoordinateData {
            coordinate.text = "База координат не загружена"
        }
        coordinate.textColor = .white
        coordinate.font = .systemFont(ofSize: 12, weight: .semibold)
        coordinate.textAlignment = .center
        coordinate.adjustsFontSizeToFitWidth = true
        coordinate.minimumScaleFactor = 0.75
        coordinate.heightAnchor.constraint(equalToConstant: 22).isActive = true
        coordinate.widthAnchor.constraint(equalToConstant: mapWidth).isActive = true
        mapCoordinateLabel = coordinate
        stack.addArrangedSubview(coordinate)

        let insert = makeTrackerKey("Вставить команду /pos") { [weak self] in
            guard let self, let command = self.selectedMapCommand else { return }
            self.textDocumentProxy.insertText(command)
        }
        insert.heightAnchor.constraint(equalToConstant: 30).isActive = true
        insert.widthAnchor.constraint(equalToConstant: mapWidth).isActive = true
        insert.isEnabled = hasCoordinateData && selectedMapCommand != nil
        insert.alpha = insert.isEnabled ? 1 : 0.5
        mapInsertButton = insert
        stack.addArrangedSubview(insert)
    }

    @objc private func handleTeleportMapDoubleTap(_ recognizer: UITapGestureRecognizer) {
        guard let scroll = teleportMapScrollView else { return }
        let next: CGFloat = scroll.zoomScale > 1.1 ? 1 : 2.5
        teleportMapZoomScale = next
        scroll.setZoomScale(next, animated: true)
    }

    @objc private func handleTeleportMapTap(
        _ recognizer: UITapGestureRecognizer
    ) {
        guard let imageView = recognizer.view as? UIImageView else { return }
        let point = recognizer.location(in: imageView)
        guard let data = teleportMapData else {
            clearMapCommand(message: "База координат не загружена")
            return
        }
        guard let image = imageView.image else {
            clearMapCommand(message: "Карта не загружена")
            return
        }

        let imageSize = image.size
        let scale = min(imageView.bounds.width / imageSize.width, imageView.bounds.height / imageSize.height)
        let displayedSize = CGSize(width: imageSize.width * scale, height: imageSize.height * scale)
        let imageRect = CGRect(
            x: (imageView.bounds.width - displayedSize.width) / 2,
            y: (imageView.bounds.height - displayedSize.height) / 2,
            width: displayedSize.width,
            height: displayedSize.height
        )
        guard imageRect.contains(point) else {
            clearMapCommand()
            return
        }

        let referenceSize = CGFloat(data.calibration.referenceImageSize)
        let imagePoint = CGPoint(
            x: (point.x - imageRect.minX) / imageRect.width * referenceSize,
            y: (point.y - imageRect.minY) / imageRect.height * referenceSize
        )
        guard let worldPoint = teleportWorldCoordinate(for: imagePoint, calibration: data.calibration),
              isInsidePlayableArea(worldPoint, polygon: data.playableArea),
              let nearest = nearestTeleportCoordinate(to: worldPoint, in: data.coordinates) else {
            clearMapCommand()
            return
        }
        setMapCommand(x: nearest.x, y: nearest.y, z: nearest.z)
    }

    private func teleportWorldCoordinate(
        for imagePoint: CGPoint,
        calibration: TeleportMapCalibration
    ) -> (x: Double, y: Double)? {
        let homography = calibration.iosToAndroidHomography
        let imageX = Double(imagePoint.x)
        let imageY = Double(imagePoint.y)
        let denominator = homography[6] * imageX + homography[7] * imageY + homography[8]
        guard denominator.isFinite, abs(denominator) > 0.000001 else { return nil }

        let referenceX = (homography[0] * imageX + homography[1] * imageY + homography[2]) / denominator
        let referenceY = (homography[3] * imageX + homography[4] * imageY + homography[5]) / denominator
        let sourceScale = calibration.androidSourceImageSize / calibration.referenceImageSize
        let sourceX = referenceX * sourceScale
        let sourceY = referenceY * sourceScale
        let affine = calibration.androidPixelToWorld
        let worldX = affine[0] * sourceX + affine[1] * sourceY + affine[2]
        let worldY = affine[3] * sourceX + affine[4] * sourceY + affine[5]
        guard worldX.isFinite, worldY.isFinite else { return nil }
        return (worldX, worldY)
    }

    private func isInsidePlayableArea(
        _ point: (x: Double, y: Double),
        polygon: [TeleportMapBoundaryPoint]
    ) -> Bool {
        var isInside = false
        var previous = polygon[polygon.count - 1]

        for current in polygon {
            let dx = current.x - previous.x
            let dy = current.y - previous.y
            let lengthSquared = dx * dx + dy * dy
            let projection = (point.x - previous.x) * dx + (point.y - previous.y) * dy
            let cross = (point.x - previous.x) * dy - (point.y - previous.y) * dx
            if lengthSquared > 0,
               projection >= -lengthSquared * 0.0001,
               projection <= lengthSquared * 1.0001,
               abs(cross) <= sqrt(lengthSquared) {
                return true
            }

            if (current.y > point.y) != (previous.y > point.y) {
                let crossingX = (previous.x - current.x) * (point.y - current.y) /
                    (previous.y - current.y) + current.x
                if point.x < crossingX {
                    isInside.toggle()
                }
            }
            previous = current
        }
        return isInside
    }

    private func nearestTeleportCoordinate(
        to point: (x: Double, y: Double),
        in coordinates: [TeleportMapCoordinate]
    ) -> TeleportMapCoordinate? {
        coordinates.min { lhs, rhs in
            let leftX = lhs.x - point.x
            let leftY = lhs.y - point.y
            let rightX = rhs.x - point.x
            let rightY = rhs.y - point.y
            let leftDistance = leftX * leftX + leftY * leftY
            let rightDistance = rightX * rightX + rightY * rightY
            if leftDistance == rightDistance {
                return lhs.id < rhs.id
            }
            return leftDistance < rightDistance
        }
    }

    private func clearMapCommand(message: String = "Коснись карты, чтобы выбрать /pos") {
        selectedMapCommand = nil
        UserDefaults.standard.removeObject(forKey: "lastSelectedMapCommand")
        mapCoordinateLabel?.text = message
        mapInsertButton?.isEnabled = false
        mapInsertButton?.alpha = 0.5
    }

    private func setMapCommand(
        x: Double,
        y: Double,
        z: Double
    ) {
        let command = "/pos \(formatTeleportNumber(x)) \(formatTeleportNumber(y)) \(formatTeleportNumber(z))"
        selectedMapCommand = command
        UserDefaults.standard.set(command, forKey: "lastSelectedMapCommand")
        mapCoordinateLabel?.text = "Координаты: \(command)"

        mapInsertButton?.setTitle(
            "Вставить команду /pos",
            for: .normal
        )

        mapInsertButton?.isEnabled = true
        mapInsertButton?.alpha = 1
    }

    private func formatTeleportNumber(_ value: Double) -> String {
        if value.rounded() == value {
            return String(Int64(value))
        }
        var formatted = String(format: "%.3f", locale: Locale(identifier: "en_US_POSIX"), value)
        while formatted.last == "0" {
            formatted.removeLast()
        }
        if formatted.last == "." {
            formatted.removeLast()
        }
        return formatted
    }

    private func makeTrackerKey(
        _ title: String,
        action: @escaping () -> Void
    ) -> UIButton {
        let button = UIButton(type: .system)

        button.setTitle(title, for: .normal)
        button.titleLabel?.font = .systemFont(
            ofSize: 10, weight: .bold
        )
        button.titleLabel?.numberOfLines = 2
        button.setTitleColor(.white, for: .normal)

        button.backgroundColor = UIColor(
            red: 0.08, green: 0.42, blue: 0.22, alpha: 1
        )

        button.layer.cornerRadius = 7
        button.layer.borderWidth = 1

        button.layer.borderColor = UIColor(
            red: 0.25, green: 0.9, blue: 0.5, alpha: 0.8
        ).cgColor

        if title == "🌐" {
            if needsInputModeSwitchKey {
                // Use UIKit's standard input-mode list where a custom
                // switch key is requested.
                button.addTarget(
                    self,
                    action: #selector(handleInputModeList(from:with:)),
                    for: .allTouchEvents
                )
            } else {
                // Face ID iPhones usually provide a system-bar switcher.
                // This in-keyboard fallback advances explicitly so switching
                // still works even if the system-bar gesture dismisses focus.
                button.addAction(
                    UIAction { [weak self] _ in
                        self?.advanceToNextInputMode()
                    },
                    for: .touchUpInside
                )
            }
        } else {
            button.addAction(
                UIAction { _ in action() },
                for: .touchUpInside
            )
        }

        return button
    }

    private func makeKey(
        _ title: String,
        special: Bool,
        action: @escaping () -> Void
    ) -> UIButton {
        let button = UIButton(type: .system)

        button.setTitle(title, for: .normal)
        button.titleLabel?.font = .systemFont(
            ofSize: title.count == 1 ? 18 : 12,
            weight: title.count == 1 ? .bold : .semibold
        )
        button.setTitleColor(.white, for: .normal)

        button.backgroundColor = special
            ? (isHolidayTheme
                ? UIColor(red: 0.48, green: 0.055, blue: 0.10, alpha: 1)
                : UIColor(red: 0.02, green: 0.27, blue: 0.56, alpha: 1))
            : (isHolidayTheme
                ? UIColor(red: 0.025, green: 0.16, blue: 0.095, alpha: 1)
                : UIColor(red: 0.025, green: 0.07, blue: 0.17, alpha: 1))

        button.layer.cornerRadius = 11
        button.layer.borderWidth = 1.8
        button.layer.shadowColor = (isHolidayTheme
            ? UIColor(red: 0.88, green: 0.68, blue: 0.25, alpha: 1)
            : UIColor(red: 0.02, green: 0.65, blue: 1.0, alpha: 1)).cgColor
        button.layer.shadowRadius = 5
        button.layer.shadowOpacity = 0.75
        button.layer.shadowOffset = .zero

        button.layer.borderColor = (isHolidayTheme
            ? UIColor(red: 0.92, green: 0.76, blue: 0.38, alpha: 0.98)
            : UIColor(red: 0.07, green: 0.81, blue: 1.0, alpha: 0.95)).cgColor

        if title == "⌫" {
            let holdToClear = UILongPressGestureRecognizer(target: self, action: #selector(clearAllInputFromLongPress(_:)))
            holdToClear.minimumPressDuration = 0.55
            holdToClear.cancelsTouchesInView = true
            button.addGestureRecognizer(holdToClear)
        }

        if title == "🌐" {
            if needsInputModeSwitchKey {
                // Use UIKit's standard input-mode list where a custom
                // switch key is requested.
                button.addTarget(
                    self,
                    action: #selector(handleInputModeList(from:with:)),
                    for: .allTouchEvents
                )
            } else {
                // Face ID iPhones usually provide a system-bar switcher.
                // This in-keyboard fallback advances explicitly so switching
                // still works even if the system-bar gesture dismisses focus.
                button.addAction(
                    UIAction { [weak self] _ in
                        self?.advanceToNextInputMode()
                    },
                    for: .touchUpInside
                )
            }
        } else {
            button.addAction(
                UIAction { _ in action() },
                for: .touchUpInside
            )
        }

        return button
    }

    private func runCommand(_ item: [String: Any]) {
        smartValues = [:]
        // A command tap must not leave the ID/Time field in typing mode.
        // Keep the entered values visible and reusable after insertion.
        activeQuickField = ""

        let template = (item["template"] as? String)
            ?? (item["command"] as? String)
            ?? (item["text"] as? String)
        guard let template, !template.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
            recordKeyboardBuildDiagnostic("command: rejected because template is missing", flush: true)
            showKeyboardNotice("У этой кнопки не найден шаблон команды. Проверь её настройки в приложении.")
            return
        }

        let regex = try? NSRegularExpression(
            pattern: #"\{([a-zA-Zа-яА-Я0-9_]+)(\?)?\}"#
        )

        let ns = template as NSString

        let matches = regex?.matches(
            in: template,
            range: NSRange(location: 0, length: ns.length)
        ) ?? []

        var seen = Set<String>()

        smartFields = matches.compactMap { match in
            let key = ns.substring(with: match.range(at: 1))

            guard seen.insert(key).inserted else {
                return nil
            }

            let lower = key.lowercased()
            let quickKey = lower == "initial" ? "inicial" : lower

            let optional =
                match.range(at: 2).location != NSNotFound
                || ["inicial", "initial"].contains(lower)

            if lower == "id",
               selectedCategory == "tracker",
               let reportID = trackerReport?["id"] as? String,
               Int(reportID).map({ $0 > 0 }) == true {
                // In Tracker, bind the detected report ID automatically so
                // choosing a reply inserts /ans <detected ID> plus its text.
                smartValues[key] = reportID
            } else if let value = quickValues[quickKey], !value.isEmpty {
                smartValues[key] = value
            }

            return (
                token: ns.substring(with: match.range),
                key: key,
                optional: optional
            )
        }

        // After any Tracker reply is inserted, expose the /sp button for
        // that same report ID. iOS does not let a keyboard extension press
        // the game's Send button, so the admin sends the reply, then taps /sp.
        let wantsSpec = selectedCategory == "tracker" || (item["spectate"] as? Bool ?? false)

        if wantsSpec && !smartFields.contains(
            where: { $0.key.lowercased() == "id" }
        ) {
            smartFields.append(
                (token: "{id}", key: "id", optional: false)
            )
        }

        smartCommand = item
        smartFieldIndex = 0
        smartInput = ""

        advanceToMissingFieldOrFinish()
    }

    private func advanceToMissingFieldOrFinish() {
        while smartFieldIndex < smartFields.count {
            let field = smartFields[smartFieldIndex]

            if let value = smartValues[field.key], !value.isEmpty {
                smartFieldIndex += 1
            } else {
                break
            }
        }

        if smartFieldIndex >= smartFields.count {
            finishSmartCommand()
        } else {
            smartMode = true
            buildKeyboard()
        }
    }

    private func completeSmartField() {
        let field = smartFields[smartFieldIndex]

        let value = smartInput.trimmingCharacters(
            in: .whitespacesAndNewlines
        )

        if value.isEmpty && !field.optional {
            return
        }

        smartValues[field.key] = value
        let normalizedKey = field.key.lowercased()
        if normalizedKey == "id" || normalizedKey == "time" {
            quickValues[normalizedKey] = value
        }
        smartInput = ""
        smartFieldIndex += 1

        advanceToMissingFieldOrFinish()
    }

    private func skipSmartField() {
        smartValues[smartFields[smartFieldIndex].key] = ""
        smartInput = ""
        smartFieldIndex += 1

        advanceToMissingFieldOrFinish()
    }

    private func finishSmartCommand() {
        let template = (smartCommand?["template"] as? String)
            ?? (smartCommand?["command"] as? String)
            ?? (smartCommand?["text"] as? String)
        guard let template, !template.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
            recordKeyboardBuildDiagnostic("command: finish rejected because template is missing", flush: true)
            showKeyboardNotice("У этой кнопки не найден шаблон команды. Проверь её настройки в приложении.")
            return
        }

        if selectedCategory == "famwar" {
            let hasID = smartFields.contains { $0.key.lowercased() == "id" }
            let hasTime = smartFields.contains { $0.key.lowercased() == "time" }
            let id = smartValues.first { $0.key.lowercased() == "id" }?.value.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
            let time = smartValues.first { $0.key.lowercased() == "time" }?.value.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
            guard hasID, hasTime, !id.isEmpty, !time.isEmpty else {
                showKeyboardNotice("Для команды Fam-War заполни оба обязательных поля: ID и Time.")
                return
            }
        }

        var output = template

        for field in smartFields {
            output = output.replacingOccurrences(
                of: field.token,
                with: smartValues[field.key] ?? ""
            )
        }

        output = output.replacingOccurrences(
            of: #"\s*\|\s*$"#,
            with: "",
            options: .regularExpression
        )

        output = output.replacingOccurrences(
            of: #"[ \t]{2,}"#,
            with: " ",
            options: .regularExpression
        )

        output = output.trimmingCharacters(
            in: .whitespacesAndNewlines
        )

        guard !output.isEmpty else {
            showKeyboardNotice("Команда пустая. Проверь заполнение ID и Time.")
            return
        }
        textDocumentProxy.insertText(output)
        recordKeyboardBuildDiagnostic("command: inserted template length=\(output.count)", flush: true)

        if (selectedCategory == "tracker" || (smartCommand?["spectate"] as? Bool ?? false)),
           let id = smartValues.first(
               where: { $0.key.lowercased() == "id" }
           )?.value,
           !id.isEmpty {
            pendingSpectateID = id
        }

        smartMode = false
        activeQuickField = ""
        smartCommand = nil
        smartFields = []
        smartValues = [:]

        buildKeyboard()
    }

    @objc private func clearAllInputFromLongPress(_ gesture: UILongPressGestureRecognizer) {
        guard gesture.state == .began else { return }
        if smartMode {
            smartInput = ""
            buildKeyboard()
            return
        }
        if !activeQuickField.isEmpty {
            quickValues[activeQuickField] = ""
            buildKeyboard()
            return
        }
        // UITextDocumentProxy intentionally exposes only nearby context.
        // Delete everything available before the cursor without moving focus.
        var safety = 0
        while let context = textDocumentProxy.documentContextBeforeInput,
              !context.isEmpty, safety < 1000 {
            textDocumentProxy.deleteBackward()
            safety += 1
        }
    }

    private func handle(_ key: String) {
        if smartMode {
            switch key {
            case "⌫":
                if !smartInput.isEmpty {
                    smartInput.removeLast()
                    buildKeyboard()
                }

            case "↵":
                completeSmartField()

            case "space":
                smartInput.append(" ")
                buildKeyboard()

            case "⇧":
                isShifted.toggle()
                buildKeyboard()

            case "123":
                isNumbers.toggle()
                buildKeyboard()

            case "🌐":
                break

            case "😊":
                smartInput.append("😊")
                buildKeyboard()

            default:
                smartInput.append(
                    isShifted ? key.lowercased() : key.uppercased()
                )

                if isShifted {
                    isShifted = false
                }

                buildKeyboard()
            }

            return
        }

        if activeQuickField != "" {
            switch key {
            case "⌫":
                if !(quickValues[activeQuickField] ?? "").isEmpty {
                    quickValues[activeQuickField]?.removeLast()
                    buildKeyboard()
                }

            case "↵":
                activeQuickField = ""
                buildKeyboard()

            case "space":
                quickValues[activeQuickField, default: ""] += " "
                buildKeyboard()

            case "⇧":
                isShifted.toggle()
                buildKeyboard()

            case "123":
                isNumbers.toggle()
                buildKeyboard()

            case "🌐":
                break

            case "😊":
                quickValues[activeQuickField, default: ""] += "😊"
                buildKeyboard()

            default:
                quickValues[activeQuickField, default: ""] +=
                    isShifted ? key.uppercased() : key.lowercased()

                if isShifted {
                    isShifted = false
                }

                buildKeyboard()
            }

            return
        }

        switch key {
        case "⌫":
            textDocumentProxy.deleteBackward()

        case "↵":
            textDocumentProxy.insertText("\n")

        case "space":
            textDocumentProxy.insertText(" ")

        case "⇧":
            isShifted.toggle()
            buildKeyboard()

        case "123":
            isNumbers.toggle()
            buildKeyboard()

        case "🌐":
                break

        case "😊":
            textDocumentProxy.insertText("😊")

        default:
            textDocumentProxy.insertText(
                isShifted ? key.uppercased() : key.lowercased()
            )

            if isShifted {
                isShifted = false
                buildKeyboard()
            }
        }
    }
}

extension KeyboardViewController: UIScrollViewDelegate {
    func viewForZooming(in scrollView: UIScrollView) -> UIView? {
        guard scrollView === teleportMapScrollView else { return nil }
        return teleportMapImageView
    }

    func scrollViewDidZoom(_ scrollView: UIScrollView) {
        guard scrollView === teleportMapScrollView else { return }
        teleportMapZoomScale = scrollView.zoomScale
        centerZoomedMap(in: scrollView)
    }

    private func centerZoomedMap(in scroll: UIScrollView) {
        guard let imageView = teleportMapImageView else { return }
        let horizontal = max(0, (scroll.bounds.width - imageView.frame.width) / 2)
        let vertical = max(0, (scroll.bounds.height - imageView.frame.height) / 2)
        scroll.contentInset = UIEdgeInsets(top: vertical, left: horizontal, bottom: vertical, right: horizontal)
    }

    func scrollViewDidEndZooming(_ scrollView: UIScrollView, with view: UIView?, atScale scale: CGFloat) {
        guard scrollView === teleportMapScrollView else { return }
        teleportMapZoomScale = scale
        centerZoomedMap(in: scrollView)
    }
}