package com.example.login;

import android.app.Activity;
import android.os.Bundle;
import android.text.InputType;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;

/** Two boxes with no autofill hints, like many real apps. The password is readable, so a test can check it. */
public class LoginActivity extends Activity {

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        LinearLayout screen = new LinearLayout(this);
        screen.setOrientation(LinearLayout.VERTICAL);
        screen.setPadding(40, 400, 40, 40);
        // "odd": a user name box that has the type of a readable password box, only to switch off spelling help.
        if (getIntent().getBooleanExtra("odd", false)) screen.addView(box("User name", InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_VISIBLE_PASSWORD));
        else screen.addView(box("Customer number", InputType.TYPE_CLASS_TEXT));
        screen.addView(box("Password", InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_VISIBLE_PASSWORD));
        Button go = new Button(this);
        go.setText("Sign in");
        go.setOnClickListener((v) -> finish()); // the login screen is gone after a sign-in
        screen.addView(go);
        setContentView(screen);
    }

    private EditText box(String hint, int type) {
        EditText box = new EditText(this);
        box.setHint(hint);
        box.setInputType(type);
        return box;
    }
}
