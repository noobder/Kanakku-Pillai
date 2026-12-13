// The simulated phone: home screen, a QR scanner, Messages (SMS from the shop) and the shop's ordering page.
(() => {
  const $ = (id) => document.getElementById(id);
  const NUMBER_KEY = "sim-number";
  const SEEN_KEY = "sim-seen";
  const read = (key, fallback) => { try { return localStorage.getItem(key) ?? fallback; } catch { return fallback; } };
  const write = (key, value) => { try { localStorage.setItem(key, value); } catch { /* private window */ } };

  let number = read(NUMBER_KEY, "9876543210");
  let seen = Number(read(SEEN_KEY, "0")) || 0; // last message id read in Messages
  let mine = [];
  let lastShown = 0;
  let loaded = false; // the first look only counts what is there, without a banner
  let current = "home";
  let shopLoaded = false;
  let bannerTimer;

  // ------------------------------------------------------------ screens
  function open(app) {
    current = app;
    for (const el of document.querySelectorAll(".app")) el.hidden = el.id !== `app-${app}`;
    if (app === "messages") { renderThread(); markRead(); }
    if (app === "scan") startScan();
    if (app === "shop" && !shopLoaded) loadShop();
  }
  document.addEventListener("click", (e) => {
    const target = e.target.closest("[data-open]");
    if (target) open(target.dataset.open);
  });

  function loadShop() {
    $("shop-frame").src = "/order";
    shopLoaded = true;
  }

  // ------------------------------------------------------------ clock and facts
  function tick() {
    const now = new Date();
    const time = now.toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" }).replace(/\s?[ap]m/i, "");
    $("clock").textContent = time;
    $("big-clock").textContent = time;
    $("big-date").textContent = now.toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long" });
  }
  tick();
  setInterval(tick, 10_000);

  let shopInfo = {};
  async function loadInfo() {
    try {
      const info = await (await fetch("/phone/info")).json();
      shopInfo = info.shop || {};
      $("addr").textContent = info.address;
      $("addr-settings").textContent = info.address;
      $("net").textContent = `Wi-Fi ${info.address}`;
      $("backend").textContent = info.backend;
      $("shop-name").textContent = shopInfo.shop_name || "(shop not reachable)";
      if (shopInfo.shop_name) $("shop-label").textContent = shopInfo.shop_name.split(" ")[0];
    } catch { /* shown as … */ }
  }
  loadInfo();
  setInterval(loadInfo, 30_000);

  function showNumber() {
    $("number").value = number;
    $("number-shown").textContent = `+91 ${number}`;
  }
  showNumber();
  $("number-form").addEventListener("submit", (e) => {
    e.preventDefault();
    const digits = $("number").value.replace(/\D/g, "").slice(-10);
    if (digits.length !== 10) return;
    number = digits;
    write(NUMBER_KEY, number);
    showNumber();
    mine = [];
    lastShown = 0;
    poll(true);
  });
  $("reset-shop").addEventListener("click", () => {
    try { $("shop-frame").contentWindow?.localStorage.removeItem("kp-portal-token"); } catch { /* not loaded yet */ }
    shopLoaded = false;
    if (current === "shop") loadShop();
  });

  // ------------------------------------------------------------ scanning the shop's QR code
  let scanTimer;
  function startScan() {
    clearTimeout(scanTimer);
    $("target").classList.remove("done");
    $("scan-found").hidden = true;
    $("scan-state").textContent = "Point the camera at the QR code on the shop counter";
    scanTimer = setTimeout(async () => {
      await loadInfo();
      $("target").classList.add("done");
      $("scan-state").textContent = "QR code found";
      $("found-title").textContent = `Order from ${shopInfo.shop_name || "the shop"}`;
      $("found-url").textContent = shopInfo.order_url || `${location.origin}/order`;
      $("scan-found").hidden = false;
    }, 1600);
  }
  $("found-open").addEventListener("click", () => { shopLoaded = false; open("shop"); });

  // ------------------------------------------------------------ SMS
  const codeIn = (text) => (text.match(/\b(\d{6})\b/) || [])[1];

  function renderThread() {
    const list = $("thread");
    list.replaceChildren(...mine.map((m) => {
      const li = document.createElement("li");
      const from = document.createElement("span");
      from.className = "from";
      from.textContent = `${m.sender} · ${new Date(m.at).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" })}`;
      li.append(from, document.createTextNode(m.text));
      const code = codeIn(m.text);
      if (code && /code/i.test(m.text)) {
        const b = document.createElement("span");
        b.className = "code";
        b.textContent = code;
        li.append(document.createElement("br"), b);
      }
      return li;
    }));
    $("no-messages").hidden = mine.length > 0;
    list.scrollTop = list.scrollHeight;
  }

  function markRead() {
    if (mine.length) seen = mine[mine.length - 1].id;
    write(SEEN_KEY, String(seen));
    badge();
  }
  function badge() {
    const unread = mine.filter((m) => m.id > seen).length;
    $("badge").hidden = unread === 0;
    $("badge").textContent = String(unread);
  }

  function fillCode(code) {
    // Like a phone offering the code from an SMS: it goes into the ordering page's code box.
    try {
      const doc = $("shop-frame").contentDocument;
      const box = doc?.querySelector('input[autocomplete="one-time-code"]');
      if (!box) return false;
      const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(box), "value").set;
      setter.call(box, code);
      box.dispatchEvent(new Event("input", { bubbles: true }));
      return true;
    } catch {
      return false;
    }
  }

  function notify(m) {
    $("banner-from").textContent = m.sender;
    $("banner-text").textContent = m.text;
    const code = /code/i.test(m.text) ? codeIn(m.text) : undefined;
    $("banner-fill").hidden = !code;
    $("banner-fill").onclick = () => { if (code && fillCode(code)) hideBanner(); };
    $("banner").hidden = false;
    clearTimeout(bannerTimer);
    bannerTimer = setTimeout(hideBanner, code ? 12_000 : 6_000);
    if (navigator.vibrate) navigator.vibrate(120);
  }
  function hideBanner() { $("banner").hidden = true; }
  $("banner-open").addEventListener("click", () => { hideBanner(); open("messages"); });

  function renderLog(all) {
    $("log").replaceChildren(...all.slice().reverse().map((m) => {
      const li = document.createElement("li");
      if (m.to === number) li.className = "mine";
      const meta = document.createElement("span");
      meta.className = "meta";
      meta.textContent = `#${m.id} to +91 ${m.to} · from ${m.from_address || "?"} · ${m.at.replace("T", " ")}`;
      li.append(meta, document.createTextNode(m.text));
      return li;
    }));
  }

  async function poll(quiet = false) {
    try {
      const all = await (await fetch("/phone/inbox")).json();
      const top = all.length ? all[all.length - 1].id : 0;
      if (seen > top) { seen = 0; write(SEEN_KEY, "0"); } // the gateway restarted and counts from 1 again
      if (lastShown > top) lastShown = 0;
      renderLog(all);
      const next = all.filter((m) => m.to === number);
      const fresh = next.filter((m) => m.id > lastShown);
      mine = next;
      if (fresh.length && loaded && !quiet) notify(fresh[fresh.length - 1]);
      if (next.length) lastShown = next[next.length - 1].id;
      loaded = true;
      if (current === "messages") { renderThread(); markRead(); } else badge();
    } catch { /* the gateway restarted; try again */ }
  }
  $("clear").addEventListener("click", async () => {
    await fetch("/phone/clear", { method: "POST" });
    mine = []; seen = 0; lastShown = 0; write(SEEN_KEY, "0");
    poll(true);
  });

  poll(true);
  setInterval(poll, 1500);
  window.phoneSim = { open, fillCode, number: () => number }; // used by the browser tests
})();
