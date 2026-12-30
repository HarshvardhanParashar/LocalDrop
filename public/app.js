(async () => {
  let me;
  try { const response = await fetch("/api/me"); if (!response.ok) throw new Error(); me = await response.json(); }
  catch { location.replace("/login"); return; }
  document.querySelector("#user-email").textContent = me.user.email;
  let deviceId = localStorage.getItem("localdrop-device-id") || "";
  const ua = navigator.userAgent;
  const suggestedName = /Android|iPhone|iPad/i.test(ua) ? "My phone" : "My laptop";
  try {
    const response = await fetch("/api/devices/ensure", { method: "POST", headers: { "Content-Type": "application/json", ...(deviceId ? { "X-Device-Id": deviceId } : {}) }, body: JSON.stringify({ id: deviceId, name: suggestedName }) });
    if (!response.ok) throw new Error();
    deviceId = (await response.json()).id; localStorage.setItem("localdrop-device-id", deviceId);
  } catch { document.querySelector("#user-email").textContent = `${me.user.email} · device setup failed`; }
  const headers = { "X-Device-Id": deviceId };
  const address = document.querySelector("#phone-address");
  const picker = document.querySelector("#picker");
  const queue = document.querySelector("#queue");
  const textInput = document.querySelector("#text-input");
  const textStatus = document.querySelector("#text-status");
  const size = (n) => n < 1024 ? `${n} B` : n < 1024 ** 2 ? `${(n / 1024).toFixed(1)} KB` : n < 1024 ** 3 ? `${(n / 1024 ** 2).toFixed(1)} MB` : `${(n / 1024 ** 3).toFixed(2)} GB`;
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const icon = (name) => { const ext = name.split(".").pop().toLowerCase(); if (["jpg", "jpeg", "png", "gif", "heic", "webp"].includes(ext)) return "▧"; if (["mp4", "mov", "m4v", "mkv", "webm"].includes(ext)) return "▶"; if (["mp3", "wav", "m4a", "flac"].includes(ext)) return "♫"; if (ext === "pdf") return "▤"; return "↗"; };
  async function copy(text) {
    if (navigator.clipboard?.writeText) { try { await navigator.clipboard.writeText(text); return true; } catch {} }
    const field = document.createElement("textarea"); field.value = text; field.style.cssText = "position:fixed;opacity:0;left:-9999px"; document.body.appendChild(field); field.focus(); field.select(); const ok = document.execCommand("copy"); field.remove(); return ok;
  }
  function showTab(id) {
    document.querySelectorAll(".tab").forEach((b) => b.classList.toggle("active", b.dataset.tab === id));
    document.querySelectorAll(".page").forEach((p) => p.classList.toggle("active", p.id === id));
    const activeTab = [...document.querySelectorAll(".tab")].find((b) => b.dataset.tab === id);
    const nav = document.querySelector(".tabs").getBoundingClientRect(); const tabRect = activeTab.getBoundingClientRect();
    const glider = document.querySelector(".tab-glider"); glider.style.width = `${tabRect.width}px`; glider.style.transform = `translateX(${tabRect.left-nav.left}px)`;
    if (id === "history-page") refresh();
    if (id === "devices-page") loadDevices();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }
  document.querySelectorAll(".tab").forEach((b) => b.addEventListener("click", () => showTab(b.dataset.tab)));
  const searchInput = document.querySelector("#history-search");
  document.querySelector("#search-toggle").addEventListener("click", () => { document.querySelector("#search-wrap").classList.toggle("open"); if (document.querySelector("#search-wrap").classList.contains("open")) searchInput.focus(); else { searchInput.value = ""; searchInput.dispatchEvent(new Event("input")); } });
  searchInput.addEventListener("input", () => { const q = searchInput.value.trim().toLowerCase(); document.querySelectorAll("#history .file-row").forEach((row) => { row.hidden = q && !row.textContent.toLowerCase().includes(q); }); });
  document.querySelectorAll(".mode-button").forEach((button) => button.addEventListener("click", () => {
    document.querySelectorAll(".mode-button").forEach((b) => b.classList.toggle("active", b === button));
    document.querySelector("#mode-help").textContent = button.dataset.mode === "hotspot" ? "Turn on your phone's hotspot, connect this laptop to it, then open the phone link below. Keep LocalDrop running on the laptop." : "Connect both devices to the same Wi-Fi, then open the phone link below.";
  }));
  const themeButton = document.querySelector("#theme-toggle");
  function applyTheme(theme) { document.documentElement.dataset.theme = theme; themeButton.innerHTML = theme === "dark" ? "☀ <span>Day</span>" : "☾ <span>Night</span>"; document.querySelector('meta[name="theme-color"]').content = theme === "dark" ? "#111915" : "#f7f9f7"; }
  applyTheme(localStorage.getItem("localdrop-theme") || "light");
  themeButton.addEventListener("click", () => { themeButton.classList.remove("squash"); void themeButton.offsetWidth; themeButton.classList.add("squash"); const next = document.documentElement.dataset.theme === "dark" ? "light" : "dark"; localStorage.setItem("localdrop-theme", next); applyTheme(next); });
  document.querySelectorAll(".primary-button,.choose-button").forEach((button) => button.addEventListener("pointermove", (event) => { if (event.pointerType === "touch") return; const r = button.getBoundingClientRect(); button.style.setProperty("--mx", `${(event.clientX-r.left-r.width/2)*.12}px`); button.style.setProperty("--my", `${(event.clientY-r.top-r.height/2)*.12}px`); }));
  document.querySelectorAll(".primary-button,.choose-button").forEach((button) => button.addEventListener("pointerleave", () => { button.style.setProperty("--mx", "0px"); button.style.setProperty("--my", "0px"); }));

  async function refreshInbox() {
    try {
      const response = await fetch("/api/inbox", { headers }); if (!response.ok) return;
      const { deliveries } = await response.json();
      document.querySelector("#inbox-count").textContent = deliveries.length;
      const list = document.querySelector("#inbox-list");
      if (!deliveries.length) { list.innerHTML = '<div class="empty">No queued deliveries.</div>'; return; }
      list.innerHTML = deliveries.map((d) => `<div class="inbox-row"><span class="file-icon">${icon(d.name)}</span><span class="file-main"><strong class="file-name">${esc(d.name)}</strong><small class="file-detail">${size(d.size)} · from ${esc(d.from)} · expires in 7 days</small></span><button class="download decline-file" data-id="${esc(d.id)}" type="button">Decline</button><button class="download receive-file" data-id="${esc(d.id)}" data-name="${esc(d.name)}" type="button">Receive ↓</button></div>`).join("");
      list.querySelectorAll(".decline-file").forEach((button) => button.addEventListener("click", async () => {
        if (!confirm("Decline and delete this queued file?")) return;
        const result = await fetch(`/api/inbox/${encodeURIComponent(button.dataset.id)}/decline`, { method: "POST", headers });
        if (result.ok) refreshInbox();
      }));
      list.querySelectorAll(".receive-file").forEach((button) => button.addEventListener("click", async () => {
        button.disabled = true; button.textContent = "Getting file…";
        try {
          const response = await fetch(`/api/inbox/${encodeURIComponent(button.dataset.id)}`, { headers }); if (!response.ok) throw new Error();
          const href = URL.createObjectURL(await response.blob()); const a = document.createElement("a"); a.href = href; a.download = button.dataset.name; a.click(); setTimeout(() => URL.revokeObjectURL(href), 1500);
          await fetch(`/api/inbox/${encodeURIComponent(button.dataset.id)}/ack`, { method: "POST", headers }); refresh();
        } catch { button.disabled = false; button.textContent = "Try again"; }
      }));
    } catch {}
  }
  async function refresh() {
    try {
      const res = await fetch("/api/files", { headers }); if (!res.ok) throw new Error("Open a valid LocalDrop link from the server.");
      const { files } = await res.json();
      document.querySelector("#count").textContent = files.length; document.querySelector("#nav-count").textContent = files.length;
      const host = document.querySelector("#history");
      if (!files.length) host.innerHTML = '<div class="empty"><span class="empty-icon">◷</span><div><strong>No transfers yet</strong><br>Files and text shared here stay for 2 hours.</div></div>';
      else host.innerHTML = files.map((f, i) => {
        const remaining = Math.max(0, 2 * 60 * 60 * 1000 - (Date.now() - f.modified));
        const time = `${Math.floor(remaining / 3600000)}h ${Math.floor((remaining % 3600000) / 60000)}m left`;
        if (f.kind === "text") return `<article class="file-row text-row"><div class="file-icon text-icon">Aa</div><div class="file-main"><div class="file-name">Shared text <span class="from-label">from ${esc(f.from || "Device")}</span></div><div class="text-preview">${esc(f.text)}</div><div class="file-detail">${new Date(f.modified).toLocaleString()} · ${time}</div></div><button class="download copy-text" data-copy="${i}" type="button">Copy text ⧉</button></article>`;
        return `<article class="file-row"><div class="file-icon">${icon(f.name)}</div><div class="file-main"><div class="file-name" title="${esc(f.name)}">${esc(f.name)}</div><div class="file-detail">${size(f.size)} · ${new Date(f.modified).toLocaleString()} · ${time}</div></div><a class="download" href="/api/files/${encodeURIComponent(f.id)}" download="${esc(f.name)}">Download ↓</a></article>`;
      }).join("");
      host.querySelectorAll(".copy-text").forEach((button) => button.addEventListener("click", async () => { const ok = await copy(files[Number(button.dataset.copy)].text); button.textContent = ok ? "Copied ✓" : "Copy unavailable"; if (ok) setTimeout(() => button.textContent = "Copy text ⧉", 1800); }));
      searchInput.dispatchEvent(new Event("input"));
      await refreshInbox();
    } catch (e) { document.querySelector("#history").innerHTML = `<div class="empty">${esc(e.message)}</div>`; }
  }
  async function loadDevices() {
    try {
      const response = await fetch("/api/devices", { headers }); if (!response.ok) return;
      const { devices, current, canManage } = await response.json();
      const otherDevices = devices.filter((d) => d.id !== current);
      const select = document.querySelector("#deliver-to"); const previous = select.value;
      select.innerHTML = '<option value="">Only keep in local history</option>' + otherDevices.map((d) => `<option value="${esc(d.id)}">${esc(d.name)}</option>`).join("");
      if ([...select.options].some((option) => option.value === previous)) select.value = previous;
      document.querySelector("#device-count").textContent = devices.length; document.querySelector("#paired-count").textContent = devices.length;
      const list = document.querySelector("#devices-list");
      list.innerHTML = devices.map((d) => `<div class="device-row"><span class="device-mark">${d.id === current ? "⌂" : "▣"}</span><span><strong>${esc(d.name)}</strong><small>${d.id === current ? "This device" : "Signed in · can receive queued deliveries"}</small></span><span class="device-status"><i></i> Paired</span>${canManage && d.id !== current ? `<button class="device-menu-trigger" type="button" data-id="${esc(d.id)}" aria-label="Actions for ${esc(d.name)}">···</button>` : ""}</div>`).join("");
      list.querySelectorAll(".device-menu-trigger").forEach((trigger) => trigger.addEventListener("click", (event) => {
        document.querySelectorAll(".origin-menu").forEach((menu) => menu.remove());
        const row = trigger.closest(".device-row"); const rect = trigger.getBoundingClientRect();
        const menu = document.createElement("div"); menu.className = "origin-menu"; menu.textContent = "Remove device";
        menu.style.top = `${Math.min(rect.bottom + 6, innerHeight - 64)}px`; menu.style.left = `${Math.max(12, Math.min(rect.right - 145, innerWidth - 155))}px`;
        const remove = document.createElement("button"); remove.className = "remove-device"; remove.type = "button"; remove.dataset.id = trigger.dataset.id; remove.dataset.name = row.querySelector("strong").textContent; remove.textContent = "Hold to remove";
        menu.appendChild(remove); document.body.appendChild(menu);
        const close = (e) => { if (!menu.contains(e.target) && e.target !== trigger) { menu.remove(); document.removeEventListener("pointerdown", close); } };
        setTimeout(() => document.addEventListener("pointerdown", close), 0);
        wireRemove(remove);
      }));
      list.querySelectorAll(".remove-device").forEach(wireRemove);
      function wireRemove(button) {
        if (button.dataset.wired) return;
        button.dataset.wired = "1";
        button.addEventListener("click", async () => {
          if (!button.classList.contains("hold-confirmed")) return;
          button.classList.remove("hold-confirmed"); button.disabled = true;
          try { const result = await fetch(`/api/devices/${encodeURIComponent(button.dataset.id)}`, { method: "DELETE", headers }); const value = await result.json(); if (!result.ok) throw new Error(value.error || "Could not remove device."); document.querySelectorAll(".origin-menu").forEach((menu) => menu.remove()); await loadDevices(); refreshInbox(); }
          catch (e) { button.disabled = false; button.textContent = e.message || "Try again"; }
        });
        let timer; let done = false;
        const begin = (event) => { event.preventDefault(); done = false; button.classList.add("holding"); button.textContent = "Keep holding…"; timer = setTimeout(() => { done = true; button.classList.remove("holding"); button.classList.add("hold-confirmed"); button.textContent = "Removing…"; button.click(); }, 1200); };
        const cancel = () => { if (!done) { clearTimeout(timer); button.classList.remove("holding"); button.textContent = "Hold to remove"; } };
        button.addEventListener("pointerdown", begin); button.addEventListener("pointerup", cancel); button.addEventListener("pointerleave", cancel); button.addEventListener("pointercancel", cancel);
      }
    } catch {}
  }
  function upload(file) {
    return new Promise((resolve) => {
      const row = document.createElement("div"); row.className = "upload-row"; row.innerHTML = `<div class="upload-meta"><span class="upload-name">${esc(file.name)}</span><span class="upload-state">Starting…</span></div><div class="bar"><span style="width:0%"></span></div>`; queue.prepend(row);
      const state = row.querySelector(".upload-state"); const bar = row.querySelector(".bar span"); const destination = document.querySelector("#deliver-to").value; const xhr = new XMLHttpRequest();
      xhr.open("POST", destination ? `/api/deliver?to=${encodeURIComponent(destination)}&name=${encodeURIComponent(file.name)}` : `/api/upload?name=${encodeURIComponent(file.name)}`); xhr.setRequestHeader("X-Device-Id", deviceId);
      xhr.upload.onprogress = (e) => { if (e.lengthComputable) { bar.style.width = `${Math.round(e.loaded / e.total * 100)}%`; state.textContent = `${size(e.loaded)} / ${size(e.total)}`; } };
      row.classList.add("progressing");
      xhr.onload = () => { const ok = xhr.status >= 200 && xhr.status < 300; state.textContent = ok ? (destination ? "Queued · 7 days" : "Sent ✓") : "Could not send"; row.classList.toggle("complete", ok); if (ok) { bar.style.width = "100%"; refresh(); } resolve(ok); };
      xhr.onerror = () => { state.textContent = "Connection lost"; resolve(false); }; xhr.send(file);
    });
  }
  picker.addEventListener("change", async () => { const files = [...picker.files]; picker.value = ""; for (const file of files) await upload(file); });
  const dz = document.querySelector("#dropzone");
  for (const ev of ["dragenter", "dragover"]) dz.addEventListener(ev, (e) => { e.preventDefault(); dz.classList.add("drag"); });
  for (const ev of ["dragleave", "drop"]) dz.addEventListener(ev, (e) => { e.preventDefault(); dz.classList.remove("drag"); });
  dz.addEventListener("drop", async (e) => { for (const file of e.dataTransfer.files) await upload(file); });
  document.querySelector("#refresh").addEventListener("click", refresh);
  document.querySelector("#new-pair").addEventListener("click", () => { const panel = document.querySelector("#pair-panel"); panel.hidden = !panel.hidden; });
  document.querySelector("#logout").addEventListener("click", async () => { await fetch("/api/logout", { method: "POST" }); location.replace("/login"); });
  document.querySelector("#send-text").addEventListener("click", async () => {
    const text = textInput.value.trim(); if (!text) { textStatus.textContent = "Write or paste a message first."; textInput.focus(); return; }
    const button = document.querySelector("#send-text"); button.disabled = true; textStatus.textContent = "Sending…";
    try { const from = /Android|iPhone|iPad/i.test(navigator.userAgent) ? "Phone" : "Laptop"; const res = await fetch("/api/text", { method: "POST", headers: { ...headers, "Content-Type": "application/json" }, body: JSON.stringify({ text, from }) }); const value = await res.json(); if (!res.ok) throw new Error(value.error || "Could not send text."); textInput.value = ""; textStatus.textContent = "Sent. It’s in Download history for 2 hours."; refresh(); }
    catch (e) { textStatus.textContent = e.message; } finally { button.disabled = false; }
  });
  document.querySelector("#copy-address").addEventListener("click", async () => { const ok = await copy(address.href || address.textContent); document.querySelector("#copy-note").textContent = ok ? "Copied to clipboard" : "Copy unavailable"; setTimeout(() => document.querySelector("#copy-note").textContent = "", 1800); });
  fetch("/api/info", { headers }).then((r) => r.json()).then(({ interfaces = [], port, baseUrl }) => {
    const urlFor = (ip) => `http://${ip}:${port}/login`;
    const firstUrl = baseUrl ? `${baseUrl}/login` : (interfaces[0] ? urlFor(interfaces[0].address) : location.href);
    address.href = firstUrl; address.textContent = firstUrl;
    const options = document.querySelector("#address-options");
    if (!baseUrl && interfaces.length > 1) {
      options.innerHTML = '<span>Other laptop addresses:</span>' + interfaces.slice(1).map((entry, i) => `<button type="button" data-url="${esc(urlFor(entry.address))}" title="${esc(entry.name)}">${esc(entry.name)} · ${esc(entry.address)}</button>`).join("");
      options.querySelectorAll("button").forEach((button) => button.addEventListener("click", () => { address.href = button.dataset.url; address.textContent = button.dataset.url; options.querySelectorAll("button").forEach((b) => b.classList.toggle("active", b === button)); }));
    }
    document.querySelector("#connection-label").textContent = baseUrl ? "Secure · relay connected" : "Private · on your Wi-Fi";
    document.querySelector("#device-label").textContent = /Android|iPhone|iPad/i.test(navigator.userAgent) ? "Phone connected" : "Laptop connected";
  }).catch(() => { address.textContent = "Use the phone link shown in the laptop window"; });
  loadDevices(); refresh(); setInterval(refresh, 10000);
})();
