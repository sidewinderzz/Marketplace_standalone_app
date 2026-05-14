import React, { useRef, useState, useCallback } from "react";
import {
  ActivityIndicator,
  BackHandler,
  Linking,
  Platform,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { WebView, WebViewNavigation, WebViewMessageEvent } from "react-native-webview";
import { useFocusEffect } from "expo-router";
import { Feather } from "@expo/vector-icons";

const MARKETPLACE_URL = "https://www.facebook.com/marketplace";

const ANDROID_USER_AGENT =
  "Mozilla/5.0 (Linux; Android 12; Pixel 6) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/112.0.0.0 Mobile Safari/537.36";

// ─── DEBUG PROBE ──────────────────────────────────────────────────────────────
// Waits for the loading screen to clear, then scans every element that is
// visually within the top 200px of the viewport (by getBoundingClientRect).
// This catches the nav bar regardless of its CSS positioning.
// Remove once selectors are confirmed.
const DEBUG_PROBE_JS = `
(function() {
  function getAttrs(el) {
    var out = { tag: el.tagName, id: el.id, className: el.className };
    for (var i = 0; i < el.attributes.length; i++) {
      var a = el.attributes[i];
      out[a.name] = a.value;
    }
    var cs = window.getComputedStyle(el);
    out._position = cs.position;
    out._display = cs.display;
    var r = el.getBoundingClientRect();
    out._rect = { top: Math.round(r.top), height: Math.round(r.height), width: Math.round(r.width) };
    out._interactiveChildren = el.querySelectorAll('a,button,[role="button"]').length;
    out._textSnippet = (el.textContent || '').replace(/\\s+/g,' ').trim().slice(0, 100);
    return out;
  }

  function probe() {
    var report = { topElements: [] };
    var all = document.querySelectorAll('div, header, nav, section');
    for (var i = 0; i < all.length; i++) {
      var el = all[i];
      var r = el.getBoundingClientRect();
      // Visible, sits in the top 200px, has meaningful height, and has interactive children
      if (r.top >= 0 && r.top < 200 && r.height > 10 && r.width > 100) {
        var info = getAttrs(el);
        if (info._interactiveChildren > 0) {
          report.topElements.push(info);
        }
      }
    }
    window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'DOM_PROBE', report: report }));
  }

  // Poll until the loading screen is gone, then fire
  function waitAndProbe() {
    var loadingScreen = document.querySelector('.loading-screen, .loading-overlay');
    var cs = loadingScreen ? window.getComputedStyle(loadingScreen) : null;
    var loadingVisible = loadingScreen && cs && cs.display !== 'none' && cs.visibility !== 'hidden' && cs.opacity !== '0';
    if (loadingVisible) {
      setTimeout(waitAndProbe, 1000);
    } else {
      // Give SPA a moment to finish rendering after loading screen clears
      setTimeout(probe, 1500);
    }
  }

  // Start polling after 4 s (loading screen is usually gone by then)
  setTimeout(waitAndProbe, 4000);
})();
true;
`;

// Hides Facebook's global nav bar.
// Facebook uses the WebBloks/WebLite framework — the nav lives inside
// div.m.fixed-container.top (data-comp-id="30000") and is injected ~3-4 s
// after initial load. The MutationObserver re-applies hiding on each DOM change.
// Re-entrancy guard (_busy) + skip-if-already-hidden prevents infinite loops.
const HIDE_NAV_JS = `
(function() {
  var SELECTOR_CSS =
    'div.m.fixed-container.top,' +
    '[data-comp-id="30000"],' +
    '[data-pagelet="MWHeader"],' +
    '[data-pagelet*="Header"],' +
    '[data-testid="royal_blue_bar"],' +
    'nav[aria-label="Facebook"],' +
    '[aria-label="Facebook"][role="navigation"],' +
    '[data-testid="fbm_nav_bar"]';
  var STYLE_CSS = SELECTOR_CSS + ' { display: none !important; }';
  var _busy = false;

  function injectStyle() {
    if (document.getElementById('__mp_hide_nav__')) return; // already present, never update
    var s = document.createElement('style');
    s.id = '__mp_hide_nav__';
    s.textContent = STYLE_CSS;
    (document.head || document.documentElement).appendChild(s);
  }

  // Structural fallback: scan elements that are visually in the top 120px
  // of the viewport. Works regardless of CSS position value — Facebook's
  // WebBloks nav is not fixed/sticky, it's just rendered at the top.
  function findAndHideNavByStructure() {
    var candidates = document.querySelectorAll('div, header, nav');
    for (var i = 0; i < candidates.length; i++) {
      var el = candidates[i];
      if (el.style.display === 'none') continue; // already hidden, skip
      var r = el.getBoundingClientRect();
      if (r.top < 0 || r.top > 120) continue;   // must be in top 120px
      if (r.height < 15 || r.width < 100) continue;
      var links = el.querySelectorAll('a, button, [role="button"]');
      if (links.length < 3) continue;
      var txt = (el.textContent || '').replace(/\s+/g, ' ');
      if (txt.indexOf('Marketplace') !== -1) continue;
      el.style.setProperty('display', 'none', 'important');
    }
  }

  function applyAll() {
    if (_busy) return;
    _busy = true;
    try {
      injectStyle();
      findAndHideNavByStructure();
    } finally {
      _busy = false;
    }
  }

  applyAll();

  var observer = new MutationObserver(function() { applyAll(); });
  observer.observe(document.documentElement, { childList: true, subtree: true });
})();
true;
`;

const ALLOWED_HOSTS = [
  "facebook.com",
  "www.facebook.com",
  "m.facebook.com",
  "web.facebook.com",
  "connect.facebook.net",
  "fbcdn.net",
  "fbsbx.com",
  "instagram.com",
  "www.instagram.com",
];

function isAllowedHost(url: string): boolean {
  try {
    const { hostname } = new URL(url);
    return ALLOWED_HOSTS.some(
      (allowed) => hostname === allowed || hostname.endsWith("." + allowed)
    );
  } catch {
    return true;
  }
}

export default function MarketplaceScreen() {
  const webViewRef = useRef<WebView>(null);
  const initialLoadDone = useRef(false);
  const [canGoBack, setCanGoBack] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [hasError, setHasError] = useState(false);
  const insets = useSafeAreaInsets();

  useFocusEffect(
    useCallback(() => {
      if (Platform.OS !== "android") return;
      const onBackPress = () => {
        if (canGoBack && webViewRef.current) {
          webViewRef.current.goBack();
          return true;
        }
        return false;
      };
      const subscription = BackHandler.addEventListener(
        "hardwareBackPress",
        onBackPress
      );
      return () => subscription.remove();
    }, [canGoBack])
  );

  const handleNavigationStateChange = (navState: WebViewNavigation) => {
    setCanGoBack(navState.canGoBack);
  };

  const handleShouldStartLoadWithRequest = (request: WebViewNavigation): boolean => {
    const { url } = request;
    if (!url || url === "about:blank") return true;
    if (isAllowedHost(url)) return true;
    Linking.openURL(url).catch(() => {});
    return false;
  };

  const handleMessage = (event: WebViewMessageEvent) => {
    try {
      const msg = JSON.parse(event.nativeEvent.data);
      if (msg.type === "DOM_PROBE") {
        console.log("[DOM_PROBE] fixed/sticky elements:");
        msg.report.fixedSticky.forEach((el: Record<string, unknown>, i: number) => {
          console.log(`  [${i}]`, JSON.stringify(el));
        });
        console.log("[DOM_PROBE] body top children:");
        msg.report.bodyTopChildren.forEach((el: Record<string, unknown>, i: number) => {
          console.log(`  [${i}]`, JSON.stringify(el));
        });
      }
    } catch {
      console.log("[WebView message]", event.nativeEvent.data);
    }
  };

  const handleReload = () => {
    initialLoadDone.current = false;
    setHasError(false);
    setIsLoading(true);
    webViewRef.current?.reload();
  };

  if (hasError) {
    return (
      <View style={[styles.errorContainer, { paddingTop: insets.top }]}>
        <Feather name="wifi-off" size={48} color="#8a8a8a" />
        <Text style={styles.errorTitle}>Can't connect</Text>
        <Text style={styles.errorText}>
          Check your internet connection and try again.
        </Text>
        <TouchableOpacity style={styles.retryButton} onPress={handleReload}>
          <Text style={styles.retryButtonText}>Try Again</Text>
        </TouchableOpacity>
      </View>
    );
  }

  return (
    <View style={[styles.container, { paddingTop: insets.top }]}>
      <WebView
        ref={webViewRef}
        source={{ uri: MARKETPLACE_URL }}
        style={styles.webview}
        userAgent={Platform.OS === "android" ? ANDROID_USER_AGENT : undefined}
        onNavigationStateChange={handleNavigationStateChange}
        onShouldStartLoadWithRequest={handleShouldStartLoadWithRequest}
        onMessage={handleMessage}
        onLoadStart={() => {
          if (!initialLoadDone.current) {
            setIsLoading(true);
          }
          setHasError(false);
        }}
        onLoadEnd={() => {
          initialLoadDone.current = true;
          setIsLoading(false);
        }}
        onError={() => {
          setIsLoading(false);
          setHasError(true);
        }}
        onHttpError={(syntheticEvent) => {
          const { nativeEvent } = syntheticEvent;
          if (nativeEvent.statusCode >= 500) {
            setIsLoading(false);
            setHasError(true);
          }
        }}
        javaScriptEnabled
        domStorageEnabled
        allowsBackForwardNavigationGestures
        sharedCookiesEnabled
        thirdPartyCookiesEnabled
        allowsInlineMediaPlayback
        mediaPlaybackRequiresUserAction={false}
        startInLoadingState={false}
        injectedJavaScriptBeforeContentLoaded={HIDE_NAV_JS}
        injectedJavaScript={HIDE_NAV_JS + "\n" + DEBUG_PROBE_JS}
      />
      {isLoading && (
        <View style={[styles.loadingOverlay, { paddingTop: insets.top }]}>
          <ActivityIndicator size="large" color="#1877F2" />
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: "#ffffff",
  },
  webview: {
    flex: 1,
  },
  loadingOverlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: "#ffffff",
    alignItems: "center",
    justifyContent: "center",
  },
  errorContainer: {
    flex: 1,
    backgroundColor: "#ffffff",
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 32,
    gap: 12,
  },
  errorTitle: {
    fontSize: 20,
    fontWeight: "700",
    color: "#0a0a0a",
    marginTop: 8,
  },
  errorText: {
    fontSize: 15,
    color: "#737373",
    textAlign: "center",
    lineHeight: 22,
  },
  retryButton: {
    marginTop: 12,
    backgroundColor: "#1877F2",
    paddingHorizontal: 28,
    paddingVertical: 12,
    borderRadius: 8,
  },
  retryButtonText: {
    color: "#ffffff",
    fontWeight: "600",
    fontSize: 15,
  },
});
