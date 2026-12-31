package app.okey.vault;

import android.app.assist.AssistStructure;
import android.app.assist.AssistStructure.ViewNode;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.os.Build;
import android.text.InputType;
import android.util.Pair;
import android.view.View;
import android.view.ViewStructure;
import android.view.autofill.AutofillId;
import android.view.autofill.AutofillValue;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.regex.Pattern;

/** The login boxes on another app's screen, and who is asking. */
class LoginForm {

    private static final String PACKAGE = "okey.package", DOMAIN = "okey.domain", SCHEME = "okey.scheme";
    private static final String USERNAME = "username", PASSWORD = "password", CODE = "code";
    private static final String NEW_PASSWORD = "new"; // never filled, only offered for saving
    private static final String[] FIELDS = { USERNAME, PASSWORD, CODE };

    // Only these may say which website is open. Any app can put a web address on its own boxes.
    private static final Set<String> BROWSERS = new HashSet<>(Arrays.asList(
        "com.android.chrome", "com.chrome.beta", "com.chrome.dev", "org.mozilla.firefox", "org.mozilla.firefox_beta", "org.mozilla.focus",
        "com.microsoft.emmx", "com.brave.browser", "com.opera.browser", "com.sec.android.app.sbrowser", "com.vivaldi.browser",
        "com.duckduckgo.mobile.android"
    ));
    private static final Set<String> STORES = new HashSet<>(Arrays.asList("com.android.vending", "com.sec.android.app.samsungapps"));

    private static final Pattern CODE_WORDS = Pattern.compile("one-?time-?code|otp|2fa|verification.?code|auth.?code");
    private static final Pattern PASSWORD_WORDS = Pattern.compile("passw(or)?d|passwort");
    private static final Pattern NAME_WORDS = Pattern.compile("user.?(name|id)|e-?mail|login|phone|mobile");
    private static final Pattern NAME_HINTS = Pattern.compile("username|email|phone|tel");

    private static class Box {
        AutofillId id;
        String kind; // one of FIELDS, NEW_PASSWORD, or null for a plain text box
        String text = ""; // what is in the box. Android gives it only when the user saves
        String domain;
        boolean exact; // the app or website itself says what this box is for
        boolean focused;
    }

    String packageName;
    String domain = "";
    String scheme = "";
    private final AutofillId[] ids = new AutofillId[FIELDS.length];
    // For saving. A sign-up form has a new password, which is never filled in.
    AutofillId saveName, savePassword;
    String typedName = "", typedPassword = "";

    private LoginForm() {}

    /** @return null when there is nothing to fill in */
    static LoginForm read(Context context, AssistStructure screen) {
        if (screen == null || screen.getActivityComponent() == null) return null;
        String pkg = screen.getActivityComponent().getPackageName();
        if (pkg == null || pkg.equals(context.getPackageName())) return null;
        // Android's own screens, signed with the key of the phone's system. Settings asks for the phone's PIN there.
        if (context.getPackageManager().checkSignatures("android", pkg) == PackageManager.SIGNATURE_MATCH) return null;
        LoginForm form = new LoginForm();
        form.packageName = pkg;

        List<Box> boxes = new ArrayList<>();
        String[] schemes = { "" };
        for (int i = 0; i < screen.getWindowNodeCount(); i++) collect(screen.getWindowNodeAt(i).getRootViewNode(), "", boxes, schemes);

        // A page can hold frames of other websites. Only boxes of the website the user is in are filled.
        Box focus = null;
        for (Box box : boxes) if (box.focused) focus = box;
        String site = focus == null ? (boxes.isEmpty() ? "" : boxes.get(0).domain) : focus.domain;
        Box before = null, name = null, secret = null;
        for (Box box : boxes) {
            if (!box.domain.equals(site)) continue;
            if (PASSWORD.equals(box.kind) || NEW_PASSWORD.equals(box.kind)) {
                if (name == null) name = before; // the box above a password is the user name, whatever it is called
                // "Old password, new password": the new one is the one to save.
                if (secret == null || NEW_PASSWORD.equals(box.kind) && !NEW_PASSWORD.equals(secret.kind)) secret = box;
            } else if (USERNAME.equals(box.kind) && (name == null || !USERNAME.equals(name.kind))) name = box;
            if (NEW_PASSWORD.equals(box.kind)) continue;
            if (PASSWORD.equals(box.kind) && form.ids[1] == null) {
                form.ids[1] = box.id;
                // The box above a password is the user name, whatever it is called.
                if (form.ids[0] == null && before != null) form.ids[0] = before.id;
            } else if (USERNAME.equals(box.kind) && form.ids[0] == null) form.ids[0] = box.id;
            else if (CODE.equals(box.kind) && form.ids[2] == null) form.ids[2] = box.id;
            if (box.kind == null) before = box;
        }
        // "Email" alone can be a newsletter box. Without a password it counts only when the page says so exactly.
        if (form.ids[1] == null && form.ids[0] != null) {
            boolean exact = false;
            for (Box box : boxes) if (box.exact && form.ids[0].equals(box.id)) exact = true;
            if (!exact) form.ids[0] = null;
        }
        if (secret != null) {
            form.savePassword = secret.id;
            form.typedPassword = secret.text;
        }
        if (name != null) {
            form.saveName = name.id;
            form.typedName = name.text;
        }
        if (!form.canFill() && form.savePassword == null) return null;

        if (!site.isEmpty() && isTrustedBrowser(context, form.packageName)) {
            form.domain = site;
            form.scheme = schemes[0];
        }
        return form;
    }

