import AVFAudio
import UIKit
import Capacitor

@objc(GbeAudioSessionPlugin)
public final class GbeAudioSessionPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "GbeAudioSessionPlugin"
    public let jsName = "GbeAudioSession"
    public let pluginMethods = [
        CAPPluginMethod(name: "setPlaybackActive", returnType: CAPPluginReturnPromise)
    ]

    private let session = AVAudioSession.sharedInstance()
    private var tokens = [NSObjectProtocol]()
    private var wanted = false
    private var inactive = false
    private var interrupted = false
    private var requiresGesture = false
    private var active = false

    public override func load() {
        let center = NotificationCenter.default
        tokens.append(center.addObserver(forName: AVAudioSession.interruptionNotification, object: session, queue: .main) { [weak self] notification in
            self?.onInterruption(notification)
        })
        tokens.append(center.addObserver(forName: AVAudioSession.routeChangeNotification, object: session, queue: .main) { [weak self] notification in
            guard let self, self.wanted,
                  let reason = notification.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt,
                  reason == AVAudioSession.RouteChangeReason.oldDeviceUnavailable.rawValue else { return }
            self.requiresGesture = true
            self.releaseSession()
            self.emit()
        })
        tokens.append(center.addObserver(forName: UIApplication.willResignActiveNotification, object: nil, queue: .main) { [weak self] _ in
            guard let self else { return }
            self.inactive = true
            self.releaseSession()
            self.emit()
        })
        tokens.append(center.addObserver(forName: UIApplication.didBecomeActiveNotification, object: nil, queue: .main) { [weak self] _ in
            guard let self else { return }
            self.inactive = false
            self.acquireSession()
            self.emit()
        })
    }

    private func state() -> JSObject {
        return [
            "interrupted": wanted && (!active || interrupted || requiresGesture || inactive),
            "requiresGesture": requiresGesture
        ]
    }

    private func emit() {
        if wanted { notifyListeners("audioState", data: state()) }
    }

    private func onInterruption(_ notification: Notification) {
        guard wanted, let value = notification.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt,
              let type = AVAudioSession.InterruptionType(rawValue: value) else { return }
        switch type {
        case .began:
            active = false
            interrupted = true
        case .ended:
            interrupted = false
            let raw = notification.userInfo?[AVAudioSessionInterruptionOptionKey] as? UInt ?? 0
            let options = AVAudioSession.InterruptionOptions(rawValue: raw)
            if !options.contains(.shouldResume) { requiresGesture = true }
            acquireSession()
        @unknown default:
            requiresGesture = true
            releaseSession()
        }
        emit()
    }

    private func acquireSession() {
        guard wanted && !inactive && !interrupted && !active && !requiresGesture else { return }
        do {
            try session.setCategory(.ambient, mode: .default)
            try session.setActive(true)
            active = true
        } catch {
            requiresGesture = true
        }
    }

    private func releaseSession() {
        guard active else { return }
        active = false
        try? session.setActive(false, options: .notifyOthersOnDeactivation)
    }

    @objc public func setPlaybackActive(_ call: CAPPluginCall) {
        let enabled = call.getBool("active") ?? false
        DispatchQueue.main.async {
            self.wanted = enabled
            self.requiresGesture = false
            if enabled {
                self.acquireSession()
            } else {
                self.interrupted = false
                self.releaseSession()
            }
            call.resolve(self.state())
        }
    }

    deinit {
        for token in tokens { NotificationCenter.default.removeObserver(token) }
        releaseSession()
    }
}

final class GbeBridgeViewController: CAPBridgeViewController {
    override func capacitorDidLoad() {
        bridge?.registerPluginInstance(GbeAudioSessionPlugin())
    }
}
