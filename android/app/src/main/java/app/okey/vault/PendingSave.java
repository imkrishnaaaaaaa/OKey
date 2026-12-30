package app.okey.vault;

import android.os.Handler;
import android.os.Looper;

/**
 * The login the user wants to save, on its way from OKeyAutofillService to the OKey screen that asks for the PIN.
 * It stays in the memory of this app. In an Intent, the password would pass through other parts of Android.
 */
final class PendingSave {

    private static final long KEEP_MS = 10 * 60_000;
    private static final Handler main = new Handler(Looper.getMainLooper());
    private static final Runnable forget = () -> current = null;
    private static int last = 0;
    private static volatile PendingSave current;

    final int number;
    final String username, password;

    private PendingSave(int number, String username, String password) {
        this.number = number;
        this.username = username;
        this.password = password;
    }

    /** @return the number that the screen asks for it with */
    static synchronized int put(String username, String password) {
        current = new PendingSave(++last, username, password);
        main.removeCallbacks(forget);
        main.postDelayed(forget, KEEP_MS);
        return last;
    }

    /** @return null when it is gone, or when a newer one took its place */
    static PendingSave get(int number) {
        PendingSave now = current;
        return now != null && now.number == number ? now : null;
    }

    static void clear(int number) {
        if (get(number) != null) current = null;
    }
}
