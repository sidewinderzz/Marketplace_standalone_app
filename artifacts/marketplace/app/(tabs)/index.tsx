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
// Fires at 5 s (WebBloks finishes rendering after ~3-4 s on real devices).
// Reports: all fixed/sticky elements + what's inside .m.fixed-container.top.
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
    out._top = cs.top;
    out._zIndex = cs.zIndex;
    var r = el.getBoundingClientRect();
    out._rect = { top: r.top, height: r.height, width: r.width };
    out._childCount = el.children.length;
    out._interactiveChildren = el.querySelectorAll('a,button,[role="button"]').length;
    out._textSnippet = (el.textContent || '').trim().slice(0, 120);
    return out;
  }

  function probe() {
    var report = { fixedSticky: [], topContainerChildren: [], bodyChildCount: 0 };

    // All fixed/sticky elements
    var all = document.querySelectorAll('*');
    for (var i = 0; i < all.length; i++) {
      var el = all[i];
      var cs = window.getComputedStyle(el);
      if (cs.position === 'fixed' || cs.position === 'sticky') {
        report.fixedSticky.push(getAttrs(el));
      }
    }

    // Specifically inspect children of the top fixed-container
    var topContainer = document.querySelector('.m.fixed-container.top, [data-comp-id="30000"]');
    if (topContainer) {
      report.topContainerInfo = getAttrs(topContainer);
      for (var j = 0; j < topContainer.children.length; j++) {
        report.topContainerChildren.push(getAttrs(topContainer.children[j]));
      }
    }

    report.bodyChildCount = document.body ? document.body.children.length : -1;
    window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'DOM_PROBE', report: report }));
  }

  // 5 s — WebBloks framework finishes injecting nav after ~3–4 s
  setTimeout(probe, 5000);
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

  // Structural fallback: find fixed/sticky bars near top with multiple
  // interactive children. Skips height check — WebBloks containers report
  // height:0 even when populated. Only hides elements not already hidden
  // to avoid triggering another mutation round.
  function findAndHideNavByStructure() {
    var candidates = document.querySelectorAll('div, header, nav');
    for (var i = 0; i < candidates.length; i++) {
      var el = candidates[i];
      if (el.style.display === 'none') continue; // already hidden, skip
      var cs = window.getComputedStyle(el);
      if (cs.position !== 'fixed' && cs.position !== 'sticky') continue;
      var top = parseInt(cs.top, 10);
      if (isNaN(top) || top > 10) continue;
      var links = el.querySelectorAll('a, button, [role="button"]');
      if (links.length < 3) continue;
      if ((el.textContent || '').indexOf('Marketplace') !== -1) continue;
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
