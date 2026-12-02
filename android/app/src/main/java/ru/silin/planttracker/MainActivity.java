package ru.silin.planttracker;

import android.graphics.Color;
import android.os.Bundle;
import android.util.Log;
import android.view.Gravity;
import android.view.ViewGroup;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;
import android.widget.FrameLayout;

import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;

import com.getcapacitor.BridgeActivity;
import com.yandex.mobile.ads.banner.BannerAdEventListener;
import com.yandex.mobile.ads.banner.BannerAdSize;
import com.yandex.mobile.ads.banner.BannerAdView;
import com.yandex.mobile.ads.common.AdError;
import com.yandex.mobile.ads.common.AdRequest;
import com.yandex.mobile.ads.common.AdRequestConfiguration;
import com.yandex.mobile.ads.common.AdRequestError;
import com.yandex.mobile.ads.common.ImpressionData;
import com.yandex.mobile.ads.common.InitializationListener;
import com.yandex.mobile.ads.common.MobileAds;
import com.yandex.mobile.ads.rewarded.Reward;
import com.yandex.mobile.ads.rewarded.RewardedAd;
import com.yandex.mobile.ads.rewarded.RewardedAdEventListener;
import com.yandex.mobile.ads.rewarded.RewardedAdLoadListener;
import com.yandex.mobile.ads.rewarded.RewardedAdLoader;

import org.json.JSONObject;

public class MainActivity extends BridgeActivity {

    private static final String TAG = "PlantTrackerAds";
    private static final String BANNER_AD_UNIT_ID = "R-M-20560851-1";
    private static final String REWARDED_AD_UNIT_ID = "R-M-20560851-2";

    private BannerAdView bannerAdView;
    private RewardedAdLoader rewardedAdLoader;
    private RewardedAd rewardedAd;
    private boolean rewardedLoading = false;
    private boolean rewardedShowing = false;
    private boolean rewardedShowPending = false;
    private boolean rewardedEarned = false;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        WebView webView = getBridge() != null ? getBridge().getWebView() : null;
        if (webView != null) {
            webView.addJavascriptInterface(new YandexAdsBridge(), "YandexAdsBridge");
        }

