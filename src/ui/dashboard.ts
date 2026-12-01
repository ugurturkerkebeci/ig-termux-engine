// src/ui/dashboard.ts — Termux mobile-friendly web control panel on http://localhost:3333
import http from "node:http";
import { ConversationOrchestrator } from "../engine/orchestrator.js";

const HTML = `<!DOCTYPE html>
<html lang="tr">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>IG Termux Engine</title>
<style>
  :root { --bg: #0b0d12; --card: #141821; --border: #232938; --text: #e5e7eb; --muted: #9ca3af; --accent: #3b82f6; --green: #10b981; --red: #ef4444; }
  * { box-sizing: border-box; }
  body { font-family: Inter, system-ui, sans-serif; background: var(--bg); color: var(--text); margin: 0; padding: 14px; }
  .container { max-width: 960px; margin: 0 auto; display: grid; gap: 14px; }
  .header { display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 10px; }
  .header h1 { margin: 0; font-size: 20px; font-weight: 700; }
  .stats { display: grid; grid-template-columns: repeat(auto-fit, minmax(145px, 1fr)); gap: 10px; }
  .stat { background: var(--card); border: 1px solid var(--border); border-radius: 10px; padding: 12px; }
  .stat .label { font-size: 11px; color: var(--muted); margin-bottom: 4px; }
  .stat .val { font-size: 17px; font-weight: 700; }
  .card { background: var(--card); border: 1px solid var(--border); border-radius: 12px; padding: 14px; }
  .card h2 { margin: 0 0 12px; font-size: 15px; font-weight: 600; }
  .field { display: flex; flex-direction: column; gap: 5px; margin-bottom: 10px; }
  .field label { font-size: 12px; color: var(--muted); }
  .row { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
  input, textarea { background: #0b0d12; color: #fff; border: 1px solid var(--border); border-radius: 8px; padding: 9px 10px; font-size: 13px; width: 100%; font-family: inherit; }
  textarea { min-height: 80px; resize: vertical; }
  button { background: var(--accent); color: #fff; border: 0; border-radius: 8px; padding: 9px 12px; cursor: pointer; font-weight: 600; font-size: 13px; }
  button.sec { background: #262d3d; }
  button.green { background: var(--green); }
  button.danger { background: var(--red); }
  .badge { display: inline-block; padding: 2px 8px; border-radius: 99px; font-size: 11px; font-weight: 600; }
  .badge.active { background: rgba(16,185,129,.15); color: #34d399; }
  .badge.blocked { background: rgba(239,68,68,.15); color: #f87171; }
  .logs { background: #07090d; border: 1px solid var(--border); padding: 10px; border-radius: 8px; font-family: monospace; font-size: 11px; height: 180px; overflow-y: auto; white-space: pre-wrap; color: #cbd5e1; }
  table { width: 100%; border-collapse: collapse; font-size: 12px; }
  th, td { text-align: left; padding: 8px 6px; border-bottom: 1px solid var(--border); }
  th { color: var(--muted); font-size: 11px; }
</style>
</head>
<body>
<div class="container">
  <div class="header">
    <div>
      <h1>IG Termux Engine</h1>
      <div style="font-size:12px;color:var(--muted);">Mobil Otonom Instagram DM & Kontrol Paneli</div>
    </div>
    <div class="row">
      <button onclick="post('/api/pause', {paused: false})" class="green">Başlat / Devam</button>
      <button onclick="post('/api/pause', {paused: true})" class="danger">Duraklat</button>
    </div>
  </div>

  <div class="stats" id="stats">Yükleniyor...</div>

  <div class="card">
    <h2>AI Kişilik (Persona) & API</h2>
    <div class="row">
      <div class="field" style="flex:1;min-width:140px;"><label>Karakter Adı</label><input id="pName" /></div>
      <div class="field" style="width:80px;"><label>Dil</label><input id="pLang" /></div>
    </div>
    <div class="row">
      <div class="field" style="flex:1;min-width:180px;"><label>API Base URL</label><input id="pBaseUrl" /></div>
      <div class="field" style="flex:1;min-width:180px;"><label>API Key</label><input id="pApiKey" type="password" placeholder="Yeni API Key..." /></div>
    </div>
    <div class="row">
      <div class="field" style="flex:1;min-width:160px;"><label>Model</label><input id="pModel" /></div>
      <div class="field" style="width:90px;"><label>Temp</label><input id="pTemp" type="number" step="0.05" min="0" max="1.5" /></div>
    </div>
    <div class="field"><label>Kişilik Talimatı (Prompt)</label><textarea id="pPrompt"></textarea></div>
    <button onclick="savePersona()">Kişiliği Kaydet</button>
    <span id="pSaved" style="font-size:12px;color:var(--green);margin-left:8px;"></span>
  </div>

  <div class="card">
    <h2>Limitler, Zamanlama & Otomasyon</h2>
    <div class="row">
      <div class="field" style="flex:1;min-width:100px;"><label>Aralık (dk)</label><input id="sInterval" type="number" min="1" /></div>
      <div class="field" style="flex:1;min-width:100px;"><label>Saatlik Max</label><input id="lHour" type="number" min="1" /></div>
      <div class="field" style="flex:1;min-width:100px;"><label>Günlük Max</label><input id="lDay" type="number" min="1" /></div>
      <div class="field" style="flex:1;min-width:80px;"><label>Başlangıç</label><input id="aStart" type="number" min="0" max="23" /></div>
      <div class="field" style="flex:1;min-width:80px;"><label>Bitiş</label><input id="aEnd" type="number" min="0" max="23" /></div>
    </div>
    <div class="row" style="margin:8px 0 12px;gap:14px;">
      <label style="display:flex;align-items:center;gap:6px;font-size:13px;"><input type="checkbox" id="outreachToggle" style="width:auto;" onchange="post('/api/settings', {autoOutreachEnabled: this.checked})" /> Oto Yeni Mesaj</label>
      <label style="display:flex;align-items:center;gap:6px;font-size:13px;"><input type="checkbox" id="replyToggle" style="width:auto;" onchange="post('/api/settings', {autoReplyEnabled: this.checked})" /> Oto DM Yanıt</label>
      <label style="display:flex;align-items:center;gap:6px;font-size:13px;"><input type="checkbox" id="followToggle" style="width:auto;" onchange="post('/api/settings', {followBeforeDM: this.checked})" /> Oto Takip</label>
    </div>
    <button onclick="saveLimits()">Ayarları Kaydet</button>
  </div>

  <div class="card">
    <h2>Direkt Komut</h2>
    <div class="row" style="margin-bottom:8px;">
      <input type="text" id="targetUser" placeholder="@kullaniciadi" style="flex:1;min-width:160px;" />
      <button onclick="followAction('follow')" class="sec">Takip Et</button>
      <button onclick="followAction('unfollow')" class="danger">Çıkar</button>
    </div>
    <div class="row">
      <input type="text" id="customMsg" placeholder="Özel mesaj (boşsa AI yazar)" style="flex:1;min-width:180px;" />
      <button onclick="sendDirect()">Mesaj Gönder</button>
    </div>
    <div id="cmdResult" style="margin-top:8px;font-size:12px;color:#93c5fd;"></div>
  </div>

  <div class="card">
    <div class="header" style="margin-bottom:8px;">
      <h2 style="margin:0;">Kişiler (<span id="contactCount">0</span>)</h2>
      <button onclick="clearAllContacts()" class="danger" style="padding:5px 8px;font-size:11px;">Tümünü Sil</button>
    </div>
    <div style="max-height:220px;overflow-y:auto;">
      <table>
        <thead><tr><th>Kullanıcı</th><th>Durum</th><th>Mesaj</th><th>İşlem</th></tr></thead>
        <tbody id="contactsBody"></tbody>
      </table>
    </div>
    <div id="chatViewer" style="display:none;margin-top:12px;padding:10px;background:#0b0d12;border:1px solid var(--border);border-radius:8px;">
      <div class="header" style="margin-bottom:8px;"><strong id="chatViewerTitle"></strong><button onclick="document.getElementById('chatViewer').style.display='none'" class="sec" style="padding:4px 8px;font-size:11px;">Kapat</button></div>
      <div id="chatMessages" style="display:flex;flex-direction:column;gap:6px;max-height:200px;overflow-y:auto;font-size:12px;"></div>
    </div>
  </div>

  <div class="card"><h2>Canlı Loglar</h2><div class="logs" id="logs"></div></div>
</div>

<script>
let initialized = false;
async function refresh() {
  const res = await fetch('/api/status');
  const s = await res.json();
  document.getElementById('stats').innerHTML =
    '<div class="stat"><div class="label">Durum</div><div class="val" style="color:' + (s.paused ? '#f87171' : '#34d399') + '">' + (s.paused ? 'Duraklatıldı' : 'Çalışıyor') + '</div></div>' +
    '<div class="stat"><div class="label">Yeni DM</div><div class="val">' + s.hourlyOutreach + '/' + s.limits.maxNewOutreachPerHour + ' · ' + s.dailyOutreach + '/' + s.limits.maxNewOutreachPerDay + '</div></div>' +
    '<div class="stat"><div class="label">Yanıt</div><div class="val">' + s.hourlyReplies + '/' + s.limits.maxRepliesPerHour + ' · ' + s.dailyReplies + '/' + s.limits.maxRepliesPerDay + '</div></div>' +
    '<div class="stat"><div class="label">Güvenlik</div><div class="val" style="color:' + (s.cooldownActive ? '#f87171' : '#34d399') + '">' + (s.cooldownActive ? 'COOLDOWN' : 'Normal') + '</div></div>';

  document.getElementById('outreachToggle').checked = s.autoOutreachEnabled;
  document.getElementById('replyToggle').checked = s.autoReplyEnabled;
  document.getElementById('followToggle').checked = s.followBeforeDM;

  if (!initialized) {
    document.getElementById('pName').value = s.persona.name;
    document.getElementById('pLang').value = s.persona.language;
    document.getElementById('pPrompt').value = s.persona.systemPrompt;
    document.getElementById('pBaseUrl').value = s.llm.baseUrl;
    document.getElementById('pApiKey').placeholder = s.llm.apiKeyMasked ? ('Kayıtlı: ' + s.llm.apiKeyMasked) : 'Yeni API Key...';
    document.getElementById('pModel').value = s.llm.model;
    document.getElementById('pTemp').value = s.llm.temperature;
    document.getElementById('sInterval').value = s.schedule.outreachIntervalMin;
    document.getElementById('lHour').value = s.limits.maxNewOutreachPerHour;
    document.getElementById('lDay').value = s.limits.maxNewOutreachPerDay;
    document.getElementById('aStart').value = s.schedule.activeHours[0];
    document.getElementById('aEnd').value = s.schedule.activeHours[1];
    initialized = true;
  }

  window._contacts = s.contacts;
  document.getElementById('contactCount').textContent = s.contacts.length;
  document.getElementById('contactsBody').innerHTML = s.contacts.map((c, idx) =>
    '<tr><td>@' + c.username + '</td><td><span class="badge ' + c.status + '">' + c.status + '</span></td><td>' + c.history.length + '</td><td><button class="sec" style="padding:3px 7px;font-size:11px;" onclick="viewChat(' + idx + ')">Oku</button> <button class="danger" style="padding:3px 7px;font-size:11px;" onclick="deleteContactByIdx(' + idx + ')">Sil</button></td></tr>'
  ).join('');

  const logsEl = document.getElementById('logs');
  logsEl.textContent = s.logs.join('\\n');
  logsEl.scrollTop = logsEl.scrollHeight;
}
async function post(url, body) {
  const res = await fetch(url, { method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify(body) });
  const data = await res.json();
  refresh();
  return data;
}
async function savePersona() {
  await post('/api/persona', {
    name: document.getElementById('pName').value,
    language: document.getElementById('pLang').value,
    systemPrompt: document.getElementById('pPrompt').value,
    baseUrl: document.getElementById('pBaseUrl').value,
    apiKey: document.getElementById('pApiKey').value,
    model: document.getElementById('pModel').value,
    temperature: Number(document.getElementById('pTemp').value)
  });
  document.getElementById('pSaved').textContent = 'Kaydedildi!';
  setTimeout(() => document.getElementById('pSaved').textContent = '', 2000);
}
async function saveLimits() {
  await post('/api/settings', { outreachIntervalMin: Number(document.getElementById('sInterval').value) });
  await post('/api/limits', {
    maxNewPerHour: Number(document.getElementById('lHour').value),
    maxNewPerDay: Number(document.getElementById('lDay').value),
    activeStart: Number(document.getElementById('aStart').value),
    activeEnd: Number(document.getElementById('aEnd').value)
  });
}
async function sendDirect() {
  const username = document.getElementById('targetUser').value;
  const message = document.getElementById('customMsg').value;
  document.getElementById('cmdResult').textContent = 'Gönderiliyor...';
  const r = await post('/api/direct', { username, message });
  document.getElementById('cmdResult').textContent = r.ok ? 'Gönderildi.' : ('Hata: ' + r.error);
}
async function followAction(action) {
  const username = document.getElementById('targetUser').value;
  const r = await post('/api/' + action, { username });
  document.getElementById('cmdResult').textContent = r.ok ? (action + ' başarılı.') : ('Hata: ' + r.error);
}
function viewChat(idx) {
  const c = (window._contacts || [])[idx];
  if (!c) return;
  document.getElementById('chatViewerTitle').textContent = '@' + c.username;
  document.getElementById('chatMessages').innerHTML = c.history.length
    ? c.history.map(m => '<div style="padding:6px 10px;border-radius:8px;max-width:85%;align-self:' + (m.role === 'assistant' ? 'flex-end;background:#1d4ed8;' : 'flex-start;background:#1f2937;') + '"><strong>' + (m.role === 'assistant' ? 'Sen' : c.username) + ':</strong> ' + m.content + '</div>').join('')
    : '<span style="color:var(--muted)">Mesaj yok.</span>';
  document.getElementById('chatViewer').style.display = 'block';
}
async function deleteContactByIdx(idx) {
  const c = (window._contacts || [])[idx];
  if (!c) return;
  await post('/api/contacts/delete', { username: c.username });
  document.getElementById('chatViewer').style.display = 'none';
}
async function clearAllContacts() {
  await post('/api/contacts/clear', {});
  document.getElementById('chatViewer').style.display = 'none';
}
setInterval(refresh, 3000);
refresh();
</script>
</body>
</html>`;

