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
import { WebView, WebViewNavigation } from "react-native-webview";
import { useFocusEffect } from "expo-router";
import { Feather } from "@expo/vector-icons";

const MARKETPLACE_URL = "https://www.facebook.com/marketplace";

const ANDROID_USER_AGENT =
  "Mozilla/5.0 (Linux; Android 12; Pixel 6) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/112.0.0.0 Mobile Safari/537.36";


// Hides Facebook chrome around the Marketplace content for a distraction-free
// experience. Three layers:
//
// 1) hideNavChildren() — hides the Facebook icon-nav row inside the tablist
//    (confirmed from Task #8 probe: div[role="tablist"].m contains both the
//    nav row and the "Marketplace" header as children; we hide non-Marketplace
//    children only).
//
// 2) hideOverlays() — hides any position:fixed / position:sticky element that
//    isn't part of the Marketplace UI. Facebook's "Install the app", "Open in
//    app", "Continue in app" interstitials and bottom-nav bar are all rendered
//    as fixed/sticky overlays. The KEEP_TEXTS allowlist preserves any overlay
//    that's part of Marketplace itself (search, filters, message composer).
//
// 3) hideChromeByText() — hides containers whose text matches known Facebook
//    chrome strings (install/login nags, "See more on Facebook", etc.) but
//    only when the container is small (≤6 children) so we never hit a feed
//    item or section that incidentally contains the keyword.
//
// Re-entrancy guard (_busy) prevents the MutationObserver from looping when
// our own style/display changes trigger further mutations.
const HIDE_NAV_JS = `
(function() {
  var _busy = false;
  var _scheduled = false;

  // Texts (lowercase) that signal Marketplace UI we MUST keep. Used as a
  // safety net so that any element containing one of these tokens is left
  // alone even if other heuristics would hide it.
  var KEEP_RX = /marketplace|inbox|categor|vehicle|deliver|search|message|send|save|share|filter|sort|location|price|condition|listing|buy ?now|negotiat|seller|composer|reply|attach|photo|description|details/;

  // Texts (lowercase) that are strong signals of Facebook chrome to remove
  // (install nags, "open in app" interstitials, login walls).
  var KILL_RX = /install (the )?(facebook )?app|open in (the )?app|continue in (the )?app|try the facebook app|get the facebook app|see more on facebook|use the facebook app|create new account|log in to facebook|sign up for facebook|join facebook|download (the )?app/;

  function lc(el) { return (el.textContent || '').replace(/\\s+/g, ' ').toLowerCase(); }

  // Layer 1: Hide non-Marketplace children of the top tablist.
  // (Confirmed by Task #8 probe: tablist contains nav row + Marketplace header.)
  function hideNavChildren() {
    var tl = document.querySelector('div[role="tablist"].m');
    if (!tl) return;
    var tlRect = tl.getBoundingClientRect();
    if (tlRect.top > 60) return;
    for (var i = 0; i < tl.children.length; i++) {
      var child = tl.children[i];
      if (child.style.display === 'none') continue;
      var txt = lc(child);
      if (txt.indexOf('marketplace') !== -1) continue;
      var cRect = child.getBoundingClientRect();
      if (cRect.top - tlRect.top > 50) continue;
      child.style.setProperty('display', 'none', 'important');
    }
  }

  // Layer 2: Hide fixed/sticky elements anchored to the BOTTOM of the
  // viewport (Facebook bottom nav, install banners, "open in app" bars).
  // Narrow to edge-anchored to avoid hiding Marketplace's own sticky filter
  // bar (which sits at the top of the scroller, not the viewport edge).
  function hideEdgeOverlays() {
    var vh = window.innerHeight;
    var all = document.body ? document.body.querySelectorAll('*') : [];
    for (var i = 0; i < all.length; i++) {
      var el = all[i];
      if (el.style.display === 'none') continue;
      var cs = window.getComputedStyle(el);
      if (cs.position !== 'fixed') continue; // sticky left alone — used by MP
      var r = el.getBoundingClientRect();
      if (r.width < 50 || r.height < 20) continue;
      // Only target overlays anchored to the bottom of the viewport (within
      // 8px) — that's where FB chrome lives. Marketplace modals / dialogs
      // either fill the screen or float, neither of which qualifies.
      var atBottom = Math.abs((r.top + r.height) - vh) <= 8;
      if (!atBottom) continue;
      var txt = lc(el).slice(0, 400);
      if (KEEP_RX.test(txt)) continue;
      el.style.setProperty('display', 'none', 'important');
    }
  }

  // Layer 3: Hide small containers whose text matches a kill pattern (install
  // nags, login walls). Limited walk-up (depth ≤2) so we don't climb into a
  // larger section that incidentally contains Marketplace content.
  function hideChromeByText() {
    var all = document.body ? document.body.querySelectorAll('div, section, aside') : [];
    for (var i = 0; i < all.length; i++) {
      var el = all[i];
      if (el.style.display === 'none') continue;
      if (el.children.length > 6) continue;
      var txt = lc(el);
      if (txt.length > 300) continue;
      if (!KILL_RX.test(txt)) continue;
      if (KEEP_RX.test(txt)) continue;
      var r = el.getBoundingClientRect();
      if (r.width < 50 || r.height < 20) continue;
      // Walk up at most 2 levels, only while parent stays small AND its text
      // still matches kill pattern AND no Marketplace text appears.
      var target = el;
      var p = el.parentElement;
      var depth = 0;
      while (p && p !== document.body && depth < 2 && p.children.length <= 4) {
        var ptxt = lc(p);
        if (ptxt.length > 300) break;
        if (!KILL_RX.test(ptxt)) break;
        if (KEEP_RX.test(ptxt)) break;
        target = p;
        p = p.parentElement;
        depth++;
      }
      target.style.setProperty('display', 'none', 'important');
    }
  }

  function runAll() {
    if (_busy) return;
    _busy = true;
    try {
      hideNavChildren();
      hideEdgeOverlays();
      hideChromeByText();
    } finally { _busy = false; }
  }

  // Debounce: coalesce mutation bursts into a single rAF tick to avoid
  // running the full-document scans on every DOM change.
  function scheduleRun() {
    if (_scheduled) return;
    _scheduled = true;
    var ric = window.requestAnimationFrame || function(cb) { return setTimeout(cb, 16); };
    ric(function() {
      _scheduled = false;
      runAll();
    });
  }

  runAll();
  var observer = new MutationObserver(scheduleRun);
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
        injectedJavaScript={HIDE_NAV_JS}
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
