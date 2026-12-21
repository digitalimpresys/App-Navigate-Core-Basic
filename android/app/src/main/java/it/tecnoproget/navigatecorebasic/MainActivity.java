package it.tecnoproget.navigatecorebasic;

import android.os.Bundle;
import android.view.WindowManager;
import androidx.activity.EdgeToEdge;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(NodeLinkPlugin.class);
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
        // In navigazione lo schermo resta acceso.
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
    }
}