    boolean canFill() {
        return ids[0] != null || ids[1] != null || ids[2] != null;
    }

    private static void collect(ViewNode node, String domain, List<Box> boxes, String[] scheme) {
        if (node.getVisibility() != View.VISIBLE) return;
        if (node.getWebDomain() != null && !node.getWebDomain().isEmpty()) domain = node.getWebDomain();
        if (Build.VERSION.SDK_INT >= 28 && node.getWebScheme() != null) {
            // One part of the page without https is enough for the warning.
            if (scheme[0].isEmpty() || "http".equals(node.getWebScheme())) scheme[0] = node.getWebScheme();
        }
        if (node.getAutofillId() != null && node.getAutofillType() == View.AUTOFILL_TYPE_TEXT && node.isEnabled()) {
            Box box = new Box();
            box.id = node.getAutofillId();
            box.domain = domain;
            box.focused = node.isFocused();
            AutofillValue value = node.getAutofillValue();
            if (value != null && value.isText()) box.text = value.getTextValue().toString();
            if (judge(node, box)) boxes.add(box);
        }
        for (int i = 0; i < node.getChildCount(); i++) collect(node.getChildAt(i), domain, boxes, scheme);
    }

    /** Fills in box.kind. False: not a box for a login, such as a search box. */
    private static boolean judge(ViewNode node, Box box) {
        String hints = node.getAutofillHints() == null ? "" : lower(String.join(" ", node.getAutofillHints()));
        String type = "", words = lower(node.getIdEntry() + " " + node.getHint());
        ViewStructure.HtmlInfo html = node.getHtmlInfo();
        if (html != null && html.getAttributes() != null) {
            for (Pair<String, String> attribute : html.getAttributes()) {
                if ("autocomplete".equals(attribute.first)) hints += " " + lower(attribute.second);
                else if ("type".equals(attribute.first)) type = lower(attribute.second);
                else if (Arrays.asList("name", "id", "label", "placeholder").contains(attribute.first)) words += " " + lower(attribute.second);
            }
        }
        // Android adds this one itself, from the type of the box. It is a guess, not what the app says.
        hints = hints.replace("passwordauto", "");
        if (type.equals("search")) return false;
        if (hints.contains("new-password") || hints.contains("newpassword")) {
            box.kind = NEW_PASSWORD;
            return true;
        }

        int input = node.getInputType();
        int kind = input & InputType.TYPE_MASK_CLASS, variation = input & InputType.TYPE_MASK_VARIATION;
        boolean masked = type.equals("password") ||
            (kind == InputType.TYPE_CLASS_TEXT && (variation == InputType.TYPE_TEXT_VARIATION_PASSWORD || variation == InputType.TYPE_TEXT_VARIATION_WEB_PASSWORD)) ||
            (kind == InputType.TYPE_CLASS_NUMBER && variation == InputType.TYPE_NUMBER_VARIATION_PASSWORD);
        // Apps also use this type on user name boxes, to switch off spelling help. So it is asked last.
        boolean readable = kind == InputType.TYPE_CLASS_TEXT && variation == InputType.TYPE_TEXT_VARIATION_VISIBLE_PASSWORD;

        if (CODE_WORDS.matcher(hints).find()) box.kind = CODE;
        else if (hints.contains("password") || masked) box.kind = PASSWORD;
        else if (NAME_HINTS.matcher(hints).find()) {
            box.kind = USERNAME;
            box.exact = true;
        } else if (CODE_WORDS.matcher(words).find()) box.kind = CODE;
        else if (PASSWORD_WORDS.matcher(words).find()) box.kind = PASSWORD;
        else if (NAME_WORDS.matcher(words).find() || type.equals("email")) box.kind = USERNAME;
        else if (readable) box.kind = PASSWORD;
        return true;
    }