        MobileAds.initialize(
                this,
                new InitializationListener() {
                    @Override
                    public void onInitializationCompleted() {
                        runOnUiThread(
                                () -> {
                                    setupBanner();
                                    ensureRewardedLoaded();
                                });
                    }
                });
    }

    private void setupBanner() {
        if (bannerAdView != null || isFinishing()) {
            return;
        }

        ViewGroup content = findViewById(android.R.id.content);
        if (content == null) {
            return;
        }

        FrameLayout bannerContainer = new FrameLayout(this);
        bannerContainer.setBackgroundColor(Color.WHITE);
        bannerContainer.setElevation(dp(8));

        ViewCompat.setOnApplyWindowInsetsListener(
                bannerContainer,
                (view, insets) -> {
                    Insets systemBars =
                            insets.getInsets(WindowInsetsCompat.Type.systemBars());
                    view.setPadding(0, 0, 0, systemBars.bottom);
                    return insets;
                });

        bannerAdView = new BannerAdView(this);
        bannerAdView.setAdUnitId(BANNER_AD_UNIT_ID);
        bannerAdView.setAdSize(
                BannerAdSize.stickySize(
                        this, getResources().getConfiguration().screenWidthDp));
        bannerAdView.setBannerAdEventListener(
                new BannerAdEventListener() {
                    @Override
                    public void onAdLoaded() {
                        Log.d(TAG, "Banner loaded");
                    }

                    @Override
                    public void onAdFailedToLoad(AdRequestError error) {
                        Log.w(TAG, "Banner failed: " + error.getDescription());
                    }

                    @Override
                    public void onAdClicked() {}

                    @Override
                    public void onLeftApplication() {}

                    @Override
                    public void onReturnedToApplication() {}

                    @Override
                    public void onImpression(ImpressionData impressionData) {}
                });

        bannerContainer.addView(
                bannerAdView,
                new FrameLayout.LayoutParams(
                        ViewGroup.LayoutParams.MATCH_PARENT,
                        ViewGroup.LayoutParams.WRAP_CONTENT));

        FrameLayout.LayoutParams containerParams =
                new FrameLayout.LayoutParams(
                        ViewGroup.LayoutParams.MATCH_PARENT,
                        ViewGroup.LayoutParams.WRAP_CONTENT,
                        Gravity.BOTTOM);
        content.addView(bannerContainer, containerParams);
        ViewCompat.requestApplyInsets(bannerContainer);

        bannerAdView.loadAd(new AdRequest.Builder().build());
    }

    private void ensureRewardedLoaded() {
        if (rewardedAd != null || rewardedLoading) {
            return;
        }
        loadRewardedAd();
    }

    private void loadRewardedAd() {
        if (rewardedAdLoader == null) {
            rewardedAdLoader = new RewardedAdLoader(this);
        }

        rewardedLoading = true;
        rewardedAdLoader.setAdLoadListener(
                new RewardedAdLoadListener() {
                    @Override
                    public void onAdLoaded(RewardedAd ad) {
                        rewardedAd = ad;
                        rewardedLoading = false;
                        if (rewardedShowPending) {
                            rewardedShowPending = false;
                            showLoadedRewardedAd();
                        }
                    }

                    @Override
                    public void onAdFailedToLoad(AdRequestError error) {
                        rewardedLoading = false;
                        Log.w(
                                TAG,
                                "Rewarded ad failed to load: " + error.getDescription());
                        if (rewardedShowPending) {
                            rewardedShowPending = false;
                            sendRewardedFailed(
                                    "load_failed: " + error.getDescription());
                        }
                    }
                });

        rewardedAdLoader.loadAd(
                new AdRequestConfiguration.Builder(REWARDED_AD_UNIT_ID).build());
    }

    private void showLoadedRewardedAd() {
        RewardedAd ad = rewardedAd;
        if (ad == null || rewardedShowing) {
            return;
        }

        rewardedAd = null;
        rewardedShowing = true;
        rewardedEarned = false;

        ad.setAdEventListener(
                new RewardedAdEventListener() {
                    @Override
                    public void onAdShown() {}

                    @Override
                    public void onAdFailedToShow(AdError adError) {
                        rewardedShowing = false;
                        sendRewardedFailed(
                                "show_failed: " + adError.getDescription());
                        ensureRewardedLoaded();
                    }

                    @Override
                    public void onAdDismissed() {
                        rewardedShowing = false;
                        if (!rewardedEarned) {
                            sendRewardedFailed("closed");
                        }
                        ensureRewardedLoaded();
                    }

                    @Override
                    public void onAdClicked() {}

                    @Override
                    public void onAdImpression(ImpressionData impressionData) {}

                    @Override
                    public void onRewarded(Reward reward) {
                        if (!rewardedEarned) {
                            rewardedEarned = true;
                            sendRewardedSuccess();
                        }
                    }
                });

        ad.show(this);
    }

    private void sendRewardedSuccess() {
        evaluateJavascript(
                "window.onYandexRewardedSuccess && window.onYandexRewardedSuccess();");
    }

    private void sendRewardedFailed(String reason) {
        String message = reason == null ? "unknown" : reason;
        evaluateJavascript(
                "window.onYandexRewardedFailed && window.onYandexRewardedFailed("
                        + JSONObject.quote(message)
                        + ");");
    }

    private void evaluateJavascript(String script) {
        runOnUiThread(
                () -> {
                    WebView webView =
                            getBridge() != null ? getBridge().getWebView() : null;
                    if (webView != null) {
                        webView.evaluateJavascript(script, null);
                    }
                });
    }

    private int dp(int value) {
        return Math.round(
                value * getResources().getDisplayMetrics().density);
    }

    @Override
    protected void onDestroy() {
        if (bannerAdView != null) {
            bannerAdView.destroy();
            bannerAdView = null;
        }
        super.onDestroy();
    }

    public class YandexAdsBridge {

        @JavascriptInterface
        public void showRewardedAd() {
            runOnUiThread(
                    () -> {
                        if (rewardedShowing) {
                            sendRewardedFailed("busy");
                            return;
                        }

                        rewardedShowPending = true;
                        if (rewardedAd != null) {
                            rewardedShowPending = false;
                            showLoadedRewardedAd();
                        } else {
                            ensureRewardedLoaded();
                        }
                    });
        }
    }
}
