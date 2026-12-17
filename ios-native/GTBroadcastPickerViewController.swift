import UIKit
import ReplayKit

final class GTBroadcastPickerViewController: UIViewController {
    private let picker = RPSystemBroadcastPickerView(frame: .zero)

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .systemBackground
        isModalInPresentation = false

        let title = UILabel()
        title.text = "Подключение чат-трекера"
        title.font = .systemFont(ofSize: 20, weight: .bold)
        title.textAlignment = .center
        title.numberOfLines = 0

        let hint = UILabel()
        hint.text = "Нажми системную кнопку трансляции ниже и выбери GT Screen Tracker. После подтверждения iOS Chat Tracker включится автоматически, а экран будет записываться в видеофайл. Останови трансляцию системным индикатором — видео появится в разделе «Мои записи»."
        hint.font = .systemFont(ofSize: 14)
        hint.textColor = .secondaryLabel
        hint.textAlignment = .center
        hint.numberOfLines = 0

        let appBundleID = Bundle.main.bundleIdentifier ?? "com.gtiphonextools.app"
        let appPrefix = "com.gtiphonextools.app."
        if appBundleID.hasPrefix(appPrefix) {
            let suffix = appBundleID.dropFirst(appPrefix.count)
            picker.preferredExtension = "com.gtiphonextools.app.\(suffix).broadcast"
        } else {
            picker.preferredExtension = "com.gtiphonextools.app.broadcast"
        }
        picker.showsMicrophoneButton = false
        picker.translatesAutoresizingMaskIntoConstraints = false

        let close = UIButton(type: .system)
        close.setTitle("Готово", for: .normal)
        close.titleLabel?.font = .systemFont(ofSize: 17, weight: .semibold)
        close.addTarget(self, action: #selector(closePicker), for: .touchUpInside)

        let stack = UIStackView(arrangedSubviews: [title, hint, picker, close])
        stack.axis = .vertical
        stack.alignment = .center
        stack.spacing = 18
        stack.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(stack)

        NSLayoutConstraint.activate([
            stack.leadingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.leadingAnchor, constant: 24),
            stack.trailingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.trailingAnchor, constant: -24),
            stack.centerYAnchor.constraint(equalTo: view.centerYAnchor),
            picker.widthAnchor.constraint(equalToConstant: 64),
            picker.heightAnchor.constraint(equalToConstant: 64),
            close.heightAnchor.constraint(greaterThanOrEqualToConstant: 44)
        ])
    }

    @objc private func closePicker() {
        dismiss(animated: true)
    }
}
