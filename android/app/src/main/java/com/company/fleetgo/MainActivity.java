package com.company.fleetgo;

import android.os.Bundle;
import android.webkit.WebView;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    /**
     * ขนาดตัวอักษรสูงสุดที่ยอมให้ขยายตามการตั้งค่าเครื่อง (1.15 = 115%)
     * ผู้ใช้ที่ตั้งฟอนต์ใหญ่ยังได้ตัวอักษรใหญ่ขึ้น แต่ไม่ใหญ่จนปุ่ม/ข้อความล้นจอ
     */
    private static final float MAX_FONT_SCALE = 1.15f;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        applyTextZoom();
    }

    @Override
    public void onResume() {
        super.onResume();
        // ผู้ใช้อาจเปลี่ยนขนาดฟอนต์ในตั้งค่าเครื่องระหว่างที่แอปอยู่เบื้องหลัง
        applyTextZoom();
    }

    private void applyTextZoom() {
        if (getBridge() == null) return;
        WebView webView = getBridge().getWebView();
        if (webView == null) return;
        float scale = getResources().getConfiguration().fontScale;
        webView.getSettings().setTextZoom(Math.round(Math.min(scale, MAX_FONT_SCALE) * 100));
    }
}
