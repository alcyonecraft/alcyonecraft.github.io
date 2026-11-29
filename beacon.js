(function () {
  if (location.protocol !== "https:") return;
  try {
    fetch("https://alcyone-traffic-dashboard.cyibin06.workers.dev/api/hit", {
      method: "POST",
      mode: "cors",
      keepalive: true,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ path: location.pathname || "/" })
    }).catch(function () {});
  } catch (_) {}
})();
