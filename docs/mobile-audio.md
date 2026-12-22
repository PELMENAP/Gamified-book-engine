# Native audio sessions

The Capacitor 8 fixture uses the Android application ID `org.gbe.reader.fixture` and the default iOS target `App`.
The audio bridge controls playback focus and sends interruption events to the shared reader.
No microphone access, call state permission or background playback entitlement is required.

## Installation

Run the matching command from `apps/mobile`. The launcher adds a missing native project, prepares the plugins and syncs Capacitor. Append `--open` to open the IDE.
Use macOS and Xcode for iOS.

### Android

```sh
pnpm run sync:android
```

The installer creates the Java plugin alongside the generated activity. The default empty activity registers it before calling `super.onCreate`.
An existing different plugin or customized activity requires manual integration.
Copy `apps/mobile/native/android/GbeAudioSessionPlugin.java` into the app's Java package, adapt its package declaration if needed,
and add `registerPlugin(GbeAudioSessionPlugin.class)` before `super.onCreate` in the activity.

### iOS

```sh
pnpm run sync:ios
```

To keep target membership intact the installer appends the Swift bridge to the existing AppDelegate compilation unit.
It replaces the default Capacitor bridge class in the main storyboard with `GbeBridgeViewController` in the App module.
It preserves the delegate implementation and stops on conflicting source or a different storyboard controller.

For a custom project, include `apps/mobile/native/ios/GbeAudioSessionPlugin.swift` in the app target once.
Select its bridge controller in the storyboard or register `GbeAudioSessionPlugin()` from the existing controller's `capacitorDidLoad()`.
Avoid compiling a second copy of an installed bridge.

## Playback policy

`nativeAudioEvents` subscribes to `GbeAudioSession.audioState`. Pass it to `createMobileAudioSession`.
Call `setMobilePlaybackActive(true)` only when sound is enabled and an audio bus is in use, and pass false when leaving the reader or muting sound.
Disposing the session removes the listener and releases playback focus. The WebView still supplies visibility and device-change signals when no native bridge is installed.

Android requests media audio focus only for active playback. Transient loss and duck requests pause the reader.
Permanent loss or unplugging headphones requires another trusted user gesture. The receiver listens for the system noisy-route broadcast.
iOS uses an ambient session, respects silent mode, and handles AVAudioSession interruptions and output disconnection.
An interruption may resume automatically only when the system allows it and the app is active. Output loss requires another gesture.
The web audio engine handles its own gain ramps.

## Optional files

The local catalog groups tracks with the same digest and byte length under a single numbered file. Each row shows the transfer size in bytes. Opening **Аудио для чтения без сети** lists metadata from the app's private `gbe-audio` directory. This operation keeps the network idle and leaves the audio bytes on disk. A matching file size indicates presence only. Playback loads the selected file in chunks and checks its SHA-256 digest before passing it to the decoder.

**Скачать** authorizes a transfer for that file only. One operation can run at a time. **Отменить** interrupts a pending download or chunked write. The reader writes to a staging path and renames the file after the size and digest checks. A transfer that already committed remains available. A leftover staging file and a file with an incorrect size or digest have separate messages. A storage error offers a local refresh without starting another transfer.

**Удалить** opens an inline confirmation for one catalog entry. **Оставить** or Escape cancels the request. **Удалить с устройства** removes the digest file and any matching incomplete transfer. All tracks sharing the file lose offline access together. Removing audio leaves the bundled book, purchase state and saves intact. Downloading it again requires a new request.

The handle returned by `mountAudioDownloads` exposes `read(asset)`, `onChange(listener)` and `dispose()`. A listener receives the selected asset and its availability after a successful install or removal. Use the digest to match all corresponding track IDs. The subscription returns a cleanup function. Disposing the handle cancels active transfers and releases subscriptions.

## References

The registration hooks follow the Capacitor 8 guides for [Android](https://capacitorjs.com/docs/v8/android/custom-code) and [iOS](https://capacitorjs.com/docs/v8/ios/custom-code).
Platform behavior is described in [Android audio focus](https://developer.android.com/media/optimize/audio-focus),
[Apple audio interruptions](https://developer.apple.com/documentation/avfaudio/handling-audio-interruptions)
and [Apple route changes](https://developer.apple.com/documentation/avfaudio/responding-to-audio-route-changes).
