(function () {
  if (location.protocol !== "https:") return;

  var ENDPOINT = "https://alcyone-traffic-dashboard.cyibin06.workers.dev/api/hit";

  function sendBeacon(payload) {
    try {
      fetch(ENDPOINT, {
        method: "POST",
        mode: "cors",
        keepalive: true,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
      }).catch(function () {});
    } catch (_) {}
  }

  function cleanSlug(raw, maxLen) {
    return String(raw || "")
      .toLowerCase()
      .replace(/[^a-z0-9._-]/g, "")
      .slice(0, maxLen || 32);
  }

  var refHost = "";
  try {
    if (document.referrer) {
      var refUrl = new URL(document.referrer);
      if (refUrl.hostname && refUrl.hostname.toLowerCase() !== location.hostname.toLowerCase()) {
        refHost = refUrl.hostname.toLowerCase().slice(0, 64);
      }
    }
  } catch (_) {}

  var utmSource = "";
  try {
    var params = new URLSearchParams(location.search);
    utmSource = cleanSlug(params.get("utm_source"), 32);
  } catch (_) {}

  sendBeacon({
    event: "pv",
    path: location.pathname || "/",
    ref_host: refHost,
    utm_source: utmSource
  });

  document.addEventListener("click", function (ev) {
    try {
      var el = ev.target && ev.target.closest ? ev.target.closest("a[href]") : null;
      if (!el) return;
      var href = el.getAttribute("href") || "";
      if (!href || href.indexOf("#") === 0) return;
      var dest = new URL(href, location.href);
      if (dest.protocol !== "https:") return;
      var host = dest.hostname.toLowerCase();
      if (host === location.hostname.toLowerCase()) return;

      var target = "";
      var label = "";
      var parts = dest.pathname.split("/").filter(Boolean);

      if (host === "gumroad.com" || host.slice(-12) === ".gumroad.com") {
        target = "gumroad";
        var idx = parts.indexOf("l");
        if (idx >= 0 && parts[idx + 1]) {
          label = cleanSlug(parts[idx + 1], 40);
        } else {
          var filtered = parts.filter(function (p) { return p.toUpperCase() !== "LAUNCH20"; });
          label = cleanSlug(filtered.length ? filtered[filtered.length - 1] : "store", 40) || "store";
        }
      } else if (host === "pypi.org") {
        target = "pypi";
        var pIdx = parts.indexOf("project");
        label = cleanSlug(pIdx >= 0 && parts[pIdx + 1] ? parts[pIdx + 1] : "pypi", 40) || "pypi";
      } else if (host === "github.com") {
        target = "github";
        label = cleanSlug(parts.length >= 2 ? parts[1] : (parts[0] || "alcyonecraft"), 40) || "alcyonecraft";
      } else if (host === "colab.research.google.com") {
        target = "colab";
        label = "notebook";
      } else if (host === "doi.org" || host === "zenodo.org") {
        target = "zenodo";
        label = "doi";
      } else if (
        host === "bsky.app" ||
        host === "mastodon.social" ||
        host === "youtube.com" ||
        host === "www.youtube.com" ||
        host === "youtu.be" ||
        host === "dev.to" ||
        host === "alcyonecraft.hashnode.dev"
      ) {
        target = "social";
        label = cleanSlug(host, 40);
      }

      if (target) {
        sendBeacon({
          event: "click",
          target: target,
          label: label,
          path: location.pathname || "/"
        });
      }
    } catch (_) {}
  });
})();
