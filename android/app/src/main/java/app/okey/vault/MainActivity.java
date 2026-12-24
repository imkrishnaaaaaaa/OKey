package app.okey.vault;

import android.content.res.Configuration;
import android.os.Bundle;
import android.view.WindowManager;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(OKeyNativePlugin.class);
        super.onCreate(savedInstanceState);
        // No screenshots or screen recording, and an empty preview in the list of recent apps.
        getWindow().setFlags(WindowManager.LayoutParams.FLAG_SECURE, WindowManager.LayoutParams.FLAG_SECURE);
    }

    @Override
    public void onConfigurationChanged(Configuration newConfig) {
        super.onConfigurationChanged(newConfig);
        // Re-apply safe-area insets after rotating between portrait and landscape.
        getWindow().getDecorView().post(() -> getWindow().getDecorView().requestApplyInsets());
    }
}