    private static String lower(String text) {
        return text == null ? "" : text.toLowerCase(Locale.ROOT);
    }

    /** The name alone proves nothing when the real browser is not installed, so it must also come from the system or a store. */
    private static boolean isTrustedBrowser(Context context, String name) {
        if (!BROWSERS.contains(name)) return false;
        PackageManager packages = context.getPackageManager();
        try {
            int system = ApplicationInfo.FLAG_SYSTEM | ApplicationInfo.FLAG_UPDATED_SYSTEM_APP;
            if ((packages.getApplicationInfo(name, 0).flags & system) != 0) return true;
            String installer = Build.VERSION.SDK_INT >= 30
                ? packages.getInstallSourceInfo(name).getInstallingPackageName()
                : packages.getInstallerPackageName(name);
            return installer != null && STORES.contains(installer);
        } catch (PackageManager.NameNotFoundException e) {
            return false;
        }
    }

    /* ---------- the trip through AutofillActivity ---------- */

    void write(Intent intent) {
        intent.putExtra(PACKAGE, packageName).putExtra(DOMAIN, domain).putExtra(SCHEME, scheme);
        for (int i = 0; i < FIELDS.length; i++) if (ids[i] != null) intent.putExtra("okey." + FIELDS[i], ids[i]);
    }

    /** @return null when the intent was not made by write() */
    static LoginForm from(Intent intent) {
        if (intent == null || intent.getStringExtra(PACKAGE) == null) return null;
        LoginForm form = new LoginForm();
        form.packageName = intent.getStringExtra(PACKAGE);
        form.domain = intent.getStringExtra(DOMAIN);
        form.scheme = intent.getStringExtra(SCHEME);
        for (int i = 0; i < FIELDS.length; i++) form.ids[i] = intent.getParcelableExtra("okey." + FIELDS[i]);
        return form;
    }

    interface EachField {
        void field(String name, AutofillId id);
    }

    void each(EachField work) {
        for (int i = 0; i < FIELDS.length; i++) if (ids[i] != null) work.field(FIELDS[i], ids[i]);
    }

    /** What the page needs to know to choose the logins to offer. */
    JSObject describe(Context context) {
        JSArray fields = new JSArray();
        each((name, id) -> fields.put(name));
        PackageManager packages = context.getPackageManager();
        String appName = packageName, cert = "";
        try {
            appName = String.valueOf(packages.getApplicationLabel(packages.getApplicationInfo(packageName, 0)));
            cert = signedBy(packages, packageName);
        } catch (Exception e) {
            // The page then treats it as an app it has never seen.
        }
        return new JSObject().put("appName", appName).put("packageName", packageName).put("cert", cert)
            .put("domain", domain).put("scheme", scheme).put("fields", fields);
    }

    /** SHA-256 of the key an app is signed with. Another app can copy a name, but not this. */
    @SuppressWarnings("deprecation")
    private static String signedBy(PackageManager packages, String name) throws Exception {
        Signature[] signers;
        if (Build.VERSION.SDK_INT >= 28) {
            PackageInfo info = packages.getPackageInfo(name, PackageManager.GET_SIGNING_CERTIFICATES);
            if (info.signingInfo == null) return "";
            signers = info.signingInfo.getApkContentsSigners();
        } else {
            signers = packages.getPackageInfo(name, PackageManager.GET_SIGNATURES).signatures;
        }
        StringBuilder hex = new StringBuilder();
        for (Signature signer : signers) {
            for (byte b : MessageDigest.getInstance("SHA-256").digest(signer.toByteArray())) hex.append(String.format(Locale.ROOT, "%02x", b));
        }
        return hex.toString();
    }
}
