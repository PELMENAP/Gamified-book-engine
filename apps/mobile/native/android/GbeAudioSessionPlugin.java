package org.gbe.reader.fixture;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.media.AudioAttributes;
import android.media.AudioFocusRequest;
import android.media.AudioManager;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "GbeAudioSession")
public class GbeAudioSessionPlugin extends Plugin {
    private final Handler main = new Handler(Looper.getMainLooper());
    private AudioManager manager;
    private AudioFocusRequest request;
    private AudioManager.OnAudioFocusChangeListener listener;
    private boolean registered;
    private boolean wanted;
    private boolean paused;
    private boolean interrupted;
    private boolean requiresGesture;
    private int revision;

    private final BroadcastReceiver route = new BroadcastReceiver() {
        @Override
        public void onReceive(Context context, Intent intent) {
            if (wanted && AudioManager.ACTION_AUDIO_BECOMING_NOISY.equals(intent.getAction())) block();
        }
    };

    @Override
    public void load() {
        manager = (AudioManager) getContext().getSystemService(Context.AUDIO_SERVICE);
    }

    private JSObject state() {
        JSObject result = new JSObject();
        result.put("interrupted", interrupted);
        result.put("requiresGesture", requiresGesture);
        return result;
    }

    private void emit() {
        notifyListeners("audioState", state());
    }

    private void release() {
        revision++;
        if (manager != null && listener != null) {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && request != null) {
                manager.abandonAudioFocusRequest(request);
            } else {
                manager.abandonAudioFocus(listener);
            }
        }
        request = null;
        listener = null;
        if (registered) {
            getContext().unregisterReceiver(route);
            registered = false;
        }
    }

    private void block() {
        release();
        interrupted = true;
        requiresGesture = true;
        emit();
    }

    private void focusChanged(int change, int token) {
        if (token != revision || !wanted || paused) return;
        if (change == AudioManager.AUDIOFOCUS_LOSS) {
            block();
            return;
        }
        interrupted = change != AudioManager.AUDIOFOCUS_GAIN;
        emit();
    }

    private void acquire() {
        if (!wanted || paused || requiresGesture || listener != null) return;
        if (manager == null) {
            block();
            return;
        }
        int token = ++revision;
        listener = change -> main.post(() -> focusChanged(change, token));
        int result;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            AudioAttributes attributes = new AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_MEDIA)
                .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC)
                .build();
            request = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
                .setAudioAttributes(attributes)
                .setOnAudioFocusChangeListener(listener, main)
                .setWillPauseWhenDucked(true)
                .setAcceptsDelayedFocusGain(true)
                .build();
            result = manager.requestAudioFocus(request);
        } else {
            result = manager.requestAudioFocus(listener, AudioManager.STREAM_MUSIC, AudioManager.AUDIOFOCUS_GAIN);
        }
        if (result == AudioManager.AUDIOFOCUS_REQUEST_FAILED) {
            block();
            return;
        }
        interrupted = result != AudioManager.AUDIOFOCUS_REQUEST_GRANTED;
        IntentFilter filter = new IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            getContext().registerReceiver(route, filter, Context.RECEIVER_NOT_EXPORTED);
        } else {
            getContext().registerReceiver(route, filter);
        }
        registered = true;
    }

    @PluginMethod
    public void setPlaybackActive(PluginCall call) {
        boolean active = Boolean.TRUE.equals(call.getBoolean("active"));
        main.post(() -> {
            wanted = active;
            requiresGesture = false;
            if (!active) {
                release();
                interrupted = false;
            } else if (paused) {
                interrupted = true;
            } else {
                acquire();
            }
            call.resolve(state());
        });
    }

    @Override
    protected void handleOnPause() {
        paused = true;
        if (!wanted) return;
        release();
        interrupted = true;
        emit();
    }

    @Override
    protected void handleOnResume() {
        paused = false;
        if (!wanted) return;
        acquire();
        emit();
    }

    @Override
    protected void handleOnDestroy() {
        wanted = false;
        release();
    }
}
