import UIKit

final class KeyboardViewController: UIInputViewController {
    private let appGroup = "group.com.gtiphonextools.shared"
    private var isShifted = false
    private var isNumbers = false
    private var smartMode = false
    private var smartCommand: [String: Any]?
    private var smartFields: [(token: String, key: String, optional: Bool)] = []
    private var smartValues: [String: String] = [:]
    private var smartFieldIndex = 0
    private var smartInput = ""
    private var pendingSpectateID: String?
    private let letters = [
        ["й","ц","у","к","е","н","г","ш","щ","з","х"],
        ["ф","ы","в","а","п","р","о","л","д","ж","э"],
        ["⇧","я","ч","с","м","и","т","ь","б","ю","⌫"]
    ]
    private let numbers = [
        ["1","2","3","4","5","6","7","8","9","0"],
        ["@","#","$","&","-","+","(",")","/","*"],
        ["⇧","=","_","!",":",";","'","\"","⌫"]
    ]

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = UIColor(red: 0.035, green: 0.025, blue: 0.07, alpha: 1)
        view.heightAnchor.constraint(equalToConstant: 315).isActive = true
        buildKeyboard()
    }

    override func viewWillAppear(_ animated: Bool) {
        super.viewWillAppear(animated)
        buildKeyboard()
    }

    private func savedCommands() -> [[String: Any]] {
        guard let raw = UserDefaults(suiteName: appGroup)?.string(forKey: "commands"),
              let data = raw.data(using: .utf8),
              let object = try? JSONSerialization.jsonObject(with: data) as? [String: [[String: Any]]] else {
            return []
        }
        return object.keys.sorted().flatMap { object[$0] ?? [] }
    }

    private func buildKeyboard() {
        view.subviews.forEach { $0.removeFromSuperview() }
        let stack = UIStackView()
        stack.axis = .vertical
        stack.spacing = 7
        stack.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(stack)
        NSLayoutConstraint.activate([
            stack.leadingAnchor.constraint(equalTo: view.leadingAnchor, constant: 5),
            stack.trailingAnchor.constraint(equalTo: view.trailingAnchor, constant: -5),
            stack.topAnchor.constraint(equalTo: view.topAnchor, constant: 8),
            stack.bottomAnchor.constraint(equalTo: view.bottomAnchor, constant: -8)
        ])

        let smartScroll = UIScrollView()
        smartScroll.showsHorizontalScrollIndicator = false
        smartScroll.heightAnchor.constraint(equalToConstant: 38).isActive = true
        let smartRow = UIStackView()
        smartRow.axis = .horizontal
        smartRow.spacing = 6
        smartRow.alignment = .fill
        smartScroll.addSubview(smartRow)
        smartRow.translatesAutoresizingMaskIntoConstraints = false
        NSLayoutConstraint.activate([
            smartRow.leadingAnchor.constraint(equalTo: smartScroll.contentLayoutGuide.leadingAnchor),
            smartRow.trailingAnchor.constraint(equalTo: smartScroll.contentLayoutGuide.trailingAnchor),
            smartRow.topAnchor.constraint(equalTo: smartScroll.contentLayoutGuide.topAnchor),
            smartRow.bottomAnchor.constraint(equalTo: smartScroll.contentLayoutGuide.bottomAnchor),
            smartRow.heightAnchor.constraint(equalTo: smartScroll.frameLayoutGuide.heightAnchor)
        ])
        for item in savedCommands() {
            let name = item["name"] as? String ?? "Кнопка"
            let button = makeKey(name, special: true) { [weak self] in self?.beginSmartCommand(item) }
            button.titleLabel?.font = .systemFont(ofSize: 12, weight: .semibold)
            button.widthAnchor.constraint(greaterThanOrEqualToConstant: 76).isActive = true
            smartRow.addArrangedSubview(button)
        }
        if let playerID = pendingSpectateID {
            let spec = makeKey("/sp \(playerID)", special: true) { [weak self] in
                guard let self else { return }
                self.textDocumentProxy.insertText("/sp \(playerID)")
                self.pendingSpectateID = nil
                self.buildKeyboard()
            }
            spec.titleLabel?.font = .systemFont(ofSize: 13, weight: .bold)
            spec.widthAnchor.constraint(greaterThanOrEqualToConstant: 90).isActive = true
            smartRow.addArrangedSubview(spec)
        }
        if smartRow.arrangedSubviews.isEmpty {
            let hint = UILabel()
            hint.text = "GTIphonexTools • быстрые кнопки"
            hint.textColor = UIColor(white: 0.7, alpha: 1)
            hint.font = .systemFont(ofSize: 11)
            smartRow.addArrangedSubview(hint)
        }
        stack.addArrangedSubview(smartScroll)

        if smartMode {
            let form = UIStackView()
            form.axis = .vertical
            form.spacing = 4
            let field = smartFields[smartFieldIndex]
            let title = UILabel()
            title.text = "Кнопка: \(smartCommand?["name"] as? String ?? "") • \(field.key)"
            title.textColor = .white
            title.font = .systemFont(ofSize: 12, weight: .semibold)
            let value = UILabel()
            value.text = smartInput.isEmpty ? (field.optional ? "Необязательно — можно оставить пустым" : "Введите значение кнопками ниже") : smartInput
            value.textColor = UIColor(red: 1, green: 0.45, blue: 0.62, alpha: 1)
            value.font = .systemFont(ofSize: 13)
            value.numberOfLines = 1
            let confirm = makeKey(smartFieldIndex == smartFields.count - 1 ? "Готово ✓" : "Далее →", special: true) { [weak self] in self?.completeSmartField() }
            confirm.heightAnchor.constraint(equalToConstant: 32).isActive = true
            form.addArrangedSubview(title)
            form.addArrangedSubview(value)
            form.addArrangedSubview(confirm)
            stack.addArrangedSubview(form)
        }

        let rows = isNumbers ? numbers : letters
        for (index, keys) in rows.enumerated() {
            let row = UIStackView()
            row.axis = .horizontal
            row.spacing = 5
            row.distribution = .fillEqually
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
        let bottomKeys: [(String, CGFloat)] = [("123",0.9),("🌐",0.75),("😊",0.75),("пробел",3.2),("↵",0.9)]
        for (key, weight) in bottomKeys {
            let button = makeKey(key, special: true) { [weak self] in self?.handle(key) }
            button.widthAnchor.constraint(greaterThanOrEqualToConstant: 30 * weight).isActive = true
            bottom.addArrangedSubview(button)
        }
        stack.addArrangedSubview(bottom)
    }

    private func makeKey(_ title: String, special: Bool, action: @escaping () -> Void) -> UIButton {
        let button = UIButton(type: .system)
        button.setTitle(title, for: .normal)
        button.titleLabel?.font = .systemFont(ofSize: title == "пробел" ? 13 : 17, weight: .medium)
        button.setTitleColor(.white, for: .normal)
        button.backgroundColor = special
            ? UIColor(red: 0.22, green: 0.12, blue: 0.31, alpha: 1)
            : UIColor(red: 0.12, green: 0.10, blue: 0.17, alpha: 1)
        button.layer.cornerRadius = 7
        button.layer.borderWidth = 1
        button.layer.borderColor = UIColor(red: 0.60, green: 0.28, blue: 0.95, alpha: 0.35).cgColor
        button.addAction(UIAction { _ in action() }, for: .touchUpInside)
        return button
    }

    private func beginSmartCommand(_ item: [String: Any]) {
        guard let template = item["template"] as? String else { return }
        let regex = try? NSRegularExpression(pattern: #"\{([a-zA-Zа-яА-Я0-9_]+)(\?)?\}"#)
        let ns = template as NSString
        let matches = regex?.matches(in: template, range: NSRange(location: 0, length: ns.length)) ?? []
        var seen = Set<String>()
        smartFields = matches.compactMap { match in
            let key = ns.substring(with: match.range(at: 1))
            guard seen.insert(key).inserted else { return nil }
            let optional = match.range(at: 2).location != NSNotFound || ["inicial","initial"].contains(key.lowercased())
            return (token: ns.substring(with: match.range), key: key, optional: optional)
        }
        let wantsSpec = item["spectate"] as? Bool ?? false
        if wantsSpec && !smartFields.contains(where: { $0.key.lowercased() == "id" }) {
            smartFields.append((token: "{id}", key: "id", optional: false))
        }
        guard !smartFields.isEmpty else { return }
        smartCommand = item
        smartValues = [:]
        smartFieldIndex = 0
        smartInput = ""
        smartMode = true
        buildKeyboard()
    }

    private func completeSmartField() {
        let field = smartFields[smartFieldIndex]
        let value = smartInput.trimmingCharacters(in: .whitespacesAndNewlines)
        if value.isEmpty && !field.optional { return }
        smartValues[field.key] = value
        smartInput = ""
        if smartFieldIndex + 1 < smartFields.count {
            smartFieldIndex += 1
            buildKeyboard()
            return
        }
        guard let template = smartCommand?["template"] as? String else { return }
        var output = template
        for field in smartFields {
            output = output.replacingOccurrences(of: field.token, with: smartValues[field.key] ?? "")
        }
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
            case "⌫":
                if !smartInput.isEmpty { smartInput.removeLast(); buildKeyboard() }
            case "↵":
                completeSmartField()
            case "пробел":
                smartInput.append(" "); buildKeyboard()
            case "⇧":
                isShifted.toggle(); buildKeyboard()
            case "123":
                isNumbers.toggle(); buildKeyboard()
            case "🌐":
                advanceToNextInputMode()
            case "😊":
                smartInput.append("😊"); buildKeyboard()
            default:
                smartInput.append(isShifted ? key.uppercased() : key)
                if isShifted { isShifted = false }
                buildKeyboard()
            }
            return
        }
        switch key {
        case "⌫": textDocumentProxy.deleteBackward()
        case "↵": textDocumentProxy.insertText("\n")
        case "пробел": textDocumentProxy.insertText(" ")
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
