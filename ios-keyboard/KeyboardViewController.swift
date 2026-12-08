import UIKit

final class KeyboardViewController: UIInputViewController {
    private let panel = UIView()
    private let rows: [[String]] = [
        ["й","ц","у","к","е","н","г","ш","щ","з","х"],
        ["ф","ы","в","а","п","р","о","л","д","ж","э"],
        ["⇧","я","ч","с","м","и","т","ь","б","ю","⌫"],
        ["123","🌐","😊","пробел","↵"]
    ]
    private var isShifted = false
    private var isNumbers = false

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = UIColor(red: 0.035, green: 0.025, blue: 0.07, alpha: 1)
        view.heightAnchor.constraint(equalToConstant: 270).isActive = true
        buildKeyboard()
    }

    private func buildKeyboard() {
        view.subviews.forEach { $0.removeFromSuperview() }
        let stack = UIStackView()
        stack.axis = .vertical
        stack.spacing = 9
        stack.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(stack)
        NSLayoutConstraint.activate([
            stack.leadingAnchor.constraint(equalTo: view.leadingAnchor, constant: 5),
            stack.trailingAnchor.constraint(equalTo: view.trailingAnchor, constant: -5),
            stack.topAnchor.constraint(equalTo: view.topAnchor, constant: 12),
            stack.bottomAnchor.constraint(equalTo: view.bottomAnchor, constant: -12)
        ])

        let numberRows = [
            ["1","2","3","4","5","6","7","8","9","0"],
            ["@","#","$","&","-","+","(",")","/","*"],
            ["⇧","=","_","!",":",";","'","\"","⌫"]
        ]
        for (index, letters) in (isNumbers ? numberRows : Array(rows.prefix(3))).enumerated() {
            let row = UIStackView()
            row.axis = .horizontal
            row.spacing = 5
            row.distribution = .fillEqually
            for key in letters {
                let shown = isShifted && !isNumbers ? key.uppercased() : key
                row.addArrangedSubview(makeKey(shown, special: ["⇧","⌫"].contains(key), action: { [weak self] in self?.handle(key, row: index) }))
            }
            stack.addArrangedSubview(row)
        }

        let bottom = UIStackView()
        bottom.axis = .horizontal
        bottom.spacing = 5
        bottom.distribution = .fillProportionally
        let bottomKeys: [(String, CGFloat)] = [("123",0.9),("🌐",0.75),("😊",0.75),("пробел",3.2),("↵",0.9)]
        for (key, weight) in bottomKeys {
            let button = makeKey(key, special: true) { [weak self] in self?.handle(key, row: 3) }
            button.widthAnchor.constraint(greaterThanOrEqualToConstant: 30 * weight).isActive = true
            bottom.addArrangedSubview(button)
        }
        stack.addArrangedSubview(bottom)
    }

    private func makeKey(_ title: String, special: Bool, action: @escaping () -> Void) -> UIButton {
        let button = UIButton(type: .system)
        button.setTitle(title, for: .normal)
        button.titleLabel?.font = .systemFont(ofSize: title == "пробел" ? 13 : 19, weight: .medium)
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

    private func handle(_ key: String, row: Int) {
        switch key {
        case "⌫": textDocumentProxy.deleteBackward()
        case "↵": textDocumentProxy.insertText("\n")
        case "пробел": textDocumentProxy.insertText(" ")
        case "⇧":
            isShifted.toggle()
            buildKeyboard()
        case "123":
            isNumbers.toggle()
            buildKeyboard()
        case "🌐":
            advanceToNextInputMode()
        case "😊":
            textDocumentProxy.insertText("😊")
        default:
            let value = isShifted ? key.uppercased() : key
            textDocumentProxy.insertText(value)
            if isShifted { isShifted = false; buildKeyboard() }
        }
    }
}