package app.okey.vault;

import android.app.Activity;
import android.content.ClipData;
import android.content.ClipDescription;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.Intent;
import android.hardware.biometrics.BiometricManager;
import android.hardware.biometrics.BiometricPrompt;
import android.net.Uri;
import android.os.Build;
import android.os.CancellationSignal;
import android.os.Handler;
import android.os.Looper;
import android.os.PersistableBundle;
import android.os.SystemClock;
import android.provider.Settings;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyPermanentlyInvalidatedException;
import android.security.keystore.KeyProperties;
import android.service.autofill.Dataset;
import android.util.Base64;
import android.view.autofill.AutofillManager;
import android.view.autofill.AutofillValue;
import android.widget.RemoteViews;
import androidx.activity.result.ActivityResult;
import androidx.annotation.RequiresApi;
import androidx.credentials.Credential;
import androidx.credentials.CredentialManager;
import androidx.credentials.CredentialManagerCallback;
import androidx.credentials.GetCredentialRequest;
import androidx.credentials.GetCredentialResponse;
import androidx.credentials.exceptions.GetCredentialCancellationException;
import androidx.credentials.exceptions.GetCredentialException;
import androidx.credentials.exceptions.NoCredentialException;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.android.libraries.identity.googleid.GetSignInWithGoogleOption;
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential;
import com.google.mlkit.vision.barcode.common.Barcode;
import com.google.mlkit.vision.codescanner.GmsBarcodeScannerOptions;
import com.google.mlkit.vision.codescanner.GmsBarcodeScanning;
import java.io.OutputStream;
import java.security.KeyStore;
import java.util.Arrays;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/**
 * What a web page cannot do on Android. The page calls it as Capacitor.Plugins.OKeyNative,
 * see src/core/native.js. Every reject has a code, because the page picks its message by it.
 */
@CapacitorPlugin(name = "OKeyNative")
public class OKeyNativePlugin extends Plugin {

    private static final String KEYSTORE = "AndroidKeyStore";
    private static final String KEY_NAME = "okey_biometric";
    private static final String CIPHER = "AES/GCM/NoPadding";

    private final Handler main = new Handler(Looper.getMainLooper());
    private final Runnable clearClipboard = this::clearClipboardNow;
    private long clearAt = 0; // SystemClock.elapsedRealtime(), which also counts while the phone sleeps. 0: nothing to clear

    /* ---------- clipboard ---------- */

    /** Copies a secret, hides it from the keyboard's clipboard preview, and clears it after clearAfterSeconds (0: never). */
    @PluginMethod
    public void copySecret(PluginCall call) {
        String text = call.getString("text", "");
        int seconds = call.getInt("clearAfterSeconds", 0);
        main.post(() -> {
            main.removeCallbacks(clearClipboard);
            clearAt = 0;
            ClipData clip = ClipData.newPlainText("OKey", text);
            PersistableBundle extras = new PersistableBundle();
            // The value of ClipDescription.EXTRA_IS_SENSITIVE. Android 13 added the constant, older keyboards read it too.
            extras.putBoolean("android.content.extra.IS_SENSITIVE", true);
            clip.getDescription().setExtras(extras);
            clipboard().setPrimaryClip(clip);
            if (seconds > 0) {
                clearAt = SystemClock.elapsedRealtime() + seconds * 1000L;
                main.postDelayed(clearClipboard, seconds * 1000L);
            }
            call.resolve();
        });
    }

    private void clearClipboardNow() {
        // Android 10+ hides the clipboard from background apps; keep clearAt so handleOnResume() checks it later.
        ClipDescription now = clipboard().getPrimaryClipDescription();
        if (now == null) return;
        clearAt = 0;
        if (!"OKey".contentEquals(String.valueOf(now.getLabel()))) return;
        if (Build.VERSION.SDK_INT >= 28) clipboard().clearPrimaryClip();
        else clipboard().setPrimaryClip(ClipData.newPlainText("", ""));
    }

    /** Android can freeze an app in the background, and its timers with it. */
    @Override
    protected void handleOnResume() {
        super.handleOnResume();
        if (clearAt == 0 || SystemClock.elapsedRealtime() < clearAt) return;
        main.removeCallbacks(clearClipboard);
        clearClipboardNow();
    }

