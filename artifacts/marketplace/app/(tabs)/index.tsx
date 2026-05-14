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


// Hides Facebook chrome around the Marketplace content. Three layers:
//
// 1) hideNavChildren() — hides the Facebook icon-nav row inside the tablist
//    (confirmed from Task #8 probe: div[role="tablist"].m contains both the
//    nav row and the "Marketplace" header as children; we hide non-Marketplace
//    children only).
//
// 2) hideChromeByText() — hides small containers whose visible text matches
//    a tightly-scoped kill regex (install nags, "open in app" interstitials,
//    "see more on facebook" prompts, login/signup walls). The container must
//    be small (≤6 children, ≤300 chars), the regex must match, and a KEEP_RX
//    allowlist of Marketplace tokens vetoes the hide. Walks up at most 2
//    ancestors so a banner is removed in full but never climbs into a section
//    that contains real Marketplace content.
//
// 3) hideSponsoredListings() — finds leaf-text elements containing "Sponsored"
//    (case-insensitive), walks up to the nearest clickable card ancestor (an
//    anchor, role="link"/button, or a WebBloks card container) and hides it.
//    Walk-up bounded to depth 8 so we never climb to a feed section. Only
//    matches "Sponsored" (not "Suggested") to avoid hiding legitimate
//    "Suggested searches" or related-listing sections.
//
// Intentionally NOT hiding bottom-anchored fixed elements blindly — those
// surfaces include essential Marketplace CTAs (Send in messaging, Publish/
// Next in the Sell flow). If a Facebook bottom nav surfaces in practice,
// target it with a specific selector after observing its DOM.
//
// MutationObserver coalesces bursts via requestAnimationFrame to avoid running
// the full-document scan on every DOM change. Re-entrancy guard (_busy)
// prevents our own style changes from triggering nested runs.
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

  // Layer 2: Hide small containers whose text matches a kill pattern (install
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

  // Layer 3: Hide sponsored listing cards in the feed. Find leaf elements
  // whose ENTIRE trimmed text is exactly the "Sponsored" badge label, walk
  // up to the enclosing card boundary, then hide it — but only after a
  // KEEP_RX veto on the card's text so we never hide an organic listing
  // that happens to live near the word "sponsored".
  //
  // SPONSORED_LABEL_RX matches whole-string ad-badge label variants only.
  // Confirmed from screenshot: Facebook labels paid Marketplace listings
  // with the literal text "Ad" (small grey label under the brand name).
  // Also covers "Sponsored" / "Promoted" with optional separator dot for
  // historical/future format variants.
  var SPONSORED_LABEL_RX = /^(ad|sponsored|promoted)(\\s*[·•])?$|^[·•]\\s*(ad|sponsored|promoted)$/;

  function hideSponsoredListings() {
    var leaves = document.body ? document.body.querySelectorAll('span, div') : [];
    for (var i = 0; i < leaves.length; i++) {
      var el = leaves[i];
      if (el.children.length > 0) continue; // leaf only
      var t = (el.textContent || '').trim().toLowerCase();
      if (!SPONSORED_LABEL_RX.test(t)) continue;
      // Walk up to find the card boundary.
      var node = el.parentElement;
      var card = null;
      for (var d = 0; d < 8 && node && node !== document.body; d++) {
        if (node.tagName === 'A') { card = node; break; }
        var role = node.getAttribute && node.getAttribute('role');
        if (role === 'link' || role === 'button' || role === 'article') { card = node; break; }
        if (node.getAttribute && node.getAttribute('data-mcomponent')) {
          var r = node.getBoundingClientRect();
          if (r.width >= 120 && r.height >= 120) { card = node; break; }
        }
        node = node.parentElement;
      }
      if (!card) continue;
      if (card.style.display === 'none') continue;
      // KEEP_RX veto: if the candidate card text matches Marketplace UI
      // tokens (search/filter/composer/etc.), skip — this protects against
      // hiding a search-suggestion card or filter sheet that incidentally
      // contains a "Sponsored" badge somewhere inside it.
      var cardText = lc(card);
      if (KEEP_RX.test(cardText) && cardText.length > 50) continue;
      card.style.setProperty('display', 'none', 'important');
    }
  }

  function runAll() {
    if (_busy) return;
    _busy = true;
    try {
      hideNavChildren();
      hideChromeByText();
      hideSponsoredListings();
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

// TEMPORARY DEBUG PROBE — captures the DOM structure around sponsored markers
// so we can identify the stable selectors Facebook uses on your device.
// Posts findings via window.ReactNativeWebView.postMessage; the React Native
// onMessage handler logs them to the Expo console. Remove after analysis.
const SPONSORED_PROBE_JS = `
(function() {
  function post(tag, data) {
    try { window.ReactNativeWebView.postMessage(JSON.stringify({tag: tag, data: data})); } catch(e) {}
  }
  function describe(el) {
    if (!el) return null;
    var r = el.getBoundingClientRect();
    return {
      tag: el.tagName,
      role: el.getAttribute('role'),
      mc: el.getAttribute('data-mcomponent'),
      cid: el.getAttribute('data-comp-id'),
      dt: el.getAttribute('data-type'),
      cls: (el.getAttribute('class') || '').slice(0, 100),
      id: el.id || null,
      w: Math.round(r.width),
      h: Math.round(r.height),
      childN: el.children.length,
      txt: (el.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 80)
    };
  }
  function scan() {
    var hits = [];
    var seen = {};
    var all = document.body ? document.body.querySelectorAll('*') : [];
    var totalLeaves = 0;
    var leavesWithText = 0;
    var sponsoredAnywhere = 0;
    // Two passes: anything containing "sponsored" anywhere, and short labels.
    for (var i = 0; i < all.length; i++) {
      var el = all[i];
      var t = (el.textContent || '').replace(/\\s+/g, ' ').trim();
      if (!t) continue;
      var tl = t.toLowerCase();
      if (el.children.length === 0) {
        totalLeaves++;
        if (t) leavesWithText++;
      }
      // Match short ad-marker labels: "Ad", "Sponsored", "Promoted".
      // "Ad" requires exact whole-string match (case-insensitive) since it's
      // too short to safely substring-match.
      var isAdLabel = (tl === 'ad' || tl === 'ad ·' || tl === 'ad •' || tl === '· ad' || tl === '• ad');
      var isSponsored = tl.indexOf('sponsored') !== -1 || tl.indexOf('promoted') !== -1;
      if (!isAdLabel && !isSponsored) continue;
      if (!isAdLabel && t.length > 80) continue;
      if (isAdLabel && el.children.length > 0) continue; // "Ad" must be leaf
      sponsoredAnywhere++;
      var chain = [];
      var node = el;
      for (var d = 0; d < 10 && node; d++) {
        chain.push(describe(node));
        node = node.parentElement;
      }
      var key = tl.slice(0, 30) + '|' + (chain[1] && (chain[1].cid || chain[1].mc));
      if (seen[key]) continue;
      seen[key] = 1;
      hits.push({label: t, tag: el.tagName, leaf: el.children.length === 0, chain: chain});
    }
    post('SPONSORED', {
      url: location.href,
      stats: {totalEls: all.length, leaves: totalLeaves, leavesWithText: leavesWithText, sponsoredAnywhere: sponsoredAnywhere},
      n: hits.length,
      hits: hits.slice(0, 10)
    });
  }
  // Run after content loads; periodic + on-scroll so we catch ads loaded
  // after the initial render as the user scrolls into the feed.
  setTimeout(scan, 4000);
  setInterval(scan, 5000);
  var lastScrollScan = 0;
  window.addEventListener('scroll', function() {
    var now = Date.now();
    if (now - lastScrollScan < 1500) return;
    lastScrollScan = now;
    setTimeout(scan, 800);
  }, true);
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

  const handleMessage = (event: WebViewMessageEvent) => {
    // TEMPORARY: log probe data to Expo console for analysis.
    console.log("[PROBE]", event.nativeEvent.data);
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
        injectedJavaScript={HIDE_NAV_JS + SPONSORED_PROBE_JS}
        onMessage={handleMessage}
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