export function startDashboard(orchestrator: ConversationOrchestrator, port = 3333): void {
  const server = http.createServer(async (req, res) => {
    if (req.method === "GET" && req.url === "/") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(HTML);
      return;
    }
    if (req.method === "GET" && req.url === "/api/status") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(orchestrator.getStatus()));
      return;
    }
    if (req.method === "POST") {
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", async () => {
        try {
          const data = JSON.parse(body || "{}");
          let out: unknown = { ok: true };
          if (req.url === "/api/pause") orchestrator.setPaused(Boolean(data.paused));
          else if (req.url === "/api/persona") orchestrator.updatePersona(data);
          else if (req.url === "/api/limits") orchestrator.updateLimits(data);
          else if (req.url === "/api/settings") {
            if (typeof data.autoOutreachEnabled === "boolean") orchestrator.setAutoOutreach(data.autoOutreachEnabled);
            if (typeof data.autoReplyEnabled === "boolean") orchestrator.setAutoReply(data.autoReplyEnabled);
            if (typeof data.followBeforeDM === "boolean") orchestrator.setFollowBeforeDM(data.followBeforeDM);
            if (typeof data.outreachIntervalMin === "number") orchestrator.updateOutreachIntervalMinutes(data.outreachIntervalMin);
          } else if (req.url === "/api/direct") {
            out = await orchestrator.sendDirectCommand(data.username || "", data.message);
          } else if (req.url === "/api/follow") {
            out = await orchestrator.followUser(data.username || "");
          } else if (req.url === "/api/unfollow") {
            out = await orchestrator.unfollowUser(data.username || "");
          } else if (req.url === "/api/contacts/delete") {
            orchestrator.deleteContactHistory(data.username || "");
          } else if (req.url === "/api/contacts/clear") {
            orchestrator.clearAllContactHistory();
          }
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify(out));
        } catch (err) {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: String(err) }));
        }
      });
      return;
    }
    res.writeHead(404).end();
  });

  server.listen(port, () => {
    console.log(`[Dashboard] Telefon tarayıcısından aç: http://localhost:${port}`);
  });
}
