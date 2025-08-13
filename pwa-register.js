// public/pwa-register.js — FULL FILE
(function () {
  if (!("serviceWorker" in navigator)) return;

  const btn = document.getElementById("btnInstall");
  const statusEl = document.getElementById("pwaStatus");
  let deferred;

  function setStatus(msg) {
    if (statusEl) statusEl.textContent = msg || "";
    console.log("[PWA]", msg || "");
  }

  window.addEventListener("load", async () => {
    try {
      const reg = await navigator.serviceWorker.register("/sw.js");
      setStatus("Ready to install (SW registered)");
      console.log("[PWA] SW registered", reg.scope);
    } catch (e) {
      setStatus("Service worker registration failed");
      console.warn("[PWA] SW registration failed", e);
    }
  });

  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    deferred = e;
    setStatus("App can be installed");
    if (btn) btn.classList.remove("hidden");
  });

  window.addEventListener("appinstalled", () => {
    setStatus("App installed");
    deferred = null;
    if (btn) btn.classList.add("hidden");
  });

  if (btn) {
    btn.addEventListener("click", async () => {
      if (!deferred) {
        setStatus("Install not available yet");
        return;
      }
      deferred.prompt();
      const { outcome } = await deferred.userChoice;
      setStatus(outcome === "accepted" ? "Installing…" : "Install dismissed");
      deferred = null;
      btn.classList.add("hidden");
    });
  }
})();
