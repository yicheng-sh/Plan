package com.cipherchat.app;

import android.net.Uri;
import android.os.Bundle;
import android.webkit.PermissionRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import com.getcapacitor.Bridge;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebChromeClient;
import com.getcapacitor.Logger;
import java.util.Arrays;
import java.util.List;

public class MainActivity extends BridgeActivity {

    private static final String LOG_TAG = "CipherChatWebRTC";

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        Bridge currentBridge = getBridge();
        if (currentBridge == null) {
            return;
        }
        WebView webView = currentBridge.getWebView();
        if (webView == null) {
            return;
        }

        WebSettings settings = webView.getSettings();
        settings.setMediaPlaybackRequiresUserGesture(false);
        webView.setWebChromeClient(new SecureWebRtcChromeClient(currentBridge));
    }

    /**
     * Bridges WebRTC getUserMedia permission requests in Android WebView to Android runtime
     * CAMERA / RECORD_AUDIO permissions while strictly validating the local HTTPS app origin.
     */
    private static final class SecureWebRtcChromeClient extends BridgeWebChromeClient {

        SecureWebRtcChromeClient(Bridge bridge) {
            super(bridge);
        }

        @Override
        public void onPermissionRequest(final PermissionRequest request) {
            if (request == null) {
                return;
            }
            if (!isTrustedAppOrigin(request.getOrigin())) {
                Logger.warn(LOG_TAG, "Denied WebView media permission from untrusted origin: " + request.getOrigin());
                request.deny();
                return;
            }

            List<String> resources = Arrays.asList(request.getResources());
            boolean wantsMedia =
                resources.contains(PermissionRequest.RESOURCE_AUDIO_CAPTURE) ||
                resources.contains(PermissionRequest.RESOURCE_VIDEO_CAPTURE);
            if (!wantsMedia) {
                Logger.warn(LOG_TAG, "Denied unsupported WebView permission resources");
                request.deny();
                return;
            }

            // Delegates to BridgeWebChromeClient's ActivityResultLauncher to dynamically prompt
            // Android runtime CAMERA / RECORD_AUDIO permissions and grant only when approved.
            super.onPermissionRequest(request);
        }

        private static boolean isTrustedAppOrigin(Uri origin) {
            if (origin == null) {
                return false;
            }
            String scheme = origin.getScheme();
            String host = origin.getHost();
            int port = origin.getPort();
            return "https".equalsIgnoreCase(scheme)
                && "localhost".equalsIgnoreCase(host)
                && (port == -1 || port == 443);
        }
    }
}
