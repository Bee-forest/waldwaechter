// Einstiegspunkt: Navigation, Darstellung, PWA-Installation, Service Worker.
import { h, icon, toast } from './ui.js';
import { store } from './store.js';
import { initHome, invalidateMap } from './home.js';
import { initMeasures } from './measures.js';
import { initErinnerungen } from './erinnerung.js';
import { renderPlaceholder } from './placeholders.js';
import { initFinanzen } from './finanzen.js';
import { ordnerBeobachten } from './profi.js';
import { initAktuelles } from './aktuelles.js';

// Unerwartete Fehler sichtbar machen (statt dass einfach nichts passiert) – je Meldung höchstens alle 20 s
const gemeldet = new Map();
const fehlerZeigen = (e) => {
  const msg = String(e?.message || e || '');
  if (!msg || /abort|Load failed|NetworkError|Failed to fetch|ResizeObserver/i.test(msg)) return;
  if (Date.now() - (gemeldet.get(msg) || 0) < 20000) return;
  gemeldet.set(msg, Date.now());
  toast(`Da ist etwas schiefgegangen: ${msg.slice(0, 140)}`);
};
window.addEventListener('error', (e) => fehlerZeigen(e.error || e.message));
window.addEventListener('unhandledrejection', (e) => fehlerZeigen(e.reason));
import { startTour, say } from './mascot.js';

const TABS = [
  { key: 'home', label: 'Startseite', icon: icon.map },
  { key: 'massnahmen', label: 'Maßnahmen', icon: icon.tasks },
  { key: 'finanzen', label: 'Finanzen', icon: icon.euro },
  { key: 'aktuelles', label: 'Aktuelles', icon: icon.news },
  { key: 'ki', label: 'KI-Assistent', icon: icon.ai },
];

// ---------- Darstellung ----------
export function applyTheme() {
  const pref = store.get().settings.theme;
  const dark = pref === 'dark' || (pref === 'auto' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#0F1A14' : '#EEF2EC');
}
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', applyTheme);

// ---------- Installation ----------
let deferredPrompt = null;
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferredPrompt = e; });
window.addEventListener('appinstalled', () => { deferredPrompt = null; say('Installiert! Du findest mich jetzt auf deinem Startbildschirm.'); });
export const canInstall = () => !!deferredPrompt;
export async function installApp() { if (!deferredPrompt) return; deferredPrompt.prompt(); await deferredPrompt.userChoice; deferredPrompt = null; }
export const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
export const isStandalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;

// ---------- Navigation ----------
const views = {};
function show(key) {
  if (!views[key]) key = 'home';
  for (const [k, el] of Object.entries(views)) el.hidden = k !== key;
  document.querySelectorAll('.tabbar button').forEach((b) => b.setAttribute('aria-current', b.dataset.tab === key ? 'page' : 'false'));
  if (location.hash !== `#/${key}`) history.replaceState(null, '', `#/${key}`);
  if (key === 'home') requestAnimationFrame(invalidateMap);
}
window.addEventListener('ww:navigate', (e) => show(e.detail));
window.addEventListener('hashchange', () => show(location.hash.replace('#/', '')));
// Gerät gedreht: Karten neu vermessen. Manche Geräte melden die neue Größe erst verzögert, daher zweimal.
const nachDrehen = () => { invalidateMap(); window.dispatchEvent(new Event('resize')); };
const drehen = () => { setTimeout(nachDrehen, 150); setTimeout(nachDrehen, 600); };
screen.orientation?.addEventListener?.('change', drehen);
window.addEventListener('orientationchange', drehen);