    private ClipboardManager clipboard() {
        return (ClipboardManager) getContext().getSystemService(Context.CLIPBOARD_SERVICE);
    }

    /* ---------- files ---------- */

    // Android saves the options of a waiting call outside the app, with a size limit. A file can hold plain
    // passwords, so it waits here instead. If Android kills the app meanwhile, the file stays empty.
    private byte[] fileToSave;

    /** Opens the phone's "Save as" screen. Resolves { saved: false } when the user closes it. */
    @PluginMethod
    public void saveFile(PluginCall call) {
        if (fileToSave != null) {
            call.resolve(new JSObject().put("saved", false)); // a double tap: the first "Save as" screen is still open
            return;
        }
        fileToSave = Base64.decode(call.getString("dataBase64", ""), Base64.DEFAULT);
        call.getData().remove("dataBase64");
        Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType(call.getString("mime", "application/octet-stream"));
        intent.putExtra(Intent.EXTRA_TITLE, call.getString("name", "okey-file"));
        startActivityForResult(call, intent, "fileChosen");
    }

    @ActivityCallback
    private void fileChosen(PluginCall call, ActivityResult result) {
        byte[] file = fileToSave;
        fileToSave = null;
        if (call == null) return;
        Uri target = result.getData() == null ? null : result.getData().getData();
        if (result.getResultCode() != Activity.RESULT_OK || target == null || file == null) {
            call.resolve(new JSObject().put("saved", false));
            return;
        }
        // "wt" empties the file first, so replacing a longer file leaves no old bytes behind.
        try (OutputStream out = getContext().getContentResolver().openOutputStream(target, "wt")) {
            out.write(file);
        } catch (Exception e) {
            call.reject("The file could not be saved", "SAVE_FAILED", e);
            return;
        }
        call.resolve(new JSObject().put("saved", true));
    }

    /* ---------- fingerprint or face ---------- */

    /**
     * Seals dataBase64 with a new key that never leaves the phone's secure hardware. Android lets that key
     * work only right after a strong fingerprint or face check, and deletes it when a new one is added.
     */
    @PluginMethod
    public void biometricSeal(PluginCall call) {
        if (!hasStrongBiometric()) {
            call.reject("No fingerprint or face is set up", "UNAVAILABLE");
            return;
        }
        try {
            KeyGenerator maker = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, KEYSTORE);
            maker.init(
                new KeyGenParameterSpec.Builder(KEY_NAME, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                    .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                    .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                    .setKeySize(256)
                    .setUserAuthenticationRequired(true)
                    .setUserAuthenticationParameters(0, KeyProperties.AUTH_BIOMETRIC_STRONG)
                    .setInvalidatedByBiometricEnrollment(true)
                    .build()
            );
            Cipher cipher = Cipher.getInstance(CIPHER);
            cipher.init(Cipher.ENCRYPT_MODE, maker.generateKey());
            ask(call, "Turn on fingerprint unlock", cipher, (checked) -> {
                byte[] plain = Base64.decode(call.getString("dataBase64", ""), Base64.NO_WRAP);
                byte[] sealed = checked.doFinal(plain);
                Arrays.fill(plain, (byte) 0);
                return new JSObject().put("iv", base64(checked.getIV())).put("sealed", base64(sealed));
            });
        } catch (Exception e) {
            call.reject("The key could not be made", "FAILED", e);
        }
    }

    /** Opens what biometricSeal made. KEY_GONE: the key was deleted, so the page must fall back to the PIN for good. */
    @PluginMethod
    public void biometricOpen(PluginCall call) {
        if (Build.VERSION.SDK_INT < 30) {
            call.reject("Needs Android 11", "UNAVAILABLE");
            return;
        }
        try {
            KeyStore store = KeyStore.getInstance(KEYSTORE);
            store.load(null);
            SecretKey key = (SecretKey) store.getKey(KEY_NAME, null);
            if (key == null) {
                call.reject("The key is gone", "KEY_GONE");
                return;
            }
            Cipher cipher = Cipher.getInstance(CIPHER);
            cipher.init(Cipher.DECRYPT_MODE, key, new GCMParameterSpec(128, Base64.decode(call.getString("iv", ""), Base64.NO_WRAP)));
            ask(call, "Unlock OKey", cipher, (checked) -> {
                byte[] plain = checked.doFinal(Base64.decode(call.getString("sealed", ""), Base64.NO_WRAP));
                JSObject out = new JSObject().put("dataBase64", base64(plain));
                Arrays.fill(plain, (byte) 0);
                return out;
            });
        } catch (KeyPermanentlyInvalidatedException e) {
            call.reject("The fingerprints changed", "KEY_GONE", e);
        } catch (Exception e) {
            call.reject("The check failed", "FAILED", e);
        }
    }

    @PluginMethod
    public void biometricForget(PluginCall call) {
        try {
            KeyStore store = KeyStore.getInstance(KEYSTORE);
            store.load(null);
            store.deleteEntry(KEY_NAME);
            call.resolve();
        } catch (Exception e) {
            call.reject("The key could not be deleted", "FAILED", e);
        }
    }

    // Android 10 and older cannot tie a key to a strong check in one clear way, so those phones keep the PIN.
    private boolean hasStrongBiometric() {
        if (Build.VERSION.SDK_INT < 30) return false;
        BiometricManager manager = getContext().getSystemService(BiometricManager.class);
        return manager != null && manager.canAuthenticate(BiometricManager.Authenticators.BIOMETRIC_STRONG) == BiometricManager.BIOMETRIC_SUCCESS;
    }

    private interface Work {
        JSObject run(Cipher checked) throws Exception;
    }

    @RequiresApi(30)
    private void ask(PluginCall call, String title, Cipher cipher, Work work) {
        main.post(() ->
            new BiometricPrompt.Builder(getActivity())
                .setTitle(title)
                .setAllowedAuthenticators(BiometricManager.Authenticators.BIOMETRIC_STRONG)
                .setNegativeButton("Use PIN", getActivity().getMainExecutor(), (dialog, which) -> call.reject("Cancelled", "CANCELLED"))
                .build()
                .authenticate(
                    new BiometricPrompt.CryptoObject(cipher),
                    new CancellationSignal(),
                    getActivity().getMainExecutor(),
                    new BiometricPrompt.AuthenticationCallback() {
                        @Override
                        public void onAuthenticationSucceeded(BiometricPrompt.AuthenticationResult result) {
                            try {
                                call.resolve(work.run(result.getCryptoObject().getCipher()));
                            } catch (Exception e) {
                                call.reject("The check failed", "FAILED", e);
                            }
                        }

                        @Override
                        public void onAuthenticationError(int code, CharSequence message) {
                            boolean left = code == BiometricPrompt.BIOMETRIC_ERROR_USER_CANCELED || code == BiometricPrompt.BIOMETRIC_ERROR_CANCELED;
                            call.reject(String.valueOf(message), left ? "CANCELLED" : "FAILED");
                        }
                    }
                )
        );
    }

    /* ---------- filling in other apps ---------- */

    /** Which app asks, and for what. Empty when OKey was opened the normal way. */
    @PluginMethod
    public void autofillRequest(PluginCall call) {
        LoginForm form = autofillForm();
        if (form == null) {
            call.resolve(new JSObject());
            return;
        }
        JSObject answer = form.describe(getContext());
        int number = saveNumber();
        if (number > 0) {
            PendingSave login = PendingSave.get(number);
            JSObject save = new JSObject();
            if (login != null) save.put("username", login.username).put("password", login.password);
            answer.put("save", save); // empty: it waited too long
        }
        call.resolve(answer);
    }

    /** Hands the values to the waiting app and closes the screen. No values: the user cancelled. */
    @PluginMethod
    public void autofillFinish(PluginCall call) {
        LoginForm form = autofillForm();
        if (form == null) {
            call.reject("No app is waiting", "FAILED");
            return;
        }
        Dataset.Builder values = new Dataset.Builder(new RemoteViews(getContext().getPackageName(), R.layout.autofill_row));
        boolean[] some = { false };
        form.each((name, id) -> {
            String value = call.getString(name, "");
            if (value.isEmpty()) return;
            values.setValue(id, AutofillValue.forText(value));
            some[0] = true;
        });
        PendingSave.clear(saveNumber());
        Activity screen = getActivity();
        if (some[0]) screen.setResult(Activity.RESULT_OK, new Intent().putExtra(AutofillManager.EXTRA_AUTHENTICATION_RESULT, values.build()));
        else screen.setResult(Activity.RESULT_CANCELED);
        call.resolve();
        screen.finish();
    }

    /** 0: the screen was opened to fill in, not to save. */
    private int saveNumber() {
        return getActivity().getIntent().getIntExtra(OKeyAutofillService.SAVE_NUMBER, 0);
    }

    private LoginForm autofillForm() {
        return getActivity() instanceof AutofillActivity ? LoginForm.from(getActivity().getIntent()) : null;
    }

    @PluginMethod
    public void autofillStatus(PluginCall call) {
        AutofillManager manager = getContext().getSystemService(AutofillManager.class);
        call.resolve(new JSObject()
            .put("supported", manager != null && manager.isAutofillSupported())
            .put("enabled", manager != null && manager.hasEnabledAutofillServices()));
    }

    /** Android asks the user on its own screen. The page reads autofillStatus afterwards. */
    @PluginMethod
    public void autofillEnable(PluginCall call) {
        Intent intent = new Intent(Settings.ACTION_REQUEST_SET_AUTOFILL_SERVICE, Uri.parse("package:" + getContext().getPackageName()));
        startActivityForResult(call, intent, "autofillAnswered");
    }

    @ActivityCallback
    private void autofillAnswered(PluginCall call, ActivityResult result) {
        if (call != null) autofillStatus(call);
    }

    @PluginMethod
    public void autofillDisable(PluginCall call) {
        AutofillManager manager = getContext().getSystemService(AutofillManager.class);
        if (manager != null) manager.disableAutofillServices();
        call.resolve();
    }

    /* ---------- QR code ---------- */

    /** Google's scanner screen. The camera belongs to it, so OKey needs no camera permission and no photo is stored. */
    @PluginMethod
    public void scanQr(PluginCall call) {
        GmsBarcodeScannerOptions options = new GmsBarcodeScannerOptions.Builder()
            .setBarcodeFormats(Barcode.FORMAT_QR_CODE)
            .enableAutoZoom()
            .build();
        GmsBarcodeScanning.getClient(getActivity(), options)
            .startScan()
            .addOnSuccessListener((code) -> call.resolve(new JSObject().put("text", code.getRawValue())))
            .addOnCanceledListener(() -> call.reject("Cancelled", "CANCELLED"))
            .addOnFailureListener((e) -> call.reject("The scanner could not start", "FAILED", e));
    }

    /* ---------- Google account ---------- */

    /** The phone's own account chooser. Google refuses its sign-in page inside an app's web view. */
    @PluginMethod
    public void googleIdToken(PluginCall call) {
        String clientId = call.getString("clientId", "");
        if (clientId.isEmpty()) {
            call.reject("No client id", "FAILED");
            return;
        }
        GetCredentialRequest request = new GetCredentialRequest.Builder()
            .addCredentialOption(new GetSignInWithGoogleOption.Builder(clientId).setNonce(call.getString("nonce", "")).build())
            .build();
        CredentialManager.create(getContext()).getCredentialAsync(
            getActivity(),
            request,
            new CancellationSignal(),
            main::post,
            new CredentialManagerCallback<GetCredentialResponse, GetCredentialException>() {
                @Override
                public void onResult(GetCredentialResponse response) {
                    Credential credential = response.getCredential();
                    try {
                        call.resolve(new JSObject().put("idToken", GoogleIdTokenCredential.createFrom(credential.getData()).getIdToken()));
                    } catch (Exception e) {
                        call.reject("Not a Google account", "FAILED", e);
                    }
                }

                @Override
                public void onError(GetCredentialException e) {
                    String code = e instanceof GetCredentialCancellationException ? "CANCELLED" : e instanceof NoCredentialException ? "NO_ACCOUNT" : "FAILED";
                    call.reject("Google sign-in failed", code, e);
                }
            }
        );
    }

    private static String base64(byte[] bytes) {
        return Base64.encodeToString(bytes, Base64.NO_WRAP);
    }
}
