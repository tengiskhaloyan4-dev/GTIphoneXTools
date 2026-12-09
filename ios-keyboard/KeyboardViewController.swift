import UIKit

final class KeyboardViewController: UIInputViewController {
    private let appGroup = "group.com.gtiphonextools.shared"
    private let categoryTabs: [(String, String)] = [
        ("Обычный", "commands"), ("Admin", "admin"), ("Fam-War", "famwar"),
        ("Телепорты", "teleport"), ("Ответы на репорт", "replies")
    ]
    private var selectedCategory = "commands"
    private var quickValues: [String: String] = ["id": "", "time": "", "inicial": ""]
    private var activeQuickField = "id"
    private var isShifted = false
    private var isNumbers = false
    private var smartMode = false
    private var smartCommand: [String: Any]?
    private var smartFields: [(token: String, key: String, optional: Bool)] = []
    private var smartValues: [String: String] = [:]
    private var smartFieldIndex = 0
    private var smartInput = ""
    private var pendingSpectateID: String?
    private var keyboardHeight: CGFloat = 280
    private var keyboardHeightConstraint: NSLayoutConstraint?
    private var sharedSettingsTimer: Timer?
    private var lastSharedCommands = ""
    private var lastTrackerReport = ""
    private var trackerReport: [String: Any]?
    private var selectedMapCommand: String?
    private var mapCoordinateLabel: UILabel?
    private var mapInsertButton: UIButton?
    private weak var teleportMapImageView: UIImageView?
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
        view.backgroundColor = UIColor(red: 0.035, green: 0.025, blue: 0.07, alpha: 1)
        applySavedKeyboardHeight()
        buildKeyboard()
    }

    override func viewWillAppear(_ animated: Bool) {
        super.viewWillAppear(animated)
        applySavedKeyboardHeight()
        buildKeyboard()
        startSharedSettingsWatcher()
    }

    override func viewWillDisappear(_ animated: Bool) {
        super.viewWillDisappear(animated)
        sharedSettingsTimer?.invalidate()
        sharedSettingsTimer = nil
    }

    private func startSharedSettingsWatcher() {
        sharedSettingsTimer?.invalidate()
        sharedSettingsTimer = Timer.scheduledTimer(withTimeInterval: 1.0, repeats: true) { [weak self] _ in
            guard let self else { return }
            let defaults = UserDefaults(suiteName: self.appGroup)
            let commands = defaults?.string(forKey: "commands") ?? ""
            let height = defaults?.integer(forKey: "keyboardHeight") ?? 280
            let report = defaults?.string(forKey: "trackerReport") ?? ""
            let reportChanged = report != self.lastTrackerReport
            if reportChanged {
                self.lastTrackerReport = report
                self.trackerReport = self.decodeTrackerReport(report)
            }
            let normalizedHeight = min(max(height == 0 ? 280 : height, 220), 360)
            let heightChanged = CGFloat(normalizedHeight) != self.keyboardHeight
            let commandsChanged = commands != self.lastSharedCommands
            if commandsChanged {
                self.lastSharedCommands = commands
            }
            if heightChanged {
                self.applySavedKeyboardHeight()
            }
            if commandsChanged || heightChanged || reportChanged {
                self.buildKeyboard()
            }
        }
        if let commands = UserDefaults(suiteName: appGroup)?.string(forKey: "commands") {
            lastSharedCommands = commands
        }
        let report = UserDefaults(suiteName: appGroup)?.string(forKey: "trackerReport") ?? ""
        lastTrackerReport = report
        trackerReport = decodeTrackerReport(report)
    }

    private func applySavedKeyboardHeight() {
        let saved = UserDefaults(suiteName: appGroup)?.integer(forKey: "keyboardHeight") ?? 280
        // Give the square teleport map enough vertical room while keeping the other tabs unchanged.
        keyboardHeight = selectedCategory == "teleport"
            ? 360
            : CGFloat(min(max(saved == 0 ? 280 : saved, 220), 360))
        if let constraint = keyboardHeightConstraint { constraint.constant = keyboardHeight }
        else {
            let constraint = view.heightAnchor.constraint(equalToConstant: keyboardHeight)
            constraint.priority = UILayoutPriority(999)
            constraint.isActive = true
            keyboardHeightConstraint = constraint
        }
        if let inputView = view as? UIInputView { inputView.allowsSelfSizing = true }
        preferredContentSize = CGSize(width: view.bounds.width, height: keyboardHeight)
        view.invalidateIntrinsicContentSize()
    }

    private func decodeTrackerReport(_ raw: String) -> [String: Any]? {
        guard !raw.isEmpty, let data = raw.data(using: .utf8),
              let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let id = object["id"] as? String, !id.isEmpty,
              let text = object["text"] as? String, !text.isEmpty else { return nil }
        return object
    }

    private func insertTrackerCommand(_ command: String) {
        textDocumentProxy.insertText(command)
    }

    private func savedObject() -> [String: [[String: Any]]] {
        guard let raw = UserDefaults(suiteName: appGroup)?.string(forKey: "commands"),
              let data = raw.data(using: .utf8),
              let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return [:] }
        var result: [String: [[String: Any]]] = [:]
        for (key, value) in object {
            if let items = value as? [[String: Any]] { result[key] = items }
        }
        return result
    }

    private func savedCommands() -> [[String: Any]] {
        return savedObject()[selectedCategory] ?? []
    }

    private func buildKeyboard() {
        mapCoordinateLabel = nil
        mapInsertButton = nil
        view.subviews.forEach { $0.removeFromSuperview() }
        let stack = UIStackView()
        stack.axis = .vertical
        stack.spacing = 3
        stack.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(stack)
        NSLayoutConstraint.activate([
            stack.leadingAnchor.constraint(equalTo: view.leadingAnchor, constant: 4),
            stack.trailingAnchor.constraint(equalTo: view.trailingAnchor, constant: -4),
            stack.topAnchor.constraint(equalTo: view.topAnchor, constant: 5),
            stack.bottomAnchor.constraint(equalTo: view.bottomAnchor, constant: -5)
        ])

        let tabsScroll = UIScrollView()
        tabsScroll.showsHorizontalScrollIndicator = false
        tabsScroll.heightAnchor.constraint(equalToConstant: 27).isActive = true
        let tabs = UIStackView()
        tabs.axis = .horizontal
        tabs.spacing = 5
        tabs.translatesAutoresizingMaskIntoConstraints = false
        tabsScroll.addSubview(tabs)
        NSLayoutConstraint.activate([
            tabs.leadingAnchor.constraint(equalTo: tabsScroll.contentLayoutGuide.leadingAnchor),
            tabs.trailingAnchor.constraint(equalTo: tabsScroll.contentLayoutGuide.trailingAnchor),
            tabs.topAnchor.constraint(equalTo: tabsScroll.contentLayoutGuide.topAnchor),
            tabs.bottomAnchor.constraint(equalTo: tabsScroll.contentLayoutGuide.bottomAnchor),
            tabs.heightAnchor.constraint(equalTo: tabsScroll.frameLayoutGuide.heightAnchor)
        ])
        for (title, key) in categoryTabs {
            let button = makeKey(title, special: selectedCategory == key) { [weak self] in
                self?.selectedCategory = key
                self?.smartMode = false
                self?.applySavedKeyboardHeight()
                self?.buildKeyboard()
            }
            button.titleLabel?.font = .systemFont(ofSize: 10, weight: .bold)
            button.widthAnchor.constraint(greaterThanOrEqualToConstant: title == "Ответы на репорт" ? 102 : 58).isActive = true
            tabs.addArrangedSubview(button)
        }
        stack.addArrangedSubview(tabsScroll)

        if selectedCategory == "teleport" {
            buildTeleportMap(in: stack)
            return
        }

        if let report = trackerReport,
           let playerID = report["id"] as? String,
           let reportText = report["text"] as? String {
            let banner = UILabel()
            banner.numberOfLines = 2
            banner.text = "🟢 Новый репорт от игрока (\(playerID)): \(reportText)"
            banner.textColor = .white
            banner.font = .systemFont(ofSize: 11, weight: .semibold)
            banner.backgroundColor = UIColor(red: 0.08, green: 0.48, blue: 0.25, alpha: 1)
            banner.layer.cornerRadius = 7
            banner.clipsToBounds = true
            banner.textAlignment = .center
            stack.addArrangedSubview(banner)
            let suggestions = UIStackView()
            suggestions.axis = .horizontal
            suggestions.spacing = 5
            suggestions.distribution = .fillEqually
            let answer = report["answer"] as? String ?? "Приветствую! Сейчас рассмотрю Ваш репорт."
            let ansButton = makeTrackerKey("/ans \(playerID) \(answer)") { [weak self] in
                self?.insertTrackerCommand("/ans \(playerID) \(answer)")
            }
            let specButton = makeTrackerKey("/sp \(playerID)") { [weak self] in
                self?.insertTrackerCommand("/sp \(playerID)")
            }
            suggestions.addArrangedSubview(ansButton)
            suggestions.addArrangedSubview(specButton)
            stack.addArrangedSubview(suggestions)
        }

        let fields = UIStackView()
        fields.axis = .horizontal
        fields.spacing = 5
        fields.distribution = .fillEqually
        for (key, title) in [("id", "ID"), ("time", "TIME"), ("inicial", "INICIAL")] {
            let value = quickValues[key] ?? ""
            let caption = value.isEmpty ? title + ":" : title + ": " + value
            let button = makeKey(caption, special: activeQuickField == key) { [weak self] in
                self?.activeQuickField = key
                self?.buildKeyboard()
            }
            button.titleLabel?.font = .systemFont(ofSize: 10, weight: .semibold)
            fields.addArrangedSubview(button)
        }
        stack.addArrangedSubview(fields)

        let commandsScroll = UIScrollView()
        commandsScroll.showsVerticalScrollIndicator = true
        commandsScroll.heightAnchor.constraint(equalToConstant: 38).isActive = true
        let commands = UIStackView()
        commands.axis = .horizontal
        commands.spacing = 6
        commands.translatesAutoresizingMaskIntoConstraints = false
        commandsScroll.addSubview(commands)
        NSLayoutConstraint.activate([
            commands.leadingAnchor.constraint(equalTo: commandsScroll.contentLayoutGuide.leadingAnchor),
            commands.trailingAnchor.constraint(equalTo: commandsScroll.contentLayoutGuide.trailingAnchor),
            commands.topAnchor.constraint(equalTo: commandsScroll.contentLayoutGuide.topAnchor),
            commands.bottomAnchor.constraint(equalTo: commandsScroll.contentLayoutGuide.bottomAnchor),
            commands.heightAnchor.constraint(equalTo: commandsScroll.frameLayoutGuide.heightAnchor)
        ])
        for item in savedCommands() {
            let name = item["name"] as? String ?? "Кнопка"
            let button = makeKey(name, special: true) { [weak self] in self?.runCommand(item) }
            button.titleLabel?.font = .systemFont(ofSize: 11, weight: .semibold)
            button.widthAnchor.constraint(greaterThanOrEqualToConstant: 72).isActive = true
            commands.addArrangedSubview(button)
        }
        if let playerID = pendingSpectateID {
            let spec = makeKey("/sp \(playerID)", special: true) { [weak self] in
                guard let self else { return }
                self.textDocumentProxy.insertText("/sp \(playerID)")
                self.pendingSpectateID = nil
                self.buildKeyboard()
            }
            spec.widthAnchor.constraint(greaterThanOrEqualToConstant: 86).isActive = true
            commands.addArrangedSubview(spec)
        }
        if commands.arrangedSubviews.isEmpty {
            let hint = UILabel()
            hint.text = "Нет кнопок в этой категории"
            hint.textColor = UIColor(white: 0.68, alpha: 1)
            hint.font = .systemFont(ofSize: 11)
            commands.addArrangedSubview(hint)
        }
        stack.addArrangedSubview(commandsScroll)

        if smartMode, smartFieldIndex < smartFields.count {
            let field = smartFields[smartFieldIndex]
            let prompt = UILabel()
            prompt.text = "Введите \(field.key): " + smartInput
            prompt.textColor = UIColor(red: 1, green: 0.45, blue: 0.62, alpha: 1)
            prompt.font = .systemFont(ofSize: 12, weight: .semibold)
            prompt.heightAnchor.constraint(equalToConstant: 20).isActive = true
            stack.addArrangedSubview(prompt)
            let actions = UIStackView()
            actions.axis = .horizontal
            actions.spacing = 6
            let next = makeKey(smartFieldIndex == smartFields.count - 1 ? "Готово ✓" : "Далее →", special: true) { [weak self] in self?.completeSmartField() }
            let skip = makeKey("Пропустить", special: true) { [weak self] in self?.skipSmartField() }
            next.heightAnchor.constraint(equalToConstant: 26).isActive = true
            skip.heightAnchor.constraint(equalToConstant: 26).isActive = true
            actions.addArrangedSubview(next)
            if field.optional { actions.addArrangedSubview(skip) }
            stack.addArrangedSubview(actions)
        }

        let rows = isNumbers ? numbers : letters
        for keys in rows {
            let row = UIStackView()
            row.axis = .horizontal
            row.spacing = 3
            row.distribution = .fillEqually
            row.heightAnchor.constraint(equalToConstant: 30).isActive = true
            for key in keys {
                let shown = isShifted && !isNumbers ? key.uppercased() : key
                row.addArrangedSubview(makeKey(shown, special: ["⇧","⌫"].contains(key), action: { [weak self] in self?.handle(key) }))
            }
            stack.addArrangedSubview(row)
        }
        let bottom = UIStackView()
        bottom.axis = .horizontal
        bottom.spacing = 5
        bottom.distribution = .fillProportionally
        for (key, width) in [("123", 42.0), ("🌐", 38.0), ("😊", 38.0), ("space", 150.0), ("↵", 42.0)] {
            let title = key == "space" ? "English" : key
            let button = makeKey(title, special: true) { [weak self] in self?.handle(key) }
            button.widthAnchor.constraint(greaterThanOrEqualToConstant: width * 0.85).isActive = true
            button.heightAnchor.constraint(equalToConstant: 32).isActive = true
            bottom.addArrangedSubview(button)
        }
        stack.addArrangedSubview(bottom)
    }


    // Embedded fallback: no external bundle-resource lookup is needed.
    private func loadTeleportMapImage() -> UIImage? {
        // Decode the verified embedded JPEG first. This avoids relying on Xcode's
        // resource-copy phase or bundle lookup inside a keyboard extension.
        let encoded = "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"
        if let data = Data(base64Encoded: encoded, options: .ignoreUnknownCharacters),
           let image = UIImage(data: data, scale: UIScreen.main.scale) {
            NSLog("GTKeyboard: loaded embedded map (%@)", NSCoder.string(for: image.size))
            return image
        }

        // If the embedded copy cannot be decoded, try the extension bundle.
        let bundles = [Bundle.main, Bundle(for: KeyboardViewController.self)]
        for bundle in bundles {
            let candidates = [
                bundle.bundleURL.appendingPathComponent("GrandMap.jpg", isDirectory: false),
                bundle.url(forResource: "GrandMap", withExtension: "jpg")
            ].compactMap { $0 }
            for url in candidates {
                guard let data = try? Data(contentsOf: url),
                      let image = UIImage(data: data, scale: UIScreen.main.scale) else { continue }
                NSLog("GTKeyboard: loaded bundled map from %@", url.path)
                return image
            }
        }

        NSLog("GTKeyboard ERROR: embedded and bundled map could not be decoded; bundle=%@",
              Bundle.main.bundleURL.path)
        return nil
    }

    private func buildTeleportMap(in stack: UIStackView) {
        // Compact map sized to the highlighted area in the user's screenshot.
        // Keep the entire square image inside the visible frame without cropping.
        let mapSide = min(UIScreen.main.bounds.width * 0.46, 170)
        let container = UIView()
        container.translatesAutoresizingMaskIntoConstraints = false
        container.heightAnchor.constraint(equalToConstant: mapSide + 4).isActive = true
        container.widthAnchor.constraint(equalToConstant: mapSide).isActive = true

        let scroll = UIScrollView()
        scroll.translatesAutoresizingMaskIntoConstraints = false
        scroll.minimumZoomScale = 1
        scroll.maximumZoomScale = 3
        scroll.bouncesZoom = true
        scroll.showsHorizontalScrollIndicator = false
        scroll.showsVerticalScrollIndicator = false
        scroll.contentInsetAdjustmentBehavior = .never
        scroll.clipsToBounds = true
        scroll.delegate = self
        container.addSubview(scroll)
        NSLayoutConstraint.activate([
            scroll.centerXAnchor.constraint(equalTo: container.centerXAnchor),
            scroll.centerYAnchor.constraint(equalTo: container.centerYAnchor),
            scroll.widthAnchor.constraint(equalToConstant: mapSide),
            scroll.heightAnchor.constraint(equalToConstant: mapSide)
        ])

        if let image = loadTeleportMapImage() {
            let imageView = UIImageView(image: image)
            imageView.frame = CGRect(x: 0, y: 0, width: mapSide, height: mapSide)
            imageView.contentMode = .scaleAspectFit
            imageView.backgroundColor = .black
            imageView.isOpaque = true
            imageView.layer.magnificationFilter = .trilinear
            imageView.layer.minificationFilter = .trilinear
            imageView.isUserInteractionEnabled = true
            imageView.accessibilityLabel = "Карта телепортов"
            scroll.addSubview(imageView)
            scroll.contentSize = CGSize(width: mapSide, height: mapSide)
            teleportMapImageView = imageView
            imageView.addGestureRecognizer(UITapGestureRecognizer(target: self, action: #selector(handleTeleportMapTap(_:))))
        } else {
            let missing = UILabel()
            missing.text = "Карта не декодирована"
            missing.textColor = .white
            missing.textAlignment = .center
            missing.frame = CGRect(x: 0, y: 0, width: mapSide, height: mapSide)
            scroll.addSubview(missing)
            scroll.contentSize = missing.bounds.size
        }
        stack.addArrangedSubview(container)

        let coordinate = UILabel()
        coordinate.text = "Коснись карты, чтобы выбрать /pos"
        coordinate.textColor = .white
        coordinate.font = .systemFont(ofSize: 12, weight: .semibold)
        coordinate.textAlignment = .center
        coordinate.heightAnchor.constraint(equalToConstant: 22).isActive = true
        mapCoordinateLabel = coordinate
        stack.addArrangedSubview(coordinate)

        let insert = makeTrackerKey("Вставить команду /pos", action: { [weak self] in
            guard let self, let command = self.selectedMapCommand else { return }
            self.textDocumentProxy.insertText(command)
        })
        insert.heightAnchor.constraint(equalToConstant: 30).isActive = true
        insert.isEnabled = false
        insert.alpha = 0.5
        mapInsertButton = insert
        stack.addArrangedSubview(insert)
    }

    @objc private func handleTeleportMapTap(_ recognizer: UITapGestureRecognizer) {
        guard let imageView = recognizer.view as? UIImageView else { return }
        let point = recognizer.location(in: imageView)
        let width = max(imageView.bounds.width, 1)
        let height = max(imageView.bounds.height, 1)
        let px = point.x / width * 200
        let py = point.y / height * 200

        let anchors: [(name: String, px: Double, py: Double, x: Double, y: Double, z: Double)] = [
            ("Тамбовская ОПГ", 182.0, 172.9, 2413, -1927, 33),
            ("Магазин 24/7", 106.7, 78.7, 160, 747, 31),
            ("Полиция Арзамаса", 106.9, 60.8, 167, 1254, 28),
            ("Больница Арзамаса", 115.9, 57.6, 371, 1347, 21),
            ("Кавказская ОПГ", 23.4, 113.1, -2323, 56, 43),
            ("Курганская ОПГ", 115.9, 79.3, 2283, 1386, 17),
            ("Ореховская ОПГ", 184.6, 55.7, 470, 740, 23)
        ]

        let distances = anchors.map { anchor -> Double in
            let dx = px - anchor.px
            let dy = py - anchor.py
            return dx * dx + dy * dy
        }
        if let exact = distances.firstIndex(where: { $0 < 0.0001 }) {
            let a = anchors[exact]
            setMapCommand(x: Int(a.x), y: Int(a.y), z: Int(a.z), near: a.name)
            return
        }

        let weights = distances.map { 1.0 / max($0, 0.01) }
        let total = weights.reduce(0, +)
        let x = zip(anchors, weights).reduce(0.0) { $0 + $1.0.x * $1.1 } / total
        let y = zip(anchors, weights).reduce(0.0) { $0 + $1.0.y * $1.1 } / total
        let nearestIndex = distances.enumerated().min(by: { $0.element < $1.element })?.offset ?? 0
        let nearest = anchors[nearestIndex]
        setMapCommand(x: Int(x.rounded()), y: Int(y.rounded()), z: Int(nearest.z), near: nearest.name)
    }

    private func setMapCommand(x: Int, y: Int, z: Int, near: String) {
        selectedMapCommand = "/pos \(x) \(y) \(z)"
        mapCoordinateLabel?.text = "\(selectedMapCommand!) • ориентир: \(near)"
        mapInsertButton?.setTitle("Вставить \(selectedMapCommand!)", for: .normal)
        mapInsertButton?.isEnabled = true
        mapInsertButton?.alpha = 1
    }

    private func makeTrackerKey(_ title: String, action: @escaping () -> Void) -> UIButton {
        let button = UIButton(type: .system)
        button.setTitle(title, for: .normal)
        button.titleLabel?.font = .systemFont(ofSize: 10, weight: .bold)
        button.titleLabel?.numberOfLines = 2
        button.setTitleColor(.white, for: .normal)
        button.backgroundColor = UIColor(red: 0.08, green: 0.42, blue: 0.22, alpha: 1)
        button.layer.cornerRadius = 7
        button.layer.borderWidth = 1
        button.layer.borderColor = UIColor(red: 0.25, green: 0.9, blue: 0.5, alpha: 0.8).cgColor
        button.addAction(UIAction { _ in action() }, for: .touchUpInside)
        return button
    }

    private func makeKey(_ title: String, special: Bool, action: @escaping () -> Void) -> UIButton {
        let button = UIButton(type: .system)
        button.setTitle(title, for: .normal)
        button.titleLabel?.font = .systemFont(ofSize: 14, weight: .medium)
        button.setTitleColor(.white, for: .normal)
        button.backgroundColor = special
            ? UIColor(red: 0.25, green: 0.10, blue: 0.34, alpha: 1)
            : UIColor(red: 0.12, green: 0.10, blue: 0.17, alpha: 1)
        button.layer.cornerRadius = 6
        button.layer.borderWidth = 1
        button.layer.borderColor = UIColor(red: 0.65, green: 0.30, blue: 1, alpha: 0.42).cgColor
        button.addAction(UIAction { _ in action() }, for: .touchUpInside)
        return button
    }

    private func runCommand(_ item: [String: Any]) {
        smartValues = [:]
        guard let template = item["template"] as? String else { return }
        let regex = try? NSRegularExpression(pattern: #"\{([a-zA-Zа-яА-Я0-9_]+)(\?)?\}"#)
        let ns = template as NSString
        let matches = regex?.matches(in: template, range: NSRange(location: 0, length: ns.length)) ?? []
        var seen = Set<String>()
        smartFields = matches.compactMap { match in
            let key = ns.substring(with: match.range(at: 1))
            guard seen.insert(key).inserted else { return nil }
            let lower = key.lowercased()
            let quickKey = lower == "initial" ? "inicial" : lower
            let optional = match.range(at: 2).location != NSNotFound || ["inicial","initial"].contains(lower)
            if let value = quickValues[quickKey], !value.isEmpty { smartValues[key] = value }
            return (token: ns.substring(with: match.range), key: key, optional: optional)
        }
        let wantsSpec = item["spectate"] as? Bool ?? false
        if wantsSpec && !smartFields.contains(where: { $0.key.lowercased() == "id" }) {
            smartFields.append((token: "{id}", key: "id", optional: false))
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
            } else { break }
        }
        if smartFieldIndex >= smartFields.count { finishSmartCommand() }
        else { smartMode = true; buildKeyboard() }
    }

    private func completeSmartField() {
        let field = smartFields[smartFieldIndex]
        let value = smartInput.trimmingCharacters(in: .whitespacesAndNewlines)
        if value.isEmpty && !field.optional { return }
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
        guard let template = smartCommand?["template"] as? String else { return }
        var output = template
        for field in smartFields { output = output.replacingOccurrences(of: field.token, with: smartValues[field.key] ?? "") }
        output = output.replacingOccurrences(of: #"\s*\|\s*$"#, with: "", options: .regularExpression)
        output = output.replacingOccurrences(of: #"[ \t]{2,}"#, with: " ", options: .regularExpression)
        output = output.trimmingCharacters(in: .whitespacesAndNewlines)
        textDocumentProxy.insertText(output)
        if (smartCommand?["spectate"] as? Bool ?? false), let id = smartValues.first(where: { $0.key.lowercased() == "id" })?.value, !id.isEmpty {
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
            case "⌫": if !smartInput.isEmpty { smartInput.removeLast(); buildKeyboard() }
            case "↵": completeSmartField()
            case "space": smartInput.append(" "); buildKeyboard()
            case "⇧": isShifted.toggle(); buildKeyboard()
            case "123": isNumbers.toggle(); buildKeyboard()
            case "🌐": advanceToNextInputMode()
            case "😊": smartInput.append("😊"); buildKeyboard()
            default:
                smartInput.append(isShifted ? key.uppercased() : key)
                if isShifted { isShifted = false }
                buildKeyboard()
            }
            return
        }
        if activeQuickField != "" {
            switch key {
            case "⌫":
                if !(quickValues[activeQuickField] ?? "").isEmpty { quickValues[activeQuickField]?.removeLast(); buildKeyboard() }
            case "↵": activeQuickField = ""; buildKeyboard()
            case "space": quickValues[activeQuickField, default: ""] += " "; buildKeyboard()
            case "⇧": isShifted.toggle(); buildKeyboard()
            case "123": isNumbers.toggle(); buildKeyboard()
            case "🌐": advanceToNextInputMode()
            case "😊": quickValues[activeQuickField, default: ""] += "😊"; buildKeyboard()
            default:
                quickValues[activeQuickField, default: ""] += isShifted ? key.uppercased() : key
                if isShifted { isShifted = false }
                buildKeyboard()
            }
            return
        }
        switch key {
        case "⌫": textDocumentProxy.deleteBackward()
        case "↵": textDocumentProxy.insertText("\n")
        case "space": textDocumentProxy.insertText(" ")
        case "⇧": isShifted.toggle(); buildKeyboard()
        case "123": isNumbers.toggle(); buildKeyboard()
        case "🌐": advanceToNextInputMode()
        case "😊": textDocumentProxy.insertText("😊")
        default:
            textDocumentProxy.insertText(isShifted ? key.uppercased() : key)
            if isShifted { isShifted = false; buildKeyboard() }
        }
    }
}


extension KeyboardViewController: UIScrollViewDelegate {
    func viewForZooming(in scrollView: UIScrollView) -> UIView? {
        return teleportMapImageView
    }
}