async function main() {
  applyTheme();
  const app = document.getElementById('app');
  const main = h('main', { class: 'views' });
  for (const t of TABS) {
    views[t.key] = h('div', { class: `view view-${t.key}`, id: `view-${t.key}`, hidden: true });
    main.append(views[t.key]);
  }
  const tabbar = h('nav', { class: 'tabbar', 'aria-label': 'Hauptnavigation' },
    TABS.map((t) => h('button', { 'data-tab': t.key, onclick: () => show(t.key) }, h('span', { class: 'tab-icon', html: t.icon }), h('span', { class: 'tab-label' }, t.label))));
  app.replaceChildren(main, tabbar);

  views.home.hidden = false;
  await initHome(views.home);
  initMeasures(views.massnahmen);
  import('./schutzpruefung.js').then((x) => x.schutzpruefungStarten());
ordnerBeobachten();
  initFinanzen(views.finanzen);
  initAktuelles(views.aktuelles);
  renderPlaceholder(views.ki, 'ki');
  const legacy = { rechner: 'finanzen', schaeden: 'aktuelles', silvana: 'ki' };
  const start = location.hash.replace('#/', '');
  show(legacy[start] || start || 'home');

  if (!store.get().onboardingDone) setTimeout(() => startTour(), 600);
  else if (!store.get().settings.zieleGefragt) setTimeout(() => import('./empfehlung.js').then((m) => m.zieleAbfrage({ erstmal: true })), 1200);
  registerSW();
  initErinnerungen();
}

function registerSW() {
  if (!('serviceWorker' in navigator)) return;
  const hadController = !!navigator.serviceWorker.controller;
  const AUTO = 'ww-update-auto';
  let reloaded = false;
  const reload = () => { if (!reloaded) { reloaded = true; location.reload(); } };
  // Nur nach einem echten Update neu laden, nicht bei der allerersten Installation
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (hadController) reload(); });
  // Wurde gerade „Jetzt aktualisieren“ getippt (letzte 3 Minuten)? Dann höchstens EINE weitere, inzwischen erschienene
  // Version ohne Rückfrage übernehmen – nie in einer Schleife (iOS lässt eine neue Version manchmal „wartend“ stehen).
  const auto = () => { try { const o = JSON.parse(sessionStorage.getItem(AUTO) || 'null'); return o && Date.now() - o.ts < 180000 ? o : null; } catch { return null; } };
  const autoSetzen = (o) => { try { if (o) sessionStorage.setItem(AUTO, JSON.stringify(o)); else sessionStorage.removeItem(AUTO); } catch { /* privat */ } };
  let reg = null, angeboten = false, laeuft = false;
  /** Wartende Version aktivieren und neu laden – je Seitenaufruf nur einmal */
  const aktualisieren = () => {
    if (laeuft) return;
    const w = reg?.waiting;
    if (!w) { toast('Die App ist auf dem neuesten Stand.'); return; }
    laeuft = true;
    document.querySelectorAll('.mascot-say').forEach((e) => e.remove());
    toast('App wird aktualisiert …');
    w.postMessage('SKIP_WAITING');
    setTimeout(reload, 4000); // Rückfall, falls der Browser kein controllerchange meldet
  };
  const anbieten = () => {
    if (angeboten) return; // nur ein Hinweis, auch wenn mehrere Versionen nacheinander erscheinen
    angeboten = true;
    say('Es gibt eine neue Version der App.', { duration: 0, actions: [h('button', { class: 'btn btn-small btn-primary', onclick: (e) => {
      e.currentTarget.disabled = true; e.currentTarget.textContent = 'Wird aktualisiert …';
      autoSetzen({ ts: Date.now(), n: 0 });
      aktualisieren();
    } }, 'Jetzt aktualisieren')] });
  };
  const offer = () => {
    if (!hadController) return;
    const a = auto();
    if (a && a.n < 1) { autoSetzen({ ...a, n: a.n + 1 }); aktualisieren(); return; }
    autoSetzen(null);
    anbieten();
  };

  navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' }).then((r) => {
    reg = r;
    if (reg.waiting) offer(); // Update lag schon bereit
    reg.addEventListener('updatefound', () => {
      const sw = reg.installing;
      sw?.addEventListener('statechange', () => {
        if (sw.state === 'installed' && navigator.serviceWorker.controller) offer();
      });
    });
    if (auto()) {
      if (!reg.waiting) reg.update().catch(() => {}); // direkt nach dem Aktualisieren prüfen, ob schon eine neuere Version bereitliegt
      setTimeout(() => { if (!reg.waiting && !reg.installing) { autoSetzen(null); toast('Die App ist auf dem neuesten Stand.'); } }, 6000);
    }
    // Beim Zurückkehren in die App nach Updates schauen
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') reg.update().catch(() => {}); });
  }).catch(() => { /* z. B. kein HTTPS */ });
}

main();
