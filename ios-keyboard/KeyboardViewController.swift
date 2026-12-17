
import UIKit
import ReplayKit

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
        if let teamID = components.first(where: { component in
            component.count == 10 &&
            component == component.uppercased() &&
            component.allSatisfy({ $0.isLetter || $0.isNumber })
        }) {
            return "com.gtiphonextools.app.\(teamID).broadcast"
        }
        return "com.gtiphonextools.app.broadcast"
    }

    private let categoryTabs: [(String, String)] = [
        ("Обычный", "commands"),
        ("Admin", "admin"),
        ("🔨 Наказания", "punishment"),
        ("Fam-War", "famwar"),
        ("Teleport", "teleport"),
        ("Быстрые ответы", "replies"),
        ("Трекер", "tracker")
    ]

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
    private var adminLevel: Int = 1
    private var keyboardHeightConstraint: NSLayoutConstraint?
    private var sharedSettingsTimer: Timer?
    private var lastSyncDiagnostic = ""
    private var lastSharedCommands = ""
    private var lastTrackerReport = ""
    private var trackerReport: [String: Any]?
    private weak var trackerRecordingLabel: UILabel?
    private var selectedMapCommand: String?
    private var mapCoordinateLabel: UILabel?
    private var mapInsertButton: UIButton?
    private weak var teleportMapImageView: UIImageView?
    private weak var teleportMapScrollView: UIScrollView?
    private var teleportMapZoomScale: CGFloat = 1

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
        view.backgroundColor = UIColor(
            red: 0.008, green: 0.024, blue: 0.067, alpha: 1
        )
        selectedMapCommand = UserDefaults.standard.string(forKey: "lastSelectedMapCommand")
        let defaults = UserDefaults(suiteName: appGroup)
        let savedLevel = defaults?.integer(forKey: "adminLevel") ?? 1
        adminLevel = min(max(savedLevel == 0 ? 1 : savedLevel, 1), 5)
        applySavedKeyboardHeight()
        buildKeyboard()
    }

    override func viewWillAppear(_ animated: Bool) {
        super.viewWillAppear(animated)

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
    }

    private func startSharedSettingsWatcher() {
        sharedSettingsTimer?.invalidate()

        sharedSettingsTimer = Timer.scheduledTimer(
            withTimeInterval: 1.0,
            repeats: true
        ) { [weak self] _ in
            guard let self else { return }

            // Do not acknowledge a sync from an isolated defaults domain:
            // the extension must first have a real shared App Group container.
            let hasSharedContainer = FileManager.default.containerURL(
                forSecurityApplicationGroupIdentifier: self.appGroup
            ) != nil
            let defaults = hasSharedContainer
                ? UserDefaults(suiteName: self.appGroup)
                : nil
            guard hasSharedContainer, let defaults else {
                self.logSyncDiagnostic(
                    "App Group container unavailable: bundle=\(Bundle.main.bundleIdentifier ?? "unknown"), group=\(self.appGroup)"
                )
                return
            }
            let commands = defaults.string(forKey: "commands") ?? ""
            let height = defaults.integer(forKey: "keyboardHeight")
            let storedLevel = defaults.integer(forKey: "adminLevel")
            let normalizedLevel = min(max(storedLevel == 0 ? 1 : storedLevel, 1), 5)
            let report = defaults.string(forKey: "trackerReport") ?? ""
            let broadcastStatus = defaults.string(forKey: "gtiBroadcastStatus") ?? "waiting"
            let recordingStatus = defaults.string(forKey: "gtiRecordingStatus") ?? "waiting"
            let lastVideoFrameAt = defaults.double(forKey: "gtiBroadcastLastVideoFrameAt")
            let isBroadcastLive = broadcastStatus == "broadcasting" &&
                Date().timeIntervalSince1970 - lastVideoFrameAt < 8
            let trackerEnabled = defaults.bool(forKey: "gtiTrackerEnabled")
            let systemScreenCaptured = UIScreen.screens.contains(where: { $0.isCaptured })
            if isBroadcastLive && recordingStatus == "failed" {
                self.trackerRecordingLabel?.text = "⚠ ВИДЕО НЕ СОХРАНЯЕТСЯ"
            } else if isBroadcastLive {
                self.trackerRecordingLabel?.text = trackerEnabled
                    ? "● REC + ТРЕКЕР"
                    : "● REC · OCR ВЫКЛ"
            } else if broadcastStatus == "starting" {
                self.trackerRecordingLabel?.text = "◌ GT ЗАПУСКАЕТСЯ"
            } else if broadcastStatus == "paused" {
                self.trackerRecordingLabel?.text = "Ⅱ GT ПАУЗА"
            } else if systemScreenCaptured {
                self.trackerRecordingLabel?.text = "● iOS REC · НУЖЕН GT"
            } else {
                self.trackerRecordingLabel?.text = "REC · ВИДЕО"
            }

            // Confirm to the host app that this keyboard extension read the
            // latest shared payload and settings from the App Group.
            let decodedCommands = commands.data(using: .utf8).flatMap {
                try? JSONSerialization.jsonObject(with: $0) as? [String: [[String: Any]]]
            }
            let version = defaults.string(forKey: "syncVersion") ?? ""
            var diagnosticsChanged = false
            if let decodedCommands,
               !version.isEmpty,
               defaults.string(forKey: "keyboardAckVersion") != version {
                // Acknowledge only after the extension has successfully
                // decoded the exact shared command payload it will render.
                let commandCount = decodedCommands.values.reduce(0) { $0 + $1.count }
                defaults.set(commandCount, forKey: "keyboardCommandsCount")
                defaults.set(version, forKey: "keyboardAckVersion")
                defaults.set(Date().timeIntervalSince1970, forKey: "keyboardLastReadAt")
                defaults.set(normalizedLevel, forKey: "keyboardLastReadLevel")
                diagnosticsChanged = true
            }
            let readStatus: String
            if commands.isEmpty {
                readStatus = "commands_missing"
            } else if decodedCommands == nil {
                readStatus = "commands_invalid_json"
            } else if version.isEmpty {
                readStatus = "sync_version_missing"
            } else if defaults.string(forKey: "keyboardAckVersion") == version {
                readStatus = "acknowledged"
            } else {
                readStatus = "payload_read_ack_pending"
            }
            let bundleIdentifier = Bundle.main.bundleIdentifier ?? ""
            if defaults.string(forKey: "keyboardBundleIdentifier") != bundleIdentifier {
                defaults.set(bundleIdentifier, forKey: "keyboardBundleIdentifier")
                diagnosticsChanged = true
            }
            if defaults.string(forKey: "keyboardAppGroupIdentifier") != self.appGroup {
                defaults.set(self.appGroup, forKey: "keyboardAppGroupIdentifier")
                diagnosticsChanged = true
            }
            if !defaults.bool(forKey: "keyboardContainerAvailable") {
                defaults.set(true, forKey: "keyboardContainerAvailable")
                diagnosticsChanged = true
            }
            if defaults.string(forKey: "keyboardLastReadStatus") != readStatus {
                defaults.set(readStatus, forKey: "keyboardLastReadStatus")
                diagnosticsChanged = true
            }
            if diagnosticsChanged { defaults.synchronize() }
            self.logSyncDiagnostic(
                "Read stage=\(readStatus), bundle=\(bundleIdentifier), group=\(self.appGroup), commands=\(decodedCommands?.values.reduce(0) { $0 + $1.count } ?? 0)"
            )

            let reportChanged = report != self.lastTrackerReport

            if reportChanged {
                self.lastTrackerReport = report
                self.trackerReport = self.decodeTrackerReport(report)
            }

            let normalizedHeight = min(
                max(height == 0 || height == 220 ? 225 : height, 150),
                225
            )

            let heightChanged =
                CGFloat(normalizedHeight) != self.keyboardHeight
            let adminLevelChanged = normalizedLevel != self.adminLevel
            if adminLevelChanged { self.adminLevel = normalizedLevel }

            let commandsChanged = commands != self.lastSharedCommands

            if commandsChanged {
                self.lastSharedCommands = commands
            }

            if heightChanged {
                self.applySavedKeyboardHeight()
            }

            if commandsChanged || heightChanged || reportChanged || adminLevelChanged {
                self.buildKeyboard()
            }
        }

        // Do not overwrite lastSharedCommands here. The watcher must compare
        // the App Group payload against the last rendered payload and rebuild
        // the keyboard when commands were saved while the extension was hidden.

        let report = UserDefaults(suiteName: appGroup)?
            .string(forKey: "trackerReport") ?? ""

        lastTrackerReport = report
        trackerReport = decodeTrackerReport(report)
    }

    private func logSyncDiagnostic(_ message: String) {
        guard message != lastSyncDiagnostic else { return }
        lastSyncDiagnostic = message
        NSLog("GTIphonexTools keyboard sync: %@", message)
    }

    private func applySavedKeyboardHeight() {
        let saved = UserDefaults(suiteName: appGroup)?
            .integer(forKey: "keyboardHeight") ?? 225

        keyboardHeight = CGFloat(min(max(saved == 0 || saved == 170 || saved == 185 || saved == 220 || saved == 235 ? 225 : saved, 150), 300))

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
            inputView.allowsSelfSizing = true
        }

        preferredContentSize = CGSize(
            width: 440,
            height: keyboardHeight
        )

        view.invalidateIntrinsicContentSize()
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
              nickname.count >= 2,
              nickname.count <= 24,
              nickname.range(of: #"^[\p{L}\p{N}_]+$"#, options: .regularExpression) != nil,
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

    private func insertTrackerCommand(_ command: String) {
        textDocumentProxy.insertText(command)
    }

    private func savedObject() -> [String: [[String: Any]]] {
        guard let raw = UserDefaults(suiteName: appGroup)?
                .string(forKey: "commands"),
              let data = raw.data(using: .utf8),
              let object = try? JSONSerialization.jsonObject(with: data)
                as? [String: Any] else {
            return [:]
        }

        var result: [String: [[String: Any]]] = [:]

        for (key, value) in object {
            if let items = value as? [[String: Any]] {
                result[key] = items
            }
        }

        return result
    }

    private func savedCommands() -> [[String: Any]] {
        // Quick Replies stays a separate tab; Tracker is a separate status panel.
        let items = savedObject()[selectedCategory] ?? []
        guard ["admin", "punishment", "famwar"].contains(selectedCategory) else {
            return items
        }
        // Commands without a configured minimum level remain available from
        // level 1 for compatibility; new buttons always save an explicit level.
        return items.filter { item in
            let minimumLevel = item["minlevel"] as? Int ?? 1
            return minimumLevel >= 1 && minimumLevel <= adminLevel
        }
    }

    private func buildKeyboard() {
        mapCoordinateLabel = nil
        mapInsertButton = nil

        view.subviews.forEach {
            $0.removeFromSuperview()
        }

        // Keep the brand/REC control and category tabs fixed in place.
        // The content below scrolls inside the 225 px keyboard so Tracker and
        // Teleport controls are not clipped by their taller panels.
        let rootStack = UIStackView()
        rootStack.axis = .vertical
        rootStack.spacing = 2
        rootStack.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(rootStack)

        NSLayoutConstraint.activate([
            rootStack.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            rootStack.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            rootStack.topAnchor.constraint(equalTo: view.topAnchor),
            rootStack.bottomAnchor.constraint(equalTo: view.bottomAnchor, constant: -3)
        ])

        // Keep the custom keyboard UI below the host app's input bar.
        // This top breathing space matches the user's marked red boundary.
        let topSpacer = UIView()
        topSpacer.heightAnchor.constraint(equalToConstant: 0).isActive = true
        rootStack.addArrangedSubview(topSpacer)

        // Always-visible REC control: it is not buried inside the Tracker tab.
        let headerRow = UIStackView()
        headerRow.axis = .horizontal
        headerRow.alignment = .center
        headerRow.spacing = 6
        headerRow.distribution = .fill
        headerRow.heightAnchor.constraint(equalToConstant: 30).isActive = true

        let brandTitle = "[👑 GTIphoneXTools ур. \(adminLevel)]"
        let brand = makeKey(brandTitle, special: true) { }
        brand.titleLabel?.font = .systemFont(ofSize: 11, weight: .heavy)
        brand.titleLabel?.adjustsFontSizeToFitWidth = true
        brand.titleLabel?.minimumScaleFactor = 0.72
        brand.layer.cornerRadius = 12
        brand.layer.borderWidth = 2
        brand.layer.borderColor = UIColor(red: 0.07, green: 0.81, blue: 1.0, alpha: 1).cgColor
        brand.heightAnchor.constraint(equalToConstant: 26).isActive = true
        headerRow.addArrangedSubview(brand)

        let recordingDefaults = UserDefaults(suiteName: appGroup)
        let liveStatus = recordingDefaults?.string(forKey: "gtiBroadcastStatus") ?? "waiting"
        let recordingStatus = recordingDefaults?.string(forKey: "gtiRecordingStatus") ?? "waiting"
        let lastVideoFrame = recordingDefaults?.double(forKey: "gtiBroadcastLastVideoFrameAt") ?? 0
        let isRecording = liveStatus == "broadcasting" && recordingStatus == "recording" && Date().timeIntervalSince1970 - lastVideoFrame < 8
        let isTrackerEnabled = recordingDefaults?.bool(forKey: "gtiTrackerEnabled") ?? false

        let broadcastPicker = RPSystemBroadcastPickerView(frame: .zero)
        let keyboardBundleID = Bundle.main.bundleIdentifier ?? ""
        let appPrefix = "com.gtiphonextools.app."
        let bundleParts = keyboardBundleID.hasPrefix(appPrefix)
            ? keyboardBundleID.dropFirst(appPrefix.count).split(separator: ".")
            : []
        let teamID = bundleParts.first(where: { component in
            component.count == 10 &&
            component == component.uppercased() &&
            component.allSatisfy({ $0.isLetter || $0.isNumber })
        })
        broadcastPicker.preferredExtension = teamID.map {
            "com.gtiphonextools.app.\($0).broadcast"
        } ?? "com.gtiphonextools.app.broadcast"
        broadcastPicker.showsMicrophoneButton = false
        broadcastPicker.tintColor = UIColor(red: 0.02, green: 0.90, blue: 1, alpha: 1)
        broadcastPicker.backgroundColor = UIColor(red: 0.015, green: 0.20, blue: 0.42, alpha: 1)
        broadcastPicker.layer.cornerRadius = 9
        broadcastPicker.layer.borderWidth = 1.5
        broadcastPicker.layer.borderColor = UIColor(red: 0.02, green: 0.86, blue: 1, alpha: 1).cgColor
        broadcastPicker.layer.shadowColor = UIColor(red: 0.02, green: 0.65, blue: 1, alpha: 1).cgColor
        broadcastPicker.layer.shadowRadius = 5
        broadcastPicker.layer.shadowOpacity = 0.75
        broadcastPicker.translatesAutoresizingMaskIntoConstraints = false
        NSLayoutConstraint.activate([
            broadcastPicker.widthAnchor.constraint(equalToConstant: 44),
            broadcastPicker.heightAnchor.constraint(equalToConstant: 27)
        ])
        broadcastPicker.accessibilityLabel = "Включить видеозапись и Chat Tracker"
        headerRow.addArrangedSubview(broadcastPicker)

        let recordingLabel = UILabel()
        self.trackerRecordingLabel = recordingLabel
        let systemScreenCaptured = UIScreen.screens.contains(where: { $0.isCaptured })
        recordingLabel.text = isRecording
            ? (isTrackerEnabled ? "● REC + ТРЕКЕР" : "● REC · OCR ВЫКЛ")
            : (liveStatus == "starting" ? "◌ GT ЗАПУСКАЕТСЯ" : liveStatus == "paused" ? "Ⅱ GT ПАУЗА" : systemScreenCaptured ? "● iOS REC · НУЖЕН GT" : "REC · ВИДЕО")
        recordingLabel.textColor = isRecording
            ? UIColor(red: 0.45, green: 1, blue: 0.70, alpha: 1)
            : UIColor(red: 0.35, green: 0.88, blue: 1, alpha: 1)
        recordingLabel.font = .systemFont(ofSize: 10, weight: .heavy)
        recordingLabel.numberOfLines = 1
        recordingLabel.adjustsFontSizeToFitWidth = true
        recordingLabel.minimumScaleFactor = 0.70
        headerRow.addArrangedSubview(recordingLabel)
        rootStack.addArrangedSubview(headerRow)

        let tabsScroll = UIScrollView()
        tabsScroll.showsHorizontalScrollIndicator = false
        // UIStackView fills arranged subviews horizontally by default.
        // Do not activate a cross-view constraint before tabsScroll is
        // attached to stack: on iOS this can throw during extension startup.
        tabsScroll.heightAnchor.constraint(
            equalToConstant: 25
        ).isActive = true

        let tabs = UIStackView()
        tabs.axis = .horizontal
        tabs.spacing = 4
        tabs.distribution = .fillEqually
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
            tabs.widthAnchor.constraint(
                equalTo: tabsScroll.frameLayoutGuide.widthAnchor
            )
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
                self.buildKeyboard()
            }

            button.titleLabel?.font = .systemFont(
                ofSize: key == "replies" ? 9 : 12, weight: .bold
            )
            button.titleLabel?.numberOfLines = 2
            button.titleLabel?.lineBreakMode = .byWordWrapping
            button.titleLabel?.textAlignment = .center
            button.titleLabel?.adjustsFontSizeToFitWidth = true
            button.titleLabel?.minimumScaleFactor = 0.88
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
            case "replies":
                symbolName = "bubble.left.and.bubble.right.fill"
            default:
                symbolName = "bubble.left.and.bubble.right.fill"
            }
            button.setImage(UIImage(systemName: symbolName), for: .normal)
            button.tintColor = .white
            button.imageView?.contentMode = .scaleAspectFit
            button.imageEdgeInsets = UIEdgeInsets(top: 0, left: -3, bottom: 0, right: 4)
            button.titleEdgeInsets = UIEdgeInsets(top: 0, left: 4, bottom: 0, right: -3)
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
            case "replies":
                tabColor = UIColor(red: 0.08, green: 0.86, blue: 0.52, alpha: 1) // green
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

            tabs.addArrangedSubview(button)
        }

        rootStack.addArrangedSubview(tabsScroll)

        let bodyScroll = UIScrollView()
        bodyScroll.showsVerticalScrollIndicator = true
        bodyScroll.showsHorizontalScrollIndicator = false
        bodyScroll.alwaysBounceVertical = false
        bodyScroll.delaysContentTouches = false
        bodyScroll.translatesAutoresizingMaskIntoConstraints = false
        rootStack.addArrangedSubview(bodyScroll)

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
                details.text = "[🟢 НЕОТВЕЧЕННЫЙ РЕПОРТ]\n\(nickname) · ID: \(playerID)\n\(reportText)"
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

                let answer = makeKey("Вставить /ans \(playerID)", special: true) { [weak self] in
                    guard let self else { return }
                    self.insertTrackerCommand("/ans \(playerID)")
                }
                answer.titleLabel?.font = .systemFont(ofSize: 13, weight: .heavy)
                answer.backgroundColor = UIColor(red: 0.02, green: 0.32, blue: 0.62, alpha: 1)
                answer.layer.borderColor = UIColor(red: 0.02, green: 0.82, blue: 1, alpha: 1).cgColor
                answer.heightAnchor.constraint(equalToConstant: 34).isActive = true
                stack.addArrangedSubview(answer)

                let note = UILabel()
                note.text = "Ответ вставляется в чат. Отправь его вручную, затем нажми появившуюся кнопку /sp для этого ID."
                note.textColor = UIColor(white: 0.72, alpha: 1)
                note.font = .systemFont(ofSize: 9, weight: .medium)
                note.textAlignment = .center
                note.numberOfLines = 2
                stack.addArrangedSubview(note)
            } else {
                let empty = UILabel()
                empty.text = "[🔴 нет активных репортов]\nОжидание нового обращения из Chat Tracker."
                empty.textColor = .white
                empty.font = .systemFont(ofSize: 11, weight: .semibold)
                empty.textAlignment = .center
                empty.numberOfLines = 2
                empty.backgroundColor = UIColor(red: 0.30, green: 0.04, blue: 0.09, alpha: 1)
                empty.layer.cornerRadius = 9
                empty.clipsToBounds = true
                empty.heightAnchor.constraint(equalToConstant: 48).isActive = true
                stack.addArrangedSubview(empty)
            }
            // Continue building the normal letter/number rows below so the
            // Tracker tab remains a usable keyboard, not just a report panel.
        }

        // The Ordinary tab is a clean typing layout: only the standard
        // letter/number keys remain, with no custom fields or command buttons.
        if selectedCategory != "commands" {
        // Render saved commands in a three-column grid on every category.
        // The vertical scroll view keeps every button reachable when a category
        // contains more than the two visible rows.
        let commandsScroll = UIScrollView()
        commandsScroll.showsVerticalScrollIndicator = true
        commandsScroll.showsHorizontalScrollIndicator = false
        commandsScroll.alwaysBounceVertical = true
        commandsScroll.heightAnchor.constraint(equalToConstant: selectedCategory == "tracker" ? 30 : 76).isActive = true

        let commandsGrid = UIStackView()
        commandsGrid.axis = .vertical
        commandsGrid.spacing = 5
        commandsGrid.translatesAutoresizingMaskIntoConstraints = false
        commandsScroll.addSubview(commandsGrid)

        NSLayoutConstraint.activate([
            commandsGrid.leadingAnchor.constraint(equalTo: commandsScroll.contentLayoutGuide.leadingAnchor),
            commandsGrid.trailingAnchor.constraint(equalTo: commandsScroll.contentLayoutGuide.trailingAnchor),
            commandsGrid.topAnchor.constraint(equalTo: commandsScroll.contentLayoutGuide.topAnchor),
            commandsGrid.bottomAnchor.constraint(equalTo: commandsScroll.contentLayoutGuide.bottomAnchor),
            commandsGrid.widthAnchor.constraint(equalTo: commandsScroll.frameLayoutGuide.widthAnchor)
        ])

        var commandRow: UIStackView?
        var commandCount = 0

        func addCommandButton(_ button: UIButton) {
            if commandCount % 3 == 0 {
                let row = UIStackView()
                row.axis = .horizontal
                row.spacing = 5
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
        if (selectedCategory != "tracker" && selectedCategory != "replies") || trackerReport != nil {
            for item in savedCommands() {
                let name = item["name"] as? String ?? "Кнопка"
                let button = makeKey(name, special: true) { [weak self] in
                    self?.runCommand(item)
                }
                button.titleLabel?.font = .systemFont(ofSize: 11, weight: .semibold)
                button.titleLabel?.numberOfLines = 2
                button.titleLabel?.lineBreakMode = .byWordWrapping
                button.titleLabel?.textAlignment = .center
                button.titleLabel?.adjustsFontSizeToFitWidth = true
                button.titleLabel?.minimumScaleFactor = 0.72
                addCommandButton(button)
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

        if commandCount == 0 && selectedCategory == "replies" && trackerReport == nil {
            let hint = UILabel()
            hint.text = "🔴 Нет активного репорта"
            hint.textColor = UIColor(white: 0.80, alpha: 1)
            hint.font = .systemFont(ofSize: 11, weight: .semibold)
            hint.textAlignment = .center
            hint.heightAnchor.constraint(equalToConstant: 33).isActive = true
            commandsGrid.addArrangedSubview(hint)
        } else if commandCount == 0 && selectedCategory != "tracker" {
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

        stack.addArrangedSubview(commandsScroll)
        }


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

        let rows = isNumbers ? numbers : letters

        for keys in rows {
            let row = UIStackView()
            row.axis = .horizontal
            row.spacing = 3
            row.distribution = .fillEqually

            row.heightAnchor.constraint(
                equalToConstant: 18
            ).isActive = true

            for key in keys {
                let shown = isNumbers ? key : (key.uppercased())

                row.addArrangedSubview(
                    makeKey(
                        shown,
                        special: ["⇧", "⌫"].contains(key)
                    ) { [weak self] in
                        self?.handle(key)
                    }
                )
            }

            stack.addArrangedSubview(row)
        }

        let bottom = UIStackView()
        bottom.axis = .horizontal
        bottom.spacing = 5
        bottom.distribution = .fillProportionally

        for (key, width) in [
            ("123", 42.0),
            ("space", 150.0),
            (".", 30.0),
            ("↵", 42.0)
        ] {
            let title = key == "space" ? "Space" : key

            let button = makeKey(title, special: true) { [weak self] in
                self?.handle(key)
            }

            button.widthAnchor.constraint(
                greaterThanOrEqualToConstant: width * 0.85
            ).isActive = true

            button.heightAnchor.constraint(
                equalToConstant: 22
            ).isActive = true

            bottom.addArrangedSubview(button)
        }

        stack.addArrangedSubview(bottom)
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

    private func buildTeleportMap(in stack: UIStackView) {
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
        insert.isEnabled = selectedMapCommand != nil
        insert.alpha = selectedMapCommand == nil ? 0.5 : 1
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
        guard let imageView = recognizer.view as? UIImageView else {
            return
        }

        let point = recognizer.location(in: imageView)
        guard let image = imageView.image else { return }
        let imageSize = image.size
        let scale = min(imageView.bounds.width / imageSize.width, imageView.bounds.height / imageSize.height)
        let displayedSize = CGSize(width: imageSize.width * scale, height: imageSize.height * scale)
        let imageRect = CGRect(
            x: (imageView.bounds.width - displayedSize.width) / 2,
            y: (imageView.bounds.height - displayedSize.height) / 2,
            width: displayedSize.width,
            height: displayedSize.height
        )
        guard imageRect.contains(point) else { return }
        let px = (point.x - imageRect.minX) / imageRect.width * 200
        let py = (point.y - imageRect.minY) / imageRect.height * 200

        // Координатные ориентиры используются только для расчёта /pos.
        // Названия мест пользователю не показываются и в команду не добавляются.
        let anchors: [
            (
                px: Double,
                py: Double,
                x: Double,
                y: Double,
                z: Double
            )
        ] = [
            (182.0, 172.9, 2413, -1927, 33),
            (106.7, 78.7, 160, 747, 31),
            (106.9, 60.8, 167, 1254, 28),
            (115.9, 57.6, 371, 1347, 21),
            (23.4, 113.1, -2323, 56, 43),
            (115.9, 79.3, 2283, 1386, 17),
            (184.6, 55.7, 470, 740, 23)
        ]

        let distances = anchors.map { anchor -> Double in
            let dx = px - anchor.px
            let dy = py - anchor.py
            return dx * dx + dy * dy
        }

        if let exact = distances.firstIndex(where: { $0 < 0.0001 }) {
            let anchor = anchors[exact]
            setMapCommand(
                x: Int(anchor.x),
                y: Int(anchor.y),
                z: Int(anchor.z)
            )
            return
        }

        let weights = distances.map { 1.0 / max($0, 0.01) }
        let total = weights.reduce(0, +)

        let x = zip(anchors, weights).reduce(0.0) {
            $0 + $1.0.x * $1.1
        } / total

        let y = zip(anchors, weights).reduce(0.0) {
            $0 + $1.0.y * $1.1
        } / total

        let nearestIndex = distances.enumerated().min {
            $0.element < $1.element
        }?.offset ?? 0

        let nearest = anchors[nearestIndex]

        setMapCommand(
            x: Int(x.rounded()),
            y: Int(y.rounded()),
            z: Int(nearest.z)
        )
    }

    private func setMapCommand(
        x: Int,
        y: Int,
        z: Int
    ) {
        selectedMapCommand = "/pos \(x) \(y) \(z)"
        UserDefaults.standard.set(selectedMapCommand, forKey: "lastSelectedMapCommand")
        mapCoordinateLabel?.text = "Координаты: \(selectedMapCommand!)"

        mapInsertButton?.setTitle(
            "Вставить команду /pos",
            for: .normal
        )

        mapInsertButton?.isEnabled = true
        mapInsertButton?.alpha = 1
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
            ofSize: title.count == 1 ? 25 : 15,
            weight: title.count == 1 ? .bold : .semibold
        )
        button.setTitleColor(.white, for: .normal)

        button.backgroundColor = special
            ? UIColor(red: 0.02, green: 0.27, blue: 0.56, alpha: 1)
            : UIColor(red: 0.025, green: 0.07, blue: 0.17, alpha: 1)

        button.layer.cornerRadius = 11
        button.layer.borderWidth = 1.8
        button.layer.shadowColor = UIColor(red: 0.02, green: 0.65, blue: 1.0, alpha: 1).cgColor
        button.layer.shadowRadius = 5
        button.layer.shadowOpacity = 0.75
        button.layer.shadowOffset = .zero

        button.layer.borderColor = UIColor(
            red: 0.07, green: 0.81, blue: 1.0, alpha: 0.95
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

    private func runCommand(_ item: [String: Any]) {
        smartValues = [:]

        guard let template = item["template"] as? String else {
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
               (selectedCategory == "tracker" || selectedCategory == "replies"),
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
        let wantsSpec = selectedCategory == "replies" || (item["spectate"] as? Bool ?? false)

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
        guard let template = smartCommand?["template"] as? String else {
            return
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

        textDocumentProxy.insertText(output)

        if (selectedCategory == "replies" || (smartCommand?["spectate"] as? Bool ?? false)),
           let id = smartValues.first(
               where: { $0.key.lowercased() == "id" }
           )?.value,
           !id.isEmpty {
            pendingSpectateID = id
        }

        smartMode = false
        smartCommand = nil
        smartFields = []
        smartValues = [:]

        buildKeyboard()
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