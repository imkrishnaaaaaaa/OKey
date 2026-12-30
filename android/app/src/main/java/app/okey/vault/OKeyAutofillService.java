package app.okey.vault;

import android.app.PendingIntent;
import android.app.assist.AssistStructure;
import android.content.Intent;
import android.os.Build;
import android.os.CancellationSignal;
import android.service.autofill.AutofillService;
import android.service.autofill.Dataset;
import android.service.autofill.FillCallback;
import android.service.autofill.FillContext;
import android.service.autofill.FillRequest;
import android.service.autofill.FillResponse;
import android.service.autofill.SaveCallback;
import android.service.autofill.SaveInfo;
import android.service.autofill.SaveRequest;
import android.view.autofill.AutofillId;
import android.widget.RemoteViews;
import java.util.List;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * Android asks this service when the user taps a login box in another app. It never opens the vault: it only
 * offers one row, "Fill with OKey", which opens AutofillActivity. The vault is unlocked there. When the user
 * signs in with a login they typed, Android asks "Save to OKey?", and a yes opens AutofillActivity too.
 */
public class OKeyAutofillService extends AutofillService {

    static final String SAVE_NUMBER = "okey.save";
    private static final AtomicInteger requests = new AtomicInteger();

    @Override
    public void onFillRequest(FillRequest request, CancellationSignal cancel, FillCallback callback) {
        List<FillContext> contexts = request.getFillContexts();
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
        FillResponse.Builder response = new FillResponse.Builder();
        if (form.canFill()) response.addDataset(fillRow(form));
        if (form.savePassword != null) response.setSaveInfo(whatToSave(form));
        callback.onSuccess(response.build());
    }

    private Dataset fillRow(LoginForm form) {
        Intent intent = new Intent(this, AutofillActivity.class);
        form.write(intent);
        // Mutable, because Android adds its own data to the intent. It names our own class, so nobody else receives it.
        int flags = PendingIntent.FLAG_CANCEL_CURRENT | (Build.VERSION.SDK_INT >= 31 ? PendingIntent.FLAG_MUTABLE : 0);
        PendingIntent open = PendingIntent.getActivity(this, requests.incrementAndGet(), intent, flags);

        Dataset.Builder row = new Dataset.Builder(new RemoteViews(getPackageName(), R.layout.autofill_row));
        form.each((name, id) -> row.setValue(id, null)); // the values come from AutofillActivity
        row.setAuthentication(open.getIntentSender());
        return row.build();
    }

    /** Android asks the question itself, once the login screen is gone and the password is not one OKey filled in. */
    private static SaveInfo whatToSave(LoginForm form) {
        SaveInfo.Builder save = new SaveInfo.Builder(
            SaveInfo.SAVE_DATA_TYPE_USERNAME | SaveInfo.SAVE_DATA_TYPE_PASSWORD, new AutofillId[] { form.savePassword });
        if (form.saveName != null) save.setOptionalIds(new AutofillId[] { form.saveName });
        // Many apps change the screen without closing it. Then the boxes disappear.
        return save.setFlags(SaveInfo.FLAG_SAVE_ON_ALL_VIEWS_INVISIBLE).build();
    }

    /** The user said yes. Only the vault can save, so OKey's own screen opens and asks for the PIN. */
    @Override
    public void onSaveRequest(SaveRequest request, SaveCallback callback) {
        List<FillContext> contexts = request.getFillContexts();
        LoginForm form = null;
        for (int i = contexts.size() - 1; i >= 0; i--) {
            LoginForm screen = LoginForm.read(this, contexts.get(i).getStructure());
            if (screen == null) continue;
            if (form == null) {
                if (!screen.typedPassword.isEmpty()) form = screen;
            } else if (form.typedName.isEmpty() && screen.packageName.equals(form.packageName) && screen.domain.equals(form.domain)) {
                form.typedName = screen.typedName; // the user name was on the screen before
            }
        }
        if (form == null) {
            callback.onFailure(getString(R.string.autofill_save_failed));
            return;
        }
        Intent intent = new Intent(this, AutofillActivity.class);
        form.write(intent);
        intent.putExtra(SAVE_NUMBER, PendingSave.put(form.typedName, form.typedPassword));
        if (Build.VERSION.SDK_INT >= 28) {
            int flags = PendingIntent.FLAG_CANCEL_CURRENT | PendingIntent.FLAG_IMMUTABLE;
            callback.onSuccess(PendingIntent.getActivity(this, requests.incrementAndGet(), intent, flags).getIntentSender());
        } else {
            callback.onSuccess();
            startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        }
    }
}
