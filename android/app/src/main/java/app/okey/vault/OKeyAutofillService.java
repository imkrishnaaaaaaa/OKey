package app.okey.vault;

import android.app.PendingIntent;
import android.app.assist.AssistStructure;
import android.content.Intent;
import android.os.Build;
import android.os.CancellationSignal;
import android.service.autofill.AutofillService;
import android.service.autofill.Dataset;
import android.service.autofill.FillCallback;
import android.service.autofill.FillRequest;
import android.service.autofill.FillResponse;
import android.service.autofill.SaveCallback;
import android.service.autofill.SaveRequest;
import android.widget.RemoteViews;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * Android asks this service when the user taps a login box in another app. It never has a password: it only
 * offers one row, "Fill with OKey", which opens AutofillActivity. The vault is unlocked there.
 */
public class OKeyAutofillService extends AutofillService {

    private static final AtomicInteger requests = new AtomicInteger();

    @Override
    public void onFillRequest(FillRequest request, CancellationSignal cancel, FillCallback callback) {
        java.util.List<android.service.autofill.FillContext> contexts = request.getFillContexts();
        if (contexts == null || contexts.isEmpty()) {
            callback.onSuccess(null);
            return;
        }
        AssistStructure screen = contexts.get(contexts.size() - 1).getStructure();
        LoginForm form = LoginForm.read(this, screen);
        if (form == null) {
            callback.onSuccess(null);
            return;
        }
        Intent intent = new Intent(this, AutofillActivity.class);
        form.write(intent);
        // Mutable, because Android adds its own data to the intent. It names our own class, so nobody else receives it.
        int flags = PendingIntent.FLAG_CANCEL_CURRENT | (Build.VERSION.SDK_INT >= 31 ? PendingIntent.FLAG_MUTABLE : 0);
        PendingIntent open = PendingIntent.getActivity(this, requests.incrementAndGet(), intent, flags);

        Dataset.Builder row = new Dataset.Builder(new RemoteViews(getPackageName(), R.layout.autofill_row));
        form.each((name, id) -> row.setValue(id, null)); // the values come from AutofillActivity
        row.setAuthentication(open.getIntentSender());
        callback.onSuccess(new FillResponse.Builder().addDataset(row.build()).build());
    }

    /** OKey does not offer to save new logins from other apps, so it never asks Android for this. */
    @Override
    public void onSaveRequest(SaveRequest request, SaveCallback callback) {
        callback.onSuccess();
    }
}
