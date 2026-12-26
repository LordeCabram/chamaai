'use strict';
/* ChamaAí — frontend (pt-BR, pensado para celular)
   Contas, contatos por e-mail, radar aproximado e vídeo WebRTC real.
   Identidade própria: megafone sorrindo + sons originais via WebAudio. */

const CHAMAAI_CANONICAL_URL = 'https://chamaai-production.up.railway.app/';
// APK/PWA antigo instalado nos servidores anteriores: ao abrir, vai pro Railway.
if (['chamaai.bonto.page','chamaai.enzonic.dev'].includes(location.hostname)) {
  location.replace(CHAMAAI_CANONICAL_URL + location.search + location.hash);
}
const $ = (id) => document.getElementById(id);
const state = {
  token: localStorage.getItem('chamaai_token') || '',
  me: null,
  ws: null,
  iceServers: [{ urls: 'stun:stun.l.google.com:19302' }],
  localStream: null,
  localStreamPromise: null,
  pc: null,
  partner: null,
  inCall: false,
  searching: false,
  callStartedAt: null,
  timerInt: null,
  ringTimer: null,
  connectTimer: null,
  disconnectTimer: null,
  callSeq: 0, // invalida fluxos assíncronos de chamadas já encerradas
  pendingSignals: [], // oferta/ICE que chegam antes do RTCPeerConnection existir
  pendingIce: [],
  remoteConnected: false,
  callEffectMine: 'none',    // efeito que EU escolhi na videochamada
  callEffectPartner: 'none', // efeito que a outra pessoa escolheu
  callEffectsOpen: false,    // bolinhas de efeito abertas na chamada
  callEffectRaf: 0,          // requestAnimationFrame das camadas
  callEffectStarted: 0,      // início da animação (fase do desenho)
  incomingCallId: null,
  listen: { // ouvir junto 🎧 (sessão só na memória)
    sessionId: '', role: '', peer: null, song: '', status: '',
    pc: null, pendingIce: [], remoteAudio: null,
    hostCtx: null, hostSource: null, hostGain: null, hostDest: null,
    // Reprodução SEPARADA só pro convidado (desde o início 🎧):
    // elemento próprio, fora dos alto-falantes do anfitrião.
    guestAudio: null, guestSource: null, guestObjectUrl: '',
    guestTrackId: '', guestSong: '', guestStarted: false,
    guestQueuedTrackId: '', guestLoadSeq: 0, guestPauseTimer: null,
    stateTimer: null, progressTimer: null,
    currentTime: 0, duration: 0, playing: false, stateAt: 0,
  },
  callKind: 'video', // 'video' | 'voice' (ligar normal, só voz 📞)
  incomingCallKind: 'video',
  live: {                // Live ChamaAí 🔴 (sem gravar)
    list: [], gifts: [], current: null, role: null, // 'host' | 'viewer'
    stream: null, peers: new Map(), pendingIceViewer: [],
    comments: [], starting: false, joining: false, seq: 0,
    effect: 'none', effectRaf: 0, effectStarted: 0, effectsOpen: false, giftsOpen: false, soundsOpen: false, lastSoundAt: 0, activeSounds: 0, // efeito do anfitrião (seletor completo) + painel de sons
  },
  pendingAvatar: null,
  contacts: [],          // contatos aceitos (para abrir conversa por mensagem)
  groups: [],            // meus grupos de conversa 👥
  openConversation: null, // { id, nickname, ... } da conversa de texto aberta
  openGroup: null,        // grupo aberto na tela de conversa (exclui openConversation)
  pendingGroupAvatar: null, // foto escolhida pro grupo novo
  pendingPhoto: null,     // dataURL da foto escolhida, aguardando publicar
  pendingPhotoImg: null,  // Image decodificada da foto (prévia no canvas)
  photoFilter: 'normal',  // filtro escolhido na prévia
  photoEffect: 'none',    // efeito escolhido na prévia (PHOTO_EFFECTS)
  pendingPhotoEffect: 'none', // efeito já gravado na foto tirada na câmera do álbum
  pendingPhotoMusic: null, // { trackId, title, start, duration } música escolhida pra foto
  photosViewer: null,     // { userId, nickname, photos, index } aberto
  feed: null,             // { status, items } da página principal 🏠
  feedType: 'text',       // 'text' | 'poll' no publicar do Início
  contactProfile: null,   // { user, photos } do perfil de contato aberto
  missions: null,         // missões de hoje / nível (GET /api/missions)
  flames: null,           // minhas chamas 🔥 (GET /api/flames/me)
  music: {                // músicas DO APARELHO (IndexedDB, nada sobe)
    tracks: [],           // { id, title, name, size, type, addedAt, blob|handle, source, folderId, path }
    folders: [],          // pastas autorizadas (mídia automática 🎵)
    hidden: [],           // removidas pela pessoa (não voltam sozinhas)
    scanning: false,      // varrendo pasta agora
    query: '',            // busca na lista
    index: -1,            // faixa atual na lista do aparelho
    loaded: false,        // lista já lida do IndexedDB
    objectUrl: '',        // URL temporária da faixa tocando
    shuffle: false,
    repeat: 'off',        // 'off' | 'all' | 'one'
    nowPlayingTitle: '',  // título que NÓS colocamos no "ouvindo agora"
  },
};

// ---------- Alerta de bugs pro dono 🐞 (wilton, 2026-12-14) ----------
// Erro na tela, promessa rejeitada, API 5xx/sem conexão e imagem
// que não carrega avisam o servidor, que guarda só tipo/tela/
// mensagem limpa na Base do dono (sem quem foi, sem texto digitado,
// sem e-mail/link/token). Trava de repetição pra não inundar.
const bugReportSeen = new Map();
function cleanBugMessage(v) {
  return String(v == null ? '' : v).split('\n')[0].slice(0, 180)
    .replace(/[^\s@]+@[^\s@]+\.[^\s@]+/g, '[e-mail]')
    .replace(/https?:\/\/\S+/gi, '[link]')
    .replace(/\b(Bearer\s+)?[A-Za-z0-9_-]{24,}(\.[A-Za-z0-9_-]{10,}){0,2}\b/g, '[código]')
    .replace(/\s+/g, ' ').trim() || 'Erro sem mensagem.';
}
function bugScreen() {
  const open = document.querySelector('.tab-page:not(.hidden)');
  const tab = open && open.id ? open.id.replace(/^tab-/, '') : '';
  return ['home','contacts','radar','video','live','conversation','photos','missions','music','shop','base'].includes(tab) ? tab : 'app';
}
function reportBug(kind, message, where, status) {
  try {
    if (!state.token) return;
    const payload = { kind, message: cleanBugMessage(message),
      where: where || bugScreen(), status: status || null };
    // Imagem agrupa por tela (1 aviso/min): servidor dormindo derruba
    // dezenas de figurinhas de uma vez e não pode inundar a Base.
    const key = payload.kind === 'imagem'
      ? [payload.kind, payload.where].join('|')
      : [payload.kind, payload.where, payload.status || '', payload.message].join('|');
    const t = Date.now();
    if (t - (bugReportSeen.get(key) || 0) < 60000) return;
    bugReportSeen.set(key, t);
    fetch('/api/bug-alerts', { method: 'POST', keepalive: true,
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + state.token },
      body: JSON.stringify(payload) }).catch(() => {});
  } catch { /* avisar bug nunca pode criar outro bug */ }
}
window.addEventListener('error', (ev) => {
  const target = ev && ev.target;
  if (target && target.tagName === 'IMG') {
    const src = String(target.getAttribute('src') || '');
    const file = src.split('?')[0].split('/').pop();
    if (!file || file.startsWith('data:') || src.startsWith('blob:')) return;
    if (navigator.onLine === false) return; // sem internet não é bug do app
    // Tenta de novo uma vez antes de avisar: falha passageira
    // (servidor acordando) não vira alerta na Base do dono.
    if (!target.dataset.bugRetry && !/^https?:\/\//i.test(src)) {
      target.dataset.bugRetry = '1';
      setTimeout(() => {
        try { target.src = src.split('?')[0] + '?r=' + Date.now(); } catch { /* segue */ }
      }, 900);
      return;
    }
    reportBug('imagem', 'Imagem não carregou: ' + file.slice(0, 80));
    return;
  }
  if (ev && ev.message) reportBug('tela', ev.message);
}, true);
window.addEventListener('unhandledrejection', (ev) => {
  const reason = ev && ev.reason;
  reportBug('tela', reason && reason.message ? reason.message : 'Erro inesperado na tela.');
});

// ---------- Botão voltar do aparelho ↩️ (wilton, 2026-12-10) ----------
// Histórico interno do ChamaAí: cada aba/tela/camada aberta vira uma
// entrada no History API, então o voltar do celular (PWA instalado ou
// navegador) fecha a camada ou volta pra tela anterior — conversa,
// perfil, foto, Base, Loja, modais — em vez de fechar o aplicativo.
// Só na tela inicial (Contatos, sem camada aberta) o voltar sai do
// app, como a pessoa espera. Fechar uma camada pelo botão da tela
// consome a mesma entrada (history.back), pra não sobrar voltar morto.
// NAV-PURE-START (funções puras, testáveis fora do navegador)
const NAV_TABS = ['home', 'contacts', 'radar', 'video', 'live', 'conversation',
  'photos', 'missions', 'music', 'shop', 'base'];
// Camadas que o voltar fecha antes de trocar de tela (de baixo pra cima).
const NAV_LAYERS = ['fire-menu', 'dm-picker', 'emoticons', 'call-winks',
  'call-effects', 'photo-editor', 'photo-music-list', 'group-create',
  'group-info', 'profile-modal', 'zodiac-gift', 'tutorial-modal', 'incoming-call', 'shop-preview',
  'camera-modal', 'video-record-modal'];
function navNormalizeSnapshot(snap) {
  const s = snap || {};
  const screen = ['splash', 'gate', 'auth', 'app'].includes(s.screen) ? s.screen : 'app';
  const tab = NAV_TABS.includes(s.tab) ? s.tab : 'contacts';
  const layers = Array.isArray(s.layers)
    ? NAV_LAYERS.filter((id) => s.layers.includes(id)) : [];
  return {
    screen,
    authMode: s.authMode === 'register' ? 'register' : 'login',
    tab,
    convKind: tab === 'conversation' && (s.convKind === 'user' || s.convKind === 'group')
      ? s.convKind : null,
    convId: tab === 'conversation' && s.convId ? String(s.convId) : null,
    profileId: s.profileId ? String(s.profileId) : null,
    photosUserId: s.photosUserId ? String(s.photosUserId) : null,
    photosIndex: Number.isFinite(s.photosIndex) ? Math.max(0, Math.floor(s.photosIndex)) : 0,
    layers,
    cameraTarget: layers.includes('camera-modal') && s.cameraTarget ? String(s.cameraTarget) : null,
    callId: layers.includes('incoming-call') && s.callId ? String(s.callId) : null,
  };
}
function navSnapshotKey(snap) { return JSON.stringify(navNormalizeSnapshot(snap)); }
function navSameSnapshot(a, b) { return navSnapshotKey(a) === navSnapshotKey(b); }
// Tela inicial: Contatos sem conversa/perfil/foto/camada por cima.
// É a única tela do app em que o voltar sai (fecha o PWA/volta no navegador).
function navIsRootSnapshot(snap) {
  const s = navNormalizeSnapshot(snap);
  return s.screen === 'app' && s.tab === 'contacts' && !s.convId
    && !s.profileId && !s.photosUserId && !s.layers.length;
}
// O que o voltar fecha ao sair de `current` pra `prev` (pra testes e
// pros botões de fechar consumirem a entrada certa do histórico).
function navBackCloses(prev, current) {
  const p = navNormalizeSnapshot(prev);
  const c = navNormalizeSnapshot(current);
  if (c.photosUserId && c.photosUserId !== p.photosUserId) return 'photos';
  const layer = [...c.layers].reverse().find((id) => !p.layers.includes(id));
  if (layer) return layer;
  if (c.profileId && c.profileId !== p.profileId) return 'profile';
  if (c.tab === 'conversation' && p.tab !== 'conversation') return 'conversation';
  if (c.screen === 'app' && p.screen !== 'app') return 'app';
  if (c.tab !== p.tab) return 'tab';
  return null;
}
// Gesto de arrastar do canto ↩️ (wilton, 2026-12-10): arrastar do
// canto esquerdo pra direita (ou do direito pra esquerda) também
// volta, pelo mesmo caminho do botão voltar do aparelho e do botão
// voltar na tela. Só vale começando bem no canto, na horizontal.
const NAV_EDGE_PX = 24;
const NAV_EDGE_MIN_DX = 72;
const NAV_EDGE_MAX_DY = 56;
const NAV_EDGE_MAX_MS = 700;
function navEdgeSwipe(startX, startY, endX, endY, width, elapsedMs) {
  if (![startX, startY, endX, endY, width].every(Number.isFinite)) return null;
  if (width <= 0 || elapsedMs > NAV_EDGE_MAX_MS) return null;
  const dx = endX - startX;
  const dy = endY - startY;
  if (Math.abs(dy) > NAV_EDGE_MAX_DY) return null;
  if (Math.abs(dx) < NAV_EDGE_MIN_DX) return null;
  if (Math.abs(dx) < Math.abs(dy) * 1.4) return null;
  if (startX <= NAV_EDGE_PX && dx > 0) return 'left';
  if (startX >= width - NAV_EDGE_PX && dx < 0) return 'right';
  return null;
}
function navEdgeSwipeProgress(startX, endX, width) {
  if (![startX, endX, width].every(Number.isFinite) || width <= 0) return 0;
  const dx = startX <= NAV_EDGE_PX ? endX - startX
    : startX >= width - NAV_EDGE_PX ? startX - endX : 0;
  return Math.min(1, Math.max(0, dx / NAV_EDGE_MIN_DX));
}
// NAV-PURE-END
let navStack = [];
let navPos = 0;
let navRestoring = false;
let navAfterBackQueue = [];
let navEdgePendingTimer = null;
function navVisible(id) {
  const el = $(id);
  return !!el && !el.classList.contains('hidden');
}
function navCaptureSnapshot(override = {}) {
  const appVisible = navVisible('app');
  const screen = appVisible ? 'app'
    : navVisible('gate') ? 'gate'
    : navVisible('auth') ? 'auth' : 'splash';
  let tab = 'contacts';
  for (const page of NAV_TABS) {
    if (navVisible('tab-' + page)) { tab = page; break; }
  }
  const conv = tab === 'conversation'
    ? (state.openGroup ? { convKind: 'group', convId: state.openGroup.id }
      : state.openConversation ? { convKind: 'user', convId: state.openConversation.id }
      : { convKind: null, convId: null })
    : { convKind: null, convId: null };
  // Camada dentro de uma aba só conta se aquela aba está na frente
  // (ex.: painel de figurinhas não vaza pra Loja aberta por cima).
  const layerTab = {
    'dm-picker': 'conversation', emoticons: 'video', 'call-winks': 'video',
    'call-effects': 'video', 'photo-editor': 'photos', 'photo-music-list': 'photos',
    'shop-preview': 'shop',
  };
  const layers = NAV_LAYERS.filter((id) =>
    navVisible(id) && (!layerTab[id] || layerTab[id] === tab));
  return navNormalizeSnapshot({
    screen,
    authMode: $('tab-register') && $('tab-register').classList.contains('active')
      ? 'register' : 'login',
    tab,
    ...conv,
    profileId: navVisible('contact-profile') && state.contactProfile
      ? state.contactProfile.user.id : null,
    photosUserId: navVisible('photos-viewer') && state.photosViewer
      ? state.photosViewer.userId : null,
    photosIndex: state.photosViewer ? state.photosViewer.index : 0,
    layers,
    cameraTarget: layers.includes('camera-modal') ? cameraState.target : null,
    callId: layers.includes('incoming-call') ? state.incomingCallId : null,
    ...override,
  });
}
function navUrlFor(snap) {
  const s = navNormalizeSnapshot(snap);
  const hash = s.screen === 'splash' ? '#/'
    : s.screen === 'gate' ? '#/regras'
    : s.screen === 'auth' ? '#/entrar'
    : '#/' + s.tab;
  return window.location.pathname + window.location.search + hash;
}
function navWriteHistory(replace) {
  const snap = navStack[navPos];
  if (!snap) return;
  try {
    const data = { chamaaiNav: navPos, snap };
    if (replace) window.history.replaceState(data, '', navUrlFor(snap));
    else window.history.pushState(data, '', navUrlFor(snap));
  } catch { /* histórico indisponível: o app segue sem voltar interno */ }
}
// Registra a tela atual como nova entrada (ou atualiza a atual se for
// a mesma tela, ex.: atualizar o perfil já aberto não duplica).
function navPushSnapshot(override = {}) {
  if (navRestoring) return;
  const snap = navCaptureSnapshot(override);
  if (navStack[navPos] && navSameSnapshot(navStack[navPos], snap)) {
    navStack[navPos] = snap;
    navWriteHistory(true);
    return;
  }
  navStack = navStack.slice(0, navPos + 1);
  navStack.push(snap);
  navPos = navStack.length - 1;
  navWriteHistory(false);
}
// Sincroniza a entrada atual com a tela visível sem criar entrada nova
// (fechamento programático: salvar, publicar, chamada cancelada…).
function navReplaceSnapshot(override = {}) {
  if (navRestoring || !navStack.length) return;
  navStack[navPos] = navCaptureSnapshot(override);
  navWriteHistory(true);
}
function navGoBack() {
  if (navPos <= 0) return false;
  window.history.back();
  return true;
}
// Botão de fechar/voltar da própria tela: se a camada aberta é a
// entrada atual do histórico, consome ela com o voltar de verdade;
// senão fecha direto e sincroniza a entrada atual.
function navBackOr(fallback, predicate) {
  const current = navStack[navPos];
  const prev = navStack[navPos - 1];
  if (navPos > 0 && current && prev
      && (!predicate || predicate(current, prev))) {
    return navGoBack();
  }
  if (fallback) fallback();
  navReplaceSnapshot();
  return false;
}
function navAfterBack(fn) { if (fn) navAfterBackQueue.push(fn); }
function navCloseLayerDom(id) {
  const el = $(id);
  if (!el) return;
  if (id === 'camera-modal') { closeCamera(); return; }
  if (id === 'video-record-modal') { closeVideoRecorder(); return; }
  const wasVisible = !el.classList.contains('hidden');
  el.classList.add('hidden');
  if (id === 'tutorial-modal' && wasVisible) tutorialClosed(); // voltar fecha e marca visto 🎓
  if (id === 'fire-menu') $('btn-fire').setAttribute('aria-expanded', 'false');
  if (id === 'dm-picker') $('dm-emoji-btn').setAttribute('aria-expanded', 'false');
  if (id === 'call-effects') {
    state.callEffectsOpen = false;
    if (typeof renderCallEffects === 'function') renderCallEffects();
  }
}
function navOpenLayerDom(id, snap) {
  const el = $(id);
  if (!el) return;
  if (id === 'camera-modal') {
    if (cameraState.target || snap.cameraTarget) {
      openCamera(snap.cameraTarget || cameraState.target, cameraState.galleryInput);
    }
    return;
  }
  if (id === 'incoming-call') {
    // Só reabre se ainda é a mesma chamada tocando.
    if (state.incomingCallId && String(state.incomingCallId) === snap.callId) {
      el.classList.remove('hidden');
    }
    return;
  }
  if (id === 'video-record-modal') return; // gravador não reabre sozinho (câmera)
  if (id === 'call-effects' && !state.inCall) return;
  if (id === 'photo-editor' && !state.pendingPhoto) return;
  if (id === 'group-info' && state.openGroup
      && snap.convKind === 'group' && String(state.openGroup.id) === snap.convId
      && !$('group-info-body').innerHTML) {
    openGroupInfo();
    return;
  }
  el.classList.remove('hidden');
  if (id === 'fire-menu') $('btn-fire').setAttribute('aria-expanded', 'true');
  if (id === 'dm-picker') $('dm-emoji-btn').setAttribute('aria-expanded', 'true');
  if (id === 'call-effects') {
    state.callEffectsOpen = true;
    renderCallEffects();
  }
}
function navRestoreSnapshot(rawSnap) {
  const snap = navNormalizeSnapshot(rawSnap);
  navRestoring = true;
  try {
    // Efeitos transitórios nunca seguram o voltar.
    for (const id of ['paid-replay-overlay', 'hero-fullscreen', 'wink-fullscreen']) {
      const el = $(id);
      if (el) el.classList.add('hidden');
    }
    if (snap.screen !== 'app') {
      document.body.classList.remove('conversation-open');
      for (const id of NAV_LAYERS) navCloseLayerDom(id);
      closeContactProfile();
      stopPhotoMusic();
      state.photosViewer = null;
      $('photos-viewer').classList.add('hidden');
      $('app').classList.add('hidden');
      $('splash').classList.toggle('hidden', snap.screen !== 'splash');
      if (snap.screen === 'splash') {
        $('splash').classList.remove('splash-out');
        $('splash-actions').classList.remove('hidden');
      }
      $('gate').classList.toggle('hidden', snap.screen !== 'gate');
      $('auth').classList.toggle('hidden', snap.screen !== 'auth');
      if (snap.screen === 'auth') setAuthMode(snap.authMode);
      return;
    }
    $('splash').classList.add('hidden');
    $('gate').classList.add('hidden');
    $('auth').classList.add('hidden');
    $('app').classList.remove('hidden');
    // Chamada tocando: voltar recusa (não deixa tocando escondida).
    if (navVisible('incoming-call')
        && !(snap.layers.includes('incoming-call')
          && String(state.incomingCallId) === snap.callId)) {
      sendWs({ type: 'call:decline', callId: state.incomingCallId });
      stopIncomingRing();
      state.incomingCallId = null;
      $('incoming-call').classList.add('hidden');
    }
    // Sair da tela de vídeo pelo voltar encerra a chamada/busca:
    // câmera e microfone nunca ficam abertos escondidos.
    if (snap.tab !== 'video' && (state.inCall || state.searching)) {
      endCall(false, false);
    }
    // Aba / conversa.
    if (snap.tab === 'conversation' && snap.convId) {
      const sameConv = (snap.convKind === 'group' && state.openGroup
          && String(state.openGroup.id) === snap.convId)
        || (snap.convKind === 'user' && state.openConversation
          && String(state.openConversation.id) === snap.convId);
      if (sameConv) switchTab('conversation');
      else if (snap.convKind === 'group') openGroup(snap.convId);
      else openConversation(snap.convId);
    } else {
      switchTab(snap.tab === 'conversation' ? 'contacts' : snap.tab);
      if (snap.tab === 'contacts' && state.me) { loadContacts(); loadGroups(); }
    }
    // Perfil (o editor por cima esconde o cartão, mas o perfil fica
    // embaixo no histórico: fechar o editor volta pra ele).
    const editorOpen = snap.layers.includes('profile-modal');
    if (snap.profileId && !editorOpen) {
      if (state.contactProfile
          && String(state.contactProfile.user.id) === snap.profileId) {
        $('contact-profile').classList.remove('hidden');
      } else {
        openContactProfile(snap.profileId);
      }
    } else if (!editorOpen) {
      closeContactProfile();
    } else {
      $('contact-profile').classList.add('hidden');
    }
    // Fotos/status.
    if (snap.photosUserId) {
      if (state.photosViewer
          && String(state.photosViewer.userId) === snap.photosUserId) {
        state.photosViewer.index = snap.photosIndex;
        renderPhotosViewer();
        $('photos-viewer').classList.remove('hidden');
      } else {
        openPhotosViewer(snap.photosUserId, snap.photosIndex);
      }
    } else if (navVisible('photos-viewer')) {
      stopPhotoMusic();
      state.photosViewer = null;
      $('photos-viewer').classList.add('hidden');
    }
    // Camadas/modais.
    for (const id of NAV_LAYERS) {
      const want = snap.layers.includes(id);
      if (want && !navVisible(id)) navOpenLayerDom(id, snap);
      else if (!want && navVisible(id)) navCloseLayerDom(id);
    }
  } finally {
    navRestoring = false;
  }
}
window.addEventListener('popstate', (event) => {
  // O sistema já entregou o voltar (gesto do aparelho): cancela o
  // gesto interno agendado pra não voltar duas telas de uma vez.
  if (navEdgePendingTimer) {
    clearTimeout(navEdgePendingTimer);
    navEdgePendingTimer = null;
  }
  const data = event.state;
  if (!data || typeof data.chamaaiNav !== 'number' || !data.snap) return;
  const snap = navNormalizeSnapshot(data.snap);
  navPos = data.chamaaiNav;
  navStack[navPos] = snap;
  // Entrada de antes do login (splash/login) com a pessoa já dentro:
  // pula ela e sai de verdade. Entrada do app depois de sair da
  // conta: pula até a tela de entrar/sair, sem mostrar o app.
  if (snap.screen !== 'app' && state.token && state.me) { window.history.back(); return; }
  if (snap.screen === 'app' && !state.token) { window.history.back(); return; }
  navRestoreSnapshot(snap);
  const queue = navAfterBackQueue;
  navAfterBackQueue = [];
  for (const fn of queue) { try { fn(); } catch { /* segue */ } }
});
// Entrada inicial: a página como abriu é a raiz do histórico interno.
navStack = [navCaptureSnapshot()];
navPos = 0;
navWriteHistory(true);

// Gesto de arrastar do canto ↩️: mesmo caminho do voltar do aparelho
// (history.back sobre o histórico interno) e dos botões voltar na
// tela, que continuam existindo. Na tela inicial não faz nada aqui:
// quem sai é o gesto/botão do próprio sistema.
let navEdgeTouch = null;
let navEdgeIndicator = null;
function navEdgeShowIndicator(edge, y, progress) {
  if (!navEdgeIndicator) {
    navEdgeIndicator = document.createElement('div');
    navEdgeIndicator.setAttribute('aria-hidden', 'true');
    navEdgeIndicator.textContent = '↩️';
    navEdgeIndicator.style.cssText = 'position:fixed;z-index:9999;pointer-events:none;'
      + 'width:44px;height:44px;border-radius:999px;display:flex;align-items:center;'
      + 'justify-content:center;font-size:22px;background:rgba(0,105,92,.92);'
      + 'box-shadow:0 4px 18px rgba(0,0,0,.45);transition:opacity .12s ease;';
    document.body.appendChild(navEdgeIndicator);
  }
  const slide = Math.round(progress * 34);
  navEdgeIndicator.style.top = Math.max(8, y - 22) + 'px';
  navEdgeIndicator.style.opacity = String(0.35 + progress * 0.65);
  if (edge === 'left') {
    navEdgeIndicator.style.left = (-30 + slide) + 'px';
    navEdgeIndicator.style.right = 'auto';
  } else {
    navEdgeIndicator.style.right = (-30 + slide) + 'px';
    navEdgeIndicator.style.left = 'auto';
  }
}
function navEdgeHideIndicator() {
  if (navEdgeIndicator) navEdgeIndicator.remove();
  navEdgeIndicator = null;
}
document.addEventListener('touchstart', (e) => {
  navEdgeTouch = null;
  if (navPos <= 0 || e.touches.length !== 1) return;
  const t = e.touches[0];
  const width = window.innerWidth || 0;
  const edge = t.clientX <= NAV_EDGE_PX ? 'left'
    : t.clientX >= width - NAV_EDGE_PX ? 'right' : null;
  if (!edge) return;
  const target = e.target;
  if (target && target.closest
      && target.closest('input, textarea, select, [contenteditable="true"]')) return;
  navEdgeTouch = {
    edge, startX: t.clientX, startY: t.clientY, x: t.clientX, y: t.clientY,
    startedAt: Date.now(), width,
  };
}, { passive: true });
document.addEventListener('touchmove', (e) => {
  if (!navEdgeTouch || e.touches.length !== 1) return;
  const t = e.touches[0];
  navEdgeTouch.x = t.clientX;
  navEdgeTouch.y = t.clientY;
  const dx = t.clientX - navEdgeTouch.startX;
  const dy = t.clientY - navEdgeTouch.startY;
  const horizontal = navEdgeTouch.edge === 'left' ? dx > 12 : dx < -12;
  if (horizontal && Math.abs(dx) > Math.abs(dy)) {
    // Arrastando do canto na horizontal: é gesto de voltar, não rolagem.
    if (e.cancelable) e.preventDefault();
    navEdgeShowIndicator(navEdgeTouch.edge, t.clientY,
      navEdgeSwipeProgress(navEdgeTouch.startX, t.clientX, navEdgeTouch.width));
  }
}, { passive: false });
document.addEventListener('touchend', () => {
  const touch = navEdgeTouch;
  navEdgeTouch = null;
  navEdgeHideIndicator();
  if (!touch || navPos <= 0) return;
  const edge = navEdgeSwipe(touch.startX, touch.startY, touch.x, touch.y,
    touch.width, Date.now() - touch.startedAt);
  if (!edge) return;
  // Espera um instante: se o sistema entregar o voltar dele
  // (popstate), o gesto interno é cancelado e volta uma tela só.
  if (navEdgePendingTimer) clearTimeout(navEdgePendingTimer);
  navEdgePendingTimer = setTimeout(() => {
    navEdgePendingTimer = null;
    navGoBack();
  }, 260);
}, { passive: true });
document.addEventListener('touchcancel', () => {
  navEdgeTouch = null;
  navEdgeHideIndicator();
}, { passive: true });

const EMOTICONS = ['😀','😂','😍','😎','😉','😜','😴','😱','🥳','😡','👍','👏','🙏','❤️','💔','🎵','📣','🔥','⭐','🌙','☀️','🍕','⚽','🎮'];
const AVATAR_EMOJIS = ['📣','😎','🦁','🐼','🦊','🐸','🚀','🎧','⚽','🌟'];
// Winks animados estilo MSN (visual nosso, pedido do wilton em
// 2026-12-10): mandou, rola um efeito GRANDE na tela de quem recebe e
// depois diminui voltando ao normal. Estrutura pronta para desbloqueio
// Beijos animados 💋 (amostra aprovada pelo wilton em 2026-12-12):
// pasta PAGA (desenho vende em pasta), movimento leve — biquinho,
// corações voando, MUAH e coração piscando. wilton/Ana/VIPs liberado.
// Quem recebe vê e toca pra ver de novo; mandar exige a pasta.
const WINK_KITS = [
  { id: 'beijos-animados', label: '💋 Beijos Animados', icon: '💋', price: 'R$ 4,99', blurb: 'movimento leve 💋' },
  // Novos winks de convite (amostra aprovada pelo wilton em
  // 2026-12-12): cinco convites animados em tela cheia.
  { id: 'convites-animados', label: '🔥 Convites Animados', icon: '🔥', price: 'R$ 4,99', blurb: 'tela cheia pra chamar 🔥' },
  // Carros Premium 🏎️👑 (wilton, 2026-12-12): wink GRANDÃO
  // detalhado em tela cheia, edição premium; no pacote já vem
  // o fundo Carro Premium Neon junto.
  { id: 'carros-premium', label: '🏎️ Carros Premium', icon: '🏎️', price: 'R$ 9,99', blurb: 'wink grandão + fundo + borda no pacote 👑' },
];
const WINKS = [
  { id: 'mao', label: 'Mão na tela', icon: '✋', minLevel: 1 },
  { id: 'beijo', label: 'Beijo', icon: '💋', minLevel: 1 },
  { id: 'chamanego', label: 'ChamaNego OU OU OU', icon: '📣', minLevel: 1 },
  { id: 'coracao', label: 'Coração', icon: '❤️', minLevel: 1 },
  { id: 'chama', label: 'Chama', icon: '🔥', minLevel: 1 },
  { id: 'confete', label: 'Confete', icon: '🎉', minLevel: 1 },
  { id: 'cartao-vermelho', label: 'Cartão vermelho', icon: '🟥', minLevel: 1 },
  { id: 'beijo-biquinho', label: 'Beijo Biquinho', icon: '💋', minLevel: 1, paid: true, kit: 'beijos-animados', price: 'R$ 4,99' },
  { id: 'beijo-coracao', label: 'Beijo Coração', icon: '💗', minLevel: 1, paid: true, kit: 'beijos-animados', price: 'R$ 4,99' },
  { id: 'beijo-muah', label: 'Beijo MUAH', icon: '😘', minLevel: 1, paid: true, kit: 'beijos-animados', price: 'R$ 4,99' },
  { id: 'coracao-beijando', label: 'Coração Beijando', icon: '🥰', minLevel: 1, paid: true, kit: 'beijos-animados', price: 'R$ 4,99' },
  { id: 'piscadinha', label: 'Piscadinha', icon: '😉', minLevel: 1, paid: true, kit: 'convites-animados', price: 'R$ 4,99', phrase: 'Piscadinha', sub: 'Piscou, chamou. Sem pressão, só um sinal.' },
  { id: 'cafezinho', label: 'Cafézinho', icon: '☕', minLevel: 1, paid: true, kit: 'convites-animados', price: 'R$ 4,99', phrase: 'Bora um cafézinho?', sub: 'Um convite real, do seu jeito.' },
  { id: 'musica-pra-voce', label: 'Música pra você', icon: '🎧', minLevel: 1, paid: true, kit: 'convites-animados', price: 'R$ 4,99', phrase: 'Te mandei uma música', sub: 'Mostra sua vibe sem precisar falar muito.' },
  { id: 'meme-pra-voce', label: 'Meme pra você', icon: '😂', minLevel: 1, paid: true, kit: 'convites-animados', price: 'R$ 4,99', phrase: 'Isso é a sua cara', sub: 'Humor que aproxima. Leve e rápido.' },
  { id: 'bora-role', label: 'Bora sair?', icon: '📍', minLevel: 1, paid: true, kit: 'convites-animados', price: 'R$ 4,99', phrase: 'Bora pra um rolê?', sub: 'Menos “oi”, mais plano.' },
  { id: 'wink-carro-bora-ali', label: 'Carro Premium: Bora ali!', icon: '🏎️', minLevel: 1, paid: true, kit: 'carros-premium', price: 'R$ 9,99', phrase: 'Bora ali!', carSticker: 'carro-bora-ali', carBody: '#e53935', carNeon: '#ff4081' },
  { id: 'wink-carro-vem-comigo', label: 'Carro Premium: Vem comigo!', icon: '🏎️', minLevel: 1, paid: true, kit: 'carros-premium', price: 'R$ 9,99', phrase: 'Vem comigo!', carSticker: 'carro-vem-comigo', carBody: '#1e88e5', carNeon: '#00e5ff' },
  { id: 'wink-carro-fui', label: 'Carro Premium: Fui!', icon: '🏎️', minLevel: 1, paid: true, kit: 'carros-premium', price: 'R$ 9,99', phrase: 'Fui!', carSticker: 'carro-fui', carBody: '#fdd835', carNeon: '#76ff03' },
  { id: 'wink-carro-partiu-aventura', label: 'Carro Premium: Partiu aventura!', icon: '🏎️', minLevel: 1, paid: true, kit: 'carros-premium', price: 'R$ 9,99', phrase: 'Partiu aventura!', carSticker: 'carro-partiu-aventura', carBody: '#43a047', carNeon: '#b2ff59' },
  { id: 'wink-carro-pega-a-visao', label: 'Carro Premium: Pega a visão!', icon: '🏎️', minLevel: 1, paid: true, kit: 'carros-premium', price: 'R$ 9,99', phrase: 'Pega a visão!', carSticker: 'carro-pega-a-visao', carBody: '#8e24aa', carNeon: '#e040fb' },
  { id: 'wink-carro-na-pista', label: 'Carro Premium: Na pista!', icon: '🏎️', minLevel: 1, paid: true, kit: 'carros-premium', price: 'R$ 9,99', phrase: 'Na pista!', carSticker: 'carro-na-pista', carBody: '#fb8c00', carNeon: '#ffea00' },
  { id: 'wink-carro-chama-no-role', label: 'Carro Premium: Chama no rolê!', icon: '🏎️', minLevel: 1, paid: true, kit: 'carros-premium', price: 'R$ 9,99', phrase: 'Chama no rolê!', carSticker: 'carro-chama-no-role', carBody: '#ec407a', carNeon: '#ff80ab' },
  { id: 'wink-carro-noite-afora', label: 'Carro Premium: Noite afora!', icon: '🏎️', minLevel: 1, paid: true, kit: 'carros-premium', price: 'R$ 9,99', phrase: 'Noite afora!', carSticker: 'carro-noite-afora', carBody: '#263238', carNeon: '#448aff' },
  { id: 'wink-carro-estrada-livre', label: 'Carro Premium: Estrada livre!', icon: '🏎️', minLevel: 1, paid: true, kit: 'carros-premium', price: 'R$ 9,99', phrase: 'Estrada livre!', carSticker: 'carro-estrada-livre', carBody: '#eceff1', carNeon: '#18ffff' },
  { id: 'wink-carro-vento-na-cara', label: 'Carro Premium: Vento na cara!', icon: '🏎️', minLevel: 1, paid: true, kit: 'carros-premium', price: 'R$ 9,99', phrase: 'Vento na cara!', carSticker: 'carro-vento-na-cara', carBody: '#00acc1', carNeon: '#69f0ae' },
  { id: 'wink-carro-por-do-sol', label: 'Carro Premium: Rumo ao pôr do sol!', icon: '🏎️', minLevel: 1, paid: true, kit: 'carros-premium', price: 'R$ 9,99', phrase: 'Rumo ao pôr do sol!', carSticker: 'carro-por-do-sol', carBody: '#ffb300', carNeon: '#ff6d00' },
  { id: 'wink-carro-ate-a-proxima', label: 'Carro Premium: Até a próxima!', icon: '🏎️', minLevel: 1, paid: true, kit: 'carros-premium', price: 'R$ 9,99', phrase: 'Até a próxima!', carSticker: 'carro-ate-a-proxima', carBody: '#90a4ae', carNeon: '#b388ff' },
];
function canUseWink(wink) {
  if (!wink || !state.me) return false;
  if (hasFullAccess() || state.me.winksUnlocked) return true;
  if (wink.paid) {
    const owned = Array.isArray(state.me.ownedWinks) ? state.me.ownedWinks : [];
    return owned.includes(wink.kit) || owned.includes(wink.id);
  }
  return levelOf(state.me) >= (wink.minLevel || 1);
}
function winkLockedNote(wink) {
  const kit = WINK_KITS.find((k) => k.id === wink.kit);
  return `🔒 ${wink.label} é da pasta paga ${kit ? kit.label : 'de winks'} (${wink.price} a pasta) e fica na 🛒 Loja. Coloque no carrinho da Loja e pague no Pix! 🔥`;
}
const LEGACY_WINK_KINDS = { '❤️': 'coracao', '😘': 'beijo', '🥳': 'confete', '🔥': 'chama', '⭐': 'confete', '💃': 'confete' };

// Efeitos da VIDEOCHAMADA 🎥✨ (wilton, 2026-12-10): bolinhas na
// chamada, camada animada sobre o próprio vídeo e a outra pessoa vê
// o mesmo efeito sobre o meu vídeo do lado dela (só o id vai pela
// sinalização; o desenho é local dos dois lados, reaproveitando
// drawPhotoEffect). Três levas:
//  - grátis pra todos: corações, chamas, confete, neve, brilho,
//    moldura Brasil, raio, arco-íris;
//  - desenho, também grátis: anime, desenho animado, quadrinhos,
//    aquarela, lápis, pixel, tinta, neon desenho;
//  - animal por MISSÃO própria de cada bicho (progresso vitalício,
//    desbloqueio permanente; dono/Ana tudo liberado): cachorro,
//    gato, coelho, urso, raposa, leão, sapo, panda;
//  - rosto em PASTA paga (wilton, 2026-12-11): Anjo Angelical e
//    Halloween de Rosto, preço maior, grudados no rosto na chamada
//    e na foto. Vende só a pasta na Loja (desenho = pasta, regra
//    dele); wilton/Ana/VIPs tudo liberado, sem pagar.
// draw = id do desenho em drawPhotoEffect (reaproveita os de foto).
const CALL_EFFECTS = [
  { id: 'coracoes', label: 'Corações', short: 'Corações', icon: '💖', draw: 'coracoes', group: 'free' },
  { id: 'chamas', label: 'Chamas', short: 'Chamas', icon: '🔥', draw: 'chamas', group: 'free' },
  { id: 'confete', label: 'Confete', short: 'Confete', icon: '🎉', draw: 'confete', group: 'free' },
  { id: 'neve', label: 'Neve', short: 'Neve', icon: '❄️', draw: 'natal-neve', group: 'free' },
  { id: 'brilho', label: 'Brilho', short: 'Brilho', icon: '⭐', draw: 'estrela', group: 'free' },
  { id: 'moldura-brasil', label: 'Moldura Brasil', short: 'Brasil', icon: '🇧🇷', draw: 'moldura', group: 'free' },
  { id: 'raio', label: 'Raio', short: 'Raio', icon: '⚡', draw: 'raio', group: 'free' },
  { id: 'arco-iris', label: 'Arco-íris', short: 'Arco-íris', icon: '🌈', draw: 'arco-iris', group: 'free' },
  { id: 'desenho-anime', label: 'Anime', short: 'Anime', icon: '🎌', draw: 'anime', group: 'drawing' },
  { id: 'desenho-animado', label: 'Desenho animado', short: 'Animado', icon: '🎨', draw: 'desenho-animado', group: 'drawing' },
  { id: 'quadrinhos', label: 'Quadrinhos', short: 'Quadrinhos', icon: '💥', draw: 'quadrinhos', group: 'drawing' },
  { id: 'aquarela', label: 'Aquarela', short: 'Aquarela', icon: '🖌️', draw: 'aquarela', group: 'drawing' },
  { id: 'lapis', label: 'Lápis', short: 'Lápis', icon: '✏️', draw: 'lapis', group: 'drawing' },
  { id: 'pixel', label: 'Pixel', short: 'Pixel', icon: '👾', draw: 'pixel', group: 'drawing' },
  { id: 'tinta', label: 'Tinta', short: 'Tinta', icon: '🖋️', draw: 'tinta', group: 'drawing' },
  { id: 'neon-desenho', label: 'Neon desenho', short: 'Neon', icon: '🌃', draw: 'neon-desenho', group: 'drawing' },
  { id: 'animal-cachorro', label: 'Cachorro', short: 'Cachorro', icon: '🐶', draw: 'animal-cachorro', group: 'animal', mission: 'Fazer 3 chamadas de vídeo', goal: 3 },
  { id: 'animal-gato', label: 'Gato', short: 'Gato', icon: '🐱', draw: 'animal-gato', group: 'animal', mission: 'Conversar com 5 pessoas diferentes', goal: 5 },
  { id: 'animal-coelho', label: 'Coelho', short: 'Coelho', icon: '🐰', draw: 'animal-coelho', group: 'animal', mission: 'Postar 5 fotos', goal: 5 },
  { id: 'animal-urso', label: 'Urso', short: 'Urso', icon: '🐻', draw: 'animal-urso', group: 'animal', mission: 'Adicionar 3 amigos novos', goal: 3 },
  { id: 'animal-raposa', label: 'Raposa', short: 'Raposa', icon: '🦊', draw: 'animal-raposa', group: 'animal', mission: 'Colocar status 3 vezes', goal: 3 },
  { id: 'animal-leao', label: 'Leão', short: 'Leão', icon: '🦁', draw: 'animal-leao', group: 'animal', mission: 'Fazer 10 chamadas de vídeo', goal: 10 },
  { id: 'animal-sapo', label: 'Sapo', short: 'Sapo', icon: '🐸', draw: 'animal-sapo', group: 'animal', mission: 'Conversar com 10 pessoas diferentes', goal: 10 },
  { id: 'animal-panda', label: 'Panda', short: 'Panda', icon: '🐼', draw: 'animal-panda', group: 'animal', mission: 'Entrar no ChamaAí em 5 dias diferentes', goal: 5 },
  // Pastas pagas de rosto 👼🎃 (wilton, 2026-12-11): mesmo desenho
  // da foto (draw = id em PHOTO_EFFECTS), ancorado no rosto.
  { id: 'rosto-anjo', label: 'Anjo Angelical', short: 'Anjo', icon: '👼', draw: 'rosto-anjo', group: 'face-folder', folder: 'anjo-angelical', folderLabel: '👼 Pasta Anjo Angelical', folderPrice: 'R$ 14,99' },
  { id: 'rosto-anjo-dourado', label: 'Anjo Dourado', short: 'Anjo ouro', icon: '🌟', draw: 'rosto-anjo-dourado', group: 'face-folder', folder: 'anjo-angelical', folderLabel: '👼 Pasta Anjo Angelical', folderPrice: 'R$ 14,99' },
  { id: 'rosto-anjo-celeste', label: 'Anjo Celeste', short: 'Celeste', icon: '☁️', draw: 'rosto-anjo-celeste', group: 'face-folder', folder: 'anjo-angelical', folderLabel: '👼 Pasta Anjo Angelical', folderPrice: 'R$ 14,99' },
  { id: 'rosto-caveira', label: 'Caveira', short: 'Caveira', icon: '💀', draw: 'rosto-caveira', group: 'face-folder', folder: 'halloween-rosto', folderLabel: '🎃 Pasta Halloween', folderPrice: 'R$ 14,99' },
  // Dragão 🐉 (wilton, 2026-12-20): SÓ videochamada e live, fora
  // da foto/câmera do álbum. Cara de dragão colada no rosto,
  // estilo TikTok (sensor inteligente no aparelho).
  { id: 'premium-dragao', label: 'Dragão Premium', short: 'Dragão', icon: '🐉', draw: 'premium-dragao', group: 'premium', price: 'R$ 4,99' },
  // Máscara 🎭 (wilton, 2026-12-23): preta brilhante com dourado
  // + chapéu de aba larga, igual à amostra aprovada. Premium
  // R$ 4,99 varejo; wilton/Ana/VIPs liberados.
  { id: 'premium-mascara', label: 'Máscara Premium', short: 'Máscara', icon: '🎭', draw: 'premium-mascara', group: 'premium', price: 'R$ 4,99' },
  // TODOS os efeitos da foto também na videochamada e na live
  // (wilton, 2026-12-20: "tem que ter os efeitos pra colocar na
  // live e botar na chamada, não é só o dragão"). Mesma regra da
  // foto: nível/missão Primavera/época liberam; premium compra.
  // Dragão segue o único fora da foto (callLiveOnly).
  { id: 'megafone', label: 'Megafone OU OU OU', short: 'OU OU OU', icon: '📣', draw: 'megafone', group: 'photo', minLevel: 1 },
  { id: 'retro', label: 'Retrô anos 2000', short: 'Retrô', icon: '📸', draw: 'retro', group: 'photo', minLevel: 1 },
  { id: 'bolhas', label: 'Bolhas', short: 'Bolhas', icon: '🫧', draw: 'bolhas', group: 'photo', minLevel: 1 },
  { id: 'pb', label: 'Preto e branco', short: 'P&B', icon: '🖤', draw: 'pb', group: 'photo', minLevel: 2 },
  { id: 'gelo', label: 'Gelo e neve', short: 'Gelo', icon: '❄️', draw: 'gelo', group: 'photo', minLevel: 2 },
  { id: 'estrelas-douradas', label: 'Estrelas douradas', short: 'Estrelas', icon: '🌟', draw: 'estrelas-douradas', group: 'photo', minLevel: 2 },
  { id: 'flores', label: 'Flores', short: 'Flores', icon: '🌸', draw: 'flores', group: 'photo', minLevel: 2, primavera: true },
  { id: 'neon', label: 'Neon', short: 'Neon', icon: '💜', draw: 'neon', group: 'photo', minLevel: 3 },
  { id: 'nuvem-fofa', label: 'Nuvem fofa', short: 'Nuvem', icon: '☁️', draw: 'nuvem-fofa', group: 'photo', minLevel: 3 },
  { id: 'brilho-rosa', label: 'Brilho rosa', short: 'Rosa', icon: '💗', draw: 'brilho-rosa', group: 'photo', minLevel: 3 },
  { id: 'borboleta', label: 'Borboletas', short: 'Borboletas', icon: '🦋', draw: 'borboleta', group: 'photo', minLevel: 4, primavera: true },
  { id: 'ouro', label: 'Ouro luxo', short: 'Ouro', icon: '👑', draw: 'ouro', group: 'photo', minLevel: 4 },
  { id: 'confete-colorido', label: 'Confete colorido', short: 'Confete+', icon: '🎊', draw: 'confete-colorido', group: 'photo', minLevel: 4 },
  { id: 'galaxia', label: 'Galáxia', short: 'Galáxia', icon: '🌌', draw: 'galaxia', group: 'photo', minLevel: 5 },
  { id: 'asas', label: 'Asas', short: 'Asas', icon: '🪽', draw: 'asas', group: 'photo', minLevel: 5 },
  { id: 'coroa-flores', label: 'Fundo de flores', short: 'Fundo flores', icon: '🌸', draw: 'coroa-flores', group: 'photo', minLevel: 5, primavera: true },
  { id: 'diamante', label: 'Diamante Lenda', short: 'Diamante', icon: '💎', draw: 'diamante', group: 'photo', minLevel: 6 },
  { id: 'premium-ouro-luxo', label: 'Ouro luxo Premium', short: 'Ouro luxo', icon: '🪙', draw: 'premium-ouro-luxo', group: 'premium', price: 'R$ 4,99' },
  { id: 'premium-diamante-azul', label: 'Diamante azul Premium', short: 'Diamante azul', icon: '💠', draw: 'premium-diamante-azul', group: 'premium', price: 'R$ 4,99' },
  { id: 'premium-fogo-realista', label: 'Fogo realista Premium', short: 'Fogo real', icon: '🔥', draw: 'premium-fogo-realista', group: 'premium', price: 'R$ 4,99' },
  // Galáxia+ (leão, 2026-12-23): mesmo efeito de sempre, mas o
  // desenho feio saiu — lua e Saturno reais igual à amostra.
  // Regra: dentro do Pacote Galáxia Premium (packOnly).
  { id: 'premium-galaxia', label: 'Galáxia Premium', short: 'Galáxia+', icon: '🌌', draw: 'premium-galaxia', group: 'galaxia-pack' },
  // Galáxia Real 🌠 (leão, 2026-12-23): efeito NOVO dentro do
  // Pacote Galáxia Premium (packOnly, não vende avulso); o
  // Galáxia+ antigo continua exatamente como está.
  { id: 'premium-galaxia-real', label: 'Galáxia Real', short: 'Galáxia Real', icon: '🌠', draw: 'premium-galaxia-real', group: 'galaxia-pack' },
  { id: 'premium-coroa-ouro', label: 'Coroa de ouro Premium', short: 'Coroa ouro', icon: '👑', draw: 'premium-coroa-ouro', group: 'premium', price: 'R$ 4,99' },
  { id: 'premium-neon-cyber', label: 'Neon cyber Premium', short: 'Neon cyber', icon: '🤖', draw: 'premium-neon-cyber', group: 'premium', price: 'R$ 4,99' },
  { id: 'premium-cristal-gelo', label: 'Cristal gelo Premium', short: 'Cristal', icon: '🧊', draw: 'premium-cristal-gelo', group: 'premium', price: 'R$ 4,99' },
  { id: 'premium-brasil-luxo', label: 'Brasil luxo Premium', short: 'Brasil luxo', icon: '🇧🇷', draw: 'premium-brasil-luxo', group: 'premium', price: 'R$ 4,99' },
  { id: 'natal-arvore', label: 'Natal Árvore', short: 'Árvore', icon: '🎄', draw: 'natal-arvore', group: 'photo', minLevel: 1, seasonal: 'natal' },
  { id: 'natal-gorro', label: 'Natal Papai Noel', short: 'Papai Noel', icon: '🎅', draw: 'natal-gorro', group: 'photo', minLevel: 1, seasonal: 'natal' },
  { id: 'natal-luzinhas', label: 'Natal Luzinhas', short: 'Luzinhas', icon: '🌟', draw: 'natal-luzinhas', group: 'photo', minLevel: 1, seasonal: 'natal' },
  { id: 'ano-novo-fogos', label: 'Ano Novo Fogos', short: 'Fogos', icon: '🎆', draw: 'ano-novo-fogos', group: 'photo', minLevel: 1, seasonal: 'ano-novo' },
  { id: 'ano-novo-confete-dourado', label: 'Ano Novo Confete dourado', short: 'Confete ouro', icon: '🎊', draw: 'ano-novo-confete-dourado', group: 'photo', minLevel: 1, seasonal: 'ano-novo' },
  { id: 'ano-novo-champanhe', label: 'Ano Novo Champanhe', short: 'Champanhe', icon: '🥂', draw: 'ano-novo-champanhe', group: 'photo', minLevel: 1, seasonal: 'ano-novo' },
];
function callEffectById(id) { return CALL_EFFECTS.find((e) => e.id === id) || null; }
// Progresso/missão de cada bicho vem do servidor (state.me.animalEffects,
// atualizado nas missões); dono/Ana (fullAccess) têm tudo liberado.
function animalEffectInfo(id) {
  const list = (state.me && state.me.animalEffects) || [];
  return list.find((a) => a.id === id) || null;
}
function canUseCallEffect(effect) {
  if (!effect) return false;
  if (effect.group === 'galaxia-pack') {
    // Só dentro do Pacote Galáxia Premium: leão/Ana/VIPs ou
    // pacote comprado (efeito gravado em ownedPhotoEffects).
    if (hasFullAccess()) return true;
    const ownedPack = (state.me && state.me.ownedPhotoEffects) || [];
    return ownedPack.includes(effect.id);
  }
  if (effect.group === 'face-folder' || effect.group === 'premium') {
    // Pasta paga de rosto: wilton/Ana/VIPs liberados; os demais só
    // com a pasta comprada (efeitos gravados em ownedPhotoEffects).
    if (hasFullAccess()) return true;
    const owned = (state.me && state.me.ownedPhotoEffects) || [];
    return owned.includes(effect.id);
  }
  if (effect.group === 'photo') {
    // Mesma regra da foto: dono/Ana/Jó liberados; Primavera por
    // missão; sazonal só na janela; resto por nível.
    if (state.me && (state.me.fullAccessUnlocked || state.me.photoEffectsUnlocked)) return true;
    if (effect.primavera && primaveraUnlocked()) return true;
    if (effect.seasonal) return seasonalPhotoEffectOpen(photoEffectById(effect.id));
    return levelOf(state.me) >= (effect.minLevel || 1);
  }
  if (effect.group !== 'animal') return true; // grátis e desenho: pra todos
  if (state.me && state.me.fullAccessUnlocked) return true; // dono e Ana
  const info = animalEffectInfo(effect.id);
  return !!(info && info.unlocked);
}
// Cadeado do seletor (chamada e live usam o mesmo): rótulo curto,
// título e aviso ao tocar no bloqueado.
function callEffectLock(effect) {
  if (!effect || canUseCallEffect(effect)) return null;
  if (effect.group === 'galaxia-pack') return {
    suffix: ' 👑', title: 'Só no Pacote Galáxia Premium completo',
    toast: `🔒 ${effect.icon} ${effect.label} só vem no 🌌 Pacote Galáxia Premium completo (tema + borda + barra + capa + efeito), na 🛒 Loja. Não vende separado!` };
  if (effect.group === 'premium') return {
    suffix: ' 👑', title: `${effect.label} ${effect.price} na Loja`,
    toast: `🔒 ${effect.icon} ${effect.label} é premium (${effect.price} na 🛒 Loja). Carrinho, Pix e recibo pro dono aprovar.` };
  if (effect.group === 'face-folder') return {
    suffix: ' 👑', title: `${effect.folderLabel} ${effect.folderPrice} na Loja`,
    toast: `🔒 ${effect.icon} ${effect.label} é da ${effect.folderLabel} (${effect.folderPrice} na 🛒 Loja, pasta completa). Carrinho, Pix e recibo pro dono aprovar.` };
  if (effect.group === 'animal') {
    const info = animalEffectInfo(effect.id);
    const progress = info ? `${info.progress}/${info.goal}` : `0/${effect.goal}`;
    return { suffix: ` ${progress}`, title: `missão: ${effect.mission} (${progress})`,
      toast: `🔒 ${effect.icon} ${effect.label} desbloqueia na missão: ${effect.mission} (${progress}). Progresso na aba Missões 🐾` };
  }
  if (effect.seasonal) {
    const win = seasonalPhotoEffectWindow(photoEffectById(effect.id));
    return { suffix: win ? ` ${win.shortLabel}` : '', title: win ? `Efeito de época: libera dia ${win.opensLabel}` : '',
      toast: seasonalPhotoEffectLockedNote(photoEffectById(effect.id)) };
  }
  return { suffix: ` Nv ${effect.minLevel || 1}`,
    title: `Desbloqueia no nível ${effect.minLevel || 1} fazendo missões`,
    toast: effect.primavera
      ? `🔒 ${effect.icon} ${effect.label} desbloqueia no nível ${effect.minLevel} ou no Pacote Primavera 🌸🦋 (missão: ${PRIMAVERA_MISSION_TEXT}).`
      : `🔒 ${effect.icon} ${effect.label} desbloqueia no nível ${effect.minLevel || 1}. Faça missões pra subir! 🎯` };
}
// Bolinhas do seletor de efeitos — UM desenho só pra videochamada
// e pra live (wilton, 2026-12-20): Sem + todos os efeitos, com
// cadeado e motivo nos bloqueados.
function effectBallsHtml(selectedId, attr) {
  const ball = (id, icon, label, lock) =>
    `<button type="button" class="camera-effect-ball${selectedId === id ? ' selected' : ''}${lock ? ' locked' : ''}" ` +
    `${attr}="${id}" aria-pressed="${selectedId === id}" ` +
    `aria-label="Efeito ${label}${lock ? `, bloqueado, ${lock.title}` : ''}"${lock ? ` title="${esc(lock.title)}"` : ''}>` +
    `<span class="ball-icon">${icon}</span>` +
    (lock ? '<span class="ball-lock">🔒</span>' : '') +
    `<span class="ball-label">${label}</span></button>`;
  return ball('none', '🚫', 'Sem', null) + CALL_EFFECTS.map((e) => {
    const lock = callEffectLock(e);
    return ball(e.id, e.icon, lock ? `${e.short}${lock.suffix}` : e.short, lock);
  }).join('');
}
// Planos de fundo (pedido do wilton, 2026-12-10): a pessoa escolhe o
// fundo do app (hoje é tudo azul). Temas ORIGINAIS em CSS/gradientes
// nossos, inspirados em estilos — nunca imagem/nome/logo de obra com
// direitos autorais. Grátis para todos; Premium com cadeado e preço de
// exemplo (compra pelo app em breve, sem cobrança real ainda). O
// servidor valida a liberação; dono tem tudo liberado.
const BACKGROUNDS = [
  { id: 'azul-classico', label: 'Verde-azulado oficial', icon: '🌊', premium: false },
  { id: 'verde-amarelo', label: 'Verde e amarelo', icon: '💚', premium: false },
  { id: 'rosa', label: 'Rosa', icon: '🌸', premium: false },
  { id: 'preto', label: 'Preto', icon: '🖤', premium: false },
  { id: 'branco-gelo', label: 'Branco gelo', icon: '🤍', premium: false },
  { id: 'roxo', label: 'Roxo', icon: '🟣', premium: false },
  { id: 'vermelho', label: 'Vermelho', icon: '❤️', premium: false },
  { id: 'laranja-por-do-sol', label: 'Laranja pôr do sol', icon: '🌇', premium: false },
  { id: 'brasil', label: 'Brasil', icon: '🇧🇷', premium: true, price: 'R$ 4,99' },
  { id: 'futebol', label: 'Futebol', icon: '⚽', premium: true, price: 'R$ 4,99' },
  { id: 'ninja', label: 'Ninja', icon: '🥷', premium: true, price: 'R$ 4,99' },
  { id: 'dragao', label: 'Dragão', icon: '🐉', premium: true, price: 'R$ 4,99' },
  { id: 'mafia', label: 'Máfia', icon: '🎩', premium: true, price: 'R$ 4,99' },
  { id: 'neon', label: 'Neon', icon: '💜', premium: true, price: 'R$ 4,99' },
  { id: 'praia', label: 'Praia', icon: '🏖️', premium: true, price: 'R$ 4,99' },
  { id: 'floresta', label: 'Floresta', icon: '🌲', premium: true, price: 'R$ 4,99' },
  { id: 'galaxia', label: 'Galáxia', icon: '🌌', premium: true, price: 'R$ 4,99' },
  { id: 'fogo', label: 'Fogo', icon: '🔥', premium: true, price: 'R$ 4,99' },
  { id: 'gelo', label: 'Gelo', icon: '🧊', premium: true, price: 'R$ 4,99' },
  { id: 'anime-rosa', label: 'Anime rosa', icon: '🎀', premium: true, price: 'R$ 4,99' },
  { id: 'grafite', label: 'Grafite', icon: '🎨', premium: true, price: 'R$ 4,99' },
  { id: 'luxo', label: 'Luxo preto e dourado', icon: '🥂', premium: true, price: 'R$ 9,99' },
  { id: 'carnaval', label: 'Carnaval', icon: '🎭', premium: true, price: 'R$ 4,99' },
  { id: 'ouro-lenda', label: 'Ouro Lenda', icon: '👑', premium: true, price: 'R$ 9,99' },
  { id: 'carro-premium', label: 'Carro Premium Neon', icon: '🏎️', premium: true, price: 'R$ 9,99' },
  // Halloween 🎃 (wilton, 2026-12-12): pôster aprovado entra igual
  // (trava de qualidade), na Pasta Halloween com borda + caveira.
  { id: 'halloween', label: 'Halloween', icon: '🎃', premium: true, price: 'R$ 9,99' },
  // Natal 🎄 (wilton, 2026-12-12): pôster aprovado igual (trava de
  // qualidade), varejo ou Pacote Natal; uso sazonal 24-28 dez,
  // wilton/Ana/VIPs sempre.
  { id: 'natal', label: 'Natal', icon: '🎄', premium: true, price: 'R$ 9,99', seasonal: 'natal' },
  // Ano Novo 🎆 (wilton, 2026-12-12): pôster aprovado igual (trava de
  // qualidade), varejo ou Pacote Ano Novo; uso sazonal 31 dez-2 jan,
  // wilton/Ana/VIPs sempre.
  { id: 'ano-novo', label: 'Ano Novo', icon: '🎆', premium: true, price: 'R$ 9,99', seasonal: 'ano-novo' },
  // Primavera 🌸🦋 (wilton, 2026-12-14): jardim aprovado igual,
  // SÓ por missão (Pacote Primavera) — não vende.
  { id: 'primavera', label: 'Primavera', icon: '🌸', premium: true, missionOnly: true },
  // Pacote Anime 🎌 (leão, 2026-12-23): artes aprovadas iguais,
  // escuras; avulso R$ 4,99 ou dentro do pacote completo R$ 14,99.
  { id: 'anime-noite-sakura', label: 'Anime Noite Sakura', icon: '🌸', premium: true, price: 'R$ 4,99', pack: '🎌 Pacote Anime' },
  { id: 'anime-toquio-neon', label: 'Anime Tóquio Neon', icon: '🏮', premium: true, price: 'R$ 4,99', pack: '🎌 Pacote Anime' },
  { id: 'anime-onda', label: 'Anime Onda Grande', icon: '🌊', premium: true, price: 'R$ 4,99', pack: '🎌 Pacote Anime' },
  { id: 'anime-templo', label: 'Anime Templo Entardecer', icon: '⛩️', premium: true, price: 'R$ 4,99', pack: '🎌 Pacote Anime' },
  // Signos do zodíaco ♈–♓ (premium, pedido do wilton 2026-12-10)
  { id: 'signo-aries', label: 'Áries', icon: '♈', premium: true, price: 'R$ 4,99', signo: true },
  { id: 'signo-touro', label: 'Touro', icon: '♉', premium: true, price: 'R$ 4,99', signo: true },
  { id: 'signo-gemeos', label: 'Gêmeos', icon: '♊', premium: true, price: 'R$ 4,99', signo: true },
  { id: 'signo-cancer', label: 'Câncer', icon: '♋', premium: true, price: 'R$ 4,99', signo: true },
  { id: 'signo-leao', label: 'Leão', icon: '♌', premium: true, price: 'R$ 4,99', signo: true },
  { id: 'signo-virgem', label: 'Virgem', icon: '♍', premium: true, price: 'R$ 4,99', signo: true },
  { id: 'signo-libra', label: 'Libra', icon: '♎', premium: true, price: 'R$ 4,99', signo: true },
  { id: 'signo-escorpiao', label: 'Escorpião', icon: '♏', premium: true, price: 'R$ 4,99', signo: true },
  { id: 'signo-sagitario', label: 'Sagitário', icon: '♐', premium: true, price: 'R$ 4,99', signo: true },
  { id: 'signo-capricornio', label: 'Capricórnio', icon: '♑', premium: true, price: 'R$ 4,99', signo: true },
  { id: 'signo-aquario', label: 'Aquário', icon: '♒', premium: true, price: 'R$ 4,99', signo: true },
  { id: 'signo-peixes', label: 'Peixes', icon: '♓', premium: true, price: 'R$ 4,99', signo: true },
];
function backgroundById(id) { return BACKGROUNDS.find((b) => b.id === id) || null; }
// Liberação total (dono, Ana e VIPs, regra do wilton): nada bloqueado.
function hasFullAccess() { return !!(state.me && state.me.fullAccessUnlocked); }
// Item sazonal pago (Natal 🎄 e Ano Novo 🎆, wilton, 2026-12-12):
// compra a qualquer dia e a posse fica, mas USAR só na janela do
// evento (America/Sao_Paulo): Natal 24-28 dez; Ano Novo 31 dez-2 jan
// (janela que vira o ano). wilton/Ana/VIPs usam sempre. Servidor
// valida igual.
const SEASONAL_ITEM_INFO = {
  natal: { icon: '🎄', pack: '🎄 Pacote Natal', short: '24–28 dez',
    long: '24 a 28 de dezembro', start: [12, 24], end: [12, 28] },
  'ano-novo': { icon: '🎆', pack: '🎆 Pacote Ano Novo', short: '31 dez–2 jan',
    long: '31 de dezembro a 2 de janeiro', start: [12, 31], end: [1, 2] },
};
function seasonalInfo(item) {
  return (item && SEASONAL_ITEM_INFO[item.seasonal]) || null;
}
function seasonalWindowOpen(seasonal, at = new Date()) {
  const info = SEASONAL_ITEM_INFO[seasonal];
  if (!info) return false;
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo', month: '2-digit', day: '2-digit',
  }).formatToParts(at);
  const get = (t) => Number(parts.find((p) => p.type === t).value);
  const today = get('month') * 100 + get('day');
  const start = info.start[0] * 100 + info.start[1];
  const end = info.end[0] * 100 + info.end[1];
  return start <= end ? (today >= start && today <= end) : (today >= start || today <= end);
}
function natalSeasonOpen(at = new Date()) { return seasonalWindowOpen('natal', at); }
function seasonalItemOpen(item) {
  return !item || !item.seasonal || hasFullAccess() || seasonalWindowOpen(item.seasonal);
}
function canUseBackground(bg) {
  if (!bg) return false;
  if (!bg.premium) return true;
  const me = state.me;
  if (!me) return false;
  if (!seasonalItemOpen(bg)) return false;
  if (bg.missionOnly) return primaveraUnlocked();
  return hasFullAccess() || !!me.backgroundsUnlocked
    || (Array.isArray(me.ownedBackgrounds) && me.ownedBackgrounds.includes(bg.id));
}
function applyBackground(id) {
  document.body.dataset.background = backgroundById(id) ? id : 'azul-classico';
}
// Fundinhos do app NA CAPA são TROCA por chamas 🔥 (wilton,
// 2026-12-10): não é só marco — ganhou fogos, troca pelo item
// básico (gasta do saldo trocável, a capa fica dela pra sempre).
// Tabela de preços por efeito/valor abaixo. Foto própria na capa
// é livre pra todos. Dono/Ana: tudo liberado sem gastar.
const COVER_BACKGROUND_FLAMES = {
  // 10 chamas 🔥: cores simples
  'azul-classico': 10, 'verde-amarelo': 10, rosa: 10, roxo: 10,
  vermelho: 10, 'laranja-por-do-sol': 10,
  // 25 chamas 🔥
  preto: 25, 'branco-gelo': 25, praia: 25, floresta: 25, neon: 25, gelo: 25,
  // 50 chamas 🔥
  brasil: 50, futebol: 50, carnaval: 50, grafite: 50, 'anime-rosa': 50, fogo: 50,
  // 100 chamas 🔥: os mais frenéticos + signos
  ninja: 100, dragao: 100, mafia: 100, galaxia: 100, luxo: 100, 'ouro-lenda': 100, 'carro-premium': 100, halloween: 100, natal: 100, 'ano-novo': 100,
  'signo-aries': 100, 'signo-touro': 100, 'signo-gemeos': 100, 'signo-cancer': 100,
  'signo-leao': 100, 'signo-virgem': 100, 'signo-libra': 100, 'signo-escorpiao': 100,
  'signo-sagitario': 100, 'signo-capricornio': 100, 'signo-aquario': 100, 'signo-peixes': 100,
};
// Capas caprichadas (wilton, 2026-12-10): desenho/anime basiquinho
// é TROCA por chamas 🔥; capa REALISTA/premium libera por NÍVEL —
// chegou no nível, ganhou, escolhe (Nv2..Nv6). Arte original nossa em CSS/SVG
// (carro, paisagem, cidade, praia, montanha, galáxia, Brasil, fogo,
// ouro, dragão, ninja), nunca obra com direitos autorais. Servidor
// valida igual; dono/Ana: todas liberadas.
const COVER_ART = [
  // 🎨 Desenho/anime — troca por chamas 🔥 (preço na tabela)
  { id: 'capa-anime-cidade', label: 'Anime cidade', icon: '🌆', category: 'desenho', flames: 25 },
  { id: 'capa-anime-sakura', label: 'Anime sakura', icon: '🌸', category: 'desenho', flames: 25 },
  { id: 'capa-desenho-carro', label: 'Carro desenho', icon: '🚗', category: 'desenho', flames: 50 },
  { id: 'capa-desenho-brasil', label: 'Brasil desenho', icon: '🇧🇷', category: 'desenho', flames: 50 },
  { id: 'capa-desenho-fogo', label: 'Fogo desenho', icon: '🔥', category: 'desenho', flames: 50 },
  { id: 'capa-desenho-galaxia', label: 'Galáxia desenho', icon: '🌌', category: 'desenho', flames: 50 },
  { id: 'capa-desenho-dragao', label: 'Dragão desenho', icon: '🐉', category: 'desenho', flames: 100 },
  { id: 'capa-desenho-ninja', label: 'Ninja desenho', icon: '🥷', category: 'desenho', flames: 100 },
  // 📸 Realistas — prêmio por nível 🎯
  { id: 'capa-real-praia', label: 'Praia realista', icon: '🏖️', category: 'realista', minLevel: 2 },
  { id: 'capa-real-paisagem', label: 'Paisagem realista', icon: '🏞️', category: 'realista', minLevel: 2 },
  { id: 'capa-real-montanha', label: 'Montanha realista', icon: '🏔️', category: 'realista', minLevel: 3 },
  { id: 'capa-real-cidade', label: 'Cidade realista', icon: '🌃', category: 'realista', minLevel: 3 },
  { id: 'capa-real-carro', label: 'Carro realista', icon: '🏎️', category: 'realista', minLevel: 4 },
  { id: 'capa-real-brasil', label: 'Brasil realista', icon: '🇧🇷', category: 'realista', minLevel: 4 },
  { id: 'capa-real-galaxia', label: 'Galáxia realista', icon: '🌌', category: 'realista', minLevel: 5 },
  { id: 'capa-real-fogo', label: 'Fogo realista', icon: '🔥', category: 'realista', minLevel: 5 },
  { id: 'capa-real-ouro', label: 'Ouro realista', icon: '👑', category: 'realista', minLevel: 6 },
  { id: 'capa-real-dragao', label: 'Dragão realista', icon: '🐲', category: 'realista', minLevel: 6 },
  { id: 'capa-real-ninja', label: 'Ninja realista', icon: '🥷', category: 'realista', minLevel: 6 },
  { id: 'capa-galaxia-premium', label: 'Galáxia Premium', icon: '🌌', category: 'premium', premium: true, price: 'R$ 9,99', packOnly: true, art: 'capa-galaxia.webp' },
  // Pacote Anime 🎌 (leão, 2026-12-23): capas aprovadas iguais;
  // avulsa R$ 4,99 ou dentro do pacote completo R$ 14,99.
  { id: 'capa-anime-toquio', label: 'Anime Rua de Tóquio', icon: '🏮', category: 'premium', premium: true, price: 'R$ 4,99', pack: '🎌 Pacote Anime', art: 'capa-anime-toquio.webp' },
  { id: 'capa-anime-fuji', label: 'Anime Monte Fuji', icon: '🗻', category: 'premium', premium: true, price: 'R$ 4,99', pack: '🎌 Pacote Anime', art: 'capa-anime-fuji.webp' },
  { id: 'capa-anime-templo', label: 'Anime Templo Sakura', icon: '⛩️', category: 'premium', premium: true, price: 'R$ 4,99', pack: '🎌 Pacote Anime', art: 'capa-anime-templo.webp' },
  { id: 'capa-anime-onda', label: 'Anime Onda Grande', icon: '🌊', category: 'premium', premium: true, price: 'R$ 4,99', pack: '🎌 Pacote Anime', art: 'capa-anime-onda.webp' },
];
const COVER_LEVEL_NAMES = { 1: 'Iniciante', 2: 'Bronze', 3: 'Prata', 4: 'Ouro', 5: 'Diamante', 6: 'Lenda' };
function coverArtById(id) { return COVER_ART.find((c) => c.id === id) || null; }
// Capa em uso pode ser fundinho do app OU arte de capa (desenho/realista).
function coverById(id) { return backgroundById(id) || coverArtById(id); }
function coverBackgroundFlames(bg) {
  if (bg && typeof bg.flames === 'number') return bg.flames;
  return (bg && COVER_BACKGROUND_FLAMES[bg.id]) || 100;
}
function myFlames() {
  return (state.me && typeof state.me.flames === 'number') ? state.me.flames : 0;
}
// Saldo de chamas TROCÁVEIS 🔁: separado do total recebido (que é o
// contador público do perfil) e privado. Ganhar chama credita;
// trocar por capa básica debita. Servidor manda no próprio perfil.
function myFlameBalance() {
  const me = state.me;
  if (me && typeof me.flameBalance === 'number') return Math.max(0, me.flameBalance);
  const spent = (me && typeof me.flamesSpent === 'number') ? me.flamesSpent : 0;
  return Math.max(0, myFlames() - spent);
}
function myOwnedCovers() {
  return (state.me && Array.isArray(state.me.ownedCovers)) ? state.me.ownedCovers : [];
}
function myLevel() {
  const me = state.me;
  if (!me) return 1;
  if (hasFullAccess()) return 6;
  if (me.level >= 1 && me.level <= 6) return me.level;
  let lvl = 1;
  [0, 50, 150, 400, 1000, 2500].forEach((p, i) => { if ((me.points || 0) >= p) lvl = i + 1; });
  return lvl;
}
function canUseCoverBackground(bg) {
  if (!bg || !state.me) return false;
  if (hasFullAccess()) return true;
  if (!seasonalItemOpen(bg)) return false; // capa sazonal fora da janela
  if (bg.missionOnly) return primaveraUnlocked(); // fundo Primavera também capa, só missão 🌸
  // Realista: prêmio por nível — chegou no nível, ganhou, escolhe.
  if (bg.minLevel) return myLevel() >= bg.minLevel;
  // Basiquinha/desenho: só depois de TROCAR chamas por ela 🔁
  // (ou se já é a capa em uso, do tempo do marco).
  return myOwnedCovers().includes(bg.id) || state.me.coverBackground === bg.id;
}
// Requisito da capa em texto curto (seletor mostra o caminho).
function coverRequirementText(bg) {
  if (bg && bg.missionOnly) return `🌸 Missão Primavera: ${PRIMAVERA_MISSION_TEXT} (${primaveraProgressText()})`;
  if (bg && bg.packOnly) return '🌌 Só no Pacote Galáxia Premium completo';
  if (bg && bg.premium) return bg.pack ? `🛒 Loja · ${bg.price} ou ${bg.pack}` : `🛒 Loja · ${bg.price}`;
  if (bg && bg.minLevel) return `🎯 Nível ${bg.minLevel} · ${COVER_LEVEL_NAMES[bg.minLevel]}`;
  return `🔁 Trocar por ${coverBackgroundFlames(bg)} 🔥`;
}

// Temas do player de música (wilton, 2026-12-10): adorou os 5 designs;
// o primeiro (vinil girando) é a base grátis pra todos, os outros 4 são
// VENDA premium na Loja. Desde 2026-12-13 os 5 são as imagens
// detalhadas aprovadas pelo wilton, iguais (trava de qualidade),
// com brilho/zoom hipnotizante só tocando; respeita
// prefers-reduced-motion. Servidor valida a liberação; dono e Ana têm
// todos liberados e trocam livre. Escolha salva na conta.
const MUSIC_THEMES = [
  { id: 'vinil', label: 'Vinil girando detalhado', icon: '💿', premium: false },
  { id: 'ondas-neon', label: 'Ondas neon detalhado', icon: '🌊', premium: true, price: 'R$ 4,99' },
  { id: 'fita-cassete', label: 'Fita cassete retrô detalhada', icon: '📼', premium: true, price: 'R$ 4,99' },
  { id: 'palco-show', label: 'Palco de show detalhado', icon: '🎤', premium: true, price: 'R$ 4,99' },
  { id: 'equalizador-fogo', label: 'Equalizador de fogo detalhado', icon: '🔥', premium: true, price: 'R$ 4,99' },
  { id: 'galaxia-premium', label: 'Galáxia edição premium', icon: '🌌', premium: true, price: 'R$ 7,99', packOnly: true },
  { id: 'dragao-missao', label: 'Dragão exclusivo', icon: '🐉', mission: true, missionText: 'Fazer 15 chamadas de vídeo', goal: 15 },
  { id: 'brasil-missao', label: 'Brasil exclusivo', icon: '🇧🇷', mission: true, missionText: 'Adicionar 5 amigos novos', goal: 5 },
  { id: 'carro-neon-missao', label: 'Carro Neon exclusivo', icon: '🏎️', mission: true, missionText: 'Postar 10 fotos', goal: 10 },
  // Primavera 🌸🦋 (wilton, 2026-12-14): tema de mídia do Pacote
  // Primavera, mesma missão das 15 fotos — não vende.
  { id: 'primavera-missao', label: 'Primavera exclusiva', icon: '🌸', mission: true, missionText: 'Postar 15 fotos', goal: 15, primavera: true },
];
function musicThemeById(id) { return MUSIC_THEMES.find((t) => t.id === id) || null; }
function musicThemeMissionOf(theme) {
  const list = state.me && Array.isArray(state.me.musicThemeMissions) ? state.me.musicThemeMissions : [];
  return list.find((m) => m.id === theme.id) || null;
}
function canUseMusicTheme(theme) {
  if (!theme) return false;
  if (!theme.premium && !theme.mission) return true; // vinil: base grátis pra todos
  const me = state.me;
  if (!me) return false;
  if (hasFullAccess() || !!me.musicThemesUnlocked) return true;
  if (theme.primavera) return primaveraUnlocked();
  if (Array.isArray(me.ownedMusicThemes) && me.ownedMusicThemes.includes(theme.id)) return true;
  if (theme.mission) { const m = musicThemeMissionOf(theme); return !!(m && m.unlocked); }
  return false;
}
function currentMusicTheme() {
  const theme = state.me ? musicThemeById(state.me.musicTheme) : null;
  return (theme && canUseMusicTheme(theme)) ? theme : MUSIC_THEMES[0];
}
// Aplica o tema no palco do player (a arte de cada tema já está no HTML;
// o CSS mostra só a do tema em uso e anima só tocando).
function applyMusicThemeVisual() {
  const themeId = currentMusicTheme().id;
  const stage = $('music-stage');
  if (stage) stage.className = 'music-stage theme-' + themeId;
  // Galáxia Premium muda o APLICATIVO TODO (wilton, 2026-12-13):
  // ativou o tema, início, contatos, fotos, missões, músicas,
  // perfil e Loja ficam em galáxia (classe no body); trocou de
  // tema, volta o visual/fundo de antes. A aba Músicas mantém a
  // classe própria dela (player/lista já tingidos).
  const tab = $('tab-music');
  if (tab) tab.classList.toggle('theme-galaxia-premium', themeId === 'galaxia-premium');
  document.body.classList.toggle('galaxia-premium-app', themeId === 'galaxia-premium');
}
function renderMusicThemePicker() {
  const box = $('music-theme-picker');
  if (!box || !state.me) return;
  const current = currentMusicTheme().id;
  box.innerHTML = MUSIC_THEMES.map((theme) => {
    const locked = !canUseMusicTheme(theme);
    const mission = theme.mission ? musicThemeMissionOf(theme) : null;
    const sub = locked
      ? (theme.mission ? `🔒 Missão${theme.primavera ? ' Primavera 🌸' : ''} · ${theme.missionText}${theme.primavera ? ` (${primaveraProgressText()})` : mission ? ` (${mission.progress}/${mission.goal})` : ''}` : theme.packOnly ? '🔒 Só no Pacote Galáxia Premium completo 🌌' : `🔒 Premium · ${theme.price}`)
      : (theme.mission ? '🎯 Missão completa · liberado'
        : theme.id === 'galaxia-premium' ? 'Premium liberado · aplicativo todo 🌌'
        : theme.premium ? 'Premium liberado' : 'Grátis · base');
    return `
    <button type="button" class="background-option music-theme-option${current === theme.id ? ' selected' : ''}${locked ? ' locked' : ''}"
      data-music-theme="${theme.id}" aria-pressed="${current === theme.id}">
      <span class="music-swatch theme-${theme.id}" aria-hidden="true">${theme.icon}</span>
      <span class="background-name">${theme.icon} ${theme.label}</span>
      <span class="background-sub">${sub}</span>
    </button>`;
  }).join('');
  applyMusicThemeVisual();
}
// Trocar o tema do player (aba Músicas e Loja 🛒 usam o mesmo caminho).
async function chooseMusicTheme(theme) {
  if (!theme || !state.me) return;
  if (!canUseMusicTheme(theme)) {
    // Premium sem liberação: aviso honesto, nada é cobrado nem aplicado.
    toast(theme.mission
      ? `🔒 Tema ${theme.label} é exclusivo de missão: ${theme.missionText}. Veja o progresso em 🎯 Missões!`
      : theme.packOnly
      ? `🔒 Tema ${theme.label} só vem no 🌌 Pacote Galáxia Premium completo (tema + borda + barra + capa), na 🛒 Loja. Não vende separado!`
      : `🔒 Tema ${theme.label} é Premium (${theme.price}) e fica na 🛒 Loja. Coloque no carrinho da Loja e pague no Pix!`);
    return;
  }
  try {
    const data = await api('/api/me', { method: 'PATCH', body: { musicTheme: theme.id } });
    state.me = { ...state.me, ...data.user };
    renderMusicThemePicker();
  renderRingtonePicker();
    renderShop();
    toast(theme.id === 'galaxia-premium'
      ? '🌌 Galáxia Premium no aplicativo todo!'
      : `Tema ${theme.label} no player! 🎵`);
  } catch (ex) {
    toast(ex.message);
  }
}

// Toques de chamada 🔔 (wilton, 2026-12-12): igual celular, vários
// sons próprios pra escolher na aba Músicas — gerados via WebAudio
// (playRingtonePattern), nenhum arquivo/música de famoso. Três
// grátis; premium por unidade na Loja; wilton/Ana/VIPs tudo
// liberado. Servidor valida (PATCH ringtone); escolha salva na
// conta. Na chamada recebida repete até 30s (startIncomingRing).
const RINGTONES = [
  { id: 'chamaai', label: 'ChamaAí — ou, ou, ou!', icon: '📣', premium: false },
  { id: 'chama-viva', label: 'Chama viva', icon: '🔥', premium: false },
  { id: 'vinil', label: 'Vinil girando', icon: '💿', premium: false },
  { id: 'neon', label: 'Ondas neon', icon: '🌊', premium: true, price: 'R$ 2,99' },
  { id: 'cassete', label: 'Fita cassete retrô', icon: '📼', premium: true, price: 'R$ 2,99' },
  { id: 'palco', label: 'Palco de show', icon: '🎤', premium: true, price: 'R$ 2,99' },
  { id: 'equalizador', label: 'Equalizador de fogo', icon: '🎚️', premium: true, price: 'R$ 2,99' },
  { id: 'corrida', label: 'Corrida neon', icon: '🏎️', premium: true, price: 'R$ 2,99' },
];
function ringtoneById(id) { return RINGTONES.find((t) => t.id === id) || null; }
function canUseRingtone(tone) {
  if (!tone) return false;
  if (!tone.premium) return true;
  const me = state.me;
  if (!me) return false;
  return hasFullAccess() || !!me.ringtonesUnlocked
    || (Array.isArray(me.ownedRingtones) && me.ownedRingtones.includes(tone.id));
}
function currentRingtone() {
  const tone = state.me ? ringtoneById(state.me.ringtone) : null;
  return (tone && canUseRingtone(tone)) ? tone : RINGTONES[0];
}
function renderRingtonePicker() {
  const box = $('ringtone-picker');
  if (!box || !state.me) return;
  const current = currentRingtone().id;
  box.innerHTML = RINGTONES.map((tone) => {
    const locked = !canUseRingtone(tone);
    const sub = locked ? `🔒 Premium · ${tone.price}`
      : (tone.premium ? 'Premium liberado' : 'Grátis');
    return `<div class="ringtone-option${current === tone.id ? ' selected' : ''}${locked ? ' locked' : ''}">
      <span class="ringtone-icon" aria-hidden="true">${tone.icon}</span>
      <span class="ringtone-info"><strong>${esc(tone.label)}</strong><small>${sub}${current === tone.id ? ' · ✅ em uso' : ''}</small></span>
      <button type="button" class="btn small" data-ringtone-preview="${tone.id}" aria-label="Ouvir prévia do toque ${esc(tone.label)}">▶️ Ouvir</button>
      <button type="button" class="btn small${current === tone.id ? '' : ' primary'}" data-ringtone-choose="${tone.id}" ${current === tone.id ? 'disabled' : ''}>${current === tone.id ? '✅ Em uso' : 'Usar'}</button>
    </div>`;
  }).join('');
}
async function chooseRingtone(tone) {
  if (!tone || !state.me) return;
  if (!canUseRingtone(tone)) {
    toast(`🔒 Toque ${tone.label} é Premium (${tone.price}) e fica na 🛒 Loja. Ouvir a prévia pode! ▶️`);
    return;
  }
  try {
    const data = await api('/api/me', { method: 'PATCH', body: { ringtone: tone.id } });
    state.me = { ...state.me, ...data.user };
    renderRingtonePicker();
    renderShop();
    toast(`🔔 Toque ${tone.label} escolhido! É ele que toca quando te ligarem.`);
    playRingtonePattern(tone.id);
  } catch (ex) { toast(ex.message); }
}

// Molduras do cartão de perfil + barras de nome (wilton, 2026-12-10):
// o cartão grande do perfil ganha moldura com efeito e o apelido ganha
// barra personalizada atrás do nome (cartão, contatos, conversa e
// grupo). Ajuste do wilton: MOLDURA destrava POR PONTOS (500-3000);
// BARRA DO NOME destrava por convites/divulgação. Loja premium é
// opção pras duas. Arte original em CSS animado nosso, respeita
// prefers-reduced-motion. Servidor valida; dono/Ana tudo liberado.
// Regra do wilton (2026-12-10): a COR BASE da moldura/barra é a cor
// do NÍVEL da pessoa (Iniciante cinza, Bronze, Prata, Ouro,
// Diamante azul, Lenda verde/amarelo) — a bordinha brilhante da
// mesma cor do nível; o efeito escolhido (fogo, gelo…) entra como
// brilho/acento por cima dessa base. Classes lvl-1..6 carregam as
// variáveis --lvl1/2/3/--lvlglow no CSS.
const CARD_FRAMES = [
  { id: 'padrao', label: 'Padrão', icon: '🌊', premium: false, followers: 0 },
  { id: 'fogo', label: 'Fogo', icon: '🔥', premium: true, price: 'R$ 4,99', followers: 10 },
  { id: 'gelo', label: 'Gelo', icon: '❄️', premium: true, price: 'R$ 4,99', followers: 25 },
  { id: 'raio', label: 'Raio roxo', icon: '⚡', premium: true, price: 'R$ 4,99', followers: 50 },
  { id: 'ouro', label: 'Ouro luxo', icon: '👑', premium: true, price: 'R$ 4,99', followers: 100 },
  { id: 'diamante', label: 'Diamante azul', icon: '💎', premium: true, price: 'R$ 4,99', followers: 250 },
  { id: 'brasil', label: 'Verde e amarelo Brasil', icon: '🇧🇷', premium: true, price: 'R$ 4,99', followers: 500 },
];
const NAME_BARS = [
  { id: 'padrao', label: 'Padrão', icon: '🌊', premium: false, invites: 0 },
  { id: 'fogo', label: 'Fogo', icon: '🔥', premium: true, price: 'R$ 4,99', invites: 3 },
  { id: 'gelo', label: 'Gelo', icon: '❄️', premium: true, price: 'R$ 4,99', invites: 5 },
  { id: 'raio', label: 'Raio roxo', icon: '⚡', premium: true, price: 'R$ 4,99', invites: 10 },
  { id: 'ouro', label: 'Ouro luxo', icon: '👑', premium: true, price: 'R$ 4,99', invites: 15 },
  { id: 'diamante', label: 'Diamante azul', icon: '💎', premium: true, price: 'R$ 4,99', invites: 20 },
  { id: 'brasil', label: 'Verde e amarelo Brasil', icon: '🇧🇷', premium: true, price: 'R$ 4,99', invites: 30 },
  // Halloween 🎃 (wilton, 2026-12-12): imagem aprovada igual (trava
  // de qualidade), varejo ou Pasta Halloween — sem convites.
  { id: 'halloween', label: 'Halloween', icon: '🎃', premium: true, price: 'R$ 4,99', invites: 0, shopOnly: true },
  // Natal 🎄 (wilton, 2026-12-12): imagem aprovada igual, varejo ou
  // Pacote Natal, sem convites; uso sazonal 24-28 dez, dono/Ana/VIPs sempre.
  { id: 'natal', label: 'Natal', icon: '🎄', premium: true, price: 'R$ 4,99', invites: 0, shopOnly: true, seasonal: 'natal' },
  // Ano Novo 🎆 (wilton, 2026-12-12): imagem aprovada igual, varejo ou
  // Pacote Ano Novo, sem convites; uso sazonal 31 dez-2 jan, dono/Ana/VIPs sempre.
  { id: 'ano-novo', label: 'Ano Novo', icon: '🎆', premium: true, price: 'R$ 4,99', invites: 0, shopOnly: true, seasonal: 'ano-novo' },
  { id: 'galaxia', label: 'Galáxia Premium', icon: '🌌', premium: true, price: 'R$ 4,99', invites: 0, shopOnly: true, packOnly: true },
  // Primavera 🌸🦋 (wilton, 2026-12-14): imagem aprovada igual, SÓ
  // por missão (postar 15 fotos) — não vende.
  { id: 'primavera', label: 'Primavera', icon: '🌸', premium: true, invites: 0, shopOnly: true, missionOnly: true },
  // Pacote Anime 🎌 (leão, 2026-12-23): arte aprovada nas pontas,
  // apelido da pessoa no centro; avulsa R$ 4,99 ou no pacote.
  { id: 'anime-sakura', label: 'Anime Sakura', icon: '🌸', premium: true, price: 'R$ 4,99', invites: 0, shopOnly: true, pack: '🎌 Pacote Anime', art: 'barra-anime-sakura.webp' },
  { id: 'anime-neon', label: 'Anime Neon Tóquio', icon: '🏮', premium: true, price: 'R$ 4,99', invites: 0, shopOnly: true, pack: '🎌 Pacote Anime', art: 'barra-anime-neon.webp' },
  { id: 'anime-samurai', label: 'Anime Samurai', icon: '⚔️', premium: true, price: 'R$ 4,99', invites: 0, shopOnly: true, pack: '🎌 Pacote Anime', art: 'barra-anime-samurai.webp' },
  { id: 'anime-fuji', label: 'Anime Monte Fuji', icon: '🗻', premium: true, price: 'R$ 4,99', invites: 0, shopOnly: true, pack: '🎌 Pacote Anime', art: 'barra-anime-fuji.webp' },
];
function cardFrameById(id) { return CARD_FRAMES.find((f) => f.id === id) || null; }
function nameBarById(id) { return NAME_BARS.find((f) => f.id === id) || null; }
function myInvitedCount() {
  const me = state.me;
  if (!me) return 0;
  if (me.invite && typeof me.invite.invitedCount === 'number') return me.invite.invitedCount;
  return me.invitedCount || 0;
}
function canUseCardFrame(frame) {
  if (!frame) return false;
  if (!frame.premium) return true; // padrão grátis pra todos
  const me = state.me;
  if (!me) return false;
  return hasFullAccess() || !!me.cardFramesUnlocked
    || (Array.isArray(me.ownedCardFrames) && me.ownedCardFrames.includes(frame.id))
    || (Array.isArray(me.unlockedCardFrames) && me.unlockedCardFrames.includes(frame.id))
    || (me.followersCount || 0) >= (frame.followers || 0);
}
const PRIMAVERA_MISSION_TEXT = 'Postar 15 fotos';
function primaveraMission() { return (state.me && state.me.primaveraMission) || null; }
function primaveraUnlocked() { const m = primaveraMission(); return hasFullAccess() || !!(m && m.unlocked); }
function primaveraProgressText() { const m = primaveraMission(); return m ? `${m.progress}/${m.goal}` : '0/15'; }
function canUseNameBar(bar) {
  if (!bar) return false;
  if (!bar.premium) return true;
  const me = state.me;
  if (!me) return false;
  if (!seasonalItemOpen(bar)) return false;
  if (bar.missionOnly) return primaveraUnlocked();
  return hasFullAccess() || !!me.nameBarsUnlocked
    || (Array.isArray(me.ownedNameBars) && me.ownedNameBars.includes(bar.id))
    || (Array.isArray(me.unlockedNameBars) && me.unlockedNameBars.includes(bar.id))
    || (!bar.shopOnly && myInvitedCount() >= (bar.invites || 0));
}
function currentCardFrame() {
  const f = state.me ? cardFrameById(state.me.cardFrame) : null;
  return (f && canUseCardFrame(f)) ? f : CARD_FRAMES[0];
}
function currentNameBar() {
  const f = state.me ? nameBarById(state.me.nameBar) : null;
  return (f && canUseNameBar(f)) ? f : NAME_BARS[0];
}
// Classe da moldura de qualquer pessoa (contato vê o efeito dela).
function cardFrameClass(user) {
  const f = user ? cardFrameById(user.cardFrame) : null;
  return 'card-frame frame-' + (f ? f.id : 'padrao') + ' lvl-' + levelOf(user);
}
// Classe da barra do nome com a cor base do nível da pessoa.
function nameBarClass(user) {
  const bar = user ? nameBarById(user.nameBar) : null;
  return bar && bar.id !== 'padrao' ? ` name-bar name-bar-${bar.id} lvl-${levelOf(user)}` : '';
}
function frameSub(frame, unlocked) {
  if (!frame.premium) return 'Grátis · padrão';
  if (unlocked) return hasFullAccess() ? 'Premium liberado' : 'Desbloqueada 👥';
  return `🔒 ${frame.followers} seguidores ou ${frame.price}`;
}
function barSub(bar, unlocked) {
  if (!bar.premium) return 'Grátis · padrão';
  if (unlocked) return hasFullAccess() ? 'Premium liberado' : 'Desbloqueada 🎁';
  const season = seasonalInfo(bar);
  if (season) {
    const owned = !!(state.me && Array.isArray(state.me.ownedNameBars)
      && state.me.ownedNameBars.includes(bar.id));
    return owned ? `${season.icon} Sua · libera ${season.short}` : `🔒 Loja ${bar.price} ou ${season.pack} · ${season.short}`;
  }
  if (bar.missionOnly) return `🔒 Missão Primavera: ${PRIMAVERA_MISSION_TEXT} (${primaveraProgressText()}) 🌸`;
  if (bar.packOnly) return '🔒 Só no Pacote Galáxia Premium completo 🌌';
  return bar.shopOnly ? `🔒 Loja ${bar.price} ou ${bar.pack || '🎃 Pasta Halloween'}` : `🔒 ${bar.invites} convidados ou ${bar.price}`;
}
function renderCardFramePicker() {
  const box = $('card-frame-picker');
  if (!box || !state.me) return;
  const current = currentCardFrame().id;
  box.innerHTML = CARD_FRAMES.map((frame) => {
    const locked = !canUseCardFrame(frame);
    return `
    <button type="button" class="background-option card-frame-option${current === frame.id ? ' selected' : ''}${locked ? ' locked' : ''}"
      data-card-frame="${frame.id}" aria-pressed="${current === frame.id}">
      <span class="frame-swatch card-frame frame-${frame.id} lvl-${levelOf(state.me)}" aria-hidden="true">${frame.icon}</span>
      <span class="background-name">${frame.icon} ${frame.label}</span>
      <span class="background-sub">${frameSub(frame, !locked)}</span>
    </button>`;
  }).join('');
}
function renderNameBarPicker() {
  const box = $('name-bar-picker');
  if (!box || !state.me) return;
  const current = currentNameBar().id;
  const nick = (state.me.nickname || 'seu apelido').slice(0, 24);
  box.innerHTML = NAME_BARS.map((bar) => {
    const locked = !canUseNameBar(bar);
    return `
    <button type="button" class="background-option name-bar-option${current === bar.id ? ' selected' : ''}${locked ? ' locked' : ''}"
      data-name-bar="${bar.id}" aria-pressed="${current === bar.id}">
      <span class="name-bar-preview"><span class="nick name-bar name-bar-${bar.id} lvl-${levelOf(state.me)}">${esc(nick)}</span></span>
      <span class="background-name">${bar.icon} ${bar.label}</span>
      <span class="background-sub">${barSub(bar, !locked)}</span>
    </button>`;
  }).join('');
}
// Trocar moldura/barra (Perfil e Loja 🛒 usam o mesmo caminho).
async function chooseCardFrame(frame) {
  if (!frame || !state.me) return false;
  if (!canUseCardFrame(frame)) {
    toast(`🔒 Moldura ${frame.label}: destrava com ${frame.followers} seguidores 👥 (você tem ${state.me.followersCount || 0}) ou na 🛒 Loja por ${frame.price}. Coloque no carrinho da Loja e pague no Pix!`);
    return false;
  }
  const previous = state.me.cardFrame;
  // Prévia imediata na paleta do perfil próprio: aplica já, salva depois.
  previewOwnFrame(frame.id);
  try {
    const data = await api('/api/me', { method: 'PATCH', body: { cardFrame: frame.id } });
    state.me = { ...state.me, ...data.user };
    syncOwnProfileStyle();
    renderMe();
    toast(`Moldura ${frame.label} no seu cartão! 🖼️`);
    return true;
  } catch (ex) {
    previewOwnFrame(previous);
    toast(ex.message);
    return false;
  }
}
async function chooseNameBar(bar) {
  if (!bar || !state.me) return false;
  if (!canUseNameBar(bar)) {
    const season = seasonalInfo(bar);
    const ownedSeasonal = !!season && state.me && Array.isArray(state.me.ownedNameBars)
      && state.me.ownedNameBars.includes(bar.id);
    toast(ownedSeasonal
      ? `${season.icon} A barra ${bar.label} já é sua! É de época: libera de ${season.long}. wilton, Ana e VIPs usam sempre!`
      : season
      ? `🔒 Barra ${bar.label}: é da 🛒 Loja por ${bar.price} ou vem no ${season.pack}, e o uso é sazonal, de ${season.long}. Coloque no carrinho da Loja e pague no Pix!`
      : bar.missionOnly
      ? `🔒 Barra ${bar.label} é do Pacote Primavera 🌸🦋, só por missão: ${PRIMAVERA_MISSION_TEXT} (${primaveraProgressText()}). Não vende! Veja em 🎯 Missões.`
      : bar.packOnly
      ? `🔒 Barra ${bar.label} só vem no 🌌 Pacote Galáxia Premium completo (tema + borda + barra + capa), na 🛒 Loja. Não vende separada!`
      : bar.shopOnly
      ? `🔒 Barra ${bar.label}: é da 🛒 Loja por ${bar.price} ou vem no ${bar.pack || '🎃 Pasta Halloween'}. Coloque no carrinho da Loja e pague no Pix!`
      : `🔒 Barra ${bar.label}: destrava com ${bar.invites} convidados pelo seu link 🎁 (você tem ${myInvitedCount()}) ou na 🛒 Loja por ${bar.price}. Coloque no carrinho da Loja e pague no Pix!`);
    return false;
  }
  const previous = state.me.nameBar;
  previewOwnBar(bar.id);
  try {
    const data = await api('/api/me', { method: 'PATCH', body: { nameBar: bar.id } });
    state.me = { ...state.me, ...data.user };
    syncOwnProfileStyle();
    renderMe();
    loadContacts(); // barra nova atrás do nome nos contatos também
    toast(`Barra ${bar.label} atrás do seu nome! 🏷️`);
    return true;
  } catch (ex) {
    previewOwnBar(previous);
    toast(ex.message);
    return false;
  }
}
// --- Listinha/paleta no canto do perfil próprio (wilton, 2026-12-10) ---
// Bolinhas das molduras 🖼️ e das barras 🏷️ flutuando no canto do
// cartão: toque aplica com prévia imediata e salva; bloqueada mostra
// cadeado e o requisito no toque. A cor de cada bolinha já vem com a
// base do nível da pessoa (lvl-1..6) + o acento do efeito.
function paletteDot(kind, item, currentId, locked, requirement) {
  const lvl = 'lvl-' + levelOf(state.me);
  const effectCls = kind === 'frame'
    ? `card-frame frame-${item.id} ${lvl}`
    : `name-bar name-bar-${item.id} ${lvl}`;
  const label = kind === 'frame' ? `Moldura ${item.label}` : `Barra do nome ${item.label}`;
  return `<button type="button" class="palette-dot ${effectCls}${currentId === item.id ? ' selected' : ''}${locked ? ' locked' : ''}"
    data-palette-${kind}="${item.id}" aria-pressed="${currentId === item.id}"
    title="${locked ? `🔒 ${label}: ${requirement}` : label}"
    aria-label="${locked ? `🔒 ${label}: ${requirement}` : label}">${item.icon}${locked ? '<span class="palette-lock" aria-hidden="true">🔒</span>' : ''}</button>`;
}
function ownProfilePaletteHtml() {
  if (!state.me) return '';
  const open = state.profilePaletteOpen !== false;
  const frameDots = CARD_FRAMES.map((frame) => paletteDot('frame', frame,
    currentCardFrame().id, !canUseCardFrame(frame),
    `${frame.followers} seguidores 👥 ou ${frame.price} na Loja`)).join('');
  const barDots = NAME_BARS.map((bar) => paletteDot('bar', bar,
    currentNameBar().id, !canUseNameBar(bar),
    bar.packOnly ? 'só no Pacote Galáxia Premium completo 🌌' : seasonalInfo(bar) ? `Loja ${bar.price} ou ${seasonalInfo(bar).pack} · ${seasonalInfo(bar).short}` : bar.shopOnly ? `Loja ${bar.price} ou ${bar.pack || '🎃 Pasta Halloween'}` : `${bar.invites} convidados 🎁 ou ${bar.price} na Loja`)).join('');
  return `<div class="profile-palette${open ? '' : ' closed'}">
    <button type="button" class="palette-toggle" data-palette-toggle
      aria-expanded="${open}" title="Listinha de molduras e barras"
      aria-label="Listinha de molduras e barras">🎨</button>
    ${open ? `<div class="palette-panel" role="group" aria-label="Molduras e barras do nome">
      <div class="palette-row"><span class="palette-kind" title="Moldura do cartão">🖼️</span>${frameDots}</div>
      <div class="palette-row"><span class="palette-kind" title="Barra do nome">🏷️</span>${barDots}</div>
      <p class="palette-note">Cor base do seu nível ${esc(levelNameOf(state.me))} · toque pra aplicar</p>
    </div>` : ''}
  </div>`;
}
// Prévia imediata no cartão do perfil próprio (sem esperar o servidor).
function previewOwnFrame(frameId) {
  const head = document.querySelector('#contact-profile-body .contact-profile-head');
  if (head && state.me) {
    head.className = 'contact-profile-head ' + cardFrameClass({ ...state.me, cardFrame: frameId });
  }
  const sheet = document.querySelector('#contact-profile-body .profile-sheet');
  if (sheet && state.me) {
    sheet.className = 'profile-sheet ' + cardFrameClass({ ...state.me, cardFrame: frameId });
  }
  document.querySelectorAll('[data-palette-frame]').forEach((btn) => {
    const on = btn.dataset.paletteFrame === frameId;
    btn.classList.toggle('selected', on);
    btn.setAttribute('aria-pressed', String(on));
  });
}
function previewOwnBar(barId) {
  const nick = document.querySelector('#contact-profile-body .contact-profile-name .nick');
  if (nick && state.me) {
    const fake = { ...state.me, nameBar: barId };
    nick.className = 'nick' + (state.me.nameColor ? ' name-' + state.me.nameColor : '') + nameBarClass(fake);
  }
  document.querySelectorAll('[data-palette-bar]').forEach((btn) => {
    const on = btn.dataset.paletteBar === barId;
    btn.classList.toggle('selected', on);
    btn.setAttribute('aria-pressed', String(on));
  });
}
// Depois de salvar, o perfil próprio aberto acompanha sem fechar a paleta.
function syncOwnProfileStyle() {
  const cp = state.contactProfile;
  if (!cp || !state.me || !cp.user || cp.user.id !== state.me.id) return;
  cp.user.cardFrame = state.me.cardFrame;
  cp.user.nameBar = state.me.nameBar;
  previewOwnFrame(currentCardFrame().id);
  previewOwnBar(currentNameBar().id);
}

function winkById(id) {
  if (typeof id !== 'string') return null;
  const key = LEGACY_WINK_KINDS[id] || id;
  return WINKS.find((w) => w.id === key) || null;
}
// === EMOJIS POR CATEGORIA (início — trecho testável isolado) ===
// Emojis da conversa por categoria, pedido do wilton em 2026-12-10:
// bandeiras, bichos, símbolos, números e característicos (rostinhos).
// Só texto Unicode no cliente, custo zero; tocar insere no campo.
const DM_EMOJI_CATEGORIES = [
  { id: 'rostinhos', label: 'Rostinhos', icon: '😀', emojis: '😀 😁 😂 🤣 😃 😄 😅 😆 😉 😊 😋 😎 😍 😘 🥰 😗 😙 😚 🙂 🤗 🤩 🤔 🤨 😐 😑 🙄 😏 😣 😥 😮 🤐 😯 😪 😫 🥱 😴 😌 😛 😜 😝 🤤 😒 😓 😔 😕 🙃 🤑 😲 ☹️ 🙁 😖 😞 😟 😤 😢 😭 😦 😧 😨 😩 🤯 😬 😰 😱 🥵 🥶 😳 🤪 😵 😡 😠 🤬 😷 🤒 🤕 🤢 🤮 🤧 😇 🥳 🥴 🥺 🤠 🤡 🤥 🤫 🤭 🧐 🤓 😈 👿 👹 👺 💀 👻 👽 🤖 💩 🙏 👍 👏 💪 👀'.split(' ') },
  { id: 'bichos', label: 'Bichos', icon: '🐶', emojis: '🐶 🐱 🐭 🐹 🐰 🦊 🐻 🐼 🐨 🐯 🦁 🐮 🐷 🐸 🐵 🙈 🙉 🙊 🐒 🐔 🐧 🐦 🐤 🦆 🦅 🦉 🦇 🐺 🐗 🐴 🦄 🐝 🐛 🦋 🐌 🐞 🐜 🦟 🦗 🕷️ 🦂 🐢 🐍 🦎 🦖 🦕 🐙 🦑 🦐 🦞 🦀 🐡 🐠 🐟 🐬 🐳 🐋 🦈 🐊 🐅 🐆 🦓 🦍 🦧 🐘 🦛 🦏 🐪 🐫 🦒 🦘 🐃 🐂 🐄 🐎 🐖 🐏 🐑 🦙 🐐 🦌 🐕 🐩 🦮 🐈 🐓 🦃 🦚 🦜 🦢 🦩 🕊️ 🐇 🦝 🦨 🦦 🦥 🐁 🐀 🐿️ 🦔 🐾'.split(' ') },
  { id: 'bandeiras', label: 'Bandeiras', icon: '🚩', emojis: '🇧🇷 🇵🇹 🇦🇷 🇺🇾 🇵🇾 🇧🇴 🇨🇱 🇵🇪 🇨🇴 🇻🇪 🇲🇽 🇺🇸 🇨🇦 🇬🇧 🇮🇪 🇫🇷 🇪🇸 🇮🇹 🇩🇪 🇳🇱 🇧🇪 🇨🇭 🇦🇹 🇵🇱 🇷🇺 🇺🇦 🇹🇷 🇬🇷 🇸🇪 🇳🇴 🇩🇰 🇫🇮 🇯🇵 🇰🇷 🇨🇳 🇮🇳 🇦🇺 🇳🇿 🇿🇦 🇳🇬 🇪🇬 🇲🇦 🇮🇱 🇸🇦 🇦🇪 🇮🇩 🇹🇭 🇻🇳 🇵🇭 🇲🇾 🇸🇬 🏁 🚩 🏳️ 🏴 🏳️‍🌈 🏴‍☠️'.split(' ') },
  { id: 'simbolos', label: 'Símbolos', icon: '🔣', emojis: '❤️ 🧡 💛 💚 💙 💜 🖤 🤍 🤎 💔 ❣️ 💕 💞 💓 💗 💖 💘 💝 💟 ⭐ 🌟 ✨ ⚡ 🔥 💧 🌈 ☀️ 🌙 ☁️ ❄️ ☃️ ⛄ 🎵 🎶 ♠ ♥ ♦ ♣ ☮️ ✝️ ☪️ 🕉️ ☸️ ✡️ 🔯 🕎 ☯️ ☦️ 🛐 ⛎ ♈ ♉ ♊ ♋ ♌ ♍ ♎ ♏ ♐ ♑ ♒ ♓ 🆔 ⚛️ ☢️ ☣️ 📴 📳 ✴️ 🆚 💮 🈴 🈵 🈹 🈲 🅰️ 🅱️ 🆎 🆑 🅾️ 🆘 ❌ ⭕ 🛑 ⛔ 📛 🚫 💯 💢 ♨️ 🚷 🚯 🚳 🚱 🔞 📵 🚭 ❗ ❕ ❓ ❔ ‼️ ⁉️ 🔅 🔆 〽️ ⚠️ 🚸 🔱 ⚜️ 🔰 ♻️ ✅ 💹 ❇️ ✳️ ❎ 🌐 💠 Ⓜ️ 🌀 💤 🏧 🚾 ♿ 🅿️ 🛂 🛃 🛄 🛅 🚹 🚺 🚼 ⚧️ 🚻 🚮 🎦 📶 🔣 ℹ️ 🔤 🔡 🔠 🆖 🆗 🆙 🆒 🆕 🆓 ➕ ➖ ➗ ✖️ 🟰 ♾️ 💲 💱 ™️ ©️ ®️'.split(' ') },
  { id: 'numeros', label: 'Números', icon: '🔢', emojis: '0️⃣ 1️⃣ 2️⃣ 3️⃣ 4️⃣ 5️⃣ 6️⃣ 7️⃣ 8️⃣ 9️⃣ 🔟 #️⃣ *️⃣ 🔢 ① ② ③ ④ ⑤ ⑥ ⑦ ⑧ ⑨ ⑩ ½ ¼ ¾ 🕐 🕑 🕒 🕓 🕔 🕕 🕖 🕗 🕘 🕙 🕚 🕛 🕜 🕝 🕞 🕟 🕠 🕡 🕢 🕣 🕤 🕥 🕦 🕧'.split(' ') },
];
function dmEmojiCategory(id) {
  return DM_EMOJI_CATEGORIES.find((c) => c.id === id) || DM_EMOJI_CATEGORIES[0];
}
// Acrescenta o emoji ao texto sem passar do limite e sem cortar um
// emoji no meio (par substituto) quando o campo está quase cheio.
function appendDmEmoji(text, emoji, maxLen) {
  const base = typeof text === 'string' ? text : '';
  const add = typeof emoji === 'string' ? emoji : '';
  const limit = Number.isFinite(maxLen) && maxLen > 0 ? maxLen : 2000;
  if (!add || base.length + add.length > limit) return base.slice(0, limit);
  return base + add;
}
// === EMOJIS POR CATEGORIA (fim) ===
// Figurinhas em pastas/kits por personagem (wilton, 2026-12-10):
// ChamaNego, Futebol e Urbana (periferia, frases do cotidiano,
// desenho original, aprovada pelo wilton em 2026-12-11) livres
// para todos; Gato Nv2, Cachorro Nv3, Sapo Nv4 por
// nível/missão; Menina Nv3. Pastas por país (Japão, Tailândia,
// Vietnã, Filipinas, Coreia, China, Indonésia, Brasil, México,
// EUA, Mongólia, Chile) e as masculinas 🧢 (Brasil, Japão,
// Tailândia, Vietnã, Coreia, China) são PAGAS: R$ 4,99 a pasta,
// Halloween é de missão (Nv4 Ouro), não paga. Natal e Ano Novo são
// SAZONAIS: liberados de acordo com os dias deles, grátis na época
// (Natal 24–28/dez, libera só dia 24; Ano Novo 31/dez–2/jan). Fora da
// época, 🔒 com a data de liberação. Servidor valida igual.
// Signos ✨ realistas/adultos: NÃO é pasta — cada signo é vendido
// pela UNIDADE na Loja (R$ 1,99 cada, mesmo valor pra todos); o signo
// do aniversário é presente 🎂. No painel só os comprados + presente.
// Heróis: pasta paga ANIMADA, sem nomes na arte; herói do megafone
// é amostra grátis, os outros 7 pagos. Cada herói se mexe (CSS) e,
// ao mandar/receber na conversa, lança o poder em tela cheia por
// ~2,5s (fogo incendeia e apaga, gelo congela, raio pisca...).
// aviso honesto de compra pelo app em breve. Dono e Ana: tudo liberado.
const STICKER_KITS = [
  { id: 'boas-vindas', label: '📣 ChamaNego', minLevel: 1 },
  { id: 'futebol', label: '⚽ Futebol', minLevel: 1 },
  { id: 'urbana', label: '🔥 Urbana', minLevel: 1 },
  { id: 'gato', label: '🐱 Gato', minLevel: 2 },
  { id: 'cachorro', label: '🐶 Cachorro', minLevel: 3 },
  { id: 'sapo', label: '🐸 Sapo', minLevel: 4 },
  { id: 'menina', label: '💖 Menina', minLevel: 3 },
  { id: 'japao', label: '🇯🇵 Japão', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'tailandia', label: '🇹🇭 Tailândia', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'vietna', label: '🇻🇳 Vietnã', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'filipinas', label: '🇵🇭 Filipinas', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'coreia', label: '🇰🇷 Coreia', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'china', label: '🇨🇳 China', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'indonesia', label: '🇮🇩 Indonésia', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'brasil', label: '🇧🇷 Brasil', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'mexico', label: '🇲🇽 México', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'eua', label: '🇺🇸 EUA', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'mongolia', label: '🇲🇳 Mongólia', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'chile', label: '🇨🇱 Chile', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'brasil-menino', label: '🇧🇷 Brasil 🧢', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'japao-menino', label: '🇯🇵 Japão 🧢', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'tailandia-menino', label: '🇹🇭 Tailândia 🧢', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'vietna-menino', label: '🇻🇳 Vietnã 🧢', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'coreia-menino', label: '🇰🇷 Coreia 🧢', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'china-menino', label: '🇨🇳 China 🧢', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'israel', label: '🇮🇱 Israel', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'israel-menino', label: '🇮🇱 Israel 🧢', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'halloween', label: '🎃 Halloween', minLevel: 4 },
  { id: 'natal', label: '🎄 Natal', minLevel: 1, seasonal: { start: [12, 24], end: [12, 28], seasonLabel: '24 a 28 de dezembro', shortLabel: '24–28 dez', opensLabel: '24 de dezembro' } },
  { id: 'ano-novo', label: '🥂 Ano Novo', minLevel: 1, seasonal: { start: [12, 31], end: [1, 2], seasonLabel: '31 de dezembro a 2 de janeiro', shortLabel: '31 dez–2 jan', opensLabel: '31 de dezembro' } },
  { id: 'herois', label: '🦸 Heróis', minLevel: 1, paid: true, price: 'R$ 4,99', animated: true },
  { id: 'carros', label: '🏎️ Carros Neon', minLevel: 1, paid: true, price: 'R$ 7,99', animated: true },
  // Pacote Anime 🎌 (leão, 2026-12-23): 36 figurinhas aprovadas;
  // pasta avulsa R$ 4,99 ou dentro do pacote completo R$ 14,99.
  { id: 'anime', label: '🎌 Anime', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'meus-signos', label: '✨ Meus signos', minLevel: 1, signos: true },
];
const STICKERS = [
  { id: 'oi', label: 'Oi!', file: 'sticker-oi.webp', kit: 'boas-vindas', minLevel: 1 },
  { id: 'ououou', label: 'OU OU OU!', file: 'sticker-ououou.webp', kit: 'boas-vindas', minLevel: 1 },
  { id: 'chama-ai', label: 'Chama aí!', file: 'sticker-chama-ai.webp', kit: 'boas-vindas', minLevel: 1 },
  { id: 'to-online', label: 'Tô online', file: 'sticker-to-online.webp', kit: 'boas-vindas', minLevel: 1 },
  { id: 'saudades', label: 'Saudades', file: 'sticker-saudades.webp', kit: 'boas-vindas', minLevel: 1 },
  { id: 'kkkk', label: 'Kkkk', file: 'sticker-kkkk.webp', kit: 'boas-vindas', minLevel: 1 },
  { id: 'boa-noite', label: 'Boa noite', file: 'sticker-boa-noite.webp', kit: 'boas-vindas', minLevel: 1 },
  { id: 'te-amo', label: 'Te amo', file: 'sticker-te-amo.webp', kit: 'boas-vindas', minLevel: 1 },
  { id: 'futebol-gol', label: 'Gooool! É nosso!', file: 'sticker-futebol-gol.webp', kit: 'futebol', minLevel: 1 },
  { id: 'futebol-rapidez', label: 'Rapidez é tudo!', file: 'sticker-futebol-rapidez.webp', kit: 'futebol', minLevel: 1 },
  { id: 'futebol-trofeu', label: 'A gente merece!', file: 'sticker-futebol-trofeu.webp', kit: 'futebol', minLevel: 1 },
  { id: 'futebol-apita-falta', label: 'Apita que é falta!', file: 'sticker-futebol-apita-falta.webp', kit: 'futebol', minLevel: 1 },
  { id: 'futebol-gato-rindo', label: 'Isso é impossível!', file: 'sticker-futebol-gato-rindo.webp', kit: 'futebol', minLevel: 1 },
  { id: 'futebol-cachorro-tranquilo', label: 'Tô tranquilo aqui!', file: 'sticker-futebol-cachorro-tranquilo.webp', kit: 'futebol', minLevel: 1 },
  { id: 'futebol-sapo-pensando', label: 'Hum… e agora?', file: 'sticker-futebol-sapo-pensando.webp', kit: 'futebol', minLevel: 1 },
  { id: 'futebol-chama-todo-mundo', label: 'Chama todo mundo!', file: 'sticker-futebol-chama-todo-mundo.webp', kit: 'futebol', minLevel: 1 },
  { id: 'urbana-chama-ai', label: 'Chama aí!', file: 'sticker-urbana-chama-ai.webp', kit: 'urbana', minLevel: 1 },
  { id: 'urbana-pega-a-visao', label: 'Pega a visão', file: 'sticker-urbana-pega-a-visao.webp', kit: 'urbana', minLevel: 1 },
  { id: 'urbana-cotidiano', label: 'No cotidiano a gente faz acontecer', file: 'sticker-urbana-cotidiano.webp', kit: 'urbana', minLevel: 1 },
  { id: 'urbana-tudo-vai-melhorar', label: 'Tudo vai melhorar', file: 'sticker-urbana-tudo-vai-melhorar.webp', kit: 'urbana', minLevel: 1 },
  { id: 'urbana-corre-pelo-certo', label: 'Corre pelo certo', file: 'sticker-urbana-corre-pelo-certo.webp', kit: 'urbana', minLevel: 1 },
  { id: 'urbana-gratidao', label: 'Hoje é dia de gratidão', file: 'sticker-urbana-gratidao.webp', kit: 'urbana', minLevel: 1 },
  { id: 'urbana-acredita-no-processo', label: 'Acredita no processo', file: 'sticker-urbana-acredita-no-processo.webp', kit: 'urbana', minLevel: 1 },
  { id: 'urbana-tamo-junto', label: 'Tamo junto sempre', file: 'sticker-urbana-tamo-junto.webp', kit: 'urbana', minLevel: 1 },
  { id: 'urbana-respeita-trajetoria', label: 'Respeita minha trajetória', file: 'sticker-urbana-respeita-trajetoria.webp', kit: 'urbana', minLevel: 1 },
  { id: 'urbana-boa-vibracao', label: 'Só boa vibração', file: 'sticker-urbana-boa-vibracao.webp', kit: 'urbana', minLevel: 1 },
  { id: 'urbana-fe-no-que-vem', label: 'Fé no que vem aí', file: 'sticker-urbana-fe-no-que-vem.webp', kit: 'urbana', minLevel: 1 },
  { id: 'urbana-periferia-e-raiz', label: 'Periferia é raiz', file: 'sticker-urbana-periferia-e-raiz.webp', kit: 'urbana', minLevel: 1 },
  { id: 'urbana-e-ai-ta-onde', label: 'E aí, tá onde?', file: 'sticker-urbana-e-ai-ta-onde.webp', kit: 'urbana', minLevel: 1 },
  { id: 'urbana-ja-comeu-hoje', label: 'Já comeu hoje?', file: 'sticker-urbana-ja-comeu-hoje.webp', kit: 'urbana', minLevel: 1 },
  { id: 'urbana-ta-maluco', label: 'Tá maluco é?', file: 'sticker-urbana-ta-maluco.webp', kit: 'urbana', minLevel: 1 },
  { id: 'urbana-fica-de-boa', label: 'Fica de boa', file: 'sticker-urbana-fica-de-boa.webp', kit: 'urbana', minLevel: 1 },
  { id: 'urbana-so-bora', label: 'Só bora!', file: 'sticker-urbana-so-bora.webp', kit: 'urbana', minLevel: 1 },
  { id: 'urbana-ta-ligado', label: 'Tá ligado?', file: 'sticker-urbana-ta-ligado.webp', kit: 'urbana', minLevel: 1 },
  { id: 'urbana-chama-no-pix', label: 'Chama no Pix', file: 'sticker-urbana-chama-no-pix.webp', kit: 'urbana', minLevel: 1 },
  { id: 'urbana-deus-abencoe', label: 'Deus abençoe', file: 'sticker-urbana-deus-abencoe.webp', kit: 'urbana', minLevel: 1 },
  { id: 'urbana-respeita-o-corre', label: 'Respeita o corre', file: 'sticker-urbana-respeita-o-corre.webp', kit: 'urbana', minLevel: 1 },
  { id: 'urbana-quem-e-cria-sabe', label: 'Quem é cria sabe', file: 'sticker-urbana-quem-e-cria-sabe.webp', kit: 'urbana', minLevel: 1 },
  { id: 'urbana-salve', label: 'Salve!', file: 'sticker-urbana-salve.webp', kit: 'urbana', minLevel: 1 },
  { id: 'urbana-vixe-maria', label: 'Vixe Maria!', file: 'sticker-urbana-vixe-maria.webp', kit: 'urbana', minLevel: 1 },
  { id: 'urbana-deixa-disso', label: 'Deixa disso', file: 'sticker-urbana-deixa-disso.webp', kit: 'urbana', minLevel: 1 },
  { id: 'urbana-hoje-tem-churras', label: 'Hoje tem churras!', file: 'sticker-urbana-hoje-tem-churras.webp', kit: 'urbana', minLevel: 1 },
  { id: 'urbana-to-so-o-po', label: 'Tô só o pó…', file: 'sticker-urbana-to-so-o-po.webp', kit: 'urbana', minLevel: 1 },
  { id: 'urbana-segunda-de-novo', label: 'Segunda de novo?', file: 'sticker-urbana-segunda-de-novo.webp', kit: 'urbana', minLevel: 1 },
  { id: 'urbana-bora-pra-laje', label: 'Bora pra laje?', file: 'sticker-urbana-bora-pra-laje.webp', kit: 'urbana', minLevel: 1 },
  { id: 'urbana-fez-o-que-hoje', label: 'Fez o que hoje?', file: 'sticker-urbana-fez-o-que-hoje.webp', kit: 'urbana', minLevel: 1 },
  { id: 'urbana-sem-mimimi', label: 'Sem mimimi', file: 'sticker-urbana-sem-mimimi.webp', kit: 'urbana', minLevel: 1 },
  { id: 'urbana-tudo-nosso', label: 'Tudo nosso!', file: 'sticker-urbana-tudo-nosso.webp', kit: 'urbana', minLevel: 1 },
  { id: 'urbana-amanha-outro-dia', label: 'Amanhã é outro dia', file: 'sticker-urbana-amanha-outro-dia.webp', kit: 'urbana', minLevel: 1 },
  { id: 'urbana-to-de-folga', label: 'Tô de folga hoje', file: 'sticker-urbana-to-de-folga.webp', kit: 'urbana', minLevel: 1 },
  { id: 'urbana-so-o-basico', label: 'Só o básico', file: 'sticker-urbana-so-o-basico.webp', kit: 'urbana', minLevel: 1 },
  { id: 'urbana-chama-ai-megafone', label: 'Chama aí!', file: 'sticker-urbana-chama-ai-megafone.webp', kit: 'urbana', minLevel: 1 },
  { id: 'gato-rindo', label: 'Tô rindo muito!', file: 'sticker-gato-rindo.webp', kit: 'gato', minLevel: 2 },
  { id: 'gato-apaixonado', label: 'Tô apaixonado!', file: 'sticker-gato-apaixonado.webp', kit: 'gato', minLevel: 2 },
  { id: 'gato-bravo', label: 'Tô muito bravo!', file: 'sticker-gato-bravo.webp', kit: 'gato', minLevel: 2 },
  { id: 'gato-soneca', label: 'Zzz… só mais 5 min', file: 'sticker-gato-soneca.webp', kit: 'gato', minLevel: 2 },
  { id: 'gato-de-boa', label: 'Só de boa!', file: 'sticker-gato-de-boa.webp', kit: 'gato', minLevel: 2 },
  { id: 'gato-consegui', label: 'Aeeee! Consegui!', file: 'sticker-gato-consegui.webp', kit: 'gato', minLevel: 2 },
  { id: 'gato-nao-aguento', label: 'Não aguento!', file: 'sticker-gato-nao-aguento.webp', kit: 'gato', minLevel: 2 },
  { id: 'gato-te-amo', label: 'Te amo!', file: 'sticker-gato-te-amo.webp', kit: 'gato', minLevel: 2 },
  { id: 'cachorro-de-boa', label: 'Só de boa', file: 'sticker-cachorro-de-boa.webp', kit: 'cachorro', minLevel: 3 },
  { id: 'cachorro-rindo', label: 'Rindo à toa', file: 'sticker-cachorro-rindo.webp', kit: 'cachorro', minLevel: 3 },
  { id: 'cachorro-apaixonado', label: 'Apaixonado', file: 'sticker-cachorro-apaixonado.webp', kit: 'cachorro', minLevel: 3 },
  { id: 'cachorro-nao-perturba', label: 'Não me perturba!', file: 'sticker-cachorro-nao-perturba.webp', kit: 'cachorro', minLevel: 3 },
  { id: 'cachorro-soneca', label: 'Hora da soneca', file: 'sticker-cachorro-soneca.webp', kit: 'cachorro', minLevel: 3 },
  { id: 'cachorro-gol', label: 'É goool!', file: 'sticker-cachorro-gol.webp', kit: 'cachorro', minLevel: 3 },
  { id: 'cachorro-lanche', label: 'Hora do lanche', file: 'sticker-cachorro-lanche.webp', kit: 'cachorro', minLevel: 3 },
  { id: 'cachorro-te-amo', label: 'Te amo!', file: 'sticker-cachorro-te-amo.webp', kit: 'cachorro', minLevel: 3 },
  { id: 'sapo-pensando', label: 'Deixa eu pensar…', file: 'sticker-sapo-pensando.webp', kit: 'sapo', minLevel: 4 },
  { id: 'sapo-kkkk', label: 'Kkkk muito bom!', file: 'sticker-sapo-kkkk.webp', kit: 'sapo', minLevel: 4 },
  { id: 'sapo-apaixonado', label: 'Tô apaixonado!', file: 'sticker-sapo-apaixonado.webp', kit: 'sapo', minLevel: 4 },
  { id: 'sapo-saco-cheio', label: 'Tô de saco cheio!', file: 'sticker-sapo-saco-cheio.webp', kit: 'sapo', minLevel: 4 },
  { id: 'sapo-soninho', label: 'Zzz… soninho bom', file: 'sticker-sapo-soninho.webp', kit: 'sapo', minLevel: 4 },
  { id: 'sapo-opa', label: 'Opa! Que isso?!', file: 'sticker-sapo-opa.webp', kit: 'sapo', minLevel: 4 },
  { id: 'sapo-consegui', label: 'Consegui! Êêê!', file: 'sticker-sapo-consegui.webp', kit: 'sapo', minLevel: 4 },
  { id: 'sapo-te-adoro', label: 'Te adoro!', file: 'sticker-sapo-te-adoro.webp', kit: 'sapo', minLevel: 4 },
  { id: 'menina-oi', label: 'Oi!', file: 'sticker-menina-oi.webp', kit: 'menina', minLevel: 3 },
  { id: 'menina-bom-dia', label: 'Bom dia', file: 'sticker-menina-bom-dia.webp', kit: 'menina', minLevel: 3 },
  { id: 'menina-boa-noite', label: 'Boa noite', file: 'sticker-menina-boa-noite.webp', kit: 'menina', minLevel: 3 },
  { id: 'menina-te-amo', label: 'Te amo', file: 'sticker-menina-te-amo.webp', kit: 'menina', minLevel: 3 },
  { id: 'menina-chorando', label: 'Chorando…', file: 'sticker-menina-chorando.webp', kit: 'menina', minLevel: 3 },
  { id: 'menina-ta-bom', label: 'Tá bom!', file: 'sticker-menina-ta-bom.webp', kit: 'menina', minLevel: 3 },
  { id: 'menina-ok', label: 'Ok!', file: 'sticker-menina-ok.webp', kit: 'menina', minLevel: 3 },
  { id: 'menina-entendi', label: 'Entendi…', file: 'sticker-menina-entendi.webp', kit: 'menina', minLevel: 3 },
  { id: 'menina-to-brava', label: 'Tô brava!', file: 'sticker-menina-to-brava.webp', kit: 'menina', minLevel: 3 },
  { id: 'menina-vergonha', label: 'Vergonha >.<', file: 'sticker-menina-vergonha.webp', kit: 'menina', minLevel: 3 },
  { id: 'menina-por-favor', label: 'Por favor?', file: 'sticker-menina-por-favor.webp', kit: 'menina', minLevel: 3 },
  { id: 'menina-obrigada', label: 'Obrigada!', file: 'sticker-menina-obrigada.webp', kit: 'menina', minLevel: 3 },
  { id: 'menina-saudade', label: 'Saudade…', file: 'sticker-menina-saudade.webp', kit: 'menina', minLevel: 3 },
  { id: 'menina-delicia', label: 'Hmm, delícia!', file: 'sticker-menina-delicia.webp', kit: 'menina', minLevel: 3 },
  { id: 'menina-kkkkk', label: 'Kkkkk', file: 'sticker-menina-kkkkk.webp', kit: 'menina', minLevel: 3 },
  { id: 'menina-sono', label: 'Tô com sono…', file: 'sticker-menina-sono.webp', kit: 'menina', minLevel: 3 },
  { id: 'menina-cafe', label: 'Pausa pro café', file: 'sticker-menina-cafe.webp', kit: 'menina', minLevel: 3 },
  { id: 'menina-estudando', label: 'Estudando…', file: 'sticker-menina-estudando.webp', kit: 'menina', minLevel: 3 },
  { id: 'menina-desculpa', label: 'Desculpa!', file: 'sticker-menina-desculpa.webp', kit: 'menina', minLevel: 3 },
  { id: 'menina-consegui', label: 'Consegui!', file: 'sticker-menina-consegui.webp', kit: 'menina', minLevel: 3 },  { id: 'japao-chorando', label: 'Snif… tô triste', file: 'sticker-japao-chorando.webp', kit: 'japao', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'japao-alegre', label: 'Kkkk muito bom!', file: 'sticker-japao-alegre.webp', kit: 'japao', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'japao-autoestima', label: 'Eu sou incrível!', file: 'sticker-japao-autoestima.webp', kit: 'japao', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'japao-beijo', label: 'Um beijo pra você!', file: 'sticker-japao-beijo.webp', kit: 'japao', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'japao-apaixonada', label: 'Amo você!', file: 'sticker-japao-apaixonada.webp', kit: 'japao', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'japao-brava', label: 'Grr! Que raiva!', file: 'sticker-japao-brava.webp', kit: 'japao', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'japao-vergonha', label: 'Ai… que vergonha…', file: 'sticker-japao-vergonha.webp', kit: 'japao', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'japao-coracao', label: 'Você é especial!', file: 'sticker-japao-coracao.webp', kit: 'japao', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'tailandia-chorando', label: 'Snif… não acredito!', file: 'sticker-tailandia-chorando.webp', kit: 'tailandia', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'tailandia-alegre', label: 'Kkkk amei isso!', file: 'sticker-tailandia-alegre.webp', kit: 'tailandia', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'tailandia-autoestima', label: 'Sou incrível, né?', file: 'sticker-tailandia-autoestima.webp', kit: 'tailandia', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'tailandia-beijo', label: 'Um beijo pra você!', file: 'sticker-tailandia-beijo.webp', kit: 'tailandia', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'tailandia-apaixonada', label: 'Tô apaixonada!', file: 'sticker-tailandia-apaixonada.webp', kit: 'tailandia', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'tailandia-brava', label: 'Tô bravinha!', file: 'sticker-tailandia-brava.webp', kit: 'tailandia', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'tailandia-vergonha', label: 'Ai, fiquei com vergonha…', file: 'sticker-tailandia-vergonha.webp', kit: 'tailandia', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'tailandia-coracao', label: 'Coração pra você!', file: 'sticker-tailandia-coracao.webp', kit: 'tailandia', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'vietna-chorando', label: 'Snif… tô sensível', file: 'sticker-vietna-chorando.webp', kit: 'vietna', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'vietna-alegre', label: 'Morrendo de rir!', file: 'sticker-vietna-alegre.webp', kit: 'vietna', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'vietna-autoestima', label: 'Eu sou o momento', file: 'sticker-vietna-autoestima.webp', kit: 'vietna', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'vietna-beijo', label: 'Um beijo pra você', file: 'sticker-vietna-beijo.webp', kit: 'vietna', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'vietna-apaixonada', label: 'Tô apaixonadaaa', file: 'sticker-vietna-apaixonada.webp', kit: 'vietna', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'vietna-brava', label: 'Tô brava sim!', file: 'sticker-vietna-brava.webp', kit: 'vietna', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'vietna-vergonha', label: 'Ai, fiquei vermelha…', file: 'sticker-vietna-vergonha.webp', kit: 'vietna', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'vietna-coracao', label: 'Te mando um coração pra você', file: 'sticker-vietna-coracao.webp', kit: 'vietna', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'filipinas-chorando', label: 'Snif… que tristeza', file: 'sticker-filipinas-chorando.webp', kit: 'filipinas', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'filipinas-alegre', label: 'Haha, que alegria!', file: 'sticker-filipinas-alegre.webp', kit: 'filipinas', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'filipinas-autoestima', label: 'Só sucesso!', file: 'sticker-filipinas-autoestima.webp', kit: 'filipinas', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'filipinas-beijo', label: 'Beijinho pra você!', file: 'sticker-filipinas-beijo.webp', kit: 'filipinas', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'filipinas-apaixonada', label: 'Tô apaixonada!', file: 'sticker-filipinas-apaixonada.webp', kit: 'filipinas', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'filipinas-brava', label: 'Tô brava, tá?!', file: 'sticker-filipinas-brava.webp', kit: 'filipinas', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'filipinas-vergonha', label: 'Ai, que vergonha…', file: 'sticker-filipinas-vergonha.webp', kit: 'filipinas', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'filipinas-coracao', label: 'Coração das Filipinas!', file: 'sticker-filipinas-coracao.webp', kit: 'filipinas', minLevel: 1, paid: true, price: 'R$ 4,99' },  { id: 'halloween-vampiro', label: 'Só apareço depois das 18h!', file: 'sticker-halloween-vampiro.webp', kit: 'halloween', minLevel: 4 },
  { id: 'coreia-chorando', label: 'Snif… tô chorando…', file: 'sticker-coreia-chorando.webp', kit: 'coreia', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'coreia-alegre', label: 'HAHAHA ai, amei!', file: 'sticker-coreia-alegre.webp', kit: 'coreia', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'coreia-autoestima', label: 'Sou coreana, né?', file: 'sticker-coreia-autoestima.webp', kit: 'coreia', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'coreia-beijo', label: 'Beijos da Coreia!', file: 'sticker-coreia-beijo.webp', kit: 'coreia', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'coreia-apaixonada', label: 'Tô apaixonada!', file: 'sticker-coreia-apaixonada.webp', kit: 'coreia', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'coreia-brava', label: 'Tô brava, tá?!', file: 'sticker-coreia-brava.webp', kit: 'coreia', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'coreia-vergonha', label: 'Ai, que vergonha…', file: 'sticker-coreia-vergonha.webp', kit: 'coreia', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'coreia-coracao', label: 'Te amo, chama aí!', file: 'sticker-coreia-coracao.webp', kit: 'coreia', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'china-chorando', label: 'Snif… não aguento…', file: 'sticker-china-chorando.webp', kit: 'china', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'china-alegre', label: 'Kkkk ai, que bom!', file: 'sticker-china-alegre.webp', kit: 'china', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'china-autoestima', label: 'Sou eu mesma, querida!', file: 'sticker-china-autoestima.webp', kit: 'china', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'china-beijo', label: 'Um beijinho pra você!', file: 'sticker-china-beijo.webp', kit: 'china', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'china-apaixonada', label: 'Tô apaixonada!', file: 'sticker-china-apaixonada.webp', kit: 'china', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'china-brava', label: 'Agora eu fiquei brava!', file: 'sticker-china-brava.webp', kit: 'china', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'china-vergonha', label: 'Ai… fiquei sem jeito', file: 'sticker-china-vergonha.webp', kit: 'china', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'china-coracao', label: 'Pra você, com carinho!', file: 'sticker-china-coracao.webp', kit: 'china', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'indonesia-chorando', label: 'Snif… tô muito triste…', file: 'sticker-indonesia-chorando.webp', kit: 'indonesia', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'indonesia-alegre', label: 'Kkkk muito bom!', file: 'sticker-indonesia-alegre.webp', kit: 'indonesia', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'indonesia-autoestima', label: 'Confiante sempre!', file: 'sticker-indonesia-autoestima.webp', kit: 'indonesia', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'indonesia-beijo', label: 'Um beijo pra você!', file: 'sticker-indonesia-beijo.webp', kit: 'indonesia', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'indonesia-apaixonada', label: 'Amo você!', file: 'sticker-indonesia-apaixonada.webp', kit: 'indonesia', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'indonesia-brava', label: 'Tô brava, tá?!', file: 'sticker-indonesia-brava.webp', kit: 'indonesia', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'indonesia-vergonha', label: 'Ai, que vergonha…', file: 'sticker-indonesia-vergonha.webp', kit: 'indonesia', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'indonesia-coracao', label: 'Feito pra você!', file: 'sticker-indonesia-coracao.webp', kit: 'indonesia', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'brasil-chorando', label: 'Chorando aqui…', file: 'sticker-brasil-chorando.webp', kit: 'brasil', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'brasil-alegre', label: 'HAHAHA MORRI!', file: 'sticker-brasil-alegre.webp', kit: 'brasil', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'brasil-autoestima', label: 'Sou eu mesma!', file: 'sticker-brasil-autoestima.webp', kit: 'brasil', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'brasil-beijo', label: 'Um beijo pra você!', file: 'sticker-brasil-beijo.webp', kit: 'brasil', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'brasil-apaixonada', label: 'Ai, tô apaixonada…', file: 'sticker-brasil-apaixonada.webp', kit: 'brasil', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'brasil-brava', label: 'Tá de palhaçada?!', file: 'sticker-brasil-brava.webp', kit: 'brasil', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'brasil-vergonha', label: 'Ai, que vergonha…', file: 'sticker-brasil-vergonha.webp', kit: 'brasil', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'brasil-coracao', label: 'Toma meu coração!', file: 'sticker-brasil-coracao.webp', kit: 'brasil', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'mexico-chorando', label: 'Chorando tudo de novo…', file: 'sticker-mexico-chorando.webp', kit: 'mexico', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'mexico-alegre', label: 'Rindo à toa!', file: 'sticker-mexico-alegre.webp', kit: 'mexico', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'mexico-autoestima', label: 'Eu sou o México!', file: 'sticker-mexico-autoestima.webp', kit: 'mexico', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'mexico-beijo', label: 'Um beijo pra você!', file: 'sticker-mexico-beijo.webp', kit: 'mexico', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'mexico-apaixonada', label: 'Tô apaixonada…', file: 'sticker-mexico-apaixonada.webp', kit: 'mexico', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'mexico-brava', label: 'Tá de brincadeira?!', file: 'sticker-mexico-brava.webp', kit: 'mexico', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'mexico-vergonha', label: 'Vergonha alheia…', file: 'sticker-mexico-vergonha.webp', kit: 'mexico', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'mexico-coracao', label: 'Te amo, caramba!', file: 'sticker-mexico-coracao.webp', kit: 'mexico', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'eua-chorando', label: 'Chorando nos EUA…', file: 'sticker-eua-chorando.webp', kit: 'eua', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'eua-alegre', label: 'Rindo à toa por aqui!', file: 'sticker-eua-alegre.webp', kit: 'eua', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'eua-autoestima', label: 'Confiante, ué!', file: 'sticker-eua-autoestima.webp', kit: 'eua', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'eua-beijo', label: 'Um beijo dos EUA!', file: 'sticker-eua-beijo.webp', kit: 'eua', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'eua-apaixonada', label: 'Apaixonada!', file: 'sticker-eua-apaixonada.webp', kit: 'eua', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'eua-brava', label: 'Tô brava, sério!', file: 'sticker-eua-brava.webp', kit: 'eua', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'eua-vergonha', label: 'Ai, que vergonha…', file: 'sticker-eua-vergonha.webp', kit: 'eua', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'eua-coracao', label: 'Do coração dos EUA!', file: 'sticker-eua-coracao.webp', kit: 'eua', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'mongolia-chorando', label: 'Snif… tô chorando…', file: 'sticker-mongolia-chorando.webp', kit: 'mongolia', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'mongolia-alegre', label: 'HAHAHA ai, amei!', file: 'sticker-mongolia-alegre.webp', kit: 'mongolia', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'mongolia-autoestima', label: 'Sou mongol, né?', file: 'sticker-mongolia-autoestima.webp', kit: 'mongolia', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'mongolia-beijo', label: 'Beijos da Mongólia!', file: 'sticker-mongolia-beijo.webp', kit: 'mongolia', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'mongolia-apaixonada', label: 'Tô apaixonada!', file: 'sticker-mongolia-apaixonada.webp', kit: 'mongolia', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'mongolia-brava', label: 'Tô brava, tá?!', file: 'sticker-mongolia-brava.webp', kit: 'mongolia', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'mongolia-vergonha', label: 'Ai, que vergonha…', file: 'sticker-mongolia-vergonha.webp', kit: 'mongolia', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'mongolia-coracao', label: 'Te amo, chama aí!', file: 'sticker-mongolia-coracao.webp', kit: 'mongolia', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'chile-chorando', label: 'Snif… tô chorando…', file: 'sticker-chile-chorando.webp', kit: 'chile', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'chile-alegre', label: 'HAHAHA ai, amei!', file: 'sticker-chile-alegre.webp', kit: 'chile', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'chile-autoestima', label: 'Sou chilena, né?', file: 'sticker-chile-autoestima.webp', kit: 'chile', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'chile-beijo', label: 'Beijos do Chile!', file: 'sticker-chile-beijo.webp', kit: 'chile', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'chile-apaixonada', label: 'Tô apaixonada!', file: 'sticker-chile-apaixonada.webp', kit: 'chile', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'chile-brava', label: 'Tô brava, tá?!', file: 'sticker-chile-brava.webp', kit: 'chile', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'chile-vergonha', label: 'Ai, que vergonha…', file: 'sticker-chile-vergonha.webp', kit: 'chile', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'chile-coracao', label: 'Te amo, chama aí!', file: 'sticker-chile-coracao.webp', kit: 'chile', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'brasil-menino-chorando', label: 'Chorei, mano…', file: 'sticker-brasil-menino-chorando.webp', kit: 'brasil-menino', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'brasil-menino-alegre', label: 'Kkkk boa demais!', file: 'sticker-brasil-menino-alegre.webp', kit: 'brasil-menino', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'brasil-menino-autoestima', label: 'Sou eu, né?', file: 'sticker-brasil-menino-autoestima.webp', kit: 'brasil-menino', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'brasil-menino-beijo', label: 'Um beijo pra você!', file: 'sticker-brasil-menino-beijo.webp', kit: 'brasil-menino', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'brasil-menino-apaixonado', label: 'Tô apaixonado!', file: 'sticker-brasil-menino-apaixonado.webp', kit: 'brasil-menino', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'brasil-menino-bravo', label: 'Tô brabo, véi!', file: 'sticker-brasil-menino-bravo.webp', kit: 'brasil-menino', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'brasil-menino-vergonha', label: 'Putz… que vergonha', file: 'sticker-brasil-menino-vergonha.webp', kit: 'brasil-menino', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'brasil-menino-coracao', label: 'Pra você!', file: 'sticker-brasil-menino-coracao.webp', kit: 'brasil-menino', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'japao-menino-chorando', label: 'Snif… não consigo…', file: 'sticker-japao-menino-chorando.webp', kit: 'japao-menino', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'japao-menino-alegre', label: 'HAHAHA! Isso aí é bom demais!', file: 'sticker-japao-menino-alegre.webp', kit: 'japao-menino', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'japao-menino-autoestima', label: 'Estilo é tudo', file: 'sticker-japao-menino-autoestima.webp', kit: 'japao-menino', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'japao-menino-beijo', label: 'Um beijo pra você!', file: 'sticker-japao-menino-beijo.webp', kit: 'japao-menino', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'japao-menino-apaixonado', label: 'Me apaixonei…', file: 'sticker-japao-menino-apaixonado.webp', kit: 'japao-menino', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'japao-menino-bravo', label: 'NÃO mexe comigo!', file: 'sticker-japao-menino-bravo.webp', kit: 'japao-menino', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'japao-menino-vergonha', label: 'Ah… para…', file: 'sticker-japao-menino-vergonha.webp', kit: 'japao-menino', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'japao-menino-coracao', label: 'Pra você, de coração!', file: 'sticker-japao-menino-coracao.webp', kit: 'japao-menino', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'tailandia-menino-chorando', label: 'Só choro por você…', file: 'sticker-tailandia-menino-chorando.webp', kit: 'tailandia-menino', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'tailandia-menino-alegre', label: 'Muito feliz!', file: 'sticker-tailandia-menino-alegre.webp', kit: 'tailandia-menino', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'tailandia-menino-autoestima', label: 'Sou o cara!', file: 'sticker-tailandia-menino-autoestima.webp', kit: 'tailandia-menino', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'tailandia-menino-beijo', label: 'Beijo pra você!', file: 'sticker-tailandia-menino-beijo.webp', kit: 'tailandia-menino', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'tailandia-menino-apaixonado', label: 'Tô apaixonado…', file: 'sticker-tailandia-menino-apaixonado.webp', kit: 'tailandia-menino', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'tailandia-menino-bravo', label: 'Tô puto!', file: 'sticker-tailandia-menino-bravo.webp', kit: 'tailandia-menino', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'tailandia-menino-vergonha', label: 'Fiquei com vergonha…', file: 'sticker-tailandia-menino-vergonha.webp', kit: 'tailandia-menino', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'tailandia-menino-coracao', label: 'Tudo por você!', file: 'sticker-tailandia-menino-coracao.webp', kit: 'tailandia-menino', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'vietna-menino-chorando', label: 'Chorei…', file: 'sticker-vietna-menino-chorando.webp', kit: 'vietna-menino', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'vietna-menino-alegre', label: 'Kkkkk, tô rindo demais!', file: 'sticker-vietna-menino-alegre.webp', kit: 'vietna-menino', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'vietna-menino-autoestima', label: 'Só sucesso!', file: 'sticker-vietna-menino-autoestima.webp', kit: 'vietna-menino', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'vietna-menino-beijo', label: 'Um beijo pra você!', file: 'sticker-vietna-menino-beijo.webp', kit: 'vietna-menino', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'vietna-menino-apaixonado', label: 'Tô apaixonado!', file: 'sticker-vietna-menino-apaixonado.webp', kit: 'vietna-menino', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'vietna-menino-bravo', label: 'Tô bravo!', file: 'sticker-vietna-menino-bravo.webp', kit: 'vietna-menino', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'vietna-menino-vergonha', label: 'Que vergonha…', file: 'sticker-vietna-menino-vergonha.webp', kit: 'vietna-menino', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'vietna-menino-coracao', label: 'Feito pra você!', file: 'sticker-vietna-menino-coracao.webp', kit: 'vietna-menino', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'coreia-menino-chorando', label: 'Snif… me desculpa…', file: 'sticker-coreia-menino-chorando.webp', kit: 'coreia-menino', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'coreia-menino-alegre', label: 'Hahaha! Muito bom!', file: 'sticker-coreia-menino-alegre.webp', kit: 'coreia-menino', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'coreia-menino-autoestima', label: 'Sou diferenciado', file: 'sticker-coreia-menino-autoestima.webp', kit: 'coreia-menino', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'coreia-menino-beijo', label: 'Um beijo pra você!', file: 'sticker-coreia-menino-beijo.webp', kit: 'coreia-menino', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'coreia-menino-apaixonado', label: 'Tô apaixonado por você', file: 'sticker-coreia-menino-apaixonado.webp', kit: 'coreia-menino', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'coreia-menino-bravo', label: 'Não mexe comigo!', file: 'sticker-coreia-menino-bravo.webp', kit: 'coreia-menino', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'coreia-menino-vergonha', label: 'Ai… fiquei sem jeito…', file: 'sticker-coreia-menino-vergonha.webp', kit: 'coreia-menino', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'coreia-menino-coracao', label: 'Meu coração é seu', file: 'sticker-coreia-menino-coracao.webp', kit: 'coreia-menino', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'china-menino-chorando', label: 'Snif… não acredito…', file: 'sticker-china-menino-chorando.webp', kit: 'china-menino', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'china-menino-alegre', label: 'HAHAHA, muito bom!', file: 'sticker-china-menino-alegre.webp', kit: 'china-menino', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'china-menino-autoestima', label: 'Sou o cara, respeita o estilo', file: 'sticker-china-menino-autoestima.webp', kit: 'china-menino', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'china-menino-beijo', label: 'Um beijo pra você', file: 'sticker-china-menino-beijo.webp', kit: 'china-menino', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'china-menino-apaixonado', label: 'Tô apaixonado por você', file: 'sticker-china-menino-apaixonado.webp', kit: 'china-menino', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'china-menino-bravo', label: 'Tô muito bravo!', file: 'sticker-china-menino-bravo.webp', kit: 'china-menino', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'china-menino-vergonha', label: 'Ai… fiquei sem jeito', file: 'sticker-china-menino-vergonha.webp', kit: 'china-menino', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'china-menino-coracao', label: 'Meu coração é seu', file: 'sticker-china-menino-coracao.webp', kit: 'china-menino', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'halloween-vampira', label: 'Sangue doce, coração selvagem!', file: 'sticker-halloween-vampira.webp', kit: 'halloween', minLevel: 4 },
  { id: 'halloween-bruxa', label: 'Na minha, só magia boa!', file: 'sticker-halloween-bruxa.webp', kit: 'halloween', minLevel: 4 },
  { id: 'halloween-mago', label: 'Segredo? É truque… ou não?', file: 'sticker-halloween-mago.webp', kit: 'halloween', minLevel: 4 },
  { id: 'halloween-fantasma', label: 'Tô só de passagem por aí!', file: 'sticker-halloween-fantasma.webp', kit: 'halloween', minLevel: 4 },
  { id: 'halloween-abobora', label: 'Tô quente e assustador!', file: 'sticker-halloween-abobora.webp', kit: 'halloween', minLevel: 4 },
  { id: 'halloween-esqueleto', label: 'Vida boa é outra história!', file: 'sticker-halloween-esqueleto.webp', kit: 'halloween', minLevel: 4 },
  { id: 'halloween-lobisomem', label: 'Lua cheia, eu mudo!', file: 'sticker-halloween-lobisomem.webp', kit: 'halloween', minLevel: 4 },
  { id: 'natal-papai-noel', label: 'Ho ho ho! Feliz Natal!', file: 'sticker-natal-papai-noel.webp', kit: 'natal', minLevel: 1, seasonal: true },
  { id: 'natal-mamae-noel', label: 'Muito amor pra você!', file: 'sticker-natal-mamae-noel.webp', kit: 'natal', minLevel: 1, seasonal: true },
  { id: 'natal-duende', label: 'Ajudando com alegria!', file: 'sticker-natal-duende.webp', kit: 'natal', minLevel: 1, seasonal: true },
  { id: 'natal-duenda', label: 'Felicidade em cada detalhe!', file: 'sticker-natal-duenda.webp', kit: 'natal', minLevel: 1, seasonal: true },
  { id: 'natal-rena', label: 'Pronta pra voar!', file: 'sticker-natal-rena.webp', kit: 'natal', minLevel: 1, seasonal: true },
  { id: 'natal-boneco-de-neve', label: 'Frio com carinho!', file: 'sticker-natal-boneco-de-neve.webp', kit: 'natal', minLevel: 1, seasonal: true },
  { id: 'natal-arvore', label: 'Que brilhe o seu Natal!', file: 'sticker-natal-arvore.webp', kit: 'natal', minLevel: 1, seasonal: true },
  { id: 'natal-presente', label: 'Um presente pra você!', file: 'sticker-natal-presente.webp', kit: 'natal', minLevel: 1, seasonal: true },
  { id: 'ano-novo-brindando-juntos', label: 'Brindando juntos!', file: 'sticker-ano-novo-brindando-juntos.webp', kit: 'ano-novo', minLevel: 1, seasonal: true },
  { id: 'ano-novo-tudo-novo', label: 'Tudo novo em 2027!', file: 'sticker-ano-novo-tudo-novo.webp', kit: 'ano-novo', minLevel: 1, seasonal: true },
  { id: 'ano-novo-meia-noite', label: 'É meia-noite!', file: 'sticker-ano-novo-meia-noite.webp', kit: 'ano-novo', minLevel: 1, seasonal: true },
  { id: 'ano-novo-que-venha', label: 'Que venha 2027!', file: 'sticker-ano-novo-que-venha.webp', kit: 'ano-novo', minLevel: 1, seasonal: true },
  { id: 'ano-novo-uvas', label: '12 uvas, 12 desejos!', file: 'sticker-ano-novo-uvas.webp', kit: 'ano-novo', minLevel: 1, seasonal: true },
  { id: 'ano-novo-amor', label: 'Amor em 2027!', file: 'sticker-ano-novo-amor.webp', kit: 'ano-novo', minLevel: 1, seasonal: true },
  { id: 'ano-novo-taca-dourada', label: 'Taça dourada, ano novo!', file: 'sticker-ano-novo-taca-dourada.webp', kit: 'ano-novo', minLevel: 1, seasonal: true },
  { id: 'ano-novo-2027', label: '2027 brilhando pra você!', file: 'sticker-ano-novo-2027.webp', kit: 'ano-novo', minLevel: 1, seasonal: true },
  { id: 'ano-novo-chama-a-virada', label: 'Chama a virada!', file: 'sticker-ano-novo-chama-a-virada.webp', kit: 'ano-novo', minLevel: 1, seasonal: true },
  { id: 'ano-novo-festa-boa', label: 'Festa boa é aqui!', file: 'sticker-ano-novo-festa-boa.webp', kit: 'ano-novo', minLevel: 1, seasonal: true },
  { id: 'ano-novo-juntos-na-virada', label: 'Juntos na virada!', file: 'sticker-ano-novo-juntos-na-virada.webp', kit: 'ano-novo', minLevel: 1, seasonal: true },
  { id: 'ano-novo-surpresa', label: 'Que 2027 te surpreenda!', file: 'sticker-ano-novo-surpresa.webp', kit: 'ano-novo', minLevel: 1, seasonal: true },
  { id: 'heroi-voz-do-bairro', label: 'Herói do megafone', file: 'sticker-heroi-voz-do-bairro.webp', kit: 'herois', minLevel: 1, sample: true, animation: 'megafone' },
  { id: 'heroi-brasa', label: 'Heroína de fogo', file: 'sticker-heroi-brasa.webp', kit: 'herois', minLevel: 1, paid: true, price: 'R$ 4,99', animation: 'fogo' },
  { id: 'heroi-glacial', label: 'Herói de gelo', file: 'sticker-heroi-glacial.webp', kit: 'herois', minLevel: 1, paid: true, price: 'R$ 4,99', animation: 'gelo' },
  { id: 'heroi-volta', label: 'Heroína do raio', file: 'sticker-heroi-volta.webp', kit: 'herois', minLevel: 1, paid: true, price: 'R$ 4,99', animation: 'raio' },
  { id: 'heroi-vigia', label: 'Herói da noite', file: 'sticker-heroi-vigia.webp', kit: 'herois', minLevel: 1, paid: true, price: 'R$ 4,99', animation: 'noite' },
  { id: 'heroi-flora', label: 'Heroína das flores', file: 'sticker-heroi-flora.webp', kit: 'herois', minLevel: 1, paid: true, price: 'R$ 4,99', animation: 'flores' },
  { id: 'heroi-rocha', label: 'Herói de pedra', file: 'sticker-heroi-rocha.webp', kit: 'herois', minLevel: 1, paid: true, price: 'R$ 4,99', animation: 'pedra' },
  { id: 'heroi-ventania', label: 'Heroína do vento', file: 'sticker-heroi-ventania.webp', kit: 'herois', minLevel: 1, paid: true, price: 'R$ 4,99', animation: 'vento' },
  // Carros 🏎️ (wilton, 2026-12-12): 12 inventados, sem marca,
  // cada um com frase de aventura, neon embaixo e poeira.
  { id: 'carro-bora-ali', label: '🏎️ Bora ali!', file: 'sticker-carro-bora-ali.svg', kit: 'carros', minLevel: 1, paid: true, price: 'R$ 7,99', animation: 'carro', carBody: '#e53935', carNeon: '#ff4081', carHue: 15, phrase: 'Bora ali!' },
  { id: 'carro-vem-comigo', label: '🏎️ Vem comigo!', file: 'sticker-carro-vem-comigo.svg', kit: 'carros', minLevel: 1, paid: true, price: 'R$ 7,99', animation: 'carro', carBody: '#1e88e5', carNeon: '#00e5ff', carHue: 221, phrase: 'Vem comigo!' },
  { id: 'carro-fui', label: '🏎️ Fui!', file: 'sticker-carro-fui.svg', kit: 'carros', minLevel: 1, paid: true, price: 'R$ 7,99', animation: 'carro', carBody: '#fdd835', carNeon: '#76ff03', carHue: 128, phrase: 'Fui!' },
  { id: 'carro-partiu-aventura', label: '🏎️ Partiu aventura!', file: 'sticker-carro-partiu-aventura.svg', kit: 'carros', minLevel: 1, paid: true, price: 'R$ 7,99', animation: 'carro', carBody: '#43a047', carNeon: '#b2ff59', carHue: 123, phrase: 'Partiu aventura!' },
  { id: 'carro-pega-a-visao', label: '🏎️ Pega a visão!', file: 'sticker-carro-pega-a-visao.svg', kit: 'carros', minLevel: 1, paid: true, price: 'R$ 7,99', animation: 'carro', carBody: '#8e24aa', carNeon: '#e040fb', carHue: 326, phrase: 'Pega a visão!' },
  { id: 'carro-na-pista', label: '🏎️ Na pista!', file: 'sticker-carro-na-pista.svg', kit: 'carros', minLevel: 1, paid: true, price: 'R$ 7,99', animation: 'carro', carBody: '#fb8c00', carNeon: '#ffea00', carHue: 90, phrase: 'Na pista!' },
  { id: 'carro-chama-no-role', label: '🏎️ Chama no rolê!', file: 'sticker-carro-chama-no-role.svg', kit: 'carros', minLevel: 1, paid: true, price: 'R$ 7,99', animation: 'carro', carBody: '#ec407a', carNeon: '#ff80ab', carHue: 15, phrase: 'Chama no rolê!' },
  { id: 'carro-noite-afora', label: '🏎️ Noite afora!', file: 'sticker-carro-noite-afora.svg', kit: 'carros', minLevel: 1, paid: true, price: 'R$ 7,99', animation: 'carro', carBody: '#263238', carNeon: '#448aff', carHue: 253, phrase: 'Noite afora!' },
  { id: 'carro-estrada-livre', label: '🏎️ Estrada livre!', file: 'sticker-carro-estrada-livre.svg', kit: 'carros', minLevel: 1, paid: true, price: 'R$ 7,99', animation: 'carro', carBody: '#eceff1', carNeon: '#18ffff', carHue: 215, phrase: 'Estrada livre!' },
  { id: 'carro-vento-na-cara', label: '🏎️ Vento na cara!', file: 'sticker-carro-vento-na-cara.svg', kit: 'carros', minLevel: 1, paid: true, price: 'R$ 7,99', animation: 'carro', carBody: '#00acc1', carNeon: '#69f0ae', carHue: 186, phrase: 'Vento na cara!' },
  { id: 'carro-por-do-sol', label: '🏎️ Rumo ao pôr do sol!', file: 'sticker-carro-por-do-sol.svg', kit: 'carros', minLevel: 1, paid: true, price: 'R$ 7,99', animation: 'carro', carBody: '#ffb300', carNeon: '#ff6d00', carHue: 61, phrase: 'Rumo ao pôr do sol!' },
  { id: 'carro-ate-a-proxima', label: '🏎️ Até a próxima!', file: 'sticker-carro-ate-a-proxima.svg', kit: 'carros', minLevel: 1, paid: true, price: 'R$ 7,99', animation: 'carro', carBody: '#90a4ae', carNeon: '#b388ff', carHue: 297, phrase: 'Até a próxima!' },
  { id: 'israel-chorando', label: 'Snif… tô chorando…', file: 'sticker-israel-chorando.svg', kit: 'israel', minLevel: 1, paid: true, price: 'R$ 4,99', expr: 'chorando', gender: 'f' },
  { id: 'israel-alegre', label: 'HAHAHA ai, amei!', file: 'sticker-israel-alegre.svg', kit: 'israel', minLevel: 1, paid: true, price: 'R$ 4,99', expr: 'alegre', gender: 'f' },
  { id: 'israel-autoestima', label: 'Sou israelense, né?', file: 'sticker-israel-autoestima.svg', kit: 'israel', minLevel: 1, paid: true, price: 'R$ 4,99', expr: 'autoestima', gender: 'f' },
  { id: 'israel-beijo', label: 'Beijos de Israel!', file: 'sticker-israel-beijo.svg', kit: 'israel', minLevel: 1, paid: true, price: 'R$ 4,99', expr: 'beijo', gender: 'f' },
  { id: 'israel-apaixonada', label: 'Tô apaixonada!', file: 'sticker-israel-apaixonada.svg', kit: 'israel', minLevel: 1, paid: true, price: 'R$ 4,99', expr: 'apaixonada', gender: 'f' },
  { id: 'israel-brava', label: 'Tô brava, tá?!', file: 'sticker-israel-brava.svg', kit: 'israel', minLevel: 1, paid: true, price: 'R$ 4,99', expr: 'brava', gender: 'f' },
  { id: 'israel-vergonha', label: 'Ai, que vergonha…', file: 'sticker-israel-vergonha.svg', kit: 'israel', minLevel: 1, paid: true, price: 'R$ 4,99', expr: 'vergonha', gender: 'f' },
  { id: 'israel-coracao', label: 'Te amo, chama aí!', file: 'sticker-israel-coracao.svg', kit: 'israel', minLevel: 1, paid: true, price: 'R$ 4,99', expr: 'coracao', gender: 'f' },
  { id: 'israel-menino-chorando', label: 'Snif… me desculpa…', file: 'sticker-israel-menino-chorando.svg', kit: 'israel-menino', minLevel: 1, paid: true, price: 'R$ 4,99', expr: 'chorando', gender: 'm' },
  { id: 'israel-menino-alegre', label: 'Hahaha! Muito bom!', file: 'sticker-israel-menino-alegre.svg', kit: 'israel-menino', minLevel: 1, paid: true, price: 'R$ 4,99', expr: 'alegre', gender: 'm' },
  { id: 'israel-menino-autoestima', label: 'Sou diferenciado', file: 'sticker-israel-menino-autoestima.svg', kit: 'israel-menino', minLevel: 1, paid: true, price: 'R$ 4,99', expr: 'autoestima', gender: 'm' },
  { id: 'israel-menino-beijo', label: 'Um beijo pra você!', file: 'sticker-israel-menino-beijo.svg', kit: 'israel-menino', minLevel: 1, paid: true, price: 'R$ 4,99', expr: 'beijo', gender: 'm' },
  { id: 'israel-menino-apaixonado', label: 'Tô apaixonado por você', file: 'sticker-israel-menino-apaixonado.svg', kit: 'israel-menino', minLevel: 1, paid: true, price: 'R$ 4,99', expr: 'apaixonado', gender: 'm' },
  { id: 'israel-menino-bravo', label: 'Não mexe comigo!', file: 'sticker-israel-menino-bravo.svg', kit: 'israel-menino', minLevel: 1, paid: true, price: 'R$ 4,99', expr: 'bravo', gender: 'm' },
  { id: 'israel-menino-vergonha', label: 'Ai… fiquei sem jeito…', file: 'sticker-israel-menino-vergonha.svg', kit: 'israel-menino', minLevel: 1, paid: true, price: 'R$ 4,99', expr: 'vergonha', gender: 'm' },
  { id: 'israel-menino-coracao', label: 'Meu coração é seu', file: 'sticker-israel-menino-coracao.svg', kit: 'israel-menino', minLevel: 1, paid: true, price: 'R$ 4,99', expr: 'coracao', gender: 'm' },
  { id: 'signos-aries', label: '♈ Áries', file: 'sticker-signo-aries.webp', kit: 'meus-signos', signo: 'aries', minLevel: 1, paid: true, price: 'R$ 1,99' },
  { id: 'signos-touro', label: '♉ Touro', file: 'sticker-signo-touro.webp', kit: 'meus-signos', signo: 'touro', minLevel: 1, paid: true, price: 'R$ 1,99' },
  { id: 'signos-gemeos', label: '♊ Gêmeos', file: 'sticker-signo-gemeos.webp', kit: 'meus-signos', signo: 'gemeos', minLevel: 1, paid: true, price: 'R$ 1,99' },
  { id: 'signos-cancer', label: '♋ Câncer', file: 'sticker-signo-cancer.webp', kit: 'meus-signos', signo: 'cancer', minLevel: 1, paid: true, price: 'R$ 1,99' },
  { id: 'signos-leao', label: '♌ Leão', file: 'sticker-signo-leao.webp', kit: 'meus-signos', signo: 'leao', minLevel: 1, paid: true, price: 'R$ 1,99' },
  { id: 'signos-virgem', label: '♍ Virgem', file: 'sticker-signo-virgem.webp', kit: 'meus-signos', signo: 'virgem', minLevel: 1, paid: true, price: 'R$ 1,99' },
  { id: 'signos-libra', label: '♎ Libra', file: 'sticker-signo-libra.webp', kit: 'meus-signos', signo: 'libra', minLevel: 1, paid: true, price: 'R$ 1,99' },
  { id: 'signos-escorpiao', label: '♏ Escorpião', file: 'sticker-signo-escorpiao.webp', kit: 'meus-signos', signo: 'escorpiao', minLevel: 1, paid: true, price: 'R$ 1,99' },
  { id: 'signos-sagitario', label: '♐ Sagitário', file: 'sticker-signo-sagitario.webp', kit: 'meus-signos', signo: 'sagitario', minLevel: 1, paid: true, price: 'R$ 1,99' },
  { id: 'signos-capricornio', label: '♑ Capricórnio', file: 'sticker-signo-capricornio.webp', kit: 'meus-signos', signo: 'capricornio', minLevel: 1, paid: true, price: 'R$ 1,99' },
  { id: 'signos-aquario', label: '♒ Aquário', file: 'sticker-signo-aquario.webp', kit: 'meus-signos', signo: 'aquario', minLevel: 1, paid: true, price: 'R$ 1,99' },
  { id: 'signos-peixes', label: '♓ Peixes', file: 'sticker-signo-peixes.webp', kit: 'meus-signos', signo: 'peixes', minLevel: 1, paid: true, price: 'R$ 1,99' },
  // 🎌 Anime: 36 figurinhas das 3 folhas aprovadas (leão, 2026-12-23).
  { id: 'anime-01', label: 'Gatinho sakura', file: 'sticker-anime-01.webp', kit: 'anime', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'anime-02', label: 'Menina kimono', file: 'sticker-anime-02.webp', kit: 'anime', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'anime-03', label: 'Samurai positivo', file: 'sticker-anime-03.webp', kit: 'anime', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'anime-04', label: 'Panda ramen', file: 'sticker-anime-04.webp', kit: 'anime', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'anime-05', label: 'Raposa rindo', file: 'sticker-anime-05.webp', kit: 'anime', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'anime-06', label: 'Susto!', file: 'sticker-anime-06.webp', kit: 'anime', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'anime-07', label: 'Sakura feliz', file: 'sticker-anime-07.webp', kit: 'anime', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'anime-08', label: 'Torii feliz', file: 'sticker-anime-08.webp', kit: 'anime', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'anime-09', label: 'Onda brava', file: 'sticker-anime-09.webp', kit: 'anime', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'anime-10', label: 'Lanterna feliz', file: 'sticker-anime-10.webp', kit: 'anime', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'anime-11', label: 'Dragão apaixonado', file: 'sticker-anime-11.webp', kit: 'anime', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'anime-12', label: 'Gatinho dormindo', file: 'sticker-anime-12.webp', kit: 'anime', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'anime-13', label: 'Coelhinha cenoura', file: 'sticker-anime-13.webp', kit: 'anime', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'anime-14', label: 'Beijinho', file: 'sticker-anime-14.webp', kit: 'anime', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'anime-15', label: 'Ninja coração', file: 'sticker-anime-15.webp', kit: 'anime', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'anime-16', label: 'Ursinho oi', file: 'sticker-anime-16.webp', kit: 'anime', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'anime-17', label: 'Sapinho chuva', file: 'sticker-anime-17.webp', kit: 'anime', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'anime-18', label: 'Rindo chorando', file: 'sticker-anime-18.webp', kit: 'anime', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'anime-19', label: 'Fuji feliz', file: 'sticker-anime-19.webp', kit: 'anime', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'anime-20', label: 'Pagode sakura', file: 'sticker-anime-20.webp', kit: 'anime', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'anime-21', label: 'Ramen feliz', file: 'sticker-anime-21.webp', kit: 'anime', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'anime-22', label: 'Carpa', file: 'sticker-anime-22.webp', kit: 'anime', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'anime-23', label: 'Gato estiloso', file: 'sticker-anime-23.webp', kit: 'anime', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'anime-24', label: 'Raposa dormindo', file: 'sticker-anime-24.webp', kit: 'anime', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'anime-25', label: 'Shiba feliz', file: 'sticker-anime-25.webp', kit: 'anime', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'anime-26', label: 'Chuva', file: 'sticker-anime-26.webp', kit: 'anime', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'anime-27', label: 'Samurai', file: 'sticker-anime-27.webp', kit: 'anime', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'anime-28', label: 'Panda oi', file: 'sticker-anime-28.webp', kit: 'anime', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'anime-29', label: 'Coruja leitura', file: 'sticker-anime-29.webp', kit: 'anime', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'anime-30', label: 'Paz!', file: 'sticker-anime-30.webp', kit: 'anime', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'anime-31', label: 'Sakura coração', file: 'sticker-anime-31.webp', kit: 'anime', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'anime-32', label: 'Sino dourado', file: 'sticker-anime-32.webp', kit: 'anime', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'anime-33', label: 'Sushi feliz', file: 'sticker-anime-33.webp', kit: 'anime', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'anime-34', label: 'Carpa vermelha', file: 'sticker-anime-34.webp', kit: 'anime', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'anime-35', label: 'Gato ninja', file: 'sticker-anime-35.webp', kit: 'anime', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'anime-36', label: 'Dragão dormindo', file: 'sticker-anime-36.webp', kit: 'anime', minLevel: 1, paid: true, price: 'R$ 4,99' },
];
function stickerById(id) { return STICKERS.find((s) => s.id === id) || null; }
// Carrão de verdade 🏎️👑 (wilton, 2026-12-12: a figurinha em
// SVG tava "malhadão"): arte é o recorte da própria imagem do
// fundo premium aprovado — carro preto detalhado, neon embaixo,
// cidade/grafite atrás e asfalto molhado refletindo. Cada um dos
// 12 gira a cor do neon (hue) pra manter a identidade do carro,
// com moldura neon pulsante, brilho varrendo e fumaça do drift.
function carStickerSvg(s, cls = '') {
  const body = s.carBody || '#e53935';
  const neon = s.carNeon || '#00e5ff';
  const hue = Number.isFinite(s.carHue) ? s.carHue : 0;
  return `<span class="car-sticker ${cls}" role="img" aria-label="${esc(s.label)}" ` +
    `style="--car-body:${body};--car-neon:${neon};--car-hue:${hue}deg">` +
    `<span class="car-art-frame" aria-hidden="true">` +
    `<img loading="lazy" decoding="async" class="car-art-img" src="${assetUrl('carro-neon-arte.webp')}" alt="" draggable="false" ` +
    `data-art-label="${esc(s.label)}" onerror="artImgFallback(this)">` +
    `<span class="car-art-shine"></span>` +
    `<span class="car-art-smoke"></span><span class="car-art-smoke s2"></span>` +
    `</span><span class="car-phrase">${esc(s.phrase || s.label)}</span></span>`;
}
// Israel 🇮🇱 feminina e masculina (wilton, 2026-12-12): personagens
// desenhados em SVG nosso (sem arquivo pra copiar), roupa azul e
// branca da bandeira, estrela azul no peito e 8 expressões cada.
function israelStickerSvg(s, cls = '') {
  const fem = s.gender !== 'm';
  const expr = s.expr || 'alegre';
  const skin = fem ? '#ffd9b3' : '#f2c094';
  const hair = '#4a2c1a';
  const heart = (x, y, sc, fill) => `<path d="M0 6 C-9 -4 -22 2 -22 12 C-22 22 -10 28 0 36 C10 28 22 22 22 12 C22 2 9 -4 0 6 Z" fill="${fill}" transform="translate(${x} ${y}) scale(${sc})"/>`;
  const star = (x, y, sc) => `<g transform="translate(${x} ${y}) scale(${sc})" fill="none" stroke="#1565c0" stroke-width="3"><path d="M0 -14 L12 7 L-12 7 Z"/><path d="M0 14 L12 -7 L-12 -7 Z"/></g>`;
  let eyes = '', mouth = '', extra = '', brows = '';
  if (expr === 'chorando') {
    eyes = '<path d="M62 92 q10 8 20 0 M118 92 q10 8 20 0" fill="none" stroke="#333" stroke-width="5" stroke-linecap="round"/>';
    mouth = '<path d="M88 128 q6 -6 12 0 q6 6 12 0" fill="none" stroke="#b23a48" stroke-width="5" stroke-linecap="round"/>';
    extra = '<path class="israel-tear" d="M58 100 q-8 16 0 22 q8 -6 0 -22" fill="#4fc3f7"/><path class="israel-tear t2" d="M142 100 q-8 16 0 22 q8 -6 0 -22" fill="#4fc3f7"/>';
  } else if (expr === 'alegre') {
    eyes = '<path d="M60 94 q11 -12 22 0 M118 94 q11 -12 22 0" fill="none" stroke="#333" stroke-width="6" stroke-linecap="round"/>';
    mouth = '<path d="M76 118 q24 26 48 0 q-4 24 -24 24 q-20 0 -24 -24" fill="#8e2f3c"/><path d="M88 136 q12 7 24 0 q-3 8 -12 8 q-9 0 -12 -8" fill="#ff8fa3"/>';
  } else if (expr === 'autoestima') {
    eyes = '<path d="M60 92 q11 6 22 0" fill="none" stroke="#333" stroke-width="6" stroke-linecap="round"/><circle cx="129" cy="90" r="6" fill="#333"/>';
    brows = '<path d="M58 76 q12 -7 24 -2 M116 72 q13 -5 25 2" fill="none" stroke="#4a2c1a" stroke-width="5" stroke-linecap="round"/>';
    mouth = '<path d="M84 124 q20 10 36 -4" fill="none" stroke="#b23a48" stroke-width="6" stroke-linecap="round"/>';
    extra = '<path class="israel-spark" d="M162 52 l4 12 12 4 -12 4 -4 12 -4 -12 -12 -4 12 -4 Z" fill="#ffd54f"/><path class="israel-spark s2" d="M34 66 l3 9 9 3 -9 3 -3 9 -3 -9 -9 -3 9 -3 Z" fill="#ffd54f"/>';
  } else if (expr === 'beijo') {
    eyes = '<path d="M60 94 q11 -10 22 0 M118 94 q11 -10 22 0" fill="none" stroke="#333" stroke-width="6" stroke-linecap="round"/>';
    mouth = '<ellipse cx="100" cy="124" rx="11" ry="8" fill="#e91e63"/><ellipse cx="100" cy="124" rx="5" ry="3.5" fill="#ad1457"/>';
    extra = `<g class="israel-kiss">${heart(148, 96, .8, '#ec407a')}</g><g class="israel-kiss k2">${heart(164, 66, .55, '#f48fb1')}</g>`;
  } else if (expr === 'apaixonada' || expr === 'apaixonado') {
    eyes = heart(71, 76, .62, '#e91e63') + heart(129, 76, .62, '#e91e63');
    mouth = '<path d="M82 122 q18 14 36 0" fill="none" stroke="#b23a48" stroke-width="6" stroke-linecap="round"/>';
    extra = `<g class="israel-float">${heart(34, 52, .6, '#f48fb1')}</g><g class="israel-float f2">${heart(162, 44, .7, '#ec407a')}</g>`;
  } else if (expr === 'brava' || expr === 'bravo') {
    brows = '<path d="M56 74 L86 88 M144 74 L114 88" stroke="#4a2c1a" stroke-width="7" stroke-linecap="round"/>';
    eyes = '<circle cx="71" cy="98" r="6" fill="#333"/><circle cx="129" cy="98" r="6" fill="#333"/>';
    mouth = '<path d="M84 134 q16 -12 32 0" fill="none" stroke="#b23a48" stroke-width="6" stroke-linecap="round"/>';
    extra = '<g class="israel-anger" stroke="#e53935" stroke-width="6" stroke-linecap="round"><path d="M156 44 v18 M147 53 h18 M150 47 l12 12 M162 47 l-12 12"/></g>';
  } else if (expr === 'vergonha') {
    eyes = '<circle cx="76" cy="94" r="6" fill="#333"/><circle cx="134" cy="94" r="6" fill="#333"/>';
    brows = '<path d="M58 78 q12 -6 24 0 M118 78 q12 -6 24 0" fill="none" stroke="#4a2c1a" stroke-width="5" stroke-linecap="round"/>';
    mouth = '<ellipse cx="100" cy="126" rx="7" ry="5" fill="#b23a48"/>';
    extra = '<ellipse cx="56" cy="114" rx="15" ry="9" fill="#ff9eb5" opacity=".85"/><ellipse cx="144" cy="114" rx="15" ry="9" fill="#ff9eb5" opacity=".85"/>';
  } else { // coracao
    eyes = '<path d="M60 94 q11 -12 22 0 M118 94 q11 -12 22 0" fill="none" stroke="#333" stroke-width="6" stroke-linecap="round"/>';
    mouth = '<path d="M84 120 q16 12 32 0" fill="none" stroke="#b23a48" stroke-width="6" stroke-linecap="round"/>';
    extra = `<g class="israel-big-heart">${heart(100, 138, 1.05, '#e91e63')}</g>`;
  }
  const backHair = fem
    ? `<path d="M38 178 C26 110 34 34 100 30 C166 34 174 110 162 178 L132 178 C142 128 140 84 128 62 L72 62 C60 84 58 128 68 178 Z" fill="${hair}"/>`
    : '';
  const topHair = fem
    ? `<path d="M44 96 C40 44 66 26 100 26 C134 26 160 44 156 96 C148 62 130 50 100 50 C70 50 52 62 44 96 Z" fill="${hair}"/><circle cx="150" cy="58" r="9" fill="#1565c0"/><circle cx="150" cy="58" r="4" fill="#fff"/>`
    : `<path d="M46 88 C44 40 70 24 100 24 C130 24 156 40 154 88 C146 58 128 46 100 46 C72 46 54 58 46 88 Z" fill="${hair}"/>`;
  const body = fem
    ? `<path d="M58 200 C62 168 78 156 100 156 C122 156 138 168 142 200 Z" fill="#1565c0"/><path d="M58 200 C62 176 72 164 84 159 L84 200 Z M142 200 C138 176 128 164 116 159 L116 200 Z" fill="#ffffff" opacity=".9"/>`
    : `<path d="M56 200 C60 168 78 156 100 156 C122 156 140 168 144 200 Z" fill="#ffffff"/><path d="M56 186 h88 v14 h-88 Z" fill="#1565c0"/><path d="M92 156 h16 l-8 16 Z" fill="#1565c0"/>`;
  return `<span class="israel-sticker ${cls}" role="img" aria-label="${esc(s.label)}">` +
    `<svg viewBox="0 0 200 200" aria-hidden="true">${backHair}` +
    `<circle cx="100" cy="98" r="56" fill="${skin}"/>` +
    `<circle cx="46" cy="100" r="10" fill="${skin}"/><circle cx="154" cy="100" r="10" fill="${skin}"/>` +
    topHair + brows + eyes +
    `<ellipse cx="100" cy="110" rx="5" ry="7" fill="#e8a87c"/>` + mouth +
    (expr === 'vergonha' ? '' : '<ellipse cx="58" cy="114" rx="11" ry="7" fill="#ffb3c1" opacity=".55"/><ellipse cx="142" cy="114" rx="11" ry="7" fill="#ffb3c1" opacity=".55"/>') +
    body + star(100, 178, .62) + extra + `</svg></span>`;
}
function stickerArt(s, cls = '') {
  if (s && s.kit === 'carros') return carStickerSvg(s, cls);
  if (s && (s.kit === 'israel' || s.kit === 'israel-menino')) return israelStickerSvg(s, cls);
  return artImg(s.file, s.label, cls);
}
// Pasta sazonal: janela de datas (mês/dia, America/Sao_Paulo) liberada
// de graça na época; janela que vira o ano (Ano Novo) funciona igual.
function seasonalKitOpen(kit, at = new Date()) {
  if (!kit || !kit.seasonal) return false;
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo', month: '2-digit', day: '2-digit',
  }).formatToParts(at);
  const get = (t) => Number(parts.find((p) => p.type === t).value);
  const today = get('month') * 100 + get('day');
  const start = kit.seasonal.start[0] * 100 + kit.seasonal.start[1];
  const end = kit.seasonal.end[0] * 100 + kit.seasonal.end[1];
  return start <= end ? (today >= start && today <= end) : (today >= start || today <= end);
}
function seasonalLockedNote(kit) {
  return `🔒 Pasta ${kit.label} libera dia ${kit.seasonal.opensLabel}!`;
}
// Signos por unidade ✨: comprou aquele signo (ownedSignos), é o
// presente do aniversário (state.me.zodiac) ou dono/Ana.
const SIGNO_PRICE = 'R$ 1,99';
function signoStickers() { return STICKERS.filter((s) => s.signo); }
function ownsSigno(sticker) {
  return !!(sticker && state.me && Array.isArray(state.me.ownedSignos)
    && state.me.ownedSignos.includes(sticker.signo));
}
function isGiftSigno(sticker) {
  return !!(sticker && state.me && state.me.zodiac && state.me.zodiac.id === sticker.signo);
}
// Figurinhas premium liberadas (dono/Ana sempre; Sussu por liberação
// do wilton, 2026-12-10 — prima que ajuda na divulgação). Só as
// pagas: nível, bordas, fundos e emojis premium seguem normais.
function hasPremiumStickers() {
  return hasFullAccess() || !!(state.me && state.me.premiumStickersUnlocked);
}
function canUseSignoSticker(sticker) {
  return hasPremiumStickers() || ownsSigno(sticker) || isGiftSigno(sticker);
}
function mySignoStickers() { return signoStickers().filter(canUseSignoSticker); }
function canUseStickerKit(kit) {
  if (!kit) return false;
  if (kit.signos) return mySignoStickers().length > 0;
  if (kit.seasonal) return hasFullAccess() || seasonalKitOpen(kit);
  if (!kit.paid) return hasFullAccess() || levelOf(state.me) >= (kit.minLevel || 1)
    || !!(state.me && state.me.invite && Array.isArray(state.me.invite.unlockedKits)
      && state.me.invite.unlockedKits.includes(kit.id)); // marco de convites 🎁
  return hasPremiumStickers() || !!(state.me && Array.isArray(state.me.ownedStickerKits)
    && state.me.ownedStickerKits.includes(kit.id));
}
// Por figurinha: a amostra grátis (herói do megafone) libera mesmo
// sem comprar a pasta paga; o resto segue a regra da pasta.
function canUseStickerItem(sticker, kit) {
  if (!sticker) return false;
  if (sticker.sample) return true;
  if (sticker.signo) return canUseSignoSticker(sticker);
  return canUseStickerKit(kit || STICKER_KITS.find((k) => k.id === sticker.kit));
}
// Loja 🛒 (wilton, 2026-12-10): a lista do emoji ficou gigante, então
// pasta paga NÃO comprada sai do painel da conversa e fica só na Loja,
// separada por categoria e com valor. Comprou (ou dono/Ana, tudo
// liberado), a pasta aparece direto na lista do 😀. No painel ficam só
// as grátis, de missão/nível e sazonais + as pagas já compradas.
function visibleStickerKits() {
  return STICKER_KITS.filter((k) => (k.signos
    ? mySignoStickers().length > 0 // só quem tem signo comprado/presente
    : (!k.paid || canUseStickerKit(k))));
}
function paidStickerKits() {
  return STICKER_KITS.filter((k) => k.paid);
}
function ownsStickerKit(kit) {
  return !!(kit && state.me && Array.isArray(state.me.ownedStickerKits)
    && state.me.ownedStickerKits.includes(kit.id));
}

// Emojis Premium ANIMADOS (pedido do wilton, 2026-12-10): arte da
// amostra aprovada, animação CSS própria por emoji (pulsar, brilhar,
// balançar, chama tremulando), loop suave. Emojis comuns continuam
// grátis para todos; estes são pagos (preço de exemplo, compra pelo
// app em breve). Dono e Ana têm tudo liberado.
const PREMIUM_EMOJIS = [
  { id: 'coroa-dourada', label: 'Coroa Dourada', file: 'premium-coroa-dourada.webp', price: 'R$ 4,99', animation: 'brilho' },
  { id: 'chama-viva', label: 'Chama Viva', file: 'premium-chama-viva.webp', price: 'R$ 3,99', animation: 'chama' },
  { id: 'coracao-neon', label: 'Coração Neon', file: 'premium-coracao-neon.webp', price: 'R$ 3,99', animation: 'pulso' },
  { id: 'risada-gigante', label: 'Risada Gigante', file: 'premium-risada-gigante.webp', price: 'R$ 4,99', animation: 'risada' },
  { id: 'estrela-diamante', label: 'Estrela Diamante', file: 'premium-estrela-diamante.webp', price: 'R$ 4,99', animation: 'cintila' },
  { id: 'megafone-ouro', label: 'Megafone de Ouro', file: 'premium-megafone-ouro.webp', price: 'R$ 3,99', animation: 'balanco' },
  { id: 'gol-chamas', label: 'Gol em Chamas', file: 'premium-gol-chamas.webp', price: 'R$ 3,99', animation: 'gol' },
  { id: 'gato-gold', label: 'Gato Gold', file: 'premium-gato-gold.webp', price: 'R$ 4,99', animation: 'ginga' },
];
function premiumEmojiById(id) { return PREMIUM_EMOJIS.find((e) => e.id === id) || null; }
function canUsePremiumEmoji(emoji) {
  if (!emoji || !state.me) return false;
  return hasFullAccess() || !!state.me.premiumEmojisUnlocked
    || (Array.isArray(state.me.ownedPremiumEmojis) && state.me.ownedPremiumEmojis.includes(emoji.id));
}
// Enfeites de apelido estilo MSN (caracteres especiais no nome)
const NAME_DECOR = ['★','♥','♫','✿','☀','☾','⚡','✚','ღ','ツ','♛','✩','~*','*~','•°','°•'];
// Carta VIP 👑 (wilton, 2026-12-10): coroazinha de quem tem
// liberação total (divulgador/influenciador; dono/Ana também),
// diferenciando dos demais em todo lugar onde o apelido aparece:
// perfil, contatos, feed, busca, conversa, grupo e chamada. O
// servidor marca vip no perfil público; aqui é só o selo visual.
function vipBadgeHtml(user) {
  if (!user || user.vip !== true) return '';
  return ' <span class="vip-badge" title="Carta VIP 👑 — influenciador do ChamaAí, ajuda na divulgação e tem tudo liberado">👑 VIP</span>';
}
function nameHtml(user) {
  const cls = user && user.nameColor ? ' name-' + esc(user.nameColor) : '';
  // Barra do nome 🏷️: efeito atrás do apelido (cartão, contatos,
  // conversa e grupo). Só id do catálogo entra na classe.
  const barCls = nameBarClass(user);
  return `<span class="nick${cls}${barCls}">${esc(user ? user.nickname : '')}</span>${vipBadgeHtml(user)}`;
}

// ---------- Sons originais (WebAudio) ----------
let audioCtx = null;
function tone(freq, start, dur, type = 'sine', gain = 0.12) {
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === 'suspended' && audioCtx.resume) audioCtx.resume().catch(() => {});
    const t = audioCtx.currentTime + start;
    const osc = audioCtx.createOscillator();
    const g = audioCtx.createGain();
    osc.type = type; osc.frequency.value = freq;
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    osc.connect(g).connect(audioCtx.destination);
    osc.start(t); osc.stop(t + dur);
  } catch { /* sem som, sem problema */ }
}
// Tom que desliza de uma frequência a outra (poderes dos heróis).
function toneSlide(from, to, start, dur, type = 'sine', gain = 0.1) {
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === 'suspended' && audioCtx.resume) audioCtx.resume().catch(() => {});
    const t = audioCtx.currentTime + start;
    const osc = audioCtx.createOscillator();
    const g = audioCtx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(from, t);
    osc.frequency.exponentialRampToValueAtTime(Math.max(30, to), t + dur);
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    osc.connect(g).connect(audioCtx.destination);
    osc.start(t); osc.stop(t + dur);
  } catch { /* sem som, sem problema */ }
}
// Ruído filtrado curto e próprio (fogo crepitando, vento soprando),
// gerado na hora via WebAudio — nenhum arquivo de fora.
function noiseBurst(start, dur, fromFreq, toFreq, gain = 0.08) {
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === 'suspended' && audioCtx.resume) audioCtx.resume().catch(() => {});
    const t = audioCtx.currentTime + start;
    const len = Math.max(1, Math.floor(audioCtx.sampleRate * dur));
    const buffer = audioCtx.createBuffer(1, len, audioCtx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    const src = audioCtx.createBufferSource();
    src.buffer = buffer;
    const filter = audioCtx.createBiquadFilter();
    filter.type = 'bandpass'; filter.Q.value = 0.8;
    filter.frequency.setValueAtTime(fromFreq, t);
    filter.frequency.exponentialRampToValueAtTime(Math.max(40, toFreq), t + dur);
    const g = audioCtx.createGain();
    g.gain.setValueAtTime(0.001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + dur * 0.3);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    src.connect(filter).connect(g).connect(audioCtx.destination);
    src.start(t); src.stop(t + dur);
  } catch { /* sem som, sem problema */ }
}
const sounds = {
  login: () => { tone(659, 0, .18); tone(880, .14, .22); tone(1175, .3, .3); },
  message: () => { tone(988, 0, .12, 'triangle'); tone(1319, .09, .16, 'triangle'); },
  // Chamar atenção (pedido do wilton, 2026-12-10): três batidas
  // fortes na tela — tof, tof, tof — sincronizadas com a vibração do
  // aparelho (NUDGE_VIBRATE), pra pessoa perceber com o celular na
  // mesa sem estar vendo. Som próprio via WebAudio, sem arquivo.
  nudge: () => {
    [0, .28, .56].forEach((start) => {
      tone(150, start, .16, 'square', .16);
      tone(72, start, .24, 'sine', .22);
      noiseBurst(start, .09, 900, 300, .14);
    });
  },
  ring: () => { tone(784, 0, .25, 'triangle'); tone(988, .3, .25, 'triangle'); },
  // Tric da câmera 📷🔥 (pedido do wilton, 2026-12-10): obturador
  // próprio em dois estalinhos — abre e fecha — com um soprinho de
  // chama no meio. WebAudio gerado na hora, sem arquivo.
  cameraSnap: () => {
    noiseBurst(0, .05, 5200, 2400, .16); // tric: obturador abrindo
    tone(2637, 0, .05, 'square', .05);
    noiseBurst(.07, .12, 700, 1800, .07); // soprinho da chama
    noiseBurst(.14, .06, 3800, 1600, .14); // trac: obturador fechando
    tone(1760, .14, .06, 'square', .045);
  },
  wink: () => { tone(1568, 0, .15); tone(2093, .12, .25); },
  // Som próprio curto de cada wink (WebAudio, sem arquivo).
  // Mão na tela: as mesmas três batidas do chamar atenção.
  winkMao: () => sounds.nudge(),
  winkBeijo: () => { tone(880, 0, .1, 'sine', .1); tone(1320, .12, .18, 'sine', .12); },
  winkChamanego: () => { tone(523, 0, .14, 'square', .07); tone(659, .18, .14, 'square', .07); tone(784, .36, .24, 'square', .08); },
  winkCoracao: () => { tone(1047, 0, .16, 'triangle', .12); tone(1319, .16, .22, 'triangle', .12); },
  winkChama: () => { tone(392, 0, .3, 'sawtooth', .05); tone(587, .12, .3, 'sawtooth', .05); },
  winkConfete: () => { [784, 988, 1175, 1568].forEach((f, i) => tone(f, i * .09, .18, 'triangle', .1)); },
  // Apito de juiz: dois apitos curtos e agudos, com tremidinha.
  winkCartao: () => { [0, .34].forEach((start) => { for (let i = 0; i < 6; i++) tone(i % 2 ? 2637 : 2217, start + i * .035, .045, 'square', .045); }); },
  // Convites Animados: um som curto próprio pra cada convite.
  winkPiscadinha: () => { tone(1319, 0, .12, 'sine', .1); tone(1760, .14, .2, 'sine', .1); },
  winkCafezinho: () => { tone(659, 0, .16, 'triangle', .1); tone(880, .16, .22, 'triangle', .1); noiseBurst(.05, .25, 900, 1800, .025); },
  winkMusica: () => { [523, 659, 784, 1047].forEach((f, i) => tone(f, i * .13, .2, 'triangle', .1)); },
  winkMeme: () => { [880, 740, 880, 1175].forEach((f, i) => tone(f, i * .11, .13, 'square', .055)); },
  winkRole: () => { toneSlide(523, 1047, 0, .32, 'triangle', .11); tone(1319, .34, .24, 'triangle', .1); },
  // Poder de cada herói (pedido do wilton, 2026-12-10): som BEM
  // marcante e próprio, com a vibração no ritmo do poder
  // (HERO_EFFECTS.vibrate). Tudo WebAudio gerado na hora, sem arquivo.
  // 📣 Megafone: OU, OU, OU! gritado, três vezes.
  heroMegafone: () => {
    [0, .32, .64].forEach((start, i) => {
      toneSlide(420 + i * 60, 760 + i * 90, start, .24, 'square', .11);
      toneSlide(840 + i * 120, 1520 + i * 180, start, .24, 'sawtooth', .045);
      noiseBurst(start, .16, 1200, 2400, .05);
    });
  },
  // 🔥 Fogo: labareda batendo — sopro grave que sobe + estalos.
  heroFogo: () => {
    noiseBurst(0, 1.9, 240, 1500, .2);
    noiseBurst(.15, 1.4, 500, 2200, .12);
    toneSlide(110, 420, 0, 1.1, 'sawtooth', .07);
    tone(58, 0, 1.2, 'sine', .18);
    [.1, .32, .55, .78, 1.02, 1.28].forEach((start, i) => {
      noiseBurst(start, .07, 1800 + i * 300, 700, .11); // estalo da chama
    });
  },
  // ❄️ Gelo: congelando e estalando, cristal quebrando no fim.
  heroGelo: () => {
    toneSlide(2800, 900, 0, .9, 'sine', .08);
    [2093, 2637, 3136, 3520].forEach((f, i) => tone(f, i * .16, .5, 'sine', .09));
    [.05, .22, .4, .58, .76].forEach((start, i) => {
      noiseBurst(start, .05, 4200 - i * 350, 2600, .1); // estalo do gelo
    });
    noiseBurst(1.0, .45, 5200, 1800, .13); // cristal estilhaçando
    tone(4186, 1.0, .6, 'sine', .07);
  },
  // ⚡ Raio: estalo do relâmpago + trovão rolando.
  heroRaio: () => {
    noiseBurst(0, .18, 6000, 900, .2); // estalo
    toneSlide(2400, 140, 0, .3, 'square', .1);
    tone(52, .08, 1.6, 'sine', .24); // trovão grave
    noiseBurst(.1, 1.7, 320, 70, .18);
    noiseBurst(.75, .9, 500, 90, .12); // eco do trovão
    toneSlide(1800, 200, .85, .2, 'square', .06); // segundo clarão
  },
  // 🌙 Noite: sininhos de estrela + coruja ao longe.
  heroNoite: () => {
    [1319, 1568, 2093, 2637].forEach((f, i) => tone(f, i * .24, .7, 'sine', .07));
    toneSlide(392, 370, .25, .3, 'sine', .09); // huuu
    toneSlide(392, 349, .75, .45, 'sine', .09); // huuuu
    tone(196, 0, 1.6, 'triangle', .05);
  },
  // 🌸 Flora: harpa subindo + passarinhos.
  heroFlores: () => {
    [523, 659, 784, 1047, 1319, 1568].forEach((f, i) => tone(f, i * .13, .55, 'triangle', .09));
    [.55, .85, 1.15].forEach((start) => {
      toneSlide(2400, 3400, start, .12, 'sine', .05); // piu
      toneSlide(3400, 2600, start + .13, .1, 'sine', .04);
    });
    noiseBurst(0, 1.3, 900, 1600, .035); // brisa nas folhas
  },
  // 🪨 Rocha: estrondo + pedras caindo.
  heroPedra: () => {
    tone(46, 0, 1.1, 'sine', .28); // estrondo
    noiseBurst(0, .8, 260, 60, .2);
    [.35, .62, .9, 1.15].forEach((start, i) => {
      tone(88 - i * 8, start, .3, 'sine', .18); // pedra batendo
      noiseBurst(start, .16, 420, 120, .1);
    });
  },
  // 🌬️ Ventania: rajadas soprando forte, duas ondas.
  heroVento: () => {
    noiseBurst(0, 1.1, 420, 2100, .17);
    noiseBurst(.35, .9, 300, 1400, .1);
    noiseBurst(.7, 1.2, 600, 2600, .19);
    toneSlide(300, 950, 0, .9, 'sine', .05); // assobio do vento
    toneSlide(950, 380, .9, .9, 'sine', .045);
  },
  // 🏎️ Carro de corrida (wilton, 2026-12-12): mesmo capricho dos
  // heróis — motor roncando e trocando de marcha, turbo assobiando,
  // vento varrendo, pneu cantando na largada e o carro passando com
  // efeito Doppler (o som cai quando ele some na pista).
  carRace: () => {
    // largada: pneu cantando + ronco subindo
    noiseBurst(0, .45, 2600, 4200, .12);
    toneSlide(70, 240, 0, .55, 'sawtooth', .14);
    toneSlide(140, 480, 0, .55, 'square', .05);
    tone(46, 0, .7, 'sine', .2);
    // marchas: sobe, cai um pouco, sobe mais forte
    toneSlide(210, 520, .5, .55, 'sawtooth', .13);
    toneSlide(420, 1040, .5, .55, 'square', .045);
    toneSlide(300, 760, 1.05, .7, 'sawtooth', .14);
    toneSlide(600, 1520, 1.05, .7, 'square', .04);
    // turbo assobiando por cima do motor
    toneSlide(1800, 3400, .65, 1.0, 'sine', .045);
    toneSlide(3400, 2100, 1.7, .6, 'sine', .035);
    // vento varrendo a tela enquanto ele atravessa
    noiseBurst(.25, 1.5, 500, 2400, .16);
    noiseBurst(.9, 1.3, 700, 3000, .13);
    noiseBurst(1.7, 1.1, 2400, 500, .11);
    // escapamento estourando
    [1.02, 1.72, 2.28].forEach((start) => {
      noiseBurst(start, .09, 900, 250, .14);
      tone(82, start, .16, 'sine', .16);
    });
    // passando e sumindo: pitch despenca (Doppler)
    toneSlide(680, 150, 1.85, 1.05, 'sawtooth', .1);
    toneSlide(1360, 300, 1.85, 1.05, 'square', .03);
  },
};

// ---------- Chamar atenção vibrando 📣📳 ----------
// Três toques fortes no mesmo ritmo das batidas do som (0s, 0,28s,
// 0,56s): o celular treme na mesa junto com o tof, tof, tof.
// iPhone não vibra por site (navigator.vibrate não existe lá) —
// nesses aparelhos fica só o som e a tela tremendo, sem erro.
const NUDGE_VIBRATE = [170, 110, 170, 110, 240];
function reducedMotion() {
  return !!(window.matchMedia
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
}
function vibratePattern(pattern) {
  try {
    if (navigator && typeof navigator.vibrate === 'function') {
      navigator.vibrate(reducedMotion() ? [40] : pattern);
    }
  } catch { /* aparelho sem suporte: segue só com som/tela */ }
}
// Efeito completo do chamar atenção, igual pra quem manda e pra quem
// recebe: tela tremendo + batidas + vibração sincronizada.
function playNudgeFx() {
  if (!reducedMotion()) {
    document.body.classList.remove('nudge');
    void document.body.offsetWidth;
    document.body.classList.add('nudge');
  }
  sounds.nudge();
  vibratePattern(NUDGE_VIBRATE);
}

// ---------- Sons dos itens premium/elite 👑🔊 ----------
// Pedido do wilton em 2026-12-10: tudo que é prêmio/elite, de design
// mais pra frente, tem efeito de som de acordo com cada figura, cada
// um com seu estilo — ao enviar, ao receber e ao tocar pra reproduzir.
// Quem só vê/reproduz OUVE o som; enviar continua exigindo compra
// (servidor valida). Heróis, winks e chamar atenção já têm som próprio.
// Tudo WebAudio gerado na hora, sem arquivo de fora, volume marcante
// sem estourar; vibração leve combinando (reduced-motion: só 40ms via
// vibratePattern; sem suporte, sem erro).
const PREMIUM_EMOJI_SOUNDS = {
  // 👑 Fanfarra real: trompetes subindo e acorde de coroação.
  'coroa-dourada': { vibrate: [60, 60, 60, 60, 140], play: () => {
    [523, 659, 784, 1047].forEach((f, i) => {
      tone(f, i * .16, .34, 'square', .055);
      tone(f * 2, i * .16, .3, 'triangle', .04);
    });
    [523, 659, 784, 1047].forEach((f) => tone(f, .68, .8, 'triangle', .07));
    tone(131, .68, .8, 'sine', .12);
    noiseBurst(.68, .5, 5000, 8000, .03); // brilho do ouro
  } },
  // 🔥 Labareda: sopro de chama subindo com estalos.
  'chama-viva': { vibrate: [90, 60, 90, 60, 160], play: () => {
    noiseBurst(0, 1.3, 300, 1800, .16);
    noiseBurst(.2, .9, 700, 2600, .09);
    toneSlide(130, 460, 0, .8, 'sawtooth', .05);
    [.08, .3, .52, .76].forEach((start, i) => noiseBurst(start, .06, 2000 + i * 250, 800, .09));
  } },
  // 💖 Coração neon: batida dupla com brilho eletrônico.
  'coracao-neon': { vibrate: [70, 90, 120], play: () => {
    [0, .42].forEach((start) => {
      tone(82, start, .22, 'sine', .22); // tum
      tone(65, start + .17, .26, 'sine', .2); // tum
      tone(1568, start, .3, 'sine', .045); // brilho neon
      tone(2093, start + .17, .34, 'sine', .04);
    });
  } },
  // 😂 Gargalhada: ha-ha-ha descendo, cada vez mais rápido.
  'risada-gigante': { vibrate: [40, 50, 40, 50, 40, 50, 90], play: () => {
    [880, 830, 784, 740, 698, 659].forEach((f, i) => {
      toneSlide(f, f * .72, i * .15, .13, 'square', .07);
      toneSlide(f * 2, f * 1.45, i * .15, .11, 'sawtooth', .03);
    });
  } },
  // ⭐ Brilho de estrela: sininhos cintilando pra cima.
  'estrela-diamante': { vibrate: [35, 60, 35, 60, 90], play: () => {
    [1568, 2093, 2637, 3136, 4186].forEach((f, i) => tone(f, i * .13, .7, 'sine', .07));
    tone(5274, .68, .9, 'sine', .05);
    noiseBurst(.1, .8, 7000, 10000, .025);
  } },
  // 📣 Megafone de ouro: OU, OU, OU! com eco dourado.
  'megafone-ouro': { vibrate: [100, 80, 100, 80, 180], play: () => {
    [0, .3, .6].forEach((start, i) => {
      toneSlide(440 + i * 50, 800 + i * 80, start, .22, 'square', .1);
      toneSlide(880 + i * 100, 1600 + i * 160, start, .22, 'triangle', .05);
      tone(2637, start + .05, .3, 'sine', .03); // eco do ouro
    });
  } },
  // ⚽ Gol em chamas: apito, chute e torcida explodindo.
  'gol-chamas': { vibrate: [50, 60, 160, 60, 160], play: () => {
    [0, 1, 2, 3, 4, 5].forEach((i) => tone(i % 2 ? 2637 : 2217, i * .035, .045, 'square', .04)); // apito
    tone(90, .3, .25, 'sine', .22); // chute
    noiseBurst(.32, 1.2, 600, 2400, .15); // torcida
    noiseBurst(.45, 1.0, 900, 3000, .1);
    [784, 988, 1175, 1568].forEach((f, i) => tone(f, .4 + i * .11, .3, 'triangle', .06));
  } },
  // 🐱 Gato gold: miado subindo e descendo com sininho.
  'gato-gold': { vibrate: [60, 80, 110], play: () => {
    toneSlide(620, 980, 0, .28, 'sawtooth', .045); // mi-
    toneSlide(980, 540, .28, .42, 'sawtooth', .05); // -au
    toneSlide(1240, 1960, 0, .28, 'sine', .05);
    toneSlide(1960, 1080, .28, .42, 'sine', .05);
    tone(3136, .72, .5, 'sine', .05); // sininho de ouro
  } },
};
// Toques de chamada 🔔: padrões próprios via WebAudio, cada um com
// ~3s de melodia; na chamada recebida repete com vibração até 30s
// (tempo que wilton definiu) ou até atender/recusar/cancelar.
const RINGTONE_MAX_MS = 30000;
let incomingRingTimer = null;
let incomingRingStopTimer = null;
function playRingtonePattern(id) {
  switch (id) {
    case 'chama-viva': // labareda + sininhos subindo
      noiseBurst(0, 1.6, 300, 1600, .13);
      [659, 880, 1109, 1319].forEach((f, i) => tone(f, i * .22, .5, 'triangle', .1));
      tone(98, 0, 1.2, 'sine', .14);
      return 2400;
    case 'vinil': // agulha no disco + melodia retrô
      noiseBurst(0, .35, 3000, 5000, .04);
      [523, 659, 784, 659, 880, 784].forEach((f, i) => tone(f, .3 + i * .3, .34, 'triangle', .1));
      return 2600;
    case 'neon': // ondas brilhando
      [784, 988, 1175, 1568, 1175, 988].forEach((f, i) => {
        tone(f, i * .24, .42, 'sine', .1);
        tone(f * 2, i * .24, .3, 'sine', .035);
      });
      return 2400;
    case 'cassete': // play apertando + fita rodando
      tone(220, 0, .1, 'square', .08); tone(220, .16, .1, 'square', .08);
      [440, 554, 659, 554, 440, 659].forEach((f, i) => tone(f, .4 + i * .28, .32, 'triangle', .09));
      noiseBurst(.4, 1.7, 4000, 6000, .02);
      return 2600;
    case 'palco': // holofote + acorde de show
      toneSlide(300, 1200, 0, .5, 'sawtooth', .05);
      [523, 659, 784, 1047].forEach((f, i) => tone(f, .45 + i * .16, .8, 'triangle', .1));
      [1047, 1319, 1568].forEach((f, i) => tone(f, 1.25 + i * .16, .7, 'triangle', .09));
      return 2600;
    case 'equalizador': // batida grave + barras subindo
      [0, .5, 1.0, 1.5].forEach((start) => tone(65, start, .3, 'sine', .2));
      [392, 494, 587, 740, 880, 740, 587, 880].forEach((f, i) => tone(f, i * .24, .3, 'square', .05));
      return 2400;
    case 'corrida': // motor acelerando + buzina neon
      toneSlide(90, 420, 0, 1.1, 'sawtooth', .09);
      noiseBurst(0, 1.1, 500, 2400, .08);
      [880, 880, 1175].forEach((f, i) => tone(f, 1.2 + i * .3, .26, 'square', .07));
      return 2600;
    case 'chamaai':
    default: // 📣 OU, OU, OU! — o som próprio do ChamaAí
      [0, .42, .84].forEach((start, i) => {
        toneSlide(420 + i * 60, 760 + i * 90, start, .3, 'square', .11);
        toneSlide(840 + i * 120, 1520 + i * 180, start, .3, 'sawtooth', .04);
        noiseBurst(start, .18, 1200, 2400, .045);
      });
      [784, 988, 1319].forEach((f, i) => tone(f, 1.35 + i * .18, .4, 'triangle', .09));
      return 2600;
  }
}
function stopIncomingRing() {
  if (incomingRingTimer) { clearInterval(incomingRingTimer); incomingRingTimer = null; }
  if (incomingRingStopTimer) { clearTimeout(incomingRingStopTimer); incomingRingStopTimer = null; }
}
function startIncomingRing() {
  stopIncomingRing();
  const id = currentRingtone().id;
  const cycle = () => {
    playRingtonePattern(id);
    if (navigator.vibrate) navigator.vibrate([220, 120, 220, 120, 320]);
  };
  cycle();
  incomingRingTimer = setInterval(cycle, 2800);
  // Até 30s tocando: depois para o som (a chamada segue na tela
  // até atender/recusar/quem chamou desistir).
  incomingRingStopTimer = setTimeout(stopIncomingRing, RINGTONE_MAX_MS);
}

// Signos ✨: som místico pelo elemento (fogo/terra/ar/água), com a
// nota base mudando por signo — cada um tem sua variação própria.
const SIGNO_ELEMENTS = {
  aries: 'fogo', leao: 'fogo', sagitario: 'fogo',
  touro: 'terra', virgem: 'terra', capricornio: 'terra',
  gemeos: 'ar', libra: 'ar', aquario: 'ar',
  cancer: 'agua', escorpiao: 'agua', peixes: 'agua',
};
const SIGNO_BASE = {
  aries: 440, touro: 392, gemeos: 494, cancer: 349, leao: 466, virgem: 415,
  libra: 523, escorpiao: 370, sagitario: 587, capricornio: 330, aquario: 554, peixes: 311,
};
function playSignoSound(signoId) {
  const element = SIGNO_ELEMENTS[signoId];
  const base = SIGNO_BASE[signoId];
  if (!element || !base) return false;
  if (element === 'fogo') { // chama mística subindo
    noiseBurst(0, 1.0, 350, 1700, .1);
    [1, 1.5, 2, 3].forEach((m, i) => tone(base * m, i * .15, .55, 'sawtooth', .045));
    tone(base / 2, 0, 1.0, 'sine', .1);
  } else if (element === 'terra') { // sino grave da terra
    [1, 1.5, 2].forEach((m, i) => tone(base * m, i * .22, .9, 'triangle', .09));
    tone(base / 2, 0, .5, 'sine', .16); // tambor da terra
    tone(base / 2, .45, .6, 'sine', .13);
  } else if (element === 'ar') { // arpejo leve soprando
    [1, 1.25, 1.5, 2, 2.5].forEach((m, i) => tone(base * m, i * .12, .6, 'sine', .06));
    noiseBurst(0, 1.0, 900, 2200, .04); // brisa
  } else { // água: ondas deslizando
    [0, .35, .7].forEach((start, i) => {
      toneSlide(base * (1 + i * .25), base * (1.5 + i * .25), start, .45, 'sine', .07);
    });
    noiseBurst(0, 1.2, 500, 1100, .05); // maré
    tone(base * 3, .8, .7, 'sine', .04); // gota de cristal
  }
  vibratePattern([45, 70, 45, 70, 110]);
  return true;
}
// Pastas pagas de países: boas-vindas curta no estilo da região
// (sino, tambor ou flauta, tudo original) e a expressão da figurinha
// muda o desenho da melodia — chorando desce, alegre sobe, beijo estala.
const COUNTRY_KIT_SOUNDS = {
  japao: { style: 'sino', base: 880 }, 'japao-menino': { style: 'sino', base: 740 },
  coreia: { style: 'sino', base: 988 }, 'coreia-menino': { style: 'sino', base: 831 },
  china: { style: 'sino', base: 784 }, 'china-menino': { style: 'sino', base: 659 },
  tailandia: { style: 'flauta', base: 698 }, 'tailandia-menino': { style: 'flauta', base: 587 },
  vietna: { style: 'flauta', base: 740 }, 'vietna-menino': { style: 'flauta', base: 622 },
  filipinas: { style: 'flauta', base: 831 }, indonesia: { style: 'sino', base: 698 },
  brasil: { style: 'tambor', base: 523 }, 'brasil-menino': { style: 'tambor', base: 466 },
  mexico: { style: 'tambor', base: 587 }, chile: { style: 'flauta', base: 659 },
  eua: { style: 'tambor', base: 659 }, mongolia: { style: 'tambor', base: 392 },
  israel: { style: 'flauta', base: 880 }, 'israel-menino': { style: 'flauta', base: 740 },
};
function playCountrySound(sticker) {
  const kit = sticker && COUNTRY_KIT_SOUNDS[sticker.kit];
  if (!kit) return false;
  const expr = String(sticker.id || '').slice(String(sticker.kit).length + 1);
  const b = kit.base;
  // Contorno pela expressão: [multiplicadores da nota base, passo]
  const contours = {
    chorando: [[1.25, 1, .84, .71], .2], alegre: [[1, 1.25, 1.5, 2], .11],
    autoestima: [[1, 1.5, 2, 2], .15], beijo: [[2, 2.5], .18],
    apaixonada: [[1, 1.25, 1.5], .24], apaixonado: [[1, 1.25, 1.5], .24],
    brava: [[.71, .67, .71], .16], bravo: [[.71, .67, .71], .16],
    vergonha: [[1.19, 1.12, 1.19], .2], coracao: [[1, 1.25, 1.5, 2], .18],
  };
  const [notes, step] = contours[expr] || [[1, 1.25, 1.5], .15];
  if (kit.style === 'sino') {
    notes.forEach((m, i) => {
      tone(b * m, i * step, .8, 'sine', .08);
      tone(b * m * 2.76, i * step, .35, 'sine', .025); // harmônico do sino
    });
  } else if (kit.style === 'flauta') {
    notes.forEach((m, i) => toneSlide(b * m * .94, b * m, i * step, step + .22, 'sine', .09));
    noiseBurst(0, notes.length * step + .3, 1400, 2000, .02); // sopro
  } else { // tambor de boas-vindas + melodia curta
    [0, .18, .36, .54].forEach((start, i) => {
      tone(i % 2 ? 98 : 74, start, .2, 'sine', .18);
      noiseBurst(start, .06, 900, 400, .06);
    });
    notes.forEach((m, i) => tone(b * m, .1 + i * step, .35, 'triangle', .07));
  }
  if (expr === 'beijo') { // estalo do beijo no fim
    noiseBurst(notes.length * step + .05, .07, 2400, 900, .1);
    tone(1320, notes.length * step + .05, .16, 'sine', .08);
  }
  if (expr === 'apaixonada' || expr === 'apaixonado' || expr === 'coracao') {
    tone(82, 0, .2, 'sine', .14); tone(65, .17, .24, 'sine', .12); // coração
  }
  vibratePattern([45, 60, 45, 60, 90]);
  return true;
}
// Toca o som premium do item (emoji premium, signo ou país pago).
// Herói/wink/chamar atenção já têm efeito próprio — aqui devolve
// false pra não dobrar. Item comum também devolve false.
function playPremiumItemSound(kind, itemId) {
  try {
    if (kind === 'premium') {
      const spec = PREMIUM_EMOJI_SOUNDS[itemId];
      if (!spec) return false;
      spec.play();
      vibratePattern(spec.vibrate);
      return true;
    }
    const sticker = stickerById(itemId);
    if (!sticker || sticker.kit === 'herois') return false;
    if (sticker.signo) return playSignoSound(sticker.signo);
    if (sticker.paid) return playCountrySound(sticker);
    return false;
  } catch { return false; /* sem som, sem problema */ }
}
// Som premium da mensagem recebida (DM ou grupo): quem recebe ouve
// o estilo da figura na hora, mesmo sem ter comprado.
function playMessagePremiumSound(message) {
  if (!message) return false;
  if (message.type === 'premium-emoji') return playPremiumItemSound('premium', message.premiumEmoji);
  if (message.type === 'sticker') return playPremiumItemSound('sticker', message.sticker);
  return false;
}

// ---------- Utilidades ----------
function toast(text) {
  const el = $('toast');
  el.textContent = text;
  el.classList.remove('hidden');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => el.classList.add('hidden'), 3200);
}
function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
}
// Arte do app (figurinha, signo, emoji premium): sempre com ?v=<versão>
// pra furar qualquer 404/cache velho guardado no aparelho (foi assim que
// as figurinhas de signo apareceram quebradas no painel em 2026-12-10:
// sem a versão, o celular reusava a resposta antiga). Se mesmo assim a
// imagem falhar, entra o nome da figura no lugar — nunca quadrado quebrado.
function assetUrl(file) {
  return `${file}?v=${window.CHAMAAI_VERSION || '1'}`;
}
function artImgFallback(img) {
  const s = document.createElement('span');
  s.className = 'art-fallback';
  s.textContent = img.dataset.artLabel || '📣';
  img.replaceWith(s);
}
function artImg(file, label, cls) {
  return `<img loading="lazy" decoding="async"${cls ? ` class="${cls}"` : ''} src="${assetUrl(file)}" alt="" draggable="false" ` +
    `data-art-label="${esc(label || '📣')}" onerror="artImgFallback(this)">`;
}

// ---------- Notificações 🔔 (pedido do wilton em 2026-12-10) ----------
// Notificação do aparelho: mensagem nova, chamada de vídeo, pedido
// de contato, chama na música e missão completa. Com o app aberto
// ou em segundo plano avisa daqui; com o app FECHADO quem avisa é o
// Web Push do servidor (2026-12-20, ver syncPushSubscription).
const NOTIFY_PREF_KEY = 'chamaai_notificacoes';
let swRegistration = null;
function notifySupported() {
  return typeof window !== 'undefined' && 'Notification' in window;
}
function notifyPermission() {
  return notifySupported() ? Notification.permission : 'unsupported';
}
function notifyPrefOn() {
  try {
    const saved = localStorage.getItem(NOTIFY_PREF_KEY);
    if (saved !== null) return saved === '1';
  } catch { /* sem localStorage: vale a permissão */ }
  return notifyPermission() === 'granted';
}
function setNotifyPref(on) {
  try { localStorage.setItem(NOTIFY_PREF_KEY, on ? '1' : '0'); } catch { /* ok */ }
}
// A pessoa tocou em ativar mas a permissão estava bloqueada: quando
// ela liberar nas configurações do navegador e voltar pra aba, a
// gente ativa sozinho, sem ela precisar tocar de novo.
const NOTIFY_PENDING_KEY = 'chamaai_notificacoes_pendente';
function notifyPending() {
  try { return localStorage.getItem(NOTIFY_PENDING_KEY) === '1'; } catch { return false; }
}
function setNotifyPending(on) {
  try {
    if (on) localStorage.setItem(NOTIFY_PENDING_KEY, '1');
    else localStorage.removeItem(NOTIFY_PENDING_KEY);
  } catch { /* ok */ }
}
// Só avisa fora do app (aba em segundo plano ou sem foco): dentro do
// ChamaAí a pessoa já está vendo o toast/efeito na tela.
function appInBackground() {
  return document.hidden || (typeof document.hasFocus === 'function' && !document.hasFocus());
}
function shouldNotify() {
  return notifyPrefOn() && notifyPermission() === 'granted' && appInBackground();
}
let swRegisterPromise = null;
function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return Promise.resolve(null);
  if (swRegistration) return Promise.resolve(swRegistration);
  if (!swRegisterPromise) {
    swRegisterPromise = navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' })
      .then((reg) => { swRegistration = reg; return reg; })
      .catch(() => null); // sem SW o app segue normal
  }
  return swRegisterPromise;
}
// Garante o service worker registrado E ativo antes de mostrar a
// notificação de confirmação (no Android só ele mostra). Se o SW
// falhar ou demorar, devolve null e quem chamou usa o caminho direto.
async function ensureServiceWorkerReady() {
  const reg = await registerServiceWorker();
  if (!reg) return null;
  if (reg.active) return reg;
  try {
    const ready = await Promise.race([
      navigator.serviceWorker.ready,
      new Promise((resolve) => setTimeout(() => resolve(null), 3000)),
    ]);
    if (ready) { swRegistration = ready; return ready; }
  } catch { /* usa o registro mesmo assim */ }
  return reg;
}
// ---------- Push com app fechado 🔔📲 (wilton, 2026-12-20) ----------
// Inscrição Web Push do aparelho: com a permissão liberada e a
// preferência ligada, o aparelho se inscreve no servidor e passa a
// receber mensagem/chamada/pedido/sininho mesmo com o app fechado.
// Desligar no Perfil desinscreve de verdade (aparelho + servidor).
const PUSH_PROMPT_KEY = 'chamaai_push_convite_em';
let pushConfigCache = null;
function pushSupported() {
  return notifySupported() && 'serviceWorker' in navigator
    && 'PushManager' in window;
}
function urlBase64ToUint8Array(base64String) {
  const padding = '='.repeat((4 - base64String.length % 4) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(base64);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}
async function fetchPushConfig() {
  if (pushConfigCache) return pushConfigCache;
  try {
    pushConfigCache = await api('/api/push/config');
  } catch { pushConfigCache = { enabled: false, publicKey: '' }; }
  return pushConfigCache;
}
// Sincroniza a inscrição deste aparelho com a conta logada. Com
// create=false só reenvia a que já existe (ao entrar no app); com
// create=true cria a inscrição (toque em ativar). Nunca quebra o app.
async function syncPushSubscription(create) {
  try {
    if (!pushSupported() || !state.token) return false;
    if (notifyPermission() !== 'granted' || !notifyPrefOn()) return false;
    const cfg = await fetchPushConfig();
    if (!cfg.enabled || !cfg.publicKey) return false;
    const reg = await ensureServiceWorkerReady();
    if (!reg || !reg.pushManager) return false;
    let sub = await reg.pushManager.getSubscription();
    if (!sub && create) {
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(cfg.publicKey),
      });
    }
    if (!sub) return false;
    await api('/api/push/subscribe', {
      method: 'POST', body: { subscription: sub.toJSON() },
    });
    return true;
  } catch { return false; }
}
async function deactivatePushSubscription(capturedToken) {
  try {
    if (!pushSupported()) return;
    const token = capturedToken || state.token;
    const reg = await ensureServiceWorkerReady();
    const sub = reg && reg.pushManager
      ? await reg.pushManager.getSubscription() : null;
    if (sub) {
      // Servidor primeiro (token capturado: ao sair da conta ele é
      // apagado da tela na hora), aparelho depois.
      try {
        await fetch('/api/push/unsubscribe', {
          method: 'POST', keepalive: true,
          headers: { 'Content-Type': 'application/json',
            Authorization: 'Bearer ' + token },
          body: JSON.stringify({ endpoint: sub.endpoint }),
        });
      } catch { /* sem rede: a inscrição morta sai no próximo aviso */ }
      await sub.unsubscribe().catch(() => {});
    }
  } catch { /* desligar nunca pode travar a tela */ }
}
// Tela de ativar (amostra aprovada pelo wilton em 2026-12-20):
// aparece uma vez depois de entrar, só se ainda não ativou e o
// servidor já tem o push ligado. "Agora não" adia por 7 dias; dá
// pra ativar quando quiser no Perfil.
async function maybeShowPushPrompt() {
  try {
    if (!state.me || !pushSupported()) return;
    if (notifyIsOn()) { syncPushSubscription(false); return; }
    if (notifyPermission() === 'denied') return;
    const last = Number(localStorage.getItem(PUSH_PROMPT_KEY) || 0);
    if (last && Date.now() - last < 7 * 24 * 3600 * 1000) return;
    const cfg = await fetchPushConfig();
    if (!cfg.enabled) return;
    if (document.getElementById('push-prompt-modal')) return;
    if (tutorialIsOpen()) return; // tutorial primeiro 🎓
    if (document.getElementById('apk-update-modal')) return;
    const modal = document.createElement('div');
    modal.id = 'push-prompt-modal';
    modal.className = 'modal push-prompt-modal';
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('aria-labelledby', 'push-prompt-title');
    modal.innerHTML =
      '<div class="push-prompt-card">' +
        '<div class="push-prompt-brand">ChamaAí</div>' +
        '<div class="push-prompt-mascot"><img loading="lazy" decoding="async" src="/icon-512.png" alt="ChamaNego, mascote do ChamaAí"><span class="push-prompt-bell" aria-hidden="true">🔔</span></div>' +
        '<h2 id="push-prompt-title" class="push-prompt-title">Não perde nenhuma<br><span>chamada!</span></h2>' +
        '<p class="push-prompt-text">Ativa as notificações e o ChamaAí te avisa mesmo com o aplicativo fechado.</p>' +
        '<div class="push-prompt-rows">' +
          '<div class="push-prompt-row"><span class="push-prompt-chip chip-msg">MSG</span><div><strong>Mensagem nova</strong><small>Quem te chamar aparece na tela</small></div></div>' +
          '<div class="push-prompt-row"><span class="push-prompt-chip chip-live">LIVE</span><div><strong>Chamada de vídeo</strong><small>Te chamando… toca pra atender</small></div></div>' +
          '<div class="push-prompt-row"><span class="push-prompt-chip chip-novo">NOVO</span><div><strong>Live e novidades</strong><small>Quem tu segue entrou ao vivo</small></div></div>' +
        '</div>' +
        '<button type="button" class="push-prompt-activate" id="push-prompt-activate">Ativar notificações</button>' +
        '<button type="button" class="push-prompt-later" id="push-prompt-later">Agora não</button>' +
        '<p class="push-prompt-foot">O Android vai perguntar: toca em Permitir.<br>Dá pra desligar quando quiser no Perfil.</p>' +
      '</div>';
    document.body.appendChild(modal);
    const close = () => {
      try { localStorage.setItem(PUSH_PROMPT_KEY, String(Date.now())); } catch { /* ok */ }
      modal.remove();
    };
    modal.querySelector('#push-prompt-later').addEventListener('click', close);
    modal.querySelector('#push-prompt-activate').addEventListener('click', () => {
      close();
      onNotifyButtonClick();
    });
  } catch { /* convite é bônus, nunca trava a entrada */ }
}
// Toque no push com o app fechado abre /?aviso=...: ao entrar, abre
// o lugar certo (conversa, grupo, pedidos, live) e limpa a URL.
function handlePushDeepLink() {
  try {
    const params = new URLSearchParams(location.search);
    const kind = params.get('aviso');
    if (!kind || !state.me) return;
    const data = { kind, userId: params.get('de') || '',
      groupId: params.get('grupo') || '' };
    history.replaceState(null, '', location.pathname);
    setTimeout(() => handleNotifyClick(data), 600);
  } catch { /* segue normal */ }
}
async function showAppNotification(title, body, opts = {}) {
  if (!notifySupported() || notifyPermission() !== 'granted') return false;
  const options = {
    body,
    tag: opts.tag || 'chamaai',
    renotify: !!opts.urgent,
    requireInteraction: !!opts.urgent,
    data: opts.data || {},
  };
  // No Android só o service worker mostra notificação; no computador
  // o construtor direto também funciona e guarda o clique aqui.
  try {
    const reg = await ensureServiceWorkerReady();
    if (reg && reg.showNotification) {
      await reg.showNotification(title, options);
      return true;
    }
  } catch { /* tenta o caminho direto abaixo */ }
  try {
    const n = new Notification(title, options);
    n.onclick = () => { try { window.focus(); } catch { /* ok */ } n.close(); handleNotifyClick(options.data); };
    return true;
  } catch { return false; }
}
function notifyIfBackground(title, body, opts = {}) {
  if (!shouldNotify()) return false;
  showAppNotification(title, body, opts);
  return true;
}
async function closeAppNotification(tag) {
  try {
    const reg = swRegistration || await registerServiceWorker();
    if (reg && reg.getNotifications) {
      for (const n of await reg.getNotifications({ tag })) n.close();
    }
  } catch { /* ok */ }
}
// Toque na notificação: traz o app pra frente e abre o lugar certo.
function handleNotifyClick(data) {
  if (!data || !state.me) return;
  if (data.kind === 'group' && data.groupId) openGroup(data.groupId);
  else if (data.kind === 'message' && data.userId) openConversation(data.userId);
  else if (data.kind === 'request') {
    switchTab('contacts');
    const el = $('incoming-title');
    if (el && el.scrollIntoView) el.scrollIntoView({ behavior: 'smooth' });
  } else if (data.kind === 'mission' || data.kind === 'flame') switchTab('missions');
  else if (data.kind === 'bug' && state.me.isOwner) switchTab('base');
  else if (data.kind === 'bell-post') { switchTab('home'); loadFeed(); }
  else if (data.kind === 'live') switchTab('live');
  // kind 'call': a tela de chamada recebida já está aberta, só focar.
}
if ('serviceWorker' in navigator && navigator.serviceWorker.addEventListener) {
  navigator.serviceWorker.addEventListener('message', (ev) => {
    if (ev.data && ev.data.type === 'chamaai:sw-updated') {
      // SW novo assumiu: confere versão já (cache inteligente ⚡).
      if (typeof checkForUpdate === 'function') checkForUpdate();
    }
    if (ev.data && ev.data.type === 'chamaai:notification-click') {
      try { window.focus(); } catch { /* ok */ }
      handleNotifyClick(ev.data.data);
    }
    if (ev.data && ev.data.type === 'chamaai:push-subscription-changed') {
      syncPushSubscription(false);
    }
  });
}
registerServiceWorker();

// ---------- Instalar aplicativo (PWA, caminho pro APK) ----------
// O navegador oferece a instalação pelo evento beforeinstallprompt:
// guardamos o convite e o botão do Perfil (e a barra 📲 Baixar
// aplicativo embaixo da tela de entrada) chamam a instalação de
// verdade. A barra da entrada fica sempre visível até instalar;
// sem convite (ex.: iPhone), ela abre a orientação de Adicionar
// à Tela de Início. Já instalado (standalone), a barra some e o
// botão do Perfil vira ✅.
let deferredInstallPrompt = null;
function appInstalled() {
  try {
    return (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches)
      || window.navigator.standalone === true;
  } catch { return false; }
}
function renderInstallSetting() {
  const btn = $('btn-install');
  const status = $('install-status');
  const splashBtn = $('splash-install');
  const installed = appInstalled();
  if (splashBtn) splashBtn.classList.toggle('hidden', installed);
  const splashHelp = $('splash-install-help');
  if (splashHelp && installed) splashHelp.classList.add('hidden');
  if (!btn || !status) return;
  btn.disabled = installed;
  btn.classList.toggle('is-on', installed);
  btn.classList.toggle('primary', !installed);
  if (installed) {
    btn.textContent = '✅ Aplicativo instalado neste aparelho';
    status.textContent = '✅ Você já está usando o ChamaAí instalado. Quem chama, resolve! 📣';
    const help = $('install-help');
    if (help) help.classList.add('hidden');
  } else if (deferredInstallPrompt) {
    btn.textContent = '📲 Instalar aplicativo';
    status.textContent = 'Toque para instalar na tela inicial do celular.';
  } else {
    btn.textContent = '📲 Instalar aplicativo';
    status.textContent = 'Se o navegador não oferecer a instalação aqui, siga o passo a passo abaixo.';
  }
}
async function onInstallButtonClick(fromSplash) {
  if (appInstalled()) { renderInstallSetting(); return; }
  if (deferredInstallPrompt) {
    const promptEvent = deferredInstallPrompt;
    deferredInstallPrompt = null;
    try {
      await promptEvent.prompt();
      const choice = await promptEvent.userChoice;
      if (choice && choice.outcome === 'accepted') {
        toast('Instalando o ChamaAí… 📲');
      } else {
        toast('Instalação cancelada. Dá pra instalar depois no Perfil. 📣');
      }
    } catch { /* convite expirou: cai no passo a passo */ }
    renderInstallSetting();
    return;
  }
  if (fromSplash) {
    // Barra da entrada sem convite do navegador (ex.: iPhone):
    // orienta a Adicionar à Tela de Início ali mesmo na entrada.
    const splashHelp = $('splash-install-help');
    if (splashHelp) splashHelp.classList.toggle('hidden');
    toast('Segue a orientação pra baixar pelo navegador. 📲');
    return;
  }
  const help = $('install-help');
  if (help) {
    help.classList.remove('hidden');
    if (help.scrollIntoView) help.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }
  toast('Segue o passo a passo pra instalar pelo navegador. 📲');
}
window.addEventListener('beforeinstallprompt', (ev) => {
  ev.preventDefault(); // o convite aparece no nosso botão, na hora certa
  deferredInstallPrompt = ev;
  renderInstallSetting();
});
window.addEventListener('appinstalled', () => {
  deferredInstallPrompt = null;
  renderInstallSetting();
  toast('ChamaAí instalado! 🎉 Procura o ChamaNego na tela inicial.');
});
renderInstallSetting();
// Ajuste no Perfil: BOTÃO grande (não checkbox). O toque no botão é
// o gesto que faz o navegador mostrar o pedido de permissão; com a
// permissão já negada o navegador não pergunta de novo, então o
// botão vira "Tentar de novo" com o passo a passo de desbloqueio.
function notifyIsOn() {
  return notifyPrefOn() && notifyPermission() === 'granted';
}
function renderNotifySetting() {
  const btn = $('btn-notifications');
  const status = $('notify-status');
  const help = $('notify-blocked-help');
  if (!btn || !status) return;
  const perm = notifyPermission();
  const on = notifyIsOn();
  btn.disabled = perm === 'unsupported';
  btn.classList.toggle('is-on', on);
  btn.classList.toggle('primary', !on);
  if (help) help.classList.toggle('hidden', perm !== 'denied');
  if (perm === 'unsupported') {
    btn.textContent = '🔔 Notificações indisponíveis neste navegador';
    status.textContent = 'Este navegador não mostra notificações de site. No celular, abra o ChamaAí no Chrome para ativar. 📣';
  } else if (on) {
    btn.textContent = '✅ Notificações ativadas — tocar para desativar';
    status.textContent = '✅ Ativadas neste aparelho. Você é avisado mesmo com o aplicativo fechado.';
  } else if (perm === 'denied') {
    btn.textContent = '🔄 Tentar de novo';
    status.textContent = '🔒 Bloqueadas pelo navegador. Siga o passo a passo abaixo para liberar — quando liberar e voltar pra cá, ativa sozinho.';
  } else if (perm === 'granted') {
    btn.textContent = '🔔 Ativar notificações';
    status.textContent = 'Desativadas, mas a permissão já está liberada: é só tocar no botão. 🔔';
  } else {
    btn.textContent = '🔔 Ativar notificações';
    status.textContent = 'Desativadas. Toque no botão e permita quando o navegador perguntar.';
  }
}
async function activateNotifications() {
  setNotifyPref(true);
  setNotifyPending(false);
  renderNotifySetting();
  toast('🔔 Notificações ativadas!');
  // Confirmação só depois do service worker pronto; se ele falhar,
  // showAppNotification cai para o caminho direto.
  await ensureServiceWorkerReady();
  // Inscrição push: é ela que avisa com o app fechado 🔔📲.
  const pushOk = await syncPushSubscription(true);
  showAppNotification('ChamaAí 📣', pushOk
    ? '🔔 Notificações ativadas! A gente te avisa mesmo com o aplicativo fechado.'
    : '🔔 Notificações ativadas! A gente te avisa quando chegar mensagem ou chamada.',
    { tag: 'chamaai-ativado' });
}
function onNotifyButtonClick() {
  if (!notifySupported()) { renderNotifySetting(); return; }
  if (notifyIsOn()) {
    setNotifyPref(false);
    setNotifyPending(false);
    renderNotifySetting();
    deactivatePushSubscription();
    toast('Notificações desativadas neste aparelho. 🔕');
    return;
  }
  const perm = notifyPermission();
  if (perm === 'granted') { activateNotifications(); return; }
  if (perm === 'denied') {
    // O navegador não pergunta de novo depois de negado: guarda a
    // intenção (ativa sozinho ao voltar liberado) e mostra o passo
    // a passo. A permissão é relida a cada toque em "Tentar de novo".
    setNotifyPending(true);
    renderNotifySetting();
    toast('🔒 Ainda bloqueado. Libere nas permissões do site e volte aqui — ativa sozinho.');
    const help = $('notify-blocked-help');
    if (help && help.scrollIntoView) help.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    return;
  }
  // perm === 'default': pede a permissão DIRETO neste toque, sem
  // nenhum await antes — é o gesto do usuário que libera o pedido.
  let request;
  try { request = Notification.requestPermission(); } catch { request = null; }
  Promise.resolve(request)
    .then((result) => {
      const now = result || notifyPermission();
      if (now === 'granted') activateNotifications();
      else {
        setNotifyPending(true);
        renderNotifySetting(); // negou agora: mostra o passo a passo
        toast('Sem permissão, não consigo avisar. Veja o passo a passo aqui no perfil. 🔒');
      }
    })
    .catch(() => { renderNotifySetting(); });
}
// Recheca a permissão ao voltar pra aba/foco: se a pessoa liberou
// nas configurações do navegador, o estado atualiza na hora — e se
// ela tinha tocado em ativar antes (pendente), ativa sozinho.
function refreshNotifyPermission() {
  if (!notifySupported()) return;
  if (notifyPermission() === 'granted' && notifyPending()) {
    activateNotifications();
    return;
  }
  renderNotifySetting();
}
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) refreshNotifyPermission();
});
window.addEventListener('focus', refreshNotifyPermission);
if (navigator.permissions && navigator.permissions.query) {
  navigator.permissions.query({ name: 'notifications' })
    .then((st) => { st.onchange = refreshNotifyPermission; })
    .catch(() => { /* sem Permissions API: vale o visibility/focus */ });
}
// Sininho do topo: não lidas + pedidos pendentes, sempre em dia.
let bellUnread = 0;
let bellDmUnread = 0;
let bellGroupUnread = 0;
let bellIncoming = 0;
let bellFirstUnreadId = null;
let bellFirstUnreadGroupId = null;
function updateBellUnread() { bellUnread = bellDmUnread + bellGroupUnread; renderBell(); }
function renderBell() {
  const total = bellUnread + bellIncoming;
  const badge = $('bell-badge');
  if (badge) {
    badge.textContent = total > 99 ? '99+' : String(total);
    badge.classList.toggle('hidden', total === 0);
  }
  document.title = total > 0 ? `(${total > 99 ? '99+' : total}) ChamaAí 📣` : 'ChamaAí 📣 — vídeo chat';
}
// Foguinho do topo vibra em chamas + balãozinho do lado dele com o
// aviso (visual pedido pelo wilton). Tocar no balão abre o lugar
// certo, igual tocar na notificação do navegador.
let flameAlertData = null;
let flameAlertTimer = null;
function showFlameAlert(text, data) {
  const flame = $('brand-flame');
  const balloon = $('flame-alert');
  if (!flame || !balloon) return;
  flameAlertData = data || null;
  balloon.textContent = text;
  balloon.classList.remove('hidden');
  flame.classList.remove('flame-vibrating');
  void flame.offsetWidth; // reinicia a vibração a cada aviso novo
  flame.classList.add('flame-vibrating');
  if (navigator.vibrate) navigator.vibrate([60, 40, 60]);
  clearTimeout(flameAlertTimer);
  flameAlertTimer = setTimeout(hideFlameAlert, 6500);
}
function hideFlameAlert() {
  const flame = $('brand-flame');
  const balloon = $('flame-alert');
  if (flame) flame.classList.remove('flame-vibrating');
  if (balloon) balloon.classList.add('hidden');
  flameAlertData = null;
}
async function api(path, opts = {}) {
  const method = opts.method || 'GET';
  // Leitura (GET) tenta de novo em falha passageira — servidor
  // reiniciando numa atualização ou rede oscilando não pode esvaziar
  // a tela. Erro 4xx (sessão, validação) não repete. Cada tentativa
  // tem prazo: requisição pendurada (servidor acordando/reiniciando)
  // não pode deixar a tela vazia para sempre.
  const attempts = method === 'GET' ? 4 : (opts.idempotent ? 3 : 1); // PATCH idempotente (perfil) também repete
  let lastError = null;
  for (let attempt = 0; attempt < attempts; attempt++) {
    if (attempt > 0) await new Promise((r) => setTimeout(r, attempt * 1200));
    let res;
    try {
      const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const timer = ctrl ? setTimeout(() => ctrl.abort(), opts.timeoutMs || 8000) : null;
      try {
        res = await fetch(path, {
          method,
          cache: 'no-store', // nunca servir resposta velha da API
          signal: ctrl ? ctrl.signal : undefined,
          headers: {
            'Content-Type': 'application/json',
            ...(state.token ? { Authorization: 'Bearer ' + state.token } : {}),
          },
          body: opts.body ? JSON.stringify(opts.body) : undefined,
        });
      } finally {
        if (timer) clearTimeout(timer);
      }
    } catch (ex) {
      lastError = new Error('Sem conexão com o ChamaAí. Confira sua internet e tente de novo.');
      continue;
    }
    const data = await res.json().catch(() => ({}));
    if (res.ok) return data;
    lastError = new Error(data.error || 'Algo deu errado. Tente de novo.');
    lastError.status = res.status;
    // 404 numa leitura conhecida pode ser o servidor reiniciando numa
    // publicação (wilton, 2026-12-12: contatos deram "erro 404" logo
    // após atualizar e a lista ficou vazia). Repete igual a 5xx; 404
    // de item específico (perfil/pedido) continua imediato.
    const transient404 = method === 'GET' && res.status === 404
      && /^\/api\/(contacts|me|groups|feed|missions|health|version|radar|shop|lives|flames\/me|followers\/me)(\?|$)/.test(path);
    if (res.status < 500 && !transient404) break;
  }
  if (path !== '/api/bug-alerts' && lastError
      && (!lastError.status || lastError.status >= 500)) {
    reportBug('api', lastError.message, path.split('?')[0], lastError.status || null);
  }
  throw lastError;
}
// ---------- Níveis e bordas (grátis, só CSS) ----------
const LEVEL_NAMES = { 1: 'Iniciante', 2: 'Bronze', 3: 'Prata', 4: 'Ouro', 5: 'Diamante', 6: 'Lenda' };
const LEVEL_POINTS = [0, 50, 150, 400, 1000, 2500];
function levelOf(user) {
  if (!user) return 1;
  if (user.level >= 1 && user.level <= 6) return user.level;
  let lvl = 1;
  LEVEL_POINTS.forEach((p, i) => { if ((user.points || 0) >= p) lvl = i + 1; });
  return lvl;
}
function levelNameOf(user) {
  return (user && user.levelName) || LEVEL_NAMES[levelOf(user)];
}
// Borda em uso: a escolhida pela pessoa (quem desbloqueou várias pode
// escolher qual usar) ou, sem escolha, a do nível atual. O selo "Nv X"
// continua mostrando o nível real; a coroa só aparece com a borda
// Lenda em uso.
function borderOf(user) {
  if (user && user.border >= 1 && user.border <= 6) return user.border;
  return levelOf(user);
}
// Bordas de influencer 👑✨ (wilton, 2026-12-11): linha única só
// pros influencers/VIPs, coroa em relevo bem brilhosa verde/ouro
// (amostra aprovada), nível por nível pela DIVULGAÇÃO (convidados
// pelo link). Sem mole: 10, 25, 50, 100, 250 e 500 — tem que suar.
// Não vende na Loja; dono/Ana no máximo, VIP sua na numeração.
// Servidor manda influencerBorder (em uso, 0 = nenhuma) no perfil
// de todo mundo e influencerBorderUnlocked no próprio perfil.
const INFLUENCER_BORDERS = [
  { level: 1, name: 'Divulgador', icon: '🌱', invites: 10 },
  { level: 2, name: 'Influencer', icon: '📣', invites: 25 },
  { level: 3, name: 'Influencer Estrela', icon: '⭐', invites: 50 },
  { level: 4, name: 'Influencer Ouro', icon: '👑', invites: 100 },
  { level: 5, name: 'Influencer Diamante', icon: '💎', invites: 250 },
  { level: 6, name: 'Influencer Lenda', icon: '🔥', invites: 500 },
];
function influencerBorderByLevel(level) {
  return INFLUENCER_BORDERS.find((b) => b.level === level) || null;
}
function influencerBorderOf(user) {
  const n = user ? user.influencerBorder : 0;
  return (Number.isInteger(n) && n >= 1 && n <= INFLUENCER_BORDERS.length) ? n : 0;
}
// Bordas Premium 🏎️🎃 (wilton, 2026-12-12): a do carro de corrida
// frenético (Pacote Carros Premium) e a Halloween (Pasta Halloween:
// borda + fundo + efeito caveira, imagens aprovadas iguais).
// Servidor manda premiumBorder (em uso) no perfil de todo mundo e
// ownedBorders/chosenPremiumBorder no próprio. Dono/Ana/VIPs: liberada.
function premiumBorderOf(user) {
  const id = user && typeof user.premiumBorder === 'string' ? user.premiumBorder : null;
  return PAID_BORDERS.some((b) => b.id === id) ? id : null;
}
function canUsePaidBorder(b) {
  if (!b) return false;
  if (hasFullAccess()) return true;
  if (b.missionOnly) return primaveraUnlocked();
  if (!seasonalItemOpen(b)) return false;
  const owned = (state.me && state.me.ownedBorders) || [];
  return owned.includes(b.id);
}
function myInfluencerUnlocked() {
  const me = state.me;
  if (!me) return 0;
  if (Number.isInteger(me.influencerBorderUnlocked)) return me.influencerBorderUnlocked;
  if (me.invite && Number.isInteger(me.invite.influencerBorderUnlocked)) {
    return me.invite.influencerBorderUnlocked;
  }
  return 0;
}
function isVipMe() { return !!(state.me && (state.me.vip || hasFullAccess())); }
// Bordas dos estados 🇧🇷 (wilton, 2026-12-10): 26 estados + DF, cores
// inspiradas na bandeira de cada um (anel + selo da sigla, CSS nosso).
// Brinde ÚNICO: a primeira cidade/estado do perfil define a borda da
// região do cadastro e trava — mudar a cidade depois não libera
// outra. Dono/Ana: todas liberadas.
const STATE_BORDERS = [
  { uf: 'AC', name: 'Acre', capital: 'Rio Branco', symbol: '⭐' },
  { uf: 'AL', name: 'Alagoas', capital: 'Maceió', symbol: '⭐' },
  { uf: 'AP', name: 'Amapá', capital: 'Macapá', symbol: '⭐' },
  { uf: 'AM', name: 'Amazonas', capital: 'Manaus', symbol: '🌿' },
  { uf: 'BA', name: 'Bahia', capital: 'Salvador', symbol: '⭐' },
  { uf: 'CE', name: 'Ceará', capital: 'Fortaleza', symbol: '☀️' },
  { uf: 'DF', name: 'Distrito Federal', capital: 'Brasília', symbol: '🌟' },
  { uf: 'ES', name: 'Espírito Santo', capital: 'Vitória', symbol: '🌸' },
  { uf: 'GO', name: 'Goiás', capital: 'Goiânia', symbol: '⭐' },
  { uf: 'MA', name: 'Maranhão', capital: 'São Luís', symbol: '⭐' },
  { uf: 'MT', name: 'Mato Grosso', capital: 'Cuiabá', symbol: '⭐' },
  { uf: 'MS', name: 'Mato Grosso do Sul', capital: 'Campo Grande', symbol: '⭐' },
  { uf: 'MG', name: 'Minas Gerais', capital: 'Belo Horizonte', symbol: '🔺' },
  { uf: 'PA', name: 'Pará', capital: 'Belém', symbol: '⭐' },
  { uf: 'PB', name: 'Paraíba', capital: 'João Pessoa', symbol: '☀️' },
  { uf: 'PR', name: 'Paraná', capital: 'Curitiba', symbol: '🌲' },
  { uf: 'PE', name: 'Pernambuco', capital: 'Recife', symbol: '🌈' },
  { uf: 'PI', name: 'Piauí', capital: 'Teresina', symbol: '⭐' },
  { uf: 'RJ', name: 'Rio de Janeiro', capital: 'Rio de Janeiro', symbol: '🌊' },
  { uf: 'RN', name: 'Rio Grande do Norte', capital: 'Natal', symbol: '🌴' },
  { uf: 'RS', name: 'Rio Grande do Sul', capital: 'Porto Alegre', symbol: '🧉' },
  { uf: 'RO', name: 'Rondônia', capital: 'Porto Velho', symbol: '⭐' },
  { uf: 'RR', name: 'Roraima', capital: 'Boa Vista', symbol: '⭐' },
  { uf: 'SC', name: 'Santa Catarina', capital: 'Florianópolis', symbol: '🌊' },
  { uf: 'SP', name: 'São Paulo', capital: 'São Paulo', symbol: '🏙️' },
  { uf: 'SE', name: 'Sergipe', capital: 'Aracaju', symbol: '⭐' },
  { uf: 'TO', name: 'Tocantins', capital: 'Palmas', symbol: '☀️' },
];
function stateBorderByUf(uf) { return STATE_BORDERS.find((s) => s.uf === uf) || null; }
function stateBorderOf(user) {
  const uf = user && typeof user.stateBorder === 'string' ? user.stateBorder : null;
  return stateBorderByUf(uf) ? uf : null;
}
function ownedStateBorders() {
  if (hasFullAccess()) return STATE_BORDERS.map((s) => s.uf);
  const owned = (state.me && state.me.ownedStateBorders) || [];
  // Única: só a primeira (região do cadastro) vale.
  return owned.filter((uf) => stateBorderByUf(uf)).slice(0, 1);
}
// A borda do cadastro (a única) da pessoa; dono/Ana não têm uma só.
function registrationStateBorder() {
  if (hasFullAccess()) return null;
  const reg = state.me && state.me.registrationStateBorder;
  if (stateBorderByUf(reg)) return reg;
  return ownedStateBorders()[0] || null;
}
function levelClass(user) {
  const uf = stateBorderOf(user);
  const inf = influencerBorderOf(user);
  const pb = premiumBorderOf(user);
  return 'lvl-' + borderOf(user) + (uf ? ' uf-' + uf.toLowerCase() : '')
    + (inf ? ' inf-' + inf : '') + (pb ? ' pb-' + pb : '');
}
function levelChipHtml(user) {
  const lvl = levelOf(user);
  const inf = influencerBorderOf(user);
  const infChip = inf
    ? `<span class="level-chip inf-chip inf-chip-${inf}" title="Borda influencer nível ${inf}: ${esc(influencerBorderByLevel(inf).name)} 👑✨">👑 Inf. Nv ${inf}</span>`
    : '';
  return `<span class="level-chip lvl-${lvl}" title="Nível ${lvl} ${esc(levelNameOf(user))}">${borderOf(user) === 6 ? '👑 ' : ''}Nv ${lvl} ${esc(levelNameOf(user))}</span>${infChip}`;
}
const ZODIAC_IDS = ['aries','touro','gemeos','cancer','leao','virgem','libra','escorpiao','sagitario','capricornio','aquario','peixes'];

// Máscara automática da data de nascimento 🎂 (pedido do wilton
// 2026-12-10): a pessoa só digita os números e o campo monta DD/MM
// sozinho — completou o dia, a barra entra e já vai pro mês; dia ou
// mês de 1 a 9 ganha o 0 na frente (digitar 5 e depois 9 vira 05/09).
// Vale no cadastro e no Perfil → Meu signo. A validação da data
// continua a mesma (servidor avisa se a data não existir).
function formatBirthDate(raw, complete) {
  const text = String(raw || '');
  const padMonth = (m) => (m.length === 1 && (complete || m > '1') ? '0' + m : m);
  if (/[/.\-]/.test(text)) {
    const parts = text.split(/[/.\-]/);
    const dayDigits = (parts[0] || '').replace(/\D/g, '').slice(0, 2);
    const monthDigits = parts.slice(1).join('').replace(/\D/g, '').slice(0, 2);
    if (!dayDigits) return '';
    const day = dayDigits.length === 1 ? '0' + dayDigits : dayDigits;
    return day + '/' + padMonth(monthDigits);
  }
  const digits = text.replace(/\D/g, '');
  if (!digits) return '';
  let day; let rest;
  if (digits[0] > '3') { day = '0' + digits[0]; rest = digits.slice(1); }
  else if (digits.length === 1) return complete ? '0' + digits + '/' : digits;
  else { day = digits.slice(0, 2); rest = digits.slice(2); }
  return day + '/' + padMonth(rest.slice(0, 2));
}
function applyBirthMask(input, complete) {
  const raw = input.value;
  const cursor = input.selectionStart == null ? raw.length : input.selectionStart;
  const atEnd = cursor >= raw.length;
  const digitsBeforeCursor = raw.slice(0, cursor).replace(/\D/g, '').length;
  const formatted = formatBirthDate(raw, complete);
  input.value = formatted;
  let pos = formatted.length;
  if (!atEnd) {
    pos = 0; let seen = 0;
    while (pos < formatted.length && seen < digitsBeforeCursor) {
      if (/\d/.test(formatted[pos])) seen++;
      pos++;
    }
  }
  try { input.setSelectionRange(pos, pos); } catch (e) { /* sem cursor */ }
}
function setupBirthMask(input) {
  if (!input) return;
  input.addEventListener('beforeinput', (e) => {
    // Apagar a barra não pode travar: apaga junto o último número do
    // dia (15/ -> 1), ou só ele mantendo o mês (15/08 -> 01/08).
    if (e.inputType !== 'deleteContentBackward') return;
    const start = input.selectionStart; const end = input.selectionEnd;
    if (start == null || start !== end || start === 0 || input.value[start - 1] !== '/') return;
    e.preventDefault();
    const after = input.value.slice(start);
    input.value = /\d/.test(after)
      ? input.value.slice(0, start - 2) + '/' + after
      : input.value.slice(0, start - 2);
    input.value = formatBirthDate(input.value);
    const pos = /\d/.test(after) ? 2 : input.value.length;
    try { input.setSelectionRange(pos, pos); } catch (err) { /* sem cursor */ }
  });
  input.addEventListener('input', () => applyBirthMask(input));
  input.addEventListener('paste', (e) => {
    const text = e.clipboardData && e.clipboardData.getData('text');
    if (!text) return;
    e.preventDefault();
    const start = input.selectionStart == null ? input.value.length : input.selectionStart;
    const end = input.selectionEnd == null ? start : input.selectionEnd;
    input.value = input.value.slice(0, start) + text + input.value.slice(end);
    input.setSelectionRange(input.value.length, input.value.length);
    applyBirthMask(input);
  });
  // Saiu do campo: completa o 0 que faltava (15/1 -> 15/01).
  input.addEventListener('blur', () => applyBirthMask(input, true));
}
setupBirthMask($('auth-birth'));
setupBirthMask($('profile-birth'));
// Fim da máscara da data de nascimento.
// Presente do signo ✨: arte realista do próprio signo como foto de perfil.
function showZodiacGift(z) {
  if (!z) return;
  $('zodiac-gift-title').textContent = `🎂 Seu signo é ${z.name}!`;
  const giftImg = $('zodiac-gift-img');
  const giftFallback = $('zodiac-gift-fallback');
  if (giftFallback) { giftFallback.textContent = `${z.emoji} ${z.name}`; giftFallback.classList.add('hidden'); }
  giftImg.classList.remove('hidden');
  giftImg.onerror = () => { giftImg.classList.add('hidden'); if (giftFallback) giftFallback.classList.remove('hidden'); };
  giftImg.src = assetUrl(z.file);
  $('zodiac-gift-text').textContent = `Você ganhou a foto de perfil do ${z.name} ${z.emoji} de presente! Nem tudo bonito é pago. ✨`;
  $('zodiac-gift').classList.remove('hidden');
  navPushSnapshot();
}
async function useZodiacAvatar() {
  const z = state.me && state.me.zodiac;
  if (!z) return;
  try {
    const data = await api('/api/me', { method: 'PATCH', body: { avatar: 'signo:' + z.id } });
    state.me = data.user; state.pendingAvatar = state.me.avatar;
    renderMe(); paintAvatar($('profile-avatar-preview'), state.me); renderZodiacBox();
    $('zodiac-gift').classList.add('hidden');
    navReplaceSnapshot();
    toast(`Foto do ${z.name} ${z.emoji} em uso! ✨`);
  } catch (ex) { toast(ex.message); }
}
function renderZodiacBox() {
  const box = $('zodiac-box'); if (!box || !state.me) return;
  const z = state.me.zodiac;
  box.innerHTML = z
    ? `<div class="zodiac-row">${artImg(z.file, `${z.emoji} ${z.name}`, 'zodiac-art small')} 
       <div><strong>${z.emoji} ${esc(z.name)}</strong><div class="muted">Sua foto de presente ✨</div>
       <button type="button" class="btn small" id="btn-zodiac-use">${state.me.avatar === 'signo:' + z.id ? '✅ Foto em uso' : 'Usar como foto de perfil'}</button></div></div>`
    : '<p class="muted">Informe seu dia/mês de nascimento aqui embaixo e ganhe a foto do seu signo de presente! 🎂 Fica privado, ninguém vê a data.</p>';
  const btn = $('btn-zodiac-use');
  if (btn) btn.addEventListener('click', useZodiacAvatar);
}
// ---------- Tutorial de boas-vindas 🎓 (wilton, 2026-12-20) ----------
// Conta nova vê os 6 passos aprovados (artes próprias, passo 5 com a
// Mídia Inteligente) logo ao entrar. As imagens são as amostras
// aprovadas em tela cheia; os toques ficam sobre os botões desenhados
// nelas (Pular, Próximo/Começar, Ver tutorial depois), com arrastar
// pro lado, toque nas bordas e voltar do aparelho. Fechar de qualquer
// jeito marca no servidor pra não aparecer de novo; rever é no perfil.
const TUTORIAL_STEPS = [
  { file: 'tutorial-passo-1.webp', alt: 'Passo 1 de 6: Bem-vindo ao ChamaAí!' },
  { file: 'tutorial-passo-2.webp', alt: 'Passo 2 de 6: Monte seu perfil' },
  { file: 'tutorial-passo-3.webp', alt: 'Passo 3 de 6: Toque em Chamar' },
  { file: 'tutorial-passo-4.webp', alt: 'Passo 4 de 6: Contatos e seguir' },
  { file: 'tutorial-passo-5.webp', alt: 'Passo 5 de 6: Músicas e Ouvir junto, com a Mídia Inteligente' },
  { file: 'tutorial-passo-6.webp', alt: 'Passo 6 de 6: Missões e chamas' },
];
let tutorialStep = 0;
let tutorialAfterClose = null; // ex.: presente do signo esperando o tutorial
function tutorialIsOpen() {
  const el = $('tutorial-modal');
  return !!el && !el.classList.contains('hidden');
}
function renderTutorialStep(dir) {
  const img = $('tutorial-img');
  const step = TUTORIAL_STEPS[tutorialStep];
  img.src = assetUrl(step.file);
  img.alt = step.alt;
  $('tutorial-next').setAttribute('aria-label',
    tutorialStep === TUTORIAL_STEPS.length - 1 ? 'Começar' : 'Próximo passo');
  $('tutorial-prev').classList.toggle('hidden', tutorialStep === 0);
  const stage = $('tutorial-stage');
  stage.classList.remove('tutorial-slide-next', 'tutorial-slide-prev');
  if (dir) { void stage.offsetWidth; stage.classList.add(dir > 0 ? 'tutorial-slide-next' : 'tutorial-slide-prev'); }
  // Próximo passo já baixando atrás, pra virar sem piscar.
  const next = TUTORIAL_STEPS[tutorialStep + 1];
  if (next) { const pre = new Image(); pre.src = assetUrl(next.file); }
}
function showTutorial() {
  if (tutorialIsOpen()) return;
  tutorialStep = 0;
  renderTutorialStep(0);
  $('tutorial-modal').classList.remove('hidden');
  navPushSnapshot();
}
function markTutorialSeen() {
  if (!state.me || !state.me.tutorialPending) return;
  state.me.tutorialPending = false;
  api('/api/tutorial/seen', { method: 'POST', body: {} }).catch(() => {
    // Sem rede agora: na próxima entrada o tutorial volta uma vez.
    if (state.me) state.me.tutorialPending = true;
  });
}
function tutorialClosed() {
  markTutorialSeen();
  const after = tutorialAfterClose;
  tutorialAfterClose = null;
  if (after) { after(); return; }
  // Convite de notificação só depois do tutorial, nunca por cima.
  setTimeout(maybeShowPushPrompt, 1800);
}
function closeTutorial() {
  if (!tutorialIsOpen()) return;
  navBackOr(() => { $('tutorial-modal').classList.add('hidden'); tutorialClosed(); },
    (cur, prev) => cur.layers.includes('tutorial-modal') && !prev.layers.includes('tutorial-modal'));
}
function tutorialGo(dir) {
  const target = tutorialStep + dir;
  if (target < 0) return;
  if (target >= TUTORIAL_STEPS.length) { closeTutorial(); return; }
  tutorialStep = target;
  renderTutorialStep(dir);
}
$('tutorial-next').addEventListener('click', () => tutorialGo(1));
$('tutorial-prev').addEventListener('click', () => tutorialGo(-1));
$('tutorial-skip').addEventListener('click', closeTutorial);
$('tutorial-later').addEventListener('click', closeTutorial);
$('btn-tutorial-replay').addEventListener('click', showTutorial);
let tutorialTouchX = null;
$('tutorial-stage').addEventListener('touchstart', (e) => {
  tutorialTouchX = e.changedTouches[0].clientX;
}, { passive: true });
$('tutorial-stage').addEventListener('touchend', (e) => {
  if (tutorialTouchX == null) return;
  const dx = e.changedTouches[0].clientX - tutorialTouchX;
  tutorialTouchX = null;
  if (Math.abs(dx) > 48) tutorialGo(dx < 0 ? 1 : -1);
}, { passive: true });
document.addEventListener('keydown', (e) => {
  if (!tutorialIsOpen()) return;
  if (e.key === 'ArrowRight' || (e.key === 'Enter' && !(e.target instanceof HTMLButtonElement))) tutorialGo(1);
  else if (e.key === 'ArrowLeft') tutorialGo(-1);
  else if (e.key === 'Escape') closeTutorial();
});

// Foto que falhou uma vez (servidor reiniciando numa publicação)
// tenta de novo sozinha em vez de sumir e ficar só a inicial
// (wilton, 2026-12-12: foto virou a letra "E"). Só arquivo do
// servidor; foto base64 quebrada sai de uma vez pro fallback.
function avatarImgRetry(img) {
  const src = img.getAttribute('src') || '';
  const tries = Number(img.dataset.retry || 0);
  if (!src || src.startsWith('data:') || tries >= 4) { img.remove(); return; }
  img.dataset.retry = String(tries + 1);
  const clean = src.replace(/([?&])r=\d+&?/, '$1').replace(/[?&]$/, '');
  setTimeout(() => {
    if (!img.isConnected) return;
    img.src = clean + (clean.includes('?') ? '&' : '?') + 'r=' + (tries + 1);
  }, 1500 * (tries + 1));
}
// Borda Premium do carro refeita igual à amostra aprovada
// (wilton, 2026-12-12 reclamou: "nada a ver com a imagem"):
// anel grosso de carbono preto com fogo laranja, xadrez de corrida,
// velocímetro no topo, VELOCIDADE/ADRENALINA no anel, lâminas
// laterais, chamas, fumaça/poeira e o carrão preto/laranja soltando
// fumaça embaixo com o ChamaAí — desenho SVG nosso, sem marca.
let carFrameSeq = 0;
function carPremiumBorderSvg() {
  const u = 'cf' + (++carFrameSeq);
  const tickSeg = (a) => {
    const r1 = 17, r2 = a % 45 === 0 ? 11 : 13.5, rad = (a - 90) * Math.PI / 180;
    return `M${(120 + r1 * Math.cos(rad)).toFixed(1)} ${(34 + r1 * Math.sin(rad)).toFixed(1)}L${(120 + r2 * Math.cos(rad)).toFixed(1)} ${(34 + r2 * Math.sin(rad)).toFixed(1)}`;
  };
  const ticks = `<path d="${[-70,-45,-20,0,20,45].map(tickSeg).join('')}" stroke="#fff" stroke-width="2"/>`
    + `<path d="${tickSeg(70)}" stroke="#ff2d00" stroke-width="2"/>`;
  const checkers = (x, y, rot) =>
    `<rect x="0" y="0" width="42" height="21" fill="url(#${u}check)" transform="translate(${x} ${y}) rotate(${rot})"/>`;
  const sparks = [[28,62],[204,54],[216,112],[18,132],[196,176],[40,196],[168,22],[66,20]]
    .map(([x,y],i) => `<circle class="car-frame-spark s${i % 3}" cx="${x}" cy="${y}" r="${i % 2 ? 2.2 : 1.6}" fill="#ffb300"/>`).join('');
  return `<span class="car-frame" title="Borda Premium 🏎️👑 Carro Premium Neon" aria-hidden="true">` +
  `<svg viewBox="0 0 240 240" aria-hidden="true"><defs>` +
    `<linearGradient id="${u}fire" x1="0" y1="1" x2="1" y2="0">` +
      `<stop offset="0" stop-color="#c40000"/><stop offset=".45" stop-color="#ff4d00"/>` +
      `<stop offset=".75" stop-color="#ff9500"/><stop offset="1" stop-color="#ffe600"/></linearGradient>` +
    `<linearGradient id="${u}metal" x1="0" y1="0" x2="0" y2="1">` +
      `<stop offset="0" stop-color="#ffffff"/><stop offset=".5" stop-color="#cfd8dc"/>` +
      `<stop offset="1" stop-color="#607d8b"/></linearGradient>` +
    `<linearGradient id="${u}body" x1="0" y1="0" x2="0" y2="1">` +
      `<stop offset="0" stop-color="#37474f"/><stop offset=".45" stop-color="#050505"/>` +
      `<stop offset="1" stop-color="#000"/></linearGradient>` +
    `<pattern id="${u}check" width="14" height="14" patternUnits="userSpaceOnUse">` +
      `<rect width="14" height="14" fill="#f5f5f5"/><rect width="7" height="7" fill="#0a0a0a"/>` +
      `<rect x="7" y="7" width="7" height="7" fill="#0a0a0a"/></pattern>` +
    `<path id="${u}left" d="M34 132 A88 88 0 0 1 92 42"/>` +
    `<path id="${u}right" d="M152 40 A88 88 0 0 1 208 128"/>` +
  `</defs>` +
  // lâminas laterais de carbono com fio de fogo (como na amostra)
  `<path d="M38 96 L8 150 L34 158 L22 196 L52 150 L44 118 Z" fill="#0d0d0d" stroke="url(#${u}fire)" stroke-width="2.5"/>` +
  `<path d="M202 96 L232 146 L206 156 L220 192 L188 148 L196 116 Z" fill="#0d0d0d" stroke="url(#${u}fire)" stroke-width="2.5"/>` +
  // anel grosso de carbono + trama + fios de fogo dentro/fora
  `<circle cx="120" cy="118" r="91" fill="none" stroke="#0a0a0a" stroke-width="30"/>` +
  `<circle cx="120" cy="118" r="91" fill="none" stroke="#2e2e2e" stroke-width="30" stroke-dasharray="3 5" opacity=".65"/>` +
  `<circle cx="120" cy="118" r="91" fill="none" stroke="#1c1c1c" stroke-width="30" stroke-dasharray="3 5" stroke-dashoffset="4" opacity=".5" transform="rotate(3 120 118)"/>` +
  `<circle cx="120" cy="118" r="105" fill="none" stroke="url(#${u}fire)" stroke-width="4"/>` +
  `<circle cx="120" cy="118" r="77" fill="none" stroke="url(#${u}fire)" stroke-width="4"/>` +
  `<circle cx="120" cy="118" r="105" fill="none" stroke="#fff" stroke-width="1.4" stroke-dasharray="70 590" opacity=".8" transform="rotate(-38 120 118)"/>` +
  `<circle class="car-frame-shine" cx="120" cy="118" r="99" fill="none" stroke="#ffe600" stroke-width="5" stroke-linecap="round" stroke-dasharray="46 576" opacity=".85"/>` +
  checkers(38, 34, -32) + checkers(188, 150, 24) +
  // velocímetro no topo, ponteiro no vermelho
  `<path d="M96 40 A25 25 0 0 1 144 40 L138 40 A19 19 0 0 0 102 40 Z" fill="#050505" stroke="url(#${u}fire)" stroke-width="2"/>${ticks}` +
  `<line x1="120" y1="34" x2="134" y2="21" stroke="#ff2d00" stroke-width="3" stroke-linecap="round"/>` +
  `<circle cx="120" cy="34" r="3.4" fill="#ff9500" stroke="#000"/>` +
  `<text font-size="11.5" font-weight="900" font-style="italic" fill="#fff" letter-spacing="2.5"><textPath href="#${u}left" startOffset="4%">VELOCIDADE</textPath></text>` +
  `<text font-size="11.5" font-weight="900" font-style="italic" fill="#fff" letter-spacing="2.5"><textPath href="#${u}right" startOffset="6%">ADRENALINA</textPath></text>` +
  `<path d="M52 66 l10 6 M58 56 l10 6 M182 62 l-10 7 M176 52 l-10 7" stroke="#ff6d00" stroke-width="4" stroke-linecap="round"/>` +
  // chamas subindo dos lados
  `<g class="car-frame-flame"><path d="M30 178 C8 156 16 128 28 108 C28 128 38 134 40 118 C52 140 46 168 38 182 Z" fill="#c40000"/><path d="M34 176 C20 158 26 138 34 124 C36 140 44 144 44 132 C50 150 46 168 40 180 Z" fill="#ff6d00"/><path d="M37 174 C29 160 33 146 38 137 C41 149 45 152 44 144 C47 157 44 169 41 177 Z" fill="#ffe600"/></g>` +
  `<g class="car-frame-flame f2"><path d="M210 172 C230 150 224 122 212 104 C212 124 202 130 200 114 C188 136 194 162 202 176 Z" fill="#c40000"/><path d="M206 170 C220 152 214 134 206 120 C204 136 196 140 196 128 C190 146 194 162 200 174 Z" fill="#ff6d00"/><path d="M203 168 C211 154 207 142 202 133 C199 145 195 148 196 140 C193 153 196 165 199 171 Z" fill="#ffe600"/></g>` +
  sparks +
  // fumaça / poeira do drift atrás do carrão
  `<g class="car-frame-smoke"><ellipse cx="52" cy="202" rx="34" ry="15" fill="#eceff1" opacity=".75"/><ellipse cx="76" cy="194" rx="26" ry="13" fill="#cfd8dc" opacity=".7"/><ellipse cx="34" cy="194" rx="20" ry="11" fill="#fff" opacity=".65"/></g>` +
  `<g class="car-frame-smoke s2"><ellipse cx="190" cy="202" rx="32" ry="14" fill="#eceff1" opacity=".7"/><ellipse cx="166" cy="195" rx="24" ry="12" fill="#cfd8dc" opacity=".65"/></g>` +
  // carrão preto/laranja embaixo, igual ao da amostra
  `<g class="car-frame-car">` +
    `<ellipse cx="120" cy="216" rx="82" ry="9" fill="#ff4d00" opacity=".55"/>` +
    `<path d="M58 188 L34 176 L38 168 L66 180 Z" fill="#050505" stroke="#ff6d00" stroke-width="1.6"/><rect x="28" y="163" width="42" height="7" rx="3" fill="#050505" stroke="#ff6d00"/>` +
    `<path d="M42 206 C44 192 58 186 80 183 L98 168 C106 161 118 158 132 159 L152 161 C166 163 176 172 184 182 C198 185 204 191 203 200 C202 208 194 211 184 211 L172 211 A17 17 0 0 0 138 211 L102 211 A17 17 0 0 0 68 211 L52 211 C45 211 41 209 42 206 Z" fill="url(#${u}body)" stroke="#ff6d00" stroke-width="1.8"/>` +
    `<path d="M102 181 L116 166 C121 162 128 161 134 161 L135 181 Z M142 161 L151 162 C161 164 168 171 174 181 L142 181 Z" fill="#90caf9" opacity=".9"/>` +
    `<path d="M48 198 C78 186 108 200 132 190 C112 204 76 210 50 206 Z M140 188 C164 180 188 188 200 196 C180 204 154 202 140 196 Z" fill="url(#${u}fire)" opacity=".95"/>` +
    `<path d="M84 184 L122 160 L132 160 L102 184 Z" fill="#fff" opacity=".28"/>` +
    `<path d="M188 192 L204 188 L203 198 L189 198 Z" fill="#fffde7"/><circle cx="193" cy="193" r="3" fill="#fff"/>` +
    `<rect x="42" y="191" width="11" height="6" rx="3" fill="#ff1744"/>` +
    `<path d="M150 202 h44 l-3 8 h-38 Z" fill="#000" stroke="#37474f"/>` +
    `<g><circle cx="85" cy="211" r="16" fill="#050505" stroke="#263238" stroke-width="3"/><circle cx="85" cy="211" r="8.5" fill="none" stroke="#ff6d00" stroke-width="3.4"/><path d="M85 203 v16 M77 211 h16 M79 205 l12 12 M91 205 l-12 12" stroke="#ff9500" stroke-width="2.2"/></g>` +
    `<g><circle cx="155" cy="211" r="16" fill="#050505" stroke="#263238" stroke-width="3"/><circle cx="155" cy="211" r="8.5" fill="none" stroke="#ff6d00" stroke-width="3.4"/><path d="M155 203 v16 M147 211 h16 M149 205 l12 12 M161 205 l-12 12" stroke="#ff9500" stroke-width="2.2"/></g>` +
  `</g>` +
  `<text x="120" y="238" text-anchor="middle" font-size="25" font-weight="1000" font-style="italic" letter-spacing=".5" stroke="#000" stroke-width="3.4" paint-order="stroke"><tspan fill="url(#${u}metal)">Chama</tspan><tspan fill="url(#${u}fire)">Aí</tspan><tspan fill="#ff9500" font-size="17"> 🔥</tspan></text>` +
  `</svg></span>`;
}
function avatarHtml(user) {
  const a = user && typeof user.avatar === 'string' ? user.avatar.trim() : '';
  const signoId = a.startsWith('signo:') ? a.slice(6) : '';
  // Fallback SEMPRE visível atrás da imagem: se a foto falhar, estiver
  // quebrada/vazia ou o arquivo não carregar, aparece a inicial do
  // apelido (ou 📣) — nunca um círculo vazio.
  const nick = user && typeof user.nickname === 'string' ? user.nickname.replace(/[^\p{L}\p{N}]/gu, '') : '';
  const fallback = `<span class="avatar-fallback" aria-hidden="true">${nick ? esc(nick[0].toUpperCase()) : '📣'}</span>`;
  const img = (src) => `${fallback}<img loading="lazy" decoding="async" src="${src}" alt="" onerror="avatarImgRetry(this)">`;
  const isPhoto = /^data:image\/(png|jpe?g|webp|gif);base64,[A-Za-z0-9+/=\s]+$/.test(a) && a.length > 100;
  const emoji = a.startsWith('emoji:') ? a.slice(6).trim() : '';
  const inner = isPhoto ? img(a)
    : ZODIAC_IDS.includes(signoId) ? img(assetUrl(`sticker-signo-${signoId}.webp`))
    : emoji ? esc(emoji.slice(0, 8)) : fallback;
  // Borda influencer em uso ganha a coroa em relevo brilhosa sobre a
  // foto (precedência); senão, borda do estado ganha o selinho com a
  // sigla e borda Lenda ganha a coroazinha de sempre.
  const inf = influencerBorderOf(user);
  const uf = stateBorderOf(user);
  const pb = premiumBorderOf(user);
  // Borda Halloween 🎃 (wilton, 2026-12-12): a imagem aprovada entra
  // IGUAL (trava de qualidade, sem redesenhar) como quadro atrás da
  // foto — logo/HALLOWEEN em cima, abóboras embaixo, foto no centro
  // vazio do pôster. Só otimização de tamanho do arquivo.
  if (pb === 'halloween') {
    return `<img loading="lazy" decoding="async" class="halloween-frame" src="${assetUrl('borda-halloween.webp')}" alt="" aria-hidden="true" onerror="avatarImgRetry(this)">`
      + `<span class="halloween-photo">${inner}</span>`;
  }
  // Borda Natal 🎄 (wilton, 2026-12-12): imagem aprovada igual
  // (trava de qualidade) como quadro atrás da foto — guirlanda,
  // bolas e presentes em volta, foto no centro vazio, Borda Natal
  // ChamaAí embaixo. Só otimização de tamanho do arquivo.
  if (pb === 'natal') {
    return `<img loading="lazy" decoding="async" class="natal-frame" src="${assetUrl('borda-natal.webp')}" alt="" aria-hidden="true" onerror="avatarImgRetry(this)">`
      + `<span class="natal-photo">${inner}</span>`;
  }
  // Borda Ano Novo 🎆 (wilton, 2026-12-12): imagem aprovada igual
  // (trava de qualidade) como quadro atrás da foto — fogos, balões
  // dourados/azuis e taças em volta, foto no centro, Feliz Ano Novo
  // 2027 e ChamaAí embaixo. Só otimização de tamanho do arquivo.
  if (pb === 'ano-novo') {
    return `<img loading="lazy" decoding="async" class="ano-novo-frame" src="${assetUrl('borda-ano-novo.webp')}" alt="" aria-hidden="true" onerror="avatarImgRetry(this)">`
      + `<span class="ano-novo-photo">${inner}</span>`;
  }
  if (pb === 'galaxia') {
    return `<img loading="lazy" decoding="async" class="galaxia-frame" src="${assetUrl('borda-galaxia.webp')}" alt="" aria-hidden="true" onerror="avatarImgRetry(this)">`
      + `<span class="galaxia-photo">${inner}</span>`;
  }
  // Bordas Anime 🎌: moldura aprovada atrás da foto (sem fundo).
  const animeBorder = pb ? PAID_BORDERS.find((b) => b.id === pb && b.art) : null;
  if (animeBorder) {
    return `<img loading="lazy" decoding="async" class="anime-frame" src="${assetUrl(animeBorder.art)}" alt="" aria-hidden="true" onerror="avatarImgRetry(this)">`
      + `<span class="anime-photo">${inner}</span>`;
  }
  if (pb === 'primavera') {
    return `<img loading="lazy" decoding="async" class="primavera-frame" src="${assetUrl('borda-primavera.webp')}" alt="" aria-hidden="true" onerror="avatarImgRetry(this)">`
      + `<span class="primavera-photo">${inner}</span>`;
  }
  const badge = pb
    ? carPremiumBorderSvg()
    : inf
    ? `<span class="inf-crown inf-crown-${inf}" title="Borda influencer nível ${inf}: ${esc(influencerBorderByLevel(inf).name)} 👑✨" aria-hidden="true">👑</span>`
    : uf
      ? `<span class="uf-badge uf-${uf.toLowerCase()}" title="Borda do ${esc(stateBorderByUf(uf).name)}">${uf}</span>`
      : (borderOf(user) === 6 ? '<span class="crown" aria-hidden="true">👑</span>' : '');
  return inner + badge;
}
// Aplica a borda do nível num elemento .avatar já existente na tela.
function paintAvatar(el, user) {
  if (!el) return;
  el.className = el.className.replace(/\blvl-\d\b/g, '').replace(/\buf-[a-z]{2}\b/g, '').replace(/\binf-\d\b/g, '').replace(/\bpb-[a-z-]+\b/g, '').trim() + ' ' + levelClass(user);
  el.innerHTML = avatarHtml(user);
}
function statusLabel(s) {
  return { online: 'Online', ausente: 'Ausente', ocupado: 'Ocupado', offline: 'Offline' }[s] || s;
}

// ---------- Convite / bonificação por divulgação 🎁 ----------
// Ideia do wilton (2026-12-10): quem ajuda a divulgar ganha +30 pontos
// por pessoa que cria conta pelo link dele; quem entra pelo convite
// ganha +15 extras. Marcos: 5 convidados = Gato, 10 = Cachorro,
// 20 = Menina. O código vem na URL (?convite=CODIGO), fica guardado
// até o cadastro e vai junto no registro (um convite por conta nova).
(function captureInviteCode() {
  try {
    const params = new URLSearchParams(location.search);
    const code = (params.get('convite') || params.get('invite') || '')
      .toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 16);
    if (code) localStorage.setItem('chamaai_convite', code);
  } catch { /* sem URL/localStorage: segue sem convite */ }
})();
function pendingInviteCode() {
  try { return localStorage.getItem('chamaai_convite') || ''; } catch { return ''; }
}
function clearPendingInviteCode() {
  try { localStorage.removeItem('chamaai_convite'); } catch { /* ok */ }
}
function inviteLink() {
  const code = state.me && state.me.invite && state.me.invite.code;
  return code ? `https://chamaai-production.up.railway.app/?convite=${code}` : '';
}
// INVITE-SHARE-PURE-START (funções puras, testáveis fora do navegador)
// Compartilhar o convite nas redes (wilton, 2026-12-10): WhatsApp,
// Facebook, Telegram e X têm link de compartilhamento próprio, sempre
// com o link de convite da pessoa e texto pronto. Instagram não tem
// esse link na web: vai pelo compartilhar do aparelho ou copiando o
// texto pra colar lá.
function inviteShareText(link) {
  return `📣 Fala! Tô no ChamaAí, vídeo chat com cara de MSN. Cria sua conta pelo meu link e ganha pontos de presente: ${link || ''}`.trim();
}
function inviteShareUrls(link) {
  const url = String(link || '');
  const text = inviteShareText(url);
  const textNoLink = inviteShareText('');
  return {
    whatsapp: `https://wa.me/?text=${encodeURIComponent(text)}`,
    facebook: `https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(url)}&quote=${encodeURIComponent(textNoLink)}`,
    telegram: `https://t.me/share/url?url=${encodeURIComponent(url)}&text=${encodeURIComponent(textNoLink)}`,
    x: `https://twitter.com/intent/tweet?text=${encodeURIComponent(textNoLink)}&url=${encodeURIComponent(url)}`,
  };
}
// INVITE-SHARE-PURE-END
async function copyInviteText(text, okMsg) {
  try {
    await navigator.clipboard.writeText(text);
    toast(okMsg);
    return true;
  } catch {
    const input = $('invite-link');
    if (input) { input.focus(); input.select(); }
    try { document.execCommand('copy'); toast(okMsg); return true; }
    catch { toast('Segure no link pra copiar. 🎁'); return false; }
  }
}
async function shareInviteFromDevice() {
  const link = inviteLink();
  const text = inviteShareText(link);
  if (navigator.share) {
    try {
      await navigator.share({ title: 'ChamaAí 📣', text, url: link });
      return true;
    } catch (err) {
      if (err && err.name === 'AbortError') return false; // pessoa desistiu
    }
  }
  return copyInviteText(text, 'Texto do convite copiado! Cola onde quiser. 🎁');
}
function renderInviteBox() {
  const box = $('invite-box');
  if (!box) return;
  const inv = state.me && state.me.invite;
  if (!inv || !inv.code) { box.innerHTML = '<p class="muted">Carregando seu link de convite… 🎁</p>'; return; }
  const count = inv.invitedCount || 0;
  const milestones = (inv.milestones || []).map((m) => `
    <li class="invite-milestone${m.unlocked ? ' done' : ''}">
      <span>${m.unlocked ? '✅' : '🔒'} ${esc(m.label)}</span>
      <span class="muted">${m.unlocked ? 'liberada!' : `${Math.min(count, m.count)}/${m.count} convidados`}</span>
    </li>`).join('');
  box.innerHTML = `
    <p class="muted">Compartilhe seu link: cada pessoa que criar conta por ele te dá
      <strong>+${inv.pointsPerInvite || 30} pontos</strong> — e ela ganha
      <strong>+${inv.pointsForInvited || 15} pontos</strong> extras de presente. 🎁</p>
    <div class="invite-count">🎁 ${count} ${count === 1 ? 'convidado' : 'convidados'} pelo seu link</div>
    <label>Seu link de convite
      <input id="invite-link" type="text" readonly value="${esc(inviteLink())}">
    </label>
    <div class="invite-share-grid">
      <button id="btn-invite-whatsapp" class="btn primary" type="button">💬 WhatsApp</button>
      <button id="btn-invite-instagram" class="btn" type="button">📸 Instagram</button>
      <button id="btn-invite-facebook" class="btn" type="button">👍 Facebook</button>
      <button id="btn-invite-telegram" class="btn" type="button">✈️ Telegram</button>
      <button id="btn-invite-x" class="btn" type="button">𝕏 X</button>
      <button id="btn-invite-share" class="btn" type="button">📲 Compartilhar</button>
      <button id="btn-invite-copy" class="btn" type="button">📋 Copiar link</button>
    </div>
    <p class="muted">📸 No Instagram, o convite vai pelo compartilhar do aparelho (ou copia o texto pra colar lá). Nas outras redes, já abre com o texto pronto e o seu link. 📣</p>
    <ul class="invite-milestones">${milestones}</ul>
    <p class="muted">🏷️ Barra do nome destrava divulgando (a moldura do cartão é por seguidores 👥 — Fogo 10, Gelo 25, Raio 50, Ouro 100, Diamante 250, Brasil 500):</p>
    <ul class="invite-milestones">${NAME_BARS.filter((f) => f.premium && !f.shopOnly).map((f) => `
      <li class="invite-milestone${count >= f.invites || hasFullAccess() ? ' done' : ''}">
        <span>${count >= f.invites || hasFullAccess() ? '✅' : '🔒'} ${f.icon} ${esc(f.label)}</span>
        <span class="muted">${count >= f.invites || hasFullAccess() ? 'liberada!' : `${Math.min(count, f.invites)}/${f.invites} convidados`}</span>
      </li>`).join('')}</ul>
    ${inv.nextMilestone
      ? `<p class="muted">Faltam ${inv.nextMilestone.missing} ${inv.nextMilestone.missing === 1 ? 'convidado' : 'convidados'} pra liberar a pasta ${esc(inv.nextMilestone.label)}. 📣</p>`
      : '<p class="muted">👑 Todos os marcos de divulgação liberados!</p>'}
    <p class="muted">👑✨ Bordas de influencer (só VIPs, coroa em relevo brilhosa — sem mole, é suando na divulgação):</p>
    <ul class="invite-milestones">${INFLUENCER_BORDERS.map((b) => {
      const unlocked = myInfluencerUnlocked() >= b.level;
      return `
      <li class="invite-milestone${unlocked ? ' done' : ''}">
        <span>${unlocked ? '✅' : '🔒'} ${b.icon} Nv ${b.level} ${esc(b.name)}</span>
        <span class="muted">${unlocked ? 'liberada!' : (isVipMe() ? `${Math.min(count, b.invites)}/${b.invites} convidados` : `só VIP · ${b.invites} convidados`)}</span>
      </li>`;
    }).join('')}</ul>`;
  $('btn-invite-copy').addEventListener('click', () => {
    copyInviteText(inviteLink(), 'Link de convite copiado! 🎁');
  });
  const openInviteShare = (network) => () => {
    const url = inviteShareUrls(inviteLink())[network];
    if (url) window.open(url, '_blank', 'noopener');
  };
  $('btn-invite-whatsapp').addEventListener('click', openInviteShare('whatsapp'));
  $('btn-invite-facebook').addEventListener('click', openInviteShare('facebook'));
  $('btn-invite-telegram').addEventListener('click', openInviteShare('telegram'));
  $('btn-invite-x').addEventListener('click', openInviteShare('x'));
  // Instagram não aceita link de compartilhamento na web: compartilhar
  // do aparelho (escolhe o Instagram lá) ou copiar o texto pra colar.
  $('btn-invite-instagram').addEventListener('click', async () => {
    if (navigator.share) { await shareInviteFromDevice(); return; }
    await copyInviteText(inviteShareText(inviteLink()),
      'Texto copiado! Cola no Instagram. 📸');
  });
  $('btn-invite-share').addEventListener('click', shareInviteFromDevice);
}

// ---------- Base do dono 👑 (wilton, 2026-12-10) ----------
// Aba diferenciada no canto (botão 👑 Base no topo), fora do perfil
// pra não bagunçar. Só a conta do dono (state.me.isOwner, vindo do
// servidor) vê o botão; nem a Ana. O servidor nega o endpoint pra
// qualquer outra conta (403) — esconder aqui é só visual.
// Mostra total/online, perfis que entraram com quem encaminhou cada
// conta (convite 🎁) ou "entrou direto", e o ranking de quem
// divulga mais. Nunca e-mail/senha: o servidor nem manda.
function ownerProfileDateLabel(createdAt) {
  const t = createdAt ? Date.parse(createdAt) : NaN;
  if (Number.isNaN(t)) return 'data não registrada';
  return new Date(t).toLocaleDateString('pt-BR', {
    timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', year: 'numeric',
  });
}
function ownerSourceLabel(p) {
  const by = p && p.invitedBy;
  if (by && (p.source === 'convite' || by.nickname)) {
    return `🎁 Encaminhado por ${by.nickname ? by.nickname : '(sem apelido)'}`;
  }
  return '📣 Entrou direto';
}
// ➕ Adicionar na Base (wilton, 2026-12-10): o dono adiciona quem
// entrou direto da lista, pelo caminho sem e-mail existente
// (POST /api/contacts/request-user). Estados iguais aos da busca:
// adicionar / pedido enviado / aceitar pedido / já é contato.
// Na própria linha não tem botão (é ele 👑).
function ownerAddButtonHtml(p) {
  if (!p || p.isSelf || (state.me && p.id === state.me.id)) {
    return '<span class="owner-self">👑 você</span>';
  }
  const title = '➕ Adicionar contato: se a pessoa aceitar, você vê status, música e signo, e pode mandar mensagem e chamar.';
  if (p.contactStatus === 'accepted' || p.isContact) {
    return `<button type="button" class="btn small" disabled title="${title}">➕ Já é contato</button>`;
  }
  if (p.contactStatus === 'pending-out') {
    return `<button type="button" class="btn small" disabled title="${title}">➕ Pedido enviado</button>`;
  }
  if (p.contactStatus === 'pending-in' && p.contactFriendshipId) {
    return `<button type="button" class="btn small primary" data-owner-accept="${esc(p.contactFriendshipId)}" title="${title}">➕ Aceitar pedido</button>`;
  }
  return `<button type="button" class="btn small primary" data-owner-add="${esc(p.id)}" title="${title}" aria-label="Adicionar ${esc(p.nickname || 'pessoa')} como contato">➕ Adicionar</button>`;
}
async function addContactFromBase(userId, btn) {
  if (!userId) return;
  if (btn) btn.disabled = true;
  try {
    const data = await api('/api/contacts/request-user', { method: 'POST', body: { userId } });
    toast(data.status === 'accepted' ? 'Vocês já são contatos! 👥'
      : data.status === 'pending-in' ? 'Essa pessoa já te mandou pedido — aceita aí no ➕! 👥'
      : 'Pedido enviado! A pessoa precisa aceitar. 📣');
    loadOwnerProfiles();
    loadContacts();
  } catch (ex) {
    toast(ex.message);
    if (btn) btn.disabled = false;
  }
}
async function acceptContactFromBase(friendshipId, btn) {
  if (!friendshipId) return;
  if (btn) btn.disabled = true;
  try {
    await api(`/api/contacts/${friendshipId}/respond`, { method: 'POST', body: { accept: true } });
    toast('Contato aceito! 👥');
    loadOwnerProfiles();
    loadContacts();
    loadMissions();
  } catch (ex) {
    toast(ex.message);
    if (btn) btn.disabled = false;
  }
}
// Clicar no nome/foto na Base abre o perfil (wilton, 2026-12-10):
// foto e bloco do nome levam ao perfil público da pessoa pelo
// caminho existente (data-profile -> openContactProfile, que busca
// /api/profile/:id com as camadas de privacidade de sempre). O
// botão ➕ Adicionar fica fora da área clicável e continua igual.
function ownerProfileOpenAttrs(p) {
  if (!p || !p.id) return '';
  return ` data-profile="${esc(p.id)}" title="Ver perfil de ${esc(p.nickname || 'pessoa')}" role="button" tabindex="0" aria-label="Ver perfil de ${esc(p.nickname || 'pessoa')}"`;
}
function ownerProfileRowHtml(p) {
  const online = !!(p && p.online);
  const invited = Number(p && p.invitedCount) || 0;
  return `<li class="owner-profile">
    <span class="avatar owner-avatar clickable ${levelClass(p)}"${ownerProfileOpenAttrs(p)}>${avatarHtml(p)}</span>
    <span class="owner-profile-main clickable"${ownerProfileOpenAttrs(p)}>
      <strong>${esc(p && p.nickname ? p.nickname : '(sem apelido)')}${vipBadgeHtml(p)}</strong>
      <span class="muted">Nv ${Number(p && p.level) || 1} ${esc(p && p.levelName ? p.levelName : '')} · 👥 ${Number(p && p.followersCount) || 0} seguidores${invited ? ` · 🎁 ${invited} ${invited === 1 ? 'convidado' : 'convidados'}` : ''}</span>
      <span class="owner-source">${esc(ownerSourceLabel(p))}</span>
      <span class="muted">Criado em ${esc(ownerProfileDateLabel(p && p.createdAt))}</span>
    </span>
    <span class="owner-actions">
      <span class="owner-online ${online ? 'on' : 'off'}">${online ? '🟢 online' : '⚪ offline'}</span>
      ${ownerAddButtonHtml(p)}
    </span>
  </li>`;
}
function ownerRankingRowHtml(r) {
  const online = !!(r && r.online);
  const invited = Number(r && r.invitedCount) || 0;
  const medal = ['🥇', '🥈', '🥉'][(Number(r && r.rank) || 1) - 1] || '📣';
  return `<li class="owner-profile owner-rank">
    <span class="owner-rank-pos">${medal} ${Number(r && r.rank) || ''}º</span>
    <span class="avatar owner-avatar clickable ${levelClass(r)}"${ownerProfileOpenAttrs(r)}>${avatarHtml(r)}</span>
    <span class="owner-profile-main clickable"${ownerProfileOpenAttrs(r)}>
      <strong>${esc(r && r.nickname ? r.nickname : '(sem apelido)')}${vipBadgeHtml(r)}</strong>
      <span class="muted">🎁 ${invited} ${invited === 1 ? 'pessoa encaminhada' : 'pessoas encaminhadas'} · 👥 ${Number(r && r.followersCount) || 0} seguidores</span>
      <span class="muted">Último convite em ${esc(ownerProfileDateLabel(r && r.lastInvitedAt))}</span>
    </span>
    <span class="owner-actions">
      <span class="owner-online ${online ? 'on' : 'off'}">${online ? '🟢 online' : '⚪ offline'}</span>
      ${ownerAddButtonHtml(r)}
    </span>
  </li>`;
}
// Linha da lista da carta VIP 👑 na Base: quem tem liberação
// total (divulgador/influenciador), com quantos já encaminhou.
function ownerVipRowHtml(p) {
  const online = !!(p && p.online);
  const invited = Number(p && p.invitedCount) || 0;
  return `<li class="owner-profile owner-vip">
    <span class="avatar owner-avatar clickable ${levelClass(p)}"${ownerProfileOpenAttrs(p)}>${avatarHtml(p)}</span>
    <span class="owner-profile-main clickable"${ownerProfileOpenAttrs(p)}>
      <strong>${esc(p && p.nickname ? p.nickname : '(sem apelido)')}${vipBadgeHtml(p)}</strong>
      <span class="muted">Nv ${Number(p && p.level) || 1} ${esc(p && p.levelName ? p.levelName : '')} · 👥 ${Number(p && p.followersCount) || 0} seguidores · 🎁 ${invited} ${invited === 1 ? 'convidado' : 'convidados'}</span>
      <span class="muted">Carta VIP desde a criação da conta · ${esc(ownerProfileDateLabel(p && p.createdAt))}</span>
    </span>
    <span class="owner-actions">
      <span class="owner-online ${online ? 'on' : 'off'}">${online ? '🟢 online' : '⚪ offline'}</span>
      ${ownerAddButtonHtml(p)}
    </span>
  </li>`;
}
// Dar VIP / abençoar 🙏 (wilton, 2026-12-11): painel da Base pra
// escolher a pessoa e liberar carta VIP ou um item de graça, sem
// depender de apelido na lista. Servidor valida dono (403 pra
// outra conta) e avisa a pessoa; aqui é só a tela, sem dado pessoal.
let ownerGiftUserId = '';
let ownerBlessItemKey = '';
const OWNER_VIP_SOURCE_LABEL = {
  dono: 'é você, dono 👑', protegido: 'VIP protegido (Ana) 👑',
  manual: 'VIP dado por você aqui na Base 👑',
  divulgador: 'VIP divulgador 👑',
};
function ownerGiftPerson() {
  const profiles = ownerBaseData && Array.isArray(ownerBaseData.profiles)
    ? ownerBaseData.profiles : [];
  return profiles.find((p) => p.id === ownerGiftUserId) || null;
}
function renderOwnerGiftPanel() {
  const personSel = $('owner-gift-person');
  const itemSel = $('owner-bless-item');
  const status = $('owner-gift-status');
  const vipBtn = $('btn-owner-vip');
  if (!personSel || !itemSel || !ownerBaseData) return;
  const profiles = (Array.isArray(ownerBaseData.profiles) ? ownerBaseData.profiles : [])
    .filter((p) => !p.isSelf);
  if (!profiles.some((p) => p.id === ownerGiftUserId)) {
    ownerGiftUserId = profiles.length ? profiles[0].id : '';
  }
  personSel.innerHTML = profiles.length
    ? profiles.map((p) => `<option value="${esc(p.id)}"${p.id === ownerGiftUserId ? ' selected' : ''}>${p.online ? '🟢' : '⚪'} ${esc(p.nickname || '(sem apelido)')}${p.vip ? ' 👑 VIP' : ''}</option>`).join('')
    : '<option value="">Ninguém na base ainda</option>';
  const catalog = Array.isArray(ownerBaseData.blessCatalog) ? ownerBaseData.blessCatalog : [];
  const kindLabels = ownerBaseData.blessKindLabels || {};
  if (!catalog.some((i) => i.key === ownerBlessItemKey)) {
    ownerBlessItemKey = catalog.length ? catalog[0].key : '';
  }
  const kinds = [...new Set(catalog.map((i) => i.kind))];
  itemSel.innerHTML = catalog.length
    ? kinds.map((kind) => `<optgroup label="${esc(kindLabels[kind] || kind)}">${catalog
        .filter((i) => i.kind === kind)
        .map((i) => `<option value="${esc(i.key)}"${i.key === ownerBlessItemKey ? ' selected' : ''}>${esc(i.label)}</option>`)
        .join('')}</optgroup>`).join('')
    : '<option value="">Nenhum item liberável</option>';
  const person = ownerGiftPerson();
  if (status) {
    const gifts = Number(person && person.giftRemovableCount) || 0;
    status.textContent = !person ? 'Quando alguém criar conta, aparece aqui pra você liberar.'
      : person.vip
        ? `${person.nickname || 'Pessoa'} já tem carta VIP — ${OWNER_VIP_SOURCE_LABEL[person.vipSource] || 'liberação total'}. Tirar só o VIP mantém as bênçãos; 🧹 tira tudo e volta ao perfil normal.`
        : `${person.nickname || 'Pessoa'} ainda não é VIP.${gifts ? ` Tem ${gifts} ${gifts === 1 ? 'bênção' : 'bênçãos'} que dá pra tirar no 🧹.` : ''} Dar VIP libera tudo pra ela; abençoar libera só o item escolhido.`;
  }
  if (vipBtn) {
    const removable = !!(person && person.vip && person.vipRemovable);
    const protectedVip = !!(person && person.vip && !person.vipRemovable);
    vipBtn.textContent = removable ? '👑 Tirar VIP'
      : protectedVip ? '👑 VIP protegido' : '👑 Dar VIP';
    vipBtn.disabled = !person || protectedVip;
    vipBtn.dataset.grant = removable ? '0' : '1';
  }
  const blessBtn = $('btn-owner-bless');
  if (blessBtn) blessBtn.disabled = !person || !ownerBlessItemKey;
  const resetBtn = $('btn-owner-reset');
  if (resetBtn) {
    const protectedPerson = !!(person && person.vip && !person.vipRemovable);
    const gifts = Number(person && person.giftRemovableCount) || 0;
    resetBtn.textContent = protectedPerson ? '🧹 VIP protegido (não tira)'
      : `🧹 Tirar VIP e bênçãos${gifts ? ` (${gifts})` : ''}`;
    resetBtn.disabled = !person || protectedPerson;
  }
}
async function ownerVipAction(btn) {
  // Lê a pessoa direto da tela: se o painel re-renderizou depois da
  // escolha, a variável pode ter dessincronizado do select.
  const personSel = $('owner-gift-person');
  if (personSel && personSel.value) ownerGiftUserId = personSel.value;
  const person = ownerGiftPerson();
  if (!person) { toast('Escolha a pessoa na lista primeiro. 👑'); return; }
  const grant = !(btn && btn.dataset.grant === '0');
  if (!grant && !window.confirm(`Tirar a carta VIP de ${person.nickname || 'essa pessoa'}? Ela volta ao normal (item comprado ou abençoado continua dela).`)) return;
  if (btn) btn.disabled = true;
  try {
    // Idempotente: repetir não duplica nada; servidor acordando/
    // reiniciando (plano grátis) não pode virar erro na tela do dono.
    const data = await api('/api/owner/vip', { method: 'POST', idempotent: true, body: { userId: person.id, grant } });
    toast(grant
      ? (data.already ? `${person.nickname} já era VIP 👑` : `Carta VIP dada pra ${person.nickname}! 👑 Tudo liberado pra ela.`)
      : `VIP tirado de ${person.nickname}. Voltou ao normal.`);
    loadOwnerProfiles();
  } catch (ex) {
    toast(`Não deu pra ${grant ? 'dar' : 'tirar'} o VIP agora: ${ex.message}`);
    if (btn) btn.disabled = false;
  }
}
async function ownerBlessAction(btn) {
  // Lê pessoa e item direto da tela (select), não só das variáveis:
  // re-render do painel não pode dessincronizar a escolha do dono.
  const personSel = $('owner-gift-person');
  const itemSel = $('owner-bless-item');
  if (personSel && personSel.value) ownerGiftUserId = personSel.value;
  if (itemSel && itemSel.value) ownerBlessItemKey = itemSel.value;
  const person = ownerGiftPerson();
  if (!person) { toast('Escolha a pessoa na lista primeiro. 🙏'); return; }
  if (!ownerBlessItemKey) { toast('Escolha o item pra abençoar primeiro. 🙏'); return; }
  if (btn) btn.disabled = true;
  try {
    // Idempotente: abençoar o mesmo item de novo não duplica nada,
    // então pode repetir em falha passageira (servidor acordando/
    // reiniciando no plano grátis) em vez de mostrar erro pro dono.
    const data = await api('/api/owner/bless', {
      method: 'POST', idempotent: true,
      body: { userId: person.id, items: [ownerBlessItemKey] },
    });
    const label = data.granted && data.granted[0] ? data.granted[0].label : 'item';
    toast(`🙏 ${label} abençoado pra ${person.nickname}! Já tá liberado na conta dela.`);
    loadOwnerProfiles();
  } catch (ex) {
    toast(`Não deu pra abençoar agora: ${ex.message}`);
    if (btn) btn.disabled = false;
  }
}
const ownerGiftPersonSel = $('owner-gift-person');
if (ownerGiftPersonSel) ownerGiftPersonSel.addEventListener('change', () => {
  ownerGiftUserId = ownerGiftPersonSel.value;
  renderOwnerGiftPanel();
});
const ownerBlessItemSel = $('owner-bless-item');
if (ownerBlessItemSel) ownerBlessItemSel.addEventListener('change', () => {
  ownerBlessItemKey = ownerBlessItemSel.value;
});
const btnOwnerVip = $('btn-owner-vip');
if (btnOwnerVip) btnOwnerVip.addEventListener('click', () => ownerVipAction(btnOwnerVip));
const btnOwnerBless = $('btn-owner-bless');
if (btnOwnerBless) btnOwnerBless.addEventListener('click', () => ownerBlessAction(btnOwnerBless));
// Tirar VIP e bênçãos 🧹 (wilton, 2026-12-12): puxão de tapete em
// quem não divulgou — volta ao perfil normal, item comprado fica.
async function ownerResetAction(btn) {
  const personSel = $('owner-gift-person');
  if (personSel && personSel.value) ownerGiftUserId = personSel.value;
  const person = ownerGiftPerson();
  if (!person) { toast('Escolha a pessoa na lista primeiro. 🧹'); return; }
  if (!window.confirm(`Tirar o VIP e TODAS as bênçãos de ${person.nickname || 'essa pessoa'}? Ela volta ao perfil normal. Item que ela comprou de verdade continua dela.`)) return;
  if (btn) btn.disabled = true;
  try {
    const data = await api('/api/owner/reset', {
      method: 'POST', idempotent: true, body: { userId: person.id },
    });
    const n = Number(data.removedCount) || 0;
    toast(`🧹 ${person.nickname} voltou ao perfil normal: VIP tirado${n ? ` e ${n} ${n === 1 ? 'bênção removida' : 'bênçãos removidas'}` : ''}.`);
    loadOwnerProfiles();
  } catch (ex) {
    toast(`Não deu pra tirar agora: ${ex.message}`);
    if (btn) btn.disabled = false;
  }
}
const btnOwnerReset = $('btn-owner-reset');
if (btnOwnerReset) btnOwnerReset.addEventListener('click', () => ownerResetAction(btnOwnerReset));

// Caixinhas clicáveis da Base (wilton, 2026-12-11): cada balão
// (contas, online, encaminhados, direto, VIP, ranking) é um botão
// que leva direto naquela lista, sem descer tudo — com muita gente
// na base, rolar uma por uma até os VIPs ficaria complicado. Só
// filtra o que o servidor já mandou pro dono (sem dado pessoal);
// tocar de novo na mesma caixinha mantém a lista dela.
let ownerBaseData = null;
let ownerBaseFilter = 'todos';
const OWNER_BASE_SECTIONS = {
  todos: {
    title: '👥 Perfis que entraram',
    note: 'Do mais antigo pro mais novo, com quem encaminhou cada conta. Toque na foto ou no nome pra abrir o perfil da pessoa, e em ➕ pra adicionar como contato.',
    empty: 'Nenhum perfil criado ainda.',
  },
  online: {
    title: '🟢 Online agora',
    note: 'Quem está no ChamaAí neste momento. Toque na foto ou no nome pra abrir o perfil.',
    empty: 'Ninguém online agora. ⚪',
  },
  convite: {
    title: '🎁 Encaminhados por convite',
    note: 'Quem entrou pelo link de convite de alguém, com quem encaminhou cada conta.',
    empty: 'Ninguém foi encaminhado por convite ainda. Quando o pessoal divulgar pelo link, aparece aqui. 🎁',
  },
  direto: {
    title: '📣 Entraram direto',
    note: 'Quem criou conta sem link de convite de ninguém.',
    empty: 'Ninguém entrou direto ainda — todo mundo veio por convite. 🎁',
  },
  vip: {
    title: '👑 Carta VIP — divulgadores',
    note: 'Quem tem liberação total da conta: os influenciadores que ajudam na divulgação, com acesso de graça a tudo que já tem e ao que for lançado. A coroazinha 👑 VIP aparece na conta deles pra diferenciar dos demais.',
    empty: 'Ninguém com carta VIP ainda. Quando você mandar liberar tudo pra um divulgador, ele entra nesta lista com a coroazinha. 👑',
  },
  ranking: {
    title: '📣 Ranking de divulgação',
    note: 'Quem trouxe mais gente pelo link de convite 🎁. Quem divulga mais, ganha mais moral.',
    empty: 'Ninguém encaminhou ninguém ainda. Quando o pessoal divulgar pelo link de convite, o ranking aparece aqui. 📣',
  },
};
function ownerBaseFilteredList(filter, data) {
  const profiles = data && Array.isArray(data.profiles) ? data.profiles : [];
  const vips = data && Array.isArray(data.vips) ? data.vips : profiles.filter((p) => p.vip);
  const ranking = data && Array.isArray(data.ranking) ? data.ranking : [];
  if (filter === 'online') return profiles.filter((p) => p.online);
  if (filter === 'convite') return profiles.filter((p) => p.source === 'convite');
  if (filter === 'direto') return profiles.filter((p) => p.source !== 'convite');
  if (filter === 'vip') return vips;
  if (filter === 'ranking') return ranking;
  return profiles;
}
function ownerBaseStatHtml(filter, value, label) {
  const active = ownerBaseFilter === filter;
  return `<button type="button" class="base-stat${active ? ' active' : ''}" data-base-filter="${filter}" aria-pressed="${active}" aria-label="Ver ${esc(label)}"><strong>${value}</strong><span>${esc(label)}</span><span class="base-stat-go">${active ? '▼ vendo' : 'toque pra ver ›'}</span></button>`;
}
function renderOwnerBaseList() {
  const box = $('owner-profiles');
  const stats = $('base-stats');
  if (!box || !ownerBaseData) return;
  const data = ownerBaseData;
  const profiles = Array.isArray(data.profiles) ? data.profiles : [];
  const ranking = Array.isArray(data.ranking) ? data.ranking : [];
  const vips = Array.isArray(data.vips) ? data.vips : profiles.filter((p) => p.vip);
  const total = data.total ?? profiles.length;
  const referred = data.referredCount ?? profiles.filter((p) => p.source === 'convite').length;
  const direct = data.directCount ?? (total - referred);
  if (stats) {
    stats.innerHTML = `<div class="base-stats">
      ${ownerBaseStatHtml('todos', total, total === 1 ? 'conta criada' : 'contas criadas')}
      ${ownerBaseStatHtml('online', `🟢 ${data.onlineCount || 0}`, 'online agora')}
      ${ownerBaseStatHtml('convite', `🎁 ${referred}`, 'encaminhados')}
      ${ownerBaseStatHtml('direto', `📣 ${direct}`, 'entraram direto')}
      ${ownerBaseStatHtml('vip', `👑 ${data.vipCount ?? vips.length}`, 'carta VIP')}
      ${ownerBaseStatHtml('ranking', `🏆 ${ranking.length}`, 'divulgadores')}
    </div>`;
  }
  const section = OWNER_BASE_SECTIONS[ownerBaseFilter] || OWNER_BASE_SECTIONS.todos;
  const title = $('base-section-title');
  const note = $('base-section-note');
  if (title) title.textContent = section.title;
  if (note) note.textContent = section.note;
  const list = ownerBaseFilteredList(ownerBaseFilter, data);
  const rowHtml = ownerBaseFilter === 'vip' ? ownerVipRowHtml
    : ownerBaseFilter === 'ranking' ? ownerRankingRowHtml
    : ownerProfileRowHtml;
  box.innerHTML = list.length
    ? `<ul class="owner-profiles">${list.map(rowHtml).join('')}</ul>`
    : `<p class="muted">${esc(section.empty)}</p>`;
  renderOwnerGiftPanel();
}
function setOwnerBaseFilter(filter) {
  if (!OWNER_BASE_SECTIONS[filter]) return;
  ownerBaseFilter = filter;
  renderOwnerBaseList();
  // Leva direto na lista escolhida, sem descer tudo na mão.
  const title = $('base-section-title');
  if (title && title.scrollIntoView) {
    const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    title.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
  }
}
async function loadOwnerProfiles() {
  const box = $('owner-profiles');
  const stats = $('base-stats');
  if (!box || !(state.me && state.me.isOwner)) return;
  if (!ownerBaseData) {
    box.innerHTML = '<p class="muted">Carregando perfis… 👑</p>';
    if (stats) stats.innerHTML = '<p class="muted">Carregando a base… 👑</p>';
  }
  try {
    ownerBaseData = await api('/api/owner/profiles');
    renderOwnerBaseList(); // mantém a caixinha que o dono estava vendo
  } catch (e) {
    const msg = `<p class="muted">Não deu pra carregar a base agora. ${esc(e && e.message ? e.message : '')}</p>`;
    box.innerHTML = msg;
    if (stats) stats.innerHTML = msg;
  }
}

// Alertas de bugs 🐞 na Base: lista só do dono, selo no botão
// 👑 Base e aviso na hora (WebSocket) quando algo quebra.
let ownerBugAlerts = [];
function renderBugBadge(openCount) {
  const badge = $('base-bug-badge');
  if (!badge) return;
  const n = Number.isInteger(openCount) ? openCount
    : ownerBugAlerts.filter((a) => !a.resolved).length;
  badge.textContent = n > 99 ? '99+' : String(n);
  badge.classList.toggle('hidden', !(state.me && state.me.isOwner) || n === 0);
}
function renderOwnerBugAlerts() {
  const box = $('owner-bug-alerts');
  renderBugBadge();
  if (!box) return;
  // Resolvido sai da lista: Base limpa, só bug aberto aparece
  // (wilton, 2026-12-14 — "Resolve").
  const openAlerts = ownerBugAlerts.filter((a) => !a.resolved);
  if (!openAlerts.length) {
    box.innerHTML = '<p class="muted">Nenhum bug aberto. Tá tudo quieto por aqui. ✅</p>';
    return;
  }
  const kindLabel = { servidor: '🖥️ Servidor', api: '🔌 Conexão/API', tela: '📱 Tela', imagem: '🖼️ Imagem' };
  box.innerHTML = '<ul class="owner-bug-list">' + openAlerts.map((a) => `
    <li class="owner-bug${a.resolved ? ' resolved' : ''}">
      <strong>${a.resolved ? '✅' : '🐞'} ${esc(kindLabel[a.kind] || 'Bug')}${a.status ? ' · ' + esc(String(a.status)) : ''}</strong>
      <span>${esc(a.message || '')}</span>
      <small>${esc(a.where || '')} · ${a.count > 1 ? a.count + ' vezes · ' : ''}${esc(new Date(a.lastAt).toLocaleString('pt-BR'))}</small>
      ${a.resolved ? '' : `<button class="btn small" type="button" data-bug-resolve="${esc(a.id)}">Marcar visto</button>`}
    </li>`).join('') + '</ul>';
}
async function loadOwnerBugAlerts() {
  if (!(state.me && state.me.isOwner)) return;
  try {
    const data = await api('/api/owner/bug-alerts');
    ownerBugAlerts = Array.isArray(data.alerts) ? data.alerts : [];
    renderOwnerBugAlerts();
  } catch { /* Base continua; selo fica como estava */ }
}
async function resolveOwnerBugAlerts(id) {
  try {
    const data = await api('/api/owner/bug-alerts/resolve',
      { method: 'POST', body: id ? { id } : {} });
    ownerBugAlerts = Array.isArray(data.alerts) ? data.alerts : [];
    renderOwnerBugAlerts();
  } catch (e) { toast(e.message); }
}
const ownerBugBox = $('owner-bug-alerts');
if (ownerBugBox) ownerBugBox.addEventListener('click', (ev) => {
  const btn = ev.target.closest('[data-bug-resolve]');
  if (btn) resolveOwnerBugAlerts(btn.getAttribute('data-bug-resolve'));
});
const btnBugsRefresh = $('btn-bugs-refresh');
if (btnBugsRefresh) btnBugsRefresh.addEventListener('click', loadOwnerBugAlerts);
const btnBugsResolve = $('btn-bugs-resolve');
if (btnBugsResolve) btnBugsResolve.addEventListener('click', () => resolveOwnerBugAlerts(null));

// Botão 👑 Base no canto: só aparece pra conta do dono.
function renderOwnerBase() {
  const btn = $('btn-base');
  if (!btn) return;
  btn.classList.toggle('hidden', !(state.me && state.me.isOwner));
  if (state.me && state.me.isOwner) loadOwnerBugAlerts();
  else { ownerBugAlerts = []; renderBugBadge(0); }
}
const btnOwnerRefresh = $('btn-owner-refresh');
if (btnOwnerRefresh) btnOwnerRefresh.addEventListener('click', loadOwnerProfiles);

// ---------- Tela de entrada (splash) ----------
// Sem login: fica até tocar em Entrar/Criar conta (vai para a tela de
// login/cadastro no modo certo; quem ainda não confirmou 18+ passa antes
// pela tela de regras). Já logado e 18+ confirmado: mostra rapidinho
// (~1,2s) e entra direto no app.
function hideSplash() {
  const splash = $('splash');
  if (!splash || splash.classList.contains('hidden')) return;
  splash.classList.add('splash-out');
  setTimeout(() => splash.classList.add('hidden'), 380);
}
function splashGo(mode) {
  setAuthMode(mode);
  hideSplash();
  if (localStorage.getItem('chamaai_18') === '1') {
    showAuthOrApp();
    if (navVisible('auth')) navPushSnapshot({ screen: 'auth', authMode: mode });
  } else {
    $('gate').classList.remove('hidden'); // 18+ continua obrigatório
    navPushSnapshot({ screen: 'gate', authMode: mode });
  }
}
$('splash-login').addEventListener('click', () => splashGo('login'));
$('splash-register').addEventListener('click', () => splashGo('register'));

// ---------- Tela 18+ ----------
$('gate-check').addEventListener('change', (e) => { $('gate-btn').disabled = !e.target.checked; });
$('gate-btn').addEventListener('click', () => {
  localStorage.setItem('chamaai_18', '1');
  showAuthOrApp();
  if (navVisible('auth')) navReplaceSnapshot({ screen: 'auth' });
});

// ---------- Login / cadastro ----------
let authMode = 'login';
function setAuthMode(mode) {
  authMode = mode;
  $('tab-login').classList.toggle('active', mode === 'login');
  $('tab-register').classList.toggle('active', mode === 'register');
  $('field-nickname').classList.toggle('hidden', mode === 'login');
  $('field-birth').classList.toggle('hidden', mode === 'login');
  $('auth-submit').textContent = mode === 'login' ? 'Entrar' : 'Criar conta';
  $('auth-password').autocomplete = mode === 'login' ? 'current-password' : 'new-password';
  if (!navRestoring && navVisible('auth')) navReplaceSnapshot({ screen: 'auth', authMode: mode });
}
$('tab-login').addEventListener('click', () => setAuthMode('login'));
$('tab-register').addEventListener('click', () => setAuthMode('register'));
$('auth-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const err = $('auth-error');
  err.classList.add('hidden');
  try {
    const body = { email: $('auth-email').value, password: $('auth-password').value };
    if (authMode === 'register') {
      body.nickname = $('auth-nickname').value;
      $('auth-birth').value = formatBirthDate($('auth-birth').value, true);
      const birth = $('auth-birth').value.trim();
      if (birth) body.birthDate = birth;
      const inviteCode = pendingInviteCode();
      if (inviteCode) body.inviteCode = inviteCode;
    }
    const data = await api(authMode === 'login' ? '/api/login' : '/api/register', { method: 'POST', body });
    state.token = data.token;
    localStorage.setItem('chamaai_token', data.token);
    state.me = data.user;
    clearPendingInviteCode(); // convite vale uma vez, só no cadastro
    enterApp();
    if (authMode === 'register' && state.me.zodiac) {
      // Tutorial primeiro 🎓: o presente do signo espera ele fechar.
      if (tutorialIsOpen()) tutorialAfterClose = () => showZodiacGift(state.me.zodiac);
      else showZodiacGift(state.me.zodiac);
    }
    sounds.login();
  } catch (ex) {
    err.textContent = ex.message;
    err.classList.remove('hidden');
  }
});
$('btn-logout').addEventListener('click', () => {
  // Push: este aparelho não avisa mais a conta que está saindo.
  deactivatePushSubscription(state.token);
  leaveListenTogether(false);
  pauseMusicForCall('Você saiu: música pausada.');
  endCall(true, false); // libera câmera/microfone antes de sair
  if (state.live.current) {
    sendWs({ type: state.live.role === 'host' ? 'live:end' : 'live:leave' });
    teardownLiveLocal();
  }
  if (state.ws) state.ws.close();
  state.token = ''; state.me = null;
  state.contacts = []; state.groups = []; state.openConversation = null; state.openGroup = null; state.missions = null;
  bellUnread = 0; bellDmUnread = 0; bellGroupUnread = 0; bellIncoming = 0;
  bellFirstUnreadId = null; bellFirstUnreadGroupId = null; knownIncomingIds = null;
  renderBell();
  renderOwnerBase(); // state.me já é null: botão da Base some
  localStorage.removeItem('chamaai_token');
  document.body.classList.remove('conversation-open');
  document.body.classList.remove('galaxia-premium-app'); // tema sai junto com a conta
  applyBackground('azul-classico');
  $('tutorial-modal').classList.add('hidden');
  tutorialAfterClose = null;
  $('app').classList.add('hidden');
  $('auth').classList.remove('hidden');
  navReplaceSnapshot({ screen: 'auth', tab: 'contacts', convKind: null, convId: null,
    profileId: null, photosUserId: null, layers: [] });
});

async function showAuthOrApp() {
  hideSplash();
  $('gate').classList.add('hidden');
  if (!state.token) { $('auth').classList.remove('hidden'); return; }
  try {
    const data = await api('/api/me');
    state.me = data.user;
    enterApp();
  } catch (ex) {
    // Só apaga a sessão se o servidor disser que ela é inválida (401).
    // Falha de rede/servidor reiniciando numa atualização NÃO pode
    // deslogar a pessoa nem deixar a tela vazia: tenta de novo sozinho.
    if (ex && ex.status === 401) {
      state.token = '';
      localStorage.removeItem('chamaai_token');
      $('auth').classList.remove('hidden');
    } else {
      toast('Conectando ao ChamaAí… 📣');
      setTimeout(showAuthOrApp, 3000);
    }
  }
}

async function enterApp() {
  $('auth').classList.add('hidden');
  $('app').classList.remove('hidden');
  // Contatos é a tela inicial: substitui splash/login no histórico,
  // então o voltar aqui sai do app em vez de voltar pro login.
  navReplaceSnapshot({ screen: 'app', tab: 'contacts', convKind: null, convId: null,
    profileId: null, photosUserId: null, layers: [] });
  // Contatos primeiro e sem depender de mais nada: erro em qualquer
  // outra parte (config, perfil, música) não pode deixar a lista vazia.
  loadContacts();
  loadGroups();
  try { renderMe(); } catch { /* perfil redesenha na próxima atualização */ }
  try { connectWs(); } catch { /* reconecta sozinho */ }
  loadMissions();
  loadFlames();
  try { loadMusicLibrary(); } catch { /* músicas são bônus */ }
  api('/api/config')
    .then((cfg) => { if (cfg && cfg.iceServers) state.iceServers = cfg.iceServers; })
    .catch(() => { /* mantém STUN */ });
  renderRadarAvailable();
  if (state.me.radarOptIn) refreshRadar();
  // Conta nova: tutorial de boas-vindas por cima de tudo 🎓
  if (state.me.tutorialPending) showTutorial();
  // Push com app fechado 🔔: inscrição em dia com esta conta,
  // convite pra ativar (uma vez) e destino do toque no aviso.
  syncPushSubscription(false);
  setTimeout(maybeShowPushPrompt, 2500);
  handlePushDeepLink();
}

// ---------- Meu perfil ----------
function renderMe() {
  const me = state.me;
  if (!me) return;
  paintAvatar($('me-avatar'), me);
  $('me-nickname').innerHTML = nameHtml(me);
  $('me-dot').className = 'dot ' + (me.status || 'online');
  $('me-phrase').textContent = me.phrase || statusLabel(me.status);
  $('me-level').innerHTML = levelChipHtml(me) +
    ` <span class="muted">${me.points || 0} pontos</span>` +
    ((me.invite && me.invite.invitedCount)
      ? ` <span class="muted">🎁 ${me.invite.invitedCount} ${me.invite.invitedCount === 1 ? 'convidado' : 'convidados'}</span>` : '') +
    ` <span class="muted">👥 ${me.followersCount || 0} ${me.followersCount === 1 ? 'seguidor' : 'seguidores'}</span>`;
  $('me-flames').textContent = `🔥 ${me.flames || 0} ${me.flames === 1 ? 'chama' : 'chamas'}`;
  const np = $('me-nowplaying');
  if (me.showNowPlaying && me.nowPlaying) {
    np.textContent = '🎵 ouvindo: ' + me.nowPlaying;
    np.classList.remove('hidden');
  } else np.classList.add('hidden');
  applyBackground(me.background);
  // Moldura do cartão grande do perfil 🖼️
  const meBar = $('me-bar');
  if (meBar) meBar.className = cardFrameClass(me);
  renderBorderPicker();
  renderBackgroundPicker();
  renderCoverPicker();
  renderMusicThemePicker();
  renderRingtonePicker();
  renderCardFramePicker();
  renderNameBarPicker();
  renderShop(); // selos da Loja 🛒 acompanham o que já está liberado
  renderOwnerBase(); // botão 👑 Base só pro dono
}

// ---------- Minha borda (escolher entre as desbloqueadas) ----------
function renderBorderPicker() {
  const boxes = [$('border-picker'), $('profile-border-picker')].filter(Boolean);
  if (!boxes.length || !state.me) return;
  const me = state.me;
  const myLevel = levelOf(me);
  const infInUse = influencerBorderOf(me);
  const premiumInUse = premiumBorderOf(me);
  const chosen = (stateBorderOf(me) || infInUse || premiumInUse) ? -1
    : ((me.chosenBorder >= 1 && me.chosenBorder <= 6) ? me.chosenBorder : null);
  const preview = (border) => {
    const fake = { ...me, border, stateBorder: null, influencerBorder: 0, premiumBorder: null };
    return `<span class="avatar border-preview lvl-${border}">${avatarHtml(fake)}</span>`;
  };
  const auto = `
    <button type="button" class="border-option${chosen === null ? ' selected' : ''}" data-border="auto">
      <span class="avatar border-preview ${levelClass(me)}">${avatarHtml(me)}</span>
      <span class="border-name">Automática</span>
      <span class="border-sub">${premiumInUse ? 'borda Premium 🏎️👑 em uso' : infInUse ? 'maior influencer 👑✨' : 'segue seu nível'}</span>
    </button>`;
  const options = [1, 2, 3, 4, 5, 6].map((n) => {
    const locked = !hasFullAccess() && n > myLevel;
    return `
    <button type="button" class="border-option${chosen === n ? ' selected' : ''}${locked ? ' locked' : ''}"
      data-border="${n}" ${locked ? 'disabled' : ''}>
      ${preview(n)}
      <span class="border-name">${locked ? '🔒 ' : ''}${LEVEL_NAMES[n]}</span>
      <span class="border-sub">${locked ? `nível ${n} · ${LEVEL_POINTS[n - 1]} pts` : 'desbloqueada'}</span>
    </button>`;
  }).join('');
  const ownedUfs = ownedStateBorders();
  const chosenUf = stateBorderOf(me);
  const regUf = registrationStateBorder();
  const regState = regUf ? stateBorderByUf(regUf) : null;
  const stateOptions = STATE_BORDERS.map((s) => {
    const locked = !ownedUfs.includes(s.uf);
    const fake = { ...me, stateBorder: s.uf, influencerBorder: 0, premiumBorder: null };
    return `
    <button type="button" class="border-option${chosenUf === s.uf && !infInUse && !premiumInUse ? ' selected' : ''}${locked ? ' locked' : ''}"
      data-state-border="${s.uf}" ${locked ? 'disabled' : ''}>
      <span class="avatar border-preview ${levelClass(fake)}">${avatarHtml(fake)}</span>
      <span class="border-name">${locked ? '🔒 ' : ''}${s.symbol} ${esc(s.name)}</span>
      <span class="border-sub">${locked
        ? (regState ? 'única · região do cadastro 🔒' : 'brinde único: sua cidade 📍')
        : (regState && s.uf === regUf ? 'a sua · região do cadastro 🎁' : 'desbloqueada 🎁')}</span>
    </button>`;
  }).join('');
  // Bordas de influencer 👑✨: só VIP, por divulgação (sem mole).
  const infUnlocked = myInfluencerUnlocked();
  const infCount = myInvitedCount();
  const infOptions = INFLUENCER_BORDERS.map((b) => {
    const locked = b.level > infUnlocked;
    const fake = { ...me, stateBorder: null, influencerBorder: b.level, premiumBorder: null };
    return `
    <button type="button" class="border-option${infInUse === b.level ? ' selected' : ''}${locked ? ' locked' : ''}"
      data-influencer-border="${b.level}" ${locked ? 'disabled' : ''}>
      <span class="avatar border-preview ${levelClass(fake)}">${avatarHtml(fake)}</span>
      <span class="border-name">${locked ? '🔒 ' : ''}${b.icon} Nv ${b.level} ${esc(b.name)}</span>
      <span class="border-sub">${locked
        ? (isVipMe() ? `${Math.min(infCount, b.invites)}/${b.invites} convidados 🎁` : `só VIP 👑 · ${b.invites} convidados`)
        : (infInUse === b.level ? 'em uso 👑✨' : 'desbloqueada 👑✨')}</span>
    </button>`;
  }).join('');
  // Borda Premium 🏎️👑: pacote Carros Premium ou avulsa na Loja.
  const premiumOptions = PAID_BORDERS.map((b) => {
    const locked = !canUsePaidBorder(b);
    const fake = { ...me, stateBorder: null, influencerBorder: 0, premiumBorder: b.id };
    return `
    <button type="button" class="border-option${premiumInUse === b.id ? ' selected' : ''}${locked ? ' locked' : ''}"
      data-premium-border="${b.id}" ${locked ? 'disabled' : ''}>
      <span class="avatar border-preview ${levelClass(fake)}">${avatarHtml(fake)}</span>
      <span class="border-name">${locked ? '🔒 ' : ''}${esc(b.label)}</span>
      <span class="border-sub">${locked
        ? (seasonalInfo(b) && Array.isArray(me.ownedBorders) && me.ownedBorders.includes(b.id)
          ? `${seasonalInfo(b).icon} Sua · libera ${seasonalInfo(b).short}`
          : b.missionOnly ? `missão Primavera: ${PRIMAVERA_MISSION_TEXT} (${primaveraProgressText()}) 🌸`
          : b.packOnly ? 'só no Pacote Galáxia Premium completo 🌌'
          : `Premium · ${esc(b.price)} · ${seasonalInfo(b) ? `${seasonalInfo(b).pack} · ${seasonalInfo(b).short}` : b.pack ? b.pack : b.id === 'halloween' ? 'Pasta Halloween 🎃' : 'pacote Carros 🏎️'}`)
        : (premiumInUse === b.id ? `em uso ${b.icon}👑` : `desbloqueada ${b.icon}👑`)}</span>
    </button>`;
  }).join('');
  const pickerHtml = auto + options +
    '<p class="muted border-picker-note">👑 Bordas Premium: a do carro de corrida frenético 🏎️ (Pacote Carros: wink + fundo + borda), a Halloween 🎃 (Pasta Halloween: borda + fundo + barra do nome + caveira), a Natal 🎄 (Pacote Natal: borda + fundo + barra do nome, uso de 24 a 28 de dezembro) e a Ano Novo 🎆 (Pacote Ano Novo: borda + fundo + barra do nome, uso de 31 de dezembro a 2 de janeiro) — ou avulsas na Loja. As Anime 🎌 (Sakura, Neon Tóquio, Samurai e Monte Fuji) vêm no Pacote Anime completo ou avulsas. A Galáxia Premium 🌌 é só no pacote completo (tema + borda + barra + capa), não vende separada. A Primavera 🌸🦋 é só por missão (postar 15 fotos: borda + barra + fundo + tema de mídia + efeitos Flores, Fundo de flores e Borboletas), não vende. Dono, Ana e VIPs já têm liberadas sempre!</p>' +
    premiumOptions +
    '<p class="muted border-picker-note">👑✨ Bordas de influencer: linha única só pros VIPs, coroa em relevo bem brilhosa. Nível por nível divulgando — 10, 25, 50, 100, 250 e 500 convidados pelo seu link. Sem mole: tem que suar! 📣</p>' +
    infOptions +
    '<p class="muted border-picker-note">🇧🇷 Borda do estado é ÚNICA: a primeira cidade/estado do perfil define a da sua região e trava. Mudar a cidade depois não libera outra!</p>' +
    stateOptions;
  boxes.forEach((box) => { box.innerHTML = pickerHtml; });
}
// Escolher a borda do estado em uso (só a única do cadastro; dono/Ana todas).
async function chooseStateBorder(uf) {
  try {
    const data = await api('/api/me', { method: 'PATCH', body: { chosenStateBorder: uf } });
    state.me = { ...state.me, ...data.user };
    renderMe();
    paintAvatar($('level-avatar'), state.me);
    const s = stateBorderByUf(uf);
    toast(`Borda do ${s ? s.name : uf} em uso! ${s ? s.symbol : '🇧🇷'}`);
  } catch (ex) {
    toast(ex.message);
  }
}
// Escolher a borda em uso (Missões e Loja 🛒 usam o mesmo caminho).
async function chooseBorderValue(value) {
  try {
    const data = await api('/api/me', { method: 'PATCH', body: { chosenBorder: value } });
    state.me = { ...state.me, ...data.user };
    renderMe();
    paintAvatar($('level-avatar'), state.me);
    toast(value === null
      ? 'Borda automática: ela segue o seu nível. 📣'
      : `Borda ${LEVEL_NAMES[value]} em uso! 📣`);
  } catch (ex) {
    toast(ex.message);
  }
}
// Escolher a borda influencer em uso (Missões e Loja 🛒, mesmo caminho).
async function chooseInfluencerBorder(level) {
  try {
    const data = await api('/api/me', { method: 'PATCH', body: { chosenInfluencerBorder: level } });
    state.me = { ...state.me, ...data.user };
    renderMe();
    paintAvatar($('level-avatar'), state.me);
    const b = influencerBorderByLevel(level);
    toast(`Borda ${b ? b.name : 'influencer'} em uso! 👑✨ Coroa brilhando!`);
  } catch (ex) {
    toast(ex.message);
  }
}
// Escolher a borda Premium em uso (Missões e Loja 🛒, mesmo caminho).
async function choosePremiumBorder(id) {
  try {
    const data = await api('/api/me', { method: 'PATCH', body: { chosenPremiumBorder: id } });
    state.me = { ...state.me, ...data.user };
    renderMe();
    paintAvatar($('level-avatar'), state.me);
    const b = PAID_BORDERS.find((x) => x.id === id);
  toast(b ? `Borda ${b.label} em uso! 👑` : 'Borda Premium em uso! 👑');
  } catch (ex) {
    toast(ex.message);
  }
}
function handleBorderPickerClick(ev) {
  if (!state.me) return;
  const premiumBtn = ev.target.closest('[data-premium-border]');
  if (premiumBtn && !premiumBtn.disabled) { choosePremiumBorder(premiumBtn.dataset.premiumBorder); return; }
  const infBtn = ev.target.closest('[data-influencer-border]');
  if (infBtn && !infBtn.disabled) { chooseInfluencerBorder(Number(infBtn.dataset.influencerBorder)); return; }
  const stateBtn = ev.target.closest('[data-state-border]');
  if (stateBtn && !stateBtn.disabled) { chooseStateBorder(stateBtn.dataset.stateBorder); return; }
  const btn = ev.target.closest('[data-border]');
  if (!btn || btn.disabled) return;
  chooseBorderValue(btn.dataset.border === 'auto' ? null : Number(btn.dataset.border));
}
$('border-picker').addEventListener('click', handleBorderPickerClick);
if ($('profile-border-picker')) {
  $('profile-border-picker').addEventListener('click', handleBorderPickerClick);
}
// ---------- Plano de fundo (grátis + Premium em breve) ----------
function renderBackgroundPicker() {
  const box = $('background-picker');
  if (!box || !state.me) return;
  const current = backgroundById(state.me.background) ? state.me.background : 'azul-classico';
  box.innerHTML = BACKGROUNDS.map((bg) => {
    const locked = !canUseBackground(bg);
    const season = seasonalInfo(bg);
    const ownedSeasonal = !!season && Array.isArray(state.me.ownedBackgrounds)
      && state.me.ownedBackgrounds.includes(bg.id);
    const sub = locked
      ? (bg.missionOnly ? `🔒 Missão Primavera · ${PRIMAVERA_MISSION_TEXT} (${primaveraProgressText()})`
        : ownedSeasonal ? `${season.icon} Seu · libera ${season.short}`
        : season ? `🔒 Premium · ${bg.price} · ${season.short}` : `🔒 Premium · ${bg.price}`)
      : (bg.missionOnly ? '🌸 Missão completa · liberado' : bg.premium ? 'Premium liberado' : 'Grátis');
    return `
    <button type="button" class="background-option${current === bg.id ? ' selected' : ''}${locked ? ' locked' : ''}"
      data-background="${bg.id}" aria-pressed="${current === bg.id}">
      <span class="bg-swatch bg-${bg.id}" aria-hidden="true"></span>
      <span class="background-name">${bg.icon} ${bg.label}</span>
      <span class="background-sub">${sub}</span>
    </button>`;
  }).join('');
}
// Aplicar um fundo liberado (Perfil e Loja 🛒 usam o mesmo caminho).
async function applyBackgroundChoice(bg) {
  if (!bg || !state.me) return;
  if (!canUseBackground(bg)) {
    // Premium sem liberação: aviso honesto, nada é cobrado nem aplicado.
    const season = seasonalInfo(bg);
    const ownedSeasonal = !!season && Array.isArray(state.me.ownedBackgrounds)
      && state.me.ownedBackgrounds.includes(bg.id);
    toast(bg.missionOnly
      ? `🔒 Fundo ${bg.label} é do Pacote Primavera 🌸🦋, só por missão: ${PRIMAVERA_MISSION_TEXT} (${primaveraProgressText()}). Não vende! Veja em 🎯 Missões.`
      : ownedSeasonal
      ? `${season.icon} O fundo ${bg.label} já é seu! É de época: libera de ${season.long}. wilton, Ana e VIPs usam sempre!`
      : season
      ? `🔒 Fundo ${bg.label} é Premium (${bg.price}), vem no ${season.pack} da 🛒 Loja e o uso é sazonal, de ${season.long}. Coloque no carrinho da Loja e pague no Pix!`
      : `🔒 Fundo ${bg.label} é Premium (${bg.price}) e fica na 🛒 Loja. Coloque no carrinho da Loja e pague no Pix!`);
    return;
  }
  try {
    const data = await api('/api/me', { method: 'PATCH', body: { background: bg.id } });
    state.me = { ...state.me, ...data.user };
    renderMe(); // aplica o fundo e marca o selecionado
    toast(`Fundo ${bg.label} em uso! 🎨`);
  } catch (ex) {
    toast(ex.message);
  }
}
$('background-picker').addEventListener('click', (ev) => {
  const btn = ev.target.closest('[data-background]');
  if (!btn || !state.me) return;
  applyBackgroundChoice(backgroundById(btn.dataset.background));
});
// Capa do perfil (opções no perfil próprio e no editor).
document.addEventListener('click', (ev) => {
  const bgBtn = ev.target.closest('[data-cover-background]');
  if (bgBtn) { chooseCoverBackground(coverById(bgBtn.dataset.coverBackground)); return; }
  if (ev.target.closest('[data-cover-remove]')) {
    saveCover({ coverPhoto: '', coverBackground: '' },
      'Foto da capa removida. Voltou o pôr-do-sol padrão. 🌇');
    return;
  }
  const defBtn = ev.target.closest('[data-cover-default]');
  if (defBtn && !defBtn.disabled) {
    saveCover({ coverPhoto: '', coverBackground: '' }, 'Capa padrão em uso! 🌇');
  }
});
document.addEventListener('change', (ev) => {
  const input = ev.target.closest('.input-cover-photo');
  if (!input || !input.files || !input.files[0]) return;
  const file = input.files[0];
  input.value = '';
  uploadCoverPhoto(file);
});
$('card-frame-picker').addEventListener('click', (ev) => {
  const btn = ev.target.closest('[data-card-frame]');
  if (!btn || !state.me) return;
  chooseCardFrame(cardFrameById(btn.dataset.cardFrame));
});
$('name-bar-picker').addEventListener('click', (ev) => {
  const btn = ev.target.closest('[data-name-bar]');
  if (!btn || !state.me) return;
  chooseNameBar(nameBarById(btn.dataset.nameBar));
});
// Editor do perfil (formulário). Sem foco, abre completo a partir
// do perfil próprio, já rolando até a seção tocada (foto, frase,
// moldura, barra, fundo…). Com foco (wilton, 2026-12-14), o lápis
// de cada opção abre SÓ a aba daquela opção: nome só nome, borda
// só bordas, capa só capas — nada da edição toda junto. Ao
// fechar/salvar, volta pro perfil próprio se veio de lá.
const PROFILE_EDITOR_FOCUS_TITLES = {
  name: '✏️ Editar nome', border: '⭕ Minha borda', cover: '🖼️ Capa do perfil',
};
function applyProfileEditorFocus(focus) {
  const card = document.querySelector('#profile-modal .card');
  if (!card) return;
  const title = $('profile-editor-title');
  if (title) title.textContent = PROFILE_EDITOR_FOCUS_TITLES[focus] || 'Meu perfil';
  [...card.children].forEach((el) => {
    const show = !focus || el.hasAttribute('data-profile-always')
      || el.dataset.profileFocus === focus;
    el.classList.toggle('profile-focus-hidden', !show);
  });
  // Borda e capa aplicam no toque; Salvar só faz sentido no nome
  // (e no editor completo).
  const saveBtn = $('btn-profile-save');
  if (saveBtn) saveBtn.classList.toggle('hidden', focus === 'border' || focus === 'cover');
}
function openProfileEditor(targetId, focus = null) {
  const me = state.me;
  if (!me) return;
  state.pendingAvatar = me.avatar || '';
  paintAvatar($('profile-avatar-preview'), me);
  $('profile-nickname').value = me.nickname;
  $('profile-namecolor').value = ['', 'verde', 'amarelo', 'azul', 'vermelho', 'roxo', 'rosa', 'laranja'].includes(me.nameColor) ? me.nameColor : '';
  updateNamePreview();
  $('profile-phrase').value = me.phrase || '';
  $('profile-city').value = me.city || '';
  $('profile-show-city').checked = me.showCity !== false;
  $('profile-status').value = ['online', 'ausente', 'ocupado'].includes(me.status) ? me.status : 'online';
  $('profile-nowplaying').value = me.nowPlaying || '';
  $('profile-show-nowplaying').checked = me.showNowPlaying !== false;
  $('profile-birth').value = me.birthDay ? String(me.birthDay).padStart(2, '0') + '/' + String(me.birthMonth).padStart(2, '0') : '';
  renderZodiacBox();
  renderInviteBox();
  renderCoverPicker();
  renderBorderPicker();
  renderCardFramePicker();
  renderNameBarPicker();
  applyProfileEditorFocus(focus);
  $('profile-error').classList.add('hidden');
  renderNotifySetting();
  renderInstallSetting();
  $('profile-modal').classList.remove('hidden');
  navPushSnapshot();
  const card = document.querySelector('#profile-modal .card');
  if (card) card.scrollTop = 0;
  if (focus === 'name') {
    setTimeout(() => $('profile-nickname').focus({ preventScroll: true }), 60);
  } else if (targetId) {
    const el = $(targetId);
    if (el) setTimeout(() => {
      el.scrollIntoView({ block: 'center', behavior: 'smooth' });
      if (/^(INPUT|SELECT|TEXTAREA)$/.test(el.tagName)) el.focus({ preventScroll: true });
    }, 60);
  }
}
function closeProfileEditor() {
  $('profile-modal').classList.add('hidden');
  if (state.returnToOwnProfile && state.me) {
    state.returnToOwnProfile = false;
    openContactProfile(state.me.id);
  } else {
    navReplaceSnapshot();
  }
}
$('btn-profile-close').addEventListener('click', () =>
  navBackOr(closeProfileEditor,
    (cur, prev) => cur.layers.includes('profile-modal') && !prev.layers.includes('profile-modal')));
// Tocar no próprio cartão (ou no botão Perfil) abre o perfil próprio
// no mesmo design aprovado dos contatos, com ✏️/➕ nas bordinhas.
function openOwnProfile() {
  if (state.me) openContactProfile(state.me.id);
}
$('btn-profile').addEventListener('click', openOwnProfile);
$('me-bar').addEventListener('click', (e) => {
  if (e.target.closest('button')) return; // Perfil/Sair têm ação própria
  openOwnProfile();
});
$('zodiac-gift-use').addEventListener('click', useZodiacAvatar);
$('zodiac-gift-keep').addEventListener('click', () =>
  navBackOr(() => $('zodiac-gift').classList.add('hidden'),
    (cur, prev) => cur.layers.includes('zodiac-gift') && !prev.layers.includes('zodiac-gift')));
$('btn-notifications').addEventListener('click', onNotifyButtonClick);
$('btn-install').addEventListener('click', () => onInstallButtonClick(false));
$('splash-install').addEventListener('click', () => onInstallButtonClick(true));
// Balãozinho do foguinho: tocar abre a conversa/pedidos do aviso.
$('flame-alert').addEventListener('click', () => {
  const data = flameAlertData;
  hideFlameAlert();
  if (data) handleNotifyClick(data);
});
// Carrinho 🛒 no topo, do lado do sininho: abre a Loja. Fica em cima
// pra não apertar a barra de baixo (5 itens com o fogo no meio).
$('btn-shop').addEventListener('click', () => switchTab('shop'));
// Botão 👑 Base no canto (só o dono vê): abre a base do aplicativo.
$('btn-base').addEventListener('click', () => switchTab('base'));
// Atalho no painel de figurinhas: pasta paga mora na Loja.
$('dm-shop-shortcut').addEventListener('click', () => switchTab('shop'));
// Sininho: leva pra conversa não lida ou pros pedidos pendentes.
$('btn-bell').addEventListener('click', () => {
  if (bellFirstUnreadId) openConversation(bellFirstUnreadId);
  else if (bellFirstUnreadGroupId) openGroup(bellFirstUnreadGroupId);
  else if (bellIncoming > 0) handleNotifyClick({ kind: 'request' });
  else if (!notifyPrefOn() || notifyPermission() !== 'granted') {
    toast('🔔 Nenhuma novidade agora. Ative as notificações em Perfil para ser avisado fora do app.');
  } else toast('🔔 Nenhuma novidade agora. Tá tudo em dia!');
});
$('avatar-choices').innerHTML = AVATAR_EMOJIS.map((e) =>
  `<button type="button" class="btn avatar-choice" data-emoji="${e}">${e}</button>`).join('');
$('avatar-choices').addEventListener('click', (e) => {
  const btn = e.target.closest('[data-emoji]');
  if (!btn) return;
  state.pendingAvatar = 'emoji:' + btn.dataset.emoji;
  $('profile-avatar-preview').textContent = btn.dataset.emoji;
});
async function applyAvatarFile(file) {
  if (!file) return;
  try {
    const dataUrl = await resizeImage(file, 256);
    state.pendingAvatar = dataUrl;
    $('profile-avatar-preview').innerHTML = `<span class="avatar-fallback" aria-hidden="true">📣</span><img loading="lazy" decoding="async" src="${dataUrl}" alt="" onerror="this.remove()">`;
  } catch { toast('Não consegui ler essa foto.'); }
}
$('input-avatar').addEventListener('change', (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  applyAvatarFile(file);
});
// Salvar perfil manda SÓ o que mudou (correção 2026-12-10: wilton
// tentou pôr a cidade "Rio de Janeiro" e deu erro). Antes o
// formulário inteiro era reenviado, então um campo antigo inválido
// (status guardado fora da lista, foto de signo, nascimento) derrubava
// o salvamento todo — inclusive a cidade, que estava certa. Campo
// sem mudança não vai; status/cor fora da lista viram o padrão.
function buildProfileSaveBody(me, v) {
  const body = {};
  const status = ['online', 'ausente', 'ocupado'].includes(v.status) ? v.status : 'online';
  const meStatus = ['online', 'ausente', 'ocupado'].includes(me.status) ? me.status : 'online';
  const nameColor = ['', 'verde', 'amarelo', 'azul', 'vermelho', 'roxo', 'rosa', 'laranja'].includes(v.nameColor) ? v.nameColor : '';
  if (v.nickname !== (me.nickname || '')) body.nickname = v.nickname;
  if (nameColor !== (me.nameColor || '')) body.nameColor = nameColor;
  if (v.phrase !== (me.phrase || '')) body.phrase = v.phrase;
  if (v.city !== (me.city || '')) body.city = v.city;
  if (!!v.showCity !== (me.showCity !== false)) body.showCity = !!v.showCity;
  if (status !== meStatus) body.status = status;
  if ((v.avatar ?? '') !== (me.avatar || '')) body.avatar = v.avatar ?? '';
  if (v.nowPlaying !== (me.nowPlaying || '')) body.nowPlaying = v.nowPlaying;
  if (!!v.showNowPlaying !== (me.showNowPlaying !== false)) body.showNowPlaying = !!v.showNowPlaying;
  const birthDate = formatBirthDate(v.birthRaw, true) || null;
  const meBirth = me.birthDay ? String(me.birthDay).padStart(2, '0') + '/' + String(me.birthMonth).padStart(2, '0') : null;
  if (birthDate !== meBirth) body.birthDate = birthDate;
  return body;
}
$('btn-profile-save').addEventListener('click', async () => {
  const signBefore = state.me.zodiac ? state.me.zodiac.id : null;
  try {
    const data = await api('/api/me', {
      method: 'PATCH',
      idempotent: true, // repetir não duplica nada; servidor acordando não perde o salvamento
      body: buildProfileSaveBody(state.me, {
        nickname: $('profile-nickname').value,
        nameColor: $('profile-namecolor').value,
        phrase: $('profile-phrase').value,
        city: $('profile-city').value,
        showCity: $('profile-show-city').checked,
        status: $('profile-status').value,
        avatar: state.pendingAvatar ?? state.me.avatar,
        nowPlaying: $('profile-nowplaying').value,
        showNowPlaying: $('profile-show-nowplaying').checked,
        birthRaw: $('profile-birth').value,
      }),
    });
    state.me = data.user;
    renderMe();
    sendWs({ type: 'presence', status: state.me.status, nowPlaying: state.me.nowPlaying, showNowPlaying: state.me.showNowPlaying });
    // Salvar voltando pro perfil próprio consome a entrada do editor
    // no histórico (sem voltar morto pro editor depois de salvar).
    const gift = state.me.zodiac && state.me.zodiac.id !== signBefore
      ? state.me.zodiac : null;
    const cur = navStack[navPos];
    const prev = navStack[navPos - 1];
    if (state.returnToOwnProfile && cur && prev
        && cur.layers.includes('profile-modal')
        && prev.profileId && !prev.layers.includes('profile-modal')) {
      state.returnToOwnProfile = false;
      $('profile-modal').classList.add('hidden');
      if (gift) navAfterBack(() => showZodiacGift(gift));
      navGoBack();
    } else {
      closeProfileEditor();
      if (gift) showZodiacGift(gift);
    }
    if (data.stateBorderGift) {
      toast(`🎁 Brinde! Borda do ${data.stateBorderGift.name} ${data.stateBorderGift.symbol} liberada e já em uso na sua foto!`);
    } else toast('Perfil salvo! 📣');
  } catch (ex) {
    const err = $('profile-error');
    err.textContent = ex.message;
    err.classList.remove('hidden');
  }
});
function updateNamePreview() {
  $('name-preview').innerHTML = nameHtml({ nickname: $('profile-nickname').value || 'seu apelido', nameColor: $('profile-namecolor').value });
}
$('name-decor').innerHTML = NAME_DECOR.map((d) =>
  `<button type="button" class="btn small" data-decor="${esc(d)}">${esc(d)}</button>`).join('');
$('name-decor').addEventListener('click', (e) => {
  const btn = e.target.closest('[data-decor]');
  if (!btn) return;
  const input = $('profile-nickname');
  input.value = (input.value + btn.dataset.decor).slice(0, 40);
  updateNamePreview();
  input.focus();
});
$('profile-nickname').addEventListener('input', updateNamePreview);
$('profile-namecolor').addEventListener('change', updateNamePreview);
function showNudgeOverlay(nickname) {
  const overlay = $('nudge-overlay');
  overlay.innerHTML = `<div class="nudge-mascot">📣</div><div class="nudge-shout">OU, OU, OU!</div><div>${esc(nickname)} chamou você!</div>`;
  overlay.classList.remove('hidden');
  clearTimeout(showNudgeOverlay._t);
  showNudgeOverlay._t = setTimeout(() => overlay.classList.add('hidden'), 2600);
}
function resizeImage(file, maxSide) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(img.width * scale);
      canvas.height = Math.round(img.height * scale);
      canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
      URL.revokeObjectURL(img.src);
      resolve(canvas.toDataURL('image/jpeg', 0.82));
    };
    img.onerror = reject;
    img.src = URL.createObjectURL(file);
  });
}

// ---------- Salvar/compartilhar foto 📲 (divulgação, 2026-12-14) ----------
// A pessoa usa um efeito do ChamaAí, tira a foto e pode salvar no
// aparelho ou mandar pra outra rede social pelo menu de compartilhar
// do celular (Instagram, TikTok, WhatsApp…). A cópia que sai leva a
// marca discreta "📣 ChamaAí" no canto inferior direito — a foto
// publicada dentro do app NÃO muda. Sem menu de compartilhar de
// arquivo no aparelho: salva a foto e a pessoa escolhe ela na rede.
let photoExportBusy = false;
let photoShareOpen = false; // menu de compartilhar aberto não fecha a câmera
const CHAMAAI_SHARE_URL = 'https://chamaai-production.up.railway.app/';
function loadExportImage(source) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = typeof source === 'string' ? source : URL.createObjectURL(source);
    img.onload = () => resolve({ img, url });
    img.onerror = () => { if (typeof source !== 'string') URL.revokeObjectURL(url); reject(new Error('imagem')); };
    img.src = url;
  });
}
async function watermarkedPhotoBlob(source) {
  const { img, url } = await loadExportImage(source);
  try {
    const scale = Math.min(1, 2048 / Math.max(img.width, img.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(img.width * scale));
    canvas.height = Math.max(1, Math.round(img.height * scale));
    const ctx = canvas.getContext('2d');
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    // Marca discreta no canto inferior direito da cópia exportada.
    const fontSize = Math.max(18, Math.min(42, Math.round(canvas.width * 0.03)));
    ctx.font = `800 ${fontSize}px system-ui, -apple-system, "Segoe UI", sans-serif`;
    const label = '📣 ChamaAí';
    const padX = Math.round(fontSize * 0.55);
    const boxW = Math.ceil(ctx.measureText(label).width) + padX * 2;
    const boxH = Math.round(fontSize * 1.55);
    const margin = Math.max(12, Math.round(fontSize * 0.55));
    const x = canvas.width - boxW - margin;
    const y = canvas.height - boxH - margin;
    ctx.save();
    ctx.globalAlpha = 0.82;
    ctx.fillStyle = 'rgba(3, 25, 32, 0.48)';
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(x, y, boxW, boxH, boxH / 2);
    else ctx.rect(x, y, boxW, boxH);
    ctx.fill();
    ctx.globalAlpha = 0.94;
    ctx.fillStyle = '#ffffff';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, x + padX, y + boxH / 2 + 1);
    ctx.restore();
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.92));
    if (!blob) throw new Error('imagem');
    return blob;
  } finally {
    if (typeof source !== 'string') URL.revokeObjectURL(url);
  }
}
function photoExportFilename() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `chamaai-foto-${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-` +
    `${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}.jpg`;
}
function downloadPhotoBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}
async function exportPhoto(source, mode, caption = '') {
  if (photoExportBusy) return;
  if (!source) { toast('Nenhuma foto pra salvar agora. 📷'); return; }
  photoExportBusy = true;
  try {
    const blob = await watermarkedPhotoBlob(source);
    const filename = photoExportFilename();
    if (mode === 'share') {
      let file = null;
      try { file = new File([blob], filename, { type: 'image/jpeg' }); } catch { /* sem File, salva */ }
      let canShareFile = false;
      try {
        canShareFile = !!(file && navigator.share &&
          (!navigator.canShare || navigator.canShare({ files: [file] })));
      } catch { canShareFile = false; }
      if (canShareFile) {
        const text = `${caption ? caption.trim().slice(0, 200) + '\n' : ''}` +
          `Foto feita no ChamaAí 📣 ${CHAMAAI_SHARE_URL}`;
        photoShareOpen = true;
        try {
          await navigator.share({ files: [file], title: 'ChamaAí 📣', text });
        } finally { photoShareOpen = false; }
        toast('Foto pronta pra postar onde você quiser! 📲📣');
        return;
      }
      downloadPhotoBlob(blob, filename);
      toast('Salvei a foto no aparelho 💾 Abra o Instagram, TikTok ou outra rede e escolha ela pra postar. 📲');
      return;
    }
    downloadPhotoBlob(blob, filename);
    toast('Foto salva no aparelho 💾 (Downloads/galeria, com a marquinha discreta do ChamaAí 📣)');
  } catch (ex) {
    if (ex && ex.name === 'AbortError') return; // pessoa fechou o menu, sem bronca
    toast('Não consegui preparar essa foto pra salvar/compartilhar. Tenta de novo. 📷');
  } finally {
    photoExportBusy = false;
  }
}

// ---------- Câmera pra tirar foto 📷 (pedido do wilton, 2026-12-10) ----------
// Onde a pessoa escolhe foto (perfil, capa, fotos/status e grupo) tem
// dois botões: 📷 Tirar foto (câmera do aparelho, prévia ao vivo via
// getUserMedia, virar frontal/traseira, tirar/usar/refazer) e
// 🖼️ Galeria (input de arquivo de sempre). Sem permissão ou sem
// câmera: aviso claro no modal e botão pra voltar pra galeria.
// O stream é SEMPRE encerrado ao usar/cancelar/fechar/trocar de app,
// pra não segurar a câmera do aparelho (lição da videochamada).
const CAMERA_TITLES = {
  avatar: '📷 Foto do perfil',
  cover: '📷 Foto da capa',
  post: '📷 Foto pro álbum',
  group: '📷 Foto do grupo',
};
const cameraState = {
  target: null,        // 'avatar' | 'cover' | 'post' | 'group'
  galleryInput: null,  // input da galeria daquele lugar (fallback)
  stream: null,
  facing: 'user',      // 'user' frontal | 'environment' traseira
  shotBlob: null,
  shotUrl: '',
  seq: 0,              // invalida getUserMedia de abertura já fechada
  mode: 'starting',    // 'starting' | 'live' | 'shot' | 'error'
  effect: 'none',      // efeito ao vivo da câmera do álbum (PHOTO_EFFECTS)
  effectRaf: 0,        // requestAnimationFrame da camada do efeito
  effectStarted: 0,    // início da animação do efeito (fase do desenho)
};
// Efeitos na câmera do álbum 📷✨ (pedido do wilton, 2026-12-10):
// carrossel de efeitos sobre a prévia ao vivo — os mesmos efeitos de
// foto do editor (PHOTO_EFFECTS, por nível/missão; dono/Ana/Jó tudo
// liberado) — e a foto tirada já sai com o efeito gravado. Sem efeito
// também. Só na câmera do álbum (target 'post'); perfil/capa/grupo
// seguem sem efeito. A camada é o mesmo desenho da publicação
// (drawPhotoEffect), animado por fase; a base (retrô/P&B/neon…) vai
// como filtro CSS no vídeo e no canvas da foto.
function cameraEffectsUnlocked() {
  return !!(state.me && (state.me.photoEffectsUnlocked || state.me.fullAccessUnlocked));
}
function renderCameraEffects() {
  const box = $('camera-effects');
  if (!box) return;
  const show = cameraState.target === 'post'
    && cameraState.mode !== 'shot' && cameraState.mode !== 'error';
  box.classList.toggle('hidden', !show);
  if (cameraState.target === 'post') {
    // Bolinhas de efeito embaixo da câmera tela cheia (design do
    // wilton): círculo com o ícone, nome curtinho embaixo, cadeado
    // no cantinho do bloqueado (toque explica o nível) e anel no
    // escolhido. Rolagem lateral, escolher a dedo.
    const level = levelOf(state.me);
    const unlockedAll = cameraEffectsUnlocked();
    const ownedEffects = (state.me && state.me.ownedPhotoEffects) || [];
    const ball = (id, icon, label, locked, lockText, badge = '') =>
      `<button type="button" class="camera-effect-ball${cameraState.effect === id ? ' selected' : ''}${locked ? ' locked' : ''}" ` +
      `data-camera-effect="${id}" aria-pressed="${cameraState.effect === id}" ` +
      `aria-label="Efeito ${label}${locked ? `, bloqueado, ${lockText}` : ''}">` +
      `<span class="ball-icon">${icon}</span>` +
      (locked ? '<span class="ball-lock">🔒</span>' : '') +
      `<span class="ball-label">${label}${locked && lockText.startsWith('Premium') ? ' 👑' : ''}${locked && badge ? ` ${badge}` : ''}</span></button>`;
    box.innerHTML = ball('none', '🚫', 'Sem', false, '') + PHOTO_EFFECTS.filter((e) => !e.callLiveOnly).map((e) => {
      const win = (typeof seasonalPhotoEffectWindow === 'function') ? seasonalPhotoEffectWindow(e) : null;
      return ball(e.id, e.icon, e.short || e.label,
        !canUsePhotoEffect(level, e.id, unlockedAll, ownedEffects, hasFullAccess()),
        win ? `libera dia ${win.opensLabel} (grátis de ${win.seasonLabel})`
          : (e.faceFolder ? `${e.folderLabel} ${e.folderPrice} na Loja`
            : (e.premium ? `Premium ${e.price} na Loja` : `desbloqueia no nível ${e.minLevel || 1}`)),
        win ? win.shortLabel : '');
    }).join('');
    const sel = box.querySelector('.camera-effect-ball.selected');
    if (sel && sel.scrollIntoView) sel.scrollIntoView({ block: 'nearest', inline: 'center' });
  }
}
function drawCameraEffectOverlay(now) {
  const canvas = $('camera-effect-overlay');
  const stage = canvas && canvas.parentElement;
  if (!canvas || !stage) return;
  const w = stage.clientWidth, h = stage.clientHeight;
  if (!w || !h) return;
  const dpr = Math.min(cameraState.effect === 'coroa-flores' ? 1.25 : 2,
    window.devicePixelRatio || 1);
  const cw = Math.round(w * dpr), ch = Math.round(h * dpr);
  if (canvas.width !== cw || canvas.height !== ch) { canvas.width = cw; canvas.height = ch; }
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, cw, ch);
  if (cameraState.target !== 'post' || cameraState.effect === 'none'
      || cameraState.mode === 'shot' || cameraState.mode === 'error') return;
  const phase = (((now || performance.now()) - cameraState.effectStarted) / 2400) % 1;
  const video = $('camera-video');
  if (cameraState.effect === 'coroa-flores') {
    // Fundo todo de flores 🌸 (wilton, 2026-12-14): SÓ fundo +
    // pétalas, SEM arco. A pessoa é recortada no aparelho e fica
    // na frente; enquanto o recorte carrega, só as pétalas caem
    // sobre o vídeo (nunca cobre a pessoa com o fundo).
    loadFlowerEffect();
    maybeSegmentPerson(video);
    const mask = (livePersonMask && performance.now() - livePersonMask.at < 1800)
      ? livePersonMask.canvas : null;
    if (mask && video.videoWidth && drawFlowerBackgroundComposite(
      ctx, cw, ch, video, video.videoWidth, video.videoHeight, mask,
      { phase, mirrored: cameraState.facing === 'user', cover: true,
        filter: photoBaseFilter('normal', 'coroa-flores') })) return;
    drawPhotoEffect(ctx, cw, ch, 'coroa-flores', { phase });
    return;
  }
  let face = null;
  if (isFaceEffect(cameraState.effect)) {
    maybeDetectFace(video); // rosto no aparelho, ~9x/s
    face = currentFaceGeometry(video, cw, ch, cameraState.facing === 'user');
  }
  drawPhotoEffect(ctx, cw, ch, cameraState.effect,
    { phase, megaphoneImg: megaphoneStickerImg, face });
}
function stopCameraEffectLoop() {
  if (cameraState.effectRaf) cancelAnimationFrame(cameraState.effectRaf);
  cameraState.effectRaf = 0;
  const canvas = $('camera-effect-overlay');
  if (canvas && canvas.width) canvas.getContext('2d').clearRect(0, 0, canvas.width, canvas.height);
}
function startCameraEffectLoop() {
  stopCameraEffectLoop();
  if (cameraState.target !== 'post' || cameraState.effect === 'none'
      || cameraState.mode === 'shot' || cameraState.mode === 'error'
      || $('camera-modal').classList.contains('hidden')) return;
  cameraState.effectStarted = performance.now();
  const tick = (now) => {
    if ($('camera-modal').classList.contains('hidden')) { cameraState.effectRaf = 0; return; }
    drawCameraEffectOverlay(now);
    cameraState.effectRaf = requestAnimationFrame(tick);
  };
  cameraState.effectRaf = requestAnimationFrame(tick);
}
async function setCameraEffect(effectId) {
  if (cameraState.target !== 'post') return;
  if (!canUsePhotoEffect(levelOf(state.me), effectId, cameraEffectsUnlocked(),
    (state.me && state.me.ownedPhotoEffects) || [], hasFullAccess())) {
    const e = photoEffectById(effectId);
    if (e && e.seasonal) toast(seasonalPhotoEffectLockedNote(e));
    else if (e && e.faceFolder) toast(`👑 O efeito ${e.label} é da ${e.folderLabel} (${e.folderPrice} na 🛒 Loja, pasta completa). Na Loja: carrinho, Pix e recibo pro dono aprovar.`);
    else if (e && e.premium) toast(`👑 O efeito ${e.label} é Premium: ${e.price} na 🛒 Loja, por unidade. Na Loja: carrinho, Pix e recibo pro dono aprovar.`);
    else if (e) toast(`🔒 O efeito ${e.label} desbloqueia no nível ${e.minLevel} (${LEVEL_NAMES[e.minLevel]}). Faça missões pra subir! 🎯`);
    return;
  }
  cameraState.effect = photoEffectById(effectId) ? effectId : 'none';
  $('camera-hint').textContent = cameraState.effect === 'coroa-flores'
    ? '🌸 Fundo todo de flores atrás de você, com chuva de pétalas raras na frente. Enquadre e aperte no fogo 🔥.'
    : isFaceEffect(cameraState.effect)
      ? '✨ Efeito grudado no rosto: ele acompanha você, é só enquadrar e apertar no fogo 🔥.'
      : 'Escolha um efeito ✨, enquadre e aperte no fogo 🔥 pra tirar a foto.';
  renderCameraEffects();
  const video = $('camera-video');
  if (video) video.style.filter = cameraState.effect === 'none'
    ? '' : photoBaseFilter('normal', cameraState.effect);
  if (cameraState.effect === 'megafone') await loadMegaphoneSticker();
  if (cameraState.effect === 'flores' || cameraState.effect === 'anime') loadFlowerPetals();
  if (cameraState.effect === 'anime') loadSakuraBranch();
  if (cameraState.effect === 'borboleta') loadButterflies();
  if (cameraState.effect === 'coroa-flores') {
    loadFlowerEffect();
    loadPersonSegmenter().then((seg) => {
      if (!seg && cameraState.effect === 'coroa-flores') {
        toast('🌸 Não consegui carregar o recorte da pessoa neste aparelho agora. As pétalas caem, mas o fundo de flores pode não trocar.');
      }
      drawCameraEffectOverlay();
    });
  }
  startCameraEffectLoop();
  drawCameraEffectOverlay();
}
function cameraErrorText(err) {
  const name = (err && err.name) || '';
  if (name === 'NotAllowedError' || name === 'SecurityError') {
    return 'Permissão da câmera negada. 📷 Permita a câmera nas configurações do navegador/app, ou toque em 🖼️ Galeria pra escolher uma foto pronta.';
  }
  if (name === 'NotFoundError' || name === 'OverconstrainedError' || name === 'DevicesNotFoundError') {
    return 'Não achei câmera neste aparelho. 📷 Toque em 🖼️ Galeria pra escolher uma foto pronta.';
  }
  if (name === 'NotReadableError' || name === 'TrackStartError' || name === 'AbortError') {
    return 'A câmera está ocupada por outro app/chamada. 📷 Feche o outro app e tente de novo, ou toque em 🖼️ Galeria.';
  }
  return 'Não consegui abrir a câmera neste aparelho. 📷 Toque em 🖼️ Galeria pra escolher uma foto pronta.';
}
function stopCameraStream() {
  if (cameraState.stream) {
    cameraState.stream.getTracks().forEach((t) => { try { t.stop(); } catch { /* já parou */ } });
    cameraState.stream = null;
  }
  const video = $('camera-video');
  if (video) video.srcObject = null;
}
function setCameraUi(mode, errorText) {
  // mode: 'starting' | 'live' | 'shot' | 'error'
  cameraState.mode = mode;
  const video = $('camera-video');
  video.style.filter = (cameraState.target === 'post' && cameraState.effect !== 'none'
    && mode !== 'shot' && mode !== 'error')
    ? photoBaseFilter('normal', cameraState.effect) : '';
  const shot = $('camera-shot');
  const err = $('camera-error');
  video.classList.toggle('hidden', mode === 'shot' || mode === 'error');
  video.classList.toggle('camera-mirror', cameraState.facing === 'user');
  shot.classList.toggle('hidden', mode !== 'shot');
  $('btn-camera-snap').classList.toggle('hidden', mode === 'shot');
  $('btn-camera-snap').disabled = mode !== 'live';
  $('btn-camera-flip').classList.toggle('hidden', mode === 'shot');
  $('btn-camera-flip').disabled = mode !== 'live';
  $('btn-camera-use').classList.toggle('hidden', mode !== 'shot');
  $('btn-camera-retake').classList.toggle('hidden', mode !== 'shot');
  // Foto do álbum tirada: salvar no aparelho/compartilhar na hora,
  // com a marca discreta (divulgação). Perfil/capa/grupo não exportam.
  const canExportShot = mode === 'shot' && cameraState.target === 'post';
  $('btn-camera-save').classList.toggle('hidden', !canExportShot);
  $('btn-camera-share').classList.toggle('hidden', !canExportShot);
  $('btn-camera-gallery').classList.toggle('hidden', canExportShot);
  $('camera-modal').classList.toggle('camera-shot-mode', mode === 'shot');
  err.textContent = errorText || '';
  err.classList.toggle('hidden', mode !== 'error');
  $('camera-hint').textContent = mode === 'shot'
    ? (cameraState.target === 'post'
      ? 'Ficou boa? ✅ Usar foto, 💾 salvar no aparelho, 📲 compartilhar em outra rede, ou ↩️ Refazer.'
      : 'Ficou boa? Toque em ✅ Usar foto, ou ↩️ Refazer pra tirar outra.')
    : mode === 'error'
      ? 'Sem câmera por aqui — a galeria resolve. 🖼️'
      : cameraState.target === 'post'
        ? 'Escolha um efeito ✨, enquadre e aperte no fogo 🔥 pra tirar a foto.'
        : 'Enquadre e aperte no fogo 🔥 pra tirar a foto.';
  renderCameraEffects();
  if (mode === 'shot' || mode === 'error') stopCameraEffectLoop();
  else startCameraEffectLoop();
}
async function startCamera() {
  const seq = ++cameraState.seq;
  resetFaceTracker($('camera-video'));
  livePersonMask = null; // recorte é da câmera anterior, não reaproveita
  liveMaskAlpha = null;
  stopCameraStream();
  cameraState.shotBlob = null;
  if (cameraState.shotUrl) { URL.revokeObjectURL(cameraState.shotUrl); cameraState.shotUrl = ''; }
  setCameraUi('starting');
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    setCameraUi('error', 'Este navegador não abre a câmera por aqui. 📷 Toque em 🖼️ Galeria pra escolher uma foto pronta.');
    return;
  }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: {
        facingMode: { ideal: cameraState.facing },
        width: { ideal: 1280 },
        height: { ideal: 1280 },
      },
      audio: false,
    });
    if (seq !== cameraState.seq || $('camera-modal').classList.contains('hidden')) {
      stream.getTracks().forEach((t) => { try { t.stop(); } catch { /* já parou */ } });
      return;
    }
    cameraState.stream = stream;
    const video = $('camera-video');
    video.srcObject = stream;
    try { await video.play(); } catch { /* autoplay muted/playsinline costuma ir */ }
    setCameraUi('live');
  } catch (err) {
    if (seq !== cameraState.seq) return;
    setCameraUi('error', cameraErrorText(err));
  }
}
function openCamera(target, galleryInput) {
  if (!CAMERA_TITLES[target]) return;
  if (state.inCall) {
    toast('Termine a chamada pra usar a câmera pra foto. 📷');
    return;
  }
  cameraState.target = target;
  cameraState.galleryInput = galleryInput || null;
  cameraState.facing = 'user';
  cameraState.effect = 'none'; // cada abertura começa sem efeito
  if (target === 'post') loadMegaphoneSticker(); // pronto pro efeito 📣
  $('camera-title').textContent = CAMERA_TITLES[target];
  // Álbum: câmera tela cheia, selfie cobrindo o celular e bolinhas
  // de efeito embaixo (design do wilton, 2026-12-10).
  $('camera-modal').classList.toggle('camera-fullscreen', target === 'post');
  $('camera-modal').classList.remove('hidden');
  navPushSnapshot();
  startCamera();
}
function closeCamera() {
  const wasOpen = navVisible('camera-modal');
  cameraState.seq += 1;
  resetFaceTracker($('camera-video'));
  stopCameraEffectLoop();
  const video = $('camera-video');
  if (video) video.style.filter = '';
  stopCameraStream();
  cameraState.shotBlob = null;
  if (cameraState.shotUrl) { URL.revokeObjectURL(cameraState.shotUrl); cameraState.shotUrl = ''; }
  $('camera-modal').classList.add('hidden');
  $('camera-modal').classList.remove('camera-fullscreen');
  $('camera-modal').classList.remove('camera-shot-mode');
  if (wasOpen) navReplaceSnapshot();
}
// Apertei no fogo 🔥: flash na tela + tric + vibração, tudo junto
// no instante da foto (pedido do wilton, 2026-12-10). Reduced-motion:
// sem flash forte, vibração só no toque leve do vibratePattern.
function playCameraSnapFx() {
  const flash = $('camera-flash');
  if (flash && !reducedMotion()) {
    flash.classList.remove('flashing');
    void flash.offsetWidth; // reinicia a animação a cada foto
    flash.classList.add('flashing');
  }
  const btn = $('btn-camera-snap');
  if (btn && !reducedMotion()) {
    btn.classList.remove('snapped');
    void btn.offsetWidth;
    btn.classList.add('snapped');
  }
  sounds.cameraSnap();
  vibratePattern([45, 40, 70]);
}
async function snapCameraPhoto() {
  const video = $('camera-video');
  if (cameraState.snapping) return;
  if (!cameraState.stream || !video.videoWidth || !video.videoHeight) {
    toast('A câmera ainda está abrindo. Espera um pouquinho e tenta de novo. 📷');
    return;
  }
  cameraState.snapping = true;
  const snapSeq = cameraState.seq;
  playCameraSnapFx();
  const effect = cameraState.target === 'post' ? cameraState.effect : 'none';
  const phase = ((performance.now() - cameraState.effectStarted) / 2400) % 1;
  const mirrored = cameraState.facing === 'user';
  // Quadro cru do instante do clique (sem espelho): é dele que o
  // recorte da pessoa sai, mesmo se o modelo demorar um pouquinho.
  const raw = document.createElement('canvas');
  raw.width = video.videoWidth;
  raw.height = video.videoHeight;
  raw.getContext('2d').drawImage(video, 0, 0, raw.width, raw.height);
  const canvas = document.createElement('canvas');
  canvas.width = raw.width;
  canvas.height = raw.height;
  const ctx = canvas.getContext('2d');
  let composited = false;
  if (effect === 'flores' || effect === 'anime') await loadFlowerPetals();
  if (effect === 'anime') await loadSakuraBranch();
  if (effect === 'borboleta') await loadButterflies();
  if (effect === 'coroa-flores') {
    // Fundo todo de flores + pessoa na frente + pétalas, sem arco.
    const [, mask] = await Promise.all([
      loadFlowerEffect(), segmentPersonSource(raw, false)]);
    composited = !!mask && drawFlowerBackgroundComposite(
      ctx, canvas.width, canvas.height, raw, raw.width, raw.height, mask,
      { phase, mirrored, cover: false,
        filter: photoBaseFilter('normal', 'coroa-flores') });
    if (!composited) {
      toast('🌸 Não consegui recortar você nesta foto, então ela saiu com as pétalas e sem trocar o fundo — pra você não sumir. 📷');
    }
  }
  if (!composited) {
    // Efeito da câmera do álbum já gravado na foto: base (filtro) +
    // camada desenhada, igual à prévia ao vivo e à publicação.
    if (effect !== 'none') {
      try { ctx.filter = photoBaseFilter('normal', effect); } catch { /* sem filtro, segue */ }
    }
    if (mirrored) {
      // Prévia frontal é espelhada (igual espelho); a foto sai igual à prévia.
      ctx.translate(canvas.width, 0);
      ctx.scale(-1, 1);
    }
    ctx.drawImage(raw, 0, 0, canvas.width, canvas.height);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    try { ctx.filter = 'none'; } catch { /* ok */ }
    if (effect === 'anime') {
      try { posterizeCanvas(ctx, canvas.width, canvas.height); } catch { /* segue sem */ }
    }
    if (effect !== 'none') {
      const face = isFaceEffect(effect)
        ? currentFaceGeometry(video, canvas.width, canvas.height, mirrored)
        : null;
      drawPhotoEffect(ctx, canvas.width, canvas.height, effect,
        { phase, megaphoneImg: megaphoneStickerImg, face });
    }
  }
  if (snapSeq !== cameraState.seq
      || $('camera-modal').classList.contains('hidden')) {
    cameraState.snapping = false;
    return;
  }
  canvas.toBlob((blob) => {
    cameraState.snapping = false;
    if (!blob) { toast('Não consegui tirar a foto. Tenta de novo. 📷'); return; }
    cameraState.shotBlob = blob;
    if (cameraState.shotUrl) URL.revokeObjectURL(cameraState.shotUrl);
    cameraState.shotUrl = URL.createObjectURL(blob);
    $('camera-shot').src = cameraState.shotUrl;
    setCameraUi('shot');
  }, 'image/jpeg', 0.9);
}
function useCameraPhoto() {
  const blob = cameraState.shotBlob;
  const target = cameraState.target;
  const effect = target === 'post' ? cameraState.effect : 'none';
  if (!blob || !target) return;
  let file = blob;
  try { file = new File([blob], 'foto-camera.jpg', { type: 'image/jpeg' }); } catch { /* blob serve */ }
  closeCamera();
  if (target === 'avatar') applyAvatarFile(file);
  else if (target === 'cover') uploadCoverPhoto(file);
  else if (target === 'post') applyPostPhotoFile(file, effect);
  else if (target === 'group') applyGroupAvatarFile(file);
}
// Botões 📷 Tirar foto (estáticos e dinâmicos, ex.: capa) por delegação.
document.addEventListener('click', (ev) => {
  const btn = ev.target.closest('[data-camera-for]');
  if (!btn) return;
  const row = btn.closest('.row');
  const galleryInput = row ? row.querySelector('input[type="file"]') : null;
  openCamera(btn.dataset.cameraFor, galleryInput);
});
$('camera-effects').addEventListener('click', (ev) => {
  const btn = ev.target.closest('[data-camera-effect]');
  if (!btn) return;
  setCameraEffect(btn.dataset.cameraEffect);
});
$('btn-camera-snap').addEventListener('click', snapCameraPhoto);
$('btn-camera-use').addEventListener('click', useCameraPhoto);
$('btn-camera-save').addEventListener('click', () =>
  exportPhoto(cameraState.shotBlob, 'save'));
$('btn-camera-share').addEventListener('click', () => {
  const blob = cameraState.shotBlob;
  stopCameraStream(); // menu de compartilhar aberto não segura a câmera
  exportPhoto(blob, 'share');
});
$('btn-camera-retake').addEventListener('click', () => {
  cameraState.shotBlob = null;
  if (cameraState.shotUrl) { URL.revokeObjectURL(cameraState.shotUrl); cameraState.shotUrl = ''; }
  if (cameraState.stream) setCameraUi('live');
  else startCamera();
});
$('btn-camera-flip').addEventListener('click', () => {
  cameraState.facing = cameraState.facing === 'user' ? 'environment' : 'user';
  startCamera();
});
$('btn-camera-cancel').addEventListener('click', () =>
  navBackOr(closeCamera,
    (cur, prev) => cur.layers.includes('camera-modal') && !prev.layers.includes('camera-modal')));
$('btn-camera-gallery').addEventListener('click', () => {
  const input = cameraState.galleryInput;
  closeCamera();
  if (input) input.click();
  else toast('Toque em 🖼️ Galeria pra escolher a foto.');
});
$('camera-modal').addEventListener('click', (ev) => {
  if (ev.target === $('camera-modal')) {
    navBackOr(closeCamera,
      (cur, prev) => cur.layers.includes('camera-modal') && !prev.layers.includes('camera-modal'));
  }
});
document.addEventListener('keydown', (ev) => {
  if (ev.key === 'Escape' && !$('camera-modal').classList.contains('hidden')) {
    navBackOr(closeCamera,
      (cur, prev) => cur.layers.includes('camera-modal') && !prev.layers.includes('camera-modal'));
  }
});
// Trocar de app/minimizar solta a câmera na hora.
document.addEventListener('visibilitychange', () => {
  if (document.hidden && !photoShareOpen
      && !$('camera-modal').classList.contains('hidden')) closeCamera();
});
window.addEventListener('pagehide', () => {
  if (!$('camera-modal').classList.contains('hidden')) closeCamera();
});

// ---------- Missões diárias e nível ----------
// Fila de avisos: um toast de cada vez, sem um apagar o outro
// (ex.: boas-vindas + missão de entrar hoje logo no cadastro).
const toastQueue = [];
let toastQueueRunning = false;
function queueToast(text) {
  toastQueue.push(text);
  if (toastQueueRunning) return;
  toastQueueRunning = true;
  const next = () => {
    const t = toastQueue.shift();
    if (t === undefined) { toastQueueRunning = false; return; }
    toast(t);
    setTimeout(next, 3400);
  };
  next();
}
function missionNoticeToasts(notice) {
  if (!notice) return;
  if (notice.welcomeBonus) {
    queueToast(`🎁 Você ganhou ${notice.welcomeBonus.points} pontos de boas-vindas!`);
  }
  if (notice.inviteBonus) {
    queueToast(`🎁 Você entrou pelo convite${notice.inviteBonus.inviterNickname ? ` de ${notice.inviteBonus.inviterNickname}` : ''} e ganhou +${notice.inviteBonus.points} pontos extras!`);
  }
  if (notice.shopApproved) {
    queueToast(`✅ Pedido ${notice.shopApproved.code} aprovado! Seus itens da Loja foram liberados. 🛒`);
    sounds.wink();
  }
  if (notice.vipGranted) {
    queueToast('👑 Você ganhou a carta VIP do ChamaAí! Tudo liberado pra você: figurinhas, efeitos, fundos e o que for lançado.');
    sounds.wink();
    notifyIfBackground('ChamaAí 📣', '👑 Você ganhou a carta VIP! Tudo liberado pra você.',
      { tag: 'chamaai-vip', data: { kind: 'mission' } });
  }
  if (notice.vipRemoved) {
    queueToast('Sua carta VIP foi encerrada. Item comprado ou abençoado continua seu. 📣');
  }
  if (notice.ownerReset) {
    queueToast('Seu VIP e suas bênçãos foram encerrados. Item que você comprou continua seu. 📣');
  }
  if (notice.ownerBlessing) {
    const items = Array.isArray(notice.ownerBlessing.items) ? notice.ownerBlessing.items : [];
    queueToast(`🙏 Você foi abençoado no ChamaAí! Liberado pra você: ${items.join(', ') || 'item novo'}.`);
    sounds.wink();
    notifyIfBackground('ChamaAí 📣', `🙏 Você ganhou: ${items.join(', ') || 'item novo'}!`,
      { tag: 'chamaai-bencao', data: { kind: 'mission' } });
  }
  if (notice.postActivity) {
    const a = notice.postActivity;
    const onde = a.where === 'status' ? 'seu status' : 'sua postagem';
    const msg = a.kind === 'like'
      ? `❤️ ${a.nickname || 'Alguém'} curtiu ${onde}!`
      : `💬 ${a.nickname || 'Alguém'} comentou em ${onde}: “${a.text || ''}”`;
    queueToast(msg);
    sounds.wink();
    notifyIfBackground('ChamaAí 📣', msg, { tag: 'chamaai-post', data: { kind: 'mission' } });
  }
  if (notice.bellPost) {
    const b = notice.bellPost;
    const quem = b.nickname || 'Alguém';
    const msg = b.kind === 'photo' ? `🔔 ${quem} postou uma foto! 📷`
      : b.kind === 'video' ? `🔔 ${quem} postou um vídeo! 🎬`
      : b.kind === 'poll' ? `🔔 ${quem} postou uma enquete! 📊`
      : b.kind === 'phrase' ? `🔔 ${quem} postou um status! ⏳`
      : b.kind === 'live' ? `🔔 ${quem} entrou ao vivo! 🔴`
      : `🔔 ${quem} fez uma postagem! 📣`;
    queueToast(msg);
    sounds.wink();
    if (navigator.vibrate) navigator.vibrate(80);
    notifyIfBackground('ChamaAí 📣', msg,
      { tag: 'chamaai-sino-' + (b.userId || ''), data: { kind: 'bell-post', userId: b.userId } });
    showFlameAlert(msg, { kind: 'bell-post', userId: b.userId });
  }
  if (notice.shopRejected) {
    queueToast(`🧾 Pedido ${notice.shopRejected.code} recusado. Confira o recibo e envie de novo na Loja.`);
  }
  if (notice.inviteReward) {
    const r = notice.inviteReward;
    queueToast(`🎁 ${r.nickname || 'Alguém'} entrou pelo seu convite! +${r.points} pontos`);
    if (r.milestone) queueToast(`🎉 Marco de divulgação: pasta ${r.milestone.label} liberada com ${r.milestone.count} convidados!`);
    if (r.frameMilestone) queueToast(`🏷️ Barra do nome ${r.frameMilestone.label} liberada com ${r.frameMilestone.count} convidados! Escolha no Perfil.`);
    if (r.influencerBorder) queueToast(`👑✨ Borda influencer Nv ${r.influencerBorder.level} ${r.influencerBorder.name} liberada com ${r.influencerBorder.invites} convidados! Coroa em relevo brilhando na sua foto!`);
    sounds.wink();
    notifyIfBackground('ChamaAí 📣', `🎁 ${r.nickname || 'Alguém'} entrou pelo seu convite! +${r.points} pontos`,
      { tag: 'chamaai-convite', data: { kind: 'mission' } });
  }
  if (notice.followerReward) {
    const r = notice.followerReward;
    queueToast(`👥 ${r.nickname || 'Alguém'} começou a te seguir! +${r.points} pontos de seguidor (${r.followersCount} ${r.followersCount === 1 ? 'seguidor' : 'seguidores'})`);
    if (r.frameMilestone) queueToast(`🖼️ Moldura ${r.frameMilestone.label} liberada com ${r.frameMilestone.followers} seguidores! Escolha no Perfil.`);
    sounds.wink();
    notifyIfBackground('ChamaAí 📣', `👥 ${r.nickname || 'Alguém'} começou a te seguir!`,
      { tag: 'chamaai-seguidor', data: { kind: 'mission' } });
  }
  if (notice.completedMission) {
    const m = notice.completedMission;
    queueToast(`🎯 Missão completa: ${m.icon} ${m.title} (+${m.points} pontos)`);
    if (m.rewardGranted) queueToast(`🏅 Recompensa única sua: ${m.rewardGranted.icon} ${m.rewardGranted.label} + ${m.rewardGranted.flames} chamas! Fica na sua coleção em Missões.`);
    else if (m.rewardAlreadyEarned) queueToast(`🏅 Prêmio único já seu — repetida rendeu os pontos + metade do bônus: +${m.rewardRepeatFlames || 0} chamas.`);
    notifyIfBackground('ChamaAí 📣', `🎯 Missão completa: ${m.icon} ${m.title} (+${m.points} pontos)`,
      { tag: 'chamaai-missao', data: { kind: 'mission' } });
  }
  if (notice.primaveraUnlocked) {
    queueToast('🌸🦋 Pacote Primavera liberado! Borda, barra do nome, fundo, tema de mídia e efeitos Flores, Fundo de flores e Borboletas são seus pra sempre!');
    sounds.wink();
    notifyIfBackground('ChamaAí 📣', '🌸🦋 Pacote Primavera liberado pra sempre!', { tag: 'chamaai-primavera', data: { kind: 'mission' } });
  }
  if (notice.animalUnlocked) {
    const a = notice.animalUnlocked;
    queueToast(`🐾 Efeito de animal liberado: ${a.icon} ${a.label}! Use na videochamada 🎥`);
    sounds.wink();
    notifyIfBackground('ChamaAí 📣', `🐾 Efeito ${a.icon} ${a.label} liberado na videochamada!`,
      { tag: 'chamaai-animal', data: { kind: 'mission' } });
  }
  if (notice.leveledUp) {
    queueToast(`🎉 Você subiu para o nível ${notice.leveledUp.name}!`);
    sounds.wink();
    notifyIfBackground('ChamaAí 📣', `🎉 Você subiu para o nível ${notice.leveledUp.name}!`,
      { tag: 'chamaai-nivel', data: { kind: 'mission' } });
  }
}
async function loadMissions() {
  if (!state.me) return;
  try {
    const data = await api('/api/missions');
    state.missions = data;
    // Mantém meu nível/pontos (e a borda) em dia em toda a tela.
    state.me.points = data.points;
    state.me.level = data.level;
    state.me.levelName = data.levelName;
    state.me.border = data.border;
    state.me.chosenBorder = data.chosenBorder;
    if (data.stateBorder !== undefined) state.me.stateBorder = data.stateBorder;
    if (data.chosenStateBorder !== undefined) state.me.chosenStateBorder = data.chosenStateBorder;
    if (data.influencerBorder !== undefined) state.me.influencerBorder = data.influencerBorder;
    if (data.chosenInfluencerBorder !== undefined) state.me.chosenInfluencerBorder = data.chosenInfluencerBorder;
    if (data.influencerBorderUnlocked !== undefined) state.me.influencerBorderUnlocked = data.influencerBorderUnlocked;
    if (data.premiumBorder !== undefined) state.me.premiumBorder = data.premiumBorder;
    if (data.chosenPremiumBorder !== undefined) state.me.chosenPremiumBorder = data.chosenPremiumBorder;
    if (Array.isArray(data.ownedBorders)) state.me.ownedBorders = data.ownedBorders;
    if (Array.isArray(data.ownedStateBorders)) state.me.ownedStateBorders = data.ownedStateBorders;
    state.me.photoEffectsUnlocked = !!data.photoEffectsUnlocked;
    if (Array.isArray(data.ownedPhotoEffects)) state.me.ownedPhotoEffects = data.ownedPhotoEffects;
    if (data.background) state.me.background = data.background;
    if (Array.isArray(data.ownedBackgrounds)) state.me.ownedBackgrounds = data.ownedBackgrounds;
    state.me.backgroundsUnlocked = !!data.backgroundsUnlocked;
    state.me.fullAccessUnlocked = !!data.fullAccessUnlocked;
    if (Array.isArray(data.ownedPremiumEmojis)) state.me.ownedPremiumEmojis = data.ownedPremiumEmojis;
    if (Array.isArray(data.ownedWinks)) state.me.ownedWinks = data.ownedWinks;
    state.me.winksUnlocked = !!data.winksUnlocked;
    if (Array.isArray(data.ownedStickerKits)) state.me.ownedStickerKits = data.ownedStickerKits;
    if (Array.isArray(data.ownedSignos)) state.me.ownedSignos = data.ownedSignos;
    state.me.premiumStickersUnlocked = !!data.premiumStickersUnlocked;
    if (data.musicTheme) state.me.musicTheme = data.musicTheme;
    if (Array.isArray(data.ownedMusicThemes)) state.me.ownedMusicThemes = data.ownedMusicThemes;
    if (Array.isArray(data.musicThemeMissions)) state.me.musicThemeMissions = data.musicThemeMissions;
    state.me.musicThemesUnlocked = !!data.musicThemesUnlocked;
    if (data.ringtone) state.me.ringtone = data.ringtone;
    if (Array.isArray(data.ownedRingtones)) state.me.ownedRingtones = data.ownedRingtones;
    state.me.ringtonesUnlocked = !!data.ringtonesUnlocked;
    if (data.cardFrame) state.me.cardFrame = data.cardFrame;
    if (Array.isArray(data.ownedCardFrames)) state.me.ownedCardFrames = data.ownedCardFrames;
    if (Array.isArray(data.unlockedCardFrames)) state.me.unlockedCardFrames = data.unlockedCardFrames;
    state.me.cardFramesUnlocked = !!data.cardFramesUnlocked;
    if (typeof data.followersCount === 'number') state.me.followersCount = data.followersCount;
    if (typeof data.followingCount === 'number') state.me.followingCount = data.followingCount;
    if (data.nameBar) state.me.nameBar = data.nameBar;
    if (Array.isArray(data.ownedNameBars)) state.me.ownedNameBars = data.ownedNameBars;
    if (Array.isArray(data.unlockedNameBars)) state.me.unlockedNameBars = data.unlockedNameBars;
    state.me.nameBarsUnlocked = !!data.nameBarsUnlocked;
    state.me.premiumEmojisUnlocked = !!data.premiumEmojisUnlocked;
    if (data.invite) state.me.invite = data.invite;
    if (Array.isArray(data.animalEffects)) state.me.animalEffects = data.animalEffects;
    if (data.primaveraMission) state.me.primaveraMission = data.primaveraMission;
    renderInviteBox();
    renderPhotoEffects();
    renderMe();
    renderBorderPicker();
    renderDmStickers(); // pasta comprada/liberada entra na lista do 😀
    renderMusicThemePicker();
  renderRingtonePicker();
    renderShop();
    paintAvatar($('level-avatar'), state.me);
    $('level-title').innerHTML = `🎯 Nível ${data.level} — ${esc(data.levelName)}`;
    $('level-points').textContent = `${data.points} pontos no total`;
    if (data.nextLevel) {
      const prevPoints = LEVEL_POINTS[data.level - 1] || 0;
      const span = data.nextLevel.points - prevPoints;
      const pct = span > 0 ? Math.min(100, Math.round(((data.points - prevPoints) / span) * 100)) : 100;
      $('level-bar-fill').style.width = pct + '%';
      $('level-next').textContent =
        `Faltam ${data.pointsToNext} pontos para o nível ${data.nextLevel.level} ${data.nextLevel.name}.`;
    } else {
      $('level-bar-fill').style.width = '100%';
      $('level-next').textContent = '👑 Nível máximo! Você é Lenda do ChamaAí.';
    }
    $('missions-list').innerHTML = data.missions.map((m) => `
      <li class="mission${m.done ? ' done' : ''}">
        <span class="mission-icon">${m.done ? '✅' : m.icon}</span>
        <span class="mission-info">
          <span class="mission-title">${esc(m.title)}</span>
          <span class="mission-progress">${m.minLevel ? `Nv ${m.minLevel} · ` : ''}${m.done ? 'Concluída!' : `${m.progress}/${m.goal}`}</span>
          ${m.reward ? `<span class="mission-reward">${m.reward.claimed ? `🏅 Recompensa já sua: ${m.reward.icon} ${esc(m.reward.label)} · repetida: pontos + ${m.reward.repeatFlames || 0} chamas (metade do bônus)` : `🎁 Recompensa única: ${m.reward.icon} ${esc(m.reward.label)} + ${m.reward.flames} chamas (uma vez só)`}</span>` : ''}
        </span>
        <span class="mission-points">+${m.points} pts</span>
      </li>`).join('');
    $('missions-total').textContent =
      `6 missões pra todo mundo, uma de cada nível: hoje ${data.pointsToday} de ${data.maxPointsToday} pontos. Amanhã entram 6 novas, sem repetir as de hoje. 🔄🎯`;
    const rewardsBox = $('mission-rewards-list');
    if (rewardsBox) {
      const rewards = data.missionRewards || { claimed: [], count: 0, total: 48 };
      rewardsBox.innerHTML = rewards.claimed.length
        ? rewards.claimed.map((r) => `<span class="mission-reward-chip" title="${esc(r.missionTitle)} · Nv ${r.minLevel}">${r.icon} ${esc(r.label)}</span>`).join('')
        : '<span class="muted">Nenhuma ainda — complete uma missão de hoje e a recompensa única dela entra aqui pra sempre. 🏅</span>';
      const rewardsTotal = $('mission-rewards-total');
      if (rewardsTotal) rewardsTotal.textContent = `🏅 ${rewards.count} de ${rewards.total} recompensas únicas`;
    }
    // Efeitos de animal 🐾: missão própria de cada bicho, progresso
    // vitalício e desbloqueio permanente pra videochamada.
    const animalList = $('animal-missions-list');
    if (animalList) {
      animalList.innerHTML = (data.animalEffects || []).map((a) => `
        <li class="mission${a.unlocked ? ' done' : ''}">
          <span class="mission-icon">${a.unlocked ? '✅' : a.icon}</span>
          <span class="mission-info">
            <span class="mission-title">${a.icon} ${esc(a.label)} — ${esc(a.mission)}</span>
            <span class="mission-progress">${a.unlocked ? 'Liberado pra sempre! 🎥' : `${a.progress}/${a.goal}`}</span>
          </span>
          <span class="mission-points">${a.unlocked ? '🎥' : '🔒'}</span>
        </li>`).join('');
    }
    const primaveraList = $('primavera-mission-list');
    if (primaveraList && data.primaveraMission) {
      const m = data.primaveraMission;
      primaveraList.innerHTML = `<li class="mission${m.unlocked ? ' done' : ''}">
        <span class="mission-icon">${m.unlocked ? '✅' : '🌸'}</span>
        <span class="mission-info">
          <span class="mission-title">🌸🦋 Pacote Primavera — ${esc(m.mission)}</span>
          <span class="mission-progress">${m.unlocked ? 'Liberado pra sempre! Borda + barra + fundo + tema de mídia + Flores, Fundo de flores e Borboletas 🌸' : `${m.progress}/${m.goal} · não vende, é só missão`}</span>
        </span>
        <span class="mission-points">${m.unlocked ? '🌸' : '🔒'}</span>
      </li>`;
    }
    const musicMissionList = $('music-theme-missions-list');
    if (musicMissionList) {
      musicMissionList.innerHTML = (data.musicThemeMissions || []).map((m) => `
        <li class="mission${m.unlocked ? ' done' : ''}">
          <span class="mission-icon">${m.unlocked ? '✅' : m.icon}</span>
          <span class="mission-info">
            <span class="mission-title">${m.icon} Tema ${esc(m.label)} — ${esc(m.mission)}</span>
            <span class="mission-progress">${m.unlocked ? 'Liberado pra sempre! 🎵' : `${m.progress}/${m.goal}`}</span>
          </span>
          <span class="mission-points">${m.unlocked ? '🎵' : '🔒'}</span>
        </li>`).join('');
    }
    renderCallEffects(); // cadeados/progresso das bolinhas em dia
    // Avisos guardados enquanto estava offline (missão/nível).
    for (const notice of data.pendingToasts || []) missionNoticeToasts(notice);
    if ((data.pendingToasts || []).length) loadContacts();
  } catch { /* missões são bônus: se falhar, o app segue normal */ }
}

// ---------- Navegação inferior + botão central de fogo 🔥 ----------
// Barra fixa no canto de baixo da tela (design aprovado pelo wilton):
// Contatos | Fotos | 🔥 Chamar | Missões | Músicas. O fogo abre o menu
// com Vídeo (roleta), Radar (pessoas perto) e Live (ao vivo).
document.querySelectorAll('#main-tabs .tab').forEach((tab) => {
  tab.addEventListener('click', () => switchTab(tab.dataset.tab));
});
function closeFireMenu() {
  $('fire-menu').classList.add('hidden');
  $('btn-fire').setAttribute('aria-expanded', 'false');
}
$('btn-fire').addEventListener('click', (e) => {
  e.stopPropagation();
  const menu = $('fire-menu');
  const opening = menu.classList.contains('hidden');
  if (!opening) {
    navBackOr(closeFireMenu,
      (cur, prev) => cur.layers.includes('fire-menu') && !prev.layers.includes('fire-menu'));
    return;
  }
  menu.classList.remove('hidden');
  $('btn-fire').setAttribute('aria-expanded', 'true');
  navPushSnapshot();
});
document.querySelectorAll('#fire-menu .fire-option').forEach((opt) => {
  opt.addEventListener('click', () => {
    closeFireMenu();
    if (opt.dataset.fire === 'video') switchTab('video');
    else if (opt.dataset.fire === 'radar') switchTab('radar');
    else if (opt.dataset.fire === 'live') switchTab('live');
  });
});
// Tocar fora do menu (ou apertar Esc) fecha o menu do fogo.
document.addEventListener('click', (e) => {
  if (!$('fire-menu').classList.contains('hidden') && !e.target.closest('#main-tabs')) {
    navBackOr(closeFireMenu,
      (cur, prev) => cur.layers.includes('fire-menu') && !prev.layers.includes('fire-menu'));
  }
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !$('fire-menu').classList.contains('hidden')) {
    navBackOr(closeFireMenu,
      (cur, prev) => cur.layers.includes('fire-menu') && !prev.layers.includes('fire-menu'));
  }
});
function switchTab(name, opts = {}) {
  // Base 👑 é só do dono: sem ser dono, nem a aba abre.
  if (name === 'base' && !(state.me && state.me.isOwner)) name = 'contacts';
  // Sair da aba Live encerra (quem transmite) ou sai (quem assiste):
  // câmera/microfone nunca ficam abertos escondidos em outra tela.
  if (name !== 'live' && state.live.current) {
    if (state.live.role === 'host') {
      api(`/api/lives/${state.live.current.id}`, { method: 'DELETE' }).catch(() => sendWs({ type: 'live:end' }));
    } else {
      sendWs({ type: 'live:leave' });
    }
    teardownLiveLocal();
  }
  closeFireMenu();
  // Perfil em tela toda (wilton, 2026-12-11): a barrinha de baixo
  // continua visível sobre o perfil; tocar numa aba sai do perfil
  // pra aquela aba. Na restauração do voltar, quem manda é o
  // histórico (ele reabre/fecha o perfil logo depois).
  if (!navRestoring && navVisible('contact-profile')) closeContactProfile();
  document.querySelectorAll('#main-tabs .tab').forEach((t) => t.classList.toggle('active', t.dataset.tab === name));
  // Vídeo e Radar moram no botão de fogo: ele acende quando estão abertos.
  $('btn-fire').classList.toggle('active', name === 'video' || name === 'radar' || name === 'live');
  // Loja mora no carrinho do topo: ele acende quando ela está aberta.
  $('btn-shop').classList.toggle('active', name === 'shop');
  const btnBase = $('btn-base');
  if (btnBase) btnBase.classList.toggle('active', name === 'base');
  for (const page of ['home', 'contacts', 'radar', 'video', 'live', 'conversation', 'photos', 'missions', 'music', 'shop', 'base']) {
    $('tab-' + page).classList.toggle('hidden', page !== name);
  }
  // Mensagem em tela toda (wilton, 2026-12-11): dentro da conversa
  // (DM ou grupo) some a marca do topo e o cartão do próprio perfil;
  // em cima fica no máximo a foto/nome de quem conversa, e só a
  // barrinha inferior do app continua. Sair pra outra aba ou voltar
  // pros contatos traz o topo de volta.
  document.body.classList.toggle('conversation-open', name === 'conversation');
  if (name === 'conversation') {
    requestAnimationFrame(() => {
      const box = $('dm-box');
      if (box) box.scrollTop = box.scrollHeight;
    });
  }
  // Saiu da conversa de texto: mensagem nova volta a contar como não lida.
  if (name !== 'conversation') { state.openConversation = null; state.openGroup = null; }
  if (name === 'radar' && state.me && state.me.radarOptIn) refreshRadar();
  if (name === 'photos' && state.me) loadMyPhotos();
  if (name === 'missions' && state.me) { loadMissions(); loadFlames(); }
  if (name === 'music' && state.me) {
    loadMusicLibrary().then(() => refreshMusicFolders(false)).catch(() => {});
  }
  if (name === 'shop') { renderShop(); loadShop(); }
  if (name === 'base') { loadOwnerProfiles(); loadOwnerBugAlerts(); }
  if (name === 'home' && state.me) loadFeed();
  if (name === 'live' && state.me) loadLives();
  // Cada aba vira uma entrada do histórico interno: o voltar do
  // aparelho retorna pra aba anterior (Base, Loja, conversa…).
  if (!navRestoring && state.me && navVisible('app')) {
    if (opts.navReplace) navReplaceSnapshot();
    else navPushSnapshot();
  }
}


// ---------- Página principal / feed público 🏠 (wilton, 2026-12-10) ----------
// Status no topo SÓ pra contato mútuo (como já era); embaixo, feed
// público de todo mundo: foto da galeria, texto, enquete e vídeo 🎬
// (até 3 minutos), com curtir ❤️ e comentar 💬. Foto pública
// continua nascendo na aba
// Fotos (galeria) e aparece aqui sozinha.
function feedStatusHtml(entry) {
  const u = entry.user;
  return `<button type="button" class="feed-status-item" data-feed-status="${esc(u.id)}"
    aria-label="Ver status de ${esc(u.nickname)}">
    <span class="avatar feed-status-avatar ${levelClass(u)}">${avatarHtml(u)}</span>
    <span class="feed-status-name">${esc(entry.mine ? 'Você' : u.nickname)}${vipBadgeHtml(u)}</span>
    ${(entry.likesCount || entry.commentsCount)
      ? `<span class="feed-status-counts">❤️ ${entry.likesCount || 0} · 💬 ${entry.commentsCount || 0}</span>` : ''}
  </button>`;
}
function feedPollHtml(item) {
  const total = item.totalVotes || 0;
  const options = (item.options || []).map((opt, i) => {
    const pct = total ? Math.round((opt.votes / total) * 100) : 0;
    const chosen = item.myVote === i;
    return `<button type="button" class="feed-poll-btn${chosen ? ' chosen' : ''}"
      data-feed-vote="${esc(item.id)}" data-option="${i}"
      aria-pressed="${chosen ? 'true' : 'false'}">
      <span class="feed-poll-bar" style="width:${pct}%"></span>
      <span class="feed-poll-label">${chosen ? '✅ ' : ''}${esc(opt.label)}</span>
      <span class="feed-poll-count">${opt.votes} · ${pct}%</span>
    </button>`;
  }).join('');
  return `<div class="feed-poll">${options}
    <p class="muted">${total} ${total === 1 ? 'voto' : 'votos'} · toque numa opção pra votar</p></div>`;
}

// Final de vídeo 🔥 (wilton, 2026-12-14): TODO vídeo postado no app
// termina na tela escura aprovada (chama + ChamaAí + obrigado por
// assistir). Os botões são de verdade, cada um na sua função:
// 👍 Curta curte o vídeo, INSCREVA-SE segue o autor (inscrição no
// perfil dele) e 🔔 Ative o sininho liga o aviso de postagens dele.
function videoEndScreenHtml(author, opts = {}) {
  const u = author || {};
  const mine = !!opts.mine || (state.me && u.id === state.me.id);
  const following = !!u.isFollowing;
  const bell = !!u.bellOn;
  return `<div class="video-end-screen hidden" role="dialog" aria-label="Final do vídeo ChamaAí">
    <img loading="lazy" decoding="async" class="video-end-art" src="${esc(assetUrl('final-video-chamaai.webp'))}" alt="ChamaAí — obrigado por assistir">
    <button type="button" class="video-end-close" data-video-end-close aria-label="Fechar final do vídeo">✕</button>
    <div class="video-end-body">
      <button type="button" class="video-end-author" data-video-end-profile="${esc(u.id || '')}">
        <span class="avatar mini ${levelClass(u)}">${avatarHtml(u)}</span>
        <span>${nameHtml(u)}<small>${mine ? 'Seu vídeo' : 'Toque pra ver o perfil'}</small></span>
      </button>
      <div class="video-end-actions">
        <button type="button" class="video-end-btn video-end-like${opts.liked ? ' is-on' : ''}"
          data-video-end-like="${esc(opts.itemKey || '')}" data-video-end-context="${esc(opts.context || 'feed')}"
          data-liked="${opts.liked ? '1' : '0'}" aria-pressed="${opts.liked ? 'true' : 'false'}"
          aria-label="Curtir este vídeo"><span>${opts.liked ? '❤️' : '👍'}</span><small>CURTA · ${opts.likesCount || 0}</small></button>
        ${mine
          ? `<button type="button" class="video-end-subscribe" data-video-end-profile="${esc(u.id || '')}">👤 MEU PERFIL</button>`
          : `<button type="button" class="video-end-subscribe${following ? ' is-on' : ''}" data-follow="${esc(u.id || '')}"
              data-following="${following ? '1' : '0'}" title="${FOLLOW_TITLE}"
              aria-label="${following ? 'Inscrito neste perfil; toque para cancelar a inscrição' : 'Inscrever-se neste perfil'}">${following ? '✓ INSCRITO' : '▶ INSCREVA-SE'}</button>
             <button type="button" class="video-end-btn video-end-bell bell-btn${bell ? ' is-on' : ''}" data-bell="${esc(u.id || '')}"
              data-bell-on="${bell ? '1' : '0'}" aria-pressed="${bell ? 'true' : 'false'}" title="${BELL_TITLE}"
              aria-label="${bell ? 'Sininho ligado; toque para desligar' : 'Ativar o sininho de postagens'}"><span>🔔</span><small>${bell ? 'SININHO LIGADO' : 'ATIVE O SININHO'}</small></button>`}
      </div>
      <button type="button" class="video-end-replay" data-video-end-replay>↻ Assistir de novo</button>
    </div>
  </div>`;
}
function syncFollowBellButtons(userId, following, bellOn) {
  if (!userId) return;
  if (state.feed && Array.isArray(state.feed.items)) {
    for (const item of state.feed.items) {
      if (item.author && item.author.id === userId) {
        if (typeof following === 'boolean') item.author.isFollowing = following;
        if (typeof bellOn === 'boolean') item.author.bellOn = bellOn;
      }
    }
  }
  if (state.photosViewer && state.photosViewer.user && state.photosViewer.user.id === userId) {
    if (typeof following === 'boolean') state.photosViewer.user.isFollowing = following;
    if (typeof bellOn === 'boolean') state.photosViewer.user.bellOn = bellOn;
  }
  if (state.contactProfile && state.contactProfile.user.id === userId) {
    if (typeof following === 'boolean') state.contactProfile.user.isFollowing = following;
    if (typeof bellOn === 'boolean') state.contactProfile.user.bellOn = bellOn;
  }
  document.querySelectorAll(`[data-follow="${CSS.escape(userId)}"]`).forEach((btn) => {
    if (typeof following !== 'boolean') return;
    btn.dataset.following = following ? '1' : '0';
    if (btn.classList.contains('video-end-subscribe')) {
      btn.classList.toggle('is-on', following);
      btn.textContent = following ? '✓ INSCRITO' : '▶ INSCREVA-SE';
      btn.setAttribute('aria-label', following
        ? 'Inscrito neste perfil; toque para cancelar a inscrição' : 'Inscrever-se neste perfil');
    } else {
      btn.classList.toggle('primary', !following);
      btn.textContent = following ? '🔥 Seguindo' : '🔥 Seguir';
      btn.setAttribute('aria-label', following ? 'Seguindo' : 'Seguir');
    }
  });
  document.querySelectorAll(`[data-bell="${CSS.escape(userId)}"]`).forEach((btn) => {
    if (typeof bellOn !== 'boolean') return;
    btn.dataset.bellOn = bellOn ? '1' : '0';
    btn.classList.toggle('is-on', bellOn);
    btn.setAttribute('aria-pressed', bellOn ? 'true' : 'false');
    if (btn.classList.contains('video-end-bell')) {
      btn.innerHTML = `<span>🔔</span><small>${bellOn ? 'SININHO LIGADO' : 'ATIVE O SININHO'}</small>`;
      btn.setAttribute('aria-label', bellOn
        ? 'Sininho ligado; toque para desligar' : 'Ativar o sininho de postagens');
    } else {
      btn.textContent = bellOn ? '🔔 Sino ligado' : '🔕 Sino';
      btn.setAttribute('aria-label', bellOn
        ? 'Sino ligado: avisos de postagem ativados' : 'Ligar sino de avisos de postagem');
    }
  });
}
document.addEventListener('ended', (e) => {
  const video = e.target;
  if (!video || !video.classList || !video.classList.contains('feed-video')) return;
  const wrap = video.closest('.video-end-wrap');
  const end = wrap && wrap.querySelector('.video-end-screen');
  if (end) end.classList.remove('hidden');
}, true);
document.addEventListener('play', (e) => {
  const video = e.target;
  if (!video || !video.classList || !video.classList.contains('feed-video')) return;
  const wrap = video.closest('.video-end-wrap');
  const end = wrap && wrap.querySelector('.video-end-screen');
  if (end) end.classList.add('hidden');
}, true);
document.addEventListener('click', async (e) => {
  const close = e.target.closest('[data-video-end-close]');
  const replay = e.target.closest('[data-video-end-replay]');
  const profile = e.target.closest('[data-video-end-profile]');
  const like = e.target.closest('[data-video-end-like]');
  if (close) {
    const end = close.closest('.video-end-screen');
    if (end) end.classList.add('hidden');
    return;
  }
  if (replay) {
    const wrap = replay.closest('.video-end-wrap');
    const video = wrap && wrap.querySelector('video.feed-video');
    const end = replay.closest('.video-end-screen');
    if (end) end.classList.add('hidden');
    if (video) { video.currentTime = 0; video.play().catch(() => {}); }
    return;
  }
  if (profile && profile.dataset.videoEndProfile) {
    if (profile.closest('#photos-viewer')) closePhotosViewer();
    openContactProfile(profile.dataset.videoEndProfile);
    return;
  }
  if (!like || like.disabled) return;
  const context = like.dataset.videoEndContext;
  like.disabled = true;
  try {
    if (context === 'viewer') {
      const v = state.photosViewer;
      if (!v) return;
      const p = v.photos[v.index];
      const key = viewerItemKey(p, v.mode);
      if (!key) return;
      const data = await api(`${viewerEndpoint(key)}${encodeURIComponent(key)}/like`,
        { method: 'POST', body: { liked: !p.likedByMe }, idempotent: true });
      applyViewerInteraction(data);
      like.dataset.liked = data.likedByMe ? '1' : '0';
      like.classList.toggle('is-on', !!data.likedByMe);
      like.setAttribute('aria-pressed', data.likedByMe ? 'true' : 'false');
      like.innerHTML = `<span>${data.likedByMe ? '❤️' : '👍'}</span><small>CURTA · ${data.likesCount || 0}</small>`;
      if (v.mode === 'status') loadFeed();
    } else {
      const itemKey = like.dataset.videoEndLike;
      const want = like.dataset.liked !== '1';
      const data = await api(`/api/feed/${encodeURIComponent(itemKey)}/like`,
        { method: 'POST', body: { liked: want }, idempotent: true });
      like.dataset.liked = data.likedByMe ? '1' : '0';
      like.classList.toggle('is-on', !!data.likedByMe);
      like.setAttribute('aria-pressed', data.likedByMe ? 'true' : 'false');
      like.innerHTML = `<span>${data.likedByMe ? '❤️' : '👍'}</span><small>CURTA · ${data.likesCount || 0}</small>`;
      const cardBtn = document.querySelector(`[data-feed-like="${CSS.escape(itemKey)}"]`);
      if (cardBtn) {
        cardBtn.dataset.feedLiked = data.likedByMe ? '1' : '0';
        cardBtn.classList.toggle('primary', !!data.likedByMe);
        cardBtn.setAttribute('aria-pressed', data.likedByMe ? 'true' : 'false');
        cardBtn.textContent = `${data.likedByMe ? '❤️' : '🤍'} ${data.likesCount || 0}`;
      }
      if (state.feed && Array.isArray(state.feed.items)) {
        const item = state.feed.items.find((x) => x.id === itemKey);
        if (item) { item.likedByMe = !!data.likedByMe; item.likesCount = data.likesCount || 0; }
      }
    }
  } catch (ex) { toast(`Não deu pra curtir agora: ${ex.message}`); }
  like.disabled = false;
});

function feedItemHtml(item) {
  const u = item.author || {};
  const media = item.kind === 'photo' && item.photo
    ? `<img loading="lazy" decoding="async" class="feed-photo" src="${esc(item.photo.image)}" alt="Foto de ${esc(u.nickname || '')}">
       ${item.photo.music ? `<span class="photo-music-badge">🎵 ${esc(item.photo.music.title)}${item.photo.music.artist ? ' — ' + esc(item.photo.music.artist) : ''}</span>` : ''}
       ${item.photo.caption ? `<p class="feed-text">${esc(item.photo.caption)}</p>` : ''}`
    : item.kind === 'video' && item.video
      ? `<button type="button" class="feed-video-load" data-feed-video-load="${esc(item.video.id)}">
           ▶️ Assistir vídeo${item.video.durationSeconds ? ` · ${videoFmtTime(item.video.durationSeconds)}` : ''}</button>
         <div class="video-end-wrap">
           <video class="feed-video hidden" controls playsinline preload="metadata"
             data-feed-video-el="${esc(item.video.id)}"></video>
           ${videoEndScreenHtml(u, { itemKey: item.id, liked: item.likedByMe,
             likesCount: item.likesCount, mine: item.mine, context: 'feed' })}
         </div>
         ${item.video.caption ? `<p class="feed-text">${esc(item.video.caption)}</p>` : ''}`
      : `<p class="feed-text">${esc(item.text || '')}</p>${item.kind === 'poll' ? feedPollHtml(item) : ''}`;
  const comments = (item.comments || []).map((c) => `
    <div class="feed-comment">
      <span class="avatar mini ${levelClass(c.author)}">${avatarHtml(c.author)}</span>
      <span class="feed-comment-body">${nameHtml(c.author)} ${esc(c.text)}
        <span class="muted">${esc(dmTime(c.createdAt))}</span>
        ${(c.mine || c.canDelete) ? `<button type="button" class="btn small danger" data-feed-del-comment="${esc(c.id)}">Apagar</button>` : ''}
      </span>
    </div>`).join('');
  return `<article class="feed-card" data-feed-item="${esc(item.id)}">
    <header class="feed-card-head">
      <button type="button" class="feed-author" data-feed-profile="${esc(u.id || '')}">
        <span class="avatar ${levelClass(u)}">${avatarHtml(u)}</span>
        <span class="feed-author-info">${nameHtml(u)}
          <span class="muted">Nv ${levelOf(u)} ${esc(levelNameOf(u))} · ${esc(dmTime(item.createdAt))}</span>
        </span>
      </button>
      ${item.mine && item.kind !== 'photo'
        ? `<button type="button" class="btn small danger" data-feed-del-post="${esc(item.id)}">Apagar</button>` : ''}
    </header>
    ${media}
    <div class="row feed-actions">
      <button type="button" class="btn small${item.likedByMe ? ' primary' : ''}"
        data-feed-like="${esc(item.id)}" data-feed-liked="${item.likedByMe ? '1' : '0'}"
        aria-pressed="${item.likedByMe ? 'true' : 'false'}">
        ${item.likedByMe ? '❤️' : '🤍'} ${item.likesCount || 0}</button>
      <span class="muted">💬 ${item.commentsCount || 0}</span>
    </div>
    <div class="feed-comments">${comments}</div>
    <form class="row feed-comment-form" data-feed-comment-form="${esc(item.id)}">
      <input type="text" maxlength="300" placeholder="Comentar…" autocomplete="off" aria-label="Comentar">
      <button class="btn small primary" type="submit">Enviar</button>
    </form>
  </article>`;
}
function renderFeed(data) {
  revokeVideoBlobUrls();
  const statusBox = $('feed-status');
  const itemsBox = $('feed-items');
  if (!statusBox || !itemsBox) return;
  statusBox.innerHTML = data.status && data.status.length
    ? data.status.map(feedStatusHtml).join('')
    : '<p class="muted">Nenhum status dos seus contatos agora. 🔒 Status é só pra contato mútuo.</p>';
  itemsBox.innerHTML = data.items && data.items.length
    ? data.items.map(feedItemHtml).join('')
    : '<p class="muted">Nada publicado ainda. Seja a primeira pessoa a chamar atenção! 📣</p>';
}
async function loadFeed() {
  try {
    const data = await api('/api/feed');
    state.feed = data;
    renderFeed(data);
  } catch (ex) { toast(ex.message); }
}
function setFeedType(type) {
  state.feedType = type === 'poll' ? 'poll' : 'text';
  document.querySelectorAll('[data-feed-type]').forEach((b) =>
    b.classList.toggle('primary', b.dataset.feedType === state.feedType));
  $('feed-poll-options').classList.toggle('hidden', state.feedType !== 'poll');
  $('feed-text').placeholder = state.feedType === 'poll'
    ? 'Pergunta da enquete… 📊' : 'Poste uma frase pra todo mundo… 📣';
}
document.querySelectorAll('[data-feed-type]').forEach((b) =>
  b.addEventListener('click', () => setFeedType(b.dataset.feedType)));
document.querySelector('[data-feed-photo]').addEventListener('click', () => switchTab('photos'));
document.querySelector('[data-feed-video]').addEventListener('click', () => {
  $('video-post-panel').classList.toggle('hidden');
});
$('btn-feed-refresh').addEventListener('click', loadFeed);
$('feed-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const err = $('feed-error');
  err.classList.add('hidden');
  const text = $('feed-text').value.trim();
  const options = state.feedType === 'poll'
    ? [...document.querySelectorAll('.feed-poll-option')].map((i) => i.value.trim()).filter(Boolean)
    : undefined;
  try {
    await api('/api/feed/posts', { method: 'POST', body: { type: state.feedType, text, options } });
    $('feed-text').value = '';
    document.querySelectorAll('.feed-poll-option').forEach((i) => { i.value = ''; });
    toast('Publicado na página principal! 📣');
    loadFeed();
  } catch (ex) {
    err.textContent = ex.message;
    err.classList.remove('hidden');
  }
});
$('tab-home').addEventListener('click', async (e) => {
  const statusBtn = e.target.closest('[data-feed-status]');
  if (statusBtn) { openPhotosViewer(statusBtn.dataset.feedStatus, 0, false, 'status'); return; }
  const profileBtn = e.target.closest('[data-feed-profile]');
  if (profileBtn && profileBtn.dataset.feedProfile) {
    openContactProfile(profileBtn.dataset.feedProfile); return;
  }
  const likeBtn = e.target.closest('[data-feed-like]');
  if (likeBtn) {
    // Estado desejado + repetir sozinho: servidor acordando não vira
    // erro nem desfaz a curtida (wilton, 2026-12-11).
    const want = likeBtn.dataset.feedLiked !== '1';
    likeBtn.disabled = true;
    try {
      const data = await api(`/api/feed/${encodeURIComponent(likeBtn.dataset.feedLike)}/like`,
        { method: 'POST', body: { liked: want }, idempotent: true });
      likeBtn.dataset.feedLiked = data.likedByMe ? '1' : '0';
      likeBtn.classList.toggle('primary', !!data.likedByMe);
      likeBtn.setAttribute('aria-pressed', data.likedByMe ? 'true' : 'false');
      likeBtn.textContent = `${data.likedByMe ? '❤️' : '🤍'} ${data.likesCount || 0}`;
      loadFeed();
    } catch (ex) {
      likeBtn.disabled = false;
      toast(`Não deu pra curtir agora: ${ex.message}`);
    }
    return;
  }
  const voteBtn = e.target.closest('[data-feed-vote]');
  if (voteBtn) {
    const postId = voteBtn.dataset.feedVote.replace(/^post:/, '');
    try {
      await api(`/api/feed/posts/${encodeURIComponent(postId)}/vote`,
        { method: 'POST', body: { optionIndex: Number(voteBtn.dataset.option) } });
      loadFeed();
    } catch (ex) { toast(ex.message); }
    return;
  }
  const videoLoad = e.target.closest('[data-feed-video-load]');
  if (videoLoad) {
    const videoId = videoLoad.dataset.feedVideoLoad;
    const videoEl = document.querySelector(`[data-feed-video-el="${videoId}"]`);
    videoLoad.disabled = true; videoLoad.textContent = 'Carregando vídeo… 🎬';
    try {
      await loadVideoInto(videoEl, videoId);
      videoLoad.classList.add('hidden');
      videoEl.classList.remove('hidden');
      await videoEl.play().catch(() => {});
    } catch (ex) {
      videoLoad.disabled = false;
      videoLoad.textContent = '▶️ Assistir vídeo';
      toast(ex.message);
    }
    return;
  }
  const delPost = e.target.closest('[data-feed-del-post]');
  if (delPost) {
    const rawId = delPost.dataset.feedDelPost;
    try {
      if (rawId.startsWith('video:')) {
        await api(`/api/videos/${encodeURIComponent(rawId.slice(6))}`, { method: 'DELETE' });
      } else {
        await api(`/api/feed/posts/${encodeURIComponent(rawId.replace(/^post:/, ''))}`, { method: 'DELETE' });
      }
      toast('Postagem apagada.');
      loadFeed();
    } catch (ex) { toast(ex.message); }
    return;
  }
  const delComment = e.target.closest('[data-feed-del-comment]');
  if (delComment) {
    try {
      await api(`/api/feed/comments/${encodeURIComponent(delComment.dataset.feedDelComment)}`, { method: 'DELETE' });
      loadFeed();
    } catch (ex) { toast(ex.message); }
  }
});
$('status-phrase-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const input = $('status-phrase-text');
  const text = input.value.trim();
  if (!text) { toast('Escreva a frase do status. ✍️'); return; }
  try {
    await api('/api/status/phrase', { method: 'POST', body: { text } });
    input.value = '';
    toast('Frase no seu status por 24h! ✍️ Só contatos veem.');
    loadFeed();
  } catch (ex) { toast(ex.message); }
});
$('tab-home').addEventListener('submit', async (e) => {
  const form = e.target.closest('[data-feed-comment-form]');
  if (!form) return;
  e.preventDefault();
  const input = form.querySelector('input');
  const text = input.value.trim();
  if (!text) return;
  try {
    await api(`/api/feed/${encodeURIComponent(form.dataset.feedCommentForm)}/comments`,
      { method: 'POST', body: { text } });
    input.value = '';
    loadFeed();
  } catch (ex) { toast(ex.message); }
});

// ---------- Vídeo postado 🎬 (wilton, 2026-12-11) ----------
// Gravar pela câmera ou escolher do aparelho e postar no feed
// público e/ou status de 24h, com curtir/comentar igual foto.
// Limites na tela: até 3 minutos (escolha do wilton; gravando aqui
// para sozinho em 3:00) e até 8 MB (teto técnico do servidor grátis).
const VIDEO_MAX_SECONDS = 180;
const VIDEO_MAX_BYTES = 8 * 1024 * 1024;
const VIDEO_MIME_OK = ['video/webm', 'video/mp4', 'video/quicktime', 'video/ogg', 'video/3gpp'];
const videoPost = { blob: null, url: '', duration: null, uploading: false };
function videoFmtTime(sec) {
  const s = Math.max(0, Math.floor(Number(sec) || 0));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
function videoFmtSize(bytes) {
  return `${((Number(bytes) || 0) / (1024 * 1024)).toFixed(1).replace('.', ',')} MB`;
}
function videoBaseMime(type) { return String(type || '').split(';')[0].trim().toLowerCase(); }
function videoPostError(text) {
  const err = $('video-post-error');
  err.textContent = text || '';
  err.classList.toggle('hidden', !text);
}
function clearVideoPost(hidePanel = false) {
  if (videoPost.url) URL.revokeObjectURL(videoPost.url);
  videoPost.blob = null; videoPost.url = ''; videoPost.duration = null;
  const preview = $('video-post-preview');
  preview.pause(); preview.removeAttribute('src'); preview.load();
  preview.classList.add('hidden');
  $('video-post-info').textContent = '';
  $('video-post-file').value = '';
  $('btn-video-post').disabled = true;
  videoPostError('');
  if (hidePanel) $('video-post-panel').classList.add('hidden');
}
function probeVideoDuration(url) {
  return new Promise((resolve) => {
    const v = document.createElement('video');
    let done = false;
    const finish = (d) => { if (!done) { done = true; resolve(Number.isFinite(d) && d > 0 ? d : null); } };
    v.preload = 'metadata';
    v.onloadedmetadata = () => {
      if (Number.isFinite(v.duration)) finish(v.duration);
      else {
        // WebM gravado às vezes vem com duração infinita nos metadados:
        // pular pro fim força o navegador a revelar a duração real.
        v.ondurationchange = () => { if (Number.isFinite(v.duration)) finish(v.duration); };
        try { v.currentTime = Number.MAX_SAFE_INTEGER; } catch { finish(null); }
        setTimeout(() => finish(null), 2500);
      }
    };
    v.onerror = () => finish(null);
    setTimeout(() => finish(null), 4000);
    v.src = url;
  });
}
async function setVideoPost(blob, knownDuration = null) {
  videoPostError('');
  const mime = videoBaseMime(blob && blob.type);
  if (!blob || !VIDEO_MIME_OK.includes(mime)) {
    videoPostError('Vídeo inválido. Grave pela câmera ou escolha um vídeo do aparelho. 🎬');
    return false;
  }
  if (blob.size > VIDEO_MAX_BYTES) {
    videoPostError(`Esse vídeo tem ${videoFmtSize(blob.size)}, acima dos 8 MB do limite técnico do servidor. Reduza a qualidade/tamanho ou grave outro (até 3 minutos). 🎬`);
    return false;
  }
  if (videoPost.url) URL.revokeObjectURL(videoPost.url);
  videoPost.blob = blob;
  videoPost.url = URL.createObjectURL(blob);
  videoPost.duration = knownDuration;
  if (videoPost.duration == null) videoPost.duration = await probeVideoDuration(videoPost.url);
  if (videoPost.duration != null && videoPost.duration > VIDEO_MAX_SECONDS + 0.5) {
    const dur = videoPost.duration;
    clearVideoPost();
    videoPostError(`Esse vídeo tem ${videoFmtTime(dur)} e o limite é 3 minutos. 🎬 Grave ou escolha um vídeo de até 3 minutos.`);
    return false;
  }
  const preview = $('video-post-preview');
  preview.src = videoPost.url;
  preview.classList.remove('hidden');
  $('video-post-info').textContent =
    `🎬 Pronto pra postar${videoPost.duration != null ? ` · ${videoFmtTime(videoPost.duration)}` : ''} · ${videoFmtSize(blob.size)} de 8 MB`;
  $('btn-video-post').disabled = false;
  $('video-post-panel').classList.remove('hidden');
  return true;
}
async function uploadVideoPost() {
  if (!videoPost.blob || videoPost.uploading) return;
  const inFeed = $('video-post-feed').checked;
  const isStatus = $('video-post-status').checked;
  if (!inFeed && !isStatus) {
    videoPostError('Escolha feed público, status de 24h, ou os dois.');
    return;
  }
  videoPost.uploading = true;
  const btn = $('btn-video-post');
  btn.disabled = true; btn.textContent = 'Postando vídeo… 🎬';
  videoPostError('');
  try {
    const q = new URLSearchParams({
      feed: inFeed ? '1' : '0', status: isStatus ? '1' : '0',
      caption: $('video-post-caption').value.trim().slice(0, 200),
    });
    if (videoPost.duration != null) q.set('duration', String(Math.round(videoPost.duration)));
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), 180000) : null;
    let res;
    try {
      res = await fetch('/api/videos?' + q.toString(), {
        method: 'POST', cache: 'no-store',
        signal: ctrl ? ctrl.signal : undefined,
        headers: {
          'Content-Type': videoBaseMime(videoPost.blob.type),
          ...(state.token ? { Authorization: 'Bearer ' + state.token } : {}),
        },
        body: videoPost.blob,
      });
    } finally { if (timer) clearTimeout(timer); }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Não consegui postar o vídeo. Tente de novo. 🎬');
    $('video-post-caption').value = '';
    clearVideoPost(true);
    toast(isStatus && inFeed ? 'Vídeo postado no feed e no status! 🎬'
      : isStatus ? 'Vídeo no seu status por 24h! 🎬 Só contatos veem.'
        : 'Vídeo publicado na página principal! 🎬');
    loadFeed();
  } catch (ex) {
    videoPostError(ex && ex.name === 'AbortError'
      ? 'A internet demorou demais pra subir o vídeo. Tente de novo. 🎬'
      : (ex.message || 'Não consegui postar o vídeo. Tente de novo. 🎬'));
  } finally {
    videoPost.uploading = false;
    btn.textContent = 'Postar vídeo 🎬';
    btn.disabled = !videoPost.blob;
  }
}
// Assistir: busca o binário com o token e toca via blob (o arquivo
// nunca fica em link público). Só carrega quando a pessoa toca.
const videoBlobUrls = new Set();
async function loadVideoInto(videoEl, videoId) {
  const res = await fetch(`/api/videos/${encodeURIComponent(videoId)}/stream`, {
    cache: 'no-store',
    headers: state.token ? { Authorization: 'Bearer ' + state.token } : {},
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.error || 'Não consegui carregar o vídeo. 🎬');
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  videoBlobUrls.add(url);
  videoEl.src = url;
  return url;
}
function revokeVideoBlobUrls() {
  for (const url of videoBlobUrls) URL.revokeObjectURL(url);
  videoBlobUrls.clear();
}

// Gravador 🎬: câmera + microfone, para sozinho em 3:00 (e se bater
// o teto de 8 MB, para guardando o que já gravou). Câmera/mic sempre
// liberados ao parar, cancelar, fechar ou trocar de app.
const videoRec = {
  stream: null, recorder: null, chunks: [], bytes: 0,
  startedAt: 0, timer: 0, facing: 'user', seq: 0, recording: false,
};
function stopVideoRecStream() {
  if (videoRec.stream) {
    videoRec.stream.getTracks().forEach((t) => { try { t.stop(); } catch { /* já parou */ } });
    videoRec.stream = null;
  }
  const preview = $('video-record-preview');
  if (preview) preview.srcObject = null;
}
function setVideoRecUi(mode, errorText) {
  // mode: 'starting' | 'ready' | 'recording' | 'error'
  $('btn-video-rec-start').classList.toggle('hidden', mode === 'recording');
  $('btn-video-rec-start').disabled = mode !== 'ready';
  $('btn-video-rec-stop').classList.toggle('hidden', mode !== 'recording');
  $('btn-video-rec-flip').disabled = mode !== 'ready';
  $('video-record-badge').classList.toggle('hidden', mode !== 'recording');
  const err = $('video-record-error');
  err.textContent = errorText || '';
  err.classList.toggle('hidden', mode !== 'error');
}
async function startVideoRecCamera() {
  const seq = ++videoRec.seq;
  stopVideoRecStream();
  setVideoRecUi('starting');
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia
      || typeof MediaRecorder === 'undefined') {
    setVideoRecUi('error', 'Este navegador não grava vídeo por aqui. 🎬 Toque em Cancelar e escolha um vídeo do aparelho.');
    return;
  }
  const constraints = (audio) => ({
    video: { facingMode: { ideal: videoRec.facing }, width: { ideal: 1280 }, height: { ideal: 720 } },
    audio,
  });
  let stream = null;
  try { stream = await navigator.mediaDevices.getUserMedia(constraints(true)); }
  catch {
    try { stream = await navigator.mediaDevices.getUserMedia(constraints(false)); }
    catch (err) {
      if (seq !== videoRec.seq) return;
      setVideoRecUi('error', cameraErrorText(err).replaceAll('foto', 'vídeo'));
      return;
    }
  }
  if (seq !== videoRec.seq || $('video-record-modal').classList.contains('hidden')) {
    stream.getTracks().forEach((t) => { try { t.stop(); } catch { /* já parou */ } });
    return;
  }
  videoRec.stream = stream;
  const preview = $('video-record-preview');
  preview.srcObject = stream;
  preview.classList.toggle('camera-mirror', videoRec.facing === 'user');
  try { await preview.play(); } catch { /* autoplay muted/playsinline costuma ir */ }
  setVideoRecUi('ready');
}
function openVideoRecorder() {
  if (state.inCall || (state.live && state.live.current)) {
    toast('Termine a chamada/live pra gravar vídeo. 🎬');
    return;
  }
  videoRec.facing = 'user';
  $('video-record-time').textContent = '0:00';
  $('video-record-modal').classList.remove('hidden');
  navPushSnapshot();
  startVideoRecCamera();
}
function closeVideoRecorder() {
  const wasOpen = navVisible('video-record-modal');
  videoRec.seq += 1;
  if (videoRec.timer) { clearInterval(videoRec.timer); videoRec.timer = 0; }
  if (videoRec.recorder && videoRec.recorder.state !== 'inactive') {
    videoRec.recorder.onstop = null;
    try { videoRec.recorder.stop(); } catch { /* já parou */ }
  }
  videoRec.recorder = null;
  videoRec.recording = false;
  videoRec.chunks = []; videoRec.bytes = 0;
  stopVideoRecStream();
  $('video-record-modal').classList.add('hidden');
  if (wasOpen) navReplaceSnapshot();
}
function stopVideoRecording(reason) {
  if (!videoRec.recording) return;
  videoRec.recording = false;
  if (videoRec.timer) { clearInterval(videoRec.timer); videoRec.timer = 0; }
  const elapsed = Math.min(VIDEO_MAX_SECONDS, (Date.now() - videoRec.startedAt) / 1000);
  const recorder = videoRec.recorder;
  const mime = videoBaseMime(recorder && recorder.mimeType) || 'video/webm';
  if (recorder) {
    recorder.onstop = async () => {
      const blob = new Blob(videoRec.chunks, { type: mime });
      closeVideoRecorder();
      if (reason === 'time') toast('⏹️ 3 minutos! Gravação parada no limite, vídeo pronto pra postar. 🎬');
      else if (reason === 'size') toast('⏹️ Bateu o limite técnico de 8 MB: parei guardando o vídeo pra postar. 🎬');
      if (blob.size) await setVideoPost(blob, Math.max(1, Math.round(elapsed)));
    };
    try { recorder.stop(); return; } catch { /* cai pro fechamento abaixo */ }
  }
  closeVideoRecorder();
}
function startVideoRecording() {
  if (!videoRec.stream || videoRec.recording) return;
  const candidates = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus',
    'video/webm', 'video/mp4', 'video/quicktime'];
  const mimeType = candidates.find((m) => {
    try { return MediaRecorder.isTypeSupported(m); } catch { return false; }
  });
  let recorder;
  try {
    recorder = new MediaRecorder(videoRec.stream, {
      ...(mimeType ? { mimeType } : {}),
      videoBitsPerSecond: 800000, audioBitsPerSecond: 64000,
    });
  } catch {
    setVideoRecUi('error', 'Não consegui começar a gravar neste aparelho. 🎬 Escolha um vídeo do aparelho.');
    return;
  }
  videoRec.recorder = recorder;
  videoRec.chunks = []; videoRec.bytes = 0;
  recorder.ondataavailable = (ev) => {
    if (ev.data && ev.data.size) {
      videoRec.chunks.push(ev.data);
      videoRec.bytes += ev.data.size;
      if (videoRec.bytes >= VIDEO_MAX_BYTES - 256 * 1024) stopVideoRecording('size');
    }
  };
  recorder.onerror = () => {
    closeVideoRecorder();
    toast('A gravação falhou neste aparelho. 🎬 Tente de novo ou escolha um vídeo.');
  };
  videoRec.startedAt = Date.now();
  videoRec.recording = true;
  recorder.start(1000);
  setVideoRecUi('recording');
  $('video-record-time').textContent = '0:00';
  videoRec.timer = setInterval(() => {
    const elapsed = (Date.now() - videoRec.startedAt) / 1000;
    $('video-record-time').textContent = videoFmtTime(Math.min(elapsed, VIDEO_MAX_SECONDS));
    if (elapsed >= VIDEO_MAX_SECONDS) stopVideoRecording('time');
  }, 250);
}
$('btn-video-record').addEventListener('click', openVideoRecorder);
$('btn-video-choose').addEventListener('click', () => $('video-post-file').click());
$('video-post-file').addEventListener('change', async (e) => {
  const file = e.target.files && e.target.files[0];
  if (file) await setVideoPost(file);
  e.target.value = '';
});
$('btn-video-post').addEventListener('click', uploadVideoPost);
$('btn-video-clear').addEventListener('click', () => clearVideoPost(true));
$('btn-video-rec-start').addEventListener('click', startVideoRecording);
$('btn-video-rec-stop').addEventListener('click', () => stopVideoRecording('manual'));
$('btn-video-rec-cancel').addEventListener('click', () =>
  navBackOr(closeVideoRecorder,
    (cur, prev) => cur.layers.includes('video-record-modal') && !prev.layers.includes('video-record-modal')));
$('btn-video-rec-flip').addEventListener('click', () => {
  if (videoRec.recording) return;
  videoRec.facing = videoRec.facing === 'user' ? 'environment' : 'user';
  startVideoRecCamera();
});
$('video-record-modal').addEventListener('click', (ev) => {
  if (ev.target === $('video-record-modal')) {
    navBackOr(closeVideoRecorder,
      (cur, prev) => cur.layers.includes('video-record-modal') && !prev.layers.includes('video-record-modal'));
  }
});
document.addEventListener('keydown', (ev) => {
  if (ev.key === 'Escape' && !$('video-record-modal').classList.contains('hidden')) {
    navBackOr(closeVideoRecorder,
      (cur, prev) => cur.layers.includes('video-record-modal') && !prev.layers.includes('video-record-modal'));
  }
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden && !$('video-record-modal').classList.contains('hidden')) closeVideoRecorder();
});
window.addEventListener('pagehide', () => {
  if (!$('video-record-modal').classList.contains('hidden')) closeVideoRecorder();
});

// ---------- Loja 🛒 ----------
// Tudo que é pago/premium separado por categoria e com valor, pra
// lista do emoji não ficar gigante (wilton, 2026-12-10): figurinhas
// (pastas pagas), fundos premium, emojis premium, bordas e efeitos.
// Botão de comprar é honesto: "em breve, compra pelo app", sem
// cobrança fake. A estrutura de compra futura já existe
// (ownedStickerKits, ownedBackgrounds, ownedPremiumEmojis): comprou,
// o item ganha selo Comprado e a pasta de figurinhas aparece direto
// na lista do 😀 da conversa. Dono e Ana veem tudo Liberado.
// Bordas e efeitos pagos futuros entram nestes catálogos e aparecem
// na Loja sozinhos (hoje são por nível/missão, grátis).
const PAID_BORDERS = [
  { id: 'carro-premium', label: '🏎️ Carro Premium Neon', icon: '🏎️', price: 'R$ 4,99' },
  { id: 'halloween', label: '🎃 Halloween', icon: '🎃', price: 'R$ 4,99' },
  { id: 'natal', label: '🎄 Natal', icon: '🎄', price: 'R$ 4,99', seasonal: 'natal' },
  { id: 'ano-novo', label: '🎆 Ano Novo', icon: '🎆', price: 'R$ 4,99', seasonal: 'ano-novo' },
  { id: 'galaxia', label: '🌌 Galáxia Premium', icon: '🌌', price: 'R$ 4,99', packOnly: true },
  { id: 'primavera', label: '🌸 Primavera', icon: '🌸', missionOnly: true },
  // Pacote Anime 🎌 (leão, 2026-12-23): moldura aprovada ao redor
  // da foto, sem fundo; avulsa R$ 4,99 ou no pacote completo.
  { id: 'anime-sakura', label: '🎌 Anime Sakura', icon: '🌸', price: 'R$ 4,99', pack: '🎌 Pacote Anime', art: 'borda-anime-sakura.webp' },
  { id: 'anime-neon-toquio', label: '🎌 Anime Neon Tóquio', icon: '🏮', price: 'R$ 4,99', pack: '🎌 Pacote Anime', art: 'borda-anime-neon-toquio.webp' },
  { id: 'anime-samurai', label: '🎌 Anime Samurai', icon: '⚔️', price: 'R$ 4,99', pack: '🎌 Pacote Anime', art: 'borda-anime-samurai.webp' },
  { id: 'anime-fuji', label: '🎌 Anime Monte Fuji', icon: '🗻', price: 'R$ 4,99', pack: '🎌 Pacote Anime', art: 'borda-anime-fuji.webp' },
]; // bordas pagas: pacote/pasta ou avulsas — Galáxia só no pacote completo
const PAID_PHOTO_EFFECTS = []; // premium de verdade vive em PHOTO_EFFECTS (premium: true)
function shopBadge(owned, price, unlocked = false) {
  if (hasFullAccess()) return '<span class="shop-badge liberado">✅ Liberado</span>';
  if (owned) return '<span class="shop-badge comprado">✅ Comprado</span>';
  if (unlocked) return '<span class="shop-badge liberado">✅ Desbloqueada</span>';
  return `<span class="shop-badge preco">🔒 ${esc(price)}</span>`;
}
// Galáxia Premium (wilton, 2026-12-13): SÓ pacote completo —
// tema, borda, barra e capa não vendem no varejo.
const GALAXIA_PACK_KEY = 'pacote:galaxia-premium';
const GALAXIA_PACK_PRICE = 'R$ 19,99';
function shopPackOnlyBadge() {
  return '<span class="shop-badge preco">🌌 Só no pacote completo</span>';
}
function shopPackOnlyBuyButton() {
  return shopBuyButton(GALAXIA_PACK_KEY, 'Pacote Galáxia Premium completo', GALAXIA_PACK_PRICE);
}
function shopBuyButton(kind, label, price) {
  const inCart = shopInCart(kind);
  return `<div class="shop-actions">` +
    `<button type="button" class="btn primary shop-buy" data-shop-buy="${kind}" ${inCart ? 'disabled' : ''} ` +
    `aria-label="Adicionar ${esc(label)} ao carrinho por ${esc(price)}">${inCart ? '✅ No carrinho' : `🛒 Adicionar · ${esc(price)}`}</button>` +
    shopWishButton(kind) + `</div>`;
}
function shopOwnedButton(text) {
  return `<button type="button" class="btn shop-buy" disabled>${text}</button>`;
}

// ---------- Loja nova: carrinho, desejos, pacotes, Pix manual ----------
// Design aprovado pelo wilton (2026-12-10, amostra verde/amarelo):
// ofertas/pacotes, carrinho e lista de desejos por conta, finalizar
// gera pedido Pix manual, recibo enviado aqui, dono aprova/recusa e
// os itens liberam. A chave Pix só aparece no pedido de quem comprou
// (e só depois que o dono cadastrar — nunca fica no código).
let shopState = null;      // { cart, wishlist, packs, orders, pixConfigured, isOwner }
let shopOwnerState = null; // pedidos de todo mundo (só dono)
let shopReceiptOrderId = null;
function shopInCart(key) {
  return !!(shopState && shopState.cart.some((i) => i.key === key));
}
function shopInWishlist(key) {
  return !!(shopState && shopState.wishlist.some((i) => i.key === key));
}
function shopWishButton(kind) {
  const wished = shopInWishlist(kind);
  return `<button type="button" class="btn shop-wish${wished ? ' wished' : ''}" data-shop-wish="${kind}" ` +
    `aria-label="${wished ? 'Tirar da' : 'Colocar na'} lista de desejos">${wished ? '❤️ Na lista' : '🤍 Desejos'}</button>`;
}
async function loadShop() {
  if (!state.me) return;
  try {
    shopState = await api('/api/shop');
    renderShopTop();
    if (shopState.isOwner || (state.me && state.me.isOwner)) loadShopOwnerOrders();
  } catch { /* Loja é bônus: se falhar, o resto do app segue normal */ }
}
async function loadShopOwnerOrders() {
  try {
    shopOwnerState = await api('/api/owner/shop/orders');
    renderShopOwner();
  } catch { /* só dono; outra conta nem chama */ }
}
async function shopPost(path, body, okToast) {
  try {
    const data = await api(path, { method: 'POST', body });
    if (data.shop) shopState = data.shop;
    if (okToast) toast(okToast);
    renderShop();
    return data;
  } catch (ex) {
    toast(ex.message);
    return null;
  }
}
function shopOrderStatusLabel(status) {
  return {
    'aguardando-pagamento': '⏳ Aguardando pagamento Pix',
    'recibo-enviado': '🧾 Recibo enviado — aguardando o dono aprovar',
    aprovado: '✅ Aprovado — itens liberados na sua conta!',
    recusado: '❌ Recusado pelo dono',
    cancelado: '🚫 Cancelado',
  }[status] || status;
}
function shopOrderHtml(order, ownerView = false) {
  const items = (order.items || []).map((i) =>
    `<li>${esc(i.label)} <strong>${esc(i.price)}</strong></li>`).join('');
  const when = order.createdAt ? esc(dmTime(order.createdAt)) : '';
  let actions = '';
  if (!ownerView && (order.status === 'aguardando-pagamento' || order.status === 'recusado')) {
    const pixLine = order.pixKey
      ? `<div class="shop-pix-box">💸 Pague <strong>${esc(order.total)}</strong> no Pix` +
        `${order.pixName ? ` de <strong>${esc(order.pixName)}</strong>` : ''}:` +
        `<code class="shop-pix-key">${esc(order.pixKey)}</code>` +
        `<button type="button" class="btn small" data-shop-copy-pix="${esc(order.pixKey)}">📋 Copiar chave Pix</button></div>`
      : '<div class="shop-pix-box">💸 A chave Pix ainda não foi cadastrada pelo dono. Aguarde ele informar pra pagar este pedido.</div>';
    actions = pixLine +
      `<div class="shop-order-actions">
        <button type="button" class="btn primary" data-shop-receipt="${order.id}">🧾 Enviar foto do recibo</button>
        <button type="button" class="btn" data-shop-cancel-order="${order.id}">Cancelar pedido</button>
      </div>`;
  }
  if (!ownerView && order.status === 'recibo-enviado') {
    actions = `<div class="shop-order-actions">
        <button type="button" class="btn" data-shop-receipt="${order.id}">🧾 Trocar foto do recibo</button>
        <button type="button" class="btn" data-shop-cancel-order="${order.id}">Cancelar pedido</button>
      </div>`;
  }
  if (ownerView && order.status === 'recibo-enviado') {
    actions = `<div class="shop-order-actions">
        <button type="button" class="btn primary" data-shop-approve="${order.id}">✅ Aprovar e liberar</button>
        <button type="button" class="btn" data-shop-reject="${order.id}">❌ Recusar</button>
      </div>`;
  }
  const receipt = order.receiptImage
    ? `<img loading="lazy" decoding="async" class="shop-receipt-img" src="${order.receiptImage}" alt="Foto do recibo do pedido ${esc(order.code)}">`
    : '';
  const buyer = ownerView && order.buyer
    ? `<div class="shop-sub">👤 ${esc(order.buyer.nickname)}</div>` : '';
  const note = order.receiptNote ? `<div class="shop-sub">📝 ${esc(order.receiptNote)}</div>` : '';
  const decision = order.decisionNote ? `<div class="shop-sub">👑 Dono: ${esc(order.decisionNote)}</div>` : '';
  return `<article class="shop-order">
    <div class="shop-order-head"><strong>🧾 Pedido ${esc(order.code)}</strong><span>${when}</span></div>
    ${buyer}
    <ul class="shop-order-items">${items}</ul>
    <div class="shop-order-total">Total: <strong>${esc(order.total)}</strong></div>
    <div class="shop-order-status">${esc(shopOrderStatusLabel(order.status))}</div>
    ${note}${decision}${receipt}${actions}
  </article>`;
}
function renderShopTop() {
  const packsBox = $('shop-packs');
  if (!packsBox || !shopState) return;
  const cartCount = $('shop-cart-count');
  if (cartCount) cartCount.textContent = `${shopState.cart.length} ${shopState.cart.length === 1 ? 'item' : 'itens'} · ${shopState.cartTotal}`;
  const wishCount = $('shop-wish-count');
  if (wishCount) wishCount.textContent = `${shopState.wishlist.length} ${shopState.wishlist.length === 1 ? 'favorito' : 'favoritos'}`;
  packsBox.innerHTML = shopState.packs.map((pack) => `<article class="shop-card shop-pack" data-shop-preview="${pack.key}" tabindex="0" role="button" aria-label="Ver prévia de ${esc(pack.label)}">
      ${pack.discountPercent ? `<span class="shop-pack-off">-${pack.discountPercent}%</span>` : ''}
      <div class="shop-big-icon" aria-hidden="true">${esc(pack.icon || '🎁')}</div>
      <div class="shop-name">${esc(pack.label)}</div>
      <span class="shop-sub">${(pack.itemLabels || []).map(esc).join(' + ')}</span>
      ${pack.discountPercent ? `<span class="shop-sub">Separado: <s>${esc(pack.sumPrice)}</s></span>` : '<span class="shop-sub">🌌 Pacote completo · os itens não vendem separados</span>'}
      ${pack.owned
        ? '<span class="shop-badge liberado">✅ Liberado</span>' + shopOwnedButton('✅ Já está na sua conta')
        : `<span class="shop-badge preco">🔥 ${esc(pack.price)}</span>` + shopBuyButton(pack.key, pack.label, pack.price)}
    </article>`).join('') || '<p class="muted">Nenhum pacote agora. 🎁</p>';
  $('shop-cart').innerHTML = shopState.cart.length
    ? `<ul class="shop-lines">${shopState.cart.map((i) => `<li>
        <span>${esc(i.label)}</span><strong>${esc(i.price)}</strong>
        <button type="button" class="btn small" data-shop-preview-open="${i.key}" aria-label="Ver prévia de ${esc(i.label)}">👀</button>
        <button type="button" class="btn small" data-shop-cart-remove="${i.key}" aria-label="Tirar ${esc(i.label)} do carrinho">✕</button>
      </li>`).join('')}</ul>
      <div class="shop-cart-total">Total: <strong>${esc(shopState.cartTotal)}</strong></div>
      <p class="muted">Finalizar gera o pedido: você paga no Pix, envia o recibo aqui e o dono aprova pra liberar. 💸</p>
      <button type="button" class="btn primary shop-checkout" data-shop-checkout="1">🛒 Finalizar compra · ${esc(shopState.cartTotal)}</button>`
    : '<p class="muted">Carrinho vazio. Toque em 🛒 Adicionar num item aqui embaixo. 👇</p>';
  $('shop-wishlist').innerHTML = shopState.wishlist.length
    ? `<ul class="shop-lines">${shopState.wishlist.map((i) => `<li>
        <span>❤️ ${esc(i.label)}</span><strong>${esc(i.price)}</strong>
        <button type="button" class="btn small" data-shop-preview-open="${i.key}" aria-label="Ver prévia de ${esc(i.label)}">👀</button>
        ${i.owned
          ? '<span class="shop-badge liberado">✅ Liberado</span>'
          : `<button type="button" class="btn small primary" data-shop-wish-to-cart="${i.key}">🛒 Carrinho</button>`}
        <button type="button" class="btn small" data-shop-wish="${i.key}" aria-label="Tirar ${esc(i.label)} dos desejos">✕</button>
      </li>`).join('')}</ul>`
    : '<p class="muted">Nenhum favorito ainda. Toque em 🤍 Desejos num item pra guardar aqui. ❤️</p>';
  $('shop-orders').innerHTML = shopState.orders.length
    ? shopState.orders.map((o) => shopOrderHtml(o)).join('')
    : '<p class="muted">Nenhum pedido ainda. Finalize uma compra no carrinho. 🛒</p>';
  shopPreviewEnhanceCards(packsBox);
  renderShopOwner();
}
function renderShopOwner() {
  const box = $('shop-owner');
  if (!box) return;
  const isOwner = !!(shopState && shopState.isOwner) || !!(state.me && state.me.isOwner);
  box.classList.toggle('hidden', !isOwner);
  if (!isOwner || !shopOwnerState) return;
  const status = $('shop-pix-status');
  if (status) status.textContent = shopOwnerState.pixConfigured
    ? `✅ Chave Pix salva${shopOwnerState.pixMasked ? ` (${shopOwnerState.pixMasked})` : ''}${shopOwnerState.pixName ? ` · ${shopOwnerState.pixName}` : ''} — fica gravada; o campo volta vazio por segurança, só quem compra vê a chave inteira, no pedido. Pra trocar, digite a nova e salve.`
    : '⚠️ Sem chave cadastrada: quem finalizar não tem pra onde pagar ainda.';
  // Nome salvo volta preenchido (a chave inteira nunca volta).
  const nameInput = $('shop-pix-name');
  if (nameInput && document.activeElement !== nameInput && shopOwnerState.pixName) {
    nameInput.value = shopOwnerState.pixName;
  }
  const keyInput = $('shop-pix-key');
  if (keyInput && shopOwnerState.pixConfigured) {
    keyInput.placeholder = `Chave salva ${shopOwnerState.pixMasked || ''} — digite outra só pra trocar`;
  }
  $('shop-owner-orders').innerHTML = shopOwnerState.orders.length
    ? shopOwnerState.orders.map((o) => shopOrderHtml(o, true)).join('')
    : '<p class="muted">Nenhum pedido ainda, dono. 👑</p>';
}
// Foto do recibo: comprime no aparelho (máx. 1000px, JPEG) antes de
// enviar, igual foto de perfil — recibo legível sem pesar o servidor.
function shopReceiptFileToDataUrl(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      try {
        const scale = Math.min(1, 1000 / Math.max(img.width, img.height));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(img.width * scale));
        canvas.height = Math.max(1, Math.round(img.height * scale));
        canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
        URL.revokeObjectURL(url);
        resolve(canvas.toDataURL('image/jpeg', 0.82));
      } catch (ex) { URL.revokeObjectURL(url); reject(ex); }
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Não consegui ler essa foto.')); };
    img.src = url;
  });
}

// ---------- Prévia do item da Loja 👀 (wilton, 2026-12-12) ----------
// Tocar num item da Loja abre um quadro mostrando o que tem dentro
// do pacote, o efeito da borda, o fundo, o tema — pra pessoa saber
// o que está comprando antes de pagar. Ver pode sempre (igual
// figurinha paga na conversa: vê e revê, mandar/usar exige a
// compra/liberação de sempre, servidor valida igual). O quadro
// mora dentro da aba Loja, então os botões de carrinho/desejos/
// aplicar são os mesmos da Loja, sem caminho paralelo de compra.
let shopPreviewStack = []; // chaves abertas (pacote -> item -> ...)
let shopPreviewFxRaf = 0;
function shopPreviewEnhanceCards(root) {
  if (!root) return;
  root.querySelectorAll('.shop-card[data-shop-preview]').forEach((card) => {
    if (card.querySelector('[data-shop-preview-open-btn]')) return;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn small shop-preview-open-btn';
    btn.dataset.shopPreviewOpenBtn = card.dataset.shopPreview;
    btn.textContent = '👀 Ver prévia';
    btn.setAttribute('aria-label', 'Ver prévia: o que vem neste item');
    const anchor = card.querySelector('.shop-actions, .shop-buy');
    if (anchor) card.insertBefore(btn, anchor);
    else card.appendChild(btn);
  });
}
function shopPreviewMini(key) {
  const [kind, id] = String(key || '').split(/:(.+)/);
  if (kind === 'figurinhas') {
    const items = STICKERS.filter((s) => s.kit === id);
    return `<span class="shop-preview-mini-row">${items.slice(0, 4)
      .map((s) => stickerArt(s)).join('')}</span>`;
  }
  if (kind === 'signo') {
    const s = signoStickers().find((x) => x.signo === id);
    return s ? artImg(s.file, s.label, 'shop-preview-mini-img') : '✨';
  }
  if (kind === 'capa') { const c = coverArtById(id); if (c && c.art) return artImg(c.art, `Capa ${c.label}`, 'shop-preview-mini-cover'); }
  if (kind === 'capa') return `<span class="bg-swatch shop-preview-mini-swatch bg-${id}" aria-hidden="true"></span>`;
  if (kind === 'fundo') return `<span class="bg-swatch shop-preview-mini-swatch bg-${id}" aria-hidden="true"></span>`;
  if (kind === 'premium') {
    const e = premiumEmojiById(id);
    return e ? artImg(e.file, e.label, `shop-preview-mini-img premium-anim-${e.animation}`) : '👑';
  }
  if (kind === 'efeito') {
    const e = photoEffectById(id);
    return `<span class="shop-preview-mini-icon" aria-hidden="true">${e ? e.icon : '✨'}</span>`;
  }
  if (kind === 'moldura') {
    const f = cardFrameById(id);
    return `<span class="frame-swatch shop-preview-mini-frame card-frame frame-${id} lvl-${levelOf(state.me)}" aria-hidden="true">${f ? f.icon : '🖼️'}</span>`;
  }
  if (kind === 'barra-nome') {
    const nick = ((state.me && state.me.nickname) || 'seu apelido').slice(0, 18);
    return `<span class="nick name-bar name-bar-${id} lvl-${levelOf(state.me)}">${esc(nick)}</span>`;
  }
  if (kind === 'tema-musica') {
    const t = musicThemeById(id);
    return `<span class="music-swatch shop-preview-mini-swatch theme-${id}" aria-hidden="true">${t ? t.icon : '🎵'}</span>`;
  }
  if (kind === 'toque') {
    const t = ringtoneById(id);
    return `<span class="shop-preview-mini-icon" aria-hidden="true">${t ? t.icon : '🔔'}</span>`;
  }
  if (kind === 'borda') {
    const fake = { ...(state.me || {}), stateBorder: null, influencerBorder: 0, premiumBorder: id };
    return `<span class="avatar border-preview shop-preview-mini-border ${levelClass(fake)}">${avatarHtml(fake)}</span>`;
  }
  if (kind === 'wink') {
    return `<span class="shop-preview-mini-row">${WINKS.filter((w) => w.kit === id)
      .map((w) => `<span aria-hidden="true">${w.icon}</span>`).join('')}</span>`;
  }
  return '<span class="shop-preview-mini-icon" aria-hidden="true">🎁</span>';
}
function shopPreviewItemMeta(key) {
  const [kind, id] = String(key || '').split(/:(.+)/);
  if (kind === 'figurinhas') {
    const kit = STICKER_KITS.find((k) => k.id === id);
    return kit ? { label: `Pasta ${kit.label}`, price: kit.price } : null;
  }
  if (kind === 'signo') {
    const s = signoStickers().find((x) => x.signo === id);
    return s ? { label: `Signo ${s.label}`, price: SIGNO_PRICE } : null;
  }
  if (kind === 'capa') { const c = coverArtById(id); return c && { label: `Capa ${c.label}`, price: c.packOnly ? null : c.price }; }
  if (kind === 'fundo') { const b = backgroundById(id); return b && { label: `Fundo ${b.label}`, price: b.price }; }
  if (kind === 'tema-musica') { const t = musicThemeById(id); return t && { label: `Tema de música ${t.label}`, price: t.packOnly ? null : t.price }; }
  if (kind === 'toque') { const t = ringtoneById(id); return t && { label: `Toque de chamada ${t.label}`, price: t.price }; }
  if (kind === 'moldura') { const f = cardFrameById(id); return f && { label: `Moldura ${f.label}`, price: f.price }; }
  if (kind === 'barra-nome') { const b = nameBarById(id); return b && { label: `Barra de nome ${b.label}`, price: b.packOnly ? null : b.price }; }
  if (kind === 'premium') { const e = premiumEmojiById(id); return e && { label: `Emoji Premium ${e.label}`, price: e.price }; }
  if (kind === 'wink') { const k = WINK_KITS.find((x) => x.id === id); return k && { label: `Pasta de winks ${k.label}`, price: k.price }; }
  if (kind === 'borda') { const b = PAID_BORDERS.find((x) => x.id === id); return b && { label: `Borda ${b.label}`, price: b.packOnly ? null : b.price }; }
  if (kind === 'efeito') { const e = photoEffectById(id); return e && { label: `Efeito ${e.label}`, price: e.packOnly ? null : e.price }; }
  return null;
}
function shopPreviewHead(title, sub, badgeHtml) {
  return `<div class="shop-preview-stage-title">${esc(title)}</div>
    <p class="muted shop-preview-sub">${sub}</p>${badgeHtml || ''}`;
}
function shopPreviewHtml(key) {
  const me = state.me;
  if (!me || !key) return null;
  const myLevel = levelOf(me);
  const [kind, id] = String(key).split(/:(.+)/);

  if (kind === 'pacote') {
    const pack = shopState && shopState.packs.find((p) => p.key === key);
    if (!pack) return null;
    const items = (pack.items || []).map((itemKey, i) => {
      const meta = shopPreviewItemMeta(itemKey);
      const label = (pack.itemLabels && pack.itemLabels[i]) || (meta && meta.label) || itemKey;
      return `<button type="button" class="shop-preview-item" data-shop-preview-open="${esc(itemKey)}"
        aria-label="Ver prévia de ${esc(label)}">
        <span class="shop-preview-item-art">${shopPreviewMini(itemKey)}</span>
        <span class="shop-preview-item-info"><strong>${esc(label)}</strong>
        <small>${meta && meta.price ? `Separado: ${esc(meta.price)} · ` : 'só no pacote completo · '}toque pra ver 👀</small></span>
        <span aria-hidden="true">›</span></button>`;
    }).join('');
    return shopPreviewHead(pack.label,
      pack.discountPercent
        ? `Pacote com ${(pack.items || []).length} itens · separado sairia <s>${esc(pack.sumPrice || '')}</s> · <strong>-${pack.discountPercent}% no pacote</strong>`
        : `Pacote completo com ${(pack.items || []).length} itens · os itens não vendem separados 🌌`,
      pack.owned
        ? '<span class="shop-badge liberado">✅ Liberado</span>'
        : `<span class="shop-badge preco">🔥 ${esc(pack.price)}</span>`)
      + `<div class="shop-preview-big-icon" aria-hidden="true">${esc(pack.icon || '🎁')}</div>
        <h3 class="shop-preview-inside">🎁 O que vem dentro</h3>
        <div class="shop-preview-items">${items}</div>
        <p class="muted">Comprando o pacote, todos os itens acima liberam na sua conta de uma vez. ✅</p>`
      + (pack.owned
        ? shopOwnedButton('✅ Já está na sua conta')
        : shopBuyButton(pack.key, pack.label, pack.price));
  }

  if (kind === 'figurinhas') {
    const kit = STICKER_KITS.find((k) => k.id === id);
    if (!kit) return null;
    const items = STICKERS.filter((s) => s.kit === id);
    const owned = ownsStickerKit(kit);
    const liberado = canUseStickerKit(kit);
    const grid = items.map((s) => `<button type="button" class="shop-preview-sticker"
        data-shop-preview-sticker="${esc(s.id)}" aria-label="Ver ${esc(s.label)} grande">
        ${stickerArt(s, s.animation ? `sticker-anim sticker-anim-${s.animation}` : '')}
        <small>${esc(s.label)}${s.sample ? ' 🎁 grátis' : ''}</small></button>`).join('');
    const fxNote = id === 'herois'
      ? 'Toque num herói pra ver o poder dele em tela cheia 🔥'
      : id === 'carros'
        ? 'Toque num carro pra ver ele atravessar a tela com neon e poeira 🏎️💨'
        : 'Toque numa figurinha pra ver ela grande 👀';
    return shopPreviewHead(kit.label,
      `Pasta com ${items.length} figurinhas${kit.animated ? ' animadas' : ''} · paga uma vez, ganha todas`,
      shopBadge(owned, kit.price, liberado))
      + `<div class="shop-preview-stage" id="shop-preview-stage">
          ${items[0] ? stickerArt(items[0], 'shop-preview-stage-art') : ''}
          <div class="shop-preview-stage-label">${items[0] ? esc(items[0].label) : ''}</div>
        </div>
        <p class="muted">${fxNote}. Ver pode sempre — mandar na conversa só quem tem a pasta.</p>
        <h3 class="shop-preview-inside">🎁 Todas as ${items.length} da pasta</h3>
        <div class="shop-preview-grid">${grid}</div>`
      + (liberado
        ? shopOwnedButton(owned && !hasFullAccess() ? '✅ Comprado — já está no 😀' : '✅ Liberado — já está no 😀')
        : shopBuyButton(`figurinhas:${kit.id}`, `pasta ${kit.label}`, kit.price));
  }

  if (kind === 'signo') {
    const s = signoStickers().find((x) => x.signo === id);
    if (!s) return null;
    const owned = ownsSigno(s);
    const gift = isGiftSigno(s);
    const liberado = canUseSignoSticker(s);
    return shopPreviewHead(s.label,
      `Figurinha de signo realista · vendida por unidade${gift ? ' · 🎂 presente do seu aniversário' : ''}`,
      hasPremiumStickers()
        ? '<span class="shop-badge liberado">✅ Liberado</span>'
        : owned ? '<span class="shop-badge comprado">✅ Comprado</span>'
        : gift ? '<span class="shop-badge liberado">🎂 Presente</span>'
        : `<span class="shop-badge preco">🔒 ${esc(SIGNO_PRICE)}</span>`)
      + `<div class="shop-preview-stage">${artImg(s.file, s.label, 'shop-preview-stage-art')}</div>
        <p class="muted">É só este signo: comprou um, o outro é outra compra (mesmo valor pra todos). ` +
        `O signo da sua data de nascimento é presente como foto de perfil 🎂.</p>`
      + (liberado
        ? shopOwnedButton(owned && !hasFullAccess() ? '✅ Comprado — já está no 😀'
          : gift && !hasFullAccess() ? '🎂 Presente — já está no 😀' : '✅ Liberado — já está no 😀')
        : shopBuyButton(`signo:${s.signo}`, `signo ${s.label}`, SIGNO_PRICE));
  }

  if (kind === 'capa') {
    const c = coverArtById(id);
    if (!c) return null;
    const owned = myOwnedCovers().includes(c.id);
    const liberado = canUseCoverBackground(c);
    const emUso = me.coverBackground === c.id;
    return shopPreviewHead(`${c.icon} Capa ${c.label}`,
      c.packOnly
        ? 'Capa do perfil · só vem no 🌌 Pacote Galáxia Premium completo (tema + borda + barra + capa)'
        : `Capa do perfil Premium${c.pack ? ` · avulsa ou no ${c.pack}` : ''}`,
      liberado ? '<span class="shop-badge liberado">✅ Liberada</span>'
        : c.packOnly ? shopPackOnlyBadge() : shopBadge(owned, c.price))
      + (c.art
        ? `<div class="shop-preview-bg shop-preview-cover-stage">${artImg(c.art, `Capa ${c.label} aprovada`, 'shop-preview-cover-art')}</div>`
        : `<div class="bg-swatch shop-preview-bg bg-${c.id}" aria-hidden="true"></div>`)
      + `<p class="muted">É assim que a capa do seu perfil fica: a arte aprovada, igualzinha, atrás da sua foto. ${c.icon}</p>`
      + (liberado
        ? `<button type="button" class="btn${emUso ? '' : ' primary'} shop-buy" data-shop-cover="${c.id}" ${emUso ? 'disabled' : ''}>${emUso ? '✅ Capa em uso' : '🖼️ Usar capa'}</button>`
        : c.packOnly ? shopPackOnlyBuyButton()
        : shopBuyButton(`capa:${c.id}`, `capa ${c.label}`, c.price));
  }

  if (kind === 'fundo') {
    const bg = backgroundById(id);
    if (!bg) return null;
    const owned = !!(Array.isArray(me.ownedBackgrounds) && me.ownedBackgrounds.includes(bg.id));
    const liberado = canUseBackground(bg);
    const emUso = (backgroundById(me.background) ? me.background : 'azul-classico') === bg.id;
    return shopPreviewHead(`${bg.icon} ${bg.label}`,
      bg.missionOnly ? `Plano de fundo do app inteiro · Pacote Primavera 🌸🦋 só por missão: ${PRIMAVERA_MISSION_TEXT} (${primaveraProgressText()}) — não vende`
        : `${bg.signo ? 'Signo do zodíaco · ' : ''}Plano de fundo Premium do app inteiro${seasonalInfo(bg) ? ` · varejo ou ${seasonalInfo(bg).pack} · uso ${seasonalInfo(bg).short}` : bg.pack ? ` · avulso ou no ${bg.pack}` : ''}`,
      bg.missionOnly ? (liberado ? '<span class="shop-badge liberado">✅ Missão completa</span>' : '<span class="shop-badge preco">🎯 Missão Primavera</span>') : shopBadge(owned, bg.price))
      + `<div class="bg-swatch shop-preview-bg bg-${bg.id}" aria-hidden="true">
          <span class="shop-preview-phone">
            <span class="shop-preview-phone-top">🔥 Chama Aí</span>
            <span class="shop-preview-phone-card"></span>
            <span class="shop-preview-phone-card short"></span>
            <span class="shop-preview-phone-bar">🏠 👥 📷 🔥 🎯 🎵</span>
          </span>
        </div>
        <p class="muted">${bg.id === 'carro-premium'
          ? 'O pôster completo da edição premium: logo ChamaAí com coroa e chamas neon, ' +
            'cidade à noite e o carrão preto com neon rosa no asfalto molhado. 🏎️👑 '
          : bg.id === 'halloween'
          ? 'O pôster Halloween aprovado, igualzinho: lua cheia, castelo, morcegos, ' +
            'abóboras acesas e o ChamaAí em chamas — doces ou travessuras? 🎃👑 '
          : bg.id === 'natal'
          ? 'O pôster Natal aprovado, igualzinho: ChamaAí, Feliz Natal, presentes, ' +
            'bolas douradas e guirlanda — uso sazonal de 24 a 28 de dezembro, ' +
            'wilton/Ana/VIPs sempre. 🎄👑 '
          : bg.id === 'primavera'
          ? 'O jardim Primavera aprovado, igualzinho: cerejeiras rosas, glicínias roxas, '
            + 'tulipas, margaridas e borboletas reais — só por missão, não vende. 🌸🦋 '
          : bg.id === 'ano-novo'
          ? 'O pôster Ano Novo aprovado, igualzinho: Feliz Ano Novo 2027 dourado, ' +
            'fogos, taças, balões e o ChamaAí — uso sazonal de 31 de dezembro ' +
            'a 2 de janeiro, wilton/Ana/VIPs sempre. 🎆👑 '
          : ''}É assim que o app fica com este fundo: atrás do perfil, dos contatos, ` +
        `da conversa e da Loja — o fundo é o que você escolheu, nunca branco. 🎨</p>`
      + (liberado
        ? `<button type="button" class="btn${emUso ? '' : ' primary'} shop-buy" data-shop-background="${bg.id}" ${emUso ? 'disabled' : ''}>${emUso ? '✅ Fundo em uso' : '🎨 Aplicar fundo'}</button>`
        : bg.missionOnly
        ? '<button type="button" class="btn shop-buy" data-shop-missions="1">🎯 Fazer missões</button>'
        : owned
        ? shopOwnedButton(`✅ Comprado · libera ${seasonalInfo(bg) ? seasonalInfo(bg).short : '24–28 dez'} ${seasonalInfo(bg) ? seasonalInfo(bg).icon : '🎄'}`)
        : shopBuyButton(`fundo:${bg.id}`, `fundo ${bg.label}`, bg.price));
  }

  if (kind === 'tema-musica') {
    const theme = musicThemeById(id);
    if (!theme) return null;
    const owned = !!(Array.isArray(me.ownedMusicThemes) && me.ownedMusicThemes.includes(theme.id));
    const liberado = canUseMusicTheme(theme);
    const emUso = currentMusicTheme().id === theme.id;
    return shopPreviewHead(`${theme.icon} ${theme.label}`,
      theme.packOnly
        ? 'Tema do aplicativo todo 🌌 · só vem no Pacote Galáxia Premium completo (tema + borda + barra + capa)'
        : `Tema do player da aba Músicas${theme.mission ? ` · exclusivo de missão: ${esc(theme.missionText)}` : theme.premium ? '' : ' · base grátis pra todo mundo'}`,
      theme.mission ? (liberado ? '<span class="shop-badge liberado">✅ Missão completa</span>' : '<span class="shop-badge preco">🎯 Missão</span>') : theme.packOnly && !liberado ? shopPackOnlyBadge() : theme.premium ? shopBadge(owned, theme.price) : '<span class="shop-badge liberado">✅ Grátis</span>')
      + `<div class="shop-preview-music" data-shop-preview-music="${theme.id}" aria-hidden="true"></div>
        <p class="muted">O player fica assim enquanto sua música toca, com o efeito se mexendo. 🎵</p>`
      + (liberado
        ? `<button type="button" class="btn${emUso ? '' : ' primary'} shop-buy" data-shop-music-theme="${theme.id}" ${emUso ? 'disabled' : ''}>${emUso ? '✅ Tema em uso' : '🎵 Usar tema'}</button>`
        : theme.mission
        ? '<button type="button" class="btn shop-buy" data-shop-missions="1">🎯 Fazer missões</button>'
        : theme.packOnly ? shopPackOnlyBuyButton()
        : shopBuyButton(`tema-musica:${theme.id}`, `tema ${theme.label}`, theme.price));
  }

  if (kind === 'toque') {
    const tone = ringtoneById(id);
    if (!tone) return null;
    const owned = !!(Array.isArray(me.ownedRingtones) && me.ownedRingtones.includes(tone.id));
    const liberado = canUseRingtone(tone);
    const emUso = currentRingtone().id === tone.id;
    return shopPreviewHead(`${tone.icon} ${tone.label}`,
      `Toque de chamada próprio do ChamaAí${tone.premium ? '' : ' · grátis pra todo mundo'}`,
      tone.premium ? shopBadge(owned, tone.price) : '<span class="shop-badge liberado">✅ Grátis</span>')
      + `<div class="shop-preview-stage"><span class="shop-preview-big-icon" aria-hidden="true">${tone.icon}</span></div>
        <p class="muted">É esse som que toca quando alguém te liga — repete até 30 segundos ou até você atender. Ouça antes de comprar: ▶️</p>
        <button type="button" class="btn shop-buy" data-ringtone-preview="${tone.id}">▶️ Ouvir o toque</button>`
      + (liberado
        ? `<button type="button" class="btn${emUso ? '' : ' primary'} shop-buy" data-shop-ringtone="${tone.id}" ${emUso ? 'disabled' : ''}>${emUso ? '✅ Toque em uso' : '🔔 Usar este toque'}</button>`
        : shopBuyButton(`toque:${tone.id}`, `toque ${tone.label}`, tone.price));
  }

  if (kind === 'moldura') {
    const frame = cardFrameById(id);
    if (!frame) return null;
    const owned = !!(Array.isArray(me.ownedCardFrames) && me.ownedCardFrames.includes(frame.id));
    const liberado = canUseCardFrame(frame);
    const emUso = currentCardFrame().id === frame.id;
    const nick = (me.nickname || 'seu apelido').slice(0, 24);
    return shopPreviewHead(`${frame.icon} ${frame.label}`,
      `Moldura do cartão grande do perfil${frame.premium
        ? ` · destrava com ${frame.followers} seguidores 👥 (você tem ${me.followersCount || 0}) ou comprando`
        : ' · padrão grátis'}`,
      frame.premium ? shopBadge(owned, frame.price, liberado) : '<span class="shop-badge liberado">✅ Grátis</span>')
      + `<div class="shop-preview-profile card-frame frame-${frame.id} lvl-${myLevel}">
          <span class="avatar shop-preview-avatar lvl-${myLevel}">${avatarHtml(me)}</span>
          <span class="shop-preview-profile-info"><strong>${esc(nick)}</strong>
          <small>Nv ${myLevel} ${esc(levelNameOf(me))} · seu cartão de perfil</small></span>
        </div>
        <p class="muted">A moldura brilha em volta do seu cartão, com a cor base do seu nível por baixo do efeito. 🖼️</p>`
      + (liberado
        ? `<button type="button" class="btn${emUso ? '' : ' primary'} shop-buy" data-shop-card-frame="${frame.id}" ${emUso ? 'disabled' : ''}>${emUso ? '✅ Moldura em uso' : '🖼️ Usar moldura'}</button>`
        : shopBuyButton(`moldura:${frame.id}`, `moldura ${frame.label}`, frame.price));
  }

  if (kind === 'barra-nome') {
    const bar = nameBarById(id);
    if (!bar) return null;
    const owned = !!(Array.isArray(me.ownedNameBars) && me.ownedNameBars.includes(bar.id));
    const liberado = canUseNameBar(bar);
    const emUso = currentNameBar().id === bar.id;
    const nick = (me.nickname || 'seu apelido').slice(0, 24);
    const barHtml = id === 'padrao'
      ? `<span class="nick">${esc(nick)}</span>`
      : `<span class="nick name-bar name-bar-${bar.id} lvl-${myLevel}">${esc(nick)}</span>`;
    return shopPreviewHead(`${bar.icon} ${bar.label}`,
      `Barra com efeito atrás do apelido${seasonalInfo(bar)
        ? ` · varejo na Loja ou dentro do ${seasonalInfo(bar).pack} · uso ${seasonalInfo(bar).short}`
        : bar.missionOnly
        ? ` · Pacote Primavera 🌸🦋 só por missão: ${PRIMAVERA_MISSION_TEXT} (${primaveraProgressText()}) — não vende`
        : bar.packOnly
        ? ' · só vem no 🌌 Pacote Galáxia Premium completo (tema + borda + barra + capa)'
        : bar.shopOnly
        ? ` · varejo na Loja ou dentro do ${bar.pack || '🎃 Pasta Halloween'}`
        : bar.premium
        ? ` · destrava com ${bar.invites} convidados 🎁 (você tem ${myInvitedCount()}) ou comprando`
        : ' · padrão grátis'}`,
      bar.missionOnly ? (liberado ? '<span class="shop-badge liberado">✅ Missão completa</span>' : '<span class="shop-badge preco">🎯 Missão Primavera</span>') : bar.packOnly && !liberado ? shopPackOnlyBadge() : bar.premium ? shopBadge(owned, bar.price, liberado) : '<span class="shop-badge liberado">✅ Grátis</span>')
      + (bar.id === 'halloween'
        ? `<div class="shop-preview-stage">${artImg('barra-halloween.webp', 'Barra Halloween aprovada', 'shop-preview-stage-art')}</div>`
        : bar.id === 'natal'
        ? `<div class="shop-preview-stage">${artImg('barra-natal.webp', 'Barra Natal aprovada', 'shop-preview-stage-art')}</div>`
        : bar.id === 'ano-novo'
        ? `<div class="shop-preview-stage">${artImg('barra-ano-novo.webp', 'Barra Ano Novo aprovada', 'shop-preview-stage-art')}</div>`
        : bar.id === 'galaxia'
        ? `<div class="shop-preview-stage">${artImg('barra-galaxia.webp', 'Barra Galáxia Premium aprovada', 'shop-preview-stage-art')}</div>`
        : bar.id === 'primavera'
        ? `<div class="shop-preview-stage">${artImg('barra-primavera.webp', 'Barra Primavera aprovada', 'shop-preview-stage-art')}</div>`
        : bar.art
        ? `<div class="shop-preview-stage">${artImg(bar.art, `Barra ${bar.label} aprovada`, 'shop-preview-stage-art')}</div>`
        : '')
      + `<div class="shop-preview-stage shop-preview-bar-stage">${barHtml}</div>
        <div class="shop-preview-contexts">
          <span>👥 Contatos: ${barHtml}</span><span>💬 Conversa: ${barHtml}</span>
        </div>
        <p class="muted">${bar.id === 'halloween'
          ? 'A arte Halloween aprovada, igualzinha: abóbora acesa, lua cheia, castelo, ' +
            'fantasma e o ChamaAí pingando — doces ou travessuras? 🎃👑 '
          : bar.id === 'natal'
          ? 'A arte Natal aprovada, igualzinha: gorro, Natal ChamaAí dourado e ' +
            'vermelho, guirlanda e luzinhas — uso sazonal de 24 a 28 de dezembro, ' +
            'wilton/Ana/VIPs sempre. 🎄👑 '
          : bar.id === 'ano-novo'
          ? 'A arte Ano Novo aprovada, igualzinha: Ano Novo ChamaAí dourado, ' +
            'taça, fogos e relógio da meia-noite — uso sazonal de 31 de dezembro ' +
            'a 2 de janeiro, wilton/Ana/VIPs sempre. 🎆👑 '
          : bar.pack
          ? 'A arte Anime aprovada, igualzinha nas pontas, com o seu apelido no centro. 🎌 '
          : ''}Aparece atrás do seu nome no cartão, nos contatos, na conversa e no grupo, brilhando. 🏷️</p>`
      + (liberado
        ? `<button type="button" class="btn${emUso ? '' : ' primary'} shop-buy" data-shop-name-bar="${bar.id}" ${emUso ? 'disabled' : ''}>${emUso ? '✅ Barra em uso' : '🏷️ Usar barra'}</button>`
        : bar.missionOnly
        ? '<button type="button" class="btn shop-buy" data-shop-missions="1">🎯 Fazer missões</button>'
        : owned
        ? shopOwnedButton(`✅ Comprado · libera ${seasonalInfo(bar) ? seasonalInfo(bar).short : '24–28 dez'} ${seasonalInfo(bar) ? seasonalInfo(bar).icon : '🎄'}`)
        : bar.packOnly ? shopPackOnlyBuyButton()
        : shopBuyButton(`barra-nome:${bar.id}`, `barra ${bar.label}`, bar.price));
  }

  if (kind === 'premium') {
    const e = premiumEmojiById(id);
    if (!e) return null;
    const owned = !!(Array.isArray(me.ownedPremiumEmojis) && me.ownedPremiumEmojis.includes(e.id));
    const liberado = canUsePremiumEmoji(e);
    return shopPreviewHead(e.label, 'Emoji Premium animado · manda grande e se mexendo na conversa',
      shopBadge(owned, e.price))
      + `<div class="shop-preview-stage">${artImg(e.file, e.label,
          `shop-preview-stage-art premium-anim-${e.animation}`)}</div>
        <p class="muted">Ele se mexe assim na conversa (animação ${esc(e.animation)}). ` +
        `Emoji comum continua grátis pra todo mundo. 👑</p>`
      + (liberado
        ? shopOwnedButton(owned && !hasFullAccess() ? '✅ Comprado' : '✅ Liberado')
        : shopBuyButton(`premium:${e.id}`, e.label, e.price));
  }

  if (kind === 'wink') {
    const kit = WINK_KITS.find((k) => k.id === id);
    if (!kit) return null;
    const items = WINKS.filter((w) => w.kit === id);
    const owned = !!(Array.isArray(me.ownedWinks) && me.ownedWinks.includes(kit.id));
    const liberado = hasFullAccess() || owned;
    const grid = items.map((w) => `<button type="button" class="shop-preview-sticker"
        data-shop-preview-wink="${esc(w.id)}" aria-label="Ver o wink ${esc(w.label)} em tela cheia">
        <span class="shop-preview-wink-icon" aria-hidden="true">${w.icon}</span>
        <small>${esc(w.label)}</small></button>`).join('');
    return shopPreviewHead(kit.label,
      `Pasta com ${items.length} winks animados · ${esc(kit.blurb || 'tela cheia 🔥')} · paga uma vez, ganha todos`,
      shopBadge(owned, kit.price, liberado))
      + `<p class="muted">Toque num wink pra ver ele em tela cheia, do jeitinho que a pessoa recebe. ` +
        `Ver pode sempre — mandar só quem tem a pasta. 💋</p>
        <h3 class="shop-preview-inside">🎁 Todos os ${items.length} da pasta</h3>
        <div class="shop-preview-grid">${grid}</div>`
      + (liberado
        ? shopOwnedButton(owned && !hasFullAccess() ? '✅ Comprado — já está nos winks' : '✅ Liberado — já está nos winks')
        : shopBuyButton(`wink:${kit.id}`, `pasta ${kit.label}`, kit.price));
  }

  if (kind === 'borda-nivel' || kind === 'borda-influencer' || kind === 'borda-estado' || kind === 'borda') {
    const chosenBorder = me.chosenBorder >= 1 && me.chosenBorder <= 6 ? me.chosenBorder : null;
    const chosenUf = stateBorderOf(me);
    const infInUse = influencerBorderOf(me);
    const premiumInUse = premiumBorderOf(me);
    let title; let sub; let badge; let fake; let note; let actions;
    if (kind === 'borda-nivel') {
      const n = Number(id);
      if (!(n >= 1 && n <= 6)) return null;
      const locked = !hasFullAccess() && n > myLevel;
      const emUso = !chosenUf && !infInUse && !premiumInUse
        && (chosenBorder === n || (chosenBorder === null && borderOf(me) === n));
      title = `${n === 6 ? '👑 ' : ''}Borda ${LEVEL_NAMES[n]}`;
      sub = `Borda de nível ${n} · ${LEVEL_POINTS[n - 1]} pontos nas missões · grátis, não vende`;
      badge = locked
        ? `<span class="shop-badge preco">🔒 Nível ${n}</span>`
        : '<span class="shop-badge liberado">✅ Desbloqueada</span>';
      fake = { ...me, border: n, stateBorder: null, influencerBorder: 0, premiumBorder: null };
      note = n >= 5
        ? 'É assim que sua foto fica com esta borda — brilhando e se mexendo. Quem desbloqueou várias pode escolher qual usar. 🖼️'
        : 'É assim que sua foto fica com esta borda, em todo lugar onde seu apelido aparece. Quem desbloqueou várias pode escolher qual usar. 🖼️';
      actions = locked
        ? '<button type="button" class="btn shop-buy" data-shop-missions="1">🎯 Fazer missões</button>'
        : `<button type="button" class="btn${emUso ? '' : ' primary'} shop-buy" data-shop-border="${n}" ${emUso ? 'disabled' : ''}>${emUso ? '✅ Borda em uso' : '🖼️ Usar esta borda'}</button>`;
      return shopPreviewHead(title, sub, badge)
        + `<div class="shop-preview-stage"><span class="avatar shop-preview-border lvl-${n}">${avatarHtml(fake)}</span>
            <div class="shop-preview-stage-label">${esc(me.nickname || '')} · Nv ${n} ${esc(LEVEL_NAMES[n])}</div></div>
          <p class="muted">${note}</p>` + actions;
    }
    if (kind === 'borda-influencer') {
      const b = influencerBorderByLevel(Number(id));
      if (!b) return null;
      const locked = b.level > myInfluencerUnlocked();
      const emUso = infInUse === b.level;
      fake = { ...me, stateBorder: null, influencerBorder: b.level, premiumBorder: null };
      return shopPreviewHead(`${b.icon} Nv ${b.level} ${b.name}`,
        `Borda influencer 👑✨ · só VIP · destrava com ${b.invites} convidados pelo seu link 🎁` +
        (isVipMe() ? ` (você tem ${myInvitedCount()})` : '') + ' · não vende, tem que suar divulgando',
        locked
          ? `<span class="shop-badge preco">🔒 ${isVipMe() ? `${Math.min(myInvitedCount(), b.invites)}/${b.invites} convidados` : 'Só VIP 👑'}</span>`
          : '<span class="shop-badge liberado">✅ Desbloqueada</span>')
        + `<div class="shop-preview-stage"><span class="avatar shop-preview-border ${levelClass(fake)}">${avatarHtml(fake)}</span>
            <div class="shop-preview-stage-label">${esc(me.nickname || '')} · 👑 Inf. Nv ${b.level}</div></div>
          <p class="muted">Coroa em relevo bem brilhosa em cima da foto${b.level >= 5 ? ', com brilho girando' : ''}` +
          `${b.level === 6 ? ' e a borda animada do último nível 🔥' : ''}. É assim que todo mundo te vê. 👑✨</p>`
        + (locked
          ? `<button type="button" class="btn shop-buy" data-shop-influencer-locked="${b.level}">👑 Divulgar pra liberar</button>`
          : `<button type="button" class="btn${emUso ? '' : ' primary'} shop-buy" data-shop-influencer-border="${b.level}" ${emUso ? 'disabled' : ''}>${emUso ? '✅ Borda em uso' : '👑 Usar esta borda'}</button>`);
    }
    if (kind === 'borda-estado') {
      const s = stateBorderByUf(id);
      if (!s) return null;
      const locked = !ownedStateBorders().includes(s.uf);
      const regUf = registrationStateBorder();
      const emUso = chosenUf === s.uf && !infInUse && !premiumInUse;
      fake = { ...me, stateBorder: s.uf, influencerBorder: 0, premiumBorder: null };
      return shopPreviewHead(`${s.symbol} Borda do ${s.name}`,
        `Borda do estado (${s.uf}) · brinde único da região do cadastro 📍 · não vende`,
        locked
          ? `<span class="shop-badge preco">${regUf ? '🔒 Única do cadastro' : '🔒 Coloque sua cidade'}</span>`
          : '<span class="shop-badge liberado">🎁 A sua</span>')
        + `<div class="shop-preview-stage"><span class="avatar shop-preview-border ${levelClass(fake)}">${avatarHtml(fake)}</span>
            <div class="shop-preview-stage-label">${esc(me.nickname || '')} · ${s.uf}</div></div>
          <p class="muted">Anel nas cores do ${esc(s.name)} com o selo ${s.uf} na foto. ` +
          `A primeira cidade/estado do perfil define a sua e trava — mudar a cidade depois não libera outra. 🇧🇷</p>`
        + (locked
          ? `<button type="button" class="btn shop-buy" data-shop-state-locked="${s.uf}">${regUf ? '🔒 Borda única' : '📍 Ganhar de brinde'}</button>`
          : `<button type="button" class="btn${emUso ? '' : ' primary'} shop-buy" data-shop-state-border="${s.uf}" ${emUso ? 'disabled' : ''}>${emUso ? '✅ Borda em uso' : '🖼️ Usar esta borda'}</button>`);
    }
    const b = PAID_BORDERS.find((x) => x.id === id);
    if (!b) return null;
    const owned = !!(Array.isArray(me.ownedBorders) && me.ownedBorders.includes(b.id));
    const liberado = canUsePaidBorder(b);
    const emUso = premiumInUse === b.id;
    fake = { ...me, stateBorder: null, influencerBorder: 0, premiumBorder: b.id };
    const halloween = b.id === 'halloween';
    const natal = b.id === 'natal';
    const anoNovo = b.id === 'ano-novo';
    const season = seasonalInfo(b);
    return shopPreviewHead(b.label,
      season
        ? `Borda Premium ${season.icon}👑 · vem no ${season.pack} (borda + fundo + barra do nome) ou avulsa · uso ${season.short}`
        : b.missionOnly
        ? `Borda Primavera 🌸🦋 · Pacote Primavera só por missão: ${PRIMAVERA_MISSION_TEXT} (${primaveraProgressText()}) — não vende`
        : halloween
        ? 'Borda Premium 🎃👑 · vem na Pasta Halloween (borda + fundo + barra do nome + caveira) ou avulsa'
        : b.packOnly
        ? 'Borda Premium 🌌👑 · só vem no Pacote Galáxia Premium completo (tema + borda + barra + capa)'
        : b.pack
        ? `Borda Premium 🎌👑 · vem no ${b.pack} completo ou avulsa`
        : 'Borda Premium 🏎️👑 · vem no Pacote Carros Premium (wink + fundo + borda) ou avulsa',
      b.missionOnly ? (liberado ? '<span class="shop-badge liberado">✅ Missão completa</span>' : '<span class="shop-badge preco">🎯 Missão Primavera</span>') : b.packOnly && !liberado ? shopPackOnlyBadge() : shopBadge(owned, b.price, liberado && !owned))
      + `<div class="shop-preview-stage"><span class="avatar shop-preview-border ${levelClass(fake)}">${avatarHtml(fake)}</span>
          <div class="shop-preview-stage-label">${esc(me.nickname || '')} · ${b.icon}👑 edição premium</div></div>
        <p class="muted">${natal
          ? 'A imagem aprovada, igualzinha: guirlanda, bolas vermelhas e douradas, presentes e Borda Natal ChamaAí em volta da sua foto, uso sazonal de 24 a 28 de dezembro, wilton/Ana/VIPs sempre — '
          : anoNovo
          ? 'A imagem aprovada, igualzinha: fogos, balões dourados e azuis, taças, relógio da meia-noite e Feliz Ano Novo 2027 ChamaAí em volta da sua foto, uso sazonal de 31 de dezembro a 2 de janeiro, wilton/Ana/VIPs sempre — '
          : halloween
          ? 'A imagem aprovada, igualzinha: ChamaAí em chamas, HALLOWEEN pingando, lua, teias, caveiras e abóboras acesas em volta da sua foto — '
          : b.missionOnly
          ? 'A imagem aprovada, igualzinha: guirlanda de flores rosas, margaridas, lavanda, hortênsias, borboletas e laço em volta da sua foto — '
          : b.packOnly
          ? 'A imagem aprovada, igualzinha: anel de nebulosa roxa, azul e rosa com estrelas e planeta em volta da sua foto — '
          : b.pack
          ? 'A moldura Anime aprovada, igualzinha, ao redor da sua foto — sem fundo, só a arte abraçando a foto. 🎌 '
          : 'Igual à amostra: anel de carbono preto com fogo laranja, xadrez de corrida, velocímetro, chamas, fumaça e o carrão soltando poeira embaixo com o ChamaAí — '}`
      + `é assim que todo mundo te vê, em todo lugar onde seu apelido aparece. ${season ? season.icon : halloween ? '🎃' : b.missionOnly ? '🌸🦋' : b.packOnly ? '🌌' : b.pack ? '🎌' : '🏎️💨'}</p>`
      + (liberado
        ? `<button type="button" class="btn${emUso ? '' : ' primary'} shop-buy" data-shop-premium-border="${b.id}" ${emUso ? 'disabled' : ''}>${emUso ? '✅ Borda em uso' : `${b.icon} Usar esta borda`}</button>`
        : b.missionOnly
        ? '<button type="button" class="btn shop-buy" data-shop-missions="1">🎯 Fazer missões</button>'
        : owned
        ? shopOwnedButton(`✅ Comprado · libera ${season ? season.short : '24–28 dez'} ${season ? season.icon : '🎄'}`)
        : b.packOnly ? shopPackOnlyBuyButton()
        : shopBuyButton(`borda:${b.id}`, `borda ${b.label}`, b.price));
  }

  if (kind === 'efeito') {
    const e = photoEffectById(id)
      || PAID_PHOTO_EFFECTS.find((x) => x.id === id);
    if (!e) return null;
    const effectsUnlocked = !!(me.photoEffectsUnlocked || me.fullAccessUnlocked);
    const ownedEffects = me.ownedPhotoEffects || [];
    let badge; let actions; let sub; let note;
    const canvas = (effectId) =>
      `<canvas class="shop-preview-fx" width="640" height="480" data-shop-fx="${esc(effectId)}"
        aria-label="Prévia do efeito na foto"></canvas>`;
    if (e.seasonal) {
      const win = seasonalPhotoEffectWindow(e);
      const liberado = effectsUnlocked || seasonalPhotoEffectOpen(e);
      sub = `Efeito sazonal · grátis de ${win.seasonLabel} · na foto e na câmera`;
      badge = liberado
        ? '<span class="shop-badge liberado">✅ Liberado na época</span>'
        : `<span class="shop-badge preco">🔒 Libera ${esc(win.opensLabel)}</span>`;
      note = 'É assim que o efeito fica por cima da foto. Fora da época ele tranca de novo — cada evento só nos seus dias. 🎄';
      actions = liberado
        ? '<button type="button" class="btn primary shop-buy" data-shop-photos="1">📷 Usar em Fotos</button>'
        : `<button type="button" class="btn shop-buy" disabled>🔒 ${esc(win.shortLabel)}</button>`;
      return shopPreviewHead(`${e.icon} ${e.label}`, sub, badge)
        + `<div class="shop-preview-stage">${canvas(e.id)}</div><p class="muted">${note}</p>` + actions;
    }
    if (e.premium && e.faceFolder) {
      const folder = PHOTO_EFFECTS.filter((x) => x.faceFolder === e.faceFolder);
      const owned = ownedEffects.includes(e.id);
      const liberado = hasFullAccess() || owned;
      const grid = folder.map((x) => `<button type="button" class="shop-preview-sticker"
          data-shop-preview-effect="${esc(x.id)}" aria-label="Ver o efeito ${esc(x.label)}">
          <span class="shop-preview-wink-icon" aria-hidden="true">${x.icon}</span>
          <small>${esc(x.label)}</small></button>`).join('');
      const halloweenFolder = e.faceFolder === 'halloween-rosto';
      return shopPreviewHead(e.folderLabel,
        halloweenFolder
          ? 'Pasta Halloween 🎃: borda + fundo + barra do nome das imagens aprovadas + efeito caveira grudado no rosto · vende a pasta completa ou cada item no varejo'
          : `Pasta com ${folder.length} efeito${folder.length > 1 ? 's' : ''} grudado${folder.length > 1 ? 's' : ''} no rosto · videochamada, câmera e foto · vende só a pasta`,
        liberado && !owned
          ? '<span class="shop-badge liberado">✅ Liberado</span>'
          : owned ? '<span class="shop-badge comprado">✅ Comprado</span>'
          : `<span class="shop-badge preco">🔒 👑 ${esc(e.folderPrice)}</span>`)
        + `<div class="shop-preview-stage">${canvas(e.id)}
            <div class="shop-preview-stage-label" id="shop-preview-fx-label">${esc(e.label)}</div></div>
          <p class="muted">O efeito agarra no rosto e acompanha quando você vira a cara. ` +
          (halloweenFolder
            ? 'A borda, o fundo e a barra do nome são as imagens aprovadas, igualzinhas. Toque pra ver cada um. 🎃</p>'
            : 'Toque num efeito da pasta pra ver ele na foto de exemplo. 👼</p>')
          + `<h3 class="shop-preview-inside">🎁 O que vem na pasta</h3>
          <div class="shop-preview-grid">${halloweenFolder
            ? `<button type="button" class="shop-preview-sticker" data-shop-preview-open="borda:halloween" aria-label="Ver a borda Halloween">${shopPreviewMini('borda:halloween')}<small>🎃 Borda Halloween</small></button>`
              + `<button type="button" class="shop-preview-sticker" data-shop-preview-open="fundo:halloween" aria-label="Ver o fundo Halloween">${shopPreviewMini('fundo:halloween')}<small>🎃 Fundo Halloween</small></button>`
              + `<button type="button" class="shop-preview-sticker" data-shop-preview-open="barra-nome:halloween" aria-label="Ver a barra do nome Halloween">${shopPreviewMini('barra-nome:halloween')}<small>🎃 Barra do nome</small></button>`
            : ''}${grid}</div>`
        + (liberado
          ? '<button type="button" class="btn primary shop-buy" data-shop-photos="1">📷 Usar em Fotos</button>'
          : shopBuyButton(`pacote:${e.faceFolder}`, e.folderLabel, e.folderPrice));
    }
    if (e.premium) {
      const owned = ownedEffects.includes(e.id);
      const liberado = (e.packOnly ? hasFullAccess() : effectsUnlocked) || owned;
      return shopPreviewHead(`${e.icon} ${e.label}`,
        e.packOnly
          ? (e.id === 'premium-galaxia-real'
            ? 'Efeito do 🌌 Pacote Galáxia Premium · lua pulsando, Saturno girando + chuva de meteoros · foto, câmera, chamada e live'
            : 'Efeito do 🌌 Pacote Galáxia Premium · lua e Saturno reais, brilhos finos · foto, câmera, chamada e live')
          : 'Efeito Premium de câmera · vendido por unidade · foto, câmera e chamada',
        liberado && !owned
          ? '<span class="shop-badge liberado">✅ Liberado</span>'
          : owned ? '<span class="shop-badge comprado">✅ Comprado</span>'
          : e.packOnly ? shopPackOnlyBadge()
          : `<span class="shop-badge preco">🔒 👑 ${esc(e.price)}</span>`)
        + `<div class="shop-preview-stage">${canvas(e.id)}</div>
          <p class="muted">${e.packOnly
            ? (e.id === 'premium-galaxia-real'
              ? 'Lua de verdade com brilho que vai e volta, Saturno girando devagar e, de vez em quando, chuva de meteoros. Só vem no pacote completo — não vende separado. 🌠'
              : 'Lua de verdade com crateras e Saturno real com anéis de gelo girando devagar, igual à amostra. Só vem no pacote completo — não vende separado. 🌌')
            : 'É assim que o efeito fica por cima da foto, se mexendo de leve. ✨'}</p>`
        + (liberado
          ? '<button type="button" class="btn primary shop-buy" data-shop-photos="1">📷 Usar em Fotos</button>'
          : e.packOnly ? shopPackOnlyBuyButton()
          : shopBuyButton(`efeito:${e.id}`, `efeito ${e.label}`, e.price));
    }
    const locked = !effectsUnlocked && myLevel < (e.minLevel || 1);
    return shopPreviewHead(`${e.icon} ${e.label}`,
      `Efeito de foto · ${e.minLevel <= 1 ? 'grátis pra todo mundo' : `desbloqueia no nível ${e.minLevel} ${LEVEL_NAMES[e.minLevel]}`} · não vende`,
      locked
        ? `<span class="shop-badge preco">🔒 Nível ${e.minLevel} · ${esc(LEVEL_NAMES[e.minLevel])}</span>`
        : `<span class="shop-badge liberado">✅ ${e.minLevel <= 1 ? 'Grátis' : 'Desbloqueado'}</span>`)
      + `<div class="shop-preview-stage">${canvas(e.id)}</div>
        <p class="muted">${e.id === 'coroa-flores'
          ? 'Fundo todo de flores atrás de você, com chuva de pétalas raras na frente — sem arco. 🌸'
          : 'É assim que o efeito fica por cima da foto, se mexendo de leve. 📷'}</p>`
      + (locked
        ? '<button type="button" class="btn shop-buy" data-shop-missions="1">🎯 Fazer missões</button>'
        : '<button type="button" class="btn primary shop-buy" data-shop-photos="1">📷 Usar em Fotos</button>');
  }
  return null;
}
// Foto de exemplo da prévia de efeito: paisagem + rostinho desenhados
// aqui mesmo (sem foto de ninguém), efeito por cima se mexendo.
function paintShopPreviewFx() {
  const canvas = document.querySelector('#shop-preview-body canvas[data-shop-fx]');
  if (!canvas || !canvas.getContext) return;
  const ctx = canvas.getContext('2d');
  const w = canvas.width; const h = canvas.height;
  const draw = (phase) => {
    if (canvas.dataset.shopFx === 'coroa-flores') {
      // Prévia honesta do fundo: flores atrás, pessoa na frente,
      // pétalas caindo e nada de arco.
      if (flowerBackgroundImg) {
        drawCoverImage(ctx, flowerBackgroundImg,
          flowerBackgroundImg.naturalWidth, flowerBackgroundImg.naturalHeight, w, h);
      } else {
        loadFlowerEffect();
        ctx.fillStyle = '#f7c8d8'; ctx.fillRect(0, 0, w, h);
      }
      const cx = w / 2; const cy = h * 0.52; const r = Math.min(w, h) * 0.21;
      ctx.fillStyle = '#f2c49b';
      ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#4a2c14';
      ctx.beginPath(); ctx.arc(cx, cy - r * 0.55, r * 0.92, Math.PI, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#263238';
      for (const dx of [-0.36, 0.36]) {
        ctx.beginPath(); ctx.arc(cx + r * dx, cy - r * 0.08, r * 0.09, 0, Math.PI * 2); ctx.fill();
      }
      ctx.strokeStyle = '#b3543f'; ctx.lineWidth = Math.max(3, r * 0.07); ctx.lineCap = 'round';
      ctx.beginPath(); ctx.arc(cx, cy + r * 0.28, r * 0.42, Math.PI * 0.15, Math.PI * 0.85); ctx.stroke();
      try { drawPhotoEffect(ctx, w, h, 'coroa-flores', { phase }); } catch { /* prévia é bônus */ }
      return;
    }
    const sky = ctx.createLinearGradient(0, 0, 0, h);
    sky.addColorStop(0, '#0e7490'); sky.addColorStop(0.55, '#0d4a4f'); sky.addColorStop(1, '#052e2b');
    ctx.fillStyle = sky; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#ffd54d';
    ctx.beginPath(); ctx.arc(w * 0.82, h * 0.18, 34, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = 'rgba(0,200,83,.55)';
    ctx.beginPath(); ctx.ellipse(w * 0.2, h * 1.02, w * 0.55, h * 0.34, 0, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = 'rgba(0,150,60,.65)';
    ctx.beginPath(); ctx.ellipse(w * 0.85, h * 1.05, w * 0.5, h * 0.3, 0, 0, Math.PI * 2); ctx.fill();
    // Rostinho de exemplo no centro (efeito de rosto gruda nele).
    const cx = w / 2; const cy = h * 0.52; const r = Math.min(w, h) * 0.21;
    ctx.fillStyle = '#f2c49b';
    ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#4a2c14';
    ctx.beginPath(); ctx.arc(cx, cy - r * 0.55, r * 0.92, Math.PI, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#263238';
    for (const dx of [-0.36, 0.36]) {
      ctx.beginPath(); ctx.arc(cx + r * dx, cy - r * 0.08, r * 0.09, 0, Math.PI * 2); ctx.fill();
    }
    ctx.strokeStyle = '#b3543f'; ctx.lineWidth = Math.max(3, r * 0.07); ctx.lineCap = 'round';
    ctx.beginPath(); ctx.arc(cx, cy + r * 0.28, r * 0.42, Math.PI * 0.15, Math.PI * 0.85); ctx.stroke();
    ctx.fillStyle = 'rgba(255,140,160,.55)';
    for (const dx of [-0.62, 0.62]) {
      ctx.beginPath(); ctx.ellipse(cx + r * dx, cy + r * 0.3, r * 0.2, r * 0.12, 0, 0, Math.PI * 2); ctx.fill();
    }
    try { drawPhotoEffect(ctx, w, h, canvas.dataset.shopFx, { phase }); } catch { /* prévia é bônus */ }
  };
  cancelAnimationFrame(shopPreviewFxRaf);
  if (reducedMotion()) { draw(0); return; }
  const started = performance.now();
  const tick = (now) => {
    if (!document.body.contains(canvas) || $('shop-preview').classList.contains('hidden')) return;
    draw(((now - started) / 2600) % 1);
    shopPreviewFxRaf = requestAnimationFrame(tick);
  };
  shopPreviewFxRaf = requestAnimationFrame(tick);
}
function fillShopPreviewMusic() {
  const box = document.querySelector('#shop-preview-body [data-shop-preview-music]');
  const stage = $('music-stage');
  if (!box || !stage) return;
  const clone = stage.cloneNode(true);
  clone.removeAttribute('id');
  clone.querySelectorAll('[id]').forEach((el) => el.removeAttribute('id'));
  clone.className = `music-stage theme-${box.dataset.shopPreviewMusic} shop-preview-music-stage`;
  box.appendChild(clone);
}
function renderShopPreview() {
  const modal = $('shop-preview');
  const body = $('shop-preview-body');
  if (!modal || !body || !shopPreviewStack.length) return;
  const key = shopPreviewStack[shopPreviewStack.length - 1];
  const html = shopPreviewHtml(key);
  if (!html) { closeShopPreviewDom(); return; }
  const card = modal.querySelector('.shop-preview-card');
  const scroll = card ? card.scrollTop : 0;
  body.innerHTML = html;
  const title = body.querySelector('.shop-preview-stage-title');
  $('shop-preview-title').textContent = title ? title.textContent : 'Prévia 👀';
  if (card) card.scrollTop = scroll;
  fillShopPreviewMusic();
  paintShopPreviewFx();
}
function openShopPreview(key) {
  if (!key || !shopPreviewHtml(key)) return;
  shopPreviewStack = [key];
  $('shop-preview').classList.remove('hidden');
  renderShopPreview();
  const card = document.querySelector('#shop-preview .shop-preview-card');
  if (card) card.scrollTop = 0;
  navPushSnapshot();
  const closeBtn = $('shop-preview-close');
  if (closeBtn) closeBtn.focus();
}
function closeShopPreviewDom() {
  cancelAnimationFrame(shopPreviewFxRaf);
  shopPreviewStack = [];
  const modal = $('shop-preview');
  if (modal) modal.classList.add('hidden');
}
function closeShopPreview() {
  navBackOr(closeShopPreviewDom,
    (cur, prev) => cur.layers.includes('shop-preview')
      && !prev.layers.includes('shop-preview'));
  // navBackOr pelo histórico fecha via restauração; sem entrada,
  // o fallback já fechou. Garante o DOM limpo nos dois caminhos
  // quando a restauração não rodou (ex.: já estava fechado).
  if ($('shop-preview').classList.contains('hidden')) shopPreviewStack = [];
}
function shopPreviewBack() {
  if (shopPreviewStack.length > 1) {
    shopPreviewStack.pop();
    renderShopPreview();
    const card = document.querySelector('#shop-preview .shop-preview-card');
    if (card) card.scrollTop = 0;
    return;
  }
  closeShopPreview();
}

function renderShop() {
  renderShopTop();
  const stickersBox = $('shop-stickers');
  if (!stickersBox) return;
  const me = state.me;
  const myLevel = levelOf(me);

  // 📣 Figurinhas: só as pastas pagas, com prévia de 4 figurinhas.
  stickersBox.innerHTML = paidStickerKits().map((kit) => {
    const items = STICKERS.filter((s) => s.kit === kit.id);
    const owned = ownsStickerKit(kit);
    const liberado = canUseStickerKit(kit);
    const preview = items.slice(0, 4).map((s) =>
      stickerArt(s, s.animation ? `sticker-anim sticker-anim-${s.animation}` : '')).join('');
    const sample = items.some((s) => s.sample)
      ? '<span class="shop-sub">🎁 1 figurinha grátis de amostra</span>' : '';
    return `<article class="shop-card" data-shop-preview="figurinhas:${kit.id}" tabindex="0" role="button" aria-label="Ver prévia da pasta ${esc(kit.label)}">
      <div class="shop-preview">${preview}</div>
      <div class="shop-name">${esc(kit.label)}</div>
      <span class="shop-sub">${items.length} figurinhas${kit.animated ? ' animadas' : ''} · pasta</span>${sample}
      ${shopBadge(owned, kit.price, liberado)}
      ${liberado
        ? shopOwnedButton(owned && !hasFullAccess() ? '✅ Comprado — já está no 😀' : '✅ Liberado — já está no 😀')
        : shopBuyButton(`figurinhas:${kit.id}`, `pasta ${kit.label}`, kit.price)}
    </article>`;
  }).join('');

  // ✨ Signos por UNIDADE (não é pasta): 12 itens, mesmo valor pra
  // todos; o do aniversário é presente 🎂, comprou um não libera outro.
  const signosBox = $('shop-signos');
  if (signosBox) signosBox.innerHTML = signoStickers().map((s) => {
    const owned = ownsSigno(s);
    const gift = isGiftSigno(s);
    const liberado = canUseSignoSticker(s);
    return `<article class="shop-card" data-shop-preview="signo:${s.signo}" tabindex="0" role="button" aria-label="Ver prévia do signo ${esc(s.label)}">
      ${artImg(s.file, s.label, 'shop-signo-img')}
      <div class="shop-name">${esc(s.label)}</div>
      <span class="shop-sub">Figurinha de signo · unidade${gift ? ' · 🎂 presente do seu aniversário' : ''}</span>
      ${hasPremiumStickers()
        ? '<span class="shop-badge liberado">✅ Liberado</span>'
        : (owned
          ? '<span class="shop-badge comprado">✅ Comprado</span>'
          : (gift
            ? '<span class="shop-badge liberado">🎂 Presente</span>'
            : `<span class="shop-badge preco">🔒 ${esc(SIGNO_PRICE)}</span>`))}
      ${liberado
        ? shopOwnedButton(owned && !hasFullAccess() ? '✅ Comprado — já está no 😀'
          : (gift && !hasFullAccess() ? '🎂 Presente — já está no 😀' : '✅ Liberado — já está no 😀'))
        : shopBuyButton(`signo:${s.signo}`, `signo ${s.label}`, SIGNO_PRICE)}
    </article>`;
  }).join('');

  // 🎨 Fundos premium: prévia do tema; liberado aplica no toque.
  const currentBg = me && backgroundById(me.background) ? me.background : 'azul-classico';
  $('shop-backgrounds').innerHTML = BACKGROUNDS.filter((bg) => bg.premium).map((bg) => {
    const owned = !!(me && Array.isArray(me.ownedBackgrounds) && me.ownedBackgrounds.includes(bg.id));
    const liberado = canUseBackground(bg);
    const emUso = currentBg === bg.id;
    return `<article class="shop-card" data-shop-preview="fundo:${bg.id}" tabindex="0" role="button" aria-label="Ver prévia do fundo ${esc(bg.label)}">
      <span class="bg-swatch shop-swatch bg-${bg.id}" aria-hidden="true"></span>
      <div class="shop-name">${bg.icon} ${esc(bg.label)}</div>
      <span class="shop-sub">${bg.missionOnly ? `Plano de fundo · Pacote Primavera 🌸🦋 só por missão: ${PRIMAVERA_MISSION_TEXT} (${primaveraProgressText()})` : `${bg.signo ? 'Signo do zodíaco · ' : ''}Plano de fundo${seasonalInfo(bg) ? ` · ${seasonalInfo(bg).pack} · ${seasonalInfo(bg).short}` : ''}`}</span>
      ${bg.missionOnly ? (liberado ? '<span class="shop-badge liberado">✅ Missão completa</span>' : '<span class="shop-badge preco">🎯 Missão Primavera</span>') : shopBadge(owned, bg.price)}
      ${liberado
        ? `<button type="button" class="btn${emUso ? '' : ' primary'} shop-buy" data-shop-background="${bg.id}" ${emUso ? 'disabled' : ''}>${emUso ? '✅ Fundo em uso' : '🎨 Aplicar fundo'}</button>`
        : bg.missionOnly
        ? '<button type="button" class="btn shop-buy" data-shop-missions="1">🎯 Fazer missões</button>'
        : owned
        ? shopOwnedButton(`✅ Comprado · libera ${seasonalInfo(bg) ? seasonalInfo(bg).short : '24–28 dez'} ${seasonalInfo(bg) ? seasonalInfo(bg).icon : '🎄'}`)
        : shopBuyButton(`fundo:${bg.id}`, `fundo ${bg.label}`, bg.price)}
    </article>`;
  }).join('');

  // 🖼️ Capas Premium avulsas (Anime 🎌): arte aprovada igual;
  // liberada aplica no toque, senão carrinho/Pix como o resto.
  const coversBox = $('shop-covers');
  if (coversBox) {
    coversBox.innerHTML = COVER_ART.filter((c) => c.premium && !c.packOnly).map((c) => {
      const owned = myOwnedCovers().includes(c.id);
      const liberado = canUseCoverBackground(c);
      const emUso = !!(me && me.coverBackground === c.id);
      return `<article class="shop-card" data-shop-preview="capa:${c.id}" tabindex="0" role="button" aria-label="Ver prévia da capa ${esc(c.label)}">
        ${c.art ? artImg(c.art, `Capa ${c.label}`, 'shop-swatch shop-cover-swatch') : `<span class="bg-swatch shop-swatch bg-${c.id}" aria-hidden="true"></span>`}
        <div class="shop-name">${c.icon} ${esc(c.label)}</div>
        <span class="shop-sub">Capa do perfil${c.pack ? ` · avulsa ou no ${c.pack}` : ''}</span>
        ${shopBadge(owned, c.price)}
        ${liberado
          ? `<button type="button" class="btn${emUso ? '' : ' primary'} shop-buy" data-shop-cover="${c.id}" ${emUso ? 'disabled' : ''}>${emUso ? '✅ Capa em uso' : '🖼️ Usar capa'}</button>`
          : shopBuyButton(`capa:${c.id}`, `capa ${c.label}`, c.price)}
      </article>`;
    }).join('');
  }

  // 🎵 Temas de música: vinil é base grátis; os outros 4 são premium.
  const musicThemesBox = $('shop-music-themes');
  if (musicThemesBox) {
    const currentTheme = currentMusicTheme().id;
    musicThemesBox.innerHTML = MUSIC_THEMES.filter((theme) => !theme.packOnly).map((theme) => {
      const owned = !!(me && Array.isArray(me.ownedMusicThemes) && me.ownedMusicThemes.includes(theme.id));
      const liberado = canUseMusicTheme(theme);
      const emUso = currentTheme === theme.id;
      return `<article class="shop-card" data-shop-preview="tema-musica:${theme.id}" tabindex="0" role="button" aria-label="Ver prévia do tema ${esc(theme.label)}">
        <span class="music-swatch shop-swatch theme-${theme.id}" aria-hidden="true">${theme.icon}</span>
        <div class="shop-name">${theme.icon} ${esc(theme.label)}</div>
        <span class="shop-sub">${theme.id === 'galaxia-premium' ? 'Tema do aplicativo todo 🌌 · início, contatos, fotos, missões, músicas, perfil e Loja' : `Tema do player de música${theme.mission ? ` · exclusivo de missão: ${esc(theme.missionText)}` : theme.premium ? '' : ' · base grátis'}`}</span>
        ${theme.mission ? (liberado ? '<span class="shop-badge liberado">✅ Missão completa</span>' : '<span class="shop-badge preco">🎯 Missão</span>') : theme.premium ? shopBadge(owned, theme.price) : '<span class="shop-badge liberado">✅ Grátis</span>'}
        ${liberado
          ? `<button type="button" class="btn${emUso ? '' : ' primary'} shop-buy" data-shop-music-theme="${theme.id}" ${emUso ? 'disabled' : ''}>${emUso ? '✅ Tema em uso' : '🎵 Usar tema'}</button>`
          : theme.mission
          ? '<button type="button" class="btn shop-buy" data-shop-missions="1">🎯 Fazer missões</button>'
          : shopBuyButton(`tema-musica:${theme.id}`, `tema ${theme.label}`, theme.price)}
      </article>`;
    }).join('');
  }

  // 🔔 Toques de chamada: três grátis; premium por unidade.
  const ringtonesBox = $('shop-ringtones');
  if (ringtonesBox) {
    const currentTone = currentRingtone().id;
    ringtonesBox.innerHTML = RINGTONES.map((tone) => {
      const owned = !!(me && Array.isArray(me.ownedRingtones) && me.ownedRingtones.includes(tone.id));
      const liberado = canUseRingtone(tone);
      const emUso = currentTone === tone.id;
      return `<article class="shop-card" data-shop-preview="toque:${tone.id}" tabindex="0" role="button" aria-label="Ver prévia do toque ${esc(tone.label)}">
        <span class="shop-preview-mini-icon shop-swatch" aria-hidden="true">${tone.icon}</span>
        <div class="shop-name">${tone.icon} ${esc(tone.label)}</div>
        <span class="shop-sub">Toque de chamada${tone.premium ? '' : ' · grátis'}</span>
        ${tone.premium ? shopBadge(owned, tone.price) : '<span class="shop-badge liberado">✅ Grátis</span>'}
        <button type="button" class="btn small shop-buy" data-ringtone-preview="${tone.id}">▶️ Ouvir</button>
        ${liberado
          ? `<button type="button" class="btn${emUso ? '' : ' primary'} shop-buy" data-shop-ringtone="${tone.id}" ${emUso ? 'disabled' : ''}>${emUso ? '✅ Toque em uso' : '🔔 Usar toque'}</button>`
          : shopBuyButton(`toque:${tone.id}`, `toque ${tone.label}`, tone.price)}
      </article>`;
    }).join('');
  }

  // 🖼️ Molduras do cartão: destrava por seguidores ou compra direto.
  const framesBox = $('shop-card-frames');
  if (framesBox) {
    const currentFrame = currentCardFrame().id;
    framesBox.innerHTML = CARD_FRAMES.map((frame) => {
      const owned = !!(me && Array.isArray(me.ownedCardFrames) && me.ownedCardFrames.includes(frame.id));
      const liberado = canUseCardFrame(frame);
      const emUso = currentFrame === frame.id;
      return `<article class="shop-card" data-shop-preview="moldura:${frame.id}" tabindex="0" role="button" aria-label="Ver prévia da moldura ${esc(frame.label)}">
        <span class="frame-swatch shop-swatch card-frame frame-${frame.id} lvl-${levelOf(me)}" aria-hidden="true">${frame.icon}</span>
        <div class="shop-name">${frame.icon} ${esc(frame.label)}</div>
        <span class="shop-sub">Moldura do cartão de perfil${frame.premium ? ` · ou ${frame.followers} seguidores 👥` : ' · padrão grátis'}</span>
        ${frame.premium ? shopBadge(owned, frame.price, liberado) : '<span class="shop-badge liberado">✅ Grátis</span>'}
        ${liberado
          ? `<button type="button" class="btn${emUso ? '' : ' primary'} shop-buy" data-shop-card-frame="${frame.id}" ${emUso ? 'disabled' : ''}>${emUso ? '✅ Moldura em uso' : '🖼️ Usar moldura'}</button>`
          : shopBuyButton(`moldura:${frame.id}`, `moldura ${frame.label}`, frame.price)}
      </article>`;
    }).join('');
  }

  // 🏷️ Barras de nome: efeito atrás do apelido, mesma lógica.
  const barsBox = $('shop-name-bars');
  if (barsBox) {
    const currentBar = currentNameBar().id;
    const nick = ((me && me.nickname) || 'seu apelido').slice(0, 24);
    barsBox.innerHTML = NAME_BARS.filter((bar) => !bar.packOnly && !bar.missionOnly).map((bar) => {
      const owned = !!(me && Array.isArray(me.ownedNameBars) && me.ownedNameBars.includes(bar.id));
      const liberado = canUseNameBar(bar);
      const emUso = currentBar === bar.id;
      return `<article class="shop-card" data-shop-preview="barra-nome:${bar.id}" tabindex="0" role="button" aria-label="Ver prévia da barra ${esc(bar.label)}">
        <span class="name-bar-preview shop-name-bar-preview"><span class="nick name-bar name-bar-${bar.id} lvl-${levelOf(me)}">${esc(nick)}</span></span>
        <div class="shop-name">${bar.icon} ${esc(bar.label)}</div>
        <span class="shop-sub">Barra atrás do nome${seasonalInfo(bar) ? ` · ou no ${seasonalInfo(bar).pack} · ${seasonalInfo(bar).short}` : bar.shopOnly ? ` · ou no ${bar.pack || '🎃 Pasta Halloween'}` : bar.premium ? ` · ou ${bar.invites} convidados 🎁` : ' · padrão grátis'}</span>
        ${bar.premium ? shopBadge(owned, bar.price, liberado) : '<span class="shop-badge liberado">✅ Grátis</span>'}
        ${liberado
          ? `<button type="button" class="btn${emUso ? '' : ' primary'} shop-buy" data-shop-name-bar="${bar.id}" ${emUso ? 'disabled' : ''}>${emUso ? '✅ Barra em uso' : '🏷️ Usar barra'}</button>`
          : owned
          ? shopOwnedButton(`✅ Comprado · libera ${seasonalInfo(bar) ? seasonalInfo(bar).short : '24–28 dez'} ${seasonalInfo(bar) ? seasonalInfo(bar).icon : '🎄'}`)
          : shopBuyButton(`barra-nome:${bar.id}`, `barra ${bar.label}`, bar.price)}
      </article>`;
    }).join('');
  }

  // 👑 Emojis Premium animados.
  $('shop-premium').innerHTML = PREMIUM_EMOJIS.map((e) => {
    const owned = !!(me && Array.isArray(me.ownedPremiumEmojis) && me.ownedPremiumEmojis.includes(e.id));
    const liberado = canUsePremiumEmoji(e);
    return `<article class="shop-card shop-card-premium" data-shop-preview="premium:${e.id}" tabindex="0" role="button" aria-label="Ver prévia de ${esc(e.label)}">
      ${artImg(e.file, e.label, `shop-premium-img premium-anim-${e.animation}`)}
      <div class="shop-name">${esc(e.label)}</div>
      <span class="shop-sub">Emoji Premium animado</span>
      ${shopBadge(owned, e.price)}
      ${liberado
        ? shopOwnedButton(owned && !hasFullAccess() ? '✅ Comprado' : '✅ Liberado')
        : shopBuyButton(`premium:${e.id}`, e.label, e.price)}
    </article>`;
  }).join('');

  // Winks pagos em pasta (paga uma vez, ganha todos da pasta).
  const winksBox = $('shop-winks');
  if (winksBox) winksBox.innerHTML = WINK_KITS.map((kit) => {
    const items = WINKS.filter((w) => w.kit === kit.id);
    const owned = !!(me && Array.isArray(me.ownedWinks) && me.ownedWinks.includes(kit.id));
    const liberado = hasFullAccess() || owned;
    const preview = items.map((w) =>
      `<span class="shop-wink-preview" aria-hidden="true">${w.icon}</span>`).join('');
    return `<article class="shop-card" data-shop-preview="wink:${kit.id}" tabindex="0" role="button" aria-label="Ver prévia da pasta ${esc(kit.label)}">
      <div class="shop-preview">${preview}</div>
      <div class="shop-name">${esc(kit.label)}</div>
      <span class="shop-sub">${items.length} winks animados · pasta · ${esc(kit.blurb || 'tela cheia 🔥')}</span>
      ${shopBadge(owned, kit.price, liberado)}
      ${liberado
        ? shopOwnedButton(owned && !hasFullAccess() ? '✅ Comprado — já está nos winks' : '✅ Liberado — já está nos winks')
        : shopBuyButton(`wink:${kit.id}`, `pasta ${kit.label}`, kit.price)}
    </article>`;
  }).join('');

  // 🖼️ Bordas: nível (missão), influencer 👑✨ (só VIP, divulgação)
  // e estado (brinde único) + pagas futuras.
  const chosenBorder = me && me.chosenBorder >= 1 && me.chosenBorder <= 6 ? me.chosenBorder : null;
  const chosenUf = stateBorderOf(me);
  const infInUse = influencerBorderOf(me);
  const premiumInUse = premiumBorderOf(me);
  const borderPreview = (border) => {
    const fake = { ...(me || {}), border, stateBorder: null, influencerBorder: 0, premiumBorder: null };
    return `<span class="avatar border-preview shop-border-preview lvl-${border}">${avatarHtml(fake)}</span>`;
  };
  $('shop-borders').innerHTML = [1, 2, 3, 4, 5, 6].map((n) => {
    const locked = !hasFullAccess() && n > myLevel;
    const emUso = !chosenUf && !infInUse && !premiumInUse && (chosenBorder === n || (chosenBorder === null && borderOf(me) === n));
    return `<article class="shop-card" data-shop-preview="borda-nivel:${n}" tabindex="0" role="button" aria-label="Ver prévia da borda ${LEVEL_NAMES[n]}">
      ${borderPreview(n)}
      <div class="shop-name">${n === 6 ? '👑 ' : ''}${LEVEL_NAMES[n]}</div>
      <span class="shop-sub">Borda de nível ${n} · ${LEVEL_POINTS[n - 1]} pts</span>
      ${locked
        ? `<span class="shop-badge preco">🔒 Nível ${n}</span>`
        : '<span class="shop-badge liberado">✅ Desbloqueada</span>'}
      ${locked
        ? `<button type="button" class="btn shop-buy" data-shop-missions="1">🎯 Fazer missões</button>`
        : `<button type="button" class="btn${emUso ? '' : ' primary'} shop-buy" data-shop-border="${n}" ${emUso ? 'disabled' : ''}>${emUso ? '✅ Borda em uso' : '🖼️ Usar esta borda'}</button>`}
    </article>`;
  }).join('') + INFLUENCER_BORDERS.map((b) => {
    const locked = b.level > myInfluencerUnlocked();
    const emUso = infInUse === b.level;
    const fake = { ...(me || {}), stateBorder: null, influencerBorder: b.level, premiumBorder: null };
    return `<article class="shop-card" data-shop-preview="borda-influencer:${b.level}" tabindex="0" role="button" aria-label="Ver prévia da borda influencer ${esc(b.name)}">
      <span class="avatar border-preview shop-border-preview ${levelClass(fake)}">${avatarHtml(fake)}</span>
      <div class="shop-name">${b.icon} Nv ${b.level} ${esc(b.name)}</div>
      <span class="shop-sub">Borda influencer 👑✨ · só VIP · ${b.invites} convidados 🎁</span>
      ${locked
        ? `<span class="shop-badge preco">🔒 ${isVipMe() ? `${Math.min(myInvitedCount(), b.invites)}/${b.invites} convidados` : 'Só VIP 👑'}</span>`
        : '<span class="shop-badge liberado">✅ Desbloqueada</span>'}
      ${locked
        ? `<button type="button" class="btn shop-buy" data-shop-influencer-locked="${b.level}">👑 Divulgar pra liberar</button>`
        : `<button type="button" class="btn${emUso ? '' : ' primary'} shop-buy" data-shop-influencer-border="${b.level}" ${emUso ? 'disabled' : ''}>${emUso ? '✅ Borda em uso' : '👑 Usar esta borda'}</button>`}
    </article>`;
  }).join('') + STATE_BORDERS.map((s) => {
    const locked = !ownedStateBorders().includes(s.uf);
    const regUf = registrationStateBorder();
    const emUso = chosenUf === s.uf && !infInUse && !premiumInUse;
    const fake = { ...(me || {}), stateBorder: s.uf, influencerBorder: 0, premiumBorder: null };
    return `<article class="shop-card" data-shop-preview="borda-estado:${s.uf}" tabindex="0" role="button" aria-label="Ver prévia da borda do ${esc(s.name)}">
      <span class="avatar border-preview shop-border-preview ${levelClass(fake)}">${avatarHtml(fake)}</span>
      <div class="shop-name">${s.symbol} ${esc(s.name)}</div>
      <span class="shop-sub">Borda do estado · única, região do cadastro 📍</span>
      ${locked
        ? `<span class="shop-badge preco">${regUf ? '🔒 Única do cadastro' : '🔒 Coloque sua cidade'}</span>`
        : '<span class="shop-badge liberado">🎁 A sua</span>'}
      ${locked
        ? `<button type="button" class="btn shop-buy" data-shop-state-locked="${s.uf}">${regUf ? '🔒 Borda única' : '📍 Ganhar de brinde'}</button>`
        : `<button type="button" class="btn${emUso ? '' : ' primary'} shop-buy" data-shop-state-border="${s.uf}" ${emUso ? 'disabled' : ''}>${emUso ? '✅ Borda em uso' : '🖼️ Usar esta borda'}</button>`}
    </article>`;
  }).join('') + PAID_BORDERS.filter((b) => !b.packOnly && !b.missionOnly).map((b) => {
    const owned = !!(me && Array.isArray(me.ownedBorders) && me.ownedBorders.includes(b.id));
    const liberado = canUsePaidBorder(b);
    const emUso = premiumInUse === b.id;
    const fake = { ...(me || {}), stateBorder: null, influencerBorder: 0, premiumBorder: b.id };
    return `<article class="shop-card" data-shop-preview="borda:${b.id}" tabindex="0" role="button" aria-label="Ver prévia da borda ${esc(b.label)}">
      <span class="avatar border-preview shop-border-preview ${levelClass(fake)}">${avatarHtml(fake)}</span>
      <div class="shop-name">${esc(b.label)}</div>
      <span class="shop-sub">Borda Premium ${b.icon}👑 · ${seasonalInfo(b) ? `${seasonalInfo(b).pack} · ${seasonalInfo(b).short}` : b.pack ? b.pack : b.id === 'halloween' ? 'Pasta Halloween' : 'pacote Carros'} ou avulsa</span>
      ${shopBadge(owned, b.price, liberado && !owned)}
      ${liberado
        ? `<button type="button" class="btn${emUso ? '' : ' primary'} shop-buy" data-shop-premium-border="${b.id}" ${emUso ? 'disabled' : ''}>${emUso ? '✅ Borda em uso' : `${b.icon} Usar esta borda`}</button>`
        : owned
        ? shopOwnedButton(`✅ Comprado · libera ${seasonalInfo(b) ? seasonalInfo(b).short : '24–28 dez'} ${seasonalInfo(b) ? seasonalInfo(b).icon : '🎄'}`)
        : shopBuyButton(`borda:${b.id}`, `borda ${b.label}`, b.price)}
    </article>`;
  }).join('');

  // ✨ Efeitos de foto: grátis, por nível/missão e PREMIUM pagos por
  // unidade (wilton, 2026-12-10). Premium: cadeado + preço + comprar
  // honesto "em breve"; comprado ganha selo; dono/Ana/Jó liberado.
  const effectsUnlocked = !!(me && (me.photoEffectsUnlocked || me.fullAccessUnlocked));
  const ownedEffects = (me && me.ownedPhotoEffects) || [];
  $('shop-effects').innerHTML = PHOTO_EFFECTS.map((e) => {
    if (e.seasonal) {
      const win = seasonalPhotoEffectWindow(e);
      const liberado = effectsUnlocked || seasonalPhotoEffectOpen(e);
      return `<article class="shop-card" data-shop-preview="efeito:${e.id}" tabindex="0" role="button" aria-label="Ver prévia do efeito ${esc(e.label)}">
      <div class="shop-big-icon" aria-hidden="true">${e.icon}</div>
      <div class="shop-name">${esc(e.label)}</div>
      <span class="shop-sub">Efeito sazonal · grátis de ${esc(win.seasonLabel)}</span>
      ${liberado
        ? '<span class="shop-badge liberado">✅ Liberado na época</span>'
        : `<span class="shop-badge preco">🔒 Libera ${esc(win.opensLabel)}</span>`}
      ${liberado
        ? `<button type="button" class="btn primary shop-buy" data-shop-photos="1">📷 Usar em Fotos</button>`
        : `<button type="button" class="btn shop-buy" disabled>🔒 ${esc(win.shortLabel)}</button>`}
    </article>`;
    }
    if (e.premium) {
      const owned = ownedEffects.includes(e.id);
      // Pasta de rosto: só wilton/Ana/VIPs (fullAccess) ou quem
      // comprou a pasta — liberação antiga de efeitos não cobre.
      const liberado = (e.faceFolder || e.packOnly ? hasFullAccess() : effectsUnlocked) || owned;
      return `<article class="shop-card" data-shop-preview="efeito:${e.id}" tabindex="0" role="button" aria-label="Ver prévia do efeito ${esc(e.label)}">
      <div class="shop-big-icon" aria-hidden="true">${e.icon}</div>
      <div class="shop-name">${esc(e.label)}</div>
      <span class="shop-sub">${e.packOnly
        ? (e.id === 'premium-galaxia-real'
          ? '🌌 Pacote Galáxia Premium · lua pulsando, Saturno girando + chuva de meteoros'
          : '🌌 Pacote Galáxia Premium · lua e Saturno reais, brilhos finos')
        : e.callLiveOnly
        ? '🐉 Cara de dragão colada no rosto · só videochamada e live'
        : e.faceFolder
        ? `${esc(e.folderLabel)} · efeito grudado no rosto, chamada e foto`
        : 'Efeito Premium de câmera · unidade'}</span>
      ${liberado && !owned
        ? '<span class="shop-badge liberado">✅ Liberado</span>'
        : (owned
          ? '<span class="shop-badge comprado">✅ Comprado</span>'
          : (e.packOnly
            ? shopPackOnlyBadge()
            : `<span class="shop-badge preco">🔒 👑 ${esc(e.faceFolder ? e.folderPrice : e.price)}</span>`))}
      ${liberado
        ? (e.callLiveOnly
          ? '<button type="button" class="btn primary shop-buy" disabled>🎥 Usar na chamada/live</button>'
          : `<button type="button" class="btn primary shop-buy" data-shop-photos="1">📷 Usar em Fotos</button>`)
        : (e.packOnly
          ? shopPackOnlyBuyButton()
          : (e.faceFolder
            ? shopBuyButton(`pacote:${e.faceFolder}`, e.folderLabel, e.folderPrice)
            : shopBuyButton(`efeito:${e.id}`, `efeito ${e.label}`, e.price)))}
    </article>`;
    }
    const locked = !effectsUnlocked && myLevel < (e.minLevel || 1) && !(e.primavera && primaveraUnlocked());
    return `<article class="shop-card" data-shop-preview="efeito:${e.id}" tabindex="0" role="button" aria-label="Ver prévia do efeito ${esc(e.label)}">
      <div class="shop-big-icon" aria-hidden="true">${e.icon}</div>
      <div class="shop-name">${esc(e.label)}</div>
      <span class="shop-sub">${e.primavera ? 'Pacote Primavera 🌸🦋 · nível ou missão, não vende' : 'Efeito de foto'}</span>
      ${locked
        ? `<span class="shop-badge preco">🔒 Nível ${e.minLevel} · ${LEVEL_NAMES[e.minLevel]}</span>`
        : `<span class="shop-badge liberado">✅ ${e.minLevel <= 1 ? 'Grátis' : 'Desbloqueado'}</span>`}
      ${locked
        ? `<button type="button" class="btn shop-buy" data-shop-missions="1">🎯 Fazer missões</button>`
        : `<button type="button" class="btn primary shop-buy" data-shop-photos="1">📷 Usar em Fotos</button>`}
    </article>`;
  }).join('') + PAID_PHOTO_EFFECTS.map((e) => `<article class="shop-card" data-shop-preview="efeito:${e.id}" tabindex="0" role="button" aria-label="Ver prévia do efeito ${esc(e.label)}">
      <div class="shop-big-icon" aria-hidden="true">${e.icon}</div>
      <div class="shop-name">${esc(e.label)}</div>
      <span class="shop-sub">Efeito Premium</span>
      ${shopBadge(false, e.price)}
      ${hasFullAccess() ? shopOwnedButton('✅ Liberado') : shopBuyButton(`efeito:${e.id}`, `efeito ${e.label}`, e.price)}
    </article>`).join('');
  shopPreviewEnhanceCards($('tab-shop'));
  // Prévia aberta acompanha carrinho/aplicar sem fechar o quadro.
  if (!$('shop-preview').classList.contains('hidden') && shopPreviewStack.length) {
    renderShopPreview();
  }
}
// Toques da Loja: comprar (honesto, em breve), aplicar fundo/borda
// liberados e atalhos pra missões/fotos.
$('tab-shop').addEventListener('click', (ev) => {
  // Prévia 👀: fechar/voltar, abrir item do pacote, ver wink/efeito.
  if (ev.target.closest('#shop-preview-close')) { closeShopPreview(); return; }
  if (ev.target.closest('#shop-preview-back')) { shopPreviewBack(); return; }
  if (ev.target.id === 'shop-preview') { closeShopPreview(); return; }
  const previewOpen = ev.target.closest('[data-shop-preview-open]');
  if (previewOpen) {
    const key = previewOpen.dataset.shopPreviewOpen;
    if (!$('shop-preview').classList.contains('hidden') && shopPreviewStack.length) {
      if (shopPreviewHtml(key)) {
        shopPreviewStack.push(key);
        renderShopPreview();
        const card = document.querySelector('#shop-preview .shop-preview-card');
        if (card) card.scrollTop = 0;
      }
    } else openShopPreview(key);
    return;
  }
  const previewBtn = ev.target.closest('[data-shop-preview-open-btn]');
  if (previewBtn) { openShopPreview(previewBtn.dataset.shopPreviewOpenBtn); return; }
  const previewWink = ev.target.closest('[data-shop-preview-wink]');
  if (previewWink) { showWink(previewWink.dataset.shopPreviewWink); return; }
  const previewSticker = ev.target.closest('[data-shop-preview-sticker]');
  if (previewSticker) {
    const sticker = stickerById(previewSticker.dataset.shopPreviewSticker);
    if (sticker) {
      const stage = $('shop-preview-stage');
      if (stage) {
        stage.innerHTML = stickerArt(sticker,
          'shop-preview-stage-art' + (sticker.animation ? ` sticker-anim sticker-anim-${sticker.animation}` : ''))
          + `<div class="shop-preview-stage-label">${esc(sticker.label)}</div>`;
      }
      if (sticker.kit === 'herois') showHeroEffect(sticker.id);
      else if (sticker.kit === 'carros') showCarEffect(sticker.id);
    }
    return;
  }
  const previewEffect = ev.target.closest('[data-shop-preview-effect]');
  if (previewEffect) {
    const canvas = document.querySelector('#shop-preview-body canvas[data-shop-fx]');
    const effect = photoEffectById(previewEffect.dataset.shopPreviewEffect);
    if (canvas && effect) {
      canvas.dataset.shopFx = effect.id;
      const label = $('shop-preview-fx-label');
      if (label) label.textContent = effect.label;
      paintShopPreviewFx();
    }
    return;
  }
  const cat = ev.target.closest('[data-shop-cat]');
  if (cat) {
    const sec = $(cat.dataset.shopCat);
    if (sec) sec.scrollIntoView({ behavior: 'smooth', block: 'start' });
    return;
  }
  const wish = ev.target.closest('[data-shop-wish]');
  if (wish) { shopPost('/api/shop/wishlist', { key: wish.dataset.shopWish, action: 'toggle' }); return; }
  const cartRemove = ev.target.closest('[data-shop-cart-remove]');
  if (cartRemove) { shopPost('/api/shop/cart', { key: cartRemove.dataset.shopCartRemove, action: 'remove' }, 'Tirado do carrinho. 🛒'); return; }
  const wishToCart = ev.target.closest('[data-shop-wish-to-cart]');
  if (wishToCart) { shopPost('/api/shop/cart', { key: wishToCart.dataset.shopWishToCart, action: 'add' }, '🛒 Foi pro carrinho!'); return; }
  if (ev.target.closest('[data-shop-checkout]')) {
    shopPost('/api/shop/checkout', {}, '🧾 Pedido gerado! Pague o Pix e envie o recibo aqui em Meus pedidos.').then((data) => {
      if (data) { const sec = $('shop-sec-orders'); if (sec) sec.scrollIntoView({ behavior: 'smooth', block: 'start' }); }
    });
    return;
  }
  const copyPix = ev.target.closest('[data-shop-copy-pix]');
  if (copyPix) {
    const key = copyPix.dataset.shopCopyPix;
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(key).then(() => toast('📋 Chave Pix copiada!')).catch(() => toast(key));
    } else toast(key);
    return;
  }
  const receiptBtn = ev.target.closest('[data-shop-receipt]');
  if (receiptBtn) {
    shopReceiptOrderId = receiptBtn.dataset.shopReceipt;
    const input = $('shop-receipt-file');
    if (input) input.click();
    return;
  }
  const cancelOrder = ev.target.closest('[data-shop-cancel-order]');
  if (cancelOrder) { shopPost(`/api/shop/orders/${cancelOrder.dataset.shopCancelOrder}/cancel`, {}, 'Pedido cancelado. 🚫'); return; }
  const approve = ev.target.closest('[data-shop-approve]');
  if (approve) {
    shopPost(`/api/owner/shop/orders/${approve.dataset.shopApprove}/decide`, { decision: 'approve' },
      '✅ Pedido aprovado e itens liberados!').then(() => loadShopOwnerOrders());
    return;
  }
  const reject = ev.target.closest('[data-shop-reject]');
  if (reject) {
    shopPost(`/api/owner/shop/orders/${reject.dataset.shopReject}/decide`, { decision: 'reject' },
      'Pedido recusado. A pessoa pode enviar o recibo de novo.').then(() => loadShopOwnerOrders());
    return;
  }
  if (ev.target.closest('[data-shop-pix-save]')) {
    const pixKey = ($('shop-pix-key') || {}).value || '';
    const pixName = ($('shop-pix-name') || {}).value || '';
    shopPost('/api/owner/shop/pix', { pixKey, pixName }, '💾 Chave Pix salva e gravada! Só quem compra vê, no pedido.')
      .then((data) => {
        if (!data) return;
        // Confirma na tela na hora com a máscara que o servidor
        // devolveu, mesmo se a recarga da lista falhar depois.
        shopOwnerState = {
          ...(shopOwnerState || { orders: [], pendingCount: 0 }),
          pixConfigured: true,
          pixName: data.pixName || pixName,
          pixMasked: data.pixMasked || '',
          pixUpdatedAt: data.pixUpdatedAt || null,
        };
        const keyInput = $('shop-pix-key');
        if (keyInput) keyInput.value = '';
        renderShopOwner();
        loadShopOwnerOrders();
      });
    return;
  }
  const buy = ev.target.closest('[data-shop-buy]');
  if (buy && !buy.disabled) {
    shopPost('/api/shop/cart', { key: buy.dataset.shopBuy, action: 'add' }, '🛒 Foi pro carrinho!');
    return;
  }
  const bgBtn = ev.target.closest('[data-shop-background]');
  if (bgBtn && !bgBtn.disabled) { applyBackgroundChoice(backgroundById(bgBtn.dataset.shopBackground)); return; }
  const coverBtn = ev.target.closest('[data-shop-cover]');
  if (coverBtn && !coverBtn.disabled) { chooseCoverBackground(coverArtById(coverBtn.dataset.shopCover)); return; }
  const themeBtn = ev.target.closest('[data-shop-music-theme]');
  if (themeBtn && !themeBtn.disabled) { chooseMusicTheme(musicThemeById(themeBtn.dataset.shopMusicTheme)); return; }
  const toneBtn = ev.target.closest('[data-shop-ringtone]');
  if (toneBtn && !toneBtn.disabled) { chooseRingtone(ringtoneById(toneBtn.dataset.shopRingtone)); return; }
  const frameBtn = ev.target.closest('[data-shop-card-frame]');
  if (frameBtn && !frameBtn.disabled) { chooseCardFrame(cardFrameById(frameBtn.dataset.shopCardFrame)); return; }
  const barBtn = ev.target.closest('[data-shop-name-bar]');
  if (barBtn && !barBtn.disabled) { chooseNameBar(nameBarById(barBtn.dataset.shopNameBar)); return; }
  const borderBtn = ev.target.closest('[data-shop-border]');
  if (borderBtn && !borderBtn.disabled) { chooseBorderValue(Number(borderBtn.dataset.shopBorder)); return; }
  const infBorderBtn = ev.target.closest('[data-shop-influencer-border]');
  if (infBorderBtn && !infBorderBtn.disabled) { chooseInfluencerBorder(Number(infBorderBtn.dataset.shopInfluencerBorder)); return; }
  const infLockedBtn = ev.target.closest('[data-shop-influencer-locked]');
  if (infLockedBtn) {
    const b = influencerBorderByLevel(Number(infLockedBtn.dataset.shopInfluencerLocked));
    toast(isVipMe()
      ? `👑✨ Borda ${b ? b.name : 'influencer'} destrava com ${b ? b.invites : ''} convidados pelo seu link 🎁 (você tem ${myInvitedCount()}). Sem mole: divulga que ela vem! 📣`
      : `👑✨ Bordas de influencer são só pros VIPs do ChamaAí. Divulgue o app e peça sua carta VIP ao dono! 📣`);
    return;
  }
  const premiumBorderBtn = ev.target.closest('[data-shop-premium-border]');
  if (premiumBorderBtn && !premiumBorderBtn.disabled) { choosePremiumBorder(premiumBorderBtn.dataset.shopPremiumBorder); return; }
  const stateBorderBtn = ev.target.closest('[data-shop-state-border]');
  if (stateBorderBtn && !stateBorderBtn.disabled) { chooseStateBorder(stateBorderBtn.dataset.shopStateBorder); return; }
  const stateLockedBtn = ev.target.closest('[data-shop-state-locked]');
  if (stateLockedBtn) {
    const s = stateBorderByUf(stateLockedBtn.dataset.shopStateLocked);
    const regUf = registrationStateBorder();
    const mine = regUf ? stateBorderByUf(regUf) : null;
    toast(mine
      ? `🔒 Sua borda de estado é única: a do ${mine.name} ${mine.symbol}, da região do seu cadastro. Mudar a cidade não libera outra.`
      : `📍 Brinde único: coloque sua cidade/estado no perfil (ex.: ${s ? s.capital : ''}) que a borda do ${s ? s.name : 'estado'} libera na hora — e fica travada nela! 🎁`);
    return;
  }
  if (ev.target.closest('[data-shop-missions]')) { closeShopPreviewDom(); switchTab('missions'); return; }
  if (ev.target.closest('[data-shop-photos]')) { closeShopPreviewDom(); switchTab('photos'); return; }
  // Tocar no cartão (fora dos botões) abre a prévia do item 👀.
  const card = ev.target.closest('.shop-card[data-shop-preview]');
  if (card && !ev.target.closest('button, input, select, textarea, a, label')) {
    openShopPreview(card.dataset.shopPreview);
  }
});
// Teclado: Enter/Espaço no cartão focado abre a prévia; Esc fecha.
$('tab-shop').addEventListener('keydown', (ev) => {
  if (ev.key === 'Escape' && !$('shop-preview').classList.contains('hidden')) {
    closeShopPreview();
    return;
  }
  const card = ev.target.closest && ev.target.closest('.shop-card[data-shop-preview]');
  if (card && ev.target === card && (ev.key === 'Enter' || ev.key === ' ')) {
    ev.preventDefault();
    openShopPreview(card.dataset.shopPreview);
  }
});

$('shop-receipt-file').addEventListener('change', async (ev) => {
  const file = ev.target.files && ev.target.files[0];
  ev.target.value = '';
  if (!file || !shopReceiptOrderId) return;
  try {
    toast('🧾 Enviando recibo…');
    const image = await shopReceiptFileToDataUrl(file);
    await shopPost(`/api/shop/orders/${shopReceiptOrderId}/receipt`, { image },
      '🧾 Recibo enviado! Agora é aguardar o dono aprovar.');
  } catch (ex) { toast(ex.message || 'Não consegui enviar o recibo.'); }
});

// ---------- Contatos ----------
// "Ouvindo agora" só aparece na lista de contatos aceitos (showNowPlaying),
// nunca no radar, em pedidos pendentes ou na tela da chamada.
// Botãozinho ▶ do lado do nome da música (wilton, 2026-12-20):
// clica e pede pra ouvir junto, desde o início.
function listenPlayBtn(p) {
  return `<button type="button" class="listen-play-btn" data-listen="${p.id}" ${p.online ? '' : 'disabled'} title="${p.online ? 'Ouvir junto desde o início' : 'Offline agora'}" aria-label="Ouvir junto com ${esc(p.nickname)}">▶</button>`;
}
function personHtml(p, actionsHtml, subExtra = '', showNowPlaying = false, compactActions = false, showPhotos = false) {
  const np = showNowPlaying && p.nowPlaying
    ? `<div class="sub nowplaying-line"><span class="nowplaying-song">🎵 ouvindo: ${esc(p.nowPlaying)}</span>${listenPlayBtn(p)}</div>`
    : '';
  // Chama 🔥 = curtida da música (só contato aceito, igual ao ouvindo
  // agora): numeração sempre visível e botão para curtir a música atual.
  const flameLine = showNowPlaying ? `<div class="sub flame-line">` +
    `<span class="flame-count" data-flame-count="${p.id}">🔥 ${p.flames || 0}</span>` +
    (p.nowPlaying
      ? ` <button type="button" class="btn small flame-btn" data-flame="${p.id}" aria-label="Dar chama na música de ${esc(p.nickname)}">🔥 Curtir música</button>`
      : '') + `</div>` : '';
  // Contato aceito: tocar na foto/nome abre o PERFIL dele (foto grande,
  // frase, nível, ouvindo agora, signo e fotos). Anel = status no ar.
  const photoAttr = showPhotos ? ` data-profile="${p.id}" title="Ver perfil" role="button"` : '';
  const photoLine = showPhotos && (p.hasStatus || p.photoCount)
    ? `<div class="sub photo-line">${p.hasStatus ? '📷 Status novo — toque para ver o perfil' : '📷 Toque para ver o perfil e as fotos'}</div>` : '';
  return `<li class="person">
    <div class="avatar ${levelClass(p)}${showPhotos && p.hasStatus ? ' has-status' : ''}${showPhotos ? ' clickable' : ''}"${photoAttr}>${avatarHtml(p)}</div>
    <div class="info${showPhotos ? ' clickable' : ''}"${photoAttr}>
      <div class="name"><span class="dot ${esc(p.status)}"></span>${nameHtml(p)}${levelChipHtml(p)}</div>
      <div class="sub">${esc(p.phrase || statusLabel(p.status))}${subExtra}</div>${np}${flameLine}${photoLine}
    </div>
    <div class="actions${compactActions ? ' compact' : ''}">${actionsHtml}</div>
  </li>`;
}
// Dar chama 🔥 na música que o contato está ouvindo agora.
async function giveFlame(userId, btn) {
  if (btn) {
    btn.disabled = true;
    btn.classList.remove('flame-pop');
    void btn.offsetWidth; // reinicia a animação
    btn.classList.add('flame-pop');
  }
  try {
    const data = await api('/api/flames', { method: 'POST', body: { toUserId: userId } });
    document.querySelectorAll(`[data-flame-count="${userId}"]`).forEach((el) => {
      el.textContent = `🔥 ${data.total}`;
    });
    if (state.openConversation && state.openConversation.id === userId) {
      state.openConversation.flames = data.total;
      renderDmHead(state.openConversation);
    }
    toast(data.already
      ? 'Você já deu chama nessa música hoje. 🔥'
      : `🔥 Chama dada em “${data.song}”!`);
    setTimeout(loadContacts, 900); // deixa a animação aparecer antes de redesenhar
  } catch (ex) {
    toast(ex.message);
    if (btn) btn.disabled = false;
  }
}
// Minhas chamas: numeração + quem curtiu minhas músicas (aba Missões).
async function loadFlames() {
  if (!state.me) return;
  try {
    const data = await api('/api/flames/me');
    state.flames = data;
    if (state.me) {
      state.me.flames = data.total;
      if (typeof data.flameBalance === 'number') state.me.flameBalance = data.flameBalance;
      if (typeof data.flamesSpent === 'number') state.me.flamesSpent = data.flamesSpent;
      if (Array.isArray(data.ownedCovers)) state.me.ownedCovers = data.ownedCovers;
      renderMe(); renderCoverPicker();
    }
    $('flames-total').textContent = `🔥 ${data.total} ${data.total === 1 ? 'chama' : 'chamas'}`;
    $('flames-list').innerHTML = data.flames.length ? data.flames.map((f) => `
      <li class="flame-item">
        <div class="avatar ${f.from ? levelClass(f.from) : ''}">${f.from ? avatarHtml(f.from) : '📣'}</div>
        <div class="flame-info">
          <div class="flame-who">🔥 ${f.from ? nameHtml(f.from) : 'Alguém'} ${f.kind === 'live-gift' ? 'mandou presente na sua live' : 'curtiu sua música'}</div>
          <div class="sub">${f.kind === 'live-gift' ? esc(liveGiftLabel(f.giftId)) : '🎵 ' + esc(f.song)}</div>
          <div class="sub">${esc(dmTime(f.createdAt))}</div>
        </div>
      </li>`).join('')
      : '<li class="muted">Nenhuma chama ainda. Coloque uma música pra tocar e seus contatos podem curtir com a chamazinha. 🔥</li>';
  } catch { /* chamas são bônus: se falhar, o app segue normal */ }
}
// Um contato com dado estranho não pode esvaziar a lista inteira:
// cada item renderiza isolado e, se quebrar, vira um item simples.
function personHtmlSafe(p, actionsHtml, subExtra, showNowPlaying, compactActions, showPhotos) {
  try {
    return personHtml(p, actionsHtml, subExtra, showNowPlaying, compactActions, showPhotos);
  } catch {
    return `<li class="person"><div class="avatar">📣</div>`
      + `<div class="info"><div class="name">${esc(p && p.nickname ? p.nickname : 'Contato')}</div></div>`
      + `<div class="actions${compactActions ? ' compact' : ''}">${actionsHtml}</div></li>`;
  }
}
let contactsSeq = 0;        // só a resposta mais recente desenha a lista
let knownIncomingIds = null; // pedidos já vistos (null = primeira carga)
let contactsRetryTimer = null;
let contactsFailures = 0;
async function loadContacts(opts = {}) {
  const seq = ++contactsSeq;
  try {
    const data = await api('/api/contacts');
    if (seq !== contactsSeq) return; // resposta velha não sobrescreve
    if (!data || !Array.isArray(data.contacts)
        || !Array.isArray(data.incoming) || !Array.isArray(data.outgoing)) {
      throw new Error('Algo deu errado. Tente de novo.');
    }
    contactsFailures = 0;
    if (contactsRetryTimer) { clearTimeout(contactsRetryTimer); contactsRetryTimer = null; }
    $('incoming-title').classList.toggle('hidden', !data.incoming.length);
    $('outgoing-title').classList.toggle('hidden', !data.outgoing.length);
    $('incoming-list').innerHTML = data.incoming.map((p) => personHtmlSafe(p,
      `<button class="btn small primary" data-accept="${p.friendshipId}">Aceitar</button>
       <button class="btn small" data-decline="${p.friendshipId}">Recusar</button>`,
      ` · ${esc(p.email)}`)).join('');
    // 3 opções compactas por contato: Chamar (só online), Mensagem
    // (funciona mesmo offline) e Remover.
    $('contacts-list').innerHTML = data.contacts.length ? data.contacts.map((p) => personHtmlSafe(p,
      `<button class="btn small primary" data-call="${p.id}" ${p.online ? '' : 'disabled'}>🎥 Chamar</button>
       <button class="btn small" data-message="${p.id}">💬 Mensagem${p.unreadCount ? ` <span class="badge">${p.unreadCount > 99 ? '99+' : p.unreadCount}</span>` : ''}</button>
       <button class="btn small" data-remove="${p.friendshipId}">Remover</button>`, '', true, true, true)).join('')
      : '<li class="muted">Nenhum contato ainda. Procure pelo nome aqui em cima ou adicione pelo e-mail. 👆</li>';
    $('outgoing-list').innerHTML = data.outgoing.map((p) => personHtmlSafe(p,
      `<button class="btn small" data-remove="${p.friendshipId}">Cancelar</button>`, ' · aguardando')).join('');
    state.contacts = data.contacts;
    // Parceiro da chamada aceitou o pedido? Cartão atualiza na hora.
    if (state.partner) {
      const nowContact = data.contacts.some((p) => p.id === state.partner.id);
      const incomingReq = data.incoming.find((p) => p.id === state.partner.id);
      const outgoingReq = data.outgoing.find((p) => p.id === state.partner.id);
      const status = nowContact ? 'accepted'
        : incomingReq ? 'pending-in' : outgoingReq ? 'pending-out' : null;
      const fid = (incomingReq || outgoingReq || {}).friendshipId || state.partner.contactFriendshipId || null;
      if (status !== (state.partner.contactStatus || null)) {
        state.partner.contactStatus = status;
        state.partner.isContact = nowContact;
        state.partner.contactFriendshipId = fid;
        renderCallPartnerCard();
      }
    }
    // Sininho em dia + aviso de pedido de contato novo (fora do app).
    bellDmUnread = data.contacts.reduce((sum, p) => sum + (p.unreadCount || 0), 0);
    bellIncoming = data.incoming.length;
    const firstUnread = data.contacts.find((p) => p.unreadCount > 0);
    bellFirstUnreadId = firstUnread ? firstUnread.id : null;
    updateBellUnread();
    loadGroups(); // membros online / não lidas dos grupos em dia
    const incomingIds = new Set(data.incoming.map((p) => p.friendshipId));
    if (knownIncomingIds) {
      for (const p of data.incoming) {
        if (!knownIncomingIds.has(p.friendshipId)) {
          notifyIfBackground('ChamaAí 📣', `👥 ${p.nickname} quer te adicionar como contato!`,
            { tag: 'chamaai-pedido-' + p.friendshipId, data: { kind: 'request' } });
          showFlameAlert(`👥 ${p.nickname} quer te adicionar`, { kind: 'request' });
        }
      }
    }
    knownIncomingIds = incomingIds;
  } catch (ex) {
    if (seq !== contactsSeq) return;
    if (!opts.quiet) toast(ex.message); // recarga de fundo: tenta de novo calada
    // Sem lista na tela: mostra o botão E tenta de novo sozinho com
    // espera crescente (servidor reiniciando numa atualização volta
    // em segundos; a pessoa não precisa ficar apertando nada).
    if (!state.contacts.length) {
      const code = ex && ex.status ? ` (erro ${ex.status})` : '';
      $('contacts-list').innerHTML = `<li class="muted">Não consegui carregar seus contatos agora${code}. `
        + `<button class="btn small primary" data-reload-contacts="1">Tentar de novo</button></li>`;
    }
    contactsFailures += 1;
    if (contactsRetryTimer) clearTimeout(contactsRetryTimer);
    const wait = Math.min(30000, 3000 * contactsFailures);
    contactsRetryTimer = setTimeout(() => { if (state.token) loadContacts(); }, wait);
  }
}
$('add-contact-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    await api('/api/contacts/request', { method: 'POST', body: { email: $('add-contact-email').value } });
    $('add-contact-email').value = '';
    $('contacts-msg').textContent = 'Pedido enviado! A pessoa precisa aceitar. 📣';
    loadContacts();
  } catch (ex) { $('contacts-msg').textContent = ex.message; }
});
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Enter' && e.key !== ' ') return;
  const el = e.target.closest && e.target.closest('.owner-profile [data-profile]');
  if (!el) return;
  e.preventDefault();
  openContactProfile(el.dataset.profile);
});
document.addEventListener('click', async (e) => {
  const accept = e.target.closest('[data-accept]');
  const decline = e.target.closest('[data-decline]');
  const remove = e.target.closest('[data-remove]');
  const call = e.target.closest('[data-call]');
  const message = e.target.closest('[data-message]');
  const profile = e.target.closest('[data-profile]');
  const delPhoto = e.target.closest('[data-delete-photo]');
  const savePhoto = e.target.closest('[data-save-photo]');
  const sharePhoto = e.target.closest('[data-share-photo]');
  const flame = e.target.closest('[data-flame]');
  const listenBtn = e.target.closest('[data-listen]');
  const followBtn = e.target.closest('[data-follow]');
  const bellBtn = e.target.closest('[data-bell]');
  const searchAdd = e.target.closest('[data-search-add]');
  const searchAccept = e.target.closest('[data-search-accept]');
  const baseFilter = e.target.closest('[data-base-filter]');
  const ownerAdd = e.target.closest('[data-owner-add]');
  const ownerAccept = e.target.closest('[data-owner-accept]');
  try {
    if (bellBtn) { await toggleBell(bellBtn.dataset.bell, bellBtn); return; }
    if (followBtn) { await toggleFollow(followBtn.dataset.follow, followBtn); return; }
    if (searchAdd) { await addContactFromSearch(searchAdd.dataset.searchAdd, searchAdd); return; }
    if (searchAccept) { await acceptContactFromSearch(searchAccept.dataset.searchAccept, searchAccept); return; }
    if (baseFilter) { setOwnerBaseFilter(baseFilter.dataset.baseFilter); return; }
    if (ownerAdd) { await addContactFromBase(ownerAdd.dataset.ownerAdd, ownerAdd); return; }
    if (ownerAccept) { await acceptContactFromBase(ownerAccept.dataset.ownerAccept, ownerAccept); return; }
    if (listenBtn) { requestListenTogether(listenBtn.dataset.listen); return; }
    if (flame) { await giveFlame(flame.dataset.flame, flame); return; }
    if (accept) { await api(`/api/contacts/${accept.dataset.accept}/respond`, { method: 'POST', body: { accept: true } }); loadContacts(); loadMissions(); }
    if (decline) { await api(`/api/contacts/${decline.dataset.decline}/respond`, { method: 'POST', body: { accept: false } }); loadContacts(); }
    if (remove) { await api(`/api/contacts/${remove.dataset.remove}`, { method: 'DELETE' }); loadContacts(); }
    if (e.target.closest('[data-reload-contacts]')) loadContacts();
    if (call) inviteCall(call.dataset.call, call.dataset.callMode || 'direct');
    if (message) openConversation(message.dataset.message);
    if (profile) openContactProfile(profile.dataset.profile);
    if (savePhoto || sharePhoto) {
      const btn = savePhoto || sharePhoto;
      const p = myPhotosById.get(String(savePhoto ? btn.dataset.savePhoto : btn.dataset.sharePhoto));
      if (p) await exportPhoto(p.image, savePhoto ? 'save' : 'share', p.caption || '');
      return;
    }
    if (delPhoto) {
      await api(`/api/photos/${delPhoto.dataset.deletePhoto}`, { method: 'DELETE' });
      myPhotosById.delete(String(delPhoto.dataset.deletePhoto));
      toast('Foto apagada.');
      loadMyPhotos();
      loadContacts();
    }
  } catch (ex) { toast(ex.message); }
});

// Procurar pessoas por nome/apelido (pedido do wilton, 2026-12-10):
// além de adicionar por e-mail, a pessoa acha pelo apelido nos
// Contatos e no Radar. Resultado mostra foto, nível e cidade (se a
// pessoa mostrar), com ➕ Adicionar e 🔥 Seguir — sem expor e-mail.
let peopleSearchSeq = 0;
let peopleSearchTimer = null;
let peopleSearchQuery = '';
function peopleSearchEls() {
  return [
    { input: $('people-search-input'), msg: $('people-search-msg'), list: $('people-search-results') },
    { input: $('radar-people-search-input'), msg: $('radar-people-search-msg'), list: $('radar-people-search-results') },
  ].filter((x) => x.input && x.msg && x.list);
}
function searchAddButtonHtml(p) {
  const title = '➕ Adicionar contato: se a pessoa aceitar, você vê status, música e signo, e pode mandar mensagem e chamar.';
  if (p.contactStatus === 'accepted' || p.isContact) {
    return `<button type="button" class="btn small" disabled title="${title}">➕ Já é contato</button>`;
  }
  if (p.contactStatus === 'pending-out') {
    return `<button type="button" class="btn small" disabled title="${title}">➕ Pedido enviado</button>`;
  }
  if (p.contactStatus === 'pending-in' && p.contactFriendshipId) {
    return `<button type="button" class="btn small primary" data-search-accept="${esc(p.contactFriendshipId)}" title="${title}">➕ Aceitar pedido</button>`;
  }
  return `<button type="button" class="btn small primary" data-search-add="${esc(p.id)}" title="${title}" aria-label="Adicionar ${esc(p.nickname)} como contato">➕ Adicionar</button>`;
}
function renderPeopleSearch(data) {
  const people = Array.isArray(data.people) ? data.people : [];
  const html = people.map((p) => personHtmlSafe(p,
    searchAddButtonHtml(p) + followButtonHtml(p, true) + bellButtonHtml(p, true),
    `${p.city ? ` · 📍 ${esc(p.city)}` : ''} · 👥 ${p.followersCount || 0} ${p.followersCount === 1 ? 'seguidor' : 'seguidores'}`,
    false, true, true)).join('');
  for (const els of peopleSearchEls()) {
    els.list.innerHTML = html;
    els.msg.textContent = people.length
      ? `${people.length} pessoa(s) encontrada(s)${data.truncated ? ` — mostrando as primeiras ${data.limit || people.length}, refine o nome pra achar mais` : ''}:`
      : 'Ninguém com esse nome ou apelido por aqui. Confira a escrita ou adicione por e-mail. 🔎';
  }
}
async function searchPeople(rawQuery) {
  const query = String(rawQuery || '').trim().slice(0, 60);
  peopleSearchQuery = query;
  const seq = ++peopleSearchSeq;
  for (const els of peopleSearchEls()) {
    if (els.input.value !== query) els.input.value = query;
  }
  if (query.length < 2) {
    for (const els of peopleSearchEls()) {
      els.list.innerHTML = '';
      els.msg.textContent = query
        ? 'Digite pelo menos 2 letras do nome ou apelido. 🔎'
        : 'Digite pelo menos 2 letras. ➕ adiciona como contato; 🔥 segue e vê as fotos públicas.';
    }
    return;
  }
  for (const els of peopleSearchEls()) els.msg.textContent = 'Procurando… 🔎';
  try {
    const data = await api(`/api/people/search?q=${encodeURIComponent(query)}`);
    if (seq !== peopleSearchSeq) return; // resposta velha não sobrescreve
    renderPeopleSearch(data || {});
  } catch (ex) {
    if (seq !== peopleSearchSeq) return;
    for (const els of peopleSearchEls()) {
      els.list.innerHTML = '';
      els.msg.textContent = ex.message;
    }
  }
}
function refreshPeopleSearchIfActive() {
  if (peopleSearchQuery.trim().length >= 2) searchPeople(peopleSearchQuery);
}
async function addContactFromSearch(userId, btn) {
  if (!userId) return;
  if (btn) btn.disabled = true;
  try {
    const data = await api('/api/contacts/request-user', { method: 'POST', body: { userId } });
    toast(data.status === 'accepted' ? 'Vocês já são contatos! 👥'
      : data.status === 'pending-in' ? 'Essa pessoa já te mandou pedido — aceita aí no ➕! 👥'
      : 'Pedido enviado! A pessoa precisa aceitar. 📣');
    refreshPeopleSearchIfActive();
    loadContacts();
  } catch (ex) {
    toast(ex.message);
    if (btn) btn.disabled = false;
  }
}
async function acceptContactFromSearch(friendshipId, btn) {
  if (!friendshipId) return;
  if (btn) btn.disabled = true;
  try {
    await api(`/api/contacts/${friendshipId}/respond`, { method: 'POST', body: { accept: true } });
    toast('Contato aceito! 👥');
    refreshPeopleSearchIfActive();
    loadContacts();
    loadMissions();
  } catch (ex) {
    toast(ex.message);
    if (btn) btn.disabled = false;
  }
}
for (const els of peopleSearchEls()) {
  const form = els.input.closest('form');
  if (form) form.addEventListener('submit', (e) => {
    e.preventDefault();
    if (peopleSearchTimer) clearTimeout(peopleSearchTimer);
    searchPeople(els.input.value);
  });
  els.input.addEventListener('input', () => {
    if (peopleSearchTimer) clearTimeout(peopleSearchTimer);
    const value = els.input.value;
    // Sincroniza Contatos/Radar e espera a pessoa parar de digitar.
    for (const other of peopleSearchEls()) {
      if (other.input !== els.input) other.input.value = value;
    }
    peopleSearchTimer = setTimeout(() => searchPeople(value), 300);
  });
}

// ---------- Seguidores 👥 ----------
// Seguir sem ser contato: vê as fotos públicas (galeria) da pessoa.
// Botão no perfil e no radar; contador de seguidores é público,
// pontuação continua privada (só o dono vê a dele).
async function toggleFollow(userId, btn) {
  if (!userId || (state.me && userId === state.me.id)) return;
  const following = btn && btn.dataset.following === '1';
  try {
    const data = await api(`/api/follow/${userId}`, { method: following ? 'DELETE' : 'POST' });
    if (state.me && typeof data.followingCount === 'number') state.me.followingCount = data.followingCount;
    syncFollowBellButtons(userId, !!data.following,
      typeof data.bellOn === 'boolean' ? data.bellOn : undefined);
    if (state.partner && state.partner.id === userId) {
      state.partner.isFollowing = !!data.following;
      if (typeof data.bellOn === 'boolean') state.partner.bellOn = data.bellOn;
      if (typeof data.followersCount === 'number') state.partner.followersCount = data.followersCount;
      renderCallPartnerCard();
    }
    toast(data.following ? '🔥 Seguindo! Você vê as fotos públicas da galeria. Status, música e signo são só pra contato aceito (➕).' : 'Você deixou de seguir.');
    if (state.contactProfile && state.contactProfile.user.id === userId) {
      await openContactProfile(userId);
    }
    if (state.me && state.me.radarOptIn) refreshRadar();
    refreshPeopleSearchIfActive();
    loadContacts();
  } catch (ex) { toast(ex.message); }
}
// Visual do wilton (2026-12-10): ➕ = adicionar contato (aceito tem
// privilégios: status, ouvindo, signo, mensagem e chamada);
// 🔥 = seguir (limitado: fotos públicas da galeria e o básico).
const FOLLOW_TITLE = '🔥 Seguir: você vê as fotos públicas da galeria e o básico. Status, música, signo, mensagem e chamada são só para contato aceito (➕).';
const ADD_CONTACT_TITLE = '➕ Adicionar contato: se a pessoa aceitar, você vê status, música e signo, e pode mandar mensagem e chamar.';
function followButtonHtml(p, small = false) {
  if (!p || (state.me && p.id === state.me.id)) return '';
  const following = !!p.isFollowing;
  return `<button type="button" class="btn${small ? ' small' : ''}${following ? '' : ' primary'}" data-follow="${p.id}" data-following="${following ? '1' : '0'}" title="${FOLLOW_TITLE}" aria-label="${following ? 'Seguindo' : 'Seguir'}">${following ? '🔥 Seguindo' : '🔥 Seguir'}</button>`;
}
// Sino da pessoa 🔔 (wilton, 2026-12-14): apertar o sino = ser
// avisado de tudo que a pessoa postar (foto, vídeo, texto, enquete,
// live; status de 24h só se também for contato aceito). Sem seguir
// ainda, o sino já segue e liga de uma vez. Desligar o sino não
// deixa de seguir; deixar de seguir desliga o sino junto.
const BELL_TITLE = '🔔 Sino: você é avisado de tudo que essa pessoa postar. Status de 24h só avisa se vocês também forem contatos aceitos (➕).';
function bellButtonHtml(p, small = false) {
  if (!p || (state.me && p.id === state.me.id)) return '';
  const on = !!p.bellOn;
  return `<button type="button" class="btn bell-btn${small ? ' small' : ''}${on ? ' is-on' : ''}" data-bell="${p.id}" data-bell-on="${on ? '1' : '0'}" aria-pressed="${on ? 'true' : 'false'}" title="${BELL_TITLE}" aria-label="${on ? 'Sino ligado: avisos de postagem ativados' : 'Ligar sino de avisos de postagem'}">${on ? '🔔 Sino ligado' : '🔕 Sino'}</button>`;
}
async function toggleBell(userId, btn) {
  if (!userId || (state.me && userId === state.me.id)) return;
  const on = !(btn && btn.dataset.bellOn === '1');
  if (btn) btn.disabled = true;
  try {
    const data = await api(`/api/follow/${userId}/bell`, { method: 'POST', body: { on } });
    if (state.me && typeof data.followingCount === 'number') state.me.followingCount = data.followingCount;
    syncFollowBellButtons(userId, !!data.following, !!data.bellOn);
    if (state.partner && state.partner.id === userId) {
      state.partner.isFollowing = !!data.following;
      state.partner.bellOn = !!data.bellOn;
      if (typeof data.followersCount === 'number') state.partner.followersCount = data.followersCount;
      renderCallPartnerCard();
    }
    toast(data.bellOn
      ? '🔔 Sino ligado! Você vai ser avisado de tudo que essa pessoa postar.'
      : '🔕 Sino desligado. Você continua seguindo, sem aviso de postagem.');
    if (state.contactProfile && state.contactProfile.user.id === userId) {
      await openContactProfile(userId);
    }
    if (state.me && state.me.radarOptIn) refreshRadar();
    refreshPeopleSearchIfActive();
    loadContacts();
  } catch (ex) {
    toast(ex.message);
    if (btn) btn.disabled = false;
  }
}

// ---------- Mensagem normal (texto, mesmo offline) ----------
function dmTime(iso) {
  const d = new Date(iso);
  if (isNaN(d)) return '';
  const hora = d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  const hoje = new Date();
  const mesmoDia = d.getDate() === hoje.getDate() && d.getMonth() === hoje.getMonth() &&
    d.getFullYear() === hoje.getFullYear();
  return mesmoDia ? hora : `${d.toLocaleDateString('pt-BR')} ${hora}`;
}
// Cor do nome de quem mandou no grupo (opção 2): cada pessoa ganha
// uma cor da paleta, sempre a mesma pra ela (pelo id).
const GROUP_NAME_COLORS = ['#ff7eb6', '#7dd3fc', '#fbbf24', '#a78bfa', '#4ade80', '#fb923c', '#f472b6', '#38bdf8'];
function groupNameColor(user) {
  const key = String((user && (user.id || user.nickname)) || '');
  let h = 0;
  for (let i = 0; i < key.length; i++) h = (h * 31 + key.charCodeAt(i)) >>> 0;
  return GROUP_NAME_COLORS[h % GROUP_NAME_COLORS.length];
}
// Divisor "Hoje / Ontem / data" da sala de grupo (opção 2).
function groupDayLabel(iso) {
  const d = new Date(iso);
  if (isNaN(d)) return '';
  const hoje = new Date();
  const ontem = new Date(hoje.getFullYear(), hoje.getMonth(), hoje.getDate() - 1);
  const mesmoDia = (a, b) => a.getDate() === b.getDate() && a.getMonth() === b.getMonth()
    && a.getFullYear() === b.getFullYear();
  if (mesmoDia(d, hoje)) return 'Hoje';
  if (mesmoDia(d, ontem)) return 'Ontem';
  return d.toLocaleDateString('pt-BR');
}
function addDmMsg(m) {
  if (document.querySelector(`#dm-box [data-msg-id="${m.id}"]`)) return; // sem duplicar
  const mine = state.me && m.fromId === state.me.id;
  // Sala opção 2 (grupo e conversa normal): divisor de dia.
  {
    const day = groupDayLabel(m.createdAt);
    const box = $('dm-box');
    if (day && box.dataset.lastDay !== day) {
      box.dataset.lastDay = day;
      const sep = document.createElement('div');
      sep.className = 'msg-day';
      sep.textContent = day;
      box.appendChild(sep);
    }
  }
  const div = document.createElement('div');
  div.className = 'msg ' + (mine ? 'me' : 'them') + ' chat-msg';
  div.dataset.msgId = m.id;
  // DM: ✓ enviada / ✓✓ lida. Grupo: só ✓ (chegou no servidor) —
  // sem inventar "lida" que o grupo não confirma por membro.
  const status = mine
    ? (m.groupId
      ? ' <span class="read-status">✓</span>'
      : ` <span class="read-status">${m.read ? '✓✓ lida' : '✓ enviada'}</span>`)
    : '';
  // No grupo, quem mandou aparece com foto e nome (regra do wilton);
  // na sala opção 2 a foto fica ao lado da bolha e o nome é colorido.
  const dmPeer = !m.groupId && !mine && state.openConversation
    && state.openConversation.id === m.fromId ? state.openConversation : null;
  const senderHead = m.groupId && !mine && m.from
    ? `<span class="msg-sender"><span class="avatar msg-avatar ${levelClass(m.from)}">${avatarHtml(m.from)}</span>` +
      `<span class="msg-sender-name" style="color:${groupNameColor(m.from)}">${nameHtml(m.from)}</span>` +
      `<span class="msg-sender-time">${esc(dmTime(m.createdAt))}</span></span>`
    : (dmPeer
      ? `<span class="msg-sender dm-sender"><span class="avatar msg-avatar ${levelClass(dmPeer)}">${avatarHtml(dmPeer)}</span></span>`
      : '');
  const sticker = m.type === 'sticker' ? stickerById(m.sticker) : null;
  const wink = m.type === 'wink' ? winkById(m.wink) : null;
  const premiumEmoji = m.type === 'premium-emoji' ? premiumEmojiById(m.premiumEmoji) : null;
  if (premiumEmoji) {
    div.classList.add('premium-emoji-msg');
    // Pago: todo mundo VÊ e pode tocar pra ver de novo na tela, mas
    // sem salvar/copiar/reenviar — usar continua exigindo compra.
    div.innerHTML = senderHead +
      `<button type="button" class="paid-replay" data-paid-replay="premium:${premiumEmoji.id}" ` +
      `aria-label="Ver o Emoji Premium ${esc(premiumEmoji.label)} de novo">` +
      artImg(premiumEmoji.file, premiumEmoji.label, `premium-emoji-img premium-anim-${premiumEmoji.animation}`) +
      `</button>` +
      `<span class="time">${esc(dmTime(m.createdAt))}${status}</span>`;
  } else if (wink) {
    div.classList.add('wink-msg');
    div.innerHTML = senderHead + `<button type="button" class="wink-replay" data-wink-replay="${wink.id}" ` +
      `aria-label="Ver o wink ${esc(wink.label)} de novo">${wink.icon} Wink — ${esc(wink.label)}` +
      `<span class="wink-replay-hint">toque pra ver de novo</span></button>` +
      `<span class="time">${esc(dmTime(m.createdAt))}${status}</span>`;
  } else if (sticker) {
    div.classList.add('sticker-msg');
    const img = stickerArt(sticker, `sticker-img${sticker.animation ? ` sticker-anim sticker-anim-${sticker.animation}` : ''}`);
    // Tocar na figurinha mostra ela de novo na tela (herói lança o
    // poder). Figurinha paga: ver pode, salvar/copiar/reenviar não —
    // pra usar, tem que comprar (servidor exige na hora de enviar).
    div.innerHTML = senderHead + (sticker.kit === 'herois'
      ? `<button type="button" class="hero-sticker-replay" data-hero-replay="${sticker.id}" ` +
        `aria-label="Ver o poder de ${esc(sticker.label)} de novo">${img}</button>`
      : `<button type="button" class="paid-replay" data-paid-replay="sticker:${sticker.id}" ` +
        `aria-label="Ver a figurinha ${esc(sticker.label)} de novo">${img}</button>`) +
      `<span class="time">${esc(dmTime(m.createdAt))}${status}</span>`;
  } else {
    div.innerHTML = `${senderHead}${esc(m.text)}<span class="time">${esc(dmTime(m.createdAt))}${status}</span>`;
  }
  $('dm-box').appendChild(div);
  $('dm-box').scrollTop = $('dm-box').scrollHeight;
}
async function markConversationRead(userId) {
  try { await api(`/api/messages/${userId}/read`, { method: 'POST', body: {} }); } catch { /* segue */ }
}
function renderDmHead(contact) {
  if (!contact) return;
  setGroupRoomMode(false); // conversa normal: mesmo design, sem faixa de membros
  // Canto de cima da mensagem: 📞 ligar normal e 🎥 vídeo (wilton,
  // 2026-12-11). Offline desabilita com aviso honesto no título.
  for (const id of ['dm-voice-call', 'dm-video-call']) {
    const btn = $(id);
    btn.classList.remove('hidden');
    btn.disabled = !contact.online;
    btn.title = contact.online
      ? (id === 'dm-voice-call' ? 'Ligar normal (só voz)' : 'Chamada de vídeo')
      : 'Pessoa offline — ligue quando ela entrar';
  }
  $('dm-group-video').classList.add('hidden');
  $('dm-group-info').classList.add('hidden');
  $('dm-note').textContent = 'Mensagem normal, sem videochamada: se a pessoa estiver offline, ela vê quando entrar. 💬';
  paintAvatar($('dm-avatar'), contact);
  $('dm-name').innerHTML = nameHtml(contact) +
    ` <span class="flame-count" data-flame-count="${contact.id}">🔥 ${contact.flames || 0}</span>`;
  $('dm-dot').className = 'dot ' + (contact.status || 'offline');
  // Bolinha de presença colada na foto (amostra do wilton):
  // verde online, amarela ausente, vermelha ocupado, cinza offline.
  const presence = $('dm-presence');
  if (presence) {
    presence.className = 'dm-presence ' +
      (contact.online ? (contact.status || 'online') : 'off');
  }
  // Ouvindo agora 🎵 (wilton, 2026-12-11): diferenciado — em vez do
  // "online agora" seco, aparece a música que a pessoa está ouvindo,
  // com equalizador animado. Só contato aceito recebe a música do
  // servidor (showNowPlaying respeitado lá); aqui só desenha.
  // Online ouvindo: a linha da música substitui a do status (a
  // presença já está na bolinha da foto). Offline com música
  // guardada: linha apagada, equalizador parado, sem fingir "agora".
  const np = $('dm-nowplaying');
  const song = typeof contact.nowPlaying === 'string' ? contact.nowPlaying.trim() : '';
  if (song) {
    const eq = '<span class="dm-eq" aria-hidden="true"><i></i><i></i><i></i><i></i></span>';
    const together = state.listen.sessionId && state.listen.peer
      && state.listen.peer.id === contact.id;
    np.innerHTML = contact.online
      ? `<span class="dm-np-note" aria-hidden="true">🎵</span>` +
        `<span class="dm-np-text">ouvindo agora <strong>${esc(song)}</strong></span>${eq}` +
        `<span class="dm-listen-cta">${together ? '🎧 Junto' : '▶ Ouvir junto'}</span>`
      : `<span class="dm-np-note" aria-hidden="true">🎵</span>` +
        `<span class="dm-np-text">ouvindo <strong>${esc(song)}</strong></span>${eq}`;
    np.title = contact.online ? `Ouvir junto: ${song}` : song;
    np.disabled = !contact.online;
    np.classList.toggle('listenable', !!contact.online);
    np.classList.toggle('paused', !contact.online);
    np.classList.remove('hidden');
    $('dm-flame').classList.remove('hidden');
  } else {
    np.classList.add('hidden');
    np.innerHTML = '';
    np.removeAttribute('title');
    np.disabled = true;
    np.classList.remove('listenable');
    $('dm-flame').classList.add('hidden');
  }
  // Linha de status: some quando a música online já conta a história
  // (ausente/ocupado continua avisado do lado da música).
  const awayNote = contact.online && song && contact.status && contact.status !== 'online'
    ? ` · ${esc(statusLabel(contact.status))}` : '';
  if (contact.online && song) {
    $('dm-status').innerHTML = awayNote
      ? `<span class="group-online-now">●</span>${awayNote}` : '';
    $('dm-status').classList.toggle('hidden', !awayNote);
  } else {
    $('dm-status').classList.remove('hidden');
    $('dm-status').innerHTML = contact.online
      ? `<span class="group-online-now">● ${esc(statusLabel(contact.status))} agora</span>`
      : 'Offline — a pessoa vê a mensagem quando entrar';
  }
}
async function openConversation(userId) {
  const contact = state.contacts.find((c) => c.id === userId) || { id: userId, nickname: 'Contato', status: 'offline' };
  state.openGroup = null;
  state.openConversation = contact;
  renderDmHead(contact);
  $('dm-box').innerHTML = '<div class="msg system">Carregando conversa…</div>';
  delete $('dm-box').dataset.lastDay;
  switchTab('conversation');
  state.openConversation = contact; // switchTab limpa ao sair; aqui estamos entrando
  try {
    const data = await api(`/api/messages/${userId}`);
    if (!state.openConversation || state.openConversation.id !== userId) return;
    state.openConversation = data.contact;
    renderDmHead(data.contact);
    $('dm-box').innerHTML = data.messages.length ? '' :
      '<div class="msg system">Nenhuma mensagem ainda. Manda a primeira! 💬</div>';
    for (const m of data.messages) addDmMsg(m);
    await markConversationRead(userId);
    loadContacts(); // zera o selo de não lidas na lista
    $('dm-input').focus();
  } catch (ex) {
    if (!state.openConversation || state.openConversation.id !== userId) return;
    toast(ex.message);
    switchTab('contacts', { navReplace: true });
  }
}
$('dm-box').addEventListener('click', (e) => {
  const paidReplay = e.target.closest('[data-paid-replay]');
  if (paidReplay) { showPaidReplay(paidReplay.dataset.paidReplay); return; }
  const heroReplay = e.target.closest('[data-hero-replay]');
  if (heroReplay) { showHeroEffect(heroReplay.dataset.heroReplay); return; }
  const replay = e.target.closest('[data-wink-replay]');
  if (replay) showWink(replay.dataset.winkReplay);
});
$('dm-flame').addEventListener('click', (e) => {
  if (state.openConversation) giveFlame(state.openConversation.id, e.currentTarget);
});
$('dm-nowplaying').addEventListener('click', () => {
  if (state.openConversation && state.openConversation.online) {
    requestListenTogether(state.openConversation.id);
  }
});
// 📞 telefone = ligação comum (só voz, sem câmera) e 🔥 fogo = vídeo, direto da conversa.
$('dm-voice-call').addEventListener('click', () => {
  if (state.openConversation) inviteCall(state.openConversation.id, 'direct', 'voice');
});
$('dm-video-call').addEventListener('click', () => {
  if (state.openConversation) inviteCall(state.openConversation.id, 'direct', 'video');
});
$('dm-back').addEventListener('click', () => {
  // Voltar da conversa vai pra tela anterior de verdade (contatos,
  // Base, perfil, busca…), igual ao botão voltar do aparelho.
  navBackOr(() => {
    switchTab('contacts');
    loadContacts();
    loadGroups();
  }, (cur) => cur.tab === 'conversation');
});
// Enviar na conversa aberta, seja individual ou grupo (mesmo painel).
// Figurinha/emoji pago: o servidor exige compra pra enviar, sempre —
// ver no grupo não libera usar.
async function sendChatMessage(payload) {
  if (state.openGroup) {
    return api(`/api/groups/${state.openGroup.id}/messages`, { method: 'POST', body: payload });
  }
  return api('/api/messages', { method: 'POST', body: { toUserId: state.openConversation.id, ...payload } });
}
function chatOpen() { return state.openGroup || state.openConversation; }
// Enter envia (o form cuida disso também no teclado do celular).
$('dm-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const conv = chatOpen();
  const text = $('dm-input').value.trim();
  if (!conv || !text) return;
  $('dm-input').value = '';
  try {
    const data = await sendChatMessage({ text });
    const empty = $('dm-box').querySelector('.msg.system');
    if (empty) empty.remove();
    addDmMsg(data.message);
    loadMissions(); // missão de conversar com 3 pessoas
    $('dm-input').focus();
  } catch (ex) {
    $('dm-input').value = text; // não perde o que a pessoa escreveu
    toast(ex.message);
  }
});

// Painel 😀 da conversa: emojis por categoria entram no campo;
// figurinha e wink enviam na hora.
let dmEmojiCat = 'rostinhos';
function renderDmEmojis() {
  const cat = dmEmojiCategory(dmEmojiCat);
  dmEmojiCat = cat.id;
  document.querySelectorAll('[data-emoji-cat]').forEach((b) => {
    const active = b.dataset.emojiCat === cat.id;
    b.classList.toggle('primary', active);
    b.setAttribute('aria-pressed', active ? 'true' : 'false');
  });
  $('dm-emoji-grid').innerHTML = cat.emojis.map((e) =>
    `<button type="button" data-dm-emoji="${e}" aria-label="Emoji ${e}">${e}</button>`).join('');
  $('dm-emoji-grid').scrollTop = 0;
}
renderDmEmojis();
// Pastas/kits de figurinhas: fileira de kits em cima, grade do kit
// escolhido embaixo. Kit por nível mostra 🔒 e o nível necessário;
// pasta sazonal mostra o selo da época e 🔒 fora dela, com a data;
// pasta paga não comprada NÃO aparece aqui (fica só na 🛒 Loja, com
// atalho embaixo da fileira); comprou, ela entra nesta lista direto.
// Dono e Ana veem tudo destravado.
let dmStickerKit = 'boas-vindas';
function renderDmStickers() {
  const visible = visibleStickerKits();
  const kit = visible.find((k) => k.id === dmStickerKit) || visible[0] || STICKER_KITS[0];
  dmStickerKit = kit.id;
  const myLevel = levelOf(state.me);
  const kitLocked = !canUseStickerKit(kit);
  $('dm-sticker-kits').innerHTML = visible.map((k) => {
    const locked = !canUseStickerKit(k);
    const active = k.id === kit.id;
    return `<button type="button" class="btn small${active ? ' primary' : ''}" data-sticker-kit="${k.id}" ` +
      `aria-pressed="${active ? 'true' : 'false'}" ` +
      `aria-label="Kit ${esc(k.label)}${locked ? (k.seasonal ? ` (libera dia ${k.seasonal.opensLabel})` : (k.paid ? ` (Premium, ${k.price} a pasta)` : ` (bloqueado, nível ${k.minLevel})`)) : ''}">` +
      `${esc(k.label)}${locked ? ' 🔒' : ''}${k.paid ? ` ${esc(k.price)}` : ''}${k.seasonal ? ` · ${esc(k.seasonal.shortLabel)}` : ''}</button>`;
  }).join('');
  $('dm-sticker-note').textContent = kitLocked
    ? (kit.seasonal
      ? seasonalLockedNote(kit)
      : (kit.paid
        ? `🔒 Pasta ${kit.label} é Premium (${kit.price} a pasta). Coloque no carrinho da Loja e pague no Pix!${kit.animated ? ' O herói do megafone é grátis de amostra! 🦸' : ''}`
        : `🔒 Kit ${kit.label} desbloqueia no nível ${kit.minLevel} (${LEVEL_NAMES[kit.minLevel]}). Faça missões pra subir! 🎯`))
    : (kit.signos
      ? '✨ Seus signos: o do seu aniversário é presente 🎂; os outros são por unidade na 🛒 Loja (R$ 1,99 cada).'
      : (kit.seasonal ? `🎉 Pasta de época liberada: grátis de ${kit.seasonal.seasonLabel}!` : ''));
  $('dm-sticker-note').classList.toggle('hidden', !$('dm-sticker-note').textContent);
  $('dm-sticker-grid').innerHTML = STICKERS.filter((s) => s.kit === kit.id && (!s.signo || canUseSignoSticker(s))).map((s) => {
    const locked = !canUseStickerItem(s, kit);
    return `<button type="button" data-dm-sticker="${s.id}" ${locked && !s.paid && !s.seasonal ? 'disabled' : ''} ` +
      `aria-label="Figurinha ${esc(s.label)}${s.sample ? ' (amostra grátis)' : ''}${locked ? ' (bloqueada)' : ''}">` +
      stickerArt(s, s.animation ? `sticker-anim sticker-anim-${s.animation}` : '') +
      `${locked ? '<span class="sticker-lock">🔒</span>' : ''}</button>`;
  }).join('');
  $('dm-sticker-grid').scrollTop = 0;
}
renderDmStickers();
function renderDmWinks() {
  // Pago bloqueado continua VISÍVEL e tocável pra ver a prévia
  // animada (ver pode); mandar é que exige a pasta comprada.
  $('dm-winks').innerHTML = WINKS.map((w) => {
    const locked = !canUseWink(w);
    return `<button type="button" data-dm-wink="${w.id}" ${locked && !w.paid ? 'disabled' : ''} ` +
      `aria-label="Wink ${esc(w.label)}${locked ? ' (bloqueado)' : ''}">` +
      `<span class="wink-icon${w.paid ? (w.kit === 'beijos-animados' ? ' wink-kiss-icon' : ' wink-paid-icon') : ''}">${w.icon}</span><span class="wink-label">${esc(w.label)}</span>` +
      `${locked ? `<span class="sticker-lock">🔒${w.paid ? ' ' + esc(w.price) : ''}</span>` : ''}</button>`;
  }).join('');
}
function renderDmPremium() {
  $('dm-premium-note').textContent =
    '👑 Emojis Premium animados: quem comprou manda grande e se mexendo na conversa. Eles ficam na 🛒 Loja; na Loja tem carrinho e pagamento no Pix!';
  $('dm-premium-grid').innerHTML = PREMIUM_EMOJIS.map((e) => {
    const locked = !canUsePremiumEmoji(e);
    return `<button type="button" data-dm-premium="${e.id}" ` +
      `aria-label="Emoji Premium ${esc(e.label)}, ${esc(e.price)}${locked ? ' (bloqueado)' : ''}">` +
      artImg(e.file, e.label, `premium-anim-${e.animation}`) +
      `<span class="premium-label">${esc(e.label)}</span>` +
      `<span class="premium-price">${locked ? '🔒 ' : '👑 '}${esc(e.price)}</span></button>`;
  }).join('');
  $('dm-premium-grid').scrollTop = 0;
}
function setDmPickerTab(tab) {
  document.querySelectorAll('[data-picker-tab]').forEach((b) =>
    b.classList.toggle('primary', b.dataset.pickerTab === tab));
  $('dm-emojis').classList.toggle('hidden', tab !== 'emojis');
  $('dm-stickers').classList.toggle('hidden', tab !== 'stickers');
  $('dm-winks').classList.toggle('hidden', tab !== 'winks');
  $('dm-premium').classList.toggle('hidden', tab !== 'premium');
}
$('dm-emoji-btn').addEventListener('click', () => {
  const picker = $('dm-picker');
  const opening = picker.classList.contains('hidden');
  if (!opening) {
    navBackOr(() => {
      picker.classList.add('hidden');
      $('dm-emoji-btn').setAttribute('aria-expanded', 'false');
    }, (cur, prev) => cur.layers.includes('dm-picker') && !prev.layers.includes('dm-picker'));
    return;
  }
  picker.classList.remove('hidden');
  $('dm-emoji-btn').setAttribute('aria-expanded', 'true');
  renderDmStickers(); renderDmWinks(); renderDmPremium(); $('dm-box').scrollTop = $('dm-box').scrollHeight;
  navPushSnapshot();
});
document.querySelectorAll('[data-picker-tab]').forEach((b) =>
  b.addEventListener('click', () => setDmPickerTab(b.dataset.pickerTab)));
$('dm-emojis').addEventListener('click', (e) => {
  const catBtn = e.target.closest('[data-emoji-cat]');
  if (catBtn) { dmEmojiCat = catBtn.dataset.emojiCat; renderDmEmojis(); return; }
  const btn = e.target.closest('[data-dm-emoji]');
  if (!btn) return;
  const input = $('dm-input');
  input.value = appendDmEmoji(input.value, btn.dataset.dmEmoji, 2000);
  input.focus();
});
$('dm-stickers').addEventListener('click', async (e) => {
  const kitBtn = e.target.closest('[data-sticker-kit]');
  if (kitBtn) { dmStickerKit = kitBtn.dataset.stickerKit; renderDmStickers(); return; }
  const btn = e.target.closest('[data-dm-sticker]');
  const conv = chatOpen();
  if (!btn || btn.disabled || !conv) return;
  const sticker = stickerById(btn.dataset.dmSticker);
  if (sticker && sticker.seasonal && !canUseStickerKit(STICKER_KITS.find((k) => k.id === sticker.kit))) {
    toast(seasonalLockedNote(STICKER_KITS.find((k) => k.id === sticker.kit)));
    return;
  }
  if (sticker && sticker.signo && !canUseSignoSticker(sticker)) {
    toast(`🔒 ${sticker.label} é vendido por unidade (${SIGNO_PRICE} cada signo) e fica na 🛒 Loja. Coloque no carrinho da Loja e pague no Pix! O signo do seu aniversário é presente 🎂`);
    return;
  }
  if (sticker && sticker.paid && !sticker.signo && !canUseStickerKit(STICKER_KITS.find((k) => k.id === sticker.kit))) {
    toast(`🔒 Essa pasta de figurinhas é Premium (${sticker.price} a pasta) e fica na 🛒 Loja. Coloque no carrinho da Loja e pague no Pix!`);
    return;
  }
  btn.disabled = true;
  try {
    const data = await sendChatMessage({ type: 'sticker', sticker: btn.dataset.dmSticker });
    const empty = $('dm-box').querySelector('.msg.system');
    if (empty) empty.remove();
    addDmMsg(data.message);
    // Herói: quem manda também vê o poder em tela cheia. Item
    // premium/elite (signo, país pago): quem manda ouve o som dele.
    if (sticker && sticker.kit === 'herois') showHeroEffect(sticker.id);
    else if (sticker && sticker.kit === 'carros') showCarEffect(sticker.id);
    else if (sticker) playPremiumItemSound('sticker', sticker.id);
    loadMissions(); // figurinha conta na missão de conversar
  } catch (ex) { toast(ex.message); }
  btn.disabled = false;
});
$('dm-winks').addEventListener('click', async (e) => {
  const btn = e.target.closest('[data-dm-wink]');
  const conv = chatOpen();
  if (!btn || btn.disabled || !conv) return;
  const wink = winkById(btn.dataset.dmWink);
  if (wink && !canUseWink(wink)) { showWink(wink.id); toast(winkLockedNote(wink)); return; }
  btn.disabled = true;
  try {
    const data = await sendChatMessage({ type: 'wink', wink: btn.dataset.dmWink });
    const empty = $('dm-box').querySelector('.msg.system');
    if (empty) empty.remove();
    addDmMsg(data.message);
    showWink(btn.dataset.dmWink); // quem manda também vê o efeito grande
    loadMissions(); // wink conta na missão de conversar
  } catch (ex) { toast(ex.message); }
  btn.disabled = false;
});
$('dm-premium').addEventListener('click', async (e) => {
  const btn = e.target.closest('[data-dm-premium]');
  const conv = chatOpen();
  if (!btn || btn.disabled || !conv) return;
  const emoji = premiumEmojiById(btn.dataset.dmPremium);
  if (!emoji) return;
  if (!canUsePremiumEmoji(emoji)) {
    toast(`🔒 ${emoji.label} é Emoji Premium (${emoji.price}). Coloque no carrinho da Loja e pague no Pix!`);
    return;
  }
  btn.disabled = true;
  try {
    const data = await sendChatMessage({ type: 'premium-emoji', premiumEmoji: emoji.id });
    const empty = $('dm-box').querySelector('.msg.system');
    if (empty) empty.remove();
    addDmMsg(data.message);
    playPremiumItemSound('premium', emoji.id); // som do emoji premium
    loadMissions(); // emoji premium conta na missão de conversar
  } catch (ex) { toast(ex.message); }
  btn.disabled = false;
});


// ---------- Grupos de conversa 👥 (pedido do wilton, 2026-12-10) ----------
// Criar grupo com nome, foto/emoji e contatos aceitos; quem criou é
// o admin. Mesmo painel da conversa (emojis, figurinhas, winks).
// Figurinha/emoji PAGO no grupo: todo mundo VÊ e pode tocar pra ver
// de novo na tela, mas ninguém salva/copia/reenvia sem comprar —
// pra usar, o servidor continua exigindo a compra. Vale também na
// conversa individual. Chamada de vídeo em grupo: em breve.
function showPaidReplay(spec) {
  const [kind, itemId] = String(spec || '').split(':');
  const item = kind === 'premium' ? premiumEmojiById(itemId) : stickerById(itemId);
  if (!item) return;
  if (item.kit === 'carros') { showCarEffect(item.id); return; }
  let overlay = $('paid-replay-overlay');
  if (!overlay) {
    overlay = document.createElement('div');
    overlay.id = 'paid-replay-overlay';
    overlay.setAttribute('role', 'button');
    overlay.setAttribute('aria-label', 'Fechar');
    overlay.addEventListener('click', () => overlay.classList.add('hidden'));
    document.body.appendChild(overlay);
  }
  const anim = item.animation
    ? (kind === 'premium' ? ` premium-anim-${item.animation}` : ` sticker-anim sticker-anim-${item.animation}`) : '';
  // Só ver de novo: nenhum botão de salvar, copiar ou reenviar.
  overlay.innerHTML = kind === 'premium' ? artImg(item.file, item.label, `paid-replay-img${anim}`) : stickerArt(item, `paid-replay-img${anim}`);
  overlay.classList.remove('hidden');
  clearTimeout(overlay._t);
  overlay._t = setTimeout(() => overlay.classList.add('hidden'), 2600);
  // Reproduzir também toca o som premium da figura (herói já lança
  // o poder com som próprio, sem dobrar).
  if (item.kit === 'herois') showHeroEffect(item.id);
  else playPremiumItemSound(kind, item.id);
}
function groupAvatarHtml(g) {
  const fallback = `<span class="avatar-fallback" aria-hidden="true">${esc((g && g.emoji) || '👥')}</span>`;
  const a = g && typeof g.avatar === 'string' ? g.avatar.trim() : '';
  if (/^data:image\/(png|jpe?g|webp|gif);base64,/.test(a) && a.length > 100) {
    return `${fallback}<img loading="lazy" decoding="async" src="${a}" alt="" onerror="this.remove()" draggable="false">`;
  }
  if (a.startsWith('emoji:') && a.slice(6).trim()) return esc(a.slice(6).trim().slice(0, 8));
  return fallback;
}
function paintGroupAvatar(el, g) {
  if (!el) return;
  el.className = el.className.replace(/\blvl-\d\b/g, '').trim();
  el.innerHTML = groupAvatarHtml(g);
}
function groupSubText(g) {
  const members = `${g.memberCount} ${g.memberCount === 1 ? 'membro' : 'membros'} · ${g.onlineCount} online`;
  if (!g.lastMessage) return members;
  const who = state.me && g.lastMessage.fromId === state.me.id
    ? 'Você' : (g.lastMessage.fromNickname || 'Alguém');
  return `${who}: ${g.lastMessage.preview || ''}`;
}
function renderGroups() {
  const list = $('groups-list');
  if (!list) return;
  list.innerHTML = state.groups.length ? state.groups.map((g) => `
    <li class="person group-person">
      <div class="avatar clickable" data-group-open="${g.id}" title="Abrir grupo" role="button">${groupAvatarHtml(g)}</div>
      <div class="info clickable" data-group-open="${g.id}">
        <div class="name">👥 ${esc(g.name)}${g.isAdmin ? ' <span class="level-chip lvl-4">👑 admin</span>' : ''}</div>
        <div class="sub">${esc(groupSubText(g))}</div>
        <div class="sub">${g.memberCount} ${g.memberCount === 1 ? 'membro' : 'membros'} · <span class="group-online-pill">● ${g.onlineCount} online</span></div>
      </div>
      <div class="actions compact">
        <button class="btn small primary" data-group-open="${g.id}">💬 Abrir${g.unreadCount ? ` <span class="badge">${g.unreadCount > 99 ? '99+' : g.unreadCount}</span>` : ''}</button>
      </div>
    </li>`).join('')
    : '<li class="muted">Nenhum grupo ainda. Toque em ➕ Novo grupo e chama a galera! 👥</li>';
}
let groupsSeq = 0;
async function loadGroups() {
  if (!state.token) return;
  const seq = ++groupsSeq;
  try {
    const data = await api('/api/groups');
    if (seq !== groupsSeq || !data || !Array.isArray(data.groups)) return;
    state.groups = data.groups;
    bellGroupUnread = data.groups.reduce((sum, g) => sum + (g.unreadCount || 0), 0);
    const firstUnread = data.groups.find((g) => g.unreadCount > 0);
    bellFirstUnreadGroupId = firstUnread ? firstUnread.id : null;
    updateBellUnread();
    renderGroups();
    // Grupo aberto acompanha membros online/nome sem perder a conversa.
    if (state.openGroup) {
      const fresh = data.groups.find((g) => g.id === state.openGroup.id);
      if (fresh) { state.openGroup = fresh; renderGroupHead(fresh); }
    }
  } catch { /* grupos são bônus na lista: se falhar, tenta na próxima */ }
}
// Sala de bate-papo no design opção 2 (wilton, 2026-12-11): fundo
// escuro, bolhas arredondadas e presença — vale pro grupo E pra
// conversa normal. A faixa de membros é só do grupo.
function setGroupRoomMode(isGroup) {
  const tab = $('tab-conversation');
  if (tab) {
    tab.classList.add('chat-room');
    tab.classList.toggle('group-room', !!isGroup);
  }
  const strip = $('group-room-strip');
  if (strip) strip.classList.toggle('hidden', !isGroup);
  const quick = $('group-quick');
  if (quick) quick.classList.remove('hidden');
  const back = $('dm-back');
  if (back) {
    back.textContent = '‹';
    back.setAttribute('aria-label', isGroup ? 'Voltar do grupo' : 'Voltar da conversa');
  }
  const send = $('dm-send');
  if (send) {
    send.textContent = '➤';
    send.setAttribute('aria-label', 'Enviar mensagem');
  }
  const info = $('dm-group-info');
  if (info) info.textContent = '⋮';
}
// Faixa de membros da sala: fotos com bolinha de presença, +N e
// "Ver todos" (abre Membros). Online primeiro; dados reais do grupo.
function renderGroupStrip(g) {
  const strip = $('group-room-strip');
  if (!strip || !g) return;
  const members = [...(g.members || [])]
    .sort((a, b) => Number(!!b.online) - Number(!!a.online));
  if (!members.length) { strip.innerHTML = ''; return; }
  const shown = members.slice(0, 4);
  const rest = members.length - shown.length;
  strip.innerHTML = shown.map((m) =>
    `<button type="button" class="group-strip-member" data-group-members ` +
    `aria-label="Membros do grupo — ${esc(m.nickname)} ${m.online ? 'online' : 'offline'}">` +
    `<span class="avatar ${levelClass(m)}">${avatarHtml(m)}</span>` +
    `<span class="group-presence ${m.online ? 'on' : 'off'}" aria-hidden="true"></span></button>`).join('')
    + (rest > 0 ? `<button type="button" class="group-strip-more" data-group-members aria-label="Ver todos os membros">+${rest}</button>` : '')
    + '<button type="button" class="group-strip-all" data-group-members>Ver todos ›</button>';
}
function renderGroupHead(g) {
  if (!g) return;
  setGroupRoomMode(true);
  paintGroupAvatar($('dm-avatar'), g);
  $('dm-name').textContent = g.name + ' 🔥';
  $('dm-dot').className = 'dot ' + (g.onlineCount > 1 ? 'online' : 'offline');
  $('dm-status').classList.remove('hidden');
  $('dm-status').innerHTML = `<span class="group-online-now">● ${g.onlineCount} online agora</span>` +
    ` · ${g.memberCount} ${g.memberCount === 1 ? 'membro' : 'membros'}`;
  // Grupo: presença na bolinha da foto + faixa de membros; música
  // "ouvindo agora" é da conversa individual, não do grupo.
  const presence = $('dm-presence');
  if (presence) presence.className = 'dm-presence ' + (g.onlineCount > 1 ? 'online' : 'off');
  $('dm-nowplaying').classList.add('hidden');
  $('dm-nowplaying').innerHTML = '';
  $('dm-flame').classList.add('hidden');
  $('dm-voice-call').classList.add('hidden');
  $('dm-video-call').classList.add('hidden');
  $('dm-group-video').classList.remove('hidden');
  $('dm-group-info').classList.remove('hidden');
  $('dm-note').textContent = 'Grupo 👥: quem está offline vê as mensagens quando entrar.';
  renderGroupStrip(g);
}
// Faixa de membros / Ver todos abre a tela de Membros do grupo.
$('group-room-strip').addEventListener('click', (e) => {
  if (e.target.closest('[data-group-members]')) openGroupInfo();
});
// Reações rápidas da sala (opção 2, grupo e DM): manda a frase na
// hora pelo mesmo caminho da mensagem; "+" abre o painel 😀.
$('group-quick').addEventListener('click', async (e) => {
  if (e.target.closest('#group-quick-more')) { $('dm-emoji-btn').click(); return; }
  const btn = e.target.closest('[data-group-quick]');
  if (!btn || btn.disabled || !chatOpen()) return;
  btn.disabled = true;
  try {
    const data = await sendChatMessage({ text: btn.dataset.groupQuick });
    const empty = $('dm-box').querySelector('.msg.system');
    if (empty) empty.remove();
    addDmMsg(data.message);
    loadMissions();
  } catch (ex) { toast(ex.message); }
  btn.disabled = false;
});
async function markGroupRead(groupId) {
  try { await api(`/api/groups/${groupId}/read`, { method: 'POST', body: {} }); } catch { /* segue */ }
}
async function openGroup(groupId) {
  const known = state.groups.find((g) => g.id === groupId)
    || { id: groupId, name: 'Grupo', emoji: '👥', memberCount: 0, onlineCount: 0, members: [] };
  state.openConversation = null;
  state.openGroup = known;
  renderGroupHead(known);
  $('dm-box').innerHTML = '<div class="msg system">Carregando grupo…</div>';
  delete $('dm-box').dataset.lastDay;
  switchTab('conversation');
  state.openGroup = known; // switchTab limpa ao sair; aqui estamos entrando
  try {
    const data = await api(`/api/groups/${groupId}`);
    if (!state.openGroup || state.openGroup.id !== groupId) return;
    state.openGroup = data.group;
    renderGroupHead(data.group);
    $('dm-box').innerHTML = data.messages.length ? '' :
      '<div class="msg system">Nenhuma mensagem ainda. Manda a primeira pro grupo! 👥</div>';
    for (const m of data.messages) addDmMsg(m);
    await markGroupRead(groupId);
    loadGroups(); // zera o selo de não lidas na lista e no sininho
    $('dm-input').focus();
  } catch (ex) {
    if (!state.openGroup || state.openGroup.id !== groupId) return;
    toast(ex.message);
    state.openGroup = null;
    switchTab('contacts', { navReplace: true });
    loadGroups();
  }
}
$('dm-group-video').addEventListener('click', () => {
  toast('🎥 Chamada de vídeo em grupo em breve! Por enquanto, o grupo é de conversa. 👥');
});
$('dm-group-info').addEventListener('click', () => openGroupInfo());
document.addEventListener('click', (e) => {
  const open = e.target.closest('[data-group-open]');
  if (open) openGroup(open.dataset.groupOpen);
});

// Criar grupo: nome, foto/emoji opcional, contatos aceitos.
const GROUP_EMOJIS = ['👥', '🔥', '📣', '⚽', '🎮', '🎵', '❤️', '😎', '🦁', '🌟'];
$('group-create-emojis').innerHTML = GROUP_EMOJIS.map((e) =>
  `<button type="button" class="btn avatar-choice" data-group-emoji="${e}">${e}</button>`).join('');
function renderGroupCreateMembers() {
  const box = $('group-create-members');
  box.innerHTML = state.contacts.length ? state.contacts.map((p) => `
    <label class="check group-member-check">
      <input type="checkbox" data-group-member="${p.id}">
      <span class="avatar mini ${levelClass(p)}">${avatarHtml(p)}</span>
      <span>${nameHtml(p)} <span class="muted">${p.online ? '🟢 online' : 'offline'}</span></span>
    </label>`).join('')
    : '<p class="muted">Você ainda não tem contatos aceitos. Adicione alguém pelo e-mail primeiro. 👆</p>';
}
function openCreateGroup() {
  state.pendingGroupAvatar = null;
  $('group-create-name').value = '';
  $('group-create-emoji').value = '👥';
  $('group-create-avatar').textContent = '👥';
  $('group-create-error').classList.add('hidden');
  renderGroupCreateMembers();
  $('group-create').classList.remove('hidden');
  navPushSnapshot();
  $('group-create-name').focus();
}
$('btn-new-group').addEventListener('click', openCreateGroup);
$('btn-group-create-close').addEventListener('click', () =>
  navBackOr(() => $('group-create').classList.add('hidden'),
    (cur, prev) => cur.layers.includes('group-create') && !prev.layers.includes('group-create')));
$('group-create-emojis').addEventListener('click', (e) => {
  const btn = e.target.closest('[data-group-emoji]');
  if (!btn) return;
  $('group-create-emoji').value = btn.dataset.groupEmoji;
  if (!state.pendingGroupAvatar) $('group-create-avatar').textContent = btn.dataset.groupEmoji;
});
async function applyGroupAvatarFile(file) {
  if (!file) return;
  try {
    state.pendingGroupAvatar = await resizeImage(file, 256);
    $('group-create-avatar').innerHTML =
      `<span class="avatar-fallback" aria-hidden="true">👥</span><img loading="lazy" decoding="async" src="${state.pendingGroupAvatar}" alt="" onerror="this.remove()">`;
  } catch { toast('Não consegui ler essa foto.'); }
}
$('input-group-avatar').addEventListener('change', (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  applyGroupAvatarFile(file);
});
$('btn-group-create').addEventListener('click', async () => {
  const err = $('group-create-error');
  const name = $('group-create-name').value.trim();
  if (!name) {
    err.textContent = 'Dê um nome pro grupo. 👥';
    err.classList.remove('hidden');
    return;
  }
  const memberIds = [...document.querySelectorAll('[data-group-member]:checked')]
    .map((el) => el.dataset.groupMember);
  try {
    const data = await api('/api/groups', {
      method: 'POST',
      body: {
        name,
        emoji: $('group-create-emoji').value.trim() || '👥',
        avatar: state.pendingGroupAvatar || '',
        memberIds,
      },
    });
    $('group-create').classList.add('hidden');
    navReplaceSnapshot();
    toast(`Grupo “${data.group.name}” criado! 👥`);
    await loadGroups();
    openGroup(data.group.id);
  } catch (ex) {
    err.textContent = ex.message;
    err.classList.remove('hidden');
  }
});

// Informações do grupo: membros, admin adiciona/remove/renomeia/
// apaga; membro pode sair.
async function openGroupInfo() {
  if (!state.openGroup) return;
  $('group-info').classList.remove('hidden');
  navPushSnapshot();
  $('group-info-body').innerHTML = '<p class="muted">Carregando grupo… 👥</p>';
  try {
    const data = await api(`/api/groups/${state.openGroup.id}`);
    state.openGroup = data.group;
    renderGroupHead(data.group);
    renderGroupInfo();
  } catch (ex) {
    toast(ex.message);
    $('group-info').classList.add('hidden');
    if (navStack[navPos] && navStack[navPos].layers.includes('group-info')) {
      navReplaceSnapshot();
    }
  }
}
let groupInfoTab = 'online'; // aba da tela Membros: 'online' | 'todos'
function groupMembersSorted(g) {
  const meId = state.me && state.me.id;
  return [...(g.members || [])].sort((a, b) =>
    Number(b.id === meId) - Number(a.id === meId)
    || Number(!!b.online) - Number(!!a.online)
    || String(a.nickname || '').localeCompare(String(b.nickname || ''), 'pt-BR'));
}
function renderGroupMembersList() {
  const g = state.openGroup;
  const list = $('group-members-list');
  if (!g || !list) return;
  const meId = state.me && state.me.id;
  const all = groupMembersSorted(g);
  const shown = groupInfoTab === 'online' ? all.filter((m) => m.online) : all;
  document.querySelectorAll('[data-group-members-tab]').forEach((b) => {
    const active = b.dataset.groupMembersTab === groupInfoTab;
    b.classList.toggle('active', active);
    b.setAttribute('aria-pressed', active ? 'true' : 'false');
  });
  list.innerHTML = shown.length ? shown.map((m) => `
      <li class="person group-member-row">
        <div class="group-member-avatar-wrap">
          <div class="avatar ${levelClass(m)}">${avatarHtml(m)}</div>
          <span class="group-presence ${m.online ? 'on' : 'off'}" aria-hidden="true"></span>
        </div>
        <div class="info">
          <div class="name">${m.id === meId ? 'Você' : nameHtml(m)}${m.isAdmin ? ' <span class="level-chip lvl-4">👑 admin</span>' : ''}</div>
          <div class="sub ${m.online ? 'group-online-now' : ''}">${m.online ? '● Online agora' : esc(statusLabel(m.status))}</div>
        </div>
        <div class="actions compact">${g.isAdmin && m.id !== meId
          ? `<button class="btn small danger" data-group-remove="${m.id}">Remover</button>` : ''}</div>
      </li>`).join('')
    : '<li class="muted">Ninguém online agora. Toque em Todos pra ver todo mundo. 👥</li>';
}
function renderGroupInfo() {
  const g = state.openGroup;
  if (!g) return;
  const memberIds = new Set((g.members || []).map((m) => m.id));
  const addable = state.contacts.filter((p) => !memberIds.has(p.id));
  $('group-info-body').innerHTML = `
    <div class="group-info-head">
      <div class="avatar big group-info-avatar">${groupAvatarHtml(g)}</div>
      <div class="group-info-name">${esc(g.name)} 🔥</div>
      <div class="sub"><span class="group-online-now">● ${g.onlineCount} online agora</span> · ${g.memberCount} ${g.memberCount === 1 ? 'membro' : 'membros'}</div>
    </div>
    <div class="group-members-head">
      <h3>Membros</h3><span class="group-members-total">${g.memberCount}</span>
    </div>
    <div class="group-members-tabs" role="group" aria-label="Filtrar membros">
      <button type="button" data-group-members-tab="online" aria-pressed="true">Online • ${g.onlineCount}</button>
      <button type="button" data-group-members-tab="todos" aria-pressed="false">Todos</button>
    </div>
    <ul id="group-members-list" class="people group-members-list"></ul>
    <button id="btn-group-invite" class="btn group-invite-btn" type="button">➕ Convidar pessoas</button>
    ${g.isAdmin ? `
    <h3>⚙️ Admin do grupo</h3>
    <label>Nome do grupo<input id="group-info-name" type="text" maxlength="60" value="${esc(g.name)}"></label>
    <label>Emoji do grupo<input id="group-info-emoji" type="text" maxlength="8" value="${esc(g.emoji || '👥')}"></label>
    <button id="btn-group-rename" class="btn primary" type="button">Salvar nome/emoji</button>
    <h3 id="group-add-title">➕ Adicionar membros</h3>
    <div class="group-member-picker">${addable.length ? addable.map((p) => `
      <label class="check group-member-check">
        <input type="checkbox" data-group-add="${p.id}">
        <span class="avatar mini ${levelClass(p)}">${avatarHtml(p)}</span>
        <span>${nameHtml(p)}</span>
      </label>`).join('')
      : '<p class="muted">Todos os seus contatos aceitos já estão no grupo.</p>'}</div>
    ${addable.length ? '<button id="btn-group-add" class="btn primary" type="button">Adicionar ao grupo</button>' : ''}
    ` : ''}
    <div class="row wrap">
      <button id="btn-group-video-info" class="btn" type="button">🎥 Vídeo em grupo (em breve)</button>
      <button id="btn-group-leave" class="btn danger" type="button">🚪 Sair do grupo</button>
      ${g.isAdmin ? '<button id="btn-group-delete" class="btn danger" type="button">🗑️ Apagar grupo</button>' : ''}
    </div>`;
  const renameBtn = $('btn-group-rename');
  if (renameBtn) renameBtn.addEventListener('click', async () => {
    try {
      const data = await api(`/api/groups/${g.id}`, {
        method: 'PATCH',
        body: { name: $('group-info-name').value.trim(), emoji: $('group-info-emoji').value.trim() },
      });
      state.openGroup = data.group;
      renderGroupHead(data.group);
      renderGroupInfo();
      loadGroups();
      toast('Grupo atualizado! 👥');
    } catch (ex) { toast(ex.message); }
  });
  const addBtn = $('btn-group-add');
  if (addBtn) addBtn.addEventListener('click', async () => {
    const memberIds = [...document.querySelectorAll('[data-group-add]:checked')]
      .map((el) => el.dataset.groupAdd);
    if (!memberIds.length) { toast('Escolha quem vai entrar no grupo. 👥'); return; }
    try {
      const data = await api(`/api/groups/${g.id}/members`, { method: 'POST', body: { memberIds } });
      state.openGroup = data.group;
      renderGroupHead(data.group);
      renderGroupInfo();
      loadGroups();
      toast('Membro adicionado ao grupo! 👥');
    } catch (ex) { toast(ex.message); }
  });
  renderGroupMembersList();
  $('group-info-body').querySelectorAll('[data-group-members-tab]').forEach((btn) =>
    btn.addEventListener('click', () => {
      groupInfoTab = btn.dataset.groupMembersTab;
      renderGroupMembersList();
    }));
  $('btn-group-invite').addEventListener('click', () => {
    const addTitle = $('group-add-title');
    if (addTitle) addTitle.scrollIntoView({ behavior: 'smooth', block: 'start' });
    else toast('Só o admin do grupo pode adicionar membros. 👑');
  });
  $('btn-group-video-info').addEventListener('click', () =>
    toast('🎥 Chamada de vídeo em grupo em breve! Por enquanto, o grupo é de conversa. 👥'));
  $('btn-group-leave').addEventListener('click', async (e) => {
    if (!e.currentTarget.dataset.armed) {
      e.currentTarget.dataset.armed = '1';
      e.currentTarget.textContent = 'Tem certeza? Toque de novo pra sair';
      return;
    }
    try {
      await api(`/api/groups/${g.id}/leave`, { method: 'POST', body: {} });
      $('group-info').classList.add('hidden');
      state.openGroup = null;
      switchTab('contacts', { navReplace: true });
      loadGroups();
      toast('Você saiu do grupo. 👥');
    } catch (ex) { toast(ex.message); }
  });
  const delBtn = $('btn-group-delete');
  if (delBtn) delBtn.addEventListener('click', async (e) => {
    if (!e.currentTarget.dataset.armed) {
      e.currentTarget.dataset.armed = '1';
      e.currentTarget.textContent = 'Tem certeza? Toque de novo pra apagar';
      return;
    }
    try {
      await api(`/api/groups/${g.id}`, { method: 'DELETE' });
      $('group-info').classList.add('hidden');
      state.openGroup = null;
      switchTab('contacts', { navReplace: true });
      loadGroups();
      toast('Grupo apagado. 👥');
    } catch (ex) { toast(ex.message); }
  });
}
$('group-info-body').addEventListener('click', async (e) => {
  const btn = e.target.closest('[data-group-remove]');
  const g = state.openGroup;
  if (!btn || !g) return;
  try {
    const data = await api(`/api/groups/${g.id}/members/${btn.dataset.groupRemove}`, { method: 'DELETE' });
    if (data.group) state.openGroup = data.group;
    renderGroupHead(state.openGroup);
    renderGroupInfo();
    loadGroups();
    toast('Membro removido do grupo.');
  } catch (ex) { toast(ex.message); }
});
$('group-info-back').addEventListener('click', () =>
  navBackOr(() => $('group-info').classList.add('hidden'),
    (cur, prev) => cur.layers.includes('group-info') && !prev.layers.includes('group-info')));
$('group-info').addEventListener('click', (e) => {
  if (e.target === $('group-info')) {
    navBackOr(() => $('group-info').classList.add('hidden'),
      (cur, prev) => cur.layers.includes('group-info') && !prev.layers.includes('group-info'));
  }
});
$('group-create').addEventListener('click', (e) => {
  if (e.target === $('group-create')) {
    navBackOr(() => $('group-create').classList.add('hidden'),
      (cur, prev) => cur.layers.includes('group-create') && !prev.layers.includes('group-create'));
  }
});

// ---------- Fotos: galeria do perfil e status de 24h ----------
// Filtros "pra ficar elegante": prévia em CSS e o mesmo efeito é
// aplicado no canvas ao publicar, então a foto salva já vai filtrada.
// Filtros "pra ficar elegante" + EFEITOS de foto aprovados pelo wilton
// (2026-12-10): prévia ao vivo no canvas e o mesmo desenho é gravado na
// imagem ao publicar. Tudo desenhado no aparelho, custo zero de servidor.
// Cada efeito tem minLevel (regra do wilton, 2026-12-10): os 6 primeiros
// são livres para todos; anime/borboleta/neon/preto e branco desbloqueiam
// subindo de nível nas missões. Dono sempre tudo liberado (nível Lenda).
// === EFEITOS DE FOTO (início — trecho testável isolado) ===
const PHOTO_FILTERS = {
  normal: 'none',
  pb: 'grayscale(1)',
  quente: 'sepia(0.45) saturate(1.4) hue-rotate(-10deg)',
  frio: 'saturate(1.1) hue-rotate(15deg) brightness(1.05)',
  vivo: 'saturate(1.7) contrast(1.15)',
};
const PHOTO_EFFECTS = [
  { id: 'moldura', label: 'Moldura verde e amarela', short: 'Moldura', icon: '🖼️', minLevel: 1 },
  { id: 'coracoes', label: 'Corações flutuando', short: 'Corações', icon: '💖', minLevel: 1 },
  { id: 'chamas', label: 'Chamas de fogo', short: 'Chamas', icon: '🔥', minLevel: 1 },
  { id: 'estrela', label: 'Brilho de estrela', short: 'Brilho', icon: '⭐', minLevel: 1 },
  { id: 'megafone', label: 'Megafone OU OU OU', short: 'OU OU OU', icon: '📣', minLevel: 1 },
  { id: 'retro', label: 'Retrô anos 2000', short: 'Retrô', icon: '📸', minLevel: 1 },
  { id: 'confete', label: 'Confete de festa', short: 'Confete', icon: '🎉', minLevel: 1 },
  // 10 efeitos novos gratis por missao (wilton, 2026-12-10): nao sao
  // pagos; desbloqueiam por nivel/missao (Nv1-Nv5), na camera ao
  // vivo, no editor e na Loja. Premium pago fica pra depois.
  { id: 'arco-iris', label: 'Arco-íris', short: 'Arco-íris', icon: '🌈', minLevel: 1 },
  { id: 'bolhas', label: 'Bolhas', short: 'Bolhas', icon: '🫧', minLevel: 1 },
  { id: 'pb', label: 'Preto e branco', short: 'P&B', icon: '🖤', minLevel: 2 },
  { id: 'gelo', label: 'Gelo e neve', short: 'Gelo', icon: '❄️', minLevel: 2 },
  { id: 'estrelas-douradas', label: 'Estrelas douradas', short: 'Estrelas', icon: '🌟', minLevel: 2 },
  { id: 'flores', label: 'Flores', short: 'Flores', icon: '🌸', minLevel: 2, primavera: true },
  { id: 'neon', label: 'Neon', short: 'Neon', icon: '💜', minLevel: 3 },
  { id: 'nuvem-fofa', label: 'Nuvem fofa', short: 'Nuvem', icon: '☁️', minLevel: 3 },
  { id: 'brilho-rosa', label: 'Brilho rosa', short: 'Rosa', icon: '💗', minLevel: 3 },
  { id: 'borboleta', label: 'Borboletas', short: 'Borboletas', icon: '🦋', minLevel: 4, primavera: true },
  { id: 'ouro', label: 'Ouro luxo', short: 'Ouro', icon: '👑', minLevel: 4 },
  { id: 'raio', label: 'Raio', short: 'Raio', icon: '⚡', minLevel: 4 },
  { id: 'confete-colorido', label: 'Confete colorido', short: 'Confete+', icon: '🎊', minLevel: 4 },
  { id: 'anime', label: 'Anime', short: 'Anime', icon: '🎌', minLevel: 5 },
  { id: 'galaxia', label: 'Galáxia', short: 'Galáxia', icon: '🌌', minLevel: 5 },
  { id: 'asas', label: 'Asas', short: 'Asas', icon: '🪽', minLevel: 5 },
  { id: 'coroa-flores', label: 'Fundo de flores', short: 'Fundo flores', icon: '🌸', minLevel: 5, primavera: true },
  { id: 'diamante', label: 'Diamante Lenda', short: 'Diamante', icon: '💎', minLevel: 6 },
  // 9 efeitos PREMIUM de camera (wilton, 2026-12-10; ninja
  // removido em 2026-12-11): pagos na Loja,
  // preco por UNIDADE; nivel nao libera. Compra pelo app em breve
  // (honesto, sem cobranca). Dono/Ana/Jo: tudo liberado.
  { id: 'premium-ouro-luxo', label: 'Ouro luxo Premium', short: 'Ouro luxo', icon: '🪙', premium: true, price: 'R$ 4,99' },
  { id: 'premium-diamante-azul', label: 'Diamante azul Premium', short: 'Diamante azul', icon: '💠', premium: true, price: 'R$ 4,99' },
  { id: 'premium-fogo-realista', label: 'Fogo realista Premium', short: 'Fogo real', icon: '🔥', premium: true, price: 'R$ 4,99' },
  { id: 'premium-galaxia', label: 'Galáxia Premium', short: 'Galáxia+', icon: '🌌', premium: true, packOnly: true },
  // Galáxia Real 🌠 (leão, 2026-12-23): NOVO no Pacote Galáxia
  // Premium, packOnly sem varejo; lua/Saturno reais + meteoros.
  { id: 'premium-galaxia-real', label: 'Galáxia Real', short: 'Galáxia Real', icon: '🌠', premium: true, packOnly: true },
  // Dragão: fica no catálogo só pra Loja vender; callLiveOnly tira
  // da câmera/foto (wilton, 2026-12-20: só videochamada e live).
  { id: 'premium-dragao', label: 'Dragão Premium', short: 'Dragão', icon: '🐉', premium: true, price: 'R$ 4,99', callLiveOnly: true },
  { id: 'premium-mascara', label: 'Máscara Premium', short: 'Máscara', icon: '🎭', premium: true, price: 'R$ 4,99', fullAccessOnly: true },
  { id: 'premium-coroa-ouro', label: 'Coroa de ouro Premium', short: 'Coroa ouro', icon: '👑', premium: true, price: 'R$ 4,99' },
  { id: 'premium-neon-cyber', label: 'Neon cyber Premium', short: 'Neon cyber', icon: '🤖', premium: true, price: 'R$ 4,99' },
  { id: 'premium-cristal-gelo', label: 'Cristal gelo Premium', short: 'Cristal', icon: '🧊', premium: true, price: 'R$ 4,99' },
  { id: 'premium-brasil-luxo', label: 'Brasil luxo Premium', short: 'Brasil luxo', icon: '🇧🇷', premium: true, price: 'R$ 4,99' },
  // Pastas pagas de ROSTO 👼🎃 (wilton, 2026-12-11): efeito grudado
  // no rosto na videochamada, na câmera e na foto publicada. Desenho
  // vende em PASTA (regra dele), preço maior que os premium soltos:
  // Anjo Angelical R$ 14,99 (3 efeitos) e Halloween de Rosto
  // R$ 4,99 (só a caveira — vampiro, bruxa, lobo e gato preto
  // removidos em 2026-12-11 a pedido do wilton). price
  // = valor de referência de cada um
  // (pra conta do desconto da pasta); NÃO vende solto na Loja.
  // wilton/Ana/VIPs: tudo liberado. Desenho original nosso.
  { id: 'rosto-anjo', label: 'Anjo Angelical', short: 'Anjo', icon: '👼', premium: true, price: 'R$ 7,99', faceFolder: 'anjo-angelical', folderLabel: '👼 Pasta Anjo Angelical', folderPrice: 'R$ 14,99' },
  { id: 'rosto-anjo-dourado', label: 'Anjo Dourado', short: 'Anjo ouro', icon: '🌟', premium: true, price: 'R$ 7,99', faceFolder: 'anjo-angelical', folderLabel: '👼 Pasta Anjo Angelical', folderPrice: 'R$ 14,99' },
  { id: 'rosto-anjo-celeste', label: 'Anjo Celeste', short: 'Celeste', icon: '☁️', premium: true, price: 'R$ 7,99', faceFolder: 'anjo-angelical', folderLabel: '👼 Pasta Anjo Angelical', folderPrice: 'R$ 14,99' },
  { id: 'rosto-caveira', label: 'Caveira', short: 'Caveira', icon: '💀', premium: true, price: 'R$ 7,99', faceFolder: 'halloween-rosto', folderLabel: '🎃 Pasta Halloween', folderPrice: 'R$ 14,99' },
  // Efeitos SAZONAIS (wilton, 2026-12-10): mesmo pique das figurinhas
  // sazonais, gratis so nos dias do evento, sem misturar as janelas:
  // Natal 24-28 dez; Ano Novo 31 dez-2 jan. Fora da janela, cadeado
  // com a data. Dono/Ana/Jo: sempre aberto.
  { id: 'natal-neve', label: 'Natal Neve', short: 'Neve', icon: '❄️', minLevel: 1, seasonal: 'natal' },
  { id: 'natal-arvore', label: 'Natal Árvore', short: 'Árvore', icon: '🎄', minLevel: 1, seasonal: 'natal' },
  { id: 'natal-gorro', label: 'Natal Papai Noel', short: 'Papai Noel', icon: '🎅', minLevel: 1, seasonal: 'natal' },
  { id: 'natal-luzinhas', label: 'Natal Luzinhas', short: 'Luzinhas', icon: '🌟', minLevel: 1, seasonal: 'natal' },
  { id: 'ano-novo-fogos', label: 'Ano Novo Fogos', short: 'Fogos', icon: '🎆', minLevel: 1, seasonal: 'ano-novo' },
  { id: 'ano-novo-confete-dourado', label: 'Ano Novo Confete dourado', short: 'Confete ouro', icon: '🎊', minLevel: 1, seasonal: 'ano-novo' },
  { id: 'ano-novo-champanhe', label: 'Ano Novo Champanhe', short: 'Champanhe', icon: '🥂', minLevel: 1, seasonal: 'ano-novo' },
];
// Janelas dos efeitos sazonais (mesmas das figurinhas, America/Sao_Paulo).
const SEASONAL_PHOTO_EFFECT_WINDOWS = {
  natal: { label: '🎄 Natal', start: [12, 24], end: [12, 28], seasonLabel: '24 a 28 de dezembro', shortLabel: '24–28 dez', opensLabel: '24 de dezembro' },
  'ano-novo': { label: '🥂 Ano Novo', start: [12, 31], end: [1, 2], seasonLabel: '31 de dezembro a 2 de janeiro', shortLabel: '31 dez–2 jan', opensLabel: '31 de dezembro' },
};
function seasonalPhotoEffectWindow(effect) {
  return (effect && effect.seasonal && SEASONAL_PHOTO_EFFECT_WINDOWS[effect.seasonal]) || null;
}
function seasonalPhotoEffectOpen(effect, at = new Date()) {
  const win = seasonalPhotoEffectWindow(effect);
  if (!win) return false;
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo', month: '2-digit', day: '2-digit',
  }).formatToParts(at);
  const get = (t) => Number(parts.find((p) => p.type === t).value);
  const today = get('month') * 100 + get('day');
  const start = win.start[0] * 100 + win.start[1];
  const end = win.end[0] * 100 + win.end[1];
  return start <= end ? (today >= start && today <= end) : (today >= start || today <= end);
}
function seasonalPhotoEffectLockedNote(effect) {
  const win = seasonalPhotoEffectWindow(effect);
  return win ? `🔒 O efeito ${effect.label} é de época: libera dia ${win.opensLabel} (grátis de ${win.seasonLabel})!` : '';
}
function photoEffectById(id) { return PHOTO_EFFECTS.find((e) => e.id === id) || null; }
// Alguns efeitos mexem na base da foto (filtro CSS do canvas), combinável
// com o filtro escolhido; os outros são camada desenhada por cima.
const PHOTO_EFFECT_BASE = {
  retro: 'sepia(0.55) saturate(1.25) contrast(1.05) brightness(1.03)',
  // Anime FORTE (leão, 2026-12-23): cor viva de desenho japonês,
  // bem visível na live/chamada/foto — filtro leve (CSS), sem
  // transformar a pessoa em desenho nem pesar no aparelho.
  anime: 'saturate(2.2) contrast(1.34) brightness(1.08)',
  neon: 'saturate(1.6) contrast(1.2) brightness(0.98)',
  pb: 'grayscale(1) contrast(1.12)',
  gelo: 'saturate(0.85) hue-rotate(18deg) brightness(1.12) contrast(1.02)',
  ouro: 'sepia(0.28) saturate(1.35) brightness(1.05)',
  galaxia: 'saturate(1.35) contrast(1.15) brightness(0.94) hue-rotate(-12deg)',
  diamante: 'saturate(1.15) brightness(1.08) contrast(1.08) hue-rotate(8deg)',
  'arco-iris': 'saturate(1.45) contrast(1.08) brightness(1.05)',
  bolhas: 'saturate(1.2) brightness(1.1) contrast(1.02)',
  'estrelas-douradas': 'sepia(0.22) saturate(1.35) brightness(1.06)',
  flores: 'saturate(1.35) brightness(1.07) hue-rotate(-6deg)',
  'nuvem-fofa': 'saturate(0.92) brightness(1.14) contrast(0.96)',
  'brilho-rosa': 'saturate(1.3) brightness(1.08) hue-rotate(-10deg)',
  raio: 'saturate(1.25) contrast(1.22) brightness(1.02)',
  'confete-colorido': 'saturate(1.6) contrast(1.12) brightness(1.04)',
  asas: 'saturate(1.12) brightness(1.12) contrast(1.02)',
  'coroa-flores': 'saturate(1.4) brightness(1.06)',
  'premium-ouro-luxo': 'sepia(0.34) saturate(1.45) brightness(1.06) contrast(1.08)',
  'premium-diamante-azul': 'saturate(1.2) brightness(1.1) contrast(1.1) hue-rotate(10deg)',
  'premium-fogo-realista': 'sepia(0.3) saturate(1.55) contrast(1.18) brightness(1.0)',
  'premium-galaxia': 'saturate(1.5) contrast(1.2) brightness(0.92) hue-rotate(-16deg)',
  'premium-galaxia-real': 'saturate(1.35) contrast(1.18) brightness(0.9) hue-rotate(-14deg)',
  'premium-dragao': 'saturate(1.4) contrast(1.14) brightness(1.02) hue-rotate(-8deg)',
  'premium-mascara': 'grayscale(0.85) contrast(1.22) brightness(0.98)',
  'premium-coroa-ouro': 'sepia(0.26) saturate(1.4) brightness(1.07)',
  'premium-neon-cyber': 'saturate(1.75) contrast(1.28) brightness(0.96) hue-rotate(-10deg)',
  'premium-cristal-gelo': 'saturate(0.9) hue-rotate(16deg) brightness(1.14) contrast(1.04)',
  'premium-brasil-luxo': 'saturate(1.55) contrast(1.14) brightness(1.05)',
  'natal-neve': 'saturate(0.95) hue-rotate(10deg) brightness(1.1) contrast(1.03)',
  'natal-arvore': 'saturate(1.35) brightness(1.05) contrast(1.08)',
  'natal-gorro': 'saturate(1.4) brightness(1.07) contrast(1.06)',
  'natal-luzinhas': 'saturate(1.3) brightness(1.04) contrast(1.1)',
  'ano-novo-fogos': 'saturate(1.45) contrast(1.18) brightness(0.97)',
  'ano-novo-confete-dourado': 'sepia(0.2) saturate(1.45) brightness(1.08) contrast(1.08)',
  'ano-novo-champanhe': 'sepia(0.16) saturate(1.3) brightness(1.09) contrast(1.05)',
  // Bases dos efeitos de desenho/animal da videochamada (grátis/missão).
  'desenho-animado': 'saturate(1.7) contrast(1.2) brightness(1.05)',
  quadrinhos: 'saturate(1.5) contrast(1.35) brightness(1.03)',
  aquarela: 'saturate(1.25) brightness(1.08) contrast(0.92)',
  lapis: 'grayscale(1) contrast(1.15) brightness(1.05)',
  pixel: 'saturate(1.4) contrast(1.25) brightness(1.03)',
  tinta: 'saturate(1.2) contrast(1.3) brightness(1.02)',
  'neon-desenho': 'saturate(1.6) contrast(1.2) brightness(0.98)',
  'animal-cachorro': 'saturate(1.25) brightness(1.05)',
  'animal-gato': 'saturate(1.25) brightness(1.05)',
  'animal-coelho': 'saturate(1.2) brightness(1.08)',
  'animal-urso': 'sepia(0.2) saturate(1.25) brightness(1.04)',
  'animal-raposa': 'sepia(0.18) saturate(1.4) brightness(1.04)',
  'animal-leao': 'sepia(0.24) saturate(1.4) brightness(1.05)',
  'animal-sapo': 'saturate(1.35) hue-rotate(8deg) brightness(1.05)',
  'animal-panda': 'saturate(1.15) brightness(1.07) contrast(1.05)',
  // Bases das pastas de rosto (anjo clareia, Halloween escurece).
  'rosto-anjo': 'saturate(1.1) brightness(1.18) contrast(1.02)',
  'rosto-anjo-dourado': 'sepia(0.16) saturate(1.3) brightness(1.16)',
  'rosto-anjo-celeste': 'saturate(1.08) brightness(1.17) hue-rotate(6deg)',
  'rosto-caveira': 'saturate(0.72) contrast(1.22) brightness(1.02)',
};
function photoBaseFilter(filter, effectId) {
  const parts = [];
  if (filter && filter !== 'normal' && PHOTO_FILTERS[filter]) parts.push(PHOTO_FILTERS[filter]);
  if (PHOTO_EFFECT_BASE[effectId]) parts.push(PHOTO_EFFECT_BASE[effectId]);
  return parts.length ? parts.join(' ') : 'none';
}
// Sorteio com semente fixa: a prévia sai igualzinha à foto publicada.
function seededRandom(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function drawHeart(ctx, x, y, s, color, alpha) {
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(x, y + s * 0.35);
  ctx.bezierCurveTo(x, y, x - s * 0.55, y - s * 0.1, x - s * 0.55, y + s * 0.28);
  ctx.bezierCurveTo(x - s * 0.55, y + s * 0.62, x - s * 0.2, y + s * 0.8, x, y + s);
  ctx.bezierCurveTo(x + s * 0.2, y + s * 0.8, x + s * 0.55, y + s * 0.62, x + s * 0.55, y + s * 0.28);
  ctx.bezierCurveTo(x + s * 0.55, y - s * 0.1, x, y, x, y + s * 0.35);
  ctx.fill();
  ctx.restore();
}
function drawFlame(ctx, x, y, s, lean) {
  // Chama simples em camadas (desenho próprio): vermelha, laranja, amarela.
  const layers = [['#e63b12', 1], ['#ff7a00', 0.72], ['#ffc400', 0.45]];
  for (const [color, k] of layers) {
    const h = s * k, w = s * 0.42 * k;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(x - w, y);
    ctx.bezierCurveTo(x - w, y - h * 0.45, x - w * 0.25, y - h * 0.6, x + lean * s * 0.3, y - h);
    ctx.bezierCurveTo(x + w * 0.55, y - h * 0.55, x + w, y - h * 0.4, x + w, y);
    ctx.quadraticCurveTo(x, y + s * 0.08, x - w, y);
    ctx.fill();
  }
}
function drawSparkle(ctx, x, y, s, color, alpha) {
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(x, y - s);
  ctx.quadraticCurveTo(x, y, x + s, y);
  ctx.quadraticCurveTo(x, y, x, y + s);
  ctx.quadraticCurveTo(x, y, x - s, y);
  ctx.quadraticCurveTo(x, y, x, y - s);
  ctx.fill();
  ctx.restore();
}
function drawButterfly(ctx, x, y, s, color, angle) {
  // Borboleta genérica de desenho próprio (nada de logo de terceiros).
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.fillStyle = color;
  for (const side of [-1, 1]) {
    ctx.beginPath(); // asa de cima
    ctx.ellipse(side * s * 0.42, -s * 0.28, s * 0.46, s * 0.3, side * -0.6, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 0.75;
    ctx.beginPath(); // asa de baixo
    ctx.ellipse(side * s * 0.36, s * 0.3, s * 0.38, s * 0.26, side * 0.6, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 1;
  }
  ctx.fillStyle = '#333';
  ctx.beginPath();
  ctx.ellipse(0, 0, s * 0.09, s * 0.48, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#333';
  ctx.lineWidth = Math.max(1.5, s * 0.05);
  for (const side of [-1, 1]) { // anteninhas
    ctx.beginPath();
    ctx.moveTo(0, -s * 0.42);
    ctx.quadraticCurveTo(side * s * 0.3, -s * 0.75, side * s * 0.45, -s * 0.8);
    ctx.stroke();
  }
  ctx.restore();
}
function drawStar5(ctx, x, y, s, color, alpha, angle = 0) {
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.fillStyle = color;
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const r = i % 2 ? s * 0.45 : s;
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    const px = Math.cos(a) * r, py = Math.sin(a) * r;
    if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
  }
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}
function drawFlower(ctx, x, y, s, petal, center, angle = 0, alpha = 1) {
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.fillStyle = petal;
  for (let i = 0; i < 5; i++) {
    const a = (i * Math.PI * 2) / 5;
    ctx.beginPath();
    ctx.ellipse(Math.cos(a) * s * 0.55, Math.sin(a) * s * 0.55,
      s * 0.5, s * 0.32, a, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.fillStyle = center;
  ctx.beginPath();
  ctx.arc(0, 0, s * 0.34, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}
function drawCloud(ctx, x, y, s, alpha = 0.95) {
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.fillStyle = '#ffffff';
  for (const [dx, dy, r] of [[-0.55, 0.12, 0.42], [-0.18, -0.14, 0.55],
    [0.28, -0.08, 0.48], [0.62, 0.14, 0.36], [0.05, 0.18, 0.5]]) {
    ctx.beginPath();
    ctx.arc(x + dx * s, y + dy * s, r * s, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}
function drawBolt(ctx, x, y, s, alpha = 1) {
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.fillStyle = '#ffd600';
  ctx.strokeStyle = '#ff8f00';
  ctx.lineWidth = Math.max(1.5, s * 0.05);
  ctx.shadowColor = 'rgba(255,214,0,.95)';
  ctx.shadowBlur = s * 0.22;
  ctx.beginPath();
  ctx.moveTo(x + s * 0.18, y - s);
  ctx.lineTo(x - s * 0.42, y + s * 0.12);
  ctx.lineTo(x - s * 0.02, y + s * 0.12);
  ctx.lineTo(x - s * 0.22, y + s);
  ctx.lineTo(x + s * 0.48, y - s * 0.18);
  ctx.lineTo(x + s * 0.06, y - s * 0.18);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}
function drawWing(ctx, x, y, s, side, flap = 0, colors = ['#ffffff', '#e3f2fd', '#bbdefb']) {
  // Asa de penas em camadas (desenho proprio), abrindo pra fora.
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(side, 1);
  ctx.rotate(-0.18 - flap);
  for (let row = 0; row < 3; row++) {
    const n = 5 - row;
    for (let i = 0; i < n; i++) {
      const fx = s * (0.18 + i * 0.17);
      const fy = s * (row * 0.16 - i * 0.045);
      const len = s * (0.52 - row * 0.1 - i * 0.035);
      ctx.save();
      ctx.translate(fx, fy);
      ctx.rotate(-0.5 + i * 0.13 + row * 0.1);
      ctx.globalAlpha = 0.92 - row * 0.14;
      ctx.fillStyle = colors[row] || colors[colors.length - 1];
      ctx.strokeStyle = 'rgba(144,202,249,.8)';
      ctx.lineWidth = Math.max(1, s * 0.012);
      ctx.beginPath();
      ctx.ellipse(len / 2, 0, len / 2, s * 0.085, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }
  }
  ctx.restore();
}
function roundRectPath(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
// ---------- Efeito GRUDADO NO ROSTO 📷🎥✨ (wilton, 2026-12-11) ----------
// Gorro, orelhas de bicho, coroa, asas, coroa de flores
// e arco-íris acompanham o rosto: posição, tamanho proporcional e
// inclinação, sem a pessoa precisar encaixar a cara no efeito.
// Detecção leve NO APARELHO, sem biblioteca e sem mandar imagem pra
// lugar nenhum (não identifica ninguém, só acha ONDE está o rosto):
//  1) FaceDetector nativo do navegador, quando existe (Chrome);
//  2) senão, segmentação por tom de pele numa miniatura de ~96px.
// Sem rosto achado (ou sem suporte), vale o desenho central de
// sempre, proporcional à tela — nunca quebra e nunca some.
const FACE_EFFECT_IDS = new Set([
  'natal-gorro', 'asas', 'arco-iris', 'ouro', 'diamante',
  'premium-coroa-ouro', 'premium-brasil-luxo',
  'premium-diamante-azul', 'premium-dragao', 'premium-mascara', 'borboleta',
  // Pastas pagas de rosto (wilton, 2026-12-11): anjo + Halloween.
  'rosto-anjo', 'rosto-anjo-dourado', 'rosto-anjo-celeste',
  'rosto-caveira',
]);
function isFaceEffect(effectId) {
  return !!effectId && (FACE_EFFECT_IDS.has(effectId) || effectId.startsWith('animal-'));
}
// Geometria padrão (fallback): rosto imaginado no centro, do tamanho
// que os desenhos sempre tiveram. cx/cy = centro; w/h = largura/
// altura do rosto; angle = inclinação da linha dos olhos (rad).
function defaultFaceGeometry(w, h) {
  const fw = Math.min(w * 0.56, h * 0.48);
  return { cx: w / 2, cy: h * 0.47, w: fw, h: fw * 1.32, angle: 0, confidence: 0, fallback: true };
}
function clampNum(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
// Tom de pele em YCbCr (faixa clássica, inclusiva pra vários tons) +
// trava simples de cor pra não pegar parede/roupa qualquer.
function isSkinPixel(r, g, b) {
  if (r < 35 || g < 18 || b < 10) return false;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
  if (mx - mn < 14) return false;
  if (r <= g || r <= b) return false;
  const cb = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b;
  const cr = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;
  return cb >= 74 && cb <= 132 && cr >= 130 && cr <= 176;
}
// Acha o rosto nos pixels de uma miniatura (data RGBA, W x H).
// Devolve {x,y,w,h,confidence} normalizado (0..1) ou null.
// prev (opcional): rosto anterior normalizado, pra dar continuidade.
function skinFaceFromPixels(data, W, H, prev) {
  if (!data || W < 12 || H < 12) return null;
  const mask = new Uint8Array(W * H);
  for (let i = 0, p = 0; i < W * H; i++, p += 4) {
    if (isSkinPixel(data[p], data[p + 1], data[p + 2])) mask[i] = 1;
  }
  const seen = new Uint8Array(W * H);
  const stack = [];
  let best = null;
  for (let start = 0; start < W * H; start++) {
    if (!mask[start] || seen[start]) continue;
    // Componente conexo (flood fill iterativo, 4 direções).
    let area = 0, minX = W, maxX = 0, minY = H, maxY = 0;
    const rows = new Map(); // y -> [minX, maxX, contagem]
    stack.length = 0; stack.push(start); seen[start] = 1;
    while (stack.length) {
      const idx = stack.pop();
      const x = idx % W, y = (idx / W) | 0;
      area++;
      if (x < minX) minX = x; if (x > maxX) maxX = x;
      if (y < minY) minY = y; if (y > maxY) maxY = y;
      const row = rows.get(y);
      if (row) { if (x < row[0]) row[0] = x; if (x > row[1]) row[1] = x; row[2]++; }
      else rows.set(y, [x, x, 1]);
      if (x > 0 && mask[idx - 1] && !seen[idx - 1]) { seen[idx - 1] = 1; stack.push(idx - 1); }
      if (x < W - 1 && mask[idx + 1] && !seen[idx + 1]) { seen[idx + 1] = 1; stack.push(idx + 1); }
      if (y > 0 && mask[idx - W] && !seen[idx - W]) { seen[idx - W] = 1; stack.push(idx - W); }
      if (y < H - 1 && mask[idx + W] && !seen[idx + W]) { seen[idx + W] = 1; stack.push(idx + W); }
    }
    const bw = maxX - minX + 1, bh = maxY - minY + 1;
    const areaFrac = area / (W * H);
    if (areaFrac < 0.006 || bw < W * 0.09 || bh < H * 0.1) continue;
    // Pescoço/ombros grudam no rosto: a largura da CABEÇA é medida
    // nas linhas de cima (ombro largo embaixo não conta); corta no
    // pescoço (largura desaba), no salto pros ombros (largura
    // explode) ou em ~1,6x a largura da cabeça.
    let widestY = minY, widest = 0;
    let headEnd = minY + Math.min(bh * 0.38, W * 0.42);
    // Salto brusco de largura = ombros começando; cabeça é antes.
    let soFar = 0;
    for (let y = minY; y <= maxY; y++) {
      const row = rows.get(y);
      const rw = row ? row[1] - row[0] + 1 : 0;
      if (y - minY > 4 && soFar > 6 && rw > soFar * 1.45 && rw - soFar > 6) {
        headEnd = Math.min(headEnd, y - 1);
        break;
      }
      if (rw > soFar) soFar = rw;
    }
    rows.forEach((row, y) => {
      if (y > headEnd) return;
      const rw = row[1] - row[0] + 1;
      if (rw > widest) { widest = rw; widestY = y; }
    });
    if (!widest) widest = bw;
    let cutY = Math.min(maxY, Math.round(minY + widest * 1.6));
    for (let y = widestY + 2; y <= maxY; y++) {
      const row = rows.get(y);
      const rw = row ? row[1] - row[0] + 1 : 0;
      if (!row || rw < widest * 0.42 || rw > widest * 1.5) { cutY = Math.min(cutY, y - 1); break; }
    }
    // Recalcula a caixa só com as linhas do rosto (sem ombros).
    let fx0 = W, fx1 = 0, fArea = 0;
    for (let y = minY; y <= cutY; y++) {
      const row = rows.get(y);
      if (!row) continue;
      if (row[0] < fx0) fx0 = row[0];
      if (row[1] > fx1) fx1 = row[1];
      fArea += row[2];
    }
    if (fx1 <= fx0 || cutY <= minY) continue;
    const fw = fx1 - fx0 + 1, fh = cutY - minY + 1;
    const aspect = fw / fh;
    const fill = fArea / (fw * fh);
    const cxN = (fx0 + fw / 2) / W, cyN = (minY + fh / 2) / H;
    if (aspect < 0.42 || aspect > 1.45 || fill < 0.38) continue;
    if (fw > W * 0.92 && fh > H * 0.92) continue; // fundo inteiro "pele"
    let score = Math.min(1, fArea / (W * H) / 0.16);
    score *= 1 - Math.min(0.55, Math.abs(aspect - 0.78) * 0.65);
    score *= 0.55 + Math.min(0.45, fill * 0.55);
    score *= 1 - Math.min(0.4, Math.abs(cxN - 0.5) * 0.55);
    score *= cyN > 0.82 ? 0.45 : 1;
    if (prev) {
      const dist = Math.hypot(cxN - (prev.x + prev.w / 2), cyN - (prev.y + prev.h / 2));
      score *= 1 - Math.min(0.5, dist * 0.9);
    }
    if (!best || score > best.score) {
      best = { score, fx0, fx1, minY, cutY, fw, fh, rows };
    }
  }
  if (!best || best.score < 0.16) return null;
  // Inclinação estimada: centro das linhas de cima x de baixo do
  // rosto (cabeça virada desloca um em relação ao outro). Suave e
  // limitada; o rastreador suaviza mais ainda antes de desenhar.
  let angle = 0;
  {
    const fh0 = best.cutY - best.minY + 1;
    const band = Math.max(2, Math.round(fh0 * 0.22));
    let topCx = 0, topN = 0, botCx = 0, botN = 0;
    if (best.rows) {
      best.rows.forEach((row, y) => {
        const rcx = (row[0] + row[1]) / 2;
        if (y < best.minY + band) { topCx += rcx; topN++; }
        else if (y > best.cutY - band) { botCx += rcx; botN++; }
      });
      if (topN && botN) {
        const dx = (botCx / botN) - (topCx / topN);
        const dy = Math.max(4, fh0 - band);
        angle = clampNum(Math.atan2(dx, dy), -0.32, 0.32);
        if (Math.abs(angle) < 0.035) angle = 0; // zona morta
      }
    }
  }
  // Pele não inclui cabelo/testa inteira: sobe a caixa e abre um
  // pouquinho dos lados pra virar o rosto inteiro, proporcional.
  const growX = best.fw * 0.07, growTop = best.fh * 0.2;
  const x = clampNum((best.fx0 - growX) / W, 0, 1);
  const y = clampNum((best.minY - growTop) / H, 0, 1);
  const w = clampNum((best.fw + growX * 2) / W, 0.05, 1);
  const h = clampNum((best.fh + growTop) / H, 0.06, 1);
  return { x, y, w, h, angle, confidence: clampNum(best.score, 0, 1), source: 'pele' };
}
// Um rastreador por <video> (câmera do álbum, minha prévia, vídeo da
// outra pessoa). Guarda o rosto suavizado em coordenadas normali-
// zadas do quadro do vídeo; o desenho converte pra tela (cover).
const faceTrackers = new WeakMap();
function faceTrackerFor(video) {
  let tr = faceTrackers.get(video);
  if (!tr) {
    tr = {
      canvas: null, detector: null, detectorTried: false, busy: false,
      lastTry: 0, face: null, smooth: null, vel: { x: 0, y: 0 }, pending: null,
      lastSeen: 0, lastSmoothAt: 0,
    };
    faceTrackers.set(video, tr);
  }
  return tr;
}
function resetFaceTracker(video) {
  if (!video) return;
  const tr = faceTrackers.get(video);
  if (tr) { tr.face = null; tr.smooth = null; tr.vel = { x: 0, y: 0 }; tr.lastSeen = 0; }
}
function acceptFaceSample(tr, sample, now) {
  if (!sample) return;
  const cx = sample.x + sample.w / 2, cy = sample.y + sample.h / 2;
  // Efeitos Inteligentes (wilton, 2026-12-22): a camera foca no
  // rosto e o efeito fica AGARRADO na cara, proporcional, sem
  // tremer, sem teleportar e sem vagar pela tela.
  if (!tr.smooth || now - tr.lastSeen > 2600) {
    tr.smooth = { cx, cy, w: sample.w, h: sample.h, angle: sample.angle || 0,
      lm: sample.landmarks || null };
    tr.vel = { x: 0, y: 0 };
    tr.pending = null;
  } else {
    const dt = Math.max(16, Math.min(400, now - tr.lastSmoothAt));
    const dx = cx - tr.smooth.cx, dy = cy - tr.smooth.cy;
    const dist = Math.hypot(dx, dy);
    const trusted = sample.source === 'mediapipe' || sample.source === 'nativo';
    // Salto grande: so aceita se a proxima amostra confirmar o
    // mesmo lugar (movimento de verdade / outra pessoa). Salto
    // isolado e falso positivo (mao, ombro, fundo): ignora e o
    // efeito continua colado onde estava.
    const jumpLimit = trusted ? 0.26 : 0.17;
    if (dist > jumpLimit) {
      if (tr.pending && now - tr.pending.at < 500
          && Math.hypot(cx - tr.pending.cx, cy - tr.pending.cy) < 0.07) {
        tr.smooth.cx = cx; tr.smooth.cy = cy;
        tr.smooth.w = sample.w; tr.smooth.h = sample.h;
        tr.smooth.angle = sample.angle || 0;
        tr.smooth.lm = sample.landmarks || tr.smooth.lm;
        tr.vel = { x: 0, y: 0 };
        tr.pending = null;
        tr.face = sample; tr.lastSeen = now; tr.lastSmoothAt = now;
        return;
      }
      tr.pending = { cx, cy, at: now };
      return;
    }
    tr.pending = null;
    // Suavizacao adaptativa por tempo (independe do fps): parado =
    // firme (zona morta anti-tremedeira); movendo = acompanha.
    const tau = dist < 0.008 ? 260 : dist < 0.03 ? 150 : 85;
    let a = 1 - Math.exp(-dt / tau);
    if (dist < 0.004) a *= 0.35;
    if (!trusted) a *= 0.75;
    const nx = tr.smooth.cx + dx * a;
    const ny = tr.smooth.cy + dy * a;
    const vCap = 0.0012;
    tr.vel.x = clampNum(tr.vel.x * 0.6 + ((nx - tr.smooth.cx) / dt) * 0.4, -vCap, vCap);
    tr.vel.y = clampNum(tr.vel.y * 0.6 + ((ny - tr.smooth.cy) / dt) * 0.4, -vCap, vCap);
    if (dist < 0.005) { tr.vel.x *= 0.45; tr.vel.y *= 0.45; }
    tr.smooth.cx = nx; tr.smooth.cy = ny;
    // Tamanho: muda devagar, teto de 4% por amostra (sem pulsar).
    const sizeA = 1 - Math.exp(-dt / 240);
    const clampStep = (cur, target) => cur + clampNum(target - cur, -cur * 0.04, cur * 0.04);
    tr.smooth.w = clampStep(tr.smooth.w, tr.smooth.w + (sample.w - tr.smooth.w) * sizeA);
    tr.smooth.h = clampStep(tr.smooth.h, tr.smooth.h + (sample.h - tr.smooth.h) * sizeA);
    let da = (sample.angle || 0) - tr.smooth.angle;
    while (da > Math.PI) da -= Math.PI * 2;
    while (da < -Math.PI) da += Math.PI * 2;
    if (Math.abs(da) > 0.018) tr.smooth.angle += da * (1 - Math.exp(-dt / 160));
    // Pontos do rosto (olhos/nariz/boca) suavizados junto: sao a
    // ancora fina do focinho, das manchinhas e da caveira.
    if (sample.landmarks) {
      if (!tr.smooth.lm) tr.smooth.lm = sample.landmarks;
      else {
        for (const k of ['eyeL', 'eyeR', 'nose', 'mouth']) {
          const from = tr.smooth.lm[k], to = sample.landmarks[k];
          if (from && to) { from.x += (to.x - from.x) * a; from.y += (to.y - from.y) * a; }
          else if (to) tr.smooth.lm[k] = { x: to.x, y: to.y };
        }
      }
    }
  }
  tr.face = sample;
  tr.lastSeen = now;
  tr.lastSmoothAt = now;
}
// Sensor inteligente de rosto (wilton, 2026-12-20): detector de
// verdade no aparelho (MediaPipe BlazeFace, mesma biblioteca do
// recorte de flores, carregado sob demanda só com efeito de rosto
// ligado; nenhuma imagem sai do celular). A segmentação por pele
// oscila com mão/ombro/fundo e fazia o efeito grande "andar" pela
// tela; ela vira só reserva enquanto o modelo carrega ou se ele
// não carregar (offline/aparelho fraco) — nunca quebra.
let mpFaceDetector = null;
let mpFaceDetectorLoading = null;
let mpFaceDetectorFailed = false;
let mpFaceLastTs = 0;
function loadMpFaceDetector() {
  if (mpFaceDetector) return Promise.resolve(mpFaceDetector);
  if (mpFaceDetectorFailed) return Promise.resolve(null);
  if (mpFaceDetectorLoading) return mpFaceDetectorLoading;
  mpFaceDetectorLoading = (async () => {
    try {
      const vision = await import(
        'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14');
      const api = vision.FaceDetector ? vision : (vision.default || {});
      const { FilesetResolver, FaceDetector: MpFaceDetector } = api;
      if (!FilesetResolver || !MpFaceDetector) throw new Error('sem detector');
      const fileset = await FilesetResolver.forVisionTasks(
        'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm');
      const options = (delegate) => ({
        baseOptions: {
          modelAssetPath: 'https://storage.googleapis.com/mediapipe-models/face_detector/blaze_face_short_range/float16/1/blaze_face_short_range.tflite',
          delegate,
        },
        runningMode: 'VIDEO',
        minDetectionConfidence: 0.5,
      });
      try {
        mpFaceDetector = await MpFaceDetector.createFromOptions(fileset, options('GPU'));
      } catch {
        mpFaceDetector = await MpFaceDetector.createFromOptions(fileset, options('CPU'));
      }
      return mpFaceDetector;
    } catch {
      mpFaceDetectorFailed = true;
      return null;
    } finally {
      mpFaceDetectorLoading = null;
    }
  })();
  return mpFaceDetectorLoading;
}
// Roda o detector MediaPipe num vídeo; true se ele assumiu a
// detecção (achando ou não o rosto), false pra cair na reserva.
function detectFaceMp(video, tr, vw, vh) {
  if (!mpFaceDetector) { loadMpFaceDetector(); return false; }
  try {
    mpFaceLastTs = Math.max(mpFaceLastTs + 1, performance.now());
    const result = mpFaceDetector.detectForVideo(video, mpFaceLastTs);
    const det = result && result.detections && result.detections[0];
    const bb = det && det.boundingBox;
    if (!bb || !bb.width || !bb.height) return true; // sem rosto: mantém o último, sem pular pra pele
    let angle = 0;
    const kp = det.keypoints || [];
    // BlazeFace: 0/1 = olhos (normalizados 0..1).
    if (kp.length >= 2 && kp[0] && kp[1]) {
      angle = Math.atan2((kp[1].y - kp[0].y) * vh, (kp[1].x - kp[0].x) * vw);
      if (angle > Math.PI / 2) angle -= Math.PI;
      if (angle < -Math.PI / 2) angle += Math.PI;
      angle = clampNum(angle, -0.6, 0.6);
      if (Math.abs(angle) < 0.03) angle = 0;
    }
    // Pontos do rosto do BlazeFace: 0/1 olhos, 2 nariz, 3 boca.
    const pt = (i) => (kp[i] && isFinite(kp[i].x) && isFinite(kp[i].y))
      ? { x: kp[i].x, y: kp[i].y } : null;
    const landmarks = (pt(0) && pt(1))
      ? { eyeR: pt(0), eyeL: pt(1), nose: pt(2), mouth: pt(3) } : null;
    acceptFaceSample(tr, {
      x: bb.originX / vw, y: bb.originY / vh,
      w: bb.width / vw, h: bb.height / vh,
      angle, confidence: 0.95, source: 'mediapipe', landmarks,
    }, performance.now());
    return true;
  } catch {
    mpFaceDetectorFailed = true;
    mpFaceDetector = null;
    return false;
  }
}
// Tenta detectar (no máximo ~9x/s por vídeo; o desenho segue a 60fps
// com o rosto suavizado + uma projeção curtinha do movimento).
function maybeDetectFace(video) {
  if (!video || !video.videoWidth || !video.videoHeight || video.readyState < 2) return;
  const tr = faceTrackerFor(video);
  const now = performance.now();
  if (tr.busy || now - tr.lastTry < 90) return;
  tr.lastTry = now;
  const vw = video.videoWidth, vh = video.videoHeight;
  if (!tr.detectorTried) {
    tr.detectorTried = true;
    try {
      if (typeof FaceDetector !== 'undefined') {
        tr.detector = new FaceDetector({ fastMode: true, maxDetectedFaces: 1 });
      }
    } catch { tr.detector = null; }
  }
  const detectSkin = () => {
  try {
    if (!tr.canvas) tr.canvas = document.createElement('canvas');
    const tw = 128, th = Math.max(48, Math.round(128 * vh / vw));
    if (tr.canvas.width !== tw || tr.canvas.height !== th) {
      tr.canvas.width = tw; tr.canvas.height = th;
    }
    const ctx = tr.canvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(video, 0, 0, tw, th);
    const img = ctx.getImageData(0, 0, tw, th);
    const prev = tr.smooth
      ? { x: tr.smooth.cx - tr.smooth.w / 2, y: tr.smooth.cy - tr.smooth.h / 2, w: tr.smooth.w, h: tr.smooth.h }
      : null;
    acceptFaceSample(tr, skinFaceFromPixels(img.data, tw, th, prev), performance.now());
  } catch { /* vídeo protegido/sem pixels: fallback central */ }
  };
  if (detectFaceMp(video, tr, vw, vh)) return;
  if (tr.detector) {
    tr.busy = true;
    tr.detector.detect(video).then((faces) => {
      tr.busy = false;
      const f = faces && faces[0];
      if (!f || !f.boundingBox) { detectSkin(); return; } // sem piscar
      const bb = f.boundingBox;
      let angle = 0;
      const eyes = (f.landmarks || []).filter((l) => l.type === 'eye');
      if (eyes.length >= 2 && eyes[0].locations && eyes[1].locations) {
        const [a, b] = [eyes[0].locations[0], eyes[1].locations[0]];
        if (a && b) {
          angle = Math.atan2(b.y - a.y, b.x - a.x);
          if (angle > Math.PI / 2) angle -= Math.PI;
          if (angle < -Math.PI / 2) angle += Math.PI;
          angle = clampNum(angle, -0.6, 0.6);
        }
      }
      acceptFaceSample(tr, {
        x: bb.x / vw, y: bb.y / vh, w: bb.width / vw, h: bb.height / vh,
        angle, confidence: 0.95, source: 'nativo',
      }, performance.now());
    }).catch(() => { tr.busy = false; tr.detector = null; detectSkin(); });
    return;
  }
  detectSkin();
}
// Rosto atual já convertido pra coordenadas do canvas de desenho
// (respeita o corte do object-fit: cover e o espelho da frontal).
// Sem rosto recente: devolve null e o desenho usa o fallback.
function currentFaceGeometry(video, cw, ch, mirrored) {
  if (!video || !cw || !ch) return null;
  const tr = faceTrackers.get(video);
  if (!tr || !tr.smooth) return null; // nunca viu: fallback central
  const now = performance.now();
  const age = now - tr.lastSeen;
  const vw = video.videoWidth || cw, vh = video.videoHeight || ch;
  const scale = Math.max(cw / vw, ch / vh); // object-fit: cover
  const dw = vw * scale, dh = vh * scale;
  const ox = (cw - dw) / 2, oy = (ch - dh) / 2;
  const ahead = Math.min(age, 60);
  let cx = ox + (tr.smooth.cx + tr.vel.x * ahead) * dw;
  const cy = oy + (tr.smooth.cy + tr.vel.y * ahead) * dh;
  let angle = tr.smooth.angle;
  if (mirrored) { cx = cw - cx; angle = -angle; }
  const geo = {
    cx: clampNum(cx, cw * 0.06, cw * 0.94),
    cy: clampNum(cy, ch * 0.06, ch * 0.94),
    w: clampNum(tr.smooth.w * dw, 24, cw * 0.72),
    h: clampNum(tr.smooth.h * dh, 30, ch * 0.72),
    angle, confidence: tr.face ? tr.face.confidence : 0.5, fallback: false,
    // Perdeu o rosto: segura a ultima posicao ~0,9s e some com
    // elegancia (fade) em vez de pular pro centro ou vagar.
    alpha: age <= 900 ? 1 : Math.max(0, 1 - (age - 900) / 1300),
  };
  if (tr.smooth.lm) {
    const conv = (p) => {
      if (!p) return null;
      let x = ox + p.x * dw;
      if (mirrored) x = cw - x;
      return { x, y: oy + p.y * dh };
    };
    geo.landmarks = {
      eyeL: conv(tr.smooth.lm.eyeL), eyeR: conv(tr.smooth.lm.eyeR),
      nose: conv(tr.smooth.lm.nose), mouth: conv(tr.smooth.lm.mouth),
    };
  }
  return geo;
}
// Foto parada (editor/publicação): mesma detecção por pele, uma vez
// por imagem (cache), pra gorro/coroa nascerem no rosto também.
const imageFaceCache = new WeakMap();
function faceGeometryForImage(img, w, h) {
  if (!img || !w || !h) return null;
  let norm = imageFaceCache.get(img);
  if (norm === undefined) {
    norm = null;
    try {
      const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
      if (iw && ih) {
        const tw = 96, th = Math.max(36, Math.round(96 * ih / iw));
        const c = document.createElement('canvas');
        c.width = tw; c.height = th;
        const ctx = c.getContext('2d', { willReadFrequently: true });
        ctx.drawImage(img, 0, 0, tw, th);
        norm = skinFaceFromPixels(ctx.getImageData(0, 0, tw, th).data, tw, th, null);
      }
    } catch { norm = null; }
    imageFaceCache.set(img, norm);
  }
  if (!norm) return null;
  return {
    cx: (norm.x + norm.w / 2) * w, cy: (norm.y + norm.h / 2) * h,
    w: norm.w * w, h: norm.h * h, angle: norm.angle || 0,
    confidence: norm.confidence, fallback: false,
  };
}
// Arte do Dragão Premium 🐉🔥 (wilton, 2026-12-14): chifres e
// escamas de lava realistas igual à amostra aprovada, centro vazio
// pro rosto aparecer; ancorada no rosto detectado (posição, tamanho
// e inclinação), na câmera, na foto e na prévia da Loja.
let dragonEffectImg = null;
let dragonEffectLoading = null;
function loadDragonEffect() {
  if (dragonEffectImg) return Promise.resolve(dragonEffectImg);
  if (dragonEffectLoading) return dragonEffectLoading;
  dragonEffectLoading = new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      dragonEffectImg = img; resolve(img);
      // Prévia parada do editor redesenha quando a arte chega.
      try { if (state.photoEffect === 'premium-dragao') renderPhotoPreview(); } catch { /* ok */ }
    };
    img.onerror = () => { dragonEffectLoading = null; resolve(null); };
    img.src = assetUrl('efeito-dragao-premium.webp');
  });
  return dragonEffectLoading;
}

// Rostos de verdade (wilton, 2026-12-22): cabeca do bicho mesmo,
// arte realista detalhada (cachorro, gato, dragao, sapo, raposa,
// urso, panda, leao e coelho) agarrada no rosto pelo foco inteligente, no lugar
// da orelhinha/boquinha desenhada. Padrao animal+humano
// (2026-12-22): cabecas maiores, descendo ate pescoco/peito
// (juba do leao), gato/cachorro ganharam mais. Alpha suave pra
// fundir com a pele. Se a arte nao carregar, vale o desenho antigo.
// blink: posicao/tamanho do olho na arte (fracao da largura
// desenhada, medido nas artes) + cor da palpebra na pelagem/
// escama de cada bicho, pra piscada parecer viva (wilton,
// 2026-12-22: "cada bicho pisca os olhos... ar mais de
// realidade"). Boca mexendo com a voz foi removida a pedido
// do wilton (2026-12-22 05:07): parecia boca nova no meio do
// rosto, nao a boca da arte mexendo. Ficam piscada e olhar.
const REAL_FACE_ART = {
  cachorro: { file: 'efeito-rosto-cachorro.webp', eye: 0.34, scale: 1.85, blink: { dx: 0.166, dy: -0.038, r: 0.036, lid: '#c98a3d', line: '#8a5a24' }, gaze: { pw: 0.022, ph: 0.026, iris: '#5a3a1a' } },
  gato: { file: 'efeito-rosto-gato.webp', eye: 0.42, scale: 1.85, blink: { dx: 0.161, dy: 0.044, r: 0.05, lid: '#7a6a55', line: '#4c4033' }, gaze: { pw: 0.026, ph: 0.034, iris: '#c47b12' } },
  dragao: { file: 'efeito-rosto-dragao.webp', eye: 0.4, scale: 1.9, blink: { dx: 0.175, dy: 0.08, r: 0.03, lid: '#3a1c12', line: '#1c0d08' }, gaze: { pw: 0.02, ph: 0.024, iris: '#e06a00' } },
  sapo: { file: 'efeito-rosto-sapo.webp', eye: 0.3, scale: 1.8, blink: { dx: 0.312, dy: -0.048, r: 0.058, ry: 0.095, lid: '#6f9a33', line: '#3c541a' }, gaze: { pw: 0.046, ph: 0.03, iris: '#8a6a1a', ampX: 0.024, ampY: 0.013 } }, // olhos saltados laterais medidos (x 0,188/0,812; y 0,24 da arte)
  raposa: { file: 'efeito-rosto-raposa.webp', eye: 0.66, scale: 1.95, blink: { dx: 0.147, dy: -0.104, r: 0.04, lid: '#d96a1e', line: '#9c4a12' }, gaze: { pw: 0.024, ph: 0.028, iris: '#a85a10' } },
  urso: { file: 'efeito-rosto-urso.webp', eye: 0.55, scale: 1.9, blink: { dx: 0.153, dy: -0.1, r: 0.032, lid: '#5a3a22', line: '#38220f' }, gaze: { pw: 0.02, ph: 0.024, iris: '#3a2412' } },
  // Panda ajeitado (leão, 2026-12-23): arte nova com as duas
  // orelhas pretas bem visíveis (a antiga quase não tinha orelha)
  // e escala menor/proporcional, sem tampar a cara toda nem
  // desconectar do pescoço. Olhos medidos na arte nova:
  // x 0,335/0,665, y 0,51.
  panda: { file: 'efeito-rosto-panda.webp', eye: 0.51, scale: 1.55, blink: { dx: 0.165, dy: 0, r: 0.032, lid: '#26221f', line: '#100e0c' }, gaze: { pw: 0.02, ph: 0.024, iris: '#4a2a12' } },
  leao: { file: 'efeito-rosto-leao.webp', eye: 0.44, scale: 2.05, blink: { dx: 0.14, dy: -0.016, r: 0.034, lid: '#b57a2e', line: '#7d521c' }, gaze: { pw: 0.02, ph: 0.024, iris: '#a86a14' } },
  coelho: { file: 'efeito-rosto-coelho.webp', eye: 0.6, scale: 1.75, blink: { dx: 0.224, dy: 0.01, r: 0.03, ry: 0.06, lid: '#e8e2dc', line: '#b8aca2' }, gaze: { pw: 0.026, ph: 0.034, iris: '#1c1410' } },
  // Halloween aterrorizante (wilton, 2026-12-22): caveira tenebrosa
  // de olhos vermelhos pra dar medo/zoar, nada bobinha.
  halloween: { file: 'efeito-rosto-halloween.webp', eye: 0.42, scale: 1.8 },
  // Máscara preta/dourada + chapéu (wilton, 2026-12-23): arte
  // larga (aba do chapéu), escala maior pra máscara cobrir a cara.
  mascara: { file: 'efeito-rosto-mascara.webp', eye: 0.5, scale: 2.3 },
  // Papai Noel (leão, 2026-12-25): cara de verdade no lugar do
  // gorro sozinho que caía na cara. Arte recortada da amostra
  // aprovada: gorro em cima, barba/bigode/bochechas rosadas e
  // abertura central pros olhos/nariz da pessoa seguirem vivos.
  'papai-noel': { file: 'efeito-rosto-papai-noel.webp', eye: 0.4, scale: 1.9 },
  // Anjos de verdade (leão, 2026-12-25): asas grandes detalhadas
  // atras dos ombros + aureola(s) em cima da cabeca. Correcao da
  // mesma noite (print dele: "meu rosto ficou atras das asas"):
  // arte refeita com canvas bem mais largo, asas afastadas pras
  // laterais e centro totalmente transparente — pessoa/rosto
  // VIVO na frente, asa atras/lateral, sem veu nem sombra no
  // centro. Dourado: duas aureolas empilhadas + brilho radiante.
  'anjo-angelical': { file: 'efeito-anjo-angelical.webp', eye: 0.5, scale: 3.6, noShadow: true, wings: true },
  'anjo-dourado': { file: 'efeito-anjo-dourado.webp', eye: 0.52, scale: 3.6, noShadow: true, wings: true },
  'anjo-celeste': { file: 'efeito-anjo-celeste.webp', eye: 0.5, scale: 3.6, noShadow: true, wings: true },
};
const realFaceImgs = {};
const realFaceLoading = {};
function loadRealFace(kind) {
  const cfg = REAL_FACE_ART[kind];
  if (!cfg) return Promise.resolve(null);
  if (realFaceImgs[kind]) return Promise.resolve(realFaceImgs[kind]);
  if (realFaceLoading[kind]) return realFaceLoading[kind];
  realFaceLoading[kind] = new Promise((resolve) => {
    const img = new Image();
    img.onload = () => { realFaceImgs[kind] = img; resolve(img); };
    img.onerror = () => { realFaceLoading[kind] = null; resolve(null); };
    img.src = assetUrl(cfg.file);
  });
  return realFaceLoading[kind];
}
// Relevo das asas dos anjos (leão, 2026-12-26): camadas de
// sombra e brilho mascaradas pelo alfa da propria asa, geradas
// uma vez por anjo/lado e reaproveitadas — profundidade sem
// pesar no aparelho. Sombra macia por copias deslocadas.
const wingReliefCache = {};
function wingRelief(kind, img, side) {
  const key = `${kind}:${side}`;
  if (wingReliefCache[key]) return wingReliefCache[key];
  const cut = 0.3;
  const sw = Math.round(img.naturalWidth * cut);
  const sh = img.naturalHeight;
  const sx = side < 0 ? 0 : img.naturalWidth - sw;
  const mk = () => {
    const c = document.createElement('canvas');
    c.width = sw; c.height = sh;
    return c;
  };
  const base = mk();
  base.getContext('2d').drawImage(img, sx, 0, sw, sh, 0, 0, sw, sh);
  const shadow = mk();
  const sctx = shadow.getContext('2d');
  sctx.globalAlpha = 0.16;
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    sctx.drawImage(base, Math.cos(a) * 4, Math.sin(a) * 4);
  }
  sctx.globalAlpha = 1;
  sctx.globalCompositeOperation = 'source-in';
  sctx.fillStyle = '#000';
  sctx.fillRect(0, 0, sw, sh);
  const light = mk();
  const lctx = light.getContext('2d');
  lctx.drawImage(base, 0, 0);
  lctx.globalCompositeOperation = 'source-in';
  const grad = lctx.createLinearGradient(0, 0, 0, sh);
  grad.addColorStop(0, 'rgba(255,250,235,.30)');
  grad.addColorStop(0.55, 'rgba(255,250,235,.10)');
  grad.addColorStop(1, 'rgba(255,250,235,0)');
  lctx.fillStyle = grad;
  lctx.fillRect(0, 0, sw, sh);
  wingReliefCache[key] = { shadow, light };
  return wingReliefCache[key];
}
// Desenha a cabeca realista ancorada: linha dos olhos da arte na
// linha dos olhos da pessoa, largura proporcional ao rosto,
// inclinacao acompanhando a cabeca. Retorna false sem arte (fallback).
function drawRealFace(ctx, w, h, kind, face) {
  const cfg = REAL_FACE_ART[kind];
  if (!cfg) return false;
  const img = realFaceImgs[kind] || (loadRealFace(kind), null);
  if (!img || !img.naturalWidth) return false;
  const lm = face.landmarks || null;
  const eyeY = lm && lm.eyeL && lm.eyeR
    ? (lm.eyeL.y + lm.eyeR.y) / 2 : face.cy - face.h * 0.08;
  const ow = Math.min(face.w * cfg.scale, w * 0.98);
  const oh = ow * (img.naturalHeight / img.naturalWidth);
  ctx.save();
  ctx.translate(face.cx, eyeY);
  ctx.rotate(face.angle || 0);
  if (!cfg.noShadow) {
    ctx.shadowColor = 'rgba(0,0,0,.35)';
    ctx.shadowBlur = Math.max(6, face.w * 0.05);
  }
  if (cfg.wings) {
    // Asas mexendo (leão, 2026-12-26): a arte ja tem asa
    // esquerda, aureola(s) e asa direita separadas pelo vao
    // transparente central. Desenha em 3 fatias da MESMA arte:
    // cada asa gira devagar ancorada na base (atras do ombro),
    // abrindo/fechando leve; a fatia central com a(s) aureola(s)
    // fica estavel acima da cabeca. Centro segue livre e o
    // rosto na frente (correcao 75cddbe preservada).
    // Reduced-motion: batida zero, arte parada como antes.
    const still = reducedMotion();
    const phase = still ? 0 : performance.now() / 650;
    const top = -oh * cfg.eye;
    const iw = img.naturalWidth, ih = img.naturalHeight;
    const cut = 0.3; // fatias laterais 0-30% e 70-100% (vao livre no meio)
    // Penas se movimentando (leão, 2026-12-26): cada asa em 3
    // camadas da base pra ponta, amplitude crescente e atraso
    // de fase — a ondulacao viaja pela asa na batida, parecer
    // de verdade. Relevo: sombra macia atras/deslocada pra fora
    // e brilho mascarado por cima, com a luz variando na batida.
    const strips = [
      { a: 0, b: 0.13, amp: 0.045, lag: 0 },
      { a: 0.11, b: 0.23, amp: 0.06, lag: 0.35 },
      { a: 0.21, b: 0.3, amp: 0.078, lag: 0.7 },
    ];
    for (const side of [-1, 1]) {
      const dx = side < 0 ? -ow / 2 : ow * (0.5 - cut);
      // Base da asa: borda interna, altura do ombro.
      const pivotX = side * ow * 0.32;
      const pivotY = top + oh * 0.62;
      const relief = wingRelief(kind, img, side);
      const drawWingLayer = (src, sx, sw, destX, destW, angle, alpha, offX, offY) => {
        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.translate(pivotX, pivotY);
        ctx.rotate(angle);
        ctx.drawImage(src, sx, 0, sw, ih,
          destX - pivotX + offX, top - pivotY + offY, destW, oh);
        ctx.restore();
      };
      const midAngle = still ? 0 : -side * Math.sin(phase - 0.35) * 0.06;
      // Sombra do relevo (asa inteira, atras e pra fora/baixo).
      drawWingLayer(relief.shadow, 0, relief.shadow.width, dx, ow * cut,
        midAngle, 0.5, side * ow * 0.012, ow * 0.014);
      // Camadas de penas ondulando.
      for (const strip of strips) {
        const fa = side < 0 ? strip.a : 1 - strip.b;
        const fb = side < 0 ? strip.b : 1 - strip.a;
        const angle = still ? 0 : -side * Math.sin(phase - strip.lag) * strip.amp;
        drawWingLayer(img, iw * fa, iw * (fb - fa),
          -ow / 2 + ow * fa, ow * (fb - fa), angle, 1, 0, 0);
      }
      // Brilho do relevo por cima, luz acompanhando a batida.
      const lightAlpha = still ? 0.7 : 0.65 + 0.35 * Math.sin(phase + 1.2);
      drawWingLayer(relief.light, 0, relief.light.width, dx, ow * cut,
        midAngle, lightAlpha, -side * ow * 0.003, -ow * 0.004);
    }
    // Aureola(s) + brilho radiante: fatia central parada.
    ctx.drawImage(img, iw * cut, 0, iw * (1 - cut * 2), ih,
      -ow * (0.5 - cut), top, ow * (1 - cut * 2), oh);
  } else {
    ctx.drawImage(img, -ow / 2, -oh * cfg.eye, ow, oh);
  }
  ctx.shadowBlur = 0;
  // Bichos piscando: palpebra na cor do bicho descendo sobre o
  // olho da arte (linha dos olhos = y 0 neste transform). A
  // caveira nao pisca: o brilho vermelho das orbitas pulsa leve.
  if (kind === 'halloween') {
    if (!reducedMotion()) {
      const pulse = 0.1 + 0.07 * (0.5 + 0.5 * Math.sin(performance.now() / 700));
      ctx.fillStyle = `rgba(255,30,20,${pulse.toFixed(3)})`;
      for (const side of [-1, 1]) {
        ctx.beginPath();
        ctx.ellipse(side * ow * 0.2, 0, ow * 0.065, ow * 0.055, 0, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }
  // Bichos olhando pros lados (wilton, 2026-12-22 04:46 sapo;
  // 04:59 todos os bichos, dragao incluido): a pupila/iris da
  // arte se desloca dentro do olho, como bicho olhando o
  // cenario. Cobre a pupila original com textura da propria
  // iris e desenha a pupila nova deslocada, sem mancha. A
  // piscada continua por cima. Caveira nao (orbita vazia).
  if (kind !== 'halloween' && cfg.blink && cfg.gaze && !reducedMotion()) {
    const gaze = animalGaze(kind, performance.now());
    if (Math.abs(gaze.x) > 0.01 || Math.abs(gaze.y) > 0.01) {
      const b = cfg.blink;
      const gx = gaze.x * ow * (cfg.gaze.ampX || 0.014);
      const gy = gaze.y * ow * (cfg.gaze.ampY || 0.008);
      for (const side of [-1, 1]) {
        const ex = side * ow * b.dx;
        const ey = ow * (b.dy || 0);
        const rx = ow * (b.r * 1.9);
        const ry = ow * (b.ry || b.r * 1.7);
        ctx.save();
        ctx.beginPath();
        ctx.ellipse(ex, ey, rx, ry, 0, 0, Math.PI * 2);
        ctx.clip();
        // Cobre a pupila original com textura dourada da propria
        // iris (regiao abaixo da pupila) e desenha a pupila nova
        // deslocada: so a pupila mexe, o olho continua o da arte.
        const pw = ow * cfg.gaze.pw; // meia-largura da pupila
        const ph = ow * cfg.gaze.ph; // meia-altura da pupila
        ctx.save();
        ctx.beginPath();
        ctx.ellipse(ex, ey, pw * 1.18, ph * 1.35, 0, 0, Math.PI * 2);
        ctx.clip();
        const tsw = (pw * 2.4 / ow) * img.naturalWidth;
        const tsh = (ph * 2.8 / ow) * img.naturalWidth;
        const tsx = (0.5 + side * b.dx) * img.naturalWidth - tsw / 2;
        const tsy = (cfg.eye + (b.dy || 0) * (img.naturalWidth / img.naturalHeight)) * img.naturalHeight + tsh * 0.55;
        ctx.drawImage(img, tsx, tsy, tsw, tsh, ex - pw * 1.2, ey - ph * 1.4, pw * 2.4, ph * 2.8);
        ctx.restore();
        const pgrad = ctx.createRadialGradient(ex + gx - pw * 0.3, ey + gy - ph * 0.4, pw * 0.15, ex + gx, ey + gy, pw * 1.15);
        pgrad.addColorStop(0, '#2a2f33');
        pgrad.addColorStop(0.55, '#05070a');
        pgrad.addColorStop(1, '#000');
        ctx.fillStyle = pgrad;
        ctx.beginPath();
        ctx.ellipse(ex + gx, ey + gy, pw, ph, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = 'rgba(255,255,255,.6)';
        ctx.beginPath();
        ctx.ellipse(ex + gx - pw * 0.35, ey + gy - ph * 0.45, pw * 0.2, ph * 0.24, -0.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    }
  }
  if (kind !== 'halloween' && cfg.blink && !reducedMotion()) {
    const closure = blinkClosure(kind, performance.now());
    if (closure > 0.02) {
      const b = cfg.blink;
      for (const side of [-1, 1]) {
        const ex = side * ow * b.dx;
        const ey = ow * (b.dy || 0); // olho real da arte x linha dos olhos (auditoria 2026-12-22)
        const rx = ow * b.r * 1.3;
        const ry = ow * (b.ry || b.r * 1.15); // ry proprio p/ olho alto (sapo/coelho)
        ctx.save();
        ctx.beginPath();
        ctx.ellipse(ex, ey, rx, ry, 0, 0, Math.PI * 2);
        ctx.clip();
        const lidH = ry * 2 * closure;
        const grad = ctx.createLinearGradient(0, ey - ry, 0, ey - ry + lidH);
        grad.addColorStop(0, b.line);
        grad.addColorStop(0.35, b.lid);
        grad.addColorStop(1, b.lid);
        ctx.fillStyle = grad;
        ctx.fillRect(ex - rx, ey - ry, rx * 2, lidH);
        // Linha dos cilios na borda da palpebra.
        ctx.strokeStyle = b.line;
        ctx.lineWidth = Math.max(1, ow * 0.006);
        ctx.beginPath();
        ctx.ellipse(ex, ey - ry + lidH - ry * 0.55, rx, ry * 0.55, 0, 0.15 * Math.PI, 0.85 * Math.PI);
        ctx.stroke();
        ctx.restore();
      }
    }
  }
  ctx.restore();
  return true;
}
// Ritmo da piscada: fecha e abre em ~220ms, a cada 2,4-5,2s com
// intervalo sorteado (nada robotico) e de vez em quando piscada
// dupla, como bicho de verdade. Estado por efeito: trocar de
// bicho nao sincroniza todo mundo.
const blinkState = {};
function blinkClosure(kind, now) {
  let st = blinkState[kind];
  if (!st) {
    // Primeiro intervalo desencontrado por efeito (hash do nome).
    let hash = 0;
    for (let i = 0; i < kind.length; i++) hash = (hash * 31 + kind.charCodeAt(i)) % 997;
    st = blinkState[kind] = { start: -1, next: now + 900 + hash * 2.2 };
  }
  if (st.start < 0 && now >= st.next) {
    st.start = now;
    // 18% das vezes, piscada dupla: a segunda vem logo depois.
    st.next = now + (Math.random() < 0.18 ? 420 : 2400 + Math.random() * 2800);
  }
  if (st.start < 0) return 0;
  const p = (now - st.start) / 220;
  if (p >= 1) { st.start = -1; return 0; }
  // Fecha rapido, abre um tiquinho mais devagar.
  return Math.sin(Math.pow(p, 0.85) * Math.PI);
}
// Olhar do sapo: escolhe uma direcao (esquerda, centro,
// direita, leve cima/baixo), desliza suave ate la e pausa
// olhando, com tempos sorteados — nada robotico.
const animalGazeStates = {};
function animalGaze(kind, now) {
  let st = animalGazeStates[kind];
  if (!st) {
    let hash = 0;
    for (let i = 0; i < kind.length; i++) hash = (hash * 37 + kind.charCodeAt(i)) % 997;
    st = animalGazeStates[kind] = { x: 0, y: 0, fromX: 0, fromY: 0, toX: 0, toY: 0, start: 0, moveMs: 260, holdUntil: now + 500 + hash * 1.7 };
  }
  if (!st.holdUntil) st.holdUntil = now + 700;
  if (now >= st.holdUntil) {
    const spots = [[-1, 0], [1, 0], [0, 0], [-0.85, -0.45], [0.85, -0.45], [-0.7, 0.4], [0.7, 0.4], [0, -0.55]];
    let spot = spots[Math.floor(Math.random() * spots.length)];
    if (spot[0] === st.toX && spot[1] === st.toY) spot = [0, 0];
    st.fromX = st.x; st.fromY = st.y;
    st.toX = spot[0]; st.toY = spot[1];
    st.start = now;
    st.moveMs = 190 + Math.random() * 170;
    st.holdUntil = now + st.moveMs + 850 + Math.random() * 1500;
  }
  const p = Math.min(1, Math.max(0, (now - st.start) / st.moveMs));
  const e = p * p * (3 - 2 * p); // smoothstep
  st.x = st.fromX + (st.toX - st.fromX) * e;
  st.y = st.fromY + (st.toY - st.fromY) * e;
  return st;
}

// Dragao SEM fogo na tela (wilton, 2026-12-22 04:43):
// "aquela labareda la do chifre dele saindo, tira aquilo de la.
// Esse fogo todo na tela ai, tira tambem. A gente tem um efeito
// de tipo fogo subindo as fagulhas, o negocio, ne?" — sairam as
// chamas dos chifres e a barreira/paredes/chao de fogo. Ficam so
// as fagulhas/brasas subindo e um brilho quente bem leve no
// cenario. Sprites chama-real/chama-curva ficam no pacote sem
// uso no desenho do dragao.
const flameImgs = {};
const flameLoading = {};
function loadFlameSprite(kind, file) {
  if (flameImgs[kind]) return Promise.resolve(flameImgs[kind]);
  if (flameLoading[kind]) return flameLoading[kind];
  flameLoading[kind] = new Promise((resolve) => {
    const img = new Image();
    img.onload = () => { flameImgs[kind] = img; resolve(img); };
    img.onerror = () => { flameLoading[kind] = null; resolve(null); };
    img.src = assetUrl(file);
  });
  return flameLoading[kind];
}
function flameSprite(kind, file) {
  return flameImgs[kind] || (loadFlameSprite(kind, file), null);
}
// Desenha um sprite de chama com a BASE em (cx, baseY), subindo
// `height`, inclinando `lean` rad e espelhando com flip=-1.
function drawFlameSprite(ctx, img, cx, baseY, height, alpha, flip, lean) {
  if (!img || !img.naturalWidth || !(height > 0)) return;
  const width = height * (img.naturalWidth / img.naturalHeight);
  ctx.save();
  ctx.translate(cx, baseY);
  ctx.rotate(lean || 0);
  ctx.scale(flip < 0 ? -1 : 1, 1);
  ctx.globalAlpha = Math.max(0, Math.min(1, alpha));
  ctx.drawImage(img, -width / 2, -height, width, height);
  ctx.restore();
}
function drawDragonFire(ctx, w, h, u, face, t, phase, rnd) {
  const still = reducedMotion();
  const tt = still ? 0 : t;
  ctx.save();
  // Brilho quente bem leve no cenario (laterais + baixo), sem
  // nenhuma chama desenhada na tela.
  const glowL = ctx.createLinearGradient(0, 0, u * 0.3, 0);
  glowL.addColorStop(0, 'rgba(255,80,0,.14)'); glowL.addColorStop(1, 'rgba(255,80,0,0)');
  ctx.fillStyle = glowL; ctx.fillRect(0, 0, u * 0.3, h);
  const glowR = ctx.createLinearGradient(w, 0, w - u * 0.3, 0);
  glowR.addColorStop(0, 'rgba(255,80,0,.14)'); glowR.addColorStop(1, 'rgba(255,80,0,0)');
  ctx.fillStyle = glowR; ctx.fillRect(w - u * 0.3, 0, u * 0.3, h);
  const glowB = ctx.createLinearGradient(0, h, 0, h - u * 0.42);
  glowB.addColorStop(0, 'rgba(255,90,0,.16)'); glowB.addColorStop(1, 'rgba(255,90,0,0)');
  ctx.fillStyle = glowB; ctx.fillRect(0, h - u * 0.42, w, u * 0.42);
  // So as fagulhas/brasas subindo pela tela toda.
  ctx.globalCompositeOperation = 'lighter';
  for (let i = 0; i < 40; i++) {
    const y = (((rnd() - (still ? 0 : phase) * (0.2 + rnd() * 0.42)) % 1) + 1) % 1;
    ctx.globalAlpha = 0.35 + rnd() * 0.65;
    ctx.fillStyle = i % 3 ? '#ffb300' : '#ff5722';
    ctx.shadowColor = 'rgba(255,140,0,.95)'; ctx.shadowBlur = u * 0.016;
    ctx.beginPath();
    ctx.arc(rnd() * w + Math.sin(tt * 2 + i * 2.3) * u * 0.02, y * h,
      u * (0.003 + rnd() * 0.0075), 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.shadowBlur = 0;
  ctx.globalAlpha = 1;
  ctx.restore();
}
// Fundo de flores 🌸 (wilton, 2026-12-14): SÓ o fundo todo de
// flores com pétalas caindo, SEM arco. Arte gerada a partir da
// amostra aprovada (rosas/peônias/mosquitinho/eucalipto), parede
// de flores de ponta a ponta. A pessoa fica NA FRENTE: o recorte
// roda NO APARELHO (MediaPipe selfie segmentation, modelo leve
// carregado sob demanda só quando o efeito é escolhido; nenhuma
// imagem sai do celular). Sem recorte (offline/aparelho fraco),
// vale a foto/vídeo original com as pétalas — nunca cobre a
// pessoa com o fundo.

// Pétalas REAIS 🌸 (wilton, 2026-12-14: "pétalas de vdd"):
// recortadas da própria amostra aprovada (rosas rosas caindo),
// folha 3x2 com 5 pétalas de verdade (textura, dobra e brilho),
// fundo transparente. São as pétalas ROSAS do efeito Flores
// (wilton, 2026-12-14: "o efeito flores, deixa as pétalas rosas");
// caem balançando, girando e virando (flip) como pétala de verdade.
let flowerPetalsImg = null;
let flowerPetalsLoading = null;
let flowerPetalsFailed = false;
function loadFlowerPetals() {
  if (flowerPetalsImg) return Promise.resolve(flowerPetalsImg);
  if (flowerPetalsFailed) return Promise.resolve(null);
  if (flowerPetalsLoading) return flowerPetalsLoading;
  flowerPetalsLoading = new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      flowerPetalsImg = img; resolve(img);
      try {
        if (state.photoEffect === 'flores' || state.photoEffect === 'anime') renderPhotoPreview();
      } catch { /* ok */ }
      try {
        const c = document.querySelector('#shop-preview-body canvas[data-shop-fx]');
        if (c && (c.dataset.shopFx === 'flores' || c.dataset.shopFx === 'anime')) paintShopPreviewFx();
      } catch { /* ok */ }
    };
    img.onerror = () => {
      flowerPetalsLoading = null; flowerPetalsFailed = true;
      reportBug('imagem', 'Pétalas reais não carregaram', 'camera/flores');
      resolve(null);
    };
    img.src = assetUrl('efeito-flores-petalas.webp');
  });
  return flowerPetalsLoading;
}
// Chuva de pétalas RARAS 🌺 (wilton, 2026-12-14): pro efeito
// Fundo de flores, NA FRENTE da pessoa. Recortadas da própria
// amostra aprovada 8c5db59e (orquídea roxa, pétala azul, laranja,
// branca/rosa, flor rosa, flor vermelha, pétala azul/roxa e
// orquídea branca — rosas e pétalas bem reais, com gotinhas),
// folha 4x2 com 8 sprites, fundo transparente.
let rarePetalsImg = null;
let rarePetalsLoading = null;
let rarePetalsFailed = false;
function loadRarePetals() {
  if (rarePetalsImg) return Promise.resolve(rarePetalsImg);
  if (rarePetalsFailed) return Promise.resolve(null);
  if (rarePetalsLoading) return rarePetalsLoading;
  rarePetalsLoading = new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      rarePetalsImg = img; resolve(img);
      try { if (state.photoEffect === 'coroa-flores') renderPhotoPreview(); } catch { /* ok */ }
      try {
        const c = document.querySelector('#shop-preview-body canvas[data-shop-fx="coroa-flores"]');
        if (c) paintShopPreviewFx();
      } catch { /* ok */ }
    };
    img.onerror = () => {
      rarePetalsLoading = null; rarePetalsFailed = true;
      reportBug('imagem', 'Pétalas raras não carregaram', 'camera/flores');
      resolve(null);
    };
    img.src = assetUrl('efeito-flores-raras.webp');
  });
  return rarePetalsLoading;
}
// Desenha as pétalas reais caindo. Retorna false se a arte ainda
// não chegou (quem chama usa o desenho antigo de reserva).
function drawRealPetals(ctx, w, h, u, rnd, phase, t, count, big, rare) {
  const img = rare
    ? (rarePetalsImg || (loadRarePetals(), null))
    : (flowerPetalsImg || (loadFlowerPetals(), null));
  if (!img || !img.naturalWidth) return false;
  const cols = rare ? 4 : 3;
  const sprites = rare ? 8 : 5;
  const cell = img.naturalWidth / cols;
  for (let i = 0; i < count; i++) {
    const depth = rnd(); // 0 longe (pequena/translúcida) .. 1 perto
    const seedX = rnd(); const seedY = rnd();
    const speed = 0.10 + depth * 0.16 + rnd() * 0.06;
    const fall = (seedY + phase * speed) % 1;
    const size = u * ((big ? 0.055 : 0.045) + depth * (big ? 0.115 : 0.085));
    const sway = Math.sin(t * (0.9 + depth * 0.7) + i * 2.17) * u * (0.02 + depth * 0.035);
    const px = seedX * w + sway;
    const py = -size + fall * (h + size * 2);
    const rot = rnd() * Math.PI * 2 + Math.sin(t * 0.8 + i * 1.63) * 0.55 + t * (0.10 + rnd() * 0.16);
    // Virando no ar: achata e espelha como pétala de verdade.
    const flip = Math.cos(t * (1.1 + rnd() * 0.9) + i * 2.41);
    const sx = Math.sign(flip || 1) * Math.max(0.22, Math.abs(flip));
    const sy = 0.82 + Math.abs(Math.sin(t * 0.9 + i * 1.31)) * 0.28;
    const sprite = i % sprites;
    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(rot);
    ctx.scale(sx, sy);
    ctx.globalAlpha = 0.5 + depth * 0.5;
    ctx.shadowColor = 'rgba(140,45,80,.35)';
    ctx.shadowBlur = size * 0.10;
    ctx.shadowOffsetY = size * 0.06;
    ctx.drawImage(img,
      (sprite % cols) * cell, Math.floor(sprite / cols) * cell, cell, cell,
      -size / 2, -size / 2, size, size);
    ctx.restore();
  }
  ctx.globalAlpha = 1; ctx.shadowBlur = 0; ctx.shadowOffsetY = 0;
  return true;
}

// Borboletas REAIS 🦋 (wilton, 2026-12-14: "bem real as
// borboletas"): recortadas da própria amostra aprovada 56f5e14b
// (monarca laranja no topo da cabeça, roxa no cabelo, azuis na
// bochecha/ombro — textura, veias e bordas de verdade), folha
// 2x2 com 4 sprites, fundo transparente. Voam ao redor do rosto
// (posição/tamanho/inclinação do rosto detectado), batendo as
// asas; sem rosto, vale a geometria central de sempre.
let butterfliesImg = null;
let butterfliesLoading = null;
let butterfliesFailed = false;
function loadButterflies() {
  if (butterfliesImg) return Promise.resolve(butterfliesImg);
  if (butterfliesFailed) return Promise.resolve(null);
  if (butterfliesLoading) return butterfliesLoading;
  butterfliesLoading = new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      butterfliesImg = img; resolve(img);
      try { if (state.photoEffect === 'borboleta') renderPhotoPreview(); } catch { /* ok */ }
      try {
        const c = document.querySelector('#shop-preview-body canvas[data-shop-fx="borboleta"]');
        if (c) paintShopPreviewFx();
      } catch { /* ok */ }
    };
    img.onerror = () => {
      butterfliesLoading = null; butterfliesFailed = true;
      reportBug('imagem', 'Borboletas reais não carregaram', 'camera/borboleta');
      resolve(null);
    };
    img.src = assetUrl('efeito-borboletas-reais.webp');
  });
  return butterfliesLoading;
}
// Desenha as borboletas reais ao redor do rosto. Ajuste do
// wilton (2026-12-14, captura): TODAS no tamanho da borboleta
// roxa que apareceu no celular dele, inteiras (sem cortar na
// borda da tela) e cada uma na sua cor original. Como cada
// sprite tem uma margem transparente diferente na folha, o
// tamanho é normalizado pela caixa visível da borboleta
// (medida na arte), não pelo tamanho da célula — assim a
// monarca não fica gigante nem as outras miúdas.
function drawRealButterflies(ctx, w, h, face, phase, t) {
  const img = butterfliesImg || (loadButterflies(), null);
  if (!img || !img.naturalWidth) return false;
  const cell = img.naturalWidth / 2;
  // Caixa visível de cada sprite na célula (frações medidas na
  // arte): [x0, y0, x1, y1] — monarca, roxa, azul, azul.
  const boxes = [
    [0.159, 0.096, 0.841, 0.901],
    [0.234, 0.268, 0.763, 0.729],
    [0.242, 0.214, 0.755, 0.784],
    [0.211, 0.193, 0.786, 0.805],
  ];
  // Tamanho visível único: o da roxa na captura (~1/3 da
  // largura do rosto), igual pra todas.
  const target = face.w * 0.34;
  // [sprite, dx, dy, rotação] — dx/dy em frações do rosto.
  const spots = [
    [0, 0.42, -0.74, 0.10],
    [1, -0.50, -0.66, -0.25],
    [2, -0.66, -0.02, -0.40],
    [3, 0.68, 0.16, 0.35],
    [1, 0.80, -0.52, 0.30],
    [2, -0.78, 0.52, -0.30],
    [0, 0.62, 0.66, -0.15],
  ];
  ctx.save();
  ctx.translate(face.cx, face.cy);
  ctx.rotate(face.angle || 0);
  spots.forEach(([sprite, dx, dy, rot], i) => {
    const [bx0, by0, bx1, by1] = boxes[sprite];
    const bw = bx1 - bx0;
    const bh = by1 - by0;
    const scale = target / Math.max(bw, bh);
    const dw = bw * scale;
    const dh = bh * scale;
    const bob = Math.sin(t * 1.7 + i * 2.3) * face.h * 0.014;
    const sway = Math.cos(t * 1.3 + i * 1.9) * face.w * 0.016;
    // Batida de asas suave: encolhe um pouco e volta, sem
    // achatar a borboleta a ponto de parecer cortada.
    const flap = 0.74 + Math.abs(Math.sin(t * 4.2 + i * 1.7)) * 0.26;
    // Inteira na tela: prende o centro dentro do quadro com
    // folga pra rotação/balanço, pra nenhuma sair cortada.
    const margin = target * 0.62;
    const px = Math.max(-face.cx + margin,
      Math.min(w - face.cx - margin, dx * face.w + sway));
    const py = Math.max(-face.cy + margin,
      Math.min(h - face.cy - margin, dy * face.h + bob));
    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(rot + Math.sin(t * 1.1 + i * 2.1) * 0.07);
    ctx.scale(flap, 1);
    ctx.globalAlpha = 1;
    ctx.shadowColor = 'rgba(40,25,10,.35)';
    ctx.shadowBlur = target * 0.06;
    ctx.shadowOffsetY = target * 0.04;
    ctx.drawImage(img,
      (sprite % 2) * cell + bx0 * cell,
      Math.floor(sprite / 2) * cell + by0 * cell,
      bw * cell, bh * cell,
      -dw / 2, -dh / 2, dw, dh);
    ctx.restore();
  });
  ctx.restore();
  ctx.globalAlpha = 1; ctx.shadowBlur = 0; ctx.shadowOffsetY = 0;
  return true;
}

let flowerBackgroundImg = null;
let flowerBackgroundLoading = null;
let flowerBackgroundFailed = false;
function loadFlowerEffect() {
  if (flowerBackgroundImg) return loadRarePetals().then(() => flowerBackgroundImg);
  if (flowerBackgroundFailed) return loadRarePetals().then(() => null);
  if (flowerBackgroundLoading) return flowerBackgroundLoading;
  flowerBackgroundLoading = new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      flowerBackgroundImg = img; resolve(img);
      try { if (state.photoEffect === 'coroa-flores') renderPhotoPreview(); } catch { /* ok */ }
      try {
        const c = document.querySelector('#shop-preview-body canvas[data-shop-fx="coroa-flores"]');
        if (c) paintShopPreviewFx();
      } catch { /* ok */ }
    };
    img.onerror = () => { flowerBackgroundLoading = null; flowerBackgroundFailed = true; reportBug('imagem', 'Fundo de flores não carregou', 'camera/flores'); resolve(null); };
    img.src = assetUrl('efeito-flores-fundo.webp');
  });
  return Promise.all([flowerBackgroundLoading, loadRarePetals()]).then(([img]) => img);
}
let personSegmenter = null;
let personSegmenterLoading = null;
let personSegmenterFailed = false;
let personSegmenterLastTs = 0;
function loadPersonSegmenter() {
  if (personSegmenter) return Promise.resolve(personSegmenter);
  if (personSegmenterFailed) return Promise.resolve(null);
  if (personSegmenterLoading) return personSegmenterLoading;
  personSegmenterLoading = (async () => {
    try {
      const vision = await import(
        'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14');
      const api = vision.ImageSegmenter ? vision : (vision.default || {});
      const { FilesetResolver, ImageSegmenter } = api;
      if (!FilesetResolver || !ImageSegmenter) throw new Error('sem segmentador');
      const fileset = await FilesetResolver.forVisionTasks(
        'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm');
      const options = (delegate) => ({
        baseOptions: {
          modelAssetPath: 'https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_segmenter/float16/latest/selfie_segmenter.tflite',
          delegate,
        },
        runningMode: 'VIDEO',
        outputCategoryMask: false,
        outputConfidenceMasks: true,
      });
      try {
        personSegmenter = await ImageSegmenter.createFromOptions(fileset, options('GPU'));
      } catch {
        personSegmenter = await ImageSegmenter.createFromOptions(fileset, options('CPU'));
      }
      return personSegmenter;
    } catch {
      personSegmenterFailed = true;
      reportBug('tela', 'Recorte da pessoa não carregou no efeito de flores', 'camera/flores');
      return null;
    } finally {
      personSegmenterLoading = null;
    }
  })();
  return personSegmenterLoading;
}
function nextSegmenterTimestamp() {
  personSegmenterLastTs = Math.max(personSegmenterLastTs + 1, performance.now());
  return personSegmenterLastTs;
}
// Máscara da pessoa (alfa suave nas bordas) a partir do resultado.
// temporal: suaviza entre quadros da câmera pra não piscar.
let liveMaskAlpha = null;
let liveMaskCanvas = null;
function personMaskCanvasFromResult(result, temporal) {
  const masks = result && result.confidenceMasks;
  if (!masks || !masks.length) return null;
  try {
    // Categorias do selfie_segmenter: 0 = FUNDO, 1 = PESSOA
    // (doc oficial do MediaPipe). Pegar a [0] recortava o fundo e
    // a pessoa sumia atrás das flores (bug visto em 2026-12-14).
    const mask = masks.length > 1 ? masks[1] : masks[0];
    if (!mask) return null;
    const data = mask.getAsFloat32Array();
    const mw = mask.width, mh = mask.height;
    if (!data || !mw || !mh || data.length < mw * mh) return null;
    let alpha = new Float32Array(mw * mh);
    let personPx = 0, alphaSum = 0, finitePx = 0;
    for (let i = 0; i < mw * mh; i++) {
      if (!Number.isFinite(data[i])) { alpha[i] = 0; continue; }
      finitePx += 1;
      const v = (data[i] - 0.36) / 0.32; // faixa de transição da borda
      alpha[i] = v <= 0 ? 0 : v >= 1 ? 1 : v * v * (3 - 2 * v);
      alphaSum += alpha[i];
      if (alpha[i] > 0.5) personPx += 1;
    }
    // Fallback seguro: máscara vazia, cheia demais ou quebrada NÃO
    // vira recorte. Sem máscara válida, quem chama mostra a pessoa
    // original com as pétalas — nunca só o fundo de flores.
    const totalPx = mw * mh;
    const personFrac = personPx / totalPx;
    const meanAlpha = alphaSum / totalPx;
    if (finitePx < totalPx * 0.9
        || personFrac < 0.004 || personFrac > 0.96
        || meanAlpha < 0.003 || meanAlpha > 0.97) return null;
    if (temporal && liveMaskAlpha && liveMaskAlpha.length === alpha.length) {
      for (let i = 0; i < alpha.length; i++) {
        alpha[i] = liveMaskAlpha[i] * 0.45 + alpha[i] * 0.55;
      }
    }
    if (temporal) liveMaskAlpha = alpha;
    const canvas = temporal
      ? (liveMaskCanvas || (liveMaskCanvas = document.createElement('canvas')))
      : document.createElement('canvas');
    if (canvas.width !== mw || canvas.height !== mh) {
      canvas.width = mw; canvas.height = mh;
    }
    const ctx = canvas.getContext('2d');
    const img = ctx.createImageData(mw, mh);
    for (let i = 0, j = 0; i < alpha.length; i++, j += 4) {
      img.data[j] = 255; img.data[j + 1] = 255; img.data[j + 2] = 255;
      img.data[j + 3] = Math.round(alpha[i] * 255);
    }
    ctx.putImageData(img, 0, 0);
    canvas.__personCoverage = personFrac;
    return canvas;
  } catch {
    return null;
  } finally {
    try { masks.forEach((m) => { if (m && m.close) m.close(); }); } catch { /* ok */ }
    try {
      if (result.categoryMask && result.categoryMask.close) result.categoryMask.close();
    } catch { /* ok */ }
  }
}
async function segmentPersonSource(source, temporal) {
  if (!source) return null;
  const timeoutMs = temporal ? 2500 : 6000;
  return new Promise((resolve) => {
    let settled = false;
    const finish = (mask) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(mask || null);
    };
    const timer = setTimeout(() => finish(null), timeoutMs);
    loadPersonSegmenter().then((segmenter) => {
      if (settled) return;
      if (!segmenter) { finish(null); return; }
      try {
        segmenter.segmentForVideo(source, nextSegmenterTimestamp(), (result) => {
          if (settled) {
            // Resposta atrasada: só fecha as máscaras, não usa.
            try {
              (result.confidenceMasks || []).forEach((m) => { if (m && m.close) m.close(); });
              if (result.categoryMask && result.categoryMask.close) result.categoryMask.close();
            } catch { /* ok */ }
            return;
          }
          finish(personMaskCanvasFromResult(result, temporal));
        });
      } catch {
        finish(null);
      }
    }).catch(() => finish(null));
  });
}
// Câmera ao vivo: recorta ~13x/s (o desenho segue no RAF com a
// última máscara), sem travar o celular.
let livePersonMask = null;
let liveSegmentBusy = false;
let liveSegmentLastTry = 0;
let flowerFallbackNotifiedAt = 0;
function maybeSegmentPerson(video) {
  if (!video || !video.videoWidth || video.readyState < 2) return;
  const now = performance.now();
  if (liveSegmentBusy || now - liveSegmentLastTry < 75) return;
  liveSegmentLastTry = now;
  liveSegmentBusy = true;
  segmentPersonSource(video, true).then((mask) => {
    if (mask) {
      livePersonMask = { canvas: mask, at: performance.now() };
    } else {
      // Recorte inválido/falhou: apaga a máscara velha e cai no
      // fallback seguro (vídeo original + pétalas) na hora, pra
      // pessoa nunca sumir atrás do fundo de flores.
      livePersonMask = null;
      liveMaskAlpha = null;
      if (cameraState.effect === 'coroa-flores' && personSegmenter
          && performance.now() - flowerFallbackNotifiedAt > 20000) {
        flowerFallbackNotifiedAt = performance.now();
        toast('🌸 Não achei você no recorte agora, então mostrei você com as pétalas pra não sumir. Enquadre rosto e ombros. 📷');
      }
    }
  }).catch(() => { livePersonMask = null; })
    .finally(() => { liveSegmentBusy = false; });
}
// Foto parada (editor/publicação): recorta uma vez por imagem.
const imagePersonMasks = new WeakMap();
const imagePersonMaskPreparing = new WeakMap();
function prepareFlowerPersonMask(img) {
  if (!img) return Promise.resolve(null);
  if (imagePersonMasks.has(img)) return Promise.resolve(imagePersonMasks.get(img));
  if (imagePersonMaskPreparing.has(img)) return imagePersonMaskPreparing.get(img);
  const promise = (async () => {
    let mask = null;
    try {
      const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
      if (iw && ih) {
        const scale = Math.min(1, 720 / Math.max(iw, ih));
        const src = document.createElement('canvas');
        src.width = Math.max(1, Math.round(iw * scale));
        src.height = Math.max(1, Math.round(ih * scale));
        src.getContext('2d').drawImage(img, 0, 0, src.width, src.height);
        mask = await segmentPersonSource(src, false);
      }
    } catch { mask = null; }
    imagePersonMasks.set(img, mask);
    imagePersonMaskPreparing.delete(img);
    return mask;
  })();
  imagePersonMaskPreparing.set(img, promise);
  return promise;
}
// Desenha cobrindo o quadro (object-fit: cover), com espelho opcional.
function drawCoverImage(ctx, img, iw, ih, w, h, mirrored = false) {
  if (!img || !iw || !ih) return;
  const scale = Math.max(w / iw, h / ih);
  const dw = iw * scale, dh = ih * scale;
  const ox = (w - dw) / 2, oy = (h - dh) / 2;
  ctx.save();
  if (mirrored) { ctx.translate(w, 0); ctx.scale(-1, 1); }
  ctx.drawImage(img, ox, oy, dw, dh);
  ctx.restore();
}
let flowerPersonCanvas = null;
// Composição do efeito: fundo de flores de ponta a ponta, pessoa
// recortada na frente e pétalas caindo por cima. Sem arco.
// cover=true: fonte cobre o quadro (câmera ao vivo); senão a fonte
// é o quadro inteiro (foto tirada/publicada). A máscara acompanha
// exatamente a mesma geometria da fonte.
let flowerPersonCheckCanvas = null;
function drawFlowerBackgroundComposite(ctx, w, h, source, sw, sh, mask, opts = {}) {
  if (!flowerBackgroundImg || !source || !sw || !sh || !mask) return false;
  if (typeof mask.__personCoverage === 'number'
      && (mask.__personCoverage < 0.004 || mask.__personCoverage > 0.96)) return false;
  if (!flowerPersonCanvas) flowerPersonCanvas = document.createElement('canvas');
  const person = flowerPersonCanvas;
  if (person.width !== w || person.height !== h) {
    person.width = w; person.height = h;
  }
  const pctx = person.getContext('2d');
  pctx.clearRect(0, 0, w, h);
  pctx.imageSmoothingEnabled = true;
  try { pctx.filter = opts.filter || 'none'; } catch { /* sem filtro, segue */ }
  if (opts.cover) drawCoverImage(pctx, source, sw, sh, w, h, !!opts.mirrored);
  else {
    pctx.save();
    if (opts.mirrored) { pctx.translate(w, 0); pctx.scale(-1, 1); }
    pctx.drawImage(source, 0, 0, w, h);
    pctx.restore();
  }
  try { pctx.filter = 'none'; } catch { /* ok */ }
  pctx.globalCompositeOperation = 'destination-in';
  if (opts.cover) drawCoverImage(pctx, mask, sw, sh, w, h, !!opts.mirrored);
  else {
    pctx.save();
    if (opts.mirrored) { pctx.translate(w, 0); pctx.scale(-1, 1); }
    pctx.drawImage(mask, 0, 0, w, h);
    pctx.restore();
  }
  pctx.globalCompositeOperation = 'source-over';
  // Conferência final antes de cobrir o quadro com flores: a
  // pessoa recortada tem que estar visível de verdade. Se não
  // estiver, devolve false e quem chama mostra o original com
  // as pétalas (fallback seguro, pessoa nunca some).
  try {
    if (!flowerPersonCheckCanvas) flowerPersonCheckCanvas = document.createElement('canvas');
    const check = flowerPersonCheckCanvas;
    check.width = 48; check.height = 64;
    const cctx = check.getContext('2d', { willReadFrequently: true });
    cctx.clearRect(0, 0, check.width, check.height);
    cctx.drawImage(person, 0, 0, check.width, check.height);
    const px = cctx.getImageData(0, 0, check.width, check.height).data;
    let visible = 0;
    for (let i = 3; i < px.length; i += 4) if (px[i] > 128) visible += 1;
    const visibleFrac = visible / (check.width * check.height);
    if (visibleFrac < 0.004 || visibleFrac > 0.97) return false;
  } catch {
    return false;
  }
  drawCoverImage(ctx, flowerBackgroundImg,
    flowerBackgroundImg.naturalWidth, flowerBackgroundImg.naturalHeight, w, h);
  ctx.save();
  ctx.shadowColor = 'rgba(255,143,171,.55)';
  ctx.shadowBlur = Math.min(w, h) * 0.02;
  ctx.drawImage(person, 0, 0);
  ctx.restore();
  drawPhotoEffect(ctx, w, h, 'coroa-flores', { phase: opts.phase || 0 });
  return true;
}
// Desenha a camada do efeito por cima da foto já desenhada.
// opts: { now: Date, megaphoneImg: Image|null, phase, face }
// opts.face: rosto detectado (currentFaceGeometry) pros efeitos de
// rosto grudarem nele; sem rosto, fallback central proporcional.

// Galáxia Real 🌠 (leão, 2026-12-23): efeito NOVO dentro do
// Pacote Galáxia Premium — o Galáxia+ antigo fica como está.
// Lua fotográfica com crateras e brilho único que vai e volta
// (sobe e desce suave), Saturno fotográfico com faixas e anéis
// de gelo girando devagar na rotação dele, estrelas finas
// cintilando e, de vez em quando, chuva de meteoros 🌠.
// Artes WebP com alpha geradas pra amostra aprovada; sem arte
// carregada, só nebulosa/estrelas (nunca desenho bobinho).
const GALAXY_REAL_ART = {
  lua: { file: 'efeito-galaxia-lua.webp' },
  saturno: { file: 'efeito-galaxia-saturno.webp' },
};
const galaxyRealImgs = {};
const galaxyRealLoading = {};
function loadGalaxyRealArt(kind) {
  const cfg = GALAXY_REAL_ART[kind];
  if (!cfg) return Promise.resolve(null);
  if (galaxyRealImgs[kind]) return Promise.resolve(galaxyRealImgs[kind]);
  if (galaxyRealLoading[kind]) return galaxyRealLoading[kind];
  galaxyRealLoading[kind] = new Promise((resolve) => {
    const img = new Image();
    img.onload = () => { galaxyRealImgs[kind] = img; resolve(img); };
    img.onerror = () => { galaxyRealLoading[kind] = null; resolve(null); };
    img.src = assetUrl(cfg.file);
  });
  return galaxyRealLoading[kind];
}
function drawGalaxyReal(ctx, w, h, u, t, rnd, variant) {
  const still = reducedMotion();
  const now = still ? 0 : performance.now() / 1000;
  // 'premium' = Galáxia+ refeito igual à amostra (lua grande na
  // esquerda, Saturno na direita, sem meteoros). 'real' = efeito
  // novo diferenciado (Saturno à esquerda, lua menor à direita
  // com brilho pulsando e chuva de meteoros de vez em quando).
  const isPremium = variant === 'premium';
  // Nebulosa suave nas bordas, igual à amostra (roxo/rosa/azul).
  const blobs = [['rgba(124,77,255,.42)', 0.18, 0.16], ['rgba(255,64,180,.30)', 0.85, 0.28],
    ['rgba(0,150,255,.26)', 0.78, 0.86], ['rgba(94,53,177,.42)', 0.12, 0.9]];
  blobs.forEach(([c, fx, fy], i) => {
    const bx = w * fx + (still ? 0 : Math.sin(now * 0.25 + i * 2) * u * 0.02), by = h * fy;
    const g = ctx.createRadialGradient(bx, by, 0, bx, by, u * 0.46);
    g.addColorStop(0, c); g.addColorStop(1, 'rgba(8,0,36,0)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
  });
  const vig = ctx.createRadialGradient(w / 2, h / 2, u * 0.3, w / 2, h / 2, Math.max(w, h) * 0.78);
  vig.addColorStop(0, 'rgba(10,0,40,0)'); vig.addColorStop(1, 'rgba(6,0,32,.5)');
  ctx.fillStyle = vig; ctx.fillRect(0, 0, w, h);
  // Estrelas finas cintilando (brilhos continuam, sem bolão).
  for (let i = 0; i < 150; i++) {
    const tw = still ? 0.75 : 0.3 + Math.abs(Math.sin(now * 1.4 + i * 2.7)) * 0.7;
    ctx.globalAlpha = tw;
    ctx.fillStyle = i % 5 === 0 ? '#cdb4f6' : i % 7 === 0 ? '#ffe9b8' : '#ffffff';
    ctx.beginPath();
    ctx.arc(rnd() * w, rnd() * h, u * (0.0018 + rnd() * 0.0038), 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
  for (let i = 0; i < 7; i++) {
    drawSparkle(ctx, rnd() * w, rnd() * h * 0.85,
      u * (0.01 + rnd() * 0.018) * (still ? 1 : 1 + Math.sin(now * 2 + i * 2.1) * 0.3),
      '#e6dcff', 0.75);
  }
  // Lua de verdade (canto superior esquerdo, como na amostra),
  // com brilho único que vai e volta: o halo sobe e desce suave.
  const moon = galaxyRealImgs.lua || (loadGalaxyRealArt('lua'), null);
  // Lua menor e com respiro (leão, 2026-12-23): estava grande
  // e colada em Saturno; diminuiu um pouquinho e afastou dele.
  const moonD = isPremium ? u * 0.37 : u * 0.28;
  const moonX = isPremium ? w * 0.16 : w * 0.85;
  const moonY = isPremium ? h * 0.135 : h * 0.115;
  // Premium: brilho firme e elegante. Real: brilho único que
  // vai e volta / sobe e desce (pulso suave do leão).
  const pulse = still ? 0.55
    : isPremium ? 0.55 + 0.12 * Math.sin(now * 0.7)
    : 0.5 + 0.5 * Math.sin(now * 1.15);
  const haloR = moonD * (0.85 + pulse * 0.45);
  const halo = ctx.createRadialGradient(moonX, moonY, moonD * 0.3, moonX, moonY, haloR);
  halo.addColorStop(0, `rgba(235,240,255,${(0.16 + pulse * 0.22).toFixed(3)})`);
  halo.addColorStop(0.55, `rgba(190,200,255,${(0.05 + pulse * 0.09).toFixed(3)})`);
  halo.addColorStop(1, 'rgba(160,170,255,0)');
  ctx.fillStyle = halo;
  ctx.fillRect(moonX - haloR, moonY - haloR, haloR * 2, haloR * 2);
  if (moon && moon.naturalWidth) {
    const mh = moonD * (moon.naturalHeight / moon.naturalWidth);
    ctx.save();
    ctx.shadowColor = `rgba(220,230,255,${(0.35 + pulse * 0.4).toFixed(3)})`;
    ctx.shadowBlur = u * (0.02 + pulse * 0.035);
    ctx.drawImage(moon, moonX - moonD / 2, moonY - mh / 2, moonD, mh);
    ctx.restore();
  }
  // Saturno de verdade (canto superior direito), anéis girando
  // devagarzinho na rotação dele: brilho viajando pelos anéis e
  // faixas do planeta deslizando de leve, sem tortar a arte.
  const sat = galaxyRealImgs.saturno || (loadGalaxyRealArt('saturno'), null);
  if (sat && sat.naturalWidth) {
    const sw = isPremium ? u * 0.74 : u * 0.8;
    const sh = sw * (sat.naturalHeight / sat.naturalWidth);
    const sx = isPremium ? w - u * 0.31 : u * 0.34;
    const sy = (isPremium ? h * 0.175 : h * 0.19) + (still ? 0 : Math.sin(now * 0.6) * u * 0.008);
    ctx.save();
    ctx.translate(sx, sy);
    ctx.rotate(-0.045 + (still ? 0 : Math.sin(now * 0.22) * 0.012));
    ctx.shadowColor = 'rgba(255,220,170,.35)';
    ctx.shadowBlur = u * 0.025;
    ctx.drawImage(sat, -sw / 2, -sh / 2, sw, sh);
    ctx.shadowBlur = 0;
    if (!still) {
      // Disco do planeta medido na arte: centro (0,457; 0,485).
      const pcx = (0.457 - 0.5) * sw, pcy = (0.485 - 0.5) * sh;
      const prx = sw * 0.2, pry = sh * 0.4;
      ctx.save();
      ctx.beginPath();
      ctx.ellipse(pcx, pcy, prx, pry, 0, 0, Math.PI * 2);
      ctx.clip();
      // Faixas deslizando na rotação: véus claros/escuros finos
      // atravessando o disco devagar e voltando pelo outro lado.
      const drift = (now * 0.016) % 1;
      for (let i = 0; i < 5; i++) {
        const fx = ((i / 5 + drift) % 1) * 2 - 1; // -1..1
        const bx = pcx + fx * prx * 1.15;
        const bw = prx * 0.34;
        const bg = ctx.createLinearGradient(bx - bw, 0, bx + bw, 0);
        const warm = i % 2 === 0;
        bg.addColorStop(0, 'rgba(255,240,210,0)');
        bg.addColorStop(0.5, warm ? 'rgba(255,238,200,.14)' : 'rgba(120,85,45,.12)');
        bg.addColorStop(1, 'rgba(255,240,210,0)');
        ctx.fillStyle = bg;
        ctx.fillRect(bx - bw, pcy - pry, bw * 2, pry * 2);
      }
      ctx.restore();
      // Brilho viajando pelos anéis de gelo (rotação dos anéis).
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      for (let i = 0; i < 3; i++) {
        const a = now * 0.55 + i * (Math.PI * 2 / 3);
        const gx = pcx + Math.cos(a) * sw * 0.42;
        const gy = pcy + Math.sin(a) * sh * 0.3;
        const gr = u * 0.035;
        const gg = ctx.createRadialGradient(gx, gy, 0, gx, gy, gr);
        gg.addColorStop(0, 'rgba(255,248,225,.5)');
        gg.addColorStop(1, 'rgba(255,248,225,0)');
        ctx.fillStyle = gg;
        ctx.beginPath(); ctx.arc(gx, gy, gr, 0, Math.PI * 2); ctx.fill();
      }
      ctx.restore();
    }
    ctx.restore();
  }
  // Chuva de meteoros 🌠 de vez em quando (não o tempo todo):
  // ciclo de ~9s, rajada de ~1,6s com 5 estrelas cadentes
  // rasgando o céu na diagonal, com rastro luminoso.
  if (!still && !isPremium) {
    const cycle = now % 9;
    if (cycle < 1.7) {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.lineCap = 'round';
      for (let i = 0; i < 5; i++) {
        const start = i * 0.22;
        const p = (cycle - start) / 0.85;
        if (p < 0 || p > 1) continue;
        const ease = p * p * (3 - 2 * p);
        const x0 = w * (0.15 + i * 0.17), y0 = h * (0.04 + (i % 3) * 0.05);
        const hx = x0 + ease * w * 0.42;
        const hy = y0 + ease * h * 0.3;
        const tail = u * (0.16 + (i % 3) * 0.05);
        const fade = Math.sin(Math.min(1, p) * Math.PI);
        const tg = ctx.createLinearGradient(hx, hy, hx - tail, hy - tail * 0.72);
        tg.addColorStop(0, `rgba(255,255,255,${(0.95 * fade).toFixed(3)})`);
        tg.addColorStop(0.35, `rgba(190,215,255,${(0.55 * fade).toFixed(3)})`);
        tg.addColorStop(1, 'rgba(150,180,255,0)');
        ctx.strokeStyle = tg;
        ctx.lineWidth = Math.max(1.6, u * 0.0045);
        ctx.shadowColor = 'rgba(190,215,255,.9)';
        ctx.shadowBlur = u * 0.014;
        ctx.beginPath();
        ctx.moveTo(hx, hy);
        ctx.lineTo(hx - tail, hy - tail * 0.72);
        ctx.stroke();
        ctx.fillStyle = `rgba(255,255,255,${(0.95 * fade).toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(hx, hy, Math.max(1.8, u * 0.005), 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
  } else if (!isPremium) {
    // Foto parada (reduced-motion/editor): uma cadente congelada.
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';
    const hx = w * 0.62, hy = h * 0.3, tail = u * 0.2;
    const tg = ctx.createLinearGradient(hx, hy, hx - tail, hy - tail * 0.72);
    tg.addColorStop(0, 'rgba(255,255,255,.9)');
    tg.addColorStop(1, 'rgba(150,180,255,0)');
    ctx.strokeStyle = tg;
    ctx.lineWidth = Math.max(1.6, u * 0.0045);
    ctx.beginPath(); ctx.moveTo(hx, hy); ctx.lineTo(hx - tail, hy - tail * 0.72); ctx.stroke();
    ctx.restore();
  }
}

// Árvore de sakura 🌸 (leão, 2026-12-23): galho grande em
// estilo anime entrando pelo canto superior, cheio de flores
// rosa, BALANÇANDO com o vento e com as pétalas caindo dele —
// igual à amostra aprovada. Arte WebP com alpha gerada pra
// amostra; é arte animada POR CIMA, sem mexer no fundo todo e
// sem transformar pessoa/fundo em desenho. Sem arte carregada,
// o Anime segue só com cor/pétalas/brilhos (nunca desenho bobo
// de reserva).
let sakuraBranchImg = null;
let sakuraBranchLoading = null;
let sakuraBranchFailed = false;
function loadSakuraBranch() {
  if (sakuraBranchImg) return Promise.resolve(sakuraBranchImg);
  if (sakuraBranchFailed) return Promise.resolve(null);
  if (sakuraBranchLoading) return sakuraBranchLoading;
  sakuraBranchLoading = new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      sakuraBranchImg = img; resolve(img);
      try { if (state.photoEffect === 'anime') renderPhotoPreview(); } catch { /* ok */ }
      try {
        const c = document.querySelector('#shop-preview-body canvas[data-shop-fx="anime"]');
        if (c) paintShopPreviewFx();
      } catch { /* ok */ }
    };
    img.onerror = () => {
      sakuraBranchLoading = null; sakuraBranchFailed = true;
      reportBug('imagem', 'Sakura do Anime não carregou', 'camera/anime');
      resolve(null);
    };
    img.src = assetUrl('efeito-anime-sakura.webp');
  });
  return sakuraBranchLoading;
}
// Galho de sakura no canto superior balançando com o vento:
// gira de leve a partir do canto (onde o tronco entra na tela)
// e deriva um pouquinho, como vento de verdade — movimento
// suave e contínuo, igual ao Saturno girando. Leve: 1 drawImage.
function drawSakuraBranch(ctx, w, h, u, still) {
  const img = sakuraBranchImg || (loadSakuraBranch(), null);
  if (!img || !img.naturalWidth) return false;
  const now = still ? 0 : performance.now() / 1000;
  const bw = Math.min(w * 0.96, h * 0.78);
  const bh = bw * (img.naturalHeight / img.naturalWidth);
  const sway = still ? 0 : Math.sin(now * 0.55) * 0.013 + Math.sin(now * 1.13 + 1.7) * 0.005;
  const driftX = still ? 0 : Math.sin(now * 0.42 + 0.6) * u * 0.008;
  const driftY = still ? 0 : Math.sin(now * 0.68 + 2.1) * u * 0.005;
  ctx.save();
  ctx.translate(-w * 0.07 + driftX, -h * 0.045 + driftY);
  ctx.rotate(sway);
  ctx.shadowColor = 'rgba(255,120,180,.45)';
  ctx.shadowBlur = u * 0.015;
  ctx.drawImage(img, 0, 0, bw, bh);
  ctx.restore();
  ctx.shadowBlur = 0;
  return true;
}

// Anime FORTE 🎌🌸 (leão, 2026-12-23): antes era só uns
// brilhinhos e cor fraca, quase invisível. Agora é filtro de
// desenho japonês de verdade, igual à amostra aprovada: banho
// de cor azul no topo e rosa embaixo, brilho rosado nas bordas,
// galho de sakura balançando no canto superior com pétalas
// caindo dele (relevo: maiores na frente, menores atrás) e
// brilhinhos delicados — por cima da
// base saturada (PHOTO_EFFECT_BASE.anime) e da posterização na
// foto. LEVE de propósito (pedido do leão: não prejudicar os
// aparelhos de quem assiste): só gradientes + ~20 pétalas +
// brilhos, nenhum processamento de pixel ao vivo. NÃO transforma
// a pessoa em desenho — é filtro, a pessoa continua ela mesma.
function drawAnimeEffect(ctx, w, h, u, phase, t, rnd) {
  const still = reducedMotion();
  const ph = still ? 0 : phase;
  const tt = still ? 0 : t;
  // Banho de cor de anime: céu azul em cima, rosa embaixo.
  const wash = ctx.createLinearGradient(0, 0, 0, h);
  wash.addColorStop(0, 'rgba(25,105,255,.20)');
  wash.addColorStop(0.42, 'rgba(90,160,255,.05)');
  wash.addColorStop(0.72, 'rgba(255,120,190,.07)');
  wash.addColorStop(1, 'rgba(255,70,160,.18)');
  ctx.fillStyle = wash;
  ctx.fillRect(0, 0, w, h);
  // Brilho rosado nas bordas, centro livre pra pessoa.
  const edge = ctx.createRadialGradient(w / 2, h / 2, u * 0.34, w / 2, h / 2, Math.max(w, h) * 0.74);
  edge.addColorStop(0, 'rgba(255,45,150,0)');
  edge.addColorStop(0.78, 'rgba(255,45,150,.10)');
  edge.addColorStop(1, 'rgba(255,45,150,.30)');
  ctx.fillStyle = edge;
  ctx.fillRect(0, 0, w, h);
  // Árvore de sakura no canto superior balançando com o vento
  // (amostra aprovada pelo leão, 2026-12-23).
  drawSakuraBranch(ctx, w, h, u, still);
  // Pétalas de sakura caindo dele pela tela, com relevo (arte
  // real já usada no Flores: depth dá tamanho/transparência —
  // maiores e vivas na frente, menores e suaves atrás);
  // desenho simples de reserva enquanto a arte não chega.
  if (!drawRealPetals(ctx, w, h, u, rnd, ph, tt, 22, false)) {
    const shades = ['#ffb7d5', '#ff8fab', '#ffc2d4', '#fff0f3', '#ff7096'];
    for (let i = 0; i < 18; i++) {
      const depth = rnd();
      const fall = (rnd() + ph * (0.10 + depth * 0.16)) % 1;
      const size = u * (0.022 + depth * 0.038);
      const x = rnd() * w + Math.sin(tt * 1.1 + i * 2.17) * u * 0.025;
      const y = -size + fall * (h + size * 2);
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(rnd() * Math.PI * 2 + Math.sin(tt * 0.9 + i * 1.63) * 0.6);
      ctx.globalAlpha = 0.55 + depth * 0.4;
      ctx.fillStyle = shades[i % shades.length];
      ctx.beginPath();
      ctx.ellipse(0, 0, size, size * 0.55, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
    ctx.globalAlpha = 1;
  }
  // Brilhinhos delicados cintilando + pontinhos de luz.
  for (let i = 0; i < 16; i++) {
    drawSparkle(ctx, rnd() * w, rnd() * h,
      u * (0.013 + rnd() * 0.027) * (1 + Math.sin(tt * 2.2 + i * 2.1) * 0.3),
      i % 3 ? '#ffffff' : '#ffd6ec', 0.75);
  }
  ctx.fillStyle = '#ffe3f1';
  for (let i = 0; i < 24; i++) {
    ctx.globalAlpha = 0.3 + rnd() * 0.55;
    ctx.beginPath();
    ctx.arc(rnd() * w, rnd() * h, u * (0.0025 + rnd() * 0.0045), 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
  // Fio de luz rosa em volta, igual ao brilho da amostra.
  ctx.strokeStyle = 'rgba(255,120,190,.55)';
  ctx.lineWidth = Math.max(2, u * 0.011);
  ctx.shadowColor = 'rgba(255,70,170,.8)';
  ctx.shadowBlur = u * 0.02;
  roundRectPath(ctx, u * 0.022, u * 0.022, w - u * 0.044, h - u * 0.044, u * 0.045);
  ctx.stroke();
  ctx.shadowBlur = 0;
}
function drawPhotoEffect(ctx, w, h, effectId, opts = {}) {
  const u = Math.min(w, h); // unidade proporcional ao tamanho da foto
  const face = opts.face || defaultFaceGeometry(w, h);
  const rnd = seededRandom(20261210);
  // opts.phase (0..1): animação da prévia ao vivo da câmera; sem fase
  // (editor/publicação) o desenho é o de sempre, paradinho.
  const phase = typeof opts.phase === 'number' ? opts.phase : 0;
  const t = phase * Math.PI * 2;
  // Rosto perdido ha tempo: efeito de rosto some (fade), nao pula
  // pro centro nem fica vagando onde a pessoa nao esta.
  if (opts.face && opts.face.alpha === 0 && isFaceEffect(effectId)) return;
  ctx.save();
  if (opts.face && typeof opts.face.alpha === 'number' && opts.face.alpha < 1
      && isFaceEffect(effectId)) ctx.globalAlpha *= opts.face.alpha;
  try {
    if (effectId === 'moldura') {
      const grad = ctx.createLinearGradient(0, 0, w, h);
      grad.addColorStop(0, '#00c853'); grad.addColorStop(0.5, '#ffea00'); grad.addColorStop(1, '#00c853');
      ctx.strokeStyle = grad;
      ctx.lineWidth = u * 0.035;
      ctx.shadowColor = 'rgba(255,234,0,.9)';
      ctx.shadowBlur = u * 0.04;
      roundRectPath(ctx, u * 0.03, u * 0.03, w - u * 0.06, h - u * 0.06, u * 0.05);
      ctx.stroke();
      ctx.shadowBlur = 0;
      ctx.lineWidth = u * 0.012;
      ctx.strokeStyle = '#ffffff';
      roundRectPath(ctx, u * 0.065, u * 0.065, w - u * 0.13, h - u * 0.13, u * 0.04);
      ctx.stroke();
      for (let i = 0; i < 14; i++) {
        drawSparkle(ctx, rnd() * w, rnd() * h, u * (0.012 + rnd() * 0.02), '#fff59d', 0.85);
      }
    } else if (effectId === 'coracoes') {
      const colors = ['#ff2e7e', '#ff5c8a', '#e91e63', '#ff8fab'];
      for (let i = 0; i < 16; i++) {
        const edge = rnd();
        const x = edge < 0.5 ? rnd() * w : (rnd() < 0.5 ? rnd() * w * 0.2 : w - rnd() * w * 0.2);
        const y = edge < 0.5 ? rnd() * h * 0.3 : rnd() * h;
        drawHeart(ctx, x + Math.sin(t + i * 1.7) * u * 0.012, y + Math.sin(t * 1.4 + i) * u * 0.018,
          u * (0.05 + rnd() * 0.09), colors[i % colors.length], 0.65 + rnd() * 0.35);
      }
    } else if (effectId === 'chamas') {
      const n = Math.max(8, Math.round(w / (u * 0.09)));
      for (let i = 0; i <= n; i++) {
        drawFlame(ctx, (w / n) * i + (rnd() - 0.5) * u * 0.03, h + u * 0.01,
          u * (0.16 + rnd() * 0.14) * (1 + Math.sin(t * 3 + i * 1.3) * 0.1), rnd() - 0.5);
      }
      for (let i = 0; i < 5; i++) { // labaredas nas laterais
        drawFlame(ctx, u * 0.01, h - (h / 5) * i, u * (0.1 + rnd() * 0.08), 0.6);
        drawFlame(ctx, w - u * 0.01, h - (h / 5) * i, u * (0.1 + rnd() * 0.08), -0.6);
      }
    } else if (effectId === 'estrela') {
      for (let i = 0; i < 22; i++) {
        drawSparkle(ctx, rnd() * w, rnd() * h,
          u * (0.02 + rnd() * 0.05) * (1 + Math.sin(t * 2 + i * 2.1) * 0.25),
          i % 3 ? '#ffd700' : '#fff3b0', 0.55 + rnd() * 0.45);
      }
      ctx.fillStyle = '#ffe082';
      for (let i = 0; i < 40; i++) {
        ctx.globalAlpha = 0.35 + rnd() * 0.6;
        ctx.beginPath();
        ctx.arc(rnd() * w, rnd() * h, u * (0.003 + rnd() * 0.006), 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    } else if (effectId === 'megafone') {
      const s = u * 0.42;
      if (opts.megaphoneImg) {
        // Figurinha do ChamaNego gritando OU OU OU (arte própria do projeto)
        ctx.drawImage(opts.megaphoneImg, w - s - u * 0.02,
          h - s - u * 0.02 + Math.sin(t * 2) * u * 0.012, s, s);
      } else {
        ctx.font = `${u * 0.3}px sans-serif`;
        ctx.textAlign = 'right';
        ctx.fillText('📣', w - u * 0.03, h - u * 0.05);
      }
    } else if (effectId === 'retro') {
      const vig = ctx.createRadialGradient(w / 2, h / 2, u * 0.35, w / 2, h / 2, Math.max(w, h) * 0.75);
      vig.addColorStop(0, 'rgba(0,0,0,0)');
      vig.addColorStop(1, 'rgba(40,20,0,.45)');
      ctx.fillStyle = vig;
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = '#fff';
      for (let i = 0; i < 350; i++) { // granulado de câmera antiga
        ctx.globalAlpha = rnd() * 0.16;
        ctx.fillRect(rnd() * w, rnd() * h, 1.6, 1.6);
      }
      ctx.globalAlpha = 1;
      const d = opts.now || new Date();
      const pad = (v) => String(v).padStart(2, '0');
      const stamp = `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
      ctx.font = `bold ${Math.max(14, u * 0.045)}px "Courier New", monospace`;
      ctx.textAlign = 'right';
      ctx.shadowColor = 'rgba(255,110,0,.95)';
      ctx.shadowBlur = u * 0.012;
      ctx.fillStyle = '#ff8c1a';
      ctx.fillText(stamp, w - u * 0.04, h - u * 0.04);
      ctx.shadowBlur = 0;
    } else if (effectId === 'anime') {
      // Anime FORTE (leão, 2026-12-23): banho azul/rosa, pétalas
      // de sakura e brilhos — ver drawAnimeEffect. Na foto, a
      // posterização achata as cores em faixas de desenho.
      drawAnimeEffect(ctx, w, h, u, phase, t, rnd);
    } else if (effectId === 'borboleta') {
      // Borboletas reais da amostra aprovada, ao redor do rosto;
      // desenho antigo só de reserva enquanto a arte não chega.
      if (!drawRealButterflies(ctx, w, h, face, phase, t)) {
        const colors = ['#ff8fab', '#7ec8ff', '#c39bff', '#ffd166', '#8affc1', '#ff9f68'];
        for (let i = 0; i < 8; i++) {
          drawButterfly(ctx, w * (0.08 + rnd() * 0.84) + Math.sin(t + i * 2.4) * u * 0.02,
            h * (0.06 + rnd() * 0.55) + Math.cos(t * 1.6 + i) * u * 0.02,
            u * (0.05 + rnd() * 0.05), colors[i % colors.length], (rnd() - 0.5) * 0.9);
        }
      }
    } else if (effectId === 'neon') {
      const vig = ctx.createRadialGradient(w / 2, h / 2, u * 0.3, w / 2, h / 2, Math.max(w, h) * 0.72);
      vig.addColorStop(0, 'rgba(0,0,0,0)');
      vig.addColorStop(1, 'rgba(10,0,40,.55)');
      ctx.fillStyle = vig;
      ctx.fillRect(0, 0, w, h);
      ctx.lineWidth = u * 0.014;
      ctx.shadowBlur = u * 0.035;
      ctx.strokeStyle = '#00e5ff';
      ctx.shadowColor = '#00e5ff';
      roundRectPath(ctx, u * 0.035, u * 0.035, w - u * 0.07, h - u * 0.07, u * 0.05);
      ctx.stroke();
      ctx.strokeStyle = '#ff2ec4';
      ctx.shadowColor = '#ff2ec4';
      roundRectPath(ctx, u * 0.06, u * 0.06, w - u * 0.12, h - u * 0.12, u * 0.04);
      ctx.stroke();
      ctx.font = `italic bold ${Math.max(16, u * 0.07)}px "Segoe Script", "Comic Sans MS", cursive`;
      ctx.textAlign = 'center';
      ctx.fillStyle = '#fff';
      ctx.shadowColor = '#ff2ec4';
      ctx.shadowBlur = u * 0.04;
      ctx.fillText('ChamaAí', w / 2, h - u * 0.07);
      ctx.shadowBlur = 0;
    } else if (effectId === 'confete') {
      const colors = ['#00c853', '#ffea00', '#ff2e7e', '#00b0ff', '#ff7a00', '#b388ff'];
      for (let i = 0; i < 80; i++) {
        const x = rnd() * w;
        const y = ((rnd() + phase * (0.25 + rnd() * 0.4)) % 1) * (h + u * 0.1) - u * 0.05;
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(rnd() * Math.PI + t * (0.5 + rnd()));
        ctx.globalAlpha = 0.75 + rnd() * 0.25;
        ctx.fillStyle = colors[i % colors.length];
        if (i % 3 === 0) { ctx.beginPath(); ctx.arc(0, 0, u * 0.011, 0, Math.PI * 2); ctx.fill(); }
        else ctx.fillRect(-u * 0.016, -u * 0.007, u * 0.032, u * 0.014);
        ctx.restore();
      }
    } else if (effectId === 'gelo') {
      const frost = ctx.createRadialGradient(w / 2, h / 2, u * 0.32, w / 2, h / 2, Math.max(w, h) * 0.72);
      frost.addColorStop(0, 'rgba(180,230,255,0)');
      frost.addColorStop(1, 'rgba(160,220,255,.42)');
      ctx.fillStyle = frost;
      ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = 'rgba(255,255,255,.95)';
      ctx.lineCap = 'round';
      for (let i = 0; i < 26; i++) { // flocos de neve desenhados
        const x = rnd() * w;
        const y = ((rnd() + phase * (0.12 + rnd() * 0.2)) % 1) * h;
        const s = u * (0.016 + rnd() * 0.026);
        ctx.globalAlpha = 0.55 + rnd() * 0.45;
        ctx.lineWidth = Math.max(1.4, s * 0.14);
        for (let k = 0; k < 3; k++) {
          const a = (Math.PI / 3) * k + t * 0.15;
          ctx.beginPath();
          ctx.moveTo(x - Math.cos(a) * s, y - Math.sin(a) * s);
          ctx.lineTo(x + Math.cos(a) * s, y + Math.sin(a) * s);
          ctx.stroke();
        }
      }
      ctx.globalAlpha = 1;
      ctx.strokeStyle = 'rgba(200,240,255,.9)';
      ctx.lineWidth = u * 0.02;
      ctx.shadowColor = 'rgba(160,220,255,.95)';
      ctx.shadowBlur = u * 0.03;
      roundRectPath(ctx, u * 0.025, u * 0.025, w - u * 0.05, h - u * 0.05, u * 0.05);
      ctx.stroke();
      ctx.shadowBlur = 0;
    } else if (effectId === 'ouro' || effectId === 'diamante') {
      const gold = effectId === 'ouro';
      const grad = ctx.createLinearGradient(0, 0, w, h);
      if (gold) { grad.addColorStop(0, '#8a5a00'); grad.addColorStop(0.35, '#ffd700'); grad.addColorStop(0.55, '#fff3b0'); grad.addColorStop(0.75, '#d4af37'); grad.addColorStop(1, '#8a5a00'); }
      else { grad.addColorStop(0, '#4fc3f7'); grad.addColorStop(0.35, '#e1f5fe'); grad.addColorStop(0.55, '#81d4fa'); grad.addColorStop(0.75, '#ffffff'); grad.addColorStop(1, '#29b6f6'); }
      ctx.strokeStyle = grad;
      ctx.lineWidth = u * 0.04;
      ctx.shadowColor = gold ? 'rgba(255,200,0,.9)' : 'rgba(120,220,255,.95)';
      ctx.shadowBlur = u * 0.04;
      roundRectPath(ctx, u * 0.032, u * 0.032, w - u * 0.064, h - u * 0.064, u * 0.05);
      ctx.stroke();
      ctx.shadowBlur = 0;
      ctx.lineWidth = u * 0.01;
      ctx.strokeStyle = 'rgba(255,255,255,.9)';
      roundRectPath(ctx, u * 0.068, u * 0.068, w - u * 0.136, h - u * 0.136, u * 0.04);
      ctx.stroke();
      const cx = face.cx, cy = face.cy - face.h * 0.56, s = face.w * 0.13;
      ctx.save(); ctx.translate(cx, cy); ctx.rotate(face.angle); ctx.translate(-cx, -cy);
      ctx.fillStyle = grad;
      ctx.strokeStyle = gold ? '#7a4d00' : '#0288d1';
      ctx.lineWidth = Math.max(1.5, u * 0.006);
      ctx.beginPath();
      if (gold) { // coroa desenhada no topo
        ctx.moveTo(cx - s, cy + s * 0.55);
        ctx.lineTo(cx - s * 1.05, cy - s * 0.45);
        ctx.lineTo(cx - s * 0.45, cy + s * 0.05);
        ctx.lineTo(cx, cy - s * 0.75);
        ctx.lineTo(cx + s * 0.45, cy + s * 0.05);
        ctx.lineTo(cx + s * 1.05, cy - s * 0.45);
        ctx.lineTo(cx + s, cy + s * 0.55);
        ctx.closePath();
      } else { // gema desenhada no topo
        ctx.moveTo(cx - s, cy - s * 0.35);
        ctx.lineTo(cx - s * 0.45, cy - s * 0.8);
        ctx.lineTo(cx + s * 0.45, cy - s * 0.8);
        ctx.lineTo(cx + s, cy - s * 0.35);
        ctx.lineTo(cx, cy + s * 0.85);
        ctx.closePath();
      }
      ctx.fill();
      ctx.stroke();
      ctx.restore();
      for (let i = 0; i < 16; i++) {
        drawSparkle(ctx, rnd() * w, rnd() * h,
          u * (0.014 + rnd() * 0.03) * (1 + Math.sin(t * 2 + i * 1.9) * 0.3),
          gold ? '#ffe082' : '#e1f5fe', 0.7 + rnd() * 0.3);
      }
    } else if (effectId === 'galaxia') {
      const vig = ctx.createRadialGradient(w / 2, h / 2, u * 0.28, w / 2, h / 2, Math.max(w, h) * 0.74);
      vig.addColorStop(0, 'rgba(20,0,60,0)');
      vig.addColorStop(1, 'rgba(8,0,40,.62)');
      ctx.fillStyle = vig;
      ctx.fillRect(0, 0, w, h);
      for (let i = 0; i < 90; i++) { // estrelas piscando
        ctx.globalAlpha = 0.3 + Math.abs(Math.sin(t * 1.5 + i * 2.7)) * 0.7;
        ctx.fillStyle = i % 4 ? '#ffffff' : '#cdb4f6';
        ctx.beginPath();
        ctx.arc(rnd() * w, rnd() * h, u * (0.0025 + rnd() * 0.005), 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
      const px = w * 0.85, py = h * 0.13 + Math.sin(t) * u * 0.01, pr = u * 0.055;
      const planet = ctx.createRadialGradient(px - pr * 0.4, py - pr * 0.4, pr * 0.15, px, py, pr);
      planet.addColorStop(0, '#e1bee7'); planet.addColorStop(0.6, '#8e24aa'); planet.addColorStop(1, '#4a148c');
      ctx.fillStyle = planet;
      ctx.beginPath(); ctx.arc(px, py, pr, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = 'rgba(255,213,79,.9)';
      ctx.lineWidth = u * 0.012;
      ctx.beginPath(); ctx.ellipse(px, py, pr * 1.65, pr * 0.42, -0.35, 0, Math.PI * 2); ctx.stroke();
      for (let i = 0; i < 8; i++) {
        drawSparkle(ctx, rnd() * w, rnd() * h * 0.8, u * (0.016 + rnd() * 0.03), '#e1bee7', 0.85);
      }
    } else if (effectId === 'arco-iris') {
      const bands = ['#ff1744', '#ff9100', '#ffea00', '#00c853', '#00b0ff', '#7c4dff'];
      // Arco sobre a cabeça, acompanhando o rosto (wilton, 2026-12-11).
      const cx = face.cx, cy = face.cy - face.h * 0.32;
      const R = face.w * 0.8;
      ctx.save(); ctx.translate(cx, cy); ctx.rotate(face.angle); ctx.translate(-cx, -cy);
      ctx.lineCap = 'round';
      bands.forEach((color, i) => {
        ctx.globalAlpha = 0.82;
        ctx.strokeStyle = color;
        ctx.lineWidth = face.w * 0.052;
        ctx.shadowColor = color;
        ctx.shadowBlur = u * 0.018;
        ctx.beginPath();
        ctx.arc(cx, cy, R * (1 - i * 0.065), Math.PI * 1.04, Math.PI * 1.96);
        ctx.stroke();
      });
      ctx.globalAlpha = 1;
      ctx.shadowBlur = 0;
      drawCloud(ctx, cx - R, cy - face.h * 0.03, face.w * 0.22);
      drawCloud(ctx, cx + R, cy - face.h * 0.03, face.w * 0.22);
      ctx.restore();
      for (let i = 0; i < 10; i++) {
        drawSparkle(ctx, rnd() * w, rnd() * h * 0.55,
          u * (0.014 + rnd() * 0.026) * (1 + Math.sin(t * 2 + i * 2.3) * 0.3),
          '#ffffff', 0.85);
      }
    } else if (effectId === 'bolhas') {
      for (let i = 0; i < 26; i++) {
        const rise = ((rnd() - phase * (0.18 + rnd() * 0.3)) % 1 + 1) % 1;
        const x = rnd() * w + Math.sin(t * 1.6 + i * 2.1) * u * 0.016;
        const y = rise * (h + u * 0.12) - u * 0.06;
        const r = u * (0.018 + rnd() * 0.05);
        ctx.globalAlpha = 0.5 + rnd() * 0.4;
        ctx.strokeStyle = i % 3 ? '#b3e5fc' : '#f8bbd0';
        ctx.lineWidth = Math.max(1.4, r * 0.14);
        ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.stroke();
        ctx.globalAlpha *= 0.55;
        ctx.fillStyle = '#e1f5fe';
        ctx.beginPath(); ctx.arc(x, y, r * 0.92, 0, Math.PI * 2); ctx.fill();
        ctx.globalAlpha = 0.95;
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.arc(x - r * 0.36, y - r * 0.38, Math.max(1.2, r * 0.16), 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    } else if (effectId === 'estrelas-douradas') {
      const glow = ctx.createRadialGradient(w / 2, h * 0.3, u * 0.1, w / 2, h * 0.3, Math.max(w, h) * 0.72);
      glow.addColorStop(0, 'rgba(255,213,79,.22)');
      glow.addColorStop(1, 'rgba(255,143,0,0)');
      ctx.fillStyle = glow;
      ctx.fillRect(0, 0, w, h);
      for (let i = 0; i < 18; i++) {
        drawStar5(ctx, rnd() * w, rnd() * h,
          u * (0.026 + rnd() * 0.05) * (1 + Math.sin(t * 2 + i * 1.8) * 0.22),
          i % 3 ? '#ffd700' : '#ffb300', 0.7 + rnd() * 0.3, rnd() * 0.7 + t * 0.08);
      }
      for (let i = 0; i < 12; i++) {
        drawSparkle(ctx, rnd() * w, rnd() * h, u * (0.012 + rnd() * 0.024),
          '#fff3b0', 0.85);
      }
    } else if (effectId === 'flores') {
      // Pétalas reais caindo (amostra aprovada); desenho antigo só
      // de reserva enquanto a arte não chega.
      const glowF = ctx.createRadialGradient(w / 2, h * 0.4, u * 0.2, w / 2, h / 2, Math.max(w, h) * 0.78);
      glowF.addColorStop(0, 'rgba(255,183,213,.13)'); glowF.addColorStop(1, 'rgba(255,183,213,0)');
      ctx.fillStyle = glowF; ctx.fillRect(0, 0, w, h);
      if (!drawRealPetals(ctx, w, h, u, rnd, phase, t, 26, false)) {
      const petals = ['#ff8fab', '#ffb7d5', '#ffc2d4', '#ff7096', '#fff0f3', '#ff9ebb'];
      for (let i = 0; i < 20; i++) {
        const edge = rnd();
        const x = edge < 0.55 ? rnd() * w : (rnd() < 0.5 ? rnd() * w * 0.18 : w - rnd() * w * 0.18);
        const y = edge < 0.55 ? (rnd() < 0.6 ? rnd() * h * 0.24 : h - rnd() * h * 0.2) : rnd() * h;
        drawFlower(ctx, x + Math.sin(t * 1.4 + i * 1.9) * u * 0.01,
          y + Math.cos(t + i) * u * 0.01,
          u * (0.032 + rnd() * 0.045), petals[i % petals.length],
          i % 2 ? '#ffea00' : '#ff9100', rnd() * Math.PI + t * 0.06, 0.88);
      }
      ctx.fillStyle = '#81c784';
      for (let i = 0; i < 12; i++) { // folhinhas caindo
        const y = ((rnd() + phase * (0.1 + rnd() * 0.18)) % 1) * h;
        ctx.save();
        ctx.translate(rnd() * w, y);
        ctx.rotate(rnd() * Math.PI + t * 0.4);
        ctx.globalAlpha = 0.75;
        ctx.beginPath();
        ctx.ellipse(0, 0, u * 0.026, u * 0.012, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
      ctx.globalAlpha = 1;
      }
    } else if (effectId === 'nuvem-fofa') {
      const soft = ctx.createLinearGradient(0, 0, 0, h);
      soft.addColorStop(0, 'rgba(179,229,252,.30)');
      soft.addColorStop(0.45, 'rgba(255,255,255,0)');
      soft.addColorStop(1, 'rgba(248,187,208,.26)');
      ctx.fillStyle = soft;
      ctx.fillRect(0, 0, w, h);
      drawCloud(ctx, w * 0.16 + Math.sin(t * 0.8) * u * 0.02, h * 0.09, u * 0.2, 0.96);
      drawCloud(ctx, w * 0.86 + Math.cos(t * 0.7) * u * 0.02, h * 0.13, u * 0.16, 0.92);
      drawCloud(ctx, w * 0.12 + Math.cos(t) * u * 0.016, h * 0.93, u * 0.18, 0.9);
      drawCloud(ctx, w * 0.9 + Math.sin(t * 0.9) * u * 0.016, h * 0.95, u * 0.22, 0.94);
      for (let i = 0; i < 12; i++) {
        drawSparkle(ctx, rnd() * w, rnd() * h,
          u * (0.012 + rnd() * 0.024) * (1 + Math.sin(t * 2 + i * 2.6) * 0.3),
          i % 2 ? '#ffffff' : '#f8bbd0', 0.85);
      }
    } else if (effectId === 'brilho-rosa') {
      const vig = ctx.createRadialGradient(w / 2, h / 2, u * 0.3, w / 2, h / 2, Math.max(w, h) * 0.74);
      vig.addColorStop(0, 'rgba(255,64,129,0)');
      vig.addColorStop(1, 'rgba(194,24,91,.42)');
      ctx.fillStyle = vig;
      ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = 'rgba(255,143,171,.95)';
      ctx.lineWidth = u * 0.016;
      ctx.shadowColor = 'rgba(255,64,129,.95)';
      ctx.shadowBlur = u * 0.032;
      roundRectPath(ctx, u * 0.03, u * 0.03, w - u * 0.06, h - u * 0.06, u * 0.05);
      ctx.stroke();
      ctx.shadowBlur = 0;
      for (let i = 0; i < 20; i++) {
        drawSparkle(ctx, rnd() * w, rnd() * h,
          u * (0.016 + rnd() * 0.04) * (1 + Math.sin(t * 2.4 + i * 2.2) * 0.32),
          i % 3 ? '#ff8fab' : '#ffffff', 0.6 + rnd() * 0.4);
      }
      for (let i = 0; i < 7; i++) {
        drawHeart(ctx, rnd() * w, rnd() * h * 0.5 + Math.sin(t * 1.5 + i * 2) * u * 0.014,
          u * (0.035 + rnd() * 0.04), '#ff5c8a', 0.75);
      }
    } else if (effectId === 'raio') {
      const vig = ctx.createRadialGradient(w / 2, h / 2, u * 0.3, w / 2, h / 2, Math.max(w, h) * 0.74);
      vig.addColorStop(0, 'rgba(10,10,60,0)');
      vig.addColorStop(1, 'rgba(10,10,70,.5)');
      ctx.fillStyle = vig;
      ctx.fillRect(0, 0, w, h);
      const flicker = phase ? 0.72 + Math.abs(Math.sin(t * 5)) * 0.28 : 1;
      drawBolt(ctx, w * 0.1, h * 0.17, u * 0.13, flicker);
      drawBolt(ctx, w * 0.91, h * 0.2, u * 0.16, flicker);
      drawBolt(ctx, w * 0.84, h * 0.78, u * 0.1, 0.85 * flicker);
      drawBolt(ctx, w * 0.14, h * 0.82, u * 0.09, 0.8 * flicker);
      for (let i = 0; i < 14; i++) {
        drawSparkle(ctx, rnd() * w, rnd() * h, u * (0.012 + rnd() * 0.026),
          i % 2 ? '#fff59d' : '#82b1ff', 0.85);
      }
    } else if (effectId === 'confete-colorido') {
      const colors = ['#ff1744', '#ff9100', '#ffea00', '#00c853', '#00b0ff', '#d500f9', '#ff4081'];
      for (let i = 0; i < 34; i++) { // serpentinas ondulando
        const x = rnd() * w;
        const y = ((rnd() + phase * (0.22 + rnd() * 0.35)) % 1) * (h + u * 0.16) - u * 0.08;
        const len = u * (0.09 + rnd() * 0.08);
        ctx.save();
        ctx.strokeStyle = colors[i % colors.length];
        ctx.globalAlpha = 0.9;
        ctx.lineWidth = Math.max(2, u * 0.011);
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.bezierCurveTo(x + Math.sin(t * 3 + i) * u * 0.05, y + len * 0.35,
          x - Math.sin(t * 3 + i * 1.7) * u * 0.05, y + len * 0.7,
          x + Math.sin(t * 2 + i * 2.3) * u * 0.03, y + len);
        ctx.stroke();
        ctx.restore();
      }
      for (let i = 0; i < 70; i++) {
        const x = rnd() * w;
        const y = ((rnd() + phase * (0.3 + rnd() * 0.45)) % 1) * (h + u * 0.1) - u * 0.05;
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(rnd() * Math.PI + t * (0.6 + rnd()));
        ctx.globalAlpha = 0.8 + rnd() * 0.2;
        ctx.fillStyle = colors[(i + 3) % colors.length];
        if (i % 3 === 0) { ctx.beginPath(); ctx.arc(0, 0, u * 0.012, 0, Math.PI * 2); ctx.fill(); }
        else if (i % 3 === 1) ctx.fillRect(-u * 0.017, -u * 0.007, u * 0.034, u * 0.014);
        else { ctx.beginPath(); ctx.moveTo(0, -u * 0.016); ctx.lineTo(u * 0.014, u * 0.012); ctx.lineTo(-u * 0.014, u * 0.012); ctx.closePath(); ctx.fill(); }
        ctx.restore();
      }
      ctx.globalAlpha = 1;
    } else if (effectId === 'asas') {
      const halo = ctx.createRadialGradient(face.cx, face.cy - face.h * 0.62, u * 0.04, face.cx, face.cy - face.h * 0.62, face.w * 0.95);
      halo.addColorStop(0, 'rgba(255,236,179,.4)');
      halo.addColorStop(1, 'rgba(255,236,179,0)');
      ctx.fillStyle = halo;
      ctx.fillRect(0, 0, w, h);
      const flap = Math.sin(t * 2.2) * 0.07;
      // Asas atrás dos ombros e auréola sobre a cabeça, no rosto.
      ctx.save(); ctx.translate(face.cx, face.cy); ctx.rotate(face.angle); ctx.translate(-face.cx, -face.cy);
      drawWing(ctx, face.cx - face.w * 0.34, face.cy + face.h * 0.02, face.w * 0.95, -1, flap);
      drawWing(ctx, face.cx + face.w * 0.34, face.cy + face.h * 0.02, face.w * 0.95, 1, flap);
      ctx.strokeStyle = 'rgba(255,213,79,.95)';
      ctx.lineWidth = Math.max(2.5, u * 0.014);
      ctx.shadowColor = 'rgba(255,213,79,.95)';
      ctx.shadowBlur = u * 0.03;
      ctx.beginPath();
      ctx.ellipse(face.cx, face.cy - face.h * 0.6,
        face.w * 0.23, face.w * 0.066, -0.06, 0, Math.PI * 2);
      ctx.stroke();
      ctx.shadowBlur = 0;
      ctx.restore();
      for (let i = 0; i < 12; i++) {
        drawSparkle(ctx, rnd() * w, rnd() * h,
          u * (0.012 + rnd() * 0.026) * (1 + Math.sin(t * 2 + i * 2.4) * 0.3),
          '#fff8e1', 0.85);
      }
    } else if (effectId === 'coroa-flores') {
      // SÓ pétalas caindo no quadro todo (wilton, 2026-12-14):
      // o fundo de flores e a pessoa na frente são compostos antes
      // (drawFlowerBackgroundComposite); aqui nada de arco.
      const glow = ctx.createRadialGradient(w / 2, h * 0.42, u * 0.2, w / 2, h / 2, Math.max(w, h) * 0.78);
      glow.addColorStop(0, 'rgba(255,183,213,.14)'); glow.addColorStop(1, 'rgba(255,183,213,0)');
      ctx.fillStyle = glow; ctx.fillRect(0, 0, w, h);
      // Chuva de pétalas RARAS de verdade (amostra 8c5db59e) NA
      // FRENTE, caindo e virando; as desenhadas ficam só de
      // reserva se a arte não carregar.
      if (!drawRealPetals(ctx, w, h, u, rnd, phase, t, 40, true, true)) {
      const petalColors = ['#c218c9', '#3d7bff', '#ff8c1a', '#ffffff', '#ff5d8f', '#e63946', '#8b7bff'];
      for (let i = 0; i < 42; i++) {
        const fall = (rnd() + phase * (0.14 + rnd() * 0.26)) % 1;
        const px = rnd() * w + Math.sin(t * 1.7 + i * 2.3) * u * 0.035;
        const py = -u * 0.05 + fall * (h + u * 0.1);
        const ps = u * (0.016 + rnd() * 0.03);
        ctx.save();
        ctx.translate(px, py);
        ctx.rotate(rnd() * Math.PI + t * (0.5 + rnd() * 0.7));
        ctx.globalAlpha = 0.55 + rnd() * 0.45;
        ctx.fillStyle = petalColors[i % petalColors.length];
        ctx.shadowColor = 'rgba(255,143,171,.8)'; ctx.shadowBlur = u * 0.01;
        ctx.beginPath();
        ctx.moveTo(0, -ps);
        ctx.bezierCurveTo(ps * 0.9, -ps * 0.4, ps * 0.7, ps * 0.8, 0, ps);
        ctx.bezierCurveTo(-ps * 0.7, ps * 0.8, -ps * 0.9, -ps * 0.4, 0, -ps);
        ctx.fill();
        ctx.restore();
      }
      ctx.globalAlpha = 1; ctx.shadowBlur = 0;
      }
      for (let i = 0; i < 12; i++) {
        drawSparkle(ctx, rnd() * w, rnd() * h,
          u * (0.01 + rnd() * 0.02) * (1 + Math.sin(t * 2 + i * 2.4) * 0.3),
          '#fff0f3', 0.8);
      }
    } else if (effectId.startsWith('natal-') || effectId.startsWith('ano-novo-')) {
      // Efeitos SAZONAIS (desenho original animado, wilton 2026-12-10):
      // Natal = neve/arvore/gorro/luzinhas; Ano Novo = fogos/confete
      // dourado/champanhe. Mesmo desenho na previa ao vivo e na foto.
      const frame = (c1, c2, glow, lw = 0.034) => {
        const g = ctx.createLinearGradient(0, 0, w, h);
        g.addColorStop(0, c1); g.addColorStop(0.5, c2); g.addColorStop(1, c1);
        ctx.strokeStyle = g; ctx.lineWidth = u * lw;
        ctx.shadowColor = glow; ctx.shadowBlur = u * 0.04;
        roundRectPath(ctx, u * 0.03, u * 0.03, w - u * 0.06, h - u * 0.06, u * 0.05);
        ctx.stroke(); ctx.shadowBlur = 0;
      };
      const sparkles = (n, color) => {
        for (let i = 0; i < n; i++) {
          drawSparkle(ctx, rnd() * w, rnd() * h,
            u * (0.013 + rnd() * 0.03) * (1 + Math.sin(t * 2 + i * 2.1) * 0.3),
            color, 0.6 + rnd() * 0.4);
        }
      };
      const snow = (n, big = false) => {
        ctx.strokeStyle = 'rgba(255,255,255,.96)'; ctx.lineCap = 'round';
        for (let i = 0; i < n; i++) {
          const x = rnd() * w + Math.sin(t * 1.6 + i * 2.3) * u * 0.02;
          const y = ((rnd() + phase * (0.1 + rnd() * 0.2)) % 1) * h;
          const s = u * ((big ? 0.02 : 0.012) + rnd() * 0.024);
          ctx.globalAlpha = 0.55 + rnd() * 0.45;
          ctx.lineWidth = Math.max(1.3, s * 0.16);
          for (let k = 0; k < 3; k++) {
            const a = (Math.PI / 3) * k + t * 0.12;
            ctx.beginPath();
            ctx.moveTo(x - Math.cos(a) * s, y - Math.sin(a) * s);
            ctx.lineTo(x + Math.cos(a) * s, y + Math.sin(a) * s);
            ctx.stroke();
          }
        }
        ctx.globalAlpha = 1;
      };
      const snowGround = () => {
        ctx.fillStyle = 'rgba(255,255,255,.94)';
        ctx.beginPath();
        ctx.moveTo(0, h);
        ctx.quadraticCurveTo(w * 0.22, h - u * 0.13, w * 0.48, h - u * 0.055);
        ctx.quadraticCurveTo(w * 0.74, h - u * 0.14, w, h - u * 0.05);
        ctx.lineTo(w, h); ctx.closePath(); ctx.fill();
        sparkles(8, '#ffffff');
      };
      const tree = (cx, baseY, s, flip = 1) => {
        ctx.save(); ctx.translate(cx, baseY); ctx.scale(flip, 1);
        ctx.fillStyle = '#6d4c41';
        ctx.fillRect(-s * 0.07, -s * 0.16, s * 0.14, s * 0.17);
        const greens = ['#1b5e20', '#2e7d32', '#43a047'];
        for (let i = 0; i < 3; i++) {
          const tw = s * (0.62 - i * 0.15), ty = -s * (0.14 + i * 0.3);
          ctx.fillStyle = greens[i];
          ctx.beginPath();
          ctx.moveTo(-tw / 2, ty); ctx.lineTo(0, ty - s * 0.42); ctx.lineTo(tw / 2, ty);
          ctx.quadraticCurveTo(0, ty + s * 0.07, -tw / 2, ty);
          ctx.fill();
          ctx.fillStyle = 'rgba(255,255,255,.6)';
          ctx.beginPath();
          ctx.ellipse(0, ty - s * 0.3, tw * 0.18, s * 0.035, 0, 0, Math.PI * 2); ctx.fill();
        }
        const orns = ['#e53935', '#ffd700', '#29b6f6', '#ff8fab', '#ab47bc'];
        for (let i = 0; i < 13; i++) {
          const yy = -s * (0.2 + rnd() * 0.72);
          const spread = s * 0.3 * (1 - Math.abs(yy) / s);
          ctx.globalAlpha = 0.65 + Math.abs(Math.sin(t * 2.4 + i * 1.8)) * 0.35;
          ctx.fillStyle = orns[i % orns.length];
          ctx.shadowColor = orns[i % orns.length]; ctx.shadowBlur = u * 0.018;
          ctx.beginPath();
          ctx.arc((rnd() - 0.5) * 2 * Math.max(spread, s * 0.05), yy, s * 0.035, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.globalAlpha = 1; ctx.shadowBlur = 0;
        drawStar5(ctx, 0, -s * 1.08 + Math.sin(t * 2) * u * 0.005, s * 0.11, '#ffd700', 1, t * 0.08);
        ctx.restore();
      };
      const lightsRow = (y0, sag, n, offset = 0) => {
        const cols = ['#ff5252', '#ffd740', '#69f0ae', '#40c4ff', '#ff8fab', '#b388ff'];
        ctx.strokeStyle = 'rgba(20,60,30,.9)'; ctx.lineWidth = Math.max(1.6, u * 0.006);
        ctx.beginPath();
        for (let i = 0; i <= 40; i++) {
          const fx = i / 40, x = w * fx;
          const y = y0 + Math.sin(fx * Math.PI * 3 + offset) * sag + sag;
          if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
        }
        ctx.stroke();
        for (let i = 0; i < n; i++) {
          const fx = (i + 0.5) / n, x = w * fx;
          const y = y0 + Math.sin(fx * Math.PI * 3 + offset) * sag + sag;
          const c = cols[(i + offset) % cols.length];
          const glow = 0.55 + Math.abs(Math.sin(t * 2.6 + i * 1.35)) * 0.45;
          ctx.strokeStyle = 'rgba(20,60,30,.9)'; ctx.lineWidth = Math.max(1.4, u * 0.005);
          ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x, y + u * 0.028); ctx.stroke();
          ctx.globalAlpha = glow; ctx.fillStyle = c;
          ctx.shadowColor = c; ctx.shadowBlur = u * 0.035 * glow;
          ctx.beginPath();
          ctx.ellipse(x, y + u * 0.052, u * 0.018, u * 0.026, 0, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.globalAlpha = 1; ctx.shadowBlur = 0;
      };
      const goldConfetti = (n) => {
        const cols = ['#ffd700', '#fff3b0', '#d4af37', '#ffffff', '#ffb300'];
        for (let i = 0; i < n; i++) {
          const y = ((rnd() + phase * (0.16 + rnd() * 0.26)) % 1) * (h + u * 0.08) - u * 0.04;
          ctx.save();
          ctx.translate(rnd() * w + Math.sin(t * 2.2 + i * 2.1) * u * 0.025, y);
          ctx.rotate(rnd() * Math.PI + t * (0.7 + rnd()));
          ctx.globalAlpha = 0.75 + rnd() * 0.25; ctx.fillStyle = cols[i % cols.length];
          if (i % 4 === 0) { ctx.beginPath(); ctx.arc(0, 0, u * 0.011, 0, Math.PI * 2); ctx.fill(); }
          else ctx.fillRect(-u * 0.018, -u * 0.007, u * 0.036, u * 0.014);
          ctx.restore();
        }
        ctx.globalAlpha = 1;
      };
      if (effectId === 'natal-neve') {
        const frost = ctx.createRadialGradient(w / 2, h / 2, u * 0.3, w / 2, h / 2, Math.max(w, h) * 0.74);
        frost.addColorStop(0, 'rgba(190,235,255,0)'); frost.addColorStop(1, 'rgba(170,225,255,.45)');
        ctx.fillStyle = frost; ctx.fillRect(0, 0, w, h);
        frame('#b3e5fc', '#ffffff', 'rgba(170,225,255,.95)', 0.03);
        snow(42, true); snowGround();
      } else if (effectId === 'natal-arvore') {
        frame('#1b5e20', '#e53935', 'rgba(255,215,0,.8)', 0.032);
        snow(22); snowGround();
        tree(w * 0.14, h - u * 0.045, u * 0.52, 1);
        tree(w * 0.87, h - u * 0.045, u * 0.42, -1);
        lightsRow(h * 0.015, u * 0.035, 11, 0);
      } else if (effectId === 'natal-gorro') {
        frame('#c62828', '#ffffff', 'rgba(255,120,120,.9)', 0.032);
        snow(28);
        // Cara do Papai Noel (leão, 2026-12-25): arte realista
        // agarrada e proporcional no rosto, seguindo inclinação,
        // olhos da pessoa vivos na abertura da arte. Se a arte
        // ainda não carregou, vale o gorro desenhado de reserva.
        if (!drawRealFace(ctx, w, h, 'papai-noel', face)) {
        // Gorro de reserva GRUDADO na cabeça: barra na testa,
        // tamanho proporcional ao rosto, acompanha inclinação.
        const s = face.w * 0.52;
        const cx = face.cx, cy = face.cy - face.h * 0.44 - s * 0.18;
        ctx.save(); ctx.translate(cx, cy); ctx.rotate(face.angle - 0.16);
        const g = ctx.createLinearGradient(-s, -s, s, s * 0.4);
        g.addColorStop(0, '#ef5350'); g.addColorStop(0.55, '#c62828'); g.addColorStop(1, '#8e1414');
        ctx.fillStyle = g; ctx.strokeStyle = 'rgba(120,10,10,.85)';
        ctx.lineWidth = Math.max(1.6, u * 0.007);
        ctx.shadowColor = 'rgba(198,40,40,.65)'; ctx.shadowBlur = u * 0.03;
        ctx.beginPath();
        ctx.moveTo(-s * 0.92, s * 0.28);
        ctx.quadraticCurveTo(-s * 0.55, -s * 0.95, s * 0.42, -s * 0.72);
        ctx.quadraticCurveTo(s * 1.02, -s * 0.52, s * 0.88, s * 0.02);
        ctx.quadraticCurveTo(s * 0.55, s * 0.28, s * 0.92, s * 0.28);
        ctx.closePath(); ctx.fill(); ctx.stroke(); ctx.shadowBlur = 0;
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.ellipse(s * 0.94, -s * 0.02, s * 0.2, s * 0.2, 0, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = 'rgba(190,220,235,.9)'; ctx.stroke();
        roundRectPath(ctx, -s * 1.02, s * 0.2, s * 2.04, s * 0.34, s * 0.17);
        ctx.fillStyle = '#ffffff'; ctx.fill(); ctx.stroke();
        for (let i = 0; i < 7; i++) { // pelinhos da barra
          ctx.beginPath();
          ctx.arc(-s * 0.85 + i * s * 0.28, s * 0.37, s * 0.13, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
        }
        sparkles(12, '#fff3e0');
      } else if (effectId === 'natal-luzinhas') {
        const vig = ctx.createRadialGradient(w / 2, h / 2, u * 0.3, w / 2, h / 2, Math.max(w, h) * 0.74);
        vig.addColorStop(0, 'rgba(0,30,20,0)'); vig.addColorStop(1, 'rgba(0,35,25,.5)');
        ctx.fillStyle = vig; ctx.fillRect(0, 0, w, h);
        frame('#1b5e20', '#ffd740', 'rgba(255,215,64,.85)', 0.028);
        lightsRow(h * 0.01, u * 0.045, 13, 0);
        lightsRow(h * 0.1, u * 0.04, 11, 2);
        lightsRow(h * 0.86, u * 0.035, 12, 4);
        snow(16); sparkles(10, '#fff9c4');
      } else if (effectId === 'ano-novo-fogos') {
        const vig = ctx.createRadialGradient(w / 2, h / 2, u * 0.26, w / 2, h / 2, Math.max(w, h) * 0.76);
        vig.addColorStop(0, 'rgba(5,0,35,0)'); vig.addColorStop(1, 'rgba(5,0,45,.62)');
        ctx.fillStyle = vig; ctx.fillRect(0, 0, w, h);
        frame('#ffd700', '#7c4dff', 'rgba(255,215,0,.85)', 0.026);
        const bursts = [
          [0.22, 0.2, '#ffd740', 0], [0.78, 0.16, '#ff5c8a', 0.35],
          [0.55, 0.34, '#40c4ff', 0.65], [0.14, 0.52, '#69f0ae', 0.18],
          [0.88, 0.5, '#b388ff', 0.82],
        ];
        bursts.forEach(([fx, fy, color, off]) => {
          const p = (phase + off) % 1;
          const cx = w * fx, cy = h * fy, R = u * (0.06 + p * 0.2);
          ctx.strokeStyle = color; ctx.lineCap = 'round';
          ctx.shadowColor = color; ctx.shadowBlur = u * 0.03;
          for (let i = 0; i < 18; i++) {
            const a = (i / 18) * Math.PI * 2 + off * 3;
            const r1 = R * 0.45, r2 = R * (0.85 + (i % 3) * 0.12);
            ctx.globalAlpha = Math.max(0.12, 1 - p * 0.85);
            ctx.lineWidth = Math.max(1.6, u * 0.008 * (1 - p * 0.5));
            ctx.beginPath();
            ctx.moveTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1);
            ctx.lineTo(cx + Math.cos(a) * r2, cy + Math.sin(a) * r2);
            ctx.stroke();
            ctx.fillStyle = '#ffffff';
            ctx.beginPath();
            ctx.arc(cx + Math.cos(a) * r2, cy + Math.sin(a) * r2, u * 0.008, 0, Math.PI * 2);
            ctx.fill();
          }
          ctx.globalAlpha = Math.max(0.15, 1 - p);
          ctx.fillStyle = '#ffffff';
          ctx.beginPath(); ctx.arc(cx, cy, u * 0.014, 0, Math.PI * 2); ctx.fill();
        });
        ctx.globalAlpha = 1; ctx.shadowBlur = 0;
        sparkles(16, '#fff9c4');
      } else if (effectId === 'ano-novo-confete-dourado') {
        frame('#8a5a00', '#ffe082', 'rgba(255,200,0,.95)', 0.038);
        // serpentinas douradas ondulando
        ctx.lineCap = 'round';
        for (let i = 0; i < 6; i++) {
          ctx.strokeStyle = i % 2 ? '#d4af37' : '#fff3b0';
          ctx.globalAlpha = 0.85; ctx.lineWidth = Math.max(2, u * 0.01);
          ctx.shadowColor = 'rgba(255,200,0,.8)'; ctx.shadowBlur = u * 0.016;
          ctx.beginPath();
          const x0 = w * (0.08 + i * 0.17);
          for (let k = 0; k <= 24; k++) {
            const yy = (k / 24) * h * 0.62;
            const xx = x0 + Math.sin(k * 0.85 + t * 2 + i * 1.7) * u * 0.035;
            if (k === 0) ctx.moveTo(xx, yy); else ctx.lineTo(xx, yy);
          }
          ctx.stroke();
        }
        ctx.globalAlpha = 1; ctx.shadowBlur = 0;
        goldConfetti(85); sparkles(14, '#ffe082');
      } else if (effectId === 'ano-novo-champanhe') {
        frame('#8a5a00', '#fff3b0', 'rgba(255,215,0,.9)', 0.034);
        goldConfetti(34);
        const glass = (cx, baseY, s, tilt) => {
          ctx.save(); ctx.translate(cx, baseY); ctx.rotate(tilt);
          // taca desenhada: bojo, haste e pe
          const g = ctx.createLinearGradient(0, -s * 1.5, 0, -s * 0.55);
          g.addColorStop(0, 'rgba(255,248,225,.95)');
          g.addColorStop(0.45, 'rgba(255,213,79,.9)');
          g.addColorStop(1, 'rgba(255,160,0,.92)');
          ctx.fillStyle = g; ctx.strokeStyle = 'rgba(255,255,255,.95)';
          ctx.lineWidth = Math.max(1.6, u * 0.007);
          ctx.shadowColor = 'rgba(255,200,0,.75)'; ctx.shadowBlur = u * 0.025;
          ctx.beginPath();
          ctx.moveTo(-s * 0.34, -s * 1.5);
          ctx.quadraticCurveTo(-s * 0.3, -s * 0.72, 0, -s * 0.62);
          ctx.quadraticCurveTo(s * 0.3, -s * 0.72, s * 0.34, -s * 1.5);
          ctx.closePath(); ctx.fill(); ctx.stroke(); ctx.shadowBlur = 0;
          ctx.fillStyle = 'rgba(255,255,255,.96)';
          ctx.beginPath();
          ctx.ellipse(0, -s * 1.5, s * 0.34, s * 0.07, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
          ctx.strokeStyle = 'rgba(255,255,255,.95)'; ctx.lineWidth = Math.max(2, s * 0.055);
          ctx.beginPath(); ctx.moveTo(0, -s * 0.62); ctx.lineTo(0, -s * 0.1); ctx.stroke();
          ctx.lineWidth = Math.max(2, s * 0.07);
          ctx.beginPath(); ctx.moveTo(-s * 0.3, 0); ctx.lineTo(s * 0.3, 0); ctx.stroke();
          // bolhas subindo no bojo e saindo da taca
          for (let i = 0; i < 12; i++) {
            const p = (rnd() + phase * (0.35 + rnd() * 0.4)) % 1;
            ctx.globalAlpha = 0.45 + rnd() * 0.5; ctx.fillStyle = '#ffffff';
            ctx.beginPath();
            ctx.arc((rnd() - 0.5) * s * 0.42, -s * (0.72 + p * 1.05),
              s * (0.018 + rnd() * 0.03), 0, Math.PI * 2);
            ctx.fill();
          }
          ctx.globalAlpha = 1;
          ctx.restore();
        };
        const bob = Math.sin(t * 2) * u * 0.008;
        glass(w * 0.16, h - u * 0.055 + bob, u * 0.34, 0.14);
        glass(w * 0.84, h - u * 0.055 - bob, u * 0.34, -0.14);
        drawSparkle(ctx, w / 2, h * 0.82 + Math.sin(t * 3) * u * 0.01, u * 0.05, '#ffe082', 0.95);
        sparkles(14, '#fff3b0');
      }
    } else if (effectId.startsWith('premium-')) {
      // Efeitos PREMIUM (desenho original animado, wilton 2026-12-10).
      const frame = (c1, c2, glow, lw = 0.038) => {
        const g = ctx.createLinearGradient(0, 0, w, h);
        g.addColorStop(0, c1); g.addColorStop(0.5, c2); g.addColorStop(1, c1);
        ctx.strokeStyle = g; ctx.lineWidth = u * lw;
        ctx.shadowColor = glow; ctx.shadowBlur = u * 0.04;
        roundRectPath(ctx, u * 0.03, u * 0.03, w - u * 0.06, h - u * 0.06, u * 0.05);
        ctx.stroke(); ctx.shadowBlur = 0;
      };
      const sparkles = (n, color) => {
        for (let i = 0; i < n; i++) {
          drawSparkle(ctx, rnd() * w, rnd() * h,
            u * (0.014 + rnd() * 0.032) * (1 + Math.sin(t * 2 + i * 2.1) * 0.3),
            color, 0.65 + rnd() * 0.35);
        }
      };
      const gem = (x, y, s, c1, c2) => {
        const g = ctx.createLinearGradient(x, y - s, x, y + s);
        g.addColorStop(0, c2); g.addColorStop(1, c1);
        ctx.fillStyle = g; ctx.strokeStyle = 'rgba(255,255,255,.9)';
        ctx.lineWidth = Math.max(1.2, u * 0.005);
        ctx.beginPath();
        ctx.moveTo(x - s, y - s * 0.35); ctx.lineTo(x - s * 0.45, y - s * 0.85);
        ctx.lineTo(x + s * 0.45, y - s * 0.85); ctx.lineTo(x + s, y - s * 0.35);
        ctx.lineTo(x, y + s); ctx.closePath(); ctx.fill(); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(x - s, y - s * 0.35); ctx.lineTo(x + s, y - s * 0.35);
        ctx.moveTo(x, y + s); ctx.lineTo(x - s * 0.45, y - s * 0.85);
        ctx.moveTo(x, y + s); ctx.lineTo(x + s * 0.45, y - s * 0.85); ctx.stroke();
      };
      const crown = (cx, cy, s) => {
        const g = ctx.createLinearGradient(cx, cy - s, cx, cy + s);
        g.addColorStop(0, '#fff3b0'); g.addColorStop(0.55, '#ffd700'); g.addColorStop(1, '#b8860b');
        ctx.fillStyle = g; ctx.strokeStyle = '#7a4d00';
        ctx.lineWidth = Math.max(1.5, u * 0.007);
        ctx.shadowColor = 'rgba(255,200,0,.9)'; ctx.shadowBlur = u * 0.035;
        ctx.beginPath();
        ctx.moveTo(cx - s, cy + s * 0.6); ctx.lineTo(cx - s * 1.08, cy - s * 0.55);
        ctx.lineTo(cx - s * 0.42, cy + s * 0.02); ctx.lineTo(cx, cy - s * 0.92);
        ctx.lineTo(cx + s * 0.42, cy + s * 0.02); ctx.lineTo(cx + s * 1.08, cy - s * 0.55);
        ctx.lineTo(cx + s, cy + s * 0.6); ctx.closePath(); ctx.fill(); ctx.stroke();
        ctx.shadowBlur = 0;
        ctx.fillRect(cx - s, cy + s * 0.6, s * 2, s * 0.3);
        ctx.strokeRect(cx - s, cy + s * 0.6, s * 2, s * 0.3);
        const gems = ['#e91e63', '#00b0ff', '#00c853'];
        gems.forEach((c, i) => {
          ctx.fillStyle = c; ctx.beginPath();
          ctx.arc(cx + (i - 1) * s * 0.55, cy + s * 0.75, s * 0.13, 0, Math.PI * 2); ctx.fill();
        });
        [-1.08, 0, 1.08].forEach((k, i) => {
          ctx.fillStyle = '#fff8e1'; ctx.beginPath();
          ctx.arc(cx + k * s, cy - s * (i === 1 ? 0.98 : 0.62), s * 0.13, 0, Math.PI * 2); ctx.fill();
        });
      };
      if (effectId === 'premium-ouro-luxo') {
        frame('#8a5a00', '#ffe082', 'rgba(255,200,0,.95)', 0.045);
        frame('#fff3b0', '#d4af37', 'rgba(255,215,0,.6)', 0.012);
        for (let i = 0; i < 9; i++) { // moedas de ouro embaixo
          const x = w * (0.08 + i * 0.105), y = h - u * 0.07 + Math.sin(t * 2 + i * 1.5) * u * 0.008;
          const r = u * (0.032 + (i % 3) * 0.008);
          const g = ctx.createRadialGradient(x - r * 0.35, y - r * 0.35, r * 0.15, x, y, r);
          g.addColorStop(0, '#fff8e1'); g.addColorStop(0.6, '#ffd700'); g.addColorStop(1, '#b8860b');
          ctx.fillStyle = g; ctx.strokeStyle = '#8a5a00'; ctx.lineWidth = Math.max(1.2, u * 0.005);
          ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
          ctx.fillStyle = '#8a5a00'; ctx.font = `bold ${r * 1.05}px sans-serif`;
          ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText('★', x, y + r * 0.05);
        }
        sparkles(18, '#ffe082');
      } else if (effectId === 'premium-diamante-azul') {
        frame('#0288d1', '#e1f5fe', 'rgba(120,220,255,.95)', 0.042);
        [[0.09, 0.09], [0.91, 0.09], [0.09, 0.91], [0.91, 0.91]].forEach(([fx, fy], i) => {
          gem(w * fx, h * fy + Math.sin(t * 2 + i * 1.8) * u * 0.008, u * 0.055, '#0288d1', '#b3e5fc');
        });
        ctx.save();
        ctx.translate(face.cx, face.cy - face.h * 0.62);
        ctx.rotate(face.angle);
        gem(0, 0, face.w * 0.14, '#0277bd', '#e1f5fe');
        ctx.restore();
        sparkles(20, '#e1f5fe');
      } else if (effectId === 'premium-fogo-realista') {
        const vig = ctx.createRadialGradient(w / 2, h * 0.42, u * 0.25, w / 2, h * 0.6, Math.max(w, h) * 0.78);
        vig.addColorStop(0, 'rgba(255,90,0,0)'); vig.addColorStop(1, 'rgba(120,10,0,.55)');
        ctx.fillStyle = vig; ctx.fillRect(0, 0, w, h);
        const n = Math.max(12, Math.round(w / (u * 0.055)));
        for (let i = 0; i <= n; i++) { // parede de chamas em camadas
          const x = (w / n) * i;
          drawFlame(ctx, x + (rnd() - 0.5) * u * 0.03, h + u * 0.02,
            u * (0.3 + rnd() * 0.22) * (1 + Math.sin(t * 3.4 + i * 1.2) * 0.13), Math.sin(t * 2 + i) * 0.45);
          drawFlame(ctx, x + u * 0.025, h + u * 0.015,
            u * (0.18 + rnd() * 0.14) * (1 + Math.cos(t * 4 + i * 1.7) * 0.12), Math.cos(t * 2.4 + i) * 0.4);
        }
        for (let i = 0; i < 34; i++) { // brasas subindo
          const y = (((rnd() - phase * (0.25 + rnd() * 0.4)) % 1) + 1) % 1;
          ctx.globalAlpha = 0.45 + rnd() * 0.55;
          ctx.fillStyle = i % 3 ? '#ffb300' : '#ff5722';
          ctx.shadowColor = 'rgba(255,140,0,.95)'; ctx.shadowBlur = u * 0.02;
          ctx.beginPath();
          ctx.arc(rnd() * w + Math.sin(t * 2 + i * 2.3) * u * 0.02, y * h,
            u * (0.004 + rnd() * 0.009), 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.globalAlpha = 1; ctx.shadowBlur = 0;
      } else if (effectId === 'premium-galaxia') {
        // Galáxia+ refeito (leão, 2026-12-23): saiu a lua cinza
        // chapada e a bola roxa com anel amarelo — lua e Saturno
        // reais igual à amostra aprovada, brilhos finos.
        drawGalaxyReal(ctx, w, h, u, t, rnd, 'premium');
      } else if (effectId === 'premium-galaxia-real') {
        drawGalaxyReal(ctx, w, h, u, t, rnd);
      } else if (effectId === 'premium-dragao') {
        // Dragão de lava realista (amostra aprovada 2026-12-14):
        // arte detalhada ancorada no rosto — chifres grandes, escamas
        // nas laterais e armadura descendo, centro livre pro rosto.
        const vig = ctx.createRadialGradient(face.cx, face.cy, face.w * 0.4, face.cx, face.cy, Math.max(w, h) * 0.78);
        vig.addColorStop(0, 'rgba(255,90,0,0)'); vig.addColorStop(1, 'rgba(60,8,0,.5)');
        ctx.fillStyle = vig; ctx.fillRect(0, 0, w, h);
        const img = dragonEffectImg || (loadDragonEffect(), null);
        if (drawRealFace(ctx, w, h, 'dragao', face)) {
          // cabeca do dragao de verdade (rostos de verdade)
        } else if (img && img.naturalWidth) {
          // Cara de dragão COLADA no rosto (wilton, 2026-12-20):
          // antes a arte inteira ia a 1,92x a largura do rosto e
          // ~3x a altura (armadura gigante descendo), despropor-
          // cional e "andando" pela tela. Agora usa só a parte da
          // cara (chifres + escamas laterais, recorte de 85% da
          // arte — fora a ponta da armadura e o excesso lateral)
          // a 1,7x a largura do rosto: o oval vazio (medido na
          // arte: centro 390,745 de 900x1432) encaixa na cara
          // como máscara, sem cobrir olhos/boca. Teto pela
          // largura da tela pro fallback também não estourar.
          const cropW = img.naturalWidth * 0.85;
          const cropH = img.naturalHeight * 0.85;
          const ow = Math.min(face.w * 1.6, w * 0.94);
          const oh = ow * (cropH / cropW);
          const ovalCx = (img.naturalWidth * 0.433) / cropW;
          const ovalCy = (img.naturalHeight * 0.52) / cropH;
          ctx.save();
          ctx.translate(face.cx, face.cy);
          ctx.rotate(face.angle || 0);
          ctx.shadowColor = 'rgba(255,80,0,.55)';
          ctx.shadowBlur = u * 0.035;
          ctx.drawImage(img,
            0, 0, cropW, cropH,
            -ow * ovalCx, -oh * ovalCy, ow, oh);
          ctx.restore();
        }
        // Barreira de fogo (wilton, 2026-12-22): live toda pegando
        // fogo — laterais e chao subindo, brasas e chama nos
        // chifres, igual a amostra aprovada.
        drawDragonFire(ctx, w, h, u, face, t, phase, rnd);
      } else if (effectId === 'premium-mascara') {
        // Máscara igual à amostra (wilton, 2026-12-23): clima
        // preto e branco urbano + arte realista colada no rosto.
        const vig = ctx.createRadialGradient(face.cx, face.cy, face.w * 0.4, face.cx, face.cy, Math.max(w, h) * 0.8);
        vig.addColorStop(0, 'rgba(0,0,0,0)'); vig.addColorStop(1, 'rgba(0,0,0,.55)');
        ctx.fillStyle = vig; ctx.fillRect(0, 0, w, h);
        drawRealFace(ctx, w, h, 'mascara', face);
      } else if (effectId === 'premium-coroa-ouro') {
        frame('#8a5a00', '#ffe082', 'rgba(255,200,0,.85)', 0.02);
        ctx.save(); ctx.translate(face.cx, face.cy - face.h * 0.54); ctx.rotate(face.angle);
        crown(0, 0, face.w * 0.27);
        ctx.restore();
        sparkles(20, '#ffe082');
      } else if (effectId === 'premium-neon-cyber') {
        const vig = ctx.createRadialGradient(w / 2, h / 2, u * 0.28, w / 2, h / 2, Math.max(w, h) * 0.76);
        vig.addColorStop(0, 'rgba(0,10,40,0)'); vig.addColorStop(1, 'rgba(10,0,50,.62)');
        ctx.fillStyle = vig; ctx.fillRect(0, 0, w, h);
        frame('#00e5ff', '#ff2ec4', 'rgba(0,229,255,.95)', 0.026);
        ctx.strokeStyle = 'rgba(255,46,196,.9)'; ctx.lineWidth = u * 0.011;
        ctx.shadowColor = 'rgba(255,46,196,.95)'; ctx.shadowBlur = u * 0.03;
        roundRectPath(ctx, u * 0.062, u * 0.062, w - u * 0.124, h - u * 0.124, u * 0.04);
        ctx.stroke(); ctx.shadowBlur = 0;
        // grade cyber embaixo + circuitos nos cantos
        ctx.strokeStyle = 'rgba(0,229,255,.55)'; ctx.lineWidth = Math.max(1.2, u * 0.005);
        for (let i = 0; i <= 8; i++) {
          ctx.beginPath(); ctx.moveTo(w * (0.5 + (i - 4) * 0.16), h);
          ctx.lineTo(w * (0.5 + (i - 4) * 0.055), h * 0.8); ctx.stroke();
        }
        for (let i = 0; i < 4; i++) {
          const y = h * (0.84 + i * 0.045);
          ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke();
        }
        [[0.09, 0.09, 1, 1], [0.91, 0.09, -1, 1], [0.09, 0.72, 1, -1], [0.91, 0.72, -1, -1]].forEach(([fx, fy, sx, sy]) => {
          ctx.strokeStyle = '#00e5ff'; ctx.lineWidth = u * 0.012;
          ctx.beginPath();
          ctx.moveTo(w * fx, h * fy);
          ctx.lineTo(w * fx + sx * u * 0.09, h * fy);
          ctx.lineTo(w * fx + sx * u * 0.13, h * fy + sy * u * 0.04);
          ctx.stroke();
          ctx.fillStyle = '#ff2ec4';
          ctx.beginPath(); ctx.arc(w * fx + sx * u * 0.13, h * fy + sy * u * 0.04, u * 0.014, 0, Math.PI * 2); ctx.fill();
        });
        sparkles(12, '#80f7ff');
      } else if (effectId === 'premium-cristal-gelo') {
        frame('#4fc3f7', '#e1f5fe', 'rgba(160,220,255,.95)', 0.03);
        const crystal = (x, y, s, rot, alpha) => {
          ctx.save(); ctx.translate(x, y); ctx.rotate(rot); ctx.globalAlpha = alpha;
          const g = ctx.createLinearGradient(0, -s, 0, s);
          g.addColorStop(0, '#ffffff'); g.addColorStop(0.55, '#b3e5fc'); g.addColorStop(1, '#4fc3f7');
          ctx.fillStyle = g; ctx.strokeStyle = 'rgba(255,255,255,.95)';
          ctx.lineWidth = Math.max(1.2, u * 0.005);
          ctx.beginPath();
          ctx.moveTo(0, -s); ctx.lineTo(s * 0.34, -s * 0.25); ctx.lineTo(s * 0.24, s);
          ctx.lineTo(-s * 0.24, s); ctx.lineTo(-s * 0.34, -s * 0.25);
          ctx.closePath(); ctx.fill(); ctx.stroke();
          ctx.beginPath(); ctx.moveTo(0, -s); ctx.lineTo(0, s);
          ctx.moveTo(-s * 0.34, -s * 0.25); ctx.lineTo(s * 0.34, -s * 0.25); ctx.stroke();
          ctx.restore();
        };
        crystal(w * 0.08, h * 0.93, u * 0.16, -0.25, 0.96);
        crystal(w * 0.17, h * 0.96, u * 0.11, 0.18, 0.9);
        crystal(w * 0.92, h * 0.93, u * 0.16, 0.25, 0.96);
        crystal(w * 0.83, h * 0.96, u * 0.11, -0.18, 0.9);
        crystal(w * 0.07, h * 0.1, u * 0.09, 2.8, 0.85);
        crystal(w * 0.93, h * 0.1, u * 0.09, -2.8, 0.85);
        for (let i = 0; i < 36; i++) { // neve caindo
          const y = ((rnd() + phase * (0.12 + rnd() * 0.22)) % 1) * h;
          ctx.globalAlpha = 0.5 + rnd() * 0.5; ctx.fillStyle = '#ffffff';
          ctx.beginPath();
          ctx.arc(rnd() * w + Math.sin(t * 1.7 + i * 2.2) * u * 0.018, y,
            u * (0.004 + rnd() * 0.009), 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.globalAlpha = 1;
        sparkles(14, '#e1f5fe');
      } else if (effectId === 'premium-brasil-luxo') {
        frame('#00c853', '#ffea00', 'rgba(255,234,0,.95)', 0.042);
        ctx.strokeStyle = '#2979ff'; ctx.lineWidth = u * 0.011;
        roundRectPath(ctx, u * 0.066, u * 0.066, w - u * 0.132, h - u * 0.132, u * 0.04);
        ctx.stroke();
        // losango + circulo azul estrelado no topo (cores do Brasil, desenho nosso)
        const cx = face.cx, cy = face.cy - face.h * 0.58, s = face.w * 0.2;
        ctx.save(); ctx.translate(cx, cy); ctx.rotate(face.angle); ctx.translate(-cx, -cy);
        ctx.fillStyle = '#ffea00'; ctx.strokeStyle = '#c8a900';
        ctx.lineWidth = Math.max(1.4, u * 0.006);
        ctx.shadowColor = 'rgba(255,234,0,.9)'; ctx.shadowBlur = u * 0.03;
        ctx.beginPath();
        ctx.moveTo(cx, cy - s * 0.72); ctx.lineTo(cx + s * 1.25, cy);
        ctx.lineTo(cx, cy + s * 0.72); ctx.lineTo(cx - s * 1.25, cy);
        ctx.closePath(); ctx.fill(); ctx.stroke(); ctx.shadowBlur = 0;
        ctx.fillStyle = '#1a3fae';
        ctx.beginPath(); ctx.arc(cx, cy, s * 0.52, 0, Math.PI * 2); ctx.fill();
        for (let i = 0; i < 9; i++) {
          drawStar5(ctx, cx + (rnd() - 0.5) * s * 0.75, cy + (rnd() - 0.5) * s * 0.75,
            s * 0.07, '#ffffff', 0.95, rnd() * 3);
        }
        ctx.strokeStyle = 'rgba(255,255,255,.92)'; ctx.lineWidth = s * 0.09;
        ctx.beginPath(); ctx.arc(cx, cy + s * 0.28, s * 0.62, Math.PI * 1.15, Math.PI * 1.72); ctx.stroke();
        ctx.restore();
        const colors = ['#00c853', '#ffea00', '#2979ff', '#ffffff'];
        for (let i = 0; i < 30; i++) { // confete verde e amarelo caindo
          const y = ((rnd() + phase * (0.14 + rnd() * 0.24)) % 1) * h;
          ctx.save();
          ctx.translate(rnd() * w + Math.sin(t * 2 + i * 2.1) * u * 0.02, y);
          ctx.rotate(rnd() * Math.PI + t * (0.6 + rnd()));
          ctx.globalAlpha = 0.8; ctx.fillStyle = colors[i % colors.length];
          ctx.fillRect(-u * 0.016, -u * 0.006, u * 0.032, u * 0.012);
          ctx.restore();
        }
        ctx.globalAlpha = 1;
        sparkles(12, '#fff9c4');
      }
    } else if (effectId === 'desenho-animado' || effectId === 'quadrinhos'
        || effectId === 'aquarela' || effectId === 'lapis' || effectId === 'pixel'
        || effectId === 'tinta' || effectId === 'neon-desenho') {
      // Efeitos de DESENHO da videochamada (grátis, wilton 2026-12-10):
      // a base (filtro) dá o clima e a camada desenha por cima.
      if (effectId === 'desenho-animado') {
        ctx.strokeStyle = '#111'; ctx.lineWidth = u * 0.03; ctx.lineJoin = 'round';
        roundRectPath(ctx, u * 0.035, u * 0.035, w - u * 0.07, h - u * 0.07, u * 0.06); ctx.stroke();
        ctx.strokeStyle = '#ffd60a'; ctx.lineWidth = u * 0.012;
        roundRectPath(ctx, u * 0.07, u * 0.07, w - u * 0.14, h - u * 0.14, u * 0.045); ctx.stroke();
        for (let i = 0; i < 10; i++) {
          drawStar5(ctx, rnd() * w, rnd() * h * 0.6,
            u * (0.025 + rnd() * 0.04) * (1 + Math.sin(t * 2 + i * 2) * 0.2),
            ['#ffd60a', '#ff5c8a', '#29b6f6'][i % 3], 0.95, rnd() + t * 0.1);
        }
      } else if (effectId === 'quadrinhos') {
        // Pontinhos de retícula (halftone) nos cantos + balão POW!
        ctx.fillStyle = 'rgba(255,214,10,.85)';
        const step = u * 0.055;
        for (let x = step; x < w; x += step) {
          for (let y = step; y < h * 0.34; y += step) {
            const r = u * 0.016 * (1 - y / (h * 0.4));
            if (r <= 0) continue;
            ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
          }
        }
        const bx = w * 0.8, by = h * 0.16 + Math.sin(t * 2) * u * 0.01, bs = u * 0.17;
        ctx.fillStyle = '#ffd60a'; ctx.strokeStyle = '#111'; ctx.lineWidth = u * 0.012;
        ctx.beginPath();
        for (let i = 0; i < 16; i++) {
          const a = (i * Math.PI) / 8, r = bs * (i % 2 ? 0.62 : 1);
          const px = bx + Math.cos(a) * r, py = by + Math.sin(a) * r * 0.78;
          if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
        }
        ctx.closePath(); ctx.fill(); ctx.stroke();
        ctx.fillStyle = '#d32f2f'; ctx.textAlign = 'center';
        ctx.font = `900 ${Math.max(14, u * 0.075)}px sans-serif`;
        ctx.fillText('POW!', bx, by + u * 0.028);
      } else if (effectId === 'aquarela') {
        const washes = ['rgba(255,138,171,.34)', 'rgba(129,212,250,.34)',
          'rgba(255,213,79,.3)', 'rgba(167,255,235,.3)', 'rgba(206,147,216,.3)'];
        for (let i = 0; i < 14; i++) {
          const edge = rnd();
          const x = edge < 0.5 ? rnd() * w : (rnd() < 0.5 ? rnd() * w * 0.22 : w - rnd() * w * 0.22);
          const y = edge < 0.5 ? (rnd() < 0.5 ? rnd() * h * 0.25 : h - rnd() * h * 0.25) : rnd() * h;
          const r = u * (0.09 + rnd() * 0.17);
          const g = ctx.createRadialGradient(x, y, r * 0.1, x, y, r);
          g.addColorStop(0, washes[i % washes.length]);
          g.addColorStop(1, 'rgba(255,255,255,0)');
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.ellipse(x + Math.sin(t + i * 2.2) * u * 0.012, y, r, r * 0.72, rnd(), 0, Math.PI * 2);
          ctx.fill();
        }
      } else if (effectId === 'lapis') {
        // Hachuras de lápis nas bordas + moldura rabiscada.
        ctx.strokeStyle = 'rgba(40,40,40,.55)'; ctx.lineCap = 'round';
        for (let i = 0; i < 90; i++) {
          const side = i % 4;
          const along = rnd();
          const x = side === 0 ? along * w : side === 1 ? along * w : side === 2 ? rnd() * w * 0.14 : w - rnd() * w * 0.14;
          const y = side === 0 ? rnd() * h * 0.14 : side === 1 ? h - rnd() * h * 0.14 : along * h;
          const len = u * (0.03 + rnd() * 0.05), a = -0.7 + rnd() * 0.3;
          ctx.lineWidth = Math.max(1, u * 0.004);
          ctx.beginPath(); ctx.moveTo(x, y);
          ctx.lineTo(x + Math.cos(a) * len, y + Math.sin(a) * len); ctx.stroke();
        }
        ctx.strokeStyle = 'rgba(30,30,30,.8)'; ctx.lineWidth = u * 0.014;
        for (let k = 0; k < 2; k++) {
          const o = u * (0.03 + k * 0.018);
          ctx.beginPath();
          ctx.moveTo(o, o + Math.sin(t + k) * u * 0.004);
          ctx.lineTo(w - o, o); ctx.lineTo(w - o, h - o); ctx.lineTo(o, h - o);
          ctx.closePath(); ctx.stroke();
        }
      } else if (effectId === 'pixel') {
        // Blocos pixel nas bordas, piscando de leve (arcade nosso).
        const colors = ['#00e676', '#00b0ff', '#ffea00', '#ff4081', '#7c4dff', '#ff9100'];
        const cell = u * 0.055;
        for (let x = 0; x < w; x += cell) {
          for (const y of [0, h - cell]) {
            if (rnd() < 0.35) continue;
            ctx.globalAlpha = 0.55 + Math.abs(Math.sin(t * 2 + x * 0.05)) * 0.45;
            ctx.fillStyle = colors[Math.floor(rnd() * colors.length)];
            ctx.fillRect(x + 1, y + 1, cell - 2, cell - 2);
          }
        }
        for (let y = cell; y < h - cell; y += cell) {
          for (const x of [0, w - cell]) {
            if (rnd() < 0.35) continue;
            ctx.globalAlpha = 0.55 + Math.abs(Math.cos(t * 2 + y * 0.05)) * 0.45;
            ctx.fillStyle = colors[Math.floor(rnd() * colors.length)];
            ctx.fillRect(x + 1, y + 1, cell - 2, cell - 2);
          }
        }
        ctx.globalAlpha = 1;
      } else if (effectId === 'tinta') {
        // Respingos e pinceladas de tinta nas bordas.
        const inks = ['#263238', '#6a1b9a', '#ad1457', '#00695c', '#283593'];
        for (let i = 0; i < 22; i++) {
          const edge = rnd();
          const x = edge < 0.5 ? rnd() * w : (rnd() < 0.5 ? rnd() * w * 0.16 : w - rnd() * w * 0.16);
          const y = edge < 0.5 ? (rnd() < 0.5 ? rnd() * h * 0.18 : h - rnd() * h * 0.18) : rnd() * h;
          ctx.fillStyle = inks[i % inks.length];
          ctx.globalAlpha = 0.75 + rnd() * 0.25;
          ctx.beginPath();
          ctx.arc(x, y, u * (0.012 + rnd() * 0.035), 0, Math.PI * 2); ctx.fill();
          for (let k = 0; k < 5; k++) {
            ctx.beginPath();
            ctx.arc(x + (rnd() - 0.5) * u * 0.14, y + (rnd() - 0.5) * u * 0.14,
              u * (0.004 + rnd() * 0.012), 0, Math.PI * 2); ctx.fill();
          }
        }
        ctx.globalAlpha = 1;
        ctx.strokeStyle = 'rgba(38,50,56,.85)'; ctx.lineCap = 'round';
        ctx.lineWidth = u * 0.02;
        ctx.beginPath();
        ctx.moveTo(w * 0.06, h * 0.94);
        ctx.bezierCurveTo(w * 0.35, h * (0.9 + Math.sin(t) * 0.012),
          w * 0.65, h * 0.97, w * 0.94, h * 0.92);
        ctx.stroke();
      } else { // neon-desenho: contorno neon + rabiscos brilhando
        const vig = ctx.createRadialGradient(w / 2, h / 2, u * 0.3, w / 2, h / 2, Math.max(w, h) * 0.74);
        vig.addColorStop(0, 'rgba(0,0,30,0)'); vig.addColorStop(1, 'rgba(4,0,36,.55)');
        ctx.fillStyle = vig; ctx.fillRect(0, 0, w, h);
        ctx.lineWidth = u * 0.013; ctx.lineCap = 'round';
        const glow = (color, fn) => {
          ctx.strokeStyle = color; ctx.shadowColor = color; ctx.shadowBlur = u * 0.03;
          ctx.beginPath(); fn(); ctx.stroke(); ctx.shadowBlur = 0;
        };
        glow('#00e5ff', () => roundRectPath(ctx, u * 0.035, u * 0.035, w - u * 0.07, h - u * 0.07, u * 0.05));
        glow('#ff2ec4', () => { // coração rabiscado no canto
          const x = w * 0.87, y = h * 0.1 + Math.sin(t * 2) * u * 0.008, s = u * 0.09;
          ctx.moveTo(x, y + s * 0.4);
          ctx.bezierCurveTo(x, y, x - s * 0.7, y - s * 0.1, x - s * 0.7, y + s * 0.35);
          ctx.bezierCurveTo(x - s * 0.7, y + s * 0.8, x - s * 0.25, y + s, x, y + s * 1.25);
          ctx.bezierCurveTo(x + s * 0.25, y + s, x + s * 0.7, y + s * 0.8, x + s * 0.7, y + s * 0.35);
          ctx.bezierCurveTo(x + s * 0.7, y - s * 0.1, x, y, x, y + s * 0.4);
        });
        glow('#76ff03', () => { // estrela rabiscada
          const x = w * 0.13, y = h * 0.12, s = u * 0.075;
          for (let i = 0; i <= 10; i++) {
            const r = i % 2 ? s * 0.45 : s, a = -Math.PI / 2 + (i * Math.PI) / 5 + Math.sin(t) * 0.08;
            const px = x + Math.cos(a) * r, py = y + Math.sin(a) * r;
            if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
          }
        });
        glow('#ffd600', () => { // raio rabiscado embaixo
          const x = w * 0.88, y = h * 0.86, s = u * 0.08;
          ctx.moveTo(x + s * 0.2, y - s); ctx.lineTo(x - s * 0.45, y + s * 0.1);
          ctx.lineTo(x - s * 0.02, y + s * 0.1); ctx.lineTo(x - s * 0.25, y + s);
          ctx.lineTo(x + s * 0.5, y - s * 0.2); ctx.lineTo(x + s * 0.05, y - s * 0.2);
          ctx.closePath();
        });
      }
    } else if (effectId.startsWith('animal-')) {
      drawAnimalEffect(ctx, w, h, effectId.slice(7), u, t, rnd, face);
    } else if (effectId.startsWith('rosto-')) {
      drawFaceFolderEffect(ctx, w, h, effectId, u, t, rnd, face);
    }
    // 'pb' e 'none' não têm camada: só a base (ou nada).
  } finally {
    ctx.restore();
  }
}

// Efeitos de ANIMAL da videochamada 🐾 (wilton, 2026-12-10; rosto
// grudado em 2026-12-11): orelhas nas laterais da cabeça, focinho
// na boca e detalhe de cada bicho, tudo proporcional ao rosto
// detectado e acompanhando o movimento/inclinação. Sem rosto
// detectado, face é o fallback central e o desenho é o de sempre.
function drawAnimalEffect(ctx, w, h, kind, _u, t, rnd, face) {
  if (drawRealFace(ctx, w, h, kind, face)) return;
  // Proporcao REAL do rosto (Efeitos Inteligentes, 2026-12-22):
  // antes a unidade era face.w/0.62 (1,6x o rosto) e a orelha do
  // cachorro saia com 60% da altura da cara, oval gigante ao lado
  // da cabeca (print do wilton). Agora tudo nasce de fw/fh: orelha
  // no topo/lateral da cabeca em tamanho crivel, focinho sobre
  // nariz+boca (ancorado nos pontos do detector quando existem).
  const fw = face.w, fh = face.h, cx = face.cx, cy = face.cy;
  const u = fw; // unidade = largura do rosto
  const lm = face.landmarks || null;
  const eyeY = lm && lm.eyeL && lm.eyeR ? (lm.eyeL.y + lm.eyeR.y) / 2 : cy - fh * 0.08;
  const topY = Math.min(cy - fh * 0.5, eyeY - fh * 0.34);
  ctx.save();
  ctx.translate(cx, cy); ctx.rotate(face.angle || 0); ctx.translate(-cx, -cy);
  const ear = (x, y, rx, ry, color, inner, angle = 0) => {
    ctx.fillStyle = color;
    ctx.beginPath(); ctx.ellipse(x, y, rx, ry, angle, 0, Math.PI * 2); ctx.fill();
    if (inner) {
      ctx.fillStyle = inner;
      ctx.beginPath(); ctx.ellipse(x, y + ry * 0.14, rx * 0.52, ry * 0.55, angle, 0, Math.PI * 2); ctx.fill();
    }
  };
  const triEar = (x, y, s2, color, inner, flip) => {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(x - s2 * 0.55 * flip, y + s2 * 0.42);
    ctx.lineTo(x + s2 * 0.05 * flip, y - s2 * 0.78);
    ctx.lineTo(x + s2 * 0.62 * flip, y + s2 * 0.34);
    ctx.closePath(); ctx.fill();
    if (inner) {
      ctx.fillStyle = inner;
      ctx.beginPath();
      ctx.moveTo(x - s2 * 0.26 * flip, y + s2 * 0.28);
      ctx.lineTo(x + s2 * 0.05 * flip, y - s2 * 0.4);
      ctx.lineTo(x + s2 * 0.36 * flip, y + s2 * 0.22);
      ctx.closePath(); ctx.fill();
    }
  };
  const muzzle = (color, noseColor, noseW = 0.062) => {
    // Centro entre nariz e boca (pontos reais) ou proporcao fixa.
    let mx = cx, my = cy + fh * 0.27;
    if (lm && lm.nose && lm.mouth) {
      mx = (lm.nose.x + lm.mouth.x) / 2;
      my = lm.nose.y + (lm.mouth.y - lm.nose.y) * 0.62;
    } else if (lm && lm.mouth) { mx = lm.mouth.x; my = lm.mouth.y - fh * 0.03; }
    ctx.fillStyle = color;
    ctx.beginPath(); ctx.ellipse(mx, my, fw * 0.2, fh * 0.105, 0, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = noseColor;
    ctx.beginPath();
    ctx.ellipse(mx, my - fh * 0.045, fw * noseW, fh * 0.032, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(60,40,30,.75)';
    ctx.lineWidth = Math.max(1.4, fw * 0.008);
    ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(mx, my - fh * 0.012); ctx.lineTo(mx, my + fh * 0.035); ctx.stroke();
    ctx.beginPath(); ctx.arc(mx - fw * 0.04, my + fh * 0.028, fw * 0.04, 0.15, Math.PI * 0.85); ctx.stroke();
    ctx.beginPath(); ctx.arc(mx + fw * 0.04, my + fh * 0.028, fw * 0.04, Math.PI * 0.15, Math.PI * 0.85, true); ctx.stroke();
    return { mx, my };
  };
  const whiskers = (color = 'rgba(255,255,255,.92)') => {
    ctx.strokeStyle = color;
    ctx.lineWidth = Math.max(1.3, fw * 0.007);
    ctx.lineCap = 'round';
    const wy = lm && lm.mouth ? lm.mouth.y - fh * 0.04 : cy + fh * 0.22;
    for (const side of [-1, 1]) {
      for (let i = 0; i < 3; i++) {
        const y = wy + (i - 1) * fh * 0.04;
        ctx.beginPath();
        ctx.moveTo(cx + side * fw * 0.13, y);
        ctx.quadraticCurveTo(cx + side * fw * 0.32, y - fh * 0.02,
          cx + side * fw * 0.52, y + (i - 1) * fh * 0.045);
        ctx.stroke();
      }
    }
  };
  if (kind === 'cachorro') {
    // Orelhas caidas nas laterais da cabeca, tamanho crivel.
    ear(cx - fw * 0.47, topY + fh * 0.24, fw * 0.125, fh * 0.2, '#8d5a2b', '#c68b4e', 0.22);
    ear(cx + fw * 0.47, topY + fh * 0.24, fw * 0.125, fh * 0.2, '#8d5a2b', '#c68b4e', -0.22);
    const { mx, my } = muzzle('#f3e2c7', '#3e2723', 0.07);
    ctx.fillStyle = '#ff8fab'; // linguinha
    ctx.beginPath(); ctx.ellipse(mx, my + fh * 0.11, fw * 0.045, fh * 0.06, 0, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = 'rgba(194,24,91,.6)'; ctx.lineWidth = Math.max(1.1, fw * 0.005);
    ctx.beginPath(); ctx.moveTo(mx, my + fh * 0.06); ctx.lineTo(mx, my + fh * 0.155); ctx.stroke();
  } else if (kind === 'gato') {
    triEar(cx - fw * 0.36, topY + fh * 0.06, fw * 0.3, '#616161', '#f8bbd0', 1);
    triEar(cx + fw * 0.36, topY + fh * 0.06, fw * 0.3, '#616161', '#f8bbd0', -1);
    muzzle('rgba(255,255,255,.92)', '#ff5c8a', 0.042);
    whiskers();
  } else if (kind === 'coelho') {
    ear(cx - fw * 0.27, topY - fh * 0.16, fw * 0.085, fh * 0.27, '#f5f5f5', '#f8bbd0', -0.12);
    ear(cx + fw * 0.27, topY - fh * 0.16, fw * 0.085, fh * 0.27, '#f5f5f5', '#f8bbd0', 0.12);
    const { mx, my } = muzzle('rgba(255,255,255,.95)', '#ff8fab', 0.038);
    ctx.fillStyle = '#fff'; ctx.strokeStyle = 'rgba(120,120,120,.7)';
    ctx.lineWidth = Math.max(1.1, fw * 0.005);
    for (const dx of [-0.026, 0.026]) {
      ctx.beginPath(); ctx.rect(mx + fw * dx - fw * 0.023, my + fh * 0.055, fw * 0.046, fh * 0.065);
      ctx.fill(); ctx.stroke();
    }
    whiskers('rgba(220,220,220,.95)');
  } else if (kind === 'urso') {
    ear(cx - fw * 0.4, topY + fh * 0.05, fw * 0.14, fw * 0.14, '#6d4c41', '#d7a679');
    ear(cx + fw * 0.4, topY + fh * 0.05, fw * 0.14, fw * 0.14, '#6d4c41', '#d7a679');
    muzzle('#d7a679', '#3e2723', 0.075);
  } else if (kind === 'raposa') {
    triEar(cx - fw * 0.38, topY + fh * 0.05, fw * 0.34, '#e65100', '#fff3e0', 1);
    triEar(cx + fw * 0.38, topY + fh * 0.05, fw * 0.34, '#e65100', '#fff3e0', -1);
    muzzle('#fff3e0', '#263238', 0.055);
    ctx.fillStyle = 'rgba(230,81,0,.8)'; // bochechas laranja
    for (const side of [-1, 1]) {
      ctx.beginPath();
      ctx.ellipse(cx + side * fw * 0.4, cy + fh * 0.18, fw * 0.09, fh * 0.13, side * 0.45, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (kind === 'leao') {
    // Juba em volta da cabeca, sem engolir o rosto.
    for (let i = 0; i < 26; i++) {
      const a = Math.PI * (0.95 + (1.1 * i) / 25);
      const x = cx + Math.cos(a) * fw * 0.57;
      const y = cy + Math.sin(a) * fh * 0.55;
      ctx.fillStyle = i % 2 ? '#e65100' : '#fb8c00';
      ctx.beginPath();
      ctx.ellipse(x, y, fw * 0.105, fh * 0.13, a + Math.PI / 2, 0, Math.PI * 2);
      ctx.fill();
    }
    ear(cx - fw * 0.4, topY + fh * 0.08, fw * 0.1, fw * 0.1, '#f9a825', '#ffe082');
    ear(cx + fw * 0.4, topY + fh * 0.08, fw * 0.1, fw * 0.1, '#f9a825', '#ffe082');
    muzzle('#ffe0b2', '#6d4c41', 0.068);
  } else if (kind === 'sapo') {
    for (const side of [-1, 1]) { // olhinhos saltados no topo
      const x = cx + side * fw * 0.29, y = topY + fh * 0.04;
      ctx.fillStyle = '#43a047';
      ctx.beginPath(); ctx.arc(x, y, fw * 0.105, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#fff';
      ctx.beginPath(); ctx.arc(x, y - fh * 0.012, fw * 0.072, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#212121';
      ctx.beginPath(); ctx.arc(x + Math.sin(t * 1.5) * fw * 0.016, y - fh * 0.012, fw * 0.036, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#fff';
      ctx.beginPath(); ctx.arc(x - fw * 0.013, y - fh * 0.032, fw * 0.012, 0, Math.PI * 2); ctx.fill();
    }
    ctx.fillStyle = 'rgba(129,199,132,.85)'; // bochechas verdes
    for (const side of [-1, 1]) {
      ctx.beginPath();
      ctx.ellipse(cx + side * fw * 0.41, cy + fh * 0.2, fw * 0.09, fh * 0.06, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.strokeStyle = '#2e7d32'; ctx.lineWidth = Math.max(2.2, fw * 0.013); ctx.lineCap = 'round';
    const smileY = lm && lm.mouth ? lm.mouth.y - fh * 0.16 : cy + fh * 0.1;
    ctx.beginPath(); // sorrisao de sapo sobre a boca
    ctx.arc(cx, smileY, fw * 0.3, Math.PI * 0.18, Math.PI * 0.82);
    ctx.stroke();
  } else if (kind === 'panda') {
    ear(cx - fw * 0.41, topY + fh * 0.04, fw * 0.15, fw * 0.15, '#212121', '#424242');
    ear(cx + fw * 0.41, topY + fh * 0.04, fw * 0.15, fw * 0.15, '#212121', '#424242');
    ctx.fillStyle = 'rgba(33,33,33,.92)'; // manchinhas sobre os olhos
    for (const side of [-1, 1]) {
      const ex = lm ? (side < 0 ? (lm.eyeL || {}).x : (lm.eyeR || {}).x) : null;
      ctx.beginPath();
      ctx.ellipse(typeof ex === 'number' ? ex : cx + side * fw * 0.2,
        eyeY, fw * 0.125, fh * 0.105, side * -0.3, 0, Math.PI * 2);
      ctx.fill();
    }
    muzzle('rgba(255,255,255,.95)', '#212121', 0.06);
  }
  ctx.restore();
  for (let i = 0; i < 8; i++) {
    drawSparkle(ctx, rnd() * w, rnd() * h * 0.7,
      fw * (0.02 + rnd() * 0.035) * (1 + Math.sin(t * 2 + i * 2.1) * 0.3),
      '#ffffff', 0.8);
  }
}
// Pastas pagas de ROSTO 👼🎃 (wilton, 2026-12-11): anjo angelical
// (auréola + asas nas costas + brilho) e Halloween (só caveira;
// vampiro/bruxa/lobo/gato preto removidos em 2026-12-11),
// tudo desenho original nosso, grudado
// no rosto — posição, tamanho proporcional e inclinação acompanham
// a cabeça na videochamada, na câmera e na foto. Sem rosto
// detectado, face é o fallback central e o desenho segue elegante.
function drawFaceFolderEffect(ctx, w, h, effectId, u, t, rnd, face) {
  const fw = face.w, fh = face.h, cx = face.cx, cy = face.cy;
  const bob = 0; // firme no rosto, sem balançar solto
  const lm = face.landmarks || null;
  const eyeY = (lm && lm.eyeL && lm.eyeR
    ? (lm.eyeL.y + lm.eyeR.y) / 2 : cy - fh * 0.08) + bob;
  const eyeX = lm && lm.eyeL && lm.eyeR
    ? Math.abs(lm.eyeL.x - lm.eyeR.x) / 2 : fw * 0.2;
  const mouthY = (lm && lm.mouth ? lm.mouth.y : cy + fh * 0.28) + bob;
  const topY = cy - fh * 0.5 + bob;
  const isAngel = effectId.startsWith('rosto-anjo');
  const ANGEL_ART = { 'rosto-anjo': 'anjo-angelical', 'rosto-anjo-dourado': 'anjo-dourado', 'rosto-anjo-celeste': 'anjo-celeste' };
  const angelArtLoaded = isAngel && !!realFaceImgs[ANGEL_ART[effectId]];
  // Ambiente: anjo = luz suave SO no desenho de reserva; com a
  // arte real das asas, nenhum veu sobre o rosto (correcao
  // 2026-12-25: pessoa na frente, asas atras/laterais).
  if (isAngel && !angelArtLoaded) {
    const glow = ctx.createRadialGradient(cx, topY, u * 0.04, cx, topY, fw * 1.25);
    glow.addColorStop(0, effectId === 'rosto-anjo-dourado'
      ? 'rgba(255,213,79,.5)' : 'rgba(255,248,225,.48)');
    glow.addColorStop(1, 'rgba(255,248,225,0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, w, h);
  } else if (!isAngel) {
    // Ambiente de Halloween (vinheta/lua/morcegos) so na caveira:
    // anjo com arte real nao recebe veu nenhum sobre o rosto.
    const vig = ctx.createRadialGradient(w / 2, h / 2, u * 0.28, w / 2, h / 2, Math.max(w, h) * 0.76);
    vig.addColorStop(0, 'rgba(24,0,48,0)');
    vig.addColorStop(1, 'rgba(24,0,52,.58)');
    ctx.fillStyle = vig;
    ctx.fillRect(0, 0, w, h);
    // Lua crescente + morceguinhos (desenho próprio).
    const mx = w * 0.86, my = h * 0.13, mr = u * 0.075;
    ctx.save();
    ctx.fillStyle = '#fff9c4';
    ctx.shadowColor = 'rgba(255,249,196,.95)';
    ctx.shadowBlur = u * 0.04;
    ctx.beginPath(); ctx.arc(mx, my, mr, 0, Math.PI * 2); ctx.fill();
    ctx.shadowBlur = 0;
    ctx.globalCompositeOperation = 'destination-out';
    ctx.beginPath(); ctx.arc(mx + mr * 0.55, my - mr * 0.3, mr * 0.85, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
    ctx.fillStyle = 'rgba(18,8,32,.92)';
    for (let i = 0; i < 3; i++) {
      const bx = w * (0.14 + i * 0.16) + Math.sin(t * 2.2 + i * 2.1) * u * 0.02;
      const by = h * (0.1 + (i % 2) * 0.07) + Math.cos(t * 2.6 + i) * u * 0.014;
      const bs = u * (0.035 + i * 0.008);
      const flapBat = Math.sin(t * 6 + i * 2.4) * bs * 0.45;
      ctx.beginPath();
      ctx.moveTo(bx - bs * 1.7, by - flapBat);
      ctx.quadraticCurveTo(bx - bs * 0.7, by + bs * 0.55, bx, by);
      ctx.quadraticCurveTo(bx + bs * 0.7, by + bs * 0.55, bx + bs * 1.7, by - flapBat);
      ctx.quadraticCurveTo(bx + bs * 0.55, by + bs * 0.75, bx, by + bs * 0.45);
      ctx.quadraticCurveTo(bx - bs * 0.55, by + bs * 0.75, bx - bs * 1.7, by - flapBat);
      ctx.fill();
    }
  }
  const realSkull = effectId === 'rosto-caveira'
    && drawRealFace(ctx, w, h, 'halloween', face);
  // Anjos de verdade (leão, 2026-12-25): arte de asas/aureola(s)
  // agarrada no rosto; sem arte, vale o desenho antigo de reserva.
  const realAngel = isAngel && drawRealFace(ctx, w, h, ANGEL_ART[effectId], face);
  ctx.save();
  ctx.translate(cx, cy); ctx.rotate(face.angle); ctx.translate(-cx, -cy);
  const triEar = (x, y, s, color, inner, flip) => {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(x - s * 0.62 * flip, y + s * 0.52);
    ctx.lineTo(x + s * 0.08 * flip, y - s * 0.92);
    ctx.lineTo(x + s * 0.7 * flip, y + s * 0.42);
    ctx.closePath(); ctx.fill();
    if (inner) {
      ctx.fillStyle = inner;
      ctx.beginPath();
      ctx.moveTo(x - s * 0.3 * flip, y + s * 0.36);
      ctx.lineTo(x + s * 0.08 * flip, y - s * 0.48);
      ctx.lineTo(x + s * 0.42 * flip, y + s * 0.28);
      ctx.closePath(); ctx.fill();
    }
  };
  const eyeGlow = (color, r = 0.052) => {
    for (const side of [-1, 1]) {
      ctx.save();
      ctx.strokeStyle = color;
      ctx.lineWidth = Math.max(2, fw * 0.018);
      ctx.shadowColor = color;
      ctx.shadowBlur = fw * 0.07;
      ctx.beginPath();
      ctx.ellipse(cx + side * eyeX, eyeY, fw * (r + 0.055), fh * (r + 0.028), 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
  };
  const whiskers = (color) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = Math.max(1.4, fw * 0.008);
    ctx.lineCap = 'round';
    for (const side of [-1, 1]) {
      for (let i = 0; i < 3; i++) {
        const y = mouthY - fh * 0.02 + (i - 1) * fh * 0.045;
        ctx.beginPath();
        ctx.moveTo(cx + side * fw * 0.12, y);
        ctx.quadraticCurveTo(cx + side * fw * 0.34, y - fh * 0.025,
          cx + side * fw * 0.58, y + (i - 1) * fh * 0.055);
        ctx.stroke();
      }
    }
  };
  if (isAngel && !realAngel) {
    const palettes = {
      'rosto-anjo': ['#ffffff', '#e3f2fd', '#bbdefb'],
      'rosto-anjo-dourado': ['#fff8e1', '#ffe082', '#ffb300'],
      'rosto-anjo-celeste': ['#ffffff', '#dbeafe', '#93c5fd'],
    };
    const flap = Math.sin(t * 2.2) * 0.08;
    // Asas atrás dos ombros, abrindo dos dois lados do rosto.
    drawWing(ctx, cx - fw * 0.36, cy + fh * 0.04 + bob, fw * 1.0, -1, flap, palettes[effectId]);
    drawWing(ctx, cx + fw * 0.36, cy + fh * 0.04 + bob, fw * 1.0, 1, flap, palettes[effectId]);
    // Auréola flutuando sobre a cabeça, acompanhando o rosto.
    const haloY = topY - fh * 0.14;
    const haloColor = effectId === 'rosto-anjo-celeste' ? '#bae6fd' : '#ffd54f';
    ctx.save();
    ctx.strokeStyle = haloColor;
    ctx.lineWidth = Math.max(3, fw * 0.032);
    ctx.shadowColor = haloColor;
    ctx.shadowBlur = fw * 0.09;
    ctx.beginPath();
    ctx.ellipse(cx, haloY, fw * 0.25, fw * 0.072, -0.05, 0, Math.PI * 2);
    ctx.stroke();
    if (effectId === 'rosto-anjo-dourado') { // segunda auréola, luxo
      ctx.lineWidth = Math.max(2, fw * 0.018);
      ctx.beginPath();
      ctx.ellipse(cx, haloY - fh * 0.075, fw * 0.19, fw * 0.055, -0.05, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
    if (effectId === 'rosto-anjo-celeste') {
      drawCloud(ctx, cx - fw * 1.05, cy + fh * 0.82 + bob, fw * 0.36, 0.9);
      drawCloud(ctx, cx + fw * 1.05, cy + fh * 0.82 + bob, fw * 0.36, 0.9);
    }
    if (effectId === 'rosto-anjo-dourado') { // raios suaves atrás
      ctx.save();
      ctx.strokeStyle = 'rgba(255,213,79,.55)';
      ctx.lineWidth = Math.max(2, fw * 0.016);
      ctx.lineCap = 'round';
      for (let i = 0; i < 9; i++) {
        const a = Math.PI * (1.08 + (0.84 * i) / 8) + Math.sin(t * 1.4) * 0.02;
        ctx.beginPath();
        ctx.moveTo(cx + Math.cos(a) * fw * 0.78, cy + Math.sin(a) * fh * 0.72);
        ctx.lineTo(cx + Math.cos(a) * fw * 1.02, cy + Math.sin(a) * fh * 0.94);
        ctx.stroke();
      }
      ctx.restore();
    }
  } else if (effectId === 'rosto-anjo-celeste' && realAngel) {
    drawCloud(ctx, cx - fw * 1.05, cy + fh * 0.82 + bob, fw * 0.36, 0.9);
    drawCloud(ctx, cx + fw * 1.05, cy + fh * 0.82 + bob, fw * 0.36, 0.9);
  } else if (effectId === 'rosto-caveira' && !realSkull) {
    // Máscara de caveira sobre o rosto, com os olhos aparecendo
    // pelos buracos (destination-out apaga só a camada do efeito).
    ctx.save();
    const g = ctx.createLinearGradient(cx, topY, cx, cy + fh * 0.55);
    g.addColorStop(0, 'rgba(255,255,255,.96)');
    g.addColorStop(0.72, 'rgba(238,238,238,.94)');
    g.addColorStop(1, 'rgba(205,205,205,.94)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.ellipse(cx, cy + bob, fw * 0.48, fh * 0.5, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalCompositeOperation = 'destination-out';
    for (const side of [-1, 1]) {
      ctx.beginPath();
      ctx.ellipse(cx + side * eyeX, eyeY, fw * 0.125, fh * 0.1, side * -0.18, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.beginPath(); // boca aberta entre os dentes
    ctx.ellipse(cx, mouthY + fh * 0.035, fw * 0.24, fh * 0.055, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    ctx.fillStyle = '#141414'; // nariz triangular
    ctx.beginPath();
    ctx.moveTo(cx, cy + fh * 0.1 + bob);
    ctx.lineTo(cx - fw * 0.075, cy + fh * 0.23 + bob);
    ctx.lineTo(cx + fw * 0.075, cy + fh * 0.23 + bob);
    ctx.closePath(); ctx.fill();
    ctx.strokeStyle = 'rgba(20,20,20,.88)'; // dentes
    ctx.lineWidth = Math.max(1.8, fw * 0.011);
    ctx.lineCap = 'round';
    for (let i = -3; i <= 3; i++) {
      ctx.beginPath();
      ctx.moveTo(cx + i * fw * 0.07, mouthY - fh * 0.045);
      ctx.lineTo(cx + i * fw * 0.07, mouthY + fh * 0.11);
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.moveTo(cx - fw * 0.26, mouthY + fh * 0.03);
    ctx.lineTo(cx + fw * 0.26, mouthY + fh * 0.03);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(90,90,90,.75)'; // rachaduras
    ctx.lineWidth = Math.max(1.2, fw * 0.007);
    ctx.beginPath();
    ctx.moveTo(cx + fw * 0.18, topY + fh * 0.06);
    ctx.lineTo(cx + fw * 0.27, topY + fh * 0.2);
    ctx.lineTo(cx + fw * 0.2, topY + fh * 0.3);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(cx - fw * 0.34, cy + fh * 0.05 + bob);
    ctx.lineTo(cx - fw * 0.26, cy + fh * 0.16 + bob);
    ctx.stroke();
    eyeGlow('rgba(255,82,82,.85)', 0.075);
  }
  ctx.restore();
  if (isAngel) {
    // Penas caindo (leão, 2026-12-25): cada anjo com a pena da
    // cor do seu efeito — branca, dourada ou azul/branco-azulada.
    const featherColors = {
      'rosto-anjo': ['#ffffff', '#e3f2fd'],
      'rosto-anjo-dourado': ['#ffd54f', '#ffb300'],
      'rosto-anjo-celeste': ['#bae6fd', '#93c5fd'],
    }[effectId];
    const ft = reducedMotion() ? 0 : t;
    for (let i = 0; i < 14; i++) {
      const seed = (i * 0.6180339887) % 1;
      const seed2 = (i * 0.3819660113 + 0.17) % 1;
      const fy = ((seed + ft * (0.028 + seed2 * 0.02)) % 1) * (h + u * 0.16) - u * 0.08;
      const fx = seed2 * w + Math.sin(ft * 1.1 + i * 2.3) * u * 0.025;
      const fs = u * (0.026 + seed * 0.02);
      ctx.save();
      ctx.translate(fx, fy);
      ctx.rotate(Math.sin(ft * 1.6 + i * 1.7) * 0.7 + 0.5);
      ctx.globalAlpha = 0.92;
      ctx.fillStyle = featherColors[i % 2];
      ctx.shadowColor = featherColors[0];
      ctx.shadowBlur = fs * 0.35;
      ctx.beginPath();
      ctx.moveTo(0, -fs);
      ctx.quadraticCurveTo(fs * 0.55, -fs * 0.25, fs * 0.16, fs * 0.75);
      ctx.quadraticCurveTo(0, fs, -fs * 0.16, fs * 0.75);
      ctx.quadraticCurveTo(-fs * 0.55, -fs * 0.25, 0, -fs);
      ctx.fill();
      ctx.shadowBlur = 0;
      ctx.strokeStyle = 'rgba(90,70,40,.45)';
      ctx.lineWidth = Math.max(1, fs * 0.07);
      ctx.beginPath(); ctx.moveTo(0, -fs * 0.92); ctx.lineTo(0, fs * 0.95); ctx.stroke();
      ctx.restore();
    }
  }
  for (let i = 0; i < 12; i++) {
    drawSparkle(ctx, rnd() * w, rnd() * h * 0.82,
      u * (0.012 + rnd() * 0.026) * (1 + Math.sin(t * 2 + i * 2.2) * 0.3),
      isAngel ? '#fff8e1' : '#d1c4e9', 0.85);
  }
}
// Anime: achata as cores em faixas (posterização) direto nos pixels.
function posterizeCanvas(ctx, w, h, levels = 6) {
  const data = ctx.getImageData(0, 0, w, h);
  const px = data.data;
  const step = 255 / (levels - 1);
  for (let i = 0; i < px.length; i += 4) {
    px[i] = Math.round(px[i] / step) * step;
    px[i + 1] = Math.round(px[i + 1] / step) * step;
    px[i + 2] = Math.round(px[i + 2] / step) * step;
  }
  ctx.putImageData(data, 0, 0);
}
// Desenha foto + filtro + efeito num canvas (prévia e publicação usam o mesmo).
function renderPhotoToCanvas(canvas, img, filter, effectId, opts = {}) {
  canvas.width = img.naturalWidth || img.width;
  canvas.height = img.naturalHeight || img.height;
  const ctx = canvas.getContext('2d');
  if (effectId === 'coroa-flores') {
    // Fundo todo de flores, pessoa recortada na frente, pétalas
    // caindo, sem arco. Enquanto fundo/recorte carregam, a prévia
    // mostra a foto com as pétalas e redesenha quando ficar pronto
    // (a publicação aguarda o recorte antes de gravar).
    const mask = imagePersonMasks.has(img) ? imagePersonMasks.get(img) : null;
    if (mask && drawFlowerBackgroundComposite(
      ctx, canvas.width, canvas.height, img, canvas.width, canvas.height, mask,
      { phase: opts.phase || 0, cover: false,
        filter: photoBaseFilter(filter, effectId) })) {
      return canvas;
    }
    loadFlowerEffect();
    if (!imagePersonMasks.has(img)) {
      prepareFlowerPersonMask(img).then(() => {
        try { if (state.photoEffect === 'coroa-flores') renderPhotoPreview(); } catch { /* ok */ }
      });
    }
  }
  try { ctx.filter = photoBaseFilter(filter, effectId); } catch { /* sem filtro, segue */ }
  ctx.drawImage(img, 0, 0);
  try { ctx.filter = 'none'; } catch { /* ok */ }
  if (effectId === 'anime') {
    try { posterizeCanvas(ctx, canvas.width, canvas.height); } catch { /* segue sem */ }
  }
  const face = opts.face || (isFaceEffect(effectId)
    ? faceGeometryForImage(img, canvas.width, canvas.height) : null);
  drawPhotoEffect(ctx, canvas.width, canvas.height, effectId, { ...opts, face });
  return canvas;
}
// Botões do seletor (Sem efeito + efeitos; bloqueado mostra 🔒 + nível).
function photoEffectsHtml(level, selectedId, unlockedAll = false, attr = 'data-effect', compact = false, ownedEffects = [], fullAccess = false) {
  const names = (typeof LEVEL_NAMES !== 'undefined')
    ? LEVEL_NAMES
    : { 1: 'Iniciante', 2: 'Bronze', 3: 'Prata', 4: 'Ouro', 5: 'Diamante', 6: 'Lenda' };
  const btn = (id, icon, label, locked, lockTitle, lockSuffix) =>
    `<button type="button" class="btn small effect-btn${compact ? ' camera-effect-chip' : ''}${selectedId === id ? ' primary' : ''}" ` +
    `${attr}="${id}" ${locked ? 'disabled' : ''} aria-pressed="${selectedId === id}"` +
    (locked ? ` title="${lockTitle}"` : '') +
    `><span class="effect-icon">${icon}</span>${label}` +
    (locked ? lockSuffix : '') + '</button>';
  // unlockedAll: liberação do dono (conta dele, Ana e Jó) — nada bloqueado.
  // Premium: cadeado + preço (nível não libera; só comprando a unidade).
  // compact: carrossel da câmera do álbum (rótulo curto, rolagem lateral).
  return btn('none', '🚫', compact ? 'Sem' : 'Sem efeito', false, '', '') + PHOTO_EFFECTS.filter((e) => !e.callLiveOnly).map((e) => {
    const locked = !canUsePhotoEffect(level, e.id, unlockedAll, ownedEffects, fullAccess);
    const win = seasonalPhotoEffectWindow(e);
    return btn(e.id, e.icon, compact ? (e.short || e.label) : e.label, locked,
      win
        ? `Efeito de época: libera dia ${win.opensLabel} (grátis de ${win.seasonLabel})`
        : (e.packOnly
          ? 'Só no 🌌 Pacote Galáxia Premium completo (na Loja, pelo carrinho) 👑'
          : (e.faceFolder
          ? `${e.folderLabel}: ${e.folderPrice} na Loja, pasta completa (na Loja, pelo carrinho) 👑`
          : (e.premium
            ? `Efeito Premium: ${e.price} na Loja, por unidade (na Loja, pelo carrinho) 👑`
            : `Desbloqueia no nível ${e.minLevel || 1} (${names[e.minLevel || 1]}) fazendo missões 🎯`))),
      win ? ` 🔒 ${win.shortLabel}` : (e.packOnly ? ' 🔒 👑 Pacote' : (e.faceFolder ? ` 🔒 👑 ${e.folderPrice}` : (e.premium ? ` 🔒 👑 ${e.price}` : ` 🔒 Nv ${e.minLevel || 1}${compact ? '' : ' ' + names[e.minLevel || 1]}`))));
  }).join('');
}
function canUsePhotoEffect(level, effectId, unlockedAll = false, ownedEffects = [], fullAccess = false) {
  const e = photoEffectById(effectId);
  if (!e) return true;
  if (e.callLiveOnly) return false; // dragão: só videochamada e live
  // Pasta paga de rosto (2026-12-11): só wilton/Ana/VIPs ou pasta
  // comprada — a liberação antiga de efeitos de foto não cobre.
  if (e.faceFolder || e.fullAccessOnly || e.packOnly) {
    // packOnly (Galáxia Real): só pacote completo ou liberação
    // total — liberação antiga de efeitos de foto não cobre.
    return !!fullAccess || (Array.isArray(ownedEffects) && ownedEffects.includes(e.id));
  }
  if (unlockedAll) return true; // dono/Ana/Jo: sazonal sempre aberto
  if (e.primavera && primaveraUnlocked()) return true; // Pacote Primavera por missão 🌸
  if (e.seasonal) return seasonalPhotoEffectOpen(e);
  if (e.premium) return Array.isArray(ownedEffects) && ownedEffects.includes(e.id);
  return level >= (e.minLevel || 1);
}
// === EFEITOS DE FOTO (fim) ===
function photoBadges(p) {
  const parts = [];
  if (p.isStatus) parts.push('⏳ Status 24h');
  if (p.inGallery) parts.push('🖼️ Galeria');
  return parts.join(' · ');
}
let myPhotosById = new Map(); // foto própria -> salvar/compartilhar
async function loadMyPhotos(opts = {}) {
  try {
    const data = await api('/api/photos/me');
    myPhotosById = new Map(data.photos.map((p) => [String(p.id), p]));
    $('my-photos').innerHTML = data.photos.length ? data.photos.map((p) => `
      <figure class="photo-card">
        <img loading="lazy" decoding="async" src="${esc(p.image)}" alt="Minha foto">
        ${p.music ? `<span class="photo-music-badge" title="Foto com música">🎵 ${esc(p.music.title)}${p.music.artist ? ' — ' + esc(p.music.artist) : ''}</span>` : ''}
        <figcaption>
          <span class="photo-badges">${esc(photoBadges(p))}</span>
          ${p.caption ? `<span class="photo-caption">${esc(p.caption)}</span>` : ''}
          <span class="muted">${esc(dmTime(p.createdAt))}</span>
          <span class="row wrap photo-export-actions">
            <button class="btn small" data-save-photo="${p.id}" type="button">💾 Salvar</button>
            <button class="btn small" data-share-photo="${p.id}" type="button">📲 Compartilhar</button>
            <button class="btn small danger" data-delete-photo="${p.id}" type="button">Apagar</button>
          </span>
        </figcaption>
      </figure>`).join('')
      : '<p class="muted">Nenhuma foto ainda. Toque em 📷 Postar foto aqui em cima. 👆</p>';
  } catch (ex) { if (!opts.quiet) toast(ex.message); }
}
// Prévia ao vivo: redesenha foto + filtro + efeito no canvas do editor.
let megaphoneStickerImg = null;
function loadMegaphoneSticker() {
  if (megaphoneStickerImg) return Promise.resolve(megaphoneStickerImg);
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => { megaphoneStickerImg = img; resolve(img); };
    img.onerror = () => resolve(null); // sem figurinha, cai no 📣 desenhado
    img.src = assetUrl('sticker-ououou.webp');
  });
}
function renderPhotoPreview() {
  if (!state.pendingPhotoImg) return;
  renderPhotoToCanvas($('photo-preview'), state.pendingPhotoImg,
    state.photoFilter, state.photoEffect, { megaphoneImg: megaphoneStickerImg });
}
function photoEffectLockedMessage(e) {
  if (!e) return '';
  return e.seasonal
    ? seasonalPhotoEffectLockedNote(e)
    : (e.packOnly
      ? `O efeito ${e.label} só vem no 🌌 Pacote Galáxia Premium completo (tema + borda + barra + capa + efeito). Na Loja: carrinho, Pix e recibo pro dono aprovar. Não vende separado! 🛒`
      : (e.faceFolder
      ? `O efeito ${e.label} é da ${e.folderLabel} (${e.folderPrice} na Loja, pasta completa). Na Loja: carrinho, Pix e recibo pro dono aprovar. 🛒`
      : (e.premium
        ? `O efeito ${e.label} é Premium (${e.price} na Loja, por unidade). Na Loja: carrinho, Pix e recibo pro dono aprovar. 🛒`
        : e.primavera
        ? `O efeito ${e.label} desbloqueia no nível ${e.minLevel} (${LEVEL_NAMES[e.minLevel]}) ou no Pacote Primavera 🌸🦋, só por missão: ${PRIMAVERA_MISSION_TEXT} (${primaveraProgressText()}). Não vende!`
        : `O efeito ${e.label} desbloqueia no nível ${e.minLevel} (${LEVEL_NAMES[e.minLevel]}). Faça missões pra subir! 🎯`)));
}
async function loadPhotoEffectAssets(effectId) {
  if (effectId === 'megafone') await loadMegaphoneSticker();
  if (effectId === 'premium-dragao') await loadDragonEffect();
  if (effectId.startsWith('animal-')) await loadRealFace(effectId.slice(7));
  if (effectId === 'rosto-caveira') await loadRealFace('halloween');
  if (effectId === 'premium-mascara') await loadRealFace('mascara');
  if (effectId === 'natal-gorro') await loadRealFace('papai-noel');
  if (effectId === 'rosto-anjo') await loadRealFace('anjo-angelical');
  if (effectId === 'rosto-anjo-dourado') await loadRealFace('anjo-dourado');
  if (effectId === 'rosto-anjo-celeste') await loadRealFace('anjo-celeste');
  if (effectId === 'premium-galaxia' || effectId === 'premium-galaxia-real') { await loadGalaxyRealArt('lua'); await loadGalaxyRealArt('saturno'); }
  if (effectId === 'flores' || effectId === 'anime') await loadFlowerPetals();
  if (effectId === 'anime') await loadSakuraBranch();
  if (effectId === 'borboleta') await loadButterflies();
  if (effectId === 'coroa-flores') {
    await loadFlowerEffect();
    if (state.pendingPhotoImg) await prepareFlowerPersonMask(state.pendingPhotoImg);
  }
}
// Imagem final do editor (filtro + efeito gravados), igual à prévia.
// Serve pra publicar e pra salvar/compartilhar — efeito bloqueado
// não sai nem pela exportação.
async function buildEditorPhotoImage() {
  const effectiveEffect = state.photoEffect !== 'none'
    ? state.photoEffect : (state.pendingPhotoEffect || 'none');
  if (!canUsePhotoEffect(levelOf(state.me), effectiveEffect,
    !!(state.me && (state.me.photoEffectsUnlocked || state.me.fullAccessUnlocked)),
    (state.me && state.me.ownedPhotoEffects) || [], hasFullAccess())) {
    throw new Error(photoEffectLockedMessage(photoEffectById(effectiveEffect)));
  }
  await loadPhotoEffectAssets(state.photoEffect);
  if (state.pendingPhotoImg &&
      (state.photoFilter !== 'normal' || state.photoEffect !== 'none')) {
    const canvas = renderPhotoToCanvas(document.createElement('canvas'),
      state.pendingPhotoImg, state.photoFilter, state.photoEffect,
      { megaphoneImg: megaphoneStickerImg });
    return canvas.toDataURL('image/jpeg', 0.85);
  }
  return state.pendingPhoto;
}
async function exportEditorPhoto(mode) {
  if (!state.pendingPhoto) return;
  const saveBtn = $('btn-photo-save');
  const shareBtn = $('btn-photo-share');
  saveBtn.disabled = true;
  shareBtn.disabled = true;
  $('btn-photo-publish').disabled = true;
  try {
    const image = await buildEditorPhotoImage();
    await exportPhoto(image, mode, $('photo-caption').value.trim());
  } catch (ex) {
    toast(ex.message || 'Não consegui preparar essa foto. Tenta de novo. 📷');
  } finally {
    saveBtn.disabled = false;
    shareBtn.disabled = false;
    $('btn-photo-publish').disabled = false;
  }
}
function renderPhotoEffects() {
  $('photo-effects').innerHTML = photoEffectsHtml(levelOf(state.me), state.photoEffect,
    !!(state.me && (state.me.photoEffectsUnlocked || state.me.fullAccessUnlocked)),
    'data-effect', false, (state.me && state.me.ownedPhotoEffects) || [], hasFullAccess());
}
async function applyPostPhotoFile(file, bakedEffect = 'none') {
  if (!file) return;
  try {
    state.pendingPhoto = await resizeImage(file, 1080);
    state.pendingPhotoImg = await new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = reject;
      img.src = state.pendingPhoto;
    });
    state.photoFilter = 'normal';
    state.photoEffect = 'none';
    // Efeito escolhido na câmera já vem gravado na foto: não reaplica
    // na prévia, mas o id vai junto na publicação (servidor valida).
    state.pendingPhotoEffect = photoEffectById(bakedEffect) ? bakedEffect : 'none';
    state.pendingPhotoClientId = (crypto.randomUUID ? crypto.randomUUID()
      : 'foto-' + Date.now() + '-' + Math.random().toString(36).slice(2));
    const bakedNote = $('photo-baked-effect');
    if (bakedNote) {
      const be = photoEffectById(state.pendingPhotoEffect);
      bakedNote.textContent = be
        ? `✨ Foto tirada com o efeito ${be.icon} ${be.label} já aplicado. Pode somar um filtro ou outro efeito aqui se quiser.`
        : '';
      bakedNote.classList.toggle('hidden', !be);
    }
    document.querySelectorAll('#photo-filters [data-filter]').forEach((b) =>
      b.classList.toggle('primary', b.dataset.filter === 'normal'));
    renderPhotoEffects();
    renderPhotoPreview();
    loadMegaphoneSticker(); // deixa pronto pro efeito megafone
    $('photo-caption').value = '';
    resetPhotoMusicChoice();
    $('photo-to-gallery').checked = true;
    $('photo-to-status').checked = true;
    $('photo-error').classList.add('hidden');
    $('photo-editor').classList.remove('hidden');
    navPushSnapshot();
    $('photo-editor').scrollIntoView({ behavior: 'smooth', block: 'start' });
  } catch { toast('Não consegui ler essa foto.'); }
}
$('input-post-photo').addEventListener('change', (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  applyPostPhotoFile(file);
});
$('photo-filters').addEventListener('click', (e) => {
  const btn = e.target.closest('[data-filter]');
  if (!btn) return;
  state.photoFilter = btn.dataset.filter;
  document.querySelectorAll('#photo-filters [data-filter]').forEach((b) =>
    b.classList.toggle('primary', b === btn));
  renderPhotoPreview();
});
$('photo-effects').addEventListener('click', async (e) => {
  const btn = e.target.closest('[data-effect]');
  if (!btn || btn.disabled) return;
  state.photoEffect = btn.dataset.effect;
  renderPhotoEffects();
  if (state.photoEffect === 'megafone') await loadMegaphoneSticker();
  if (state.photoEffect === 'flores' || state.photoEffect === 'anime') loadFlowerPetals();
  if (state.photoEffect === 'anime') loadSakuraBranch();
  if (state.photoEffect === 'borboleta') loadButterflies();
  if (state.photoEffect === 'coroa-flores') {
    loadFlowerEffect();
    if (state.pendingPhotoImg) {
      prepareFlowerPersonMask(state.pendingPhotoImg).then((mask) => {
        if (!mask && state.photoEffect === 'coroa-flores') {
          toast('🌸 Não consegui carregar o recorte da pessoa neste aparelho agora. As pétalas caem, mas o fundo de flores pode não trocar.');
        }
        renderPhotoPreview();
      });
    }
  }
  renderPhotoPreview();
});
function cancelPhotoEditor() {
  state.pendingPhotoClientId = null;
  state.pendingPhoto = null;
  state.pendingPhotoImg = null;
  state.pendingPhotoEffect = 'none';
  resetPhotoMusicChoice();
  $('photo-editor').classList.add('hidden');
}
$('btn-photo-cancel').addEventListener('click', () =>
  navBackOr(cancelPhotoEditor,
    (cur, prev) => cur.layers.includes('photo-editor') && !prev.layers.includes('photo-editor')));
// Foto detalhada/noite pode passar do teto do servidor mesmo a
// 1080px: encolhe qualidade/tamanho até caber, em vez de dar erro.
async function fitPhotoForPost(image) {
  const MAX_CHARS = 1300000;
  if (!image || image.length <= MAX_CHARS) return image;
  const img = await new Promise((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = reject;
    el.src = image;
  }).catch(() => null);
  if (!img) return image;
  let scale = 1;
  for (const quality of [0.78, 0.68, 0.58, 0.48]) {
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(img.width * scale));
    canvas.height = Math.max(1, Math.round(img.height * scale));
    canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
    const out = canvas.toDataURL('image/jpeg', quality);
    if (out.length <= MAX_CHARS) return out;
    scale *= 0.85;
  }
  return image;
}
$('btn-photo-save').addEventListener('click', () => exportEditorPhoto('save'));
$('btn-photo-share').addEventListener('click', () => exportEditorPhoto('share'));
$('btn-photo-publish').addEventListener('click', async () => {
  const err = $('photo-error');
  err.classList.add('hidden');
  if (!state.pendingPhoto) return;
  const gallery = $('photo-to-gallery').checked;
  const status = $('photo-to-status').checked;
  if (!gallery && !status) {
    err.textContent = 'Escolha galeria, status de 24h, ou os dois.';
    err.classList.remove('hidden');
    return;
  }
  const effectiveEffect = state.photoEffect !== 'none'
    ? state.photoEffect : (state.pendingPhotoEffect || 'none');
  if (!canUsePhotoEffect(levelOf(state.me), effectiveEffect,
    !!(state.me && (state.me.photoEffectsUnlocked || state.me.fullAccessUnlocked)),
    (state.me && state.me.ownedPhotoEffects) || [], hasFullAccess())) {
    err.textContent = photoEffectLockedMessage(photoEffectById(effectiveEffect));
    err.classList.remove('hidden');
    return;
  }
  $('btn-photo-publish').disabled = true;
  $('btn-photo-save').disabled = true;
  $('btn-photo-share').disabled = true;
  try {
    // Grava filtro + efeito na imagem publicada (mesmo desenho da prévia).
    let image = await buildEditorPhotoImage();
    // Música na foto: comprime o trecho escolhido (até 15s) e manda
    // junto; quem vê a foto ouve. Se não der pra preparar, avisa e
    // não publica sem a pessoa saber — ela pode tirar a música.
    let music = null;
    if (state.pendingPhotoMusic) {
      try {
        music = await encodePhotoMusicClip(state.pendingPhotoMusic);
      } catch {
        err.textContent = 'Não consegui preparar o trecho dessa música neste aparelho. Tire a música ou escolha outra. 🎵';
        err.classList.remove('hidden');
        return;
      }
    }
    image = await fitPhotoForPost(image);
    await api('/api/photos', {
      method: 'POST',
      idempotent: true, // repete em falha passageira; clientId impede duplicar
      timeoutMs: 30000, // upload em rede/servidor grátis lento não morre em 8s
      body: { image, caption: $('photo-caption').value, gallery, status,
        effect: effectiveEffect, music, clientId: state.pendingPhotoClientId || '' },
    });
    state.pendingPhoto = null;
    state.pendingPhotoImg = null;
    state.pendingPhotoEffect = 'none';
    state.pendingPhotoClientId = null;
    resetPhotoMusicChoice();
    $('photo-editor').classList.add('hidden');
    navReplaceSnapshot();
    toast('Foto publicada! 📷📣');
    loadMyPhotos({ quiet: true }); // recarga de fundo não cobre o sucesso com erro
    loadContacts({ quiet: true });
    loadMissions(); // missões de fotos/status
  } catch (ex) {
    err.textContent = (!ex.status || ex.status >= 500)
      ? 'O servidor está ocupado agora. Toque em Publicar de novo — não duplica a foto. 📷'
      : ex.message;
    err.classList.remove('hidden');
  } finally {
    $('btn-photo-publish').disabled = false;
    $('btn-photo-save').disabled = false;
    $('btn-photo-share').disabled = false;
  }
});
// ---------- Música na foto 🎵 (ideia do wilton, 2026-12-10) ----------
// Decisão do wilton (2026-12-10): sem busca/prévia online — só música
// do aparelho, que toca inteira na aba Músicas.
// A pessoa posta a foto e junto coloca uma música das que já estão na
// aba Músicas (aparelho dela). Como a música inteira só existe no
// aparelho de quem postou, vai junto da foto um TRECHO curto
// comprimido (até 15s, mono 16 kHz) — quem vê a foto ouve o trecho.
// O servidor guarda com limite de tamanho e só entrega o áudio pra
// quem pode ver a foto (GET /api/photos/:id/music).
// PHOTO-MUSIC-PURE-START (funções puras, testáveis fora do navegador)
const PHOTO_MUSIC_MAX_SECONDS = 15;
const PHOTO_MUSIC_SAMPLE_RATE = 16000;
function clampPhotoMusicStart(duration, start) {
  const dur = Number.isFinite(duration) && duration > 0 ? duration : 0;
  const maxStart = Math.max(0, dur - 1); // pelo menos 1s de trecho
  const st = Number.isFinite(start) ? start : 0;
  return Math.min(Math.max(0, st), maxStart);
}
function photoMusicClipSeconds(duration, start) {
  const dur = Number.isFinite(duration) && duration > 0 ? duration : 0;
  const st = clampPhotoMusicStart(dur, start);
  return Math.max(0, Math.min(PHOTO_MUSIC_MAX_SECONDS, dur - st));
}
function photoMusicTimeLabel(sec) {
  const v = Number.isFinite(sec) && sec > 0 ? Math.floor(sec) : 0;
  return Math.floor(v / 60) + ':' + String(v % 60).padStart(2, '0');
}
// WAV mono 16-bit: simples, toca em qualquer celular e o trecho de
// 15s a 16 kHz fica ~480 KB (base64 ~640 mil caracteres, no limite).
function encodeWavMono(samples, sampleRate) {
  const n = samples.length;
  const bytes = new Uint8Array(44 + n * 2);
  const view = new DataView(bytes.buffer);
  const writeStr = (off, str) => { for (let i = 0; i < str.length; i++) bytes[off + i] = str.charCodeAt(i); };
  writeStr(0, 'RIFF'); view.setUint32(4, 36 + n * 2, true); writeStr(8, 'WAVE');
  writeStr(12, 'fmt '); view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data'); view.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) {
    const v = Math.max(-1, Math.min(1, samples[i] || 0));
    view.setInt16(44 + i * 2, Math.round(v * 32767), true);
  }
  return bytes;
}
// PHOTO-MUSIC-PURE-END

// --- Escolher a música no editor da foto ---
const photoMusicPreviewAudio = new Audio();
photoMusicPreviewAudio.preload = 'none';
let photoMusicPreviewTimer = null;
let photoMusicPreviewUrl = '';
function stopPhotoMusicPreview() {
  clearTimeout(photoMusicPreviewTimer);
  photoMusicPreviewTimer = null;
  photoMusicPreviewAudio.pause();
  const btn = $('btn-photo-music-preview');
  if (btn) btn.textContent = '▶️ Ouvir trecho';
}
function resetPhotoMusicChoice() {
  stopPhotoMusicPreview();
  state.pendingPhotoMusic = null;
  const list = $('photo-music-list');
  if (list) list.classList.add('hidden');
  renderPhotoMusicChosen();
}
function renderPhotoMusicChosen() {
  const box = $('photo-music-chosen');
  if (!box) return;
  const chosen = state.pendingPhotoMusic;
  box.classList.toggle('hidden', !chosen);
  const addBtn = $('btn-photo-music-add');
  if (addBtn) addBtn.textContent = chosen ? '🎵 Trocar música' : '🎵 Adicionar música';
  if (!chosen) return;
  $('photo-music-title').textContent = '🎵 ' + chosen.title +
    (chosen.artist ? ' — ' + chosen.artist : '');
  const slider = $('photo-music-start');
  const maxStart = Math.max(0, Math.floor((chosen.duration || 0) - 1));
  slider.max = String(maxStart);
  slider.value = String(Math.floor(chosen.start || 0));
  slider.disabled = maxStart <= 0;
  const seconds = photoMusicClipSeconds(chosen.duration, chosen.start);
  $('photo-music-range').textContent =
    `trecho de ${photoMusicTimeLabel(chosen.start)} a ${photoMusicTimeLabel((chosen.start || 0) + seconds)} (${Math.round(seconds)}s)`;
}
async function renderPhotoMusicPicker() {
  $('photo-music-list').classList.remove('hidden');
  navPushSnapshot();
  const list = $('photo-music-device-list');
  list.innerHTML = '<p class="muted">Carregando suas músicas… 🎵</p>';
  await loadMusicLibrary();
  if (!state.music.tracks.length) {
    list.innerHTML = `<p class="muted">Nenhuma música no aparelho ainda — adicione na aba Músicas. 🎵</p>
      <button type="button" class="btn small" data-photo-music-go>🎵 Ir pra aba Músicas</button>`;
    return;
  }
  list.innerHTML = state.music.tracks.map((t) =>
    `<button type="button" class="btn small photo-music-option" data-photo-music-track="${esc(t.id)}">🎵 ${esc(t.title)}</button>`).join('');
}
async function trackDurationSeconds(track) {
  const blob = await resolveTrackBlob(track).catch(() => null);
  if (!blob) return 0;
  return new Promise((resolve) => {
    const url = URL.createObjectURL(blob);
    const probe = new Audio();
    probe.preload = 'metadata';
    const done = (v) => { URL.revokeObjectURL(url); resolve(v); };
    probe.onloadedmetadata = () => done(Number.isFinite(probe.duration) ? probe.duration : 0);
    probe.onerror = () => done(0);
    setTimeout(() => done(Number.isFinite(probe.duration) ? probe.duration : 0), 4000);
    probe.src = url;
  });
}
async function choosePhotoMusic(track) {
  stopPhotoMusicPreview();
  const duration = await trackDurationSeconds(track);
  state.pendingPhotoMusic = { trackId: track.id, title: track.title, start: 0, duration };
  $('photo-music-list').classList.add('hidden');
  navReplaceSnapshot();
  renderPhotoMusicChosen();
  toast('🎵 Música escolhida! Ajuste o começo do trecho se quiser.');
}
$('btn-photo-music-add').addEventListener('click', () => {
  const list = $('photo-music-list');
  if (!list.classList.contains('hidden')) {
    navBackOr(() => list.classList.add('hidden'),
      (cur, prev) => cur.layers.includes('photo-music-list')
        && !prev.layers.includes('photo-music-list'));
    return;
  }
  renderPhotoMusicPicker();
});
$('photo-music-list').addEventListener('click', (e) => {
  if (e.target.closest('[data-photo-music-go]')) { switchTab('music'); return; }
  const btn = e.target.closest('[data-photo-music-track]');
  if (!btn) return;
  const track = state.music.tracks.find((t) => t.id === btn.dataset.photoMusicTrack);
  if (track) choosePhotoMusic(track);
});
$('btn-photo-music-remove').addEventListener('click', resetPhotoMusicChoice);
$('photo-music-start').addEventListener('input', (e) => {
  if (!state.pendingPhotoMusic) return;
  stopPhotoMusicPreview();
  state.pendingPhotoMusic.start = clampPhotoMusicStart(
    state.pendingPhotoMusic.duration, Number(e.target.value));
  renderPhotoMusicChosen();
});
$('btn-photo-music-preview').addEventListener('click', async () => {
  const chosen = state.pendingPhotoMusic;
  if (!chosen) return;
  if (!photoMusicPreviewAudio.paused) { stopPhotoMusicPreview(); return; }
  const track = state.music.tracks.find((t) => t.id === chosen.trackId);
  if (!track) { toast('Essa música não está mais na lista.'); return; }
  const blob = await resolveTrackBlob(track).catch(() => null);
  if (!blob) { toast('Não consegui abrir essa música neste aparelho.'); return; }
  if (photoMusicPreviewUrl) URL.revokeObjectURL(photoMusicPreviewUrl);
  photoMusicPreviewUrl = URL.createObjectURL(blob);
  photoMusicPreviewAudio.src = photoMusicPreviewUrl;
  photoMusicPreviewAudio.currentTime = chosen.start || 0;
  const seconds = photoMusicClipSeconds(chosen.duration, chosen.start) || PHOTO_MUSIC_MAX_SECONDS;
  photoMusicPreviewAudio.play().then(() => {
    $('btn-photo-music-preview').textContent = '⏹️ Parar';
    clearTimeout(photoMusicPreviewTimer);
    photoMusicPreviewTimer = setTimeout(stopPhotoMusicPreview, seconds * 1000);
  }).catch(() => toast('Não consegui tocar o trecho neste aparelho.'));
});
photoMusicPreviewAudio.addEventListener('ended', stopPhotoMusicPreview);

// Comprime o trecho escolhido: decodifica a música do aparelho, corta
// até 15s do começo escolhido, mistura pra mono 16 kHz com fadezinho
// nas pontas e devolve { title, clip, seconds } pra mandar na foto.
async function encodePhotoMusicClip(chosen) {
  const track = state.music.tracks.find((t) => t.id === chosen.trackId);
  if (!track) throw new Error('música fora da lista');
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC || typeof OfflineAudioContext === 'undefined') throw new Error('sem WebAudio');
  const ctx = new AC();
  let decoded;
  try {
    decoded = await ctx.decodeAudioData(await (await resolveTrackBlob(track)).arrayBuffer());
  } finally {
    if (ctx.close) ctx.close().catch(() => {});
  }
  const start = clampPhotoMusicStart(decoded.duration, chosen.start);
  const seconds = photoMusicClipSeconds(decoded.duration, start);
  if (seconds < 0.5) throw new Error('trecho curto demais');
  const frames = Math.ceil(seconds * PHOTO_MUSIC_SAMPLE_RATE);
  const offline = new OfflineAudioContext(1, frames, PHOTO_MUSIC_SAMPLE_RATE);
  const source = offline.createBufferSource();
  source.buffer = decoded;
  const gain = offline.createGain();
  const fade = Math.min(0.3, seconds / 4);
  gain.gain.setValueAtTime(0, 0);
  gain.gain.linearRampToValueAtTime(0.9, fade);
  gain.gain.setValueAtTime(0.9, Math.max(fade, seconds - fade));
  gain.gain.linearRampToValueAtTime(0, seconds);
  source.connect(gain); gain.connect(offline.destination);
  source.start(0, start, seconds);
  const rendered = await offline.startRendering();
  const wav = encodeWavMono(rendered.getChannelData(0), PHOTO_MUSIC_SAMPLE_RATE);
  const clip = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsDataURL(new Blob([wav], { type: 'audio/wav' }));
  });
  return { title: chosen.title, clip, seconds: Math.round(seconds * 10) / 10 };
}

// --- Ouvir a música da foto no visualizador ---
const photoMusicAudio = new Audio();
photoMusicAudio.preload = 'auto';
photoMusicAudio.volume = 0.85; // volume do aparelho manda; aqui só não estoura
const photoMusicClipCache = new Map();
let photoMusicSeq = 0;       // invalida busca de áudio de foto já trocada
let photoMusicCurrentId = null;
let photoMusicStoppedId = null; // pessoa apertou parar nesta foto
function updatePhotoMusicBtn() {
  const btn = $('photos-viewer-music-btn');
  if (!btn) return;
  btn.textContent = (!photoMusicAudio.paused && !photoMusicAudio.ended)
    ? '⏹️ Parar' : '▶️ Tocar música';
}
function stopPhotoMusic() {
  photoMusicSeq += 1;
  photoMusicAudio.pause();
  photoMusicCurrentId = null;
  updatePhotoMusicBtn();
}
async function playPhotoMusic(photo) {
  if (!photo || !photo.music) return;
  // Nunca atrapalhar chamada: em videochamada/busca, só o botão fica.
  if (state.inCall || state.searching || state.incomingCallId) { updatePhotoMusicBtn(); return; }
  const seq = ++photoMusicSeq;
  photoMusicCurrentId = photo.id;
  photoMusicStoppedId = null;
  try {
    let clip = photoMusicClipCache.get(photo.id);
    if (!clip) {
      const data = await api(`/api/photos/${photo.id}/music`);
      clip = data.music && data.music.clip ? data.music : null;
      if (clip) photoMusicClipCache.set(photo.id, clip);
    }
    if (seq !== photoMusicSeq || !clip) return; // já trocou de foto
    // Não tocar duas músicas juntas: pausa a do aparelho (aba Músicas).
    if (!musicAudio.paused && !musicAudio.ended) pauseMusicForCall('');
    stopPhotoMusicPreview();
    if (photoMusicAudio.src !== clip.clip) photoMusicAudio.src = clip.clip;
    photoMusicAudio.currentTime = 0;
    await photoMusicAudio.play();
  } catch { /* autoplay barrado ou sem rede: botão ▶️ fica pra pessoa tocar */ }
  updatePhotoMusicBtn();
}
$('photos-viewer-music-btn').addEventListener('click', () => {
  const v = state.photosViewer;
  if (!v || !v.photos[v.index]) return;
  if (!photoMusicAudio.paused && !photoMusicAudio.ended) {
    photoMusicStoppedId = v.photos[v.index].id;
    stopPhotoMusic();
  } else {
    playPhotoMusic(v.photos[v.index]);
  }
});
photoMusicAudio.addEventListener('ended', updatePhotoMusicBtn);
photoMusicAudio.addEventListener('pause', updatePhotoMusicBtn);
photoMusicAudio.addEventListener('play', updatePhotoMusicBtn);

// Perfil do contato (ideia do wilton, 2026-12-10): clicar no nome/foto
// nos contatos abre o perfil completo — foto grande com borda, apelido,
// frase, nível, status, ouvindo agora com 🔥, signo (só o signo, nunca
// a data) e as fotos da galeria/status navegáveis. Só contato mútuo
// aceito: o servidor recusa pendente/estranho com 403.
async function openContactProfile(userId) {
  // Entra no histórico já na abertura: voltar durante o carregamento
  // fecha o perfil em vez de sair do app.
  if (!navRestoring) navPushSnapshot({ profileId: userId });
  try {
    const data = await api(`/api/profile/${userId}`);
    // Voltou antes de carregar: não reabre o perfil por cima da tela atual.
    if (navStack[navPos] && navStack[navPos].profileId !== String(userId)) return;
    if (data.isSelf && state.me && data.user) {
      state.me.coverPhoto = data.user.coverPhoto || '';
      state.me.coverBackground = data.user.coverBackground || '';
    }
    state.contactProfile = { user: data.user, photos: data.photos || [],
      gallery: data.gallery || [], statusPhotos: data.status || [],
      statusVideos: data.statusVideos || [],
      access: data.access || (data.isContact ? 'contact' : data.isFollowing ? 'follower' : 'public'),
      locked: data.locked || null, isContact: !!data.isContact,
      isFollowing: !!data.isFollowing, bellOn: !!data.bellOn,
      isSelf: !!data.isSelf };
    if (state.contactProfile.user) state.contactProfile.user.bellOn = !!data.bellOn;
    renderContactProfile();
    $('contact-profile').classList.remove('hidden');
    if (!navRestoring) navReplaceSnapshot({ profileId: userId });
    const card = document.querySelector('#contact-profile .card');
    if (card) card.scrollTop = 0;
  } catch (ex) {
    toast(ex.message);
    if (!navRestoring && navStack[navPos]
        && navStack[navPos].profileId === String(userId)
        && !navVisible('contact-profile')) {
      navReplaceSnapshot({ profileId: null });
    }
  }
}
function closeContactProfile(opts = {}) {
  const wasOpen = navVisible('contact-profile');
  state.contactProfile = null;
  state.coverOptionsOpen = false;
  $('contact-profile').classList.add('hidden');
  if (wasOpen && !opts.keepNav) navReplaceSnapshot({ profileId: null });
}
// Design do perfil aprovado pelo wilton (2026-12-10), igual à
// amostra: cabeçalho com capa/moldura, foto grande, nome com barra,
// nível, seguidores/seguindo/chamas, botões ➕ Adicionar e 🔥 Seguir.
// Seguidor/estranho (perfil público básico) vê fotos públicas e as
// seções de status, música e signo com cadeado 🔒 — "Só contato vê
// — toque em ➕ pra pedir". Contato aceito vê tudo liberado ✅.
function profileAddButtonHtml(p) {
  if (!p || (state.me && p.id === state.me.id)) return '';
  if (p.contactStatus === 'accepted' || p.isContact) {
    return `<button type="button" class="btn" disabled title="${ADD_CONTACT_TITLE}">➕ Já é contato</button>`;
  }
  if (p.contactStatus === 'pending-out') {
    return `<button type="button" class="btn" disabled title="${ADD_CONTACT_TITLE}">➕ Pedido enviado</button>`;
  }
  if (p.contactStatus === 'pending-in' && p.contactFriendshipId) {
    return `<button type="button" class="btn primary" data-profile-accept="${esc(p.contactFriendshipId)}" title="${ADD_CONTACT_TITLE}">➕ Aceitar pedido</button>`;
  }
  return `<button type="button" class="btn primary" data-profile-add="${esc(p.id)}" title="${ADD_CONTACT_TITLE}" aria-label="Adicionar contato">➕ Adicionar</button>`;
}
function lockedSectionHtml(icon, title, what) {
  return `<section class="profile-section profile-locked">
    <div class="profile-section-head"><h3>${icon} ${title}</h3><span class="profile-lock" aria-hidden="true">🔒</span></div>
    <div class="profile-locked-card">
      <div class="profile-locked-icon" aria-hidden="true">🔒</div>
      <strong>Conteúdo restrito</strong>
      <p>Só contato vê ${what} — toque em ➕ pra pedir.</p>
      <span class="profile-locked-badge">🔒 Bloqueado</span>
    </div>
  </section>`;
}
// Capa desenhada do perfil (pôr-do-sol original em SVG, sem foto de
// banco de imagem): céu laranja, sol, mar, morros e prédios com
// janelinhas acesas — igual ao clima da amostra aprovada.
const PROFILE_COVER_SVG = `<svg viewBox="0 0 440 170" preserveAspectRatio="xMidYMid slice" aria-hidden="true" focusable="false">
  <defs>
    <linearGradient id="pc-sky" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#123a4a"/><stop offset=".45" stop-color="#7c3a2d"/>
      <stop offset=".78" stop-color="#e86a17"/><stop offset="1" stop-color="#ffb347"/>
    </linearGradient>
    <linearGradient id="pc-sea" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#f59e0b"/><stop offset="1" stop-color="#0b3d44"/>
    </linearGradient>
    <radialGradient id="pc-sun" cx=".5" cy=".5" r=".5">
      <stop offset="0" stop-color="#fff7d6"/><stop offset=".55" stop-color="#ffd54d"/>
      <stop offset="1" stop-color="#ff9100" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect width="440" height="118" fill="url(#pc-sky)"/>
  <circle cx="322" cy="104" r="52" fill="url(#pc-sun)"/>
  <circle cx="322" cy="104" r="17" fill="#ffe9a8"/>
  <rect y="112" width="440" height="58" fill="url(#pc-sea)"/>
  <g stroke="#ffd54d" stroke-width="2" stroke-linecap="round" opacity=".65">
    <path d="M292 124h60M302 134h42M310 144h28M296 154h50"/>
  </g>
  <path d="M0 118 L70 88 L150 106 L215 92 L300 112 L440 100 L440 170 L0 170 Z" fill="#0a2e35" opacity=".82"/>
  <path d="M0 170 L0 138 L60 122 L130 140 L210 126 L300 146 L370 132 L440 146 L440 170 Z" fill="#04181d"/>
  <g fill="#06222a">
    <rect x="18" y="104" width="20" height="42"/><rect x="44" y="94" width="16" height="52"/>
    <rect x="66" y="110" width="24" height="36"/><rect x="96" y="100" width="15" height="46"/>
    <rect x="352" y="108" width="22" height="40"/><rect x="380" y="98" width="16" height="50"/>
    <rect x="402" y="114" width="26" height="34"/>
  </g>
  <g fill="#ffd54d">
    <rect x="24" y="112" width="3" height="4"/><rect x="31" y="122" width="3" height="4"/>
    <rect x="49" y="104" width="3" height="4"/><rect x="49" y="116" width="3" height="4"/>
    <rect x="74" y="118" width="3" height="4"/><rect x="82" y="128" width="3" height="4"/>
    <rect x="101" y="110" width="3" height="4"/><rect x="358" y="116" width="3" height="4"/>
    <rect x="366" y="126" width="3" height="4"/><rect x="386" y="108" width="3" height="4"/>
    <rect x="410" y="122" width="3" height="4"/><rect x="418" y="132" width="3" height="4"/>
  </g>
  <g fill="#eafff8" opacity=".8">
    <circle cx="40" cy="22" r="1.4"/><circle cx="120" cy="14" r="1.1"/>
    <circle cx="205" cy="26" r="1.3"/><circle cx="388" cy="18" r="1.2"/>
  </g>
</svg>`;
// Capa do perfil escolhida pela pessoa (wilton, 2026-12-10): foto
// própria (comprimida no aparelho), fundo do app ou o pôr-do-sol
// padrão desenhado. Quem visita o perfil (contato/seguidor) vê a capa.
function validCoverPhoto(v) {
  return typeof v === 'string' && v.length > 100 && v.length <= 1200 * 1024
    && /^data:image\/(png|jpe?g|webp);base64,[A-Za-z0-9+/=\s]+$/.test(v);
}
function profileCoverHtml(p) {
  const photo = p && validCoverPhoto(p.coverPhoto) ? p.coverPhoto : '';
  const bg = !photo && p && coverById(p.coverBackground) ? p.coverBackground : '';
  const inner = photo
    ? `<img loading="lazy" decoding="async" class="profile-cover-photo" src="${esc(photo)}" alt="" onerror="this.remove()">`
    : bg
      ? `<span class="profile-cover-bg bg-swatch bg-${bg}" aria-hidden="true"></span>`
      : PROFILE_COVER_SVG;
  return `<div class="profile-cover" aria-hidden="true">${inner}<span class="profile-cover-title">perfil</span></div>`;
}
// Opções da capa (perfil próprio e editor): foto própria livre pra
// todos, remover, voltar ao padrão, fundinho basiquinho/desenho de
// TROCA por chamas 🔁 (gasta do saldo, fica dela) ou capa realista
// prêmio por nível 🎯 (chegou no nível, ganhou). Seletor mostra
// preço, saldo e quanto falta.
function coverOptionsHtml() {
  if (!state.me) return '';
  const me = state.me;
  const hasPhoto = validCoverPhoto(me.coverPhoto);
  const currentBg = !hasPhoto && coverById(me.coverBackground) ? me.coverBackground : '';
  const isDefault = !hasPhoto && !currentBg;
  const optionHtml = (bg) => {
    const locked = !canUseCoverBackground(bg);
    const selected = currentBg === bg.id;
    const price = coverBackgroundFlames(bg);
    const missing = Math.max(0, price - myFlameBalance());
    const sub = selected ? '✅ Capa em uso'
      : !locked ? (bg.minLevel ? `${coverRequirementText(bg)} · liberado` : '✅ Sua · liberado')
      : seasonalInfo(bg) && myOwnedCovers().includes(bg.id) ? `${seasonalInfo(bg).icon} Sua · libera ${seasonalInfo(bg).short}`
      : bg.missionOnly ? `🔒 ${coverRequirementText(bg)}`
      : bg.premium ? `🔒 ${coverRequirementText(bg)}`
      : bg.minLevel ? `🔒 ${coverRequirementText(bg)}`
      : missing > 0 ? `🔒 Faltam ${missing} 🔥 · troca: ${price}`
      : `🔁 Trocar por ${price} 🔥`;
    return `
    <button type="button" class="background-option${selected ? ' selected' : ''}${locked ? ' locked' : ''}"
      data-cover-background="${bg.id}" aria-pressed="${selected}"
      title="${esc(bg.label)} — ${locked ? 'requisito: ' + coverRequirementText(bg) : 'liberado'}">
      <span class="bg-swatch bg-${bg.id}" aria-hidden="true"></span>
      <span class="background-name">${bg.icon} ${bg.label}</span>
      <span class="background-sub">${sub}</span>
    </button>`;
  };
  const basicOptions = BACKGROUNDS.map(optionHtml).join('');
  const desenhoOptions = COVER_ART.filter((c) => c.category === 'desenho').map(optionHtml).join('');
  const realistaOptions = COVER_ART.filter((c) => c.category === 'realista').map(optionHtml).join('');
  const premiumOptions = COVER_ART.filter((c) => c.category === 'premium').map(optionHtml).join('');
  return `<div class="cover-options" role="group" aria-label="Opções da capa do perfil">
    <h3>🖼️ Capa do perfil</h3>
    <p class="muted">Foto própria é livre pra todo mundo 📷. Capa basiquinha e de desenho é <strong>troca por chamas 🔁</strong>: ganhou fogos, troca pelo item e ele fica seu pra sempre. Capa <strong>realista é prêmio por nível 🎯</strong> — chegou no nível, ganhou e escolhe. Seu saldo trocável é <strong>🔁 ${myFlameBalance()} ${myFlameBalance() === 1 ? 'chama' : 'chamas'}</strong> (total recebido: 🔥 ${myFlames()}) e você está no <strong>nível ${myLevel()} · ${COVER_LEVEL_NAMES[myLevel()]}</strong>. Quem visita seu perfil vê a capa. 📣</p>
    <div class="row wrap cover-options-actions">
      <button type="button" class="btn primary" data-camera-for="cover">📷 Tirar foto</button>
      <label class="btn file-btn">🖼️ Galeria<input class="input-cover-photo" type="file" accept="image/*" hidden></label>
      ${hasPhoto ? '<button type="button" class="btn" data-cover-remove>🗑️ Remover foto</button>' : ''}
      <button type="button" class="btn" data-cover-default ${isDefault ? 'disabled' : ''}>🌇 ${isDefault ? 'Padrão em uso' : 'Voltar ao padrão'}</button>
    </div>
    <p class="cover-section-title">🎨 Desenho e anime <span>troca por chamas 🔁</span></p>
    <div class="background-picker cover-bg-picker">${desenhoOptions}</div>
    <p class="cover-section-title">📸 Realistas <span>prêmio por nível 🎯</span></p>
    <div class="background-picker cover-bg-picker">${realistaOptions}</div>
    <p class="cover-section-title">👑 Premium <span>Loja · avulsa ou no pacote</span></p>
    <div class="background-picker cover-bg-picker">${premiumOptions}</div>
    <p class="cover-section-title">🌈 Fundinhos basiquinhos <span>troca por chamas 🔁</span></p>
    <div class="background-picker cover-bg-picker">${basicOptions}</div>
  </div>`;
}
function renderCoverPicker() {
  const box = $('cover-picker');
  if (box && state.me) box.innerHTML = coverOptionsHtml();
}
// Prévia imediata + salvamento; se o servidor recusar, volta atrás.
async function saveCover(body, successMsg) {
  if (!state.me) return;
  const prev = { coverPhoto: state.me.coverPhoto || '', coverBackground: state.me.coverBackground || '' };
  const next = {
    coverPhoto: body.coverPhoto || '',
    coverBackground: body.coverPhoto ? '' : (body.coverBackground || ''),
  };
  const applyLocal = (cover) => {
    state.me.coverPhoto = cover.coverPhoto;
    state.me.coverBackground = cover.coverBackground;
    const cp = state.contactProfile;
    if (cp && cp.user && cp.user.id === state.me.id) {
      cp.user.coverPhoto = cover.coverPhoto;
      cp.user.coverBackground = cover.coverBackground;
      renderContactProfile();
    }
    renderCoverPicker();
  };
  applyLocal(next);
  try {
    const data = await api('/api/me', { method: 'PATCH', body });
    state.me = { ...state.me, ...data.user };
    applyLocal({ coverPhoto: state.me.coverPhoto || '', coverBackground: state.me.coverBackground || '' });
    renderMe();
    toast(successMsg);
  } catch (ex) {
    applyLocal(prev);
    toast(ex.message);
  }
}
async function chooseCoverBackground(bg) {
  if (!bg || !state.me) return;
  if (seasonalInfo(bg) && myOwnedCovers().includes(bg.id) && !canUseCoverBackground(bg)) {
    toast(`${seasonalInfo(bg).icon} A capa ${bg.label} já é sua! É de época: libera de ${seasonalInfo(bg).long}. wilton, Ana e VIPs usam sempre!`);
    return;
  }
  if (!canUseCoverBackground(bg)) {
    if (bg.missionOnly) { toast(`🔒 Capa ${bg.label} é do Pacote Primavera 🌸🦋, só por missão: ${PRIMAVERA_MISSION_TEXT} (${primaveraProgressText()}). Não vende nem troca por chamas!`); return; }
    if (bg.premium) { toast(bg.packOnly ? `🔒 Capa ${bg.label} só vem no 🌌 Pacote Galáxia Premium completo (tema + borda + barra + capa), na 🛒 Loja. Não vende separada!` : `🔒 Capa ${bg.label}: ${bg.price} na Loja${bg.pack ? ` ou no ${bg.pack} completo` : ''} 🎌`); return; }
    if (bg.minLevel) {
      toast(`🔒 A capa ${bg.label} é prêmio do nível ${bg.minLevel} (${COVER_LEVEL_NAMES[bg.minLevel]}) 🎯 (você está no nível ${myLevel()}). Faça missões pra subir e liberar — não precisa comprar!`);
      return;
    }
    // Capa básica é TROCA 🔁: confirma antes de gastar as chamas.
    const price = coverBackgroundFlames(bg);
    const balance = myFlameBalance();
    if (balance < price) {
      toast(`🔒 Faltam ${price - balance} chamas 🔥 pra trocar pela capa ${bg.label} (troca: ${price}, seu saldo trocável: ${balance}). Ganhe chamas na sua música! 🔁`);
      return;
    }
    if (!confirm(`Trocar ${price} chamas 🔥 pela capa ${bg.label}?\nSeu saldo trocável vai de ${balance} para ${balance - price}. A capa fica sua pra sempre. 🔁`)) return;
    try {
      const data = await api('/api/covers/exchange', { method: 'POST', body: { coverId: bg.id } });
      if (data.user) state.me = { ...state.me, ...data.user };
      if (typeof data.flameBalance === 'number') state.me.flameBalance = data.flameBalance;
      if (Array.isArray(data.ownedCovers)) state.me.ownedCovers = data.ownedCovers;
      renderCoverPicker();
      toast(`🔁 Troca feita! Capa ${bg.label} é sua. Saldo trocável: ${myFlameBalance()} 🔥`);
      if (seasonalInfo(bg) && !canUseCoverBackground(bg)) {
        toast(`${seasonalInfo(bg).icon} Capa ${bg.label} guardada: ela libera de ${seasonalInfo(bg).long}!`);
        return;
      }
    } catch (ex) {
      toast(ex.message);
      return;
    }
  }
  saveCover({ coverBackground: bg.id }, `Capa ${bg.label} em uso! 🖼️`);
}
async function uploadCoverPhoto(file) {
  if (!file || !state.me) return;
  if (!/^image\//.test(file.type || '')) {
    toast('Escolha uma imagem pra capa (JPG, PNG ou WebP). 🖼️');
    return;
  }
  try {
    const dataUrl = await resizeCoverImage(file);
    saveCover({ coverPhoto: dataUrl }, 'Foto da capa em uso! 🖼️📷');
  } catch { toast('Não consegui ler essa foto. Tente outra. 🖼️'); }
}
// Comprime a foto da capa no aparelho: corta o centro no formato
// largo da capa (2,4:1) e reduz até caber no limite do servidor.
function resizeCoverImage(file) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      try {
        const attempts = [[1200, 0.82], [1000, 0.72], [800, 0.62]];
        let out = '';
        for (const [maxW, quality] of attempts) {
          const targetH = Math.round(maxW / 2.4);
          const scale = Math.max(maxW / img.width, targetH / img.height);
          const sw = Math.min(img.width, Math.round(maxW / scale));
          const sh = Math.min(img.height, Math.round(targetH / scale));
          const sx = Math.round((img.width - sw) / 2);
          const sy = Math.round((img.height - sh) / 2);
          const canvas = document.createElement('canvas');
          canvas.width = Math.min(maxW, sw);
          canvas.height = Math.round(canvas.width / 2.4);
          canvas.getContext('2d').drawImage(img, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
          out = canvas.toDataURL('image/jpeg', quality);
          if (out.length <= 1100 * 1024) break;
        }
        URL.revokeObjectURL(img.src);
        resolve(out);
      } catch (ex) { reject(ex); }
    };
    img.onerror = reject;
    img.src = URL.createObjectURL(file);
  });
}
// Cartão de estado vazio bonito (ícone em círculo + título + dica),
// no lugar do texto solto que o wilton achou sem graça no print.
function profileEmptyCard(icon, title, sub) {
  return `<div class="profile-empty-card">
    <span class="profile-empty-icon" aria-hidden="true">${icon}</span>
    <span class="profile-empty-text"><strong>${title}</strong><small>${sub}</small></span>
  </div>`;
}
// Botãozinho discreto de editar/adicionar nas bordinhas do perfil
// próprio (só o dono vê): ✏️ editar, ➕ adicionar.
function selfEditBtn(action, icon, label, cls = '') {
  return `<button type="button" class="profile-edit-btn ${cls}" data-self-edit="${action}"
    title="${label}" aria-label="${label}">${icon}</button>`;
}
function renderContactProfile() {
  const cp = state.contactProfile;
  if (!cp || !cp.user) return;
  const p = cp.user;
  const isSelf = cp.isSelf || (state.me && p.id === state.me.id);
  const isContact = isSelf || cp.isContact || p.isContact;
  const locked = cp.locked || { status: !isContact, music: !isContact, zodiac: !isContact };
  const gallery = cp.gallery && cp.gallery.length ? cp.gallery : cp.photos.filter((ph) => ph.inGallery);
  const statusPhotos = cp.statusPhotos && cp.statusPhotos.length ? cp.statusPhotos : cp.photos.filter((ph) => ph.isStatus);
  const hasStatus = statusPhotos.length > 0;
  const thumbHtml = (ph) => {
    const i = cp.photos.indexOf(ph);
    return `<button type="button" class="contact-profile-thumb" data-profile-photo="${i}" aria-label="Ver foto de ${esc(p.nickname)}">
      <img loading="lazy" decoding="async" src="${esc(ph.image)}" alt="">
      ${ph.isStatus ? '<span class="contact-profile-badge">⏳ Status 24h</span>' : ''}
      ${ph.music ? `<span class="photo-music-badge" title="Foto com música">🎵 ${esc(ph.music.title)}${ph.music.artist ? ' — ' + esc(ph.music.artist) : ''}</span>` : ''}
    </button>`;
  };
  const gridHtml = (list) => `<div class="contact-profile-grid">${list.map(thumbHtml).join('')}</div>`;
  const z = p.zodiac;
  // Seções em cartões como na amostra aprovada (wilton, 2026-12-10):
  // título forte à esquerda, detalhe à direita, conteúdo em cartão
  // escuro — nada de texto solto, nem quando está vazio.
  const sectionHead = (title, sub, right) => `<div class="profile-section-head">
      <h3>${title}${sub ? ` <span class="muted">${sub}</span>` : ''}</h3>${right || ''}</div>`;
  const zodiacSection = locked.zodiac
    ? lockedSectionHtml('✨', 'Signo', 'o signo')
    : `<section class="profile-section">${sectionHead('✨ Signo', '', isSelf ? selfEditBtn('signo', '✏️', 'Editar signo e aniversário', 'section') : '')}${z
        ? `<div class="profile-info-card contact-profile-zodiac">${artImg(z.file, `${z.emoji} ${z.name}`)}
           <span class="profile-info-text"><strong>${esc(z.emoji)} ${esc(z.name)}</strong>
           <small>Signo de ${esc(p.nickname)} · a data nunca aparece 🎂</small></span></div>`
        : profileEmptyCard('🎂', 'Signo ainda não informado', isSelf
          ? 'Toque no ✏️ e coloque seu aniversário pra ganhar seu signo de presente.'
          : 'Ainda não informou a data de aniversário.')}</section>`;
  // Quadrado da música ao lado da grade de fotos (wilton, 2026-12-10).
  const musicSection = locked.music
    ? `<section class="profile-section profile-locked profile-music-section">
        <div class="profile-section-head"><h3>🎵 Música</h3><span class="profile-lock" aria-hidden="true">🔒</span></div>
        <div class="profile-locked-card profile-music-square">
          <div class="profile-locked-icon" aria-hidden="true">🔒</div>
          <strong>Conteúdo restrito</strong>
          <p>Só contato vê o que a pessoa está ouvindo — toque em ➕ pra pedir.</p>
          <span class="profile-locked-badge">🔒 Bloqueado</span>
        </div>
      </section>`
    : `<section class="profile-section profile-music-section">${sectionHead('🎵 Música', '',
        `${p.nowPlaying ? '<span class="profile-eq" aria-hidden="true"><i></i><i></i><i></i><i></i></span>' : ''}${isSelf ? selfEditBtn('music', '➕', 'Adicionar música', 'section') : ''}`)}${p.nowPlaying
        ? `<div class="profile-music-square contact-profile-music">
           <span class="profile-music-cover" aria-hidden="true">🎵</span>
           <span class="profile-music-title-row"><strong>${esc(p.nowPlaying)}</strong>${isSelf ? '' : listenPlayBtn(p)}</span>
           <small>🎵 ouvindo agora · só contato vê${isSelf ? '' : ' · toque ▶ pra ouvir junto'}</small>
           ${isSelf ? '' : `<span class="row"><button type="button" class="btn small flame-btn" data-flame="${p.id}" aria-label="Dar chama na música de ${esc(p.nickname)}">🔥 Curtir música</button></span>`}</div>`
        : `<div class="profile-music-square profile-music-empty">
           <span class="profile-empty-icon" aria-hidden="true">🎵</span>
           <strong>Não está ouvindo nada agora</strong>
           <small>${isSelf ? 'Toque no ➕ e coloque suas músicas pra tocar.' : 'Quando tocar uma música, aparece aqui pra contato.'}</small>
          </div>`}</section>`;
  const statusSection = locked.status
    ? lockedSectionHtml('⏳', 'Status', 'o status de 24 horas')
    : `<section class="profile-section">${sectionHead('⏳ Status', hasStatus ? 'visível agora' : '',
        isSelf ? selfEditBtn('status-photo', '➕', 'Adicionar status de 24 horas', 'section') : '')}${hasStatus
        ? `<button type="button" class="profile-info-card profile-status-card" data-profile-photo="${cp.photos.indexOf(statusPhotos[0])}" aria-label="Ver status de ${esc(p.nickname)}">
           <img loading="lazy" decoding="async" src="${esc(statusPhotos[0].image)}" alt="">
           <span class="profile-info-text"><strong>Status de 24h ⏳</strong>
           <small>Apenas contatos · toque pra ver</small></span>
           <span class="profile-status-eye" aria-hidden="true">👁️</span></button>
           ${statusPhotos.length > 1 ? gridHtml(statusPhotos.slice(1)) : ''}`
        : profileEmptyCard('⏳', 'Sem status no ar agora', isSelf
          ? 'Toque no ➕ e poste um status de 24 horas.'
          : 'Quando postar um status, aparece aqui pra contato.')}</section>`;
  const photosSection = `<section class="profile-section">${sectionHead(`📷 ${isContact ? 'Fotos' : 'Fotos públicas'}`, '',
      `${gallery.length ? `<span class="profile-section-link">${gallery.length} ${gallery.length === 1 ? 'foto' : 'fotos'} ›</span>` : ''}${isSelf ? selfEditBtn('photos', '➕', 'Adicionar foto', 'section') : ''}`)}${gallery.length
    ? gridHtml(gallery)
    : (isContact || p.isFollowing
      ? profileEmptyCard('📷', 'Ainda não postou fotos na galeria', isSelf
        ? 'Toque no ➕ e poste sua primeira foto.'
        : 'As fotos públicas aparecem aqui.')
      : profileEmptyCard('👥', 'Fotos públicas', 'Siga para ver as fotos públicas dessa pessoa.'))}</section>`;
  const accessBanner = isSelf
    ? `<p class="profile-access-banner">🪞 Seu perfil — toque nos ✏️/➕ nas bordinhas pra editar. Seus contatos veem tudo liberado; seguidor vê só o básico com cadeado. 🔐 Seus pontos: <strong>${p.points ?? (state.me ? state.me.points || 0 : 0)}</strong> (só você vê).</p>`
    : isContact
      ? '<p class="profile-access-banner ok">✅ Contato aceito — tudo liberado: status, música, signo e fotos.</p>'
      : '<p class="profile-access-banner">👁️ Perfil público básico — seguidor vê foto, nome, nível e fotos públicas. O resto é só pra contato.</p>';
  $('contact-profile-body').innerHTML = `
  <div class="profile-sheet ${cardFrameClass(p)}">
    <div class="contact-profile-head ${cardFrameClass(p)}">
      ${profileCoverHtml(p)}
      ${isSelf ? `<button type="button" class="profile-cover-edit" data-self-edit="cover"
        title="Editar capa do perfil"
        aria-label="Editar capa do perfil">✏️ Capa</button>` : ''}
      ${isSelf ? ownProfilePaletteHtml() : ''}
      <div class="profile-head-row">
        <div class="profile-avatar-wrap">
          <div class="avatar big contact-profile-avatar ${levelClass(p)}${hasStatus ? ' has-status' : ''}">${avatarHtml(p)}</div>
          <span class="profile-flame-badge" aria-hidden="true">🔥</span>
          ${isSelf ? selfEditBtn('photo', '✏️', 'Trocar foto de exibição', 'avatar-corner') : ''}
          ${isSelf ? selfEditBtn('border', '✏️', 'Editar borda da foto', 'avatar-border-corner') : ''}
        </div>
        <div class="profile-head-info">
          <div class="contact-profile-name">${nameHtml(p)}${isSelf ? selfEditBtn('name', '✏️', 'Editar apelido') : ''}</div>
          <div class="contact-profile-chips">${levelChipHtml(p)}<span class="sub"><span class="dot ${esc(p.status)}"></span> ${esc(statusLabel(p.status))}</span>${isSelf ? selfEditBtn('presence', '✏️', 'Editar status de presença') : ''}</div>
          ${p.phrase
            ? `<p class="contact-profile-phrase">💭 ${esc(p.phrase)}${isSelf ? selfEditBtn('phrase', '✏️', 'Editar frase de status') : ''}</p>`
            : (isSelf ? `<p class="contact-profile-phrase"><button type="button" class="profile-add-link" data-self-edit="phrase">➕ Adicionar frase</button></p>` : '')}
          ${p.city
            ? `<p class="contact-profile-city">📍 ${esc(p.city)}${isSelf ? selfEditBtn('city', '✏️', 'Editar cidade') : ''}</p>`
            : (isSelf ? `<p class="contact-profile-city"><button type="button" class="profile-add-link" data-self-edit="city">➕ Adicionar cidade 📍</button></p>` : '')}
        </div>
      </div>
      <div class="profile-stats">
        <div><strong>${p.followersCount || 0}</strong><span>${p.followersCount === 1 ? 'seguidor' : 'seguidores'}</span></div>
        <div><strong>${p.followingCount || 0}</strong><span>seguindo</span></div>
        <div><strong>🔥 ${p.flames || 0}</strong><span>${p.flames === 1 ? 'chama' : 'chamas'}</span></div>
      </div>
      ${accessBanner}
      ${isSelf ? `<div class="row contact-profile-actions self-profile-actions">
        <button type="button" class="btn small" data-self-edit="border">⭕ Borda</button>
        <button type="button" class="btn small" data-self-edit="cover">🖼️ Capa</button>
        <button type="button" class="btn small" data-self-edit="frame">🖼️ Moldura</button>
        <button type="button" class="btn small" data-self-edit="bar">🏷️ Barra do nome</button>
        <button type="button" class="btn small" data-self-edit="background">🎨 Fundo</button>
        <button type="button" class="btn small primary" data-self-edit="profile">✏️ Editar perfil e ajustes</button>
      </div>` : isContact ? `<div class="row contact-profile-actions">
        <button type="button" class="btn primary" data-profile-message="${p.id}">💬 Mensagem</button>
        ${followButtonHtml(p)}
        ${bellButtonHtml(p)}
      </div>
      <div class="row contact-profile-actions">
        <button type="button" class="btn" data-profile-call="${p.id}" ${p.online ? '' : 'disabled'}>🎥 Chamar</button>
        ${profileAddButtonHtml(p)}
      </div>
      ${p.online ? '' : '<p class="muted">Offline agora — a mensagem chega quando entrar. 💬</p>'}` : `<div class="row contact-profile-actions">
        ${profileAddButtonHtml(p)}
        ${followButtonHtml(p)}
        ${bellButtonHtml(p)}
      </div>`}
    </div>
    <div class="profile-sections">
    ${photosSection}${statusSection}${musicSection}
    ${zodiacSection}
    </div>
  </div>`;
}
async function addContactFromProfile(userId, btn) {
  if (!userId) return;
  if (btn) btn.disabled = true;
  try {
    const data = await api('/api/contacts/request-user', { method: 'POST', body: { userId } });
    const cp = state.contactProfile;
    if (cp && cp.user.id === userId) {
      cp.user.contactStatus = data.status || 'pending-out';
      cp.user.contactFriendshipId = data.friendshipId || cp.user.contactFriendshipId;
      cp.user.isContact = data.status === 'accepted';
      cp.isContact = cp.user.isContact;
      renderContactProfile();
    }
    toast(data.status === 'accepted' ? 'Vocês já são contatos! 👥'
      : data.status === 'pending-in' ? 'Essa pessoa já te mandou pedido — aceita aí no ➕! 👥'
      : 'Pedido enviado! A pessoa precisa aceitar. 📣');
    loadContacts();
  } catch (ex) {
    toast(ex.message);
    renderContactProfile();
  }
}
$('contact-profile-back').addEventListener('click', () =>
  navBackOr(closeContactProfile,
    (cur, prev) => !!cur.profileId && cur.profileId !== prev.profileId));
// ✏️/➕ do perfil próprio levam às telas existentes de edição.
function handleSelfEdit(action) {
  const editorTargets = {
    photo: 'profile-avatar-preview',
    phrase: 'profile-phrase', presence: 'profile-status', city: 'profile-city',
    signo: 'profile-birth', frame: 'card-frame-picker',
    bar: 'name-bar-picker', background: 'background-picker',
    profile: null,
  };
  // Lápis de nome/borda/capa: só a aba daquela opção (wilton,
  // 2026-12-14), sem abrir a edição toda.
  const focusedTabs = { name: 'name', border: 'border', cover: 'cover' };
  if (action === 'photos' || action === 'status-photo') {
    closeContactProfile();
    switchTab('photos');
    toast(action === 'status-photo'
      ? 'Poste a foto com "Status de 24 horas" marcado. ⏳'
      : 'Toque em Postar foto pra adicionar na galeria. 📷');
    return;
  }
  if (action === 'music') {
    closeContactProfile();
    switchTab('music');
    toast('Toque em 📁 Puxar minhas músicas pra ele encontrar tudo sozinho. 🎵');
    return;
  }
  if (action in focusedTabs || action in editorTargets) {
    state.returnToOwnProfile = true;
    const ownId = state.contactProfile && state.contactProfile.user.id;
    closeContactProfile({ keepNav: true });
    openProfileEditor(editorTargets[action] || null, focusedTabs[action] || null);
    // O perfil próprio fica embaixo do editor no histórico:
    // voltar/fechar o editor retorna pra ele.
    if (ownId) navReplaceSnapshot({ profileId: ownId });
  }
}
$('contact-profile').addEventListener('click', (e) => {
  if (e.target === $('contact-profile')) {
    navBackOr(closeContactProfile,
      (cur, prev) => !!cur.profileId && cur.profileId !== prev.profileId);
    return;
  }
  const paletteToggle = e.target.closest('[data-palette-toggle]');
  if (paletteToggle) {
    state.profilePaletteOpen = state.profilePaletteOpen === false;
    renderContactProfile();
    return;
  }
  const paletteFrame = e.target.closest('[data-palette-frame]');
  if (paletteFrame) { chooseCardFrame(cardFrameById(paletteFrame.dataset.paletteFrame)); return; }
  const paletteBar = e.target.closest('[data-palette-bar]');
  if (paletteBar) { chooseNameBar(nameBarById(paletteBar.dataset.paletteBar)); return; }
  const selfEdit = e.target.closest('[data-self-edit]');
  if (selfEdit) { handleSelfEdit(selfEdit.dataset.selfEdit); return; }
  const thumb = e.target.closest('[data-profile-photo]');
  if (thumb && state.contactProfile) {
    openPhotosViewer(state.contactProfile.user.id, Number(thumb.dataset.profilePhoto));
    return;
  }
  const call = e.target.closest('[data-profile-call]');
  if (call && !call.disabled) { closeContactProfile(); inviteCall(call.dataset.profileCall, 'direct'); return; }
  const message = e.target.closest('[data-profile-message]');
  if (message) { closeContactProfile(); openConversation(message.dataset.profileMessage); return; }
  const add = e.target.closest('[data-profile-add]');
  if (add && !add.disabled) { addContactFromProfile(add.dataset.profileAdd, add); return; }
  const accept = e.target.closest('[data-profile-accept]');
  if (accept && !accept.disabled) {
    accept.disabled = true;
    api(`/api/contacts/${accept.dataset.profileAccept}/respond`, { method: 'POST', body: { accept: true } })
      .then(() => {
        toast('Agora vocês são contatos! 👥 Tudo liberado no perfil.');
        loadContacts(); loadMissions();
        if (state.contactProfile) openContactProfile(state.contactProfile.user.id);
      })
      .catch((ex) => { toast(ex.message); renderContactProfile(); });
  }
});
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  if (!$('photos-viewer').classList.contains('hidden')) {
    navBackOr(closePhotosViewer,
      (cur, prev) => !!cur.photosUserId && cur.photosUserId !== prev.photosUserId);
  } else if (!$('contact-profile').classList.contains('hidden')) {
    navBackOr(closeContactProfile,
      (cur, prev) => !!cur.profileId && cur.profileId !== prev.profileId);
  }
});
// Ver fotos de um contato (galeria + status vigente), com anterior/próxima.
async function openPhotosViewer(userId, startIndex = 0, forceFetch = false, mode = 'all') {
  if (!navRestoring) {
    navPushSnapshot({ photosUserId: userId, photosIndex: startIndex });
  }
  try {
    // Vindo do perfil aberto: reaproveita as fotos já carregadas.
    const cp = state.contactProfile;
    const data = mode !== 'status' && !forceFetch && cp && cp.user && cp.user.id === userId && cp.photos.length
      ? { user: cp.user, photos: cp.photos, statusPhrases: [], statusVideos: cp.statusVideos || [] }
      : await api(`/api/photos/user/${userId}`);
    if (mode === 'status') {
      // Status: fotos + frases + vídeos de status, mais novo primeiro.
      data.photos = [
        ...(data.status || data.photos.filter((x) => x.isStatus)),
        ...(data.statusPhrases || []),
        ...(data.statusVideos || []),
      ].sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
    }
    if (navStack[navPos] && navStack[navPos].photosUserId !== String(userId)) return;
    if (!data.photos.length) {
      toast(mode === 'status' ? 'Nenhum status vigente agora.' : 'Essa pessoa ainda não postou fotos.');
      if (!navRestoring && !navVisible('photos-viewer')) {
        navReplaceSnapshot({ photosUserId: null, photosIndex: 0 });
      }
      return;
    }
    state.photosViewer = { userId, nickname: data.user.nickname, user: data.user, photos: data.photos, mode,
      index: Math.max(0, Math.min(startIndex, data.photos.length - 1)) };
    $('photos-viewer').classList.remove('hidden');
    renderPhotosViewer();
  } catch (ex) {
    toast(ex.message);
    if (!navRestoring && !navVisible('photos-viewer')) {
      navReplaceSnapshot({ photosUserId: null, photosIndex: 0 });
    }
  }
}
function closePhotosViewer() {
  stopPhotoMusic();
  const viewerVideo = $('photos-viewer-video');
  if (viewerVideo) { viewerVideo.pause(); viewerVideo.removeAttribute('src'); viewerVideo.load(); }
  const viewerEnd = $('viewer-video-end');
  if (viewerEnd) viewerEnd.innerHTML = '';
  revokeVideoBlobUrls();
  state.photosViewer = null;
  $('photos-viewer').classList.add('hidden');
  navReplaceSnapshot({ photosUserId: null, photosIndex: 0 });
}
function renderPhotosViewer() {
  const v = state.photosViewer;
  if (!v || !v.photos.length) return;
  v.index = Math.max(0, Math.min(v.index, v.photos.length - 1));
  const p = v.photos[v.index];
  const isPhrase = p.kind === 'phrase';
  const isVideo = p.kind === 'video';
  $('photos-viewer-title').textContent = v.mode === 'status'
    ? `Status de ${v.nickname}` : `Fotos de ${v.nickname}`;
  $('photos-viewer-img').classList.toggle('hidden', isPhrase || isVideo);
  if (!isPhrase && !isVideo) $('photos-viewer-img').src = p.image;
  const viewerVideo = $('photos-viewer-video');
  viewerVideo.pause();
  viewerVideo.classList.toggle('hidden', !isVideo);
  const viewerEnd = $('viewer-video-end');
  if (viewerEnd) {
    viewerEnd.innerHTML = isVideo
      ? videoEndScreenHtml(v.user || { id: v.userId, nickname: v.nickname }, {
          itemKey: viewerItemKey(p, v.mode), liked: p.likedByMe,
          likesCount: p.likesCount, mine: state.me && v.userId === state.me.id,
          context: 'viewer' })
      : '';
  }
  if (isVideo) {
    viewerVideo.removeAttribute('src'); viewerVideo.load();
    loadVideoInto(viewerVideo, p.id).catch((ex) => toast(ex.message));
  } else if (viewerVideo.getAttribute('src')) {
    viewerVideo.removeAttribute('src'); viewerVideo.load();
  }
  $('photos-viewer-phrase').classList.toggle('hidden', !isPhrase);
  $('photos-viewer-phrase').textContent = isPhrase ? p.text : '';
  $('photos-viewer-caption').textContent = isPhrase ? '' : (p.caption || '');
  $('photos-viewer-meta').textContent = isVideo
    ? `🎬 Vídeo${p.isStatus ? ' · ⏳ Status 24h' : ''}${p.durationSeconds ? ` · ${videoFmtTime(p.durationSeconds)}` : ''} · ${dmTime(p.createdAt)}`
    : `${photoBadges(p)} · ${dmTime(p.createdAt)}`;
  renderViewerInteractions(p);
  // Música na foto: selo com o nome e toca ao abrir (botão pra parar).
  const musicBar = $('photos-viewer-music');
  if (p.music) {
    musicBar.classList.remove('hidden');
    $('photos-viewer-music-title').textContent = `🎵 ${p.music.title}${p.music.artist ? ' — ' + p.music.artist : ''}`;
    const jaTocando = photoMusicCurrentId === p.id && !photoMusicAudio.paused && !photoMusicAudio.ended;
    if (!jaTocando && photoMusicStoppedId !== p.id) playPhotoMusic(p);
    else updatePhotoMusicBtn();
  } else {
    musicBar.classList.add('hidden');
    stopPhotoMusic();
  }
  $('photos-counter').textContent = `${v.index + 1} de ${v.photos.length}`;
  $('photos-prev').disabled = v.index === 0;
  $('photos-next').disabled = v.index === v.photos.length - 1;
  // Anterior/próxima atualiza a entrada atual (voltar fecha a foto,
  // avançar reabre na mesma foto).
  if (!navRestoring && navVisible('photos-viewer')) {
    navReplaceSnapshot({ photosUserId: v.userId, photosIndex: v.index });
  }
}
// Barrinha do status/postagem: curtir ❤️, comentários e deixar
// mensagem pro dono (wilton, 2026-12-11).
function viewerItemKey(p, mode = 'all') {
  if (!p) return null;
  if (p.kind === 'phrase') return 'phrase:' + p.id;
  // Foto/vídeo na galeria/feed E no status: no visualizador de status
  // vale a chave de status (só contato); no perfil/galeria vale a
  // pública. Antes era sempre status primeiro: seguidor sem contato
  // mútuo curtia foto pública do perfil e levava erro (wilton,
  // 2026-12-11).
  if (p.kind === 'video') {
    if (mode === 'status' && p.isStatus) return 'vstatus:' + p.id;
    if (p.inFeed) return 'video:' + p.id;
    if (p.isStatus) return 'vstatus:' + p.id;
    return null;
  }
  if (mode === 'status' && p.isStatus) return 'status:' + p.id;
  if (p.inGallery) return 'photo:' + p.id;
  if (p.isStatus) return 'status:' + p.id;
  return null;
}
function viewerEndpoint(key) {
  return (key.startsWith('status:') || key.startsWith('phrase:') || key.startsWith('vstatus:'))
    ? '/api/status/' : '/api/feed/';
}
function renderViewerInteractions(p) {
  const box = $('viewer-interactions');
  const v = state.photosViewer;
  const key = viewerItemKey(p, v ? v.mode : 'all');
  box.classList.toggle('hidden', !key);
  if (!key) return;
  const likeBtn = $('viewer-like');
  likeBtn.textContent = `${p.likedByMe ? '❤️' : '🤍'} ${p.likesCount || 0}`;
  likeBtn.classList.toggle('primary', !!p.likedByMe);
  likeBtn.setAttribute('aria-pressed', p.likedByMe ? 'true' : 'false');
  $('viewer-comments-count').textContent = `💬 ${p.commentsCount || 0}`;
  $('viewer-delete-phrase').classList.toggle('hidden',
    !(p.kind === 'phrase' && state.me && p.ownerId === state.me.id));
  $('viewer-delete-video').classList.toggle('hidden',
    !(p.kind === 'video' && state.me && p.ownerId === state.me.id));
  $('viewer-comments').innerHTML = (p.comments || []).map((c) => `
    <div class="feed-comment">
      <span class="avatar mini ${levelClass(c.author)}">${avatarHtml(c.author)}</span>
      <span class="feed-comment-body">${nameHtml(c.author)} ${esc(c.text)}
        <span class="muted">${esc(dmTime(c.createdAt))}</span>
        ${(c.mine || c.canDelete) ? `<button type="button" class="btn small danger" data-viewer-del-comment="${esc(c.id)}">Apagar</button>` : ''}
      </span>
    </div>`).join('')
    || '<p class="muted">Nenhum comentário ainda. Deixa uma mensagem! 💬</p>';
}
function applyViewerInteraction(data) {
  const v = state.photosViewer;
  if (!v || !data) return;
  const p = v.photos[v.index];
  for (const k of ['likesCount', 'likedByMe', 'comments', 'commentsCount']) {
    if (data[k] !== undefined) p[k] = data[k];
  }
  renderViewerInteractions(p);
}
$('viewer-like').addEventListener('click', async () => {
  const v = state.photosViewer;
  if (!v) return;
  const p = v.photos[v.index];
  const key = viewerItemKey(p, v.mode);
  if (!key) return;
  const btn = $('viewer-like');
  btn.disabled = true;
  try {
    const data = await api(`${viewerEndpoint(key)}${encodeURIComponent(key)}/like`,
      { method: 'POST', body: { liked: !p.likedByMe }, idempotent: true });
    applyViewerInteraction(data);
    if (v.mode === 'status') loadFeed();
  } catch (ex) { toast(`Não deu pra curtir agora: ${ex.message}`); }
  btn.disabled = false;
});
$('viewer-comment-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const v = state.photosViewer;
  if (!v) return;
  const key = viewerItemKey(v.photos[v.index], v.mode);
  const input = $('viewer-comment-text');
  const text = input.value.trim();
  if (!key || !text) return;
  try {
    const data = await api(`${viewerEndpoint(key)}${encodeURIComponent(key)}/comments`,
      { method: 'POST', body: { text } });
    input.value = '';
    // Feed devolve o item inteiro; status devolve a interação.
    applyViewerInteraction(data.item || data);
    toast('Mensagem deixada! 💬');
    if (v.mode === 'status') loadFeed();
  } catch (ex) { toast(ex.message); }
});
$('viewer-comments').addEventListener('click', async (e) => {
  const btn = e.target.closest('[data-viewer-del-comment]');
  const v = state.photosViewer;
  if (!btn || !v) return;
  try {
    await api(`/api/feed/comments/${encodeURIComponent(btn.dataset.viewerDelComment)}`,
      { method: 'DELETE' });
    openPhotosViewer(v.userId, v.index, true, v.mode || 'all');
    if (v.mode === 'status') loadFeed();
  } catch (ex) { toast(ex.message); }
});
$('viewer-delete-phrase').addEventListener('click', async () => {
  const v = state.photosViewer;
  if (!v) return;
  const p = v.photos[v.index];
  if (!p || p.kind !== 'phrase') return;
  try {
    await api(`/api/status/phrase/${encodeURIComponent(p.id)}`, { method: 'DELETE' });
    toast('Frase apagada.');
    closePhotosViewer();
    loadFeed();
  } catch (ex) { toast(ex.message); }
});
$('viewer-delete-video').addEventListener('click', async () => {
  const v = state.photosViewer;
  if (!v) return;
  const p = v.photos[v.index];
  if (!p || p.kind !== 'video') return;
  try {
    await api(`/api/videos/${encodeURIComponent(p.id)}`, { method: 'DELETE' });
    toast('Vídeo apagado.');
    closePhotosViewer();
    loadFeed();
  } catch (ex) { toast(ex.message); }
});
$('photos-prev').addEventListener('click', () => { if (state.photosViewer) { state.photosViewer.index -= 1; renderPhotosViewer(); } });
$('photos-next').addEventListener('click', () => { if (state.photosViewer) { state.photosViewer.index += 1; renderPhotosViewer(); } });
$('photos-close').addEventListener('click', () =>
  navBackOr(closePhotosViewer,
    (cur, prev) => !!cur.photosUserId && cur.photosUserId !== prev.photosUserId));

// ---------- Radar ----------
function renderRadarAvailable() {
  const on = !!(state.me && state.me.radarOptIn);
  const toggle = $('radar-toggle');
  if (toggle) toggle.checked = on;
  const note = $('radar-available-note');
  if (note) note.textContent = on
    ? 'Ligado: você aparece pra quem está perto e pode receber chamada pelo radar. 📡'
    : 'Desligado: você some do radar e não recebe chamada de quem não é contato.';
}
$('radar-toggle').addEventListener('change', async (e) => {
  const on = e.target.checked;
  try {
    const data = await api('/api/me', { method: 'PATCH', body: { radarOptIn: on } });
    state.me = data.user;
    renderRadarAvailable();
    if (on) {
      await updateLocation();
      toast('📡 Disponível no radar! Quem estiver perto pode te chamar.');
    } else {
      toast('📡 Radar desligado: você sumiu e estranho não te liga. Só contato.');
    }
    refreshRadar();
  } catch (ex) { toast(ex.message); e.target.checked = !on; renderRadarAvailable(); }
});
$('radar-refresh').addEventListener('click', async () => {
  if (state.me.radarOptIn) await updateLocation();
  refreshRadar();
});
function updateLocation() {
  return new Promise((resolve) => {
    if (!navigator.geolocation) { $('radar-msg').textContent = 'Seu aparelho não liberou localização.'; return resolve(); }
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        try {
          await api('/api/location', { method: 'POST', body: { lat: pos.coords.latitude, lng: pos.coords.longitude } });
        } catch { /* segue */ }
        resolve();
      },
      () => { $('radar-msg').textContent = 'Permita a localização para usar o radar (só distância aproximada é mostrada).'; resolve(); },
      { timeout: 8000 }
    );
  });
}
async function refreshRadar() {
  try {
    const data = await api('/api/radar');
    if (data.radarOff) { $('radar-msg').textContent = 'Você está invisível no radar. Ligue o Disponível aqui em cima pra aparecer, ver quem está perto e receber chamada pelo radar.'; $('radar-list').innerHTML = ''; return; }
    if (data.needsLocation) { $('radar-msg').textContent = 'Preciso da sua localização aproximada para montar o radar.'; return; }
    $('radar-msg').textContent = data.people.length ? `${data.people.length} pessoa(s) por perto agora:` : 'Ninguém por perto no radar agora. Chame a galera! 📣';
    $('radar-list').innerHTML = data.people.map((p) => personHtml(p,
      followButtonHtml(p, true) + bellButtonHtml(p, true) + `<button class="btn small primary" data-call="${p.id}" data-call-mode="radar">🎥 Chamar</button>`,
      ` · 📍 ${esc(p.distanceBand)} · 👥 ${p.followersCount || 0}`, false, true, true)).join('');
  } catch (ex) { toast(ex.message); }
}

// ---------- WebSocket ----------
function connectWs() {
  if (state.ws) state.ws.close();
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  const ws = new WebSocket(`${proto}//${location.host}/ws?token=${encodeURIComponent(state.token)}`);
  state.ws = ws;
  ws.onopen = () => { loadContacts(); loadGroups(); if (!$('tab-live').classList.contains('hidden')) loadLives(); }; // servidor voltou: listas em dia
  ws.onmessage = (ev) => {
    let msg;
    try { msg = JSON.parse(ev.data); } catch { return; }
    handleWs(msg);
  };
  ws.onclose = (ev) => {
    if (state.listen.sessionId) finishListenTogether('offline', true);
    if (state.live.current) teardownLiveLocal('Conexão caiu: live encerrada e câmera/microfone liberados.');
    if (ev.code === 4001 || !state.token) return;
    setTimeout(() => { if (state.token) connectWs(); }, 2500); // reconecta sozinho
  };
}
function sendWs(obj) {
  if (state.ws && state.ws.readyState === WebSocket.OPEN) state.ws.send(JSON.stringify(obj));
}
function handleWs(msg) {
  switch (msg.type) {
    case 'owner:bug-alert': {
      if (state.me && state.me.isOwner) {
        renderBugBadge(msg.openCount);
        showFlameAlert('🐞 Bug avisado na Base 👑', { kind: 'bug' });
        loadOwnerBugAlerts();
      }
      break;
    }
    case 'presence:update':
      if (state.contactProfile && msg.user && msg.user.id === state.contactProfile.user.id) {
        state.contactProfile.user = { ...state.contactProfile.user, ...msg.user };
        const card = document.querySelector('#contact-profile .card');
        const scroll = card ? card.scrollTop : 0;
        renderContactProfile();
        if (card) card.scrollTop = scroll;
      }
      if (state.openConversation && msg.user && msg.user.id === state.openConversation.id) {
        state.openConversation = { ...state.openConversation, ...msg.user };
        renderDmHead(state.openConversation);
      }
      loadContacts();
      if (state.me.radarOptIn) refreshRadar();
      break;
    case 'contacts:changed':
      loadContacts();
      if (state.me.radarOptIn) refreshRadar();
      break;
    case 'flame:new': {
      const quem = msg.from ? msg.from.nickname : 'Um contato';
      const musica = msg.flame && msg.flame.song ? ` “${msg.flame.song}”` : '';
      queueToast(`🔥 ${quem} curtiu sua música${musica}`);
      notifyIfBackground('ChamaAí 📣', `🔥 ${quem} curtiu sua música${musica}`,
        { tag: 'chamaai-chama', data: { kind: 'flame' } });
      sounds.wink();
      if (navigator.vibrate) navigator.vibrate(80);
      loadFlames(); // numeração e lista em dia
      break;
    }
    case 'follow:new': {
      const quem = msg.from ? msg.from.nickname : 'Alguém';
      queueToast(`👥 ${quem} começou a te seguir! (${msg.followersCount || 0} ${msg.followersCount === 1 ? 'seguidor' : 'seguidores'})`);
      if (msg.frameMilestone) queueToast(`🖼️ Moldura ${msg.frameMilestone.label} liberada! Escolha no Perfil.`);
      notifyIfBackground('ChamaAí 📣', `👥 ${quem} começou a te seguir!`,
        { tag: 'chamaai-seguidor', data: { kind: 'mission' } });
      sounds.wink();
      loadMissions();
      break;
    }
    case 'missions:update':
      missionNoticeToasts(msg);
      loadMissions();
      loadContacts(); // minha borda/nível em dia
      break;
    case 'bell:post':
      missionNoticeToasts(msg);
      if (state.me && !$('tab-home').classList.contains('hidden')) loadFeed();
      break;
    case 'post:activity':
      missionNoticeToasts(msg);
      if (state.me && !$('tab-home').classList.contains('hidden')) loadFeed();
      break;
    case 'feed:changed':
      if (state.me && !$('tab-home').classList.contains('hidden')) loadFeed();
      break;
    case 'photos:changed':
      loadContacts({ quiet: true }); // indicador de status na lista
      if (state.me && msg.userId === state.me.id) loadMyPhotos({ quiet: true });
      if (state.contactProfile && msg.userId === state.contactProfile.user.id) {
        openContactProfile(msg.userId);
      }
      if (state.photosViewer && msg.userId === state.photosViewer.userId) {
        openPhotosViewer(msg.userId, state.photosViewer.index, true,
          state.photosViewer.mode || 'all');
      }
      break;
    case 'random:waiting':
      setStageText('Procurando alguém… 📡');
      break;
    case 'call:ringing':
      setStageText('Chamando… tocando do outro lado 📣');
      break;
    case 'call:incoming': {
      state.incomingCallId = msg.callId;
      state.incomingCallKind = msg.kind === 'voice' ? 'voice' : 'video';
      const voice = state.incomingCallKind === 'voice';
      $('incoming-call-title').textContent = voice ? 'Ligação recebida 📞' : 'Chamada de vídeo recebida 🎥';
      $('incoming-call-from').textContent = voice
        ? `${msg.from.nickname} quer falar com você por voz (ligação normal, sem câmera).`
        : `${msg.from.nickname} quer falar com você por vídeo.`;
      $('incoming-call').classList.remove('hidden');
      navPushSnapshot();
      startIncomingRing(); // toque escolhido em Músicas, até 30s 🔔
      // Urgente: fica na tela até tocar/recusar, fora do app.
      notifyIfBackground('ChamaAí 📣', voice
        ? `📞 ${msg.from.nickname} está te ligando (só voz)!`
        : `📹 ${msg.from.nickname} está te chamando por vídeo!`,
        { tag: 'chamaai-chamada', urgent: true, data: { kind: 'call' } });
      showFlameAlert(`${voice ? '📞' : '📹'} ${msg.from.nickname} está te chamando!`, { kind: 'call' });
      break;
    }
      break;
    case 'call:cancelled':
      stopIncomingRing();
      $('incoming-call').classList.add('hidden');
      state.incomingCallId = null;
      navReplaceSnapshot();
      closeAppNotification('chamaai-chamada');
      if (!state.inCall) stopLocalStream(); // quem chamou desistiu: solta câmera/mic
      break;
    case 'call:declined':
      toast('A pessoa recusou a chamada.');
      clearRingTimer();
      teardownPeer(); // para as tracks locais e fecha a conexão
      state.searching = false;
      resetCallUi(true);
      break;
    case 'call:matched':
      stopIncomingRing();
      clearRingTimer();
      startPeer(msg.partner, msg.initiator, msg.kind);
      break;
    case 'call:ended': {
      const wasSearchingNext = state.searching && msg.reason === 'next';
      if (state.inCall || state.searching) {
        addSystemMsg(msg.reason === 'next' && !wasSearchingNext
          ? 'A pessoa pulou para a próxima.'
          : 'A chamada terminou.');
      }
      teardownPeer(); // parceiro saiu/desligou: para tracks e fecha a conexão
      if (wasSearchingNext) {
        // Fui eu que apertei "Próximo": continuo procurando, sem mídia aberta.
        state.searching = true;
        setStageText('Procurando a próxima pessoa… 📡');
        setCallButtons();
      } else {
        state.searching = false;
        resetCallUi(true);
      }
      break;
    }
    case 'listen:incoming':
      showListenIncoming(msg);
      break;
    case 'listen:waiting':
      showListenWaiting(msg);
      break;
    case 'listen:accepted':
      startListenTogether(msg).catch(() => {
        toast('Não consegui ligar o ouvir junto neste aparelho. 🎧');
        leaveListenTogether(true);
      });
      break;
    case 'listen:signal':
      handleListenSignal(msg).catch(() => {});
      break;
    case 'listen:state':
      updateListenState(msg);
      break;
    case 'listen:ended':
      finishListenTogether(msg.reason);
      break;
    case 'listen:error':
      if (state.listen.status === 'waiting') finishListenTogether('error', true);
      toast(msg.message || 'Não consegui abrir o ouvir junto. 🎧');
      break;
    case 'signal':
      handleSignal(msg.data);
      break;
    case 'chat':
      addChatMsg(msg.from.nickname, msg.text, false);
      sounds.message();
      break;
    case 'message:new': {
      // Mensagem normal: se a conversa com a pessoa está aberta, entra
      // ao vivo e já marca como lida; senão avisa e atualiza o selo.
      const fromId = msg.message && msg.message.fromId;
      const liveWink = msg.message && msg.message.type === 'wink'
        ? winkById(msg.message.wink) : null;
      const liveSticker = msg.message && msg.message.type === 'sticker'
        ? stickerById(msg.message.sticker) : null;
      const liveHero = liveSticker && liveSticker.kit === 'herois' ? liveSticker : null;
      const liveCar = liveSticker && liveSticker.kit === 'carros' ? liveSticker : null;
      // Aviso fora do app: nome + prévia (texto cortado ou o tipo).
      const senderName = msg.from ? msg.from.nickname : 'Um contato';
      const preview = liveWink ? `${liveWink.icon} Wink: ${liveWink.label}`
        : (msg.message && msg.message.type === 'sticker' ? '📣 Figurinha'
          : (msg.message && msg.message.type === 'premium-emoji' ? '👑 Emoji Premium'
            : String((msg.message && msg.message.text) || 'Nova mensagem').slice(0, 120)));
      notifyIfBackground('ChamaAí 📣', `💬 ${senderName}: ${preview}`,
        { tag: 'chamaai-msg-' + fromId, data: { kind: 'message', userId: fromId } });
      if (!(state.openConversation && state.openConversation.id === fromId && !appInBackground())) {
        showFlameAlert(`💬 ${senderName} te mandou mensagem`, { kind: 'message', userId: fromId });
      }
      if (state.openConversation && state.openConversation.id === fromId) {
        const empty = $('dm-box').querySelector('.msg.system');
        if (empty) empty.remove();
        addDmMsg(msg.message);
        markConversationRead(fromId);
      } else {
        toast(liveWink
          ? `${liveWink.icon} Wink de ${msg.from ? msg.from.nickname : 'um contato'}`
          : (liveHero
            ? `🦸 ${liveHero.label} de ${msg.from ? msg.from.nickname : 'um contato'}`
            : (msg.message && msg.message.type === 'premium-emoji'
              ? `👑 Emoji Premium de ${msg.from ? msg.from.nickname : 'um contato'}`
              : (msg.message && msg.message.type === 'sticker'
                ? `📣 Figurinha de ${msg.from ? msg.from.nickname : 'um contato'}`
                : `💬 Nova mensagem de ${msg.from ? msg.from.nickname : 'um contato'}`))));
        loadContacts();
      }
      // Wink/herói ao vivo: efeito grande na tela na hora, esteja onde
      // estiver. (No histórico, só reproduz quando a pessoa toca.)
      if (liveWink) showWink(liveWink.id);
      else if (liveCar) { if (!showCarEffect(liveCar.id)) sounds.message(); }
      else if (liveHero) { if (!showHeroEffect(liveHero.id)) sounds.message(); }
      else if (!playMessagePremiumSound(msg.message)) sounds.message();
      break;
    }
    case 'group:message': {
      // Mensagem de grupo: aberta, entra ao vivo e marca lida; senão
      // avisa (notificação/foguinho/sininho) e atualiza a lista.
      const g = msg.group || {};
      const senderName = msg.from ? msg.from.nickname : 'Alguém';
      const liveWink = msg.message && msg.message.type === 'wink'
        ? winkById(msg.message.wink) : null;
      const liveSticker = msg.message && msg.message.type === 'sticker'
        ? stickerById(msg.message.sticker) : null;
      const liveHero = liveSticker && liveSticker.kit === 'herois' ? liveSticker : null;
      const liveCar = liveSticker && liveSticker.kit === 'carros' ? liveSticker : null;
      const preview = liveWink ? `${liveWink.icon} Wink: ${liveWink.label}`
        : (msg.message && msg.message.type === 'sticker' ? '📣 Figurinha'
          : (msg.message && msg.message.type === 'premium-emoji' ? '👑 Emoji Premium'
            : String((msg.message && msg.message.text) || 'Nova mensagem').slice(0, 120)));
      notifyIfBackground(`👥 ${g.name || 'Grupo'}`, `💬 ${senderName}: ${preview}`,
        { tag: 'chamaai-grupo-' + g.id, data: { kind: 'group', groupId: g.id } });
      const groupOpen = state.openGroup && state.openGroup.id === g.id;
      if (!(groupOpen && !appInBackground())) {
        showFlameAlert(`👥 ${senderName} no grupo ${g.name || ''}`, { kind: 'group', groupId: g.id });
      }
      if (groupOpen) {
        const empty = $('dm-box').querySelector('.msg.system');
        if (empty) empty.remove();
        addDmMsg(msg.message);
        markGroupRead(g.id);
      } else {
        toast(`👥 ${senderName} no grupo ${g.name || ''}: ${preview}`);
      }
      // Wink/herói ao vivo no grupo: efeito grande na tela, igual à
      // conversa individual. Pago continua só pra ver, sem copiar.
      if (liveWink) showWink(liveWink.id);
      else if (liveCar) { if (!showCarEffect(liveCar.id)) sounds.message(); }
      else if (liveHero) { if (!showHeroEffect(liveHero.id)) sounds.message(); }
      else if (!playMessagePremiumSound(msg.message)) sounds.message();
      loadGroups();
      break;
    }
    case 'group:changed': {
      loadGroups();
      if (state.openGroup && state.openGroup.id === msg.groupId) {
        const removedMe = msg.removedUserId && state.me && msg.removedUserId === state.me.id;
        if (msg.deleted || removedMe) {
          $('group-info').classList.add('hidden');
          state.openGroup = null;
          switchTab('contacts', { navReplace: true });
          toast(msg.deleted ? 'O grupo foi apagado pelo admin. 👥' : 'Você foi removido do grupo. 👥');
        } else if (!$('group-info').classList.contains('hidden')) {
          openGroupInfo(); // membros/admin em dia na tela aberta
        }
      }
      break;
    }
    case 'message:read':
      if (state.openConversation && state.openConversation.id === msg.byUserId) {
        document.querySelectorAll('#dm-box .msg.me .read-status').forEach((el) => {
          el.textContent = '✓✓ lida';
        });
      }
      break;
    case 'nudge':
      addSystemMsg(`📣 ${msg.from.nickname} chamou sua atenção!`);
      showNudgeOverlay(msg.from.nickname);
      playNudgeFx(); // tela treme + tof, tof, tof + aparelho vibrando
      break;
    case 'call-effect':
      // Efeito que a outra pessoa escolheu: desenho local sobre o
      // vídeo dela aqui (só o id viajou pela sinalização).
      if (state.inCall) applyPartnerCallEffect(msg.effect);
      break;
    case 'wink': {
      const wink = winkById(msg.wink || msg.kind);
      if (wink) {
        showWink(wink.id);
        addSystemMsg(`${wink.icon} ${msg.from.nickname} mandou um wink: ${wink.label}!`);
      }
      break;
    }
    case 'photo':
      addMediaMsg(msg.from.nickname, `<img loading="lazy" decoding="async" src="${msg.dataUrl}" alt="foto compartilhada">`, false);
      sounds.message();
      break;
    case 'music':
      // Música do outro nunca aparece nem toca na chamada (interferiria
      // na conversa). "Ouvindo agora" fica na lista de contatos/perfil.
      break;
    default:
      if (typeof msg.type === 'string' && msg.type.startsWith('live:')) handleLiveWs(msg);
      break;
    case 'error':
      toast(msg.message);
      if (state.searching && !state.inCall) {
        // Ex.: pessoa offline/ocupada ao chamar: não ficar segurando o microfone.
        clearRingTimer();
        teardownPeer();
        state.searching = false;
        resetCallUi(true);
      }
      break;
  }
}


// ---------- Live ChamaAí 🔴 (wilton, 2026-12-11) ----------
// Entrar ao vivo pelo botão de fogo: lista de lives (dono/VIP em
// destaque), assistir, comentários em tempo real, presentes de
// fogos 🔥 e encerrar. SEM GRAVAR: nada da live fica salvo — acabou,
// sumiu. Quem transmite manda o vídeo direto (WebRTC) pra quem
// assiste; o servidor só apresenta a galera e valida comentário/
// presente. Câmera/microfone fecham ao encerrar, sair da aba,
// trocar de app ou cair a conexão, igual à videochamada.
const LIVE_GIFTS_FALLBACK = [
  { id: 'fogo', icon: '🔥', label: 'Fogo', flames: 0, credit: 1 },
  { id: 'rosa', icon: '🌹', label: 'Rosa', flames: 5, credit: 5 },
  { id: 'presente', icon: '🎁', label: 'Presente', flames: 10, credit: 10 },
  { id: 'diamante', icon: '💎', label: 'Diamante', flames: 25, credit: 25 },
  { id: 'coroa', icon: '👑', label: 'Coroa', flames: 50, credit: 50 },
];
function liveGiftsCatalog() {
  return state.live.gifts.length ? state.live.gifts : LIVE_GIFTS_FALLBACK;
}
function liveGiftLabel(giftId) {
  const g = LIVE_GIFTS_FALLBACK.find((x) => x.id === giftId);
  return g ? `${g.icon} ${g.label}` : '🎁 Presente';
}
async function loadLives() {
  if (!state.me) return;
  try {
    const data = await api('/api/lives');
    state.live.list = Array.isArray(data.lives) ? data.lives : [];
    if (Array.isArray(data.gifts) && data.gifts.length) state.live.gifts = data.gifts;
    if (typeof data.flameBalance === 'number') state.me.flameBalance = data.flameBalance;
    // Live fantasma (recarregou a página no meio): sem câmera aberta
    // aqui, encerra/sai no servidor pra não ficar sala vazia na lista.
    if (data.myLiveId && !state.live.current && !state.live.starting) {
      api(`/api/lives/${data.myLiveId}`, { method: 'DELETE' }).catch(() => {});
      state.live.list = state.live.list.filter((l) => l.id !== data.myLiveId);
    }
    if (data.watchingLiveId && !state.live.current && !state.live.joining) {
      sendWs({ type: 'live:leave' });
    }
    renderLiveList();
    renderLiveGifts();
    renderLiveStage();
  } catch (ex) {
    const msg = $('live-msg');
    if (msg && !state.live.current) msg.textContent = ex.message;
  }
}
function liveFeaturedChip(live) {
  if (live.ownerLive) return '<span class="live-chip gold">👑 Dono do ChamaAí</span>';
  if (live.featured) return '<span class="live-chip gold">👑 VIP em destaque</span>';
  return '';
}
function renderLiveList() {
  const list = $('live-list');
  const msg = $('live-msg');
  if (!list || !msg) return;
  const lives = state.live.list;
  const watching = lives.reduce((sum, l) => sum + (l.viewerCount || 0), 0);
  $('live-hero-count').textContent = lives.length
    ? `👥 ${watching} assistindo agora`
    : '👥 Sua galera te espera!';
  if (!lives.length) {
    msg.textContent = 'Nenhuma live agora. Aperta ENTRAR AO VIVO e chama a galera! 🔥';
    list.innerHTML = '';
    return;
  }
  msg.textContent = `${lives.length} ${lives.length === 1 ? 'live acontecendo' : 'lives acontecendo'} agora:`;
  list.innerHTML = lives.map((live) => {
    const host = live.host || {};
    const mine = state.live.current && state.live.current.id === live.id;
    return `<li class="person live-card${live.featured ? ' featured' : ''}">
      <div class="avatar ${levelClass(host)}">${avatarHtml(host)}</div>
      <div class="info">
        <div class="name">${nameHtml(host)}</div>
        <div class="sub">${esc(live.title)}</div>
        <div class="live-card-meta">
          <span class="live-chip">🔴 AO VIVO</span>
          <span class="live-chip">👥 ${live.viewerCount || 0} assistindo</span>
          <span class="live-chip">🎁 ${live.giftsTotal || 0} presentes</span>
          ${liveFeaturedChip(live)}
        </div>
      </div>
      <div class="actions">
        <button type="button" class="btn small primary live-watch-btn" data-live-watch="${esc(live.id)}"
          ${mine ? 'disabled' : ''}>${mine ? (state.live.role === 'host' ? '🔴 Você ao vivo' : '👀 Assistindo') : '▶️ Assistir'}</button>
      </div>
    </li>`;
  }).join('');
}
function renderLiveStage() {
  const stage = $('live-stage');
  const startBox = $('live-start-box');
  if (!stage || !startBox) return;
  const live = state.live.current;
  stage.classList.toggle('hidden', !live);
  startBox.classList.toggle('hidden', !!live);
  if (!live) return;
  const host = live.host || {};
  $('live-stage-host').innerHTML =
    `<span class="avatar live-host-avatar ${levelClass(host)}">${avatarHtml(host)}</span><span class="live-host-name">${nameHtml(host)}${live.ownerLive ? ' <span class="live-chip gold">👑 Dono</span>' : ''}<span class="live-pill live-pill-mini"><span class="live-dot" aria-hidden="true"></span> AO VIVO</span></span>`;
  $('live-stage-title').textContent = live.title || '';
  renderLiveCounts();
  const isHost = state.live.role === 'host';
  $('btn-live-mute').classList.toggle('hidden', !isHost);
  const fxBtn = $('btn-live-effects');
  if (fxBtn) {
    fxBtn.classList.toggle('hidden', !isHost);
    const cur = callEffectById(state.live.effect);
    fxBtn.textContent = cur ? `${cur.icon} ${cur.short}` : '✨ Efeitos';
    fxBtn.setAttribute('aria-pressed', state.live.effectsOpen ? 'true' : 'false');
  }
  renderLiveEffects();
  const sndBtn = $('btn-live-sounds');
  if (sndBtn) {
    sndBtn.classList.toggle('hidden', !isHost);
    sndBtn.setAttribute('aria-pressed', state.live.soundsOpen ? 'true' : 'false');
  }
  renderLiveSounds();
  $('btn-live-camera').classList.toggle('hidden', !isHost);
  $('btn-live-end').classList.toggle('hidden', !isHost);
  $('btn-live-leave').classList.toggle('hidden', isHost);
  $('btn-live-report').classList.toggle('hidden', isHost);
  $('btn-live-block').classList.toggle('hidden', isHost);
  updateLiveToggleButtons();
  renderLiveGifts();
}
function renderLiveCounts() {
  const live = state.live.current;
  if (!live) return;
  const heartCount = $('live-heart-count');
  if (heartCount) heartCount.textContent = String(live.giftsTotal || 0);
  $('live-stage-counts').textContent =
    `👁 ${live.viewerCount || 0} assistindo · 🎁 ${live.giftsTotal || 0} presentes · 🔥 ${live.giftFlames || 0}`;
}
function renderLiveGifts() {
  const box = $('live-gifts');
  const note = $('live-gift-note');
  if (!box || !note) return;
  const giftsShow = !!state.live.current && state.live.giftsOpen;
  box.classList.toggle('hidden', !giftsShow);
  note.classList.toggle('hidden', !giftsShow);
  const giftsToggle = $('btn-live-gifts-toggle');
  if (giftsToggle) giftsToggle.setAttribute('aria-pressed', giftsShow ? 'true' : 'false');
  const live = state.live.current;
  const isHost = state.live.role === 'host';
  const balance = myFlameBalance();
  box.innerHTML = liveGiftsCatalog().map((g) => {
    const locked = !live || isHost || (g.flames > 0 && !hasFullAccess() && balance < g.flames);
    return `<button type="button" class="live-gift-btn" data-live-gift="${esc(g.id)}"
      ${locked ? 'disabled' : ''} aria-label="Mandar presente ${esc(g.label)}${g.flames ? `, custa ${g.flames} chamas` : ', grátis'}">
      <span class="gift-icon" aria-hidden="true">${g.icon}</span>
      <span class="gift-label">${esc(g.label)}</span>
      <span class="gift-cost">${g.flames ? `🔥 ${g.flames}` : 'grátis'}</span>
    </button>`;
  }).join('');
  note.textContent = !live ? ''
    : isHost ? 'Quem assiste manda presentes de fogos pra você. 🔥 O Fogo é grátis; presente maior transfere chamas pra sua conta.'
    : `Seu saldo trocável: 🔁 ${balance} ${balance === 1 ? 'chama' : 'chamas'}. O 🔥 Fogo é grátis e credita 1 chama pra quem fez a live (1x por dia).`;
}
function renderLiveComments() {
  const box = $('live-comments');
  if (!box) return;
  box.innerHTML = state.live.comments.map((entry) => {
    if (entry.kind === 'system') {
      return `<div class="live-comment system">${esc(entry.text)}</div>`;
    }
    const from = entry.from || {};
    const body = entry.kind === 'gift'
      ? `<span class="live-comment-text">${entry.gift.icon} mandou <strong>${esc(entry.gift.label)}</strong>${entry.credited ? ` · +${entry.credited} 🔥` : ''}</span>`
      : `<span class="live-comment-text">${esc(entry.text)}</span>`;
    return `<div class="live-comment${entry.kind === 'gift' ? ' gift' : ''}">
      <div class="avatar ${levelClass(from)}">${avatarHtml(from)}</div>
      <div class="live-comment-body">
        <span class="live-comment-name">${nameHtml(from)}</span>
        ${body}
      </div>
    </div>`;
  }).join('');
  box.scrollTop = box.scrollHeight;
}
function pushLiveEntry(entry) {
  state.live.comments.push(entry);
  if (state.live.comments.length > 80) state.live.comments = state.live.comments.slice(-80);
  renderLiveComments();
}
function burstLiveGift(icon) {
  const box = $('live-gift-burst');
  if (!box) return;
  for (let i = 0; i < 5; i++) {
    const el = document.createElement('span');
    el.className = 'live-gift-float';
    el.textContent = icon;
    el.style.left = `${8 + Math.random() * 82}%`;
    el.style.animationDelay = `${i * 0.14}s`;
    el.style.fontSize = `${30 + Math.random() * 26}px`;
    box.appendChild(el);
    setTimeout(() => el.remove(), 3400);
  }
}
function setLivePlaceholder(text) {
  const el = $('live-video-placeholder');
  if (!el) return;
  if (!text) { el.classList.add('hidden'); return; }
  el.textContent = text;
  el.classList.remove('hidden');
}
function updateLiveToggleButtons() {
  const audio = state.live.stream && state.live.stream.getAudioTracks()[0];
  const video = state.live.stream && state.live.stream.getVideoTracks()[0];
  const muteBtn = $('btn-live-mute');
  const camBtn = $('btn-live-camera');
  if (muteBtn) {
    const muted = !audio || !audio.enabled;
    muteBtn.textContent = muted ? '🔊' : '🔇';
    muteBtn.setAttribute('aria-label', muted ? 'Ativar som' : 'Silenciar microfone');
    muteBtn.setAttribute('aria-pressed', muted ? 'true' : 'false');
  }
  if (camBtn) {
    const off = !video || !video.enabled;
    camBtn.textContent = off ? '🚫' : '📷';
    camBtn.setAttribute('aria-label', off ? 'Ligar câmera' : 'Desligar câmera');
    camBtn.setAttribute('aria-pressed', off ? 'true' : 'false');
  }
}
function stopLiveStream() {
  if (state.live.stream) {
    for (const track of state.live.stream.getTracks()) {
      try { track.onended = null; track.stop(); } catch { /* já parada */ }
    }
    state.live.stream = null;
  }
}
function closeLivePeer(userId) {
  const entry = state.live.peers.get(userId);
  if (!entry) return;
  state.live.peers.delete(userId);
  try { entry.pc.onicecandidate = null; entry.pc.ontrack = null; entry.pc.close(); } catch { /* já fechada */ }
}
function teardownLiveLocal(message) {
  stopLiveEffectLoop();
  state.live.effect = 'none';
  state.live.effectsOpen = false;
  state.live.giftsOpen = false;
  state.live.soundsOpen = false;
  const lv = $('live-video'); if (lv) lv.style.filter = '';
  resetFaceTracker($('live-video'));
  state.live.seq += 1;
  for (const userId of [...state.live.peers.keys()]) closeLivePeer(userId);
  state.live.pendingIceViewer = [];
  stopLiveStream(); // libera câmera/microfone do aparelho
  state.live.current = null;
  state.live.role = null;
  state.live.comments = [];
  state.live.starting = false;
  state.live.joining = false;
  const video = $('live-video');
  if (video) { video.srcObject = null; video.muted = false; video.classList.remove('mirror'); }
  setLivePlaceholder('📣 Conectando a live…');
  renderLiveStage();
  renderLiveList();
  if (message) toast(message);
}
async function getLiveStream() {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    throw new Error(mediaErrorMessage({ name: 'SecurityError' }));
  }
  try {
    return await navigator.mediaDevices.getUserMedia({
      video: { facingMode: 'user' },
      audio: { echoCancellation: true, noiseSuppression: true },
    });
  } catch (ex) {
    throw new Error(mediaErrorMessage(ex));
  }
}
async function startLive() {
  if (state.live.current || state.live.starting) return;
  if (state.inCall || state.searching) return toast('Encerre a chamada antes de entrar ao vivo. 🔴');
  pauseMusicForCall('🎵 Música pausada para a live.');
  state.live.starting = true;
  const btn = $('btn-live-start');
  btn.disabled = true;
  let created = null;
  try {
    // Câmera primeiro: se a pessoa negar, nenhuma sala é criada.
    const stream = await getLiveStream();
    state.live.stream = stream;
    const title = $('live-title-input').value.trim();
    const data = await api('/api/lives', { method: 'POST', body: { title } });
    created = data.live;
    state.live.current = created;
    state.live.role = 'host';
    preloadLiveSounds(); // sons reais prontos pra tocar na hora
    state.live.comments = [];
    if (Array.isArray(data.gifts) && data.gifts.length) state.live.gifts = data.gifts;
    const video = $('live-video');
    video.srcObject = stream;
    video.muted = true; // minha prévia sem eco
    video.classList.add('mirror');
    if (video.play) video.play().catch(() => {});
    setLivePlaceholder('');
    state.live.effect = created.effect || 'none';
    renderLiveStage();
    startLiveEffectLoop();
    await api(`/api/lives/${created.id}/ready`, { method: 'POST', body: {} });
    state.live.current.ready = true;
    pushLiveEntry({ kind: 'system', text: '🔴 Você está ao vivo! A galera já pode assistir, comentar e mandar presentes. Sem gravar.' });
    toast('🔴 Você está ao vivo no ChamaAí!');
    sounds.wink();
    if (navigator.vibrate) navigator.vibrate(80);
    loadLives();
  } catch (ex) {
    if (created) api(`/api/lives/${created.id}`, { method: 'DELETE' }).catch(() => {});
    teardownLiveLocal();
    toast(ex.message);
  } finally {
    state.live.starting = false;
    btn.disabled = false;
  }
}
function joinLive(liveId) {
  if (!liveId || state.live.joining) return;
  if (state.live.current && state.live.current.id === liveId) return;
  if (state.inCall || state.searching) return toast('Encerre a chamada antes de assistir uma live. 🔴');
  if (state.live.current) {
    // Trocar de live: sai/encerra a atual primeiro, sem mídia escondida.
    if (state.live.role === 'host') {
      api(`/api/lives/${state.live.current.id}`, { method: 'DELETE' }).catch(() => {});
    } else {
      sendWs({ type: 'live:leave' });
    }
    teardownLiveLocal();
  }
  pauseMusicForCall('🎵 Música pausada para a live.');
  state.live.joining = true;
  switchTab('live');
  setLivePlaceholder('📣 Conectando a live…');
  sendWs({ type: 'live:join', liveId });
  const seq = state.live.seq;
  setTimeout(() => {
    if (state.live.joining && seq === state.live.seq && !state.live.current) {
      state.live.joining = false;
      toast('Não consegui entrar nessa live. Tente de novo. 🔴');
      loadLives();
    }
  }, 8000);
}
async function liveHostPeer(viewer) {
  const live = state.live.current;
  if (!live || state.live.role !== 'host' || !state.live.stream || !viewer) return;
  closeLivePeer(viewer.id);
  const pc = new RTCPeerConnection({ iceServers: state.iceServers });
  const entry = { pc, pendingIce: [] };
  state.live.peers.set(viewer.id, entry);
  state.live.stream.getTracks().forEach((t) => pc.addTrack(t, state.live.stream));
  pc.onicecandidate = (ev) => {
    if (ev.candidate) {
      sendWs({ type: 'live:signal', liveId: live.id, toUserId: viewer.id, data: { kind: 'ice', candidate: ev.candidate } });
    }
  };
  pc.onconnectionstatechange = () => {
    if (pc.connectionState === 'failed' || pc.connectionState === 'closed') closeLivePeer(viewer.id);
  };
  try {
    const offer = await pc.createOffer();
    if (state.live.peers.get(viewer.id) !== entry) return;
    await pc.setLocalDescription(offer);
    sendWs({ type: 'live:signal', liveId: live.id, toUserId: viewer.id, data: { kind: 'offer', sdp: pc.localDescription } });
  } catch { closeLivePeer(viewer.id); }
}
async function handleLiveSignal(msg) {
  const live = state.live.current;
  if (!live || msg.liveId !== live.id || !msg.data) return;
  const data = msg.data;
  try {
    if (state.live.role === 'host') {
      const entry = state.live.peers.get(msg.fromUserId);
      if (!entry) return;
      if (data.kind === 'answer') {
        await entry.pc.setRemoteDescription(data.sdp);
        const queued = entry.pendingIce;
        entry.pendingIce = [];
        for (const c of queued) await entry.pc.addIceCandidate(c).catch(() => {});
      } else if (data.kind === 'ice' && data.candidate) {
        if (!entry.pc.remoteDescription) {
          if (entry.pendingIce.length < 60) entry.pendingIce.push(data.candidate);
        } else {
          await entry.pc.addIceCandidate(data.candidate).catch(() => {});
        }
      }
      return;
    }
    // Espectador: só aceita sinal de quem transmite.
    if (msg.fromUserId !== live.hostId) return;
    if (data.kind === 'offer') {
      closeLivePeer(live.hostId);
      const pc = new RTCPeerConnection({ iceServers: state.iceServers });
      const entry = { pc, pendingIce: state.live.pendingIceViewer || [] };
      state.live.pendingIceViewer = [];
      state.live.peers.set(live.hostId, entry);
      pc.addTransceiver('video', { direction: 'recvonly' });
      pc.addTransceiver('audio', { direction: 'recvonly' });
      pc.ontrack = (ev) => {
        if (state.live.peers.get(live.hostId) !== entry) return;
        const video = $('live-video');
        video.srcObject = ev.streams[0];
        video.muted = false;
        video.classList.remove('mirror');
        setLivePlaceholder('');
        if (video.play) {
          video.play().catch(() => setLivePlaceholder('🔊 Toque no vídeo pra ouvir a live'));
        }
      };
      pc.onicecandidate = (ev) => {
        if (ev.candidate) {
          sendWs({ type: 'live:signal', liveId: live.id, toUserId: live.hostId, data: { kind: 'ice', candidate: ev.candidate } });
        }
      };
      pc.onconnectionstatechange = () => {
        if (pc.connectionState === 'failed') {
          setLivePlaceholder('📡 O vídeo da live não conectou. Saia e entre de novo.');
        }
      };
      await pc.setRemoteDescription(data.sdp);
      const queued = entry.pendingIce;
      entry.pendingIce = [];
      for (const c of queued) await pc.addIceCandidate(c).catch(() => {});
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      sendWs({ type: 'live:signal', liveId: live.id, toUserId: live.hostId, data: { kind: 'answer', sdp: pc.localDescription } });
    } else if (data.kind === 'ice' && data.candidate) {
      const entry = state.live.peers.get(live.hostId);
      if (!entry || !entry.pc.remoteDescription) {
        if (!state.live.pendingIceViewer) state.live.pendingIceViewer = [];
        if (state.live.pendingIceViewer.length < 60) state.live.pendingIceViewer.push(data.candidate);
        if (entry && entry.pendingIce.length < 60) entry.pendingIce.push(data.candidate);
      } else {
        await entry.pc.addIceCandidate(data.candidate).catch(() => {});
      }
    }
  } catch { /* sinalização fora de ordem; ignora */ }
}
function handleLiveWs(msg) {
  const live = state.live.current;
  switch (msg.type) {
    case 'live:list-changed':
      if (state.me && !$('tab-live').classList.contains('hidden')) loadLives();
      break;
    case 'live:joined':
      state.live.joining = false;
      state.live.current = msg.live;
      state.live.effect = (msg.live && msg.live.effect) || 'none';
      state.live.role = 'viewer';
      preloadLiveSounds(); // sons do anfitrião prontos no meu aparelho
      state.live.comments = (msg.comments || []).map((c) => ({ kind: 'comment', ...c }));
      switchTab('live');
      setLivePlaceholder('📣 Conectando o vídeo da live…');
      renderLiveStage();
      startLiveEffectLoop();
      renderLiveComments();
      pushLiveEntry({ kind: 'system', text: '👀 Você entrou na live. Comenta aí e manda um 🔥!' });
      loadLives();
      break;
    case 'live:viewer-joined':
      if (live && msg.liveId === live.id && state.live.role === 'host') {
        live.viewerCount = msg.viewerCount;
        renderLiveCounts();
        if (msg.viewer) {
          pushLiveEntry({ kind: 'system', text: `👀 ${msg.viewer.nickname} entrou na live` });
          liveHostPeer(msg.viewer);
        }
      }
      break;
    case 'live:viewer-left':
      if (live && msg.liveId === live.id) {
        live.viewerCount = msg.viewerCount;
        renderLiveCounts();
        closeLivePeer(msg.viewerId);
      }
      break;
    case 'live:viewers':
      if (live && msg.liveId === live.id) {
        live.viewerCount = msg.viewerCount;
        live.giftsTotal = msg.giftsTotal;
        live.giftFlames = msg.giftFlames;
        renderLiveCounts();
      }
      break;
    case 'live:signal':
      handleLiveSignal(msg);
      break;
    case 'live:effect':
      if (live && msg.liveId === live.id) {
        state.live.effect = callEffectById(msg.effect) ? msg.effect : 'none';
        if (state.live.current) state.live.current.effect = state.live.effect;
        renderLiveStage();
        startLiveEffectLoop();
      }
      break;
    case 'live:sound':
      if (live && msg.liveId === live.id && state.live.role !== 'host') {
        playLiveSound(msg.soundId, true);
      }
      break;
    case 'live:comment':
      if (live && msg.liveId === live.id && msg.comment) {
        pushLiveEntry({ kind: 'comment', ...msg.comment });
        if (!msg.comment.from || !state.me || msg.comment.from.id !== state.me.id) sounds.message();
      }
      break;
    case 'live:gift':
      if (live && msg.liveId === live.id && msg.gift) {
        live.giftsTotal = msg.giftsTotal;
        live.giftFlames = msg.giftFlames;
        live.viewerCount = msg.viewerCount;
        renderLiveCounts();
        pushLiveEntry({ kind: 'gift', from: msg.from, gift: msg.gift, credited: msg.credited || 0 });
        burstLiveGift(msg.gift.icon);
        sounds.wink();
        if (navigator.vibrate) navigator.vibrate([50, 40, 80]);
        if (state.live.role === 'host' && msg.credited && state.me) {
          state.me.flames = (state.me.flames || 0) + msg.credited;
          renderMe();
          loadFlames();
        }
      }
      break;
    case 'live:gift-ack':
      if (state.me && typeof msg.flameBalance === 'number') {
        state.me.flameBalance = msg.flameBalance;
        renderLiveGifts();
      }
      break;
    case 'live:ended':
      if (live && msg.liveId === live.id) {
        const wasHost = state.live.role === 'host';
        teardownLiveLocal(wasHost ? 'Live encerrada. Câmera e microfone liberados. 📴' : 'A live terminou. 🔴 Obrigado por assistir!');
      }
      if (state.me && !$('tab-live').classList.contains('hidden')) loadLives();
      break;
    case 'live:kicked':
      if (live && msg.liveId === live.id) teardownLiveLocal('Você saiu dessa live. 🔴');
      loadLives();
      break;
    case 'live:left':
      break;
    case 'live:error':
      state.live.joining = false;
      toast(msg.message || 'Algo deu errado na live. 🔴');
      if (state.me && !$('tab-live').classList.contains('hidden')) loadLives();
      break;
  }
}
// Efeito da live 🐉 (wilton, 2026-12-20): o anfitrião liga o
// Dragão e cada tela desenha local, colado no rosto dele (sensor
// inteligente no aparelho, igual à videochamada). Só o id viaja.
function drawLiveEffectOverlay(now) {
  const canvas = $('live-effect-overlay');
  const video = $('live-video');
  if (!canvas || !video) return;
  const effect = callEffectById(state.live.effect);
  const on = !!state.live.current && !!effect;
  const w = video.clientWidth, h = video.clientHeight;
  canvas.classList.toggle('hidden', !on || !w || !h);
  if (!on || !w || !h) return;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const cw = Math.round(w * dpr), ch = Math.round(h * dpr);
  if (canvas.width !== cw || canvas.height !== ch) { canvas.width = cw; canvas.height = ch; }
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, cw, ch);
  if (!state.live.effectStarted) state.live.effectStarted = now || performance.now();
  const phase = (((now || performance.now()) - state.live.effectStarted) / 2400) % 1;
  let face = null;
  if (isFaceEffect(effect.draw)) {
    maybeDetectFace(video);
    // Prévia do anfitrião é espelhada; espectador vê normal.
    face = currentFaceGeometry(video, cw, ch, state.live.role === 'host');
  }
  drawPhotoEffect(ctx, cw, ch, effect.draw, { phase, face });
}
function stopLiveEffectLoop() {
  if (state.live.effectRaf) cancelAnimationFrame(state.live.effectRaf);
  state.live.effectRaf = 0;
  const canvas = $('live-effect-overlay');
  if (canvas) {
    canvas.classList.add('hidden');
    if (canvas.width) canvas.getContext('2d').clearRect(0, 0, canvas.width, canvas.height);
  }
}
function startLiveEffectLoop() {
  stopLiveEffectLoop();
  const effect = callEffectById(state.live.effect);
  const video = $('live-video');
  if (video) video.style.filter = effect ? photoBaseFilter('normal', effect.draw) : '';
  if (!state.live.current || !effect) return;
  loadPhotoEffectAssets(effect.draw);
  state.live.effectStarted = performance.now();
  const calm = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const tick = (now) => {
    if (!state.live.current || state.live.effect !== effect.id) {
      stopLiveEffectLoop();
      return;
    }
    // Sem animação pra quem prefere calma; o rosto ainda acompanha.
    drawLiveEffectOverlay(calm ? state.live.effectStarted : now);
    state.live.effectRaf = requestAnimationFrame(tick);
  };
  state.live.effectRaf = requestAnimationFrame(tick);
}
// Seletor de efeitos da live ✨ (wilton, 2026-12-20): o anfitrião
// escolhe qualquer efeito — os mesmos da videochamada, dragão
// incluído — e cada tela desenha local, colado no rosto dele.
function renderLiveEffects() {
  const box = $('live-effects');
  if (!box) return;
  const show = !!state.live.current && state.live.role === 'host' && state.live.effectsOpen;
  box.classList.toggle('hidden', !show);
  if (!show) { box.innerHTML = ''; return; }
  box.innerHTML = effectBallsHtml(state.live.effect, 'data-live-effect');
  const sel = box.querySelector('.camera-effect-ball.selected');
  if (sel && sel.scrollIntoView) sel.scrollIntoView({ block: 'nearest', inline: 'center' });
}
function setLiveEffect(effectId) {
  const live = state.live.current;
  if (!live || state.live.role !== 'host') return;
  const effect = callEffectById(effectId);
  if (effectId !== 'none' && !effect) return;
  const lock = effect ? callEffectLock(effect) : null;
  if (lock) { toast(lock.toast); return; }
  // Otimista na tela do anfitrião; servidor valida e espalha.
  state.live.effect = effect ? effect.id : 'none';
  renderLiveStage();
  startLiveEffectLoop();
  sendWs({ type: 'live:effect', liveId: live.id, effect: state.live.effect });
}
$('btn-live-effects').addEventListener('click', () => {
  if (!state.live.current || state.live.role !== 'host') return;
  state.live.effectsOpen = !state.live.effectsOpen;
  if (state.live.effectsOpen) { state.live.giftsOpen = false; state.live.soundsOpen = false; loadMissions(); } // progresso dos bichos em dia
  renderLiveStage();
});
$('live-effects').addEventListener('click', (e) => {
  const btn = e.target.closest('[data-live-effect]');
  if (btn) setLiveEffect(btn.dataset.liveEffect);
});

// Painel Sons da live 🔊 (leão, 2026-12-26; amostra aprovada):
// anfitrião toca, só o id viaja e cada aparelho toca o arquivo
// local. Gravações REAIS de licença livre (CC0/domínio público;
// risada CC BY 3.0 de Ch0cchi/Freesound, crédito no painel) —
// fontes registradas em chamaai-sons-live-licencas.md. Coração
// segue sintetizado (leão aprovou: "tá parecendo msm") e o
// sintetizado é reserva se algum arquivo falhar.
const LIVE_SOUNDS = [
  { id: 'bateria', label: 'Bateria', icon: '🥁', c1: '#fb923c', c2: '#dc2626', dur: 2300 },
  { id: 'risada', label: 'Risada', icon: '😂', c1: '#facc15', c2: '#f59e0b', dur: 4000 },
  { id: 'aplauso', label: 'Aplauso', icon: '👏', c1: '#4ade80', c2: '#16a34a', dur: 3600 },
  { id: 'buzina', label: 'Buzina', icon: '📣', c1: '#f87171', c2: '#dc2626', dur: 1800 },
  { id: 'suspense', label: 'Suspense', icon: '❓', c1: '#a78bfa', c2: '#7c3aed', dur: 3400 },
  { id: 'coracao', label: 'Coração', icon: '❤️', c1: '#fb7185', c2: '#e11d48', dur: 1700 },
  { id: 'apito', label: 'Apito', icon: '🪈', c1: '#38bdf8', c2: '#2563eb', dur: 1300 },
  { id: 'campainha', label: 'Campainha', icon: '🔔', c1: '#fbbf24', c2: '#d97706', dur: 2300 },
  { id: 'explosao', label: 'Explosão', icon: '💥', c1: '#f97316', c2: '#b91c1c', dur: 2700 },
  { id: 'moeda', label: 'Moeda', icon: '🪙', c1: '#fde047', c2: '#ca8a04', dur: 2900 },
  { id: 'trombeta', label: 'Trombeta', icon: '🎺', c1: '#e879f9', c2: '#9333ea', dur: 3700 },
  { id: 'sirene', label: 'Sirene', icon: '🚨', c1: '#f87171', c2: '#991b1b', dur: 3600 },
];
function liveSoundById(id) { return LIVE_SOUNDS.find((x) => x.id === id) || null; }
function synthLiveSound(id) {
  const kick = (t) => { toneSlide(150, 48, t, .22, 'sine', .3); };
  const snare = (t) => { noiseBurst(t, .14, 1800, 900, .16); tone(190, t, .08, 'triangle', .08); };
  const hat = (t) => noiseBurst(t, .05, 7000, 5000, .05);
  switch (id) {
    case 'bateria':
      [0, .42, .84].forEach(kick); [.21, .63, 1.05].forEach(snare);
      for (let i = 0; i < 8; i++) hat(i * .16); kick(1.26); snare(1.26); break;
    case 'risada':
      [0, .22, .44, .68].forEach((t, i) => {
        toneSlide(620 - i * 55, 380 - i * 35, t, .17, 'sawtooth', .045);
        toneSlide(930 - i * 70, 620 - i * 45, t, .17, 'square', .02);
      }); break;
    case 'aplauso':
      for (let i = 0; i < 26; i++) noiseBurst(Math.random() * 1.25, .07, 1400 + Math.random() * 1200, 800, .07);
      break;
    case 'buzina':
      [0, .38].forEach((t) => { tone(392, t, .3, 'sawtooth', .09); tone(494, t, .3, 'sawtooth', .09); });
      break;
    case 'suspense':
      for (let i = 0; i < 18; i++) noiseBurst(i * .07, .06, 500, 300, .04 + i * .006);
      tone(98, 1.32, .45, 'sine', .26); tone(147, 1.32, .45, 'triangle', .12); break;
    case 'coracao':
      [0, .55, 1.1].forEach((t) => { tone(58, t, .18, 'sine', .3); tone(52, t + .2, .22, 'sine', .24); });
      break;
    case 'apito':
      for (let i = 0; i < 14; i++) tone(i % 2 ? 2637 : 2217, i * .06, .07, 'square', .04);
      break;
    case 'campainha':
      [0, .45].forEach((t) => { tone(1568, t, .55, 'sine', .12); tone(2093, t, .4, 'sine', .06); tone(2637, t, .25, 'sine', .03); });
      break;
    case 'explosao':
      noiseBurst(0, 1.3, 900, 60, .24); tone(42, 0, 1.3, 'sine', .3); toneSlide(300, 40, 0, .8, 'sawtooth', .07);
      break;
    case 'moeda':
      [1319, 1568, 2093, 2637].forEach((f, i) => tone(f, i * .1, .35, 'square', .045));
      tone(3136, .42, .5, 'sine', .07); break;
    case 'trombeta':
      [523, 523, 523, 784].forEach((f, i) => {
        const t = i * .24; tone(f, t, i === 3 ? .55 : .2, 'sawtooth', .07); tone(f * 2, t, i === 3 ? .5 : .18, 'square', .025);
      }); break;
    case 'sirene':
      toneSlide(700, 1400, 0, .55, 'sine', .1); toneSlide(1400, 700, .55, .55, 'sine', .1);
      toneSlide(700, 1400, 1.1, .5, 'sine', .09); break;
  }
}
const liveSoundAudio = {};
function preloadLiveSounds() {
  for (const snd of LIVE_SOUNDS) {
    if (snd.id === 'coracao' || liveSoundAudio[snd.id]) continue;
    const a = new Audio(assetUrl('som-' + snd.id + '.mp3'));
    a.preload = 'auto';
    liveSoundAudio[snd.id] = a;
  }
}
function playLiveSoundFile(snd) {
  if (snd.id === 'coracao') { synthLiveSound(snd.id); return; }
  preloadLiveSounds();
  const base = liveSoundAudio[snd.id];
  const a = base ? base.cloneNode() : new Audio(assetUrl('som-' + snd.id + '.mp3'));
  a.volume = 0.9;
  let fellBack = false;
  const fallback = () => { if (!fellBack) { fellBack = true; synthLiveSound(snd.id); } };
  a.addEventListener('error', fallback);
  const p = a.play();
  if (p && p.catch) p.catch(fallback);
}
function playLiveSound(soundId, fromHost) {
  const snd = liveSoundById(soundId);
  if (!snd || !state.live.current) return false;
  const nowMs = Date.now();
  if (nowMs - state.live.lastSoundAt < 350 || state.live.activeSounds >= 3) return false;
  state.live.lastSoundAt = nowMs;
  state.live.activeSounds += 1;
  playLiveSoundFile(snd);
  burstLiveGift(snd.icon);
  setTimeout(() => { state.live.activeSounds = Math.max(0, state.live.activeSounds - 1); }, snd.dur);
  return true;
}
function renderLiveSounds() {
  const box = $('live-sounds');
  if (!box) return;
  const show = !!state.live.current && state.live.role === 'host' && state.live.soundsOpen;
  box.classList.toggle('hidden', !show);
  if (!show) return;
  const grid = $('live-sounds-grid');
  if (grid && !grid.children.length) {
    grid.innerHTML = LIVE_SOUNDS.map((snd) =>
      `<button type="button" class="live-sound-btn" data-live-sound="${snd.id}" aria-label="Tocar som ${snd.label}" style="--c1:${snd.c1};--c2:${snd.c2}"><span class="live-sound-ball" aria-hidden="true">${snd.icon}</span><span class="live-sound-label">${snd.label}</span></button>`).join('');
  }
}
$('btn-live-sounds').addEventListener('click', () => {
  if (!state.live.current || state.live.role !== 'host') return;
  state.live.soundsOpen = !state.live.soundsOpen;
  if (state.live.soundsOpen) { state.live.effectsOpen = false; state.live.giftsOpen = false; preloadLiveSounds(); }
  renderLiveStage();
});
$('btn-live-sounds-close').addEventListener('click', () => {
  state.live.soundsOpen = false;
  renderLiveStage();
});
$('live-sounds-grid').addEventListener('click', (e) => {
  const btn = e.target.closest('[data-live-sound]');
  const live = state.live.current;
  if (!btn || !live || state.live.role !== 'host') return;
  if (!state.ws || state.ws.readyState !== WebSocket.OPEN) {
    return toast('Sem conexão com o ChamaAí. Confira sua internet e tente de novo.');
  }
  if (!playLiveSound(btn.dataset.liveSound, false)) return; // anti-spam leve
  btn.classList.remove('playing'); void btn.offsetWidth; btn.classList.add('playing');
  sendWs({ type: 'live:sound', liveId: live.id, soundId: btn.dataset.liveSound });
});
$('btn-live-start').addEventListener('click', startLive);
$('btn-live-refresh').addEventListener('click', loadLives);
$('live-list').addEventListener('click', (e) => {
  const btn = e.target.closest('[data-live-watch]');
  if (btn && !btn.disabled) joinLive(btn.dataset.liveWatch);
});
$('live-gifts').addEventListener('click', (e) => {
  const btn = e.target.closest('[data-live-gift]');
  if (!btn || btn.disabled || !state.live.current) return;
  sendWs({ type: 'live:gift', liveId: state.live.current.id, giftId: btn.dataset.liveGift });
});
$('live-comment-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const input = $('live-comment-input');
  const text = input.value.trim();
  if (!text || !state.live.current) return;
  if (!state.ws || state.ws.readyState !== WebSocket.OPEN) {
    return toast('Sem conexão com o ChamaAí. Confira sua internet e tente de novo.');
  }
  sendWs({ type: 'live:comment', liveId: state.live.current.id, text });
  input.value = '';
});
$('btn-live-heart').addEventListener('click', () => {
  const live = state.live.current;
  if (!live) return;
  if (state.live.role === 'host') {
    toast(`🎁 ${live.giftsTotal || 0} presentes · 🔥 ${live.giftFlames || 0} chamas na sua live.`);
    return;
  }
  // Coração do espectador = presente Fogo grátis já existente
  // (1 chama/dia/pessoa pro anfitrião; repetir não credita de novo).
  burstLiveGift('❤️');
  sendWs({ type: 'live:gift', liveId: live.id, giftId: 'fogo' });
});
$('btn-live-gifts-toggle').addEventListener('click', () => {
  if (!state.live.current) return;
  state.live.giftsOpen = !state.live.giftsOpen;
  if (state.live.giftsOpen) { state.live.effectsOpen = false; state.live.soundsOpen = false; }
  renderLiveStage();
});
$('btn-live-end').addEventListener('click', async () => {
  const live = state.live.current;
  if (!live || state.live.role !== 'host') return;
  if (!confirm('Encerrar a live pra todo mundo? 🔴')) return;
  try { await api(`/api/lives/${live.id}`, { method: 'DELETE' }); } catch { sendWs({ type: 'live:end' }); }
  teardownLiveLocal('Live encerrada. Câmera e microfone liberados. 📴');
  loadLives();
});
$('btn-live-leave').addEventListener('click', () => {
  sendWs({ type: 'live:leave' });
  teardownLiveLocal('Você saiu da live. 👀');
  loadLives();
});
$('btn-live-mute').addEventListener('click', () => {
  const track = state.live.stream && state.live.stream.getAudioTracks()[0];
  if (!track) return;
  track.enabled = !track.enabled;
  updateLiveToggleButtons();
  toast(track.enabled ? 'Microfone ligado.' : 'Microfone silenciado.');
});
$('btn-live-camera').addEventListener('click', () => {
  const track = state.live.stream && state.live.stream.getVideoTracks()[0];
  if (!track) return;
  track.enabled = !track.enabled;
  updateLiveToggleButtons();
  toast(track.enabled ? 'Câmera ligada.' : 'Câmera desligada.');
});
$('btn-live-report').addEventListener('click', async () => {
  const live = state.live.current;
  if (!live) return;
  const reason = prompt('Motivo da denúncia (a equipe do ChamaAí vai registrar):');
  if (reason === null) return;
  try {
    await api('/api/report', { method: 'POST', body: { userId: live.hostId, reason, context: 'live' } });
    toast('Denúncia registrada. Obrigado por avisar. 🚩');
  } catch (ex) { toast(ex.message); }
});
$('btn-live-block').addEventListener('click', async () => {
  const live = state.live.current;
  if (!live) return;
  const name = live.host ? live.host.nickname : 'essa pessoa';
  if (!confirm(`Bloquear ${name}? A pessoa não poderá mais te chamar nem te adicionar.`)) return;
  try {
    await api('/api/block', { method: 'POST', body: { userId: live.hostId } });
    sendWs({ type: 'live:leave' });
    teardownLiveLocal('Pessoa bloqueada. ⛔');
    loadContacts();
    loadLives();
  } catch (ex) { toast(ex.message); }
});
$('live-video').addEventListener('click', () => {
  const video = $('live-video');
  if (state.live.role === 'viewer' && video.srcObject) {
    video.muted = false;
    if (video.play) video.play().then(() => setLivePlaceholder('')).catch(() => {});
  }
});
// Trocar de app/minimizar encerra/sai da live e solta câmera/mic,
// igual à videochamada — nada fica aberto escondido.
document.addEventListener('visibilitychange', () => {
  if (!document.hidden || !state.live.current) return;
  const live = state.live.current;
  if (state.live.role === 'host') {
    api(`/api/lives/${live.id}`, { method: 'DELETE' }).catch(() => sendWs({ type: 'live:end' }));
    teardownLiveLocal('Live encerrada e câmera/microfone liberados.');
  } else {
    sendWs({ type: 'live:leave' });
    teardownLiveLocal();
  }
});
window.addEventListener('pagehide', () => {
  if (!state.live.current) return;
  sendWs({ type: state.live.role === 'host' ? 'live:end' : 'live:leave' });
  teardownLiveLocal();
});
window.addEventListener('beforeunload', () => {
  if (state.live.current) teardownLiveLocal();
});

// ---------- Vídeo WebRTC ----------
// Regra de ouro: câmera/microfone SÓ ficam abertos durante a chamada
// (ou na prévia enquanto toca para um contato). Ao encerrar por qualquer
// motivo, TODAS as tracks locais são paradas com track.stop(), para o
// aparelho liberar o microfone para outros apps (ex.: WhatsApp).
function mediaErrorMessage(ex, kind) {
  const name = ex && ex.name;
  const what = kind === 'voice' ? 'Microfone' : 'Câmera/microfone';
  const whatLow = kind === 'voice' ? 'microfone' : 'câmera/microfone';
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
    return `${what} bloqueado. Toque no cadeado do navegador, permita ${whatLow} para este site e tente de novo.`;
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return kind === 'voice' ? 'Não encontrei microfone neste aparelho.'
      : 'Não encontrei câmera ou microfone neste aparelho.';
  }
  if (name === 'NotReadableError' || name === 'TrackStartError') {
    return kind === 'voice'
      ? 'O microfone já está em uso por outro aplicativo. Feche o outro app e tente de novo.'
      : 'A câmera ou o microfone já está em uso por outro aplicativo. Feche o outro app e tente de novo.';
  }
  if (name === 'OverconstrainedError' || name === 'ConstraintNotSatisfiedError') {
    return 'A câmera deste aparelho não aceitou a configuração pedida. Tente de novo.';
  }
  if (name === 'SecurityError' || !window.isSecureContext) {
    return `${what} só funciona em conexão segura (HTTPS). Abra o ChamaAí pelo link oficial.`;
  }
  return `Não consegui abrir ${whatLow}. Verifique a permissão do navegador e tente de novo.`;
}
function stopLocalStream() {
  if (state.localStream) {
    for (const track of state.localStream.getTracks()) {
      try { track.onended = null; track.stop(); } catch { /* já parada */ }
    }
    state.localStream = null;
  }
  state.localStreamPromise = null;
  const local = $('local-video');
  if (local) { local.srcObject = null; local.classList.add('hidden'); }
  updateToggleButtons();
}
async function ensureLocalStream(kind) {
  // Ligar normal 📞: SÓ microfone — a câmera nem abre. Vídeo 🎥:
  // câmera + microfone, como sempre.
  const wantVideo = kind !== 'voice';
  if (state.localStream && state.localStream.getTracks().some((t) => t.readyState === 'live')) {
    const hasVideo = state.localStream.getVideoTracks().some((t) => t.readyState === 'live');
    if (hasVideo === wantVideo) return state.localStream;
    stopLocalStream(); // trocou voz<->vídeo: solta e abre do jeito certo
  }
  if (state.localStreamPromise) return state.localStreamPromise;
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    throw new Error(mediaErrorMessage({ name: 'SecurityError' }, kind));
  }
  state.localStreamPromise = (async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: wantVideo ? { facingMode: 'user' } : false,
        audio: { echoCancellation: true, noiseSuppression: true },
      });
      state.localStream = stream;
      const local = $('local-video');
      if (wantVideo) {
        local.srcObject = stream;
        local.classList.remove('hidden');
        if (local.play) local.play().catch(() => {});
      } else {
        local.srcObject = null;
        local.classList.add('hidden');
      }
      updateToggleButtons();
      return stream;
    } catch (ex) {
      state.localStream = null;
      throw new Error(mediaErrorMessage(ex, kind));
    } finally {
      state.localStreamPromise = null;
    }
  })();
  return state.localStreamPromise;
}
function setStageText(text) {
  $('stage-text').textContent = text;
  $('stage-placeholder').classList.remove('hidden');
}
function hideStageText() {
  $('stage-placeholder').classList.add('hidden');
}
function updateToggleButtons() {
  const audio = state.localStream && state.localStream.getAudioTracks()[0];
  const video = state.localStream && state.localStream.getVideoTracks()[0];
  const muteBtn = $('btn-mute');
  const camBtn = $('btn-camera');
  if (muteBtn) {
    const muted = !audio || !audio.enabled;
    muteBtn.textContent = muted ? '🔊 Ativar som' : '🔇 Silenciar';
    muteBtn.setAttribute('aria-pressed', muted ? 'true' : 'false');
  }
  if (camBtn) {
    const off = !video || !video.enabled;
    camBtn.textContent = off ? '📷 Ligar câmera' : '📷 Desligar câmera';
    camBtn.setAttribute('aria-pressed', off ? 'true' : 'false');
  }
}
function setCallButtons() {
  // Durante a videochamada a barra inferior some, para não cobrir os
  // controles da chamada; ela volta sozinha ao encerrar.
  document.body.classList.toggle('in-call', state.inCall);
  if (state.inCall) closeFireMenu();
  $('btn-random').classList.toggle('hidden', state.inCall || state.searching);
  $('btn-next').classList.toggle('hidden', !state.inCall);
  $('btn-end').classList.toggle('hidden', !(state.inCall || state.searching));
  $('btn-mute').classList.toggle('hidden', !state.inCall);
  // Ligação normal (só voz): sem botão de câmera nem efeitos de vídeo.
  $('btn-camera').classList.toggle('hidden', !state.inCall || state.callKind === 'voice');
  for (const id of ['btn-nudge', 'btn-wink', 'btn-report', 'btn-block']) $(id).disabled = !state.inCall;
  $('btn-call-effects').disabled = !state.inCall || state.callKind === 'voice';
  if (!state.inCall) { state.callEffectsOpen = false; renderCallEffects(); }
  updateToggleButtons();
}
function clearRingTimer() {
  if (state.ringTimer) clearTimeout(state.ringTimer);
  state.ringTimer = null;
}
function clearConnectTimers() {
  if (state.connectTimer) clearTimeout(state.connectTimer);
  if (state.disconnectTimer) clearTimeout(state.disconnectTimer);
  state.connectTimer = null;
  state.disconnectTimer = null;
}
function resetCallUi(goToContacts) {
  clearCallEffects();
  state.inCall = false;
  state.searching = false;
  state.partner = null;
  state.remoteConnected = false;
  $('partner-bar').classList.add('hidden');
  renderCallPartnerCard();
  const remote = $('remote-video');
  remote.srcObject = null;
  stopLocalStream(); // garantia extra: nada de mídia aberta fora da chamada
  setStageText('Toque em Chamar alguém para entrar na roleta, ou chame um contato / pessoa do radar.');
  setCallButtons();
  if (goToContacts && state.me) switchTab('contacts');
}
function teardownPeer() {
  state.callSeq += 1; // invalida startPeer/ensureLocalStream ainda em andamento
  clearConnectTimers();
  if (state.pc) {
    const pc = state.pc;
    state.pc = null;
    pc.ontrack = null;
    pc.onicecandidate = null;
    pc.onconnectionstatechange = null;
    pc.oniceconnectionstatechange = null;
    try { pc.close(); } catch { /* já fechada */ }
  }
  state.pendingSignals = [];
  state.pendingIce = [];
  state.remoteConnected = false;
  clearCallEffects();
  stopTimer();
  state.inCall = false;
  state.partner = null;
  $('partner-bar').classList.add('hidden');
  renderCallPartnerCard();
  $('remote-video').srcObject = null;
  stopLocalStream(); // <-- libera câmera e microfone do aparelho
  setCallButtons();
}
function endCall(silent, goToContacts = true) {
  clearRingTimer();
  sendWs({ type: 'call:end' });
  sendWs({ type: 'call:cancel' });
  sendWs({ type: 'random:leave' });
  teardownPeer();
  state.searching = false;
  if (!silent) resetCallUi(goToContacts);
  setTimeout(checkForUpdate, 1500); // atualização esperou a chamada acabar
}

// ---------- Cartão da outra pessoa na chamada 📣 ----------
// Pedido do wilton (2026-12-10): na videochamada (principalmente a
// aleatória), embaixo da foto/nome da outra pessoa tem que aparecer
// a opção de adicionar contato e seguir, pra um poder adicionar o
// outro ali mesmo — sem precisar saber o e-mail.
function callPartnerContactButton(p) {
  if (p.contactStatus === 'accepted' || p.isContact) {
    return `<button type="button" class="btn small" disabled title="${ADD_CONTACT_TITLE}">➕ Já é contato</button>`;
  }
  if (p.contactStatus === 'pending-out') {
    return `<button type="button" class="btn small" disabled title="${ADD_CONTACT_TITLE}">➕ Pedido enviado</button>`;
  }
  if (p.contactStatus === 'pending-in' && p.contactFriendshipId) {
    return `<button type="button" class="btn small primary" data-call-accept="${esc(p.contactFriendshipId)}" title="${ADD_CONTACT_TITLE}">➕ Aceitar pedido</button>`;
  }
  return `<button type="button" class="btn small primary" data-call-add="${esc(p.id)}" title="${ADD_CONTACT_TITLE}" aria-label="Adicionar contato">➕ Adicionar</button>`;
}
function renderCallPartnerCard() {
  const card = $('call-partner-card');
  if (!card) return;
  const p = state.partner;
  if (!p || !state.inCall) {
    card.classList.add('hidden');
    card.innerHTML = '';
    card.className = 'hidden';
    return;
  }
  card.className = cardFrameClass(p);
  card.innerHTML = `
    <div class="call-partner-head">
      <div class="avatar ${levelClass(p)}">${avatarHtml(p)}</div>
      <div class="call-partner-info">
        <div class="call-partner-name">${nameHtml(p)}</div>
        <div class="call-partner-chips">${levelChipHtml(p)}<span class="call-partner-followers">👥 ${p.followersCount || 0} ${p.followersCount === 1 ? 'seguidor' : 'seguidores'}</span></div>
      </div>
    </div>
    <div class="call-partner-actions">
      ${callPartnerContactButton(p)}
      ${followButtonHtml(p, true)}
      ${bellButtonHtml(p, true)}
    </div>
    <p class="call-partner-rule">➕ contato aceito: status, música, signo, mensagem e chamada · 🔥 seguir: só fotos públicas</p>`;
}
async function addContactFromCall(userId, btn) {
  if (!userId || !state.partner || state.partner.id !== userId) return;
  if (btn) btn.disabled = true;
  try {
    const data = await api('/api/contacts/request-from-call', { method: 'POST', body: { userId } });
    state.partner.contactStatus = data.status || 'pending-out';
    state.partner.contactFriendshipId = data.friendshipId || state.partner.contactFriendshipId;
    state.partner.isContact = data.status === 'accepted';
    renderCallPartnerCard();
    toast(data.status === 'accepted' ? 'Vocês já são contatos! 👥'
      : data.status === 'pending-in' ? `${state.partner.nickname} já te mandou pedido — aceita aí! 👥`
      : `Pedido enviado para ${state.partner.nickname}! A pessoa precisa aceitar. 📣`);
    loadContacts();
  } catch (ex) {
    toast(ex.message);
    renderCallPartnerCard();
  }
}
async function acceptContactFromCall(friendshipId) {
  try {
    await api(`/api/contacts/${friendshipId}/respond`, { method: 'POST', body: { accept: true } });
    if (state.partner) {
      state.partner.contactStatus = 'accepted';
      state.partner.isContact = true;
      renderCallPartnerCard();
      toast(`Agora ${state.partner.nickname} é seu contato! 👥`);
    }
    loadContacts();
    loadMissions();
  } catch (ex) { toast(ex.message); }
}
document.addEventListener('click', (e) => {
  const add = e.target.closest('[data-call-add]');
  if (add) { addContactFromCall(add.dataset.callAdd, add); return; }
  const accept = e.target.closest('[data-call-accept]');
  if (accept) acceptContactFromCall(accept.dataset.callAccept);
});
async function startPeer(partner, initiator, kind) {
  pauseMusicForCall('🎵 Música pausada para a chamada.');
  const mySeq = state.callSeq;
  state.callKind = kind === 'voice' ? 'voice' : 'video';
  const voice = state.callKind === 'voice';
  state.partner = partner;
  state.inCall = true;
  state.searching = false;
  state.remoteConnected = false;
  switchTab('video');
  $('partner-bar').classList.remove('hidden');
  $('partner-name').textContent = (voice ? '📞 ' : '🎥 ') + partner.nickname;
  renderCallPartnerCard();
  setStageText(voice
    ? `Conectando ligação de voz com ${partner.nickname}… 📞`
    : `Conectando vídeo com ${partner.nickname}… 📡`);
  setCallButtons();
  renderCallEffects();
  loadMissions(); // progresso dos efeitos de animal em dia nas bolinhas
  if (state.callEffectMine !== 'none') sendWs({ type: 'call-effect', effect: state.callEffectMine });
  try {
    const stream = await ensureLocalStream(state.callKind);
    if (mySeq !== state.callSeq || !state.inCall) {
      // A chamada acabou enquanto a câmera abria: não segurar a mídia.
      stopLocalStream();
      return;
    }
    const pc = new RTCPeerConnection({ iceServers: state.iceServers });
    state.pc = pc;
    stream.getTracks().forEach((t) => pc.addTrack(t, stream));
    pc.ontrack = (ev) => {
      if (state.pc !== pc) return;
      const remote = $('remote-video');
      remote.srcObject = ev.streams[0];
      if (remote.play) remote.play().catch(() => {});
      state.remoteConnected = true;
      if (!voice) hideStageText(); // voz: texto da ligação fica na tela
    };
    pc.onicecandidate = (ev) => {
      if (ev.candidate) sendWs({ type: 'signal', data: { kind: 'ice', candidate: ev.candidate } });
    };
    const failConnection = (message) => {
      if (state.pc !== pc || mySeq !== state.callSeq) return;
      addSystemMsg(message);
      toast(message);
      endCall(); // libera câmera/microfone e avisa o outro lado
    };
    pc.onconnectionstatechange = () => {
      if (state.pc !== pc) return;
      if (pc.connectionState === 'connected') {
        clearConnectTimers();
        state.remoteConnected = true;
        if (voice) setStageText(`📞 Ligação de voz com ${partner.nickname} — câmera desligada, só voz.`);
        else hideStageText();
        addSystemMsg(`Conectado com ${partner.nickname}. Diga oi! 📣`);
        startTimer();
      } else if (pc.connectionState === 'disconnected') {
        setStageText('Conexão instável, tentando reconectar… 📡');
        clearTimeout(state.disconnectTimer);
        state.disconnectTimer = setTimeout(() => {
          failConnection('A conexão de vídeo caiu. Tente chamar de novo.');
        }, 8000);
      } else if (pc.connectionState === 'failed') {
        failConnection(voice
          ? 'Não consegui conectar a ligação. Verifique a internet dos dois aparelhos e tente de novo.'
          : 'Não consegui conectar o vídeo. Verifique a internet dos dois aparelhos e tente de novo.');
      }
    };
    pc.oniceconnectionstatechange = () => {
      if (state.pc !== pc) return;
      if (pc.iceConnectionState === 'failed') {
        failConnection(voice
          ? 'Não consegui conectar a ligação. Verifique a internet dos dois aparelhos e tente de novo.'
          : 'Não consegui conectar o vídeo. Verifique a internet dos dois aparelhos e tente de novo.');
      }
    };
    // Se não conectar, avisar em vez de deixar tela muda/preta.
    clearTimeout(state.connectTimer);
    state.connectTimer = setTimeout(() => {
      if (!state.remoteConnected) {
        failConnection(voice
          ? 'A ligação demorou demais para conectar. Verifique microfone e internet dos dois lados e tente de novo.'
          : 'O vídeo demorou demais para conectar. Verifique câmera, microfone e internet dos dois lados e tente de novo.');
      }
    }, 25000);
    // Sinais que chegaram antes do PC existir (oferta/ICE) não se perdem.
    const queued = state.pendingSignals;
    state.pendingSignals = [];
    for (const data of queued) await handleSignal(data);
    if (mySeq !== state.callSeq || state.pc !== pc) return;
    if (initiator) {
      const offer = await pc.createOffer();
      if (mySeq !== state.callSeq || state.pc !== pc) return;
      await pc.setLocalDescription(offer);
      sendWs({ type: 'signal', data: { kind: 'offer', sdp: pc.localDescription } });
    }
  } catch (ex) {
    if (mySeq !== state.callSeq) { stopLocalStream(); return; }
    toast(ex.message || mediaErrorMessage(ex));
    addSystemMsg(ex.message || mediaErrorMessage(ex));
    endCall();
  }
}
async function handleSignal(data) {
  if (!data) return;
  const pc = state.pc;
  if (!pc) {
    // Oferta/ICE cedo demais: guardar para quando o PC for criado.
    if (state.pendingSignals.length < 60) state.pendingSignals.push(data);
    return;
  }
  try {
    if (data.kind === 'offer') {
      await pc.setRemoteDescription(data.sdp);
      const queuedIce = state.pendingIce;
      state.pendingIce = [];
      for (const c of queuedIce) await pc.addIceCandidate(c).catch(() => {});
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      sendWs({ type: 'signal', data: { kind: 'answer', sdp: pc.localDescription } });
    } else if (data.kind === 'answer') {
      await pc.setRemoteDescription(data.sdp);
      const queuedIce = state.pendingIce;
      state.pendingIce = [];
      for (const c of queuedIce) await pc.addIceCandidate(c).catch(() => {});
    } else if (data.kind === 'ice' && data.candidate) {
      if (!pc.remoteDescription) {
        if (state.pendingIce.length < 60) state.pendingIce.push(data.candidate);
      } else {
        await pc.addIceCandidate(data.candidate).catch(() => {});
      }
    }
  } catch { /* sinalização fora de ordem; ignora */ }
}
function startTimer() {
  state.callStartedAt = Date.now();
  stopTimer();
  state.timerInt = setInterval(() => {
    const s = Math.floor((Date.now() - state.callStartedAt) / 1000);
    $('call-timer').textContent = `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
  }, 500);
}
function stopTimer() { if (state.timerInt) clearInterval(state.timerInt); state.timerInt = null; }

async function inviteCall(userId, mode, kind) {
  if (state.live.current) return toast('Saia da live antes de chamar alguém. 🔴');
  if (state.inCall || state.searching || state.incomingCallId) {
    return toast('Você já está numa chamada. Encerre antes de ligar de novo. 📞');
  }
  pauseMusicForCall('🎵 Música pausada para a chamada.');
  state.callKind = kind === 'voice' ? 'voice' : 'video';
  const mySeq = state.callSeq;
  try {
    // Prévia enquanto toca (voz: só microfone); liberada se recusar/cancelar.
    await ensureLocalStream(state.callKind);
  } catch (ex) { toast(ex.message); return; }
  if (mySeq !== state.callSeq) { stopLocalStream(); return; }
  switchTab('video');
  state.searching = true;
  setStageText(state.callKind === 'voice' ? 'Ligando… 📞' : 'Chamando por vídeo… 🔥');
  setCallButtons();
  sendWs({ type: 'call:invite', toUserId: userId, mode, kind: state.callKind });
  clearRingTimer();
  state.ringTimer = setTimeout(() => {
    if (state.searching && !state.inCall) {
      toast('A pessoa não atendeu.');
      endCall(); // solta câmera/microfone e volta para os contatos
    }
  }, 45000);
}
$('btn-random').addEventListener('click', () => {
  if (state.live.current) return toast('Saia da live antes de entrar na roleta. 🔴');
  pauseMusicForCall('🎵 Música pausada para a chamada.');
  // Sem abrir câmera/microfone enquanto procura: só abre ao conectar.
  state.searching = true;
  switchTab('video');
  setStageText('Procurando alguém… 📡');
  setCallButtons();
  sendWs({ type: 'random:join' });
});
$('btn-next').addEventListener('click', () => {
  teardownPeer(); // encerra e libera a mídia da chamada atual
  state.searching = true;
  setStageText('Procurando a próxima pessoa… 📡');
  setCallButtons();
  sendWs({ type: 'random:next' });
});
$('btn-end').addEventListener('click', () => {
  addSystemMsg('Você encerrou a chamada.');
  endCall();
});
$('btn-mute').addEventListener('click', () => {
  const track = state.localStream && state.localStream.getAudioTracks()[0];
  if (!track) return;
  track.enabled = !track.enabled;
  updateToggleButtons();
  toast(track.enabled ? 'Microfone ligado.' : 'Microfone silenciado.');
});
$('btn-camera').addEventListener('click', () => {
  const track = state.localStream && state.localStream.getVideoTracks()[0];
  if (!track) return;
  track.enabled = !track.enabled;
  updateToggleButtons();
  toast(track.enabled ? 'Câmera ligada.' : 'Câmera desligada.');
});
$('btn-accept').addEventListener('click', async () => {
  stopIncomingRing();
  pauseMusicForCall('🎵 Música pausada para a chamada.');
  $('incoming-call').classList.add('hidden');
  navReplaceSnapshot();
  closeAppNotification('chamaai-chamada');
  const callId = state.incomingCallId;
  state.incomingCallId = null;
  state.callKind = state.incomingCallKind === 'voice' ? 'voice' : 'video';
  try {
    await ensureLocalStream(state.callKind); // voz: só microfone, sem câmera
  } catch (ex) {
    toast(ex.message);
    sendWs({ type: 'call:decline', callId }); // sem mic (e câmera no vídeo), não aceita
    stopLocalStream();
    return;
  }
  sendWs({ type: 'call:accept', callId });
});
$('btn-decline').addEventListener('click', () => {
  stopIncomingRing();
  $('incoming-call').classList.add('hidden');
  navReplaceSnapshot();
  closeAppNotification('chamaai-chamada');
  sendWs({ type: 'call:decline', callId: state.incomingCallId });
  state.incomingCallId = null;
  if (!state.inCall) stopLocalStream();
});
// Sair da página ou esconder a aba: encerrar e liberar câmera/microfone,
// para nunca ficar segurando o microfone de outros apps (ex.: WhatsApp).
document.addEventListener('visibilitychange', () => {
  if (document.hidden && (state.inCall || state.searching)) {
    endCall();
    toast('Chamada encerrada e câmera/microfone liberados.');
  }
});
window.addEventListener('pagehide', () => {
  if (state.inCall || state.searching) {
    sendWs({ type: 'call:end' });
    sendWs({ type: 'call:cancel' });
  }
  teardownPeer();
  state.searching = false;
  if (state.ws) { try { state.ws.close(); } catch { /* ok */ } }
});
window.addEventListener('beforeunload', () => {
  teardownPeer();
  state.searching = false;
});

// ---------- Acessórios da chamada ----------
let lastNudgeSentAt = 0; // anti-spam igual ao do servidor (3s)
$('btn-nudge').addEventListener('click', () => {
  const now = Date.now();
  if (now - lastNudgeSentAt < 3000) {
    return toast('Calma aí! Espera um pouquinho entre um chamar atenção e outro. 📣');
  }
  lastNudgeSentAt = now;
  sendWs({ type: 'nudge' });
  addSystemMsg('📣 Você chamou a atenção da pessoa!');
  playNudgeFx(); // quem manda também sente as batidas no aparelho
});

// ---------- Efeitos da videochamada 🎥✨ ----------
// Bolinhas na chamada; a camada animada vai sobre o MEU vídeo
// (prévia local) e, pela sinalização do id escolhido, a outra
// pessoa desenha o mesmo efeito sobre o meu vídeo do lado dela
// (e vice-versa). Grátis e desenho pra todos; animal só com a
// missão do bicho completa; anjo/Halloween de rosto em pasta paga
// (wilton/Ana/VIPs tudo liberado).
function renderCallEffects() {
  const box = $('call-effects');
  if (!box) return;
  const show = state.inCall && state.callEffectsOpen;
  box.classList.toggle('hidden', !show);
  if (!state.inCall) { box.innerHTML = ''; return; }
  box.innerHTML = effectBallsHtml(state.callEffectMine, 'data-call-effect');
  const sel = box.querySelector('.camera-effect-ball.selected');
  if (sel && sel.scrollIntoView) sel.scrollIntoView({ block: 'nearest', inline: 'center' });
}
function applyCallEffectFilters() {
  const mine = callEffectById(state.callEffectMine);
  const partner = callEffectById(state.callEffectPartner);
  const local = $('local-video');
  const remote = $('remote-video');
  if (local) local.style.filter = mine ? photoBaseFilter('normal', mine.draw) : '';
  if (remote) remote.style.filter = partner ? photoBaseFilter('normal', partner.draw) : '';
}
function drawCallEffectOverlay(canvas, video, effectId, phase) {
  if (!canvas || !video) return;
  const effect = callEffectById(effectId);
  const w = video.clientWidth, h = video.clientHeight;
  canvas.classList.toggle('hidden', !effect || video.classList.contains('hidden') || !w || !h);
  if (!effect || !w || !h) return;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const cw = Math.round(w * dpr), ch = Math.round(h * dpr);
  if (canvas.width !== cw || canvas.height !== ch) { canvas.width = cw; canvas.height = ch; }
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, cw, ch);
  let face = null;
  if (isFaceEffect(effect.draw)) {
    maybeDetectFace(video);
    face = currentFaceGeometry(video, cw, ch, false);
  }
  drawPhotoEffect(ctx, cw, ch, effect.draw, { phase, face });
}
function drawCallEffectOverlays(now) {
  const phase = (((now || performance.now()) - state.callEffectStarted) / 2400) % 1;
  drawCallEffectOverlay($('local-effect-overlay'), $('local-video'), state.callEffectMine, phase);
  drawCallEffectOverlay($('remote-effect-overlay'), $('remote-video'), state.callEffectPartner, phase);
}
function stopCallEffectLoop() {
  if (state.callEffectRaf) cancelAnimationFrame(state.callEffectRaf);
  state.callEffectRaf = 0;
  for (const id of ['local-effect-overlay', 'remote-effect-overlay']) {
    const canvas = $(id);
    if (canvas) {
      canvas.classList.add('hidden');
      if (canvas.width) canvas.getContext('2d').clearRect(0, 0, canvas.width, canvas.height);
    }
  }
}
function startCallEffectLoop() {
  stopCallEffectLoop();
  if (!state.inCall) return;
  if (state.callEffectMine === 'none' && state.callEffectPartner === 'none') return;
  state.callEffectStarted = performance.now();
  drawCallEffectOverlays(state.callEffectStarted);
  const calm = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const tick = (now) => {
    if (!state.inCall) { state.callEffectRaf = 0; return; }
    // Sem animação pra quem prefere calma; o rosto ainda acompanha.
    drawCallEffectOverlays(calm ? state.callEffectStarted : now);
    state.callEffectRaf = requestAnimationFrame(tick);
  };
  state.callEffectRaf = requestAnimationFrame(tick);
}
function setCallEffect(effectId) {
  if (!state.inCall) return;
  const effect = callEffectById(effectId);
  if (effectId !== 'none' && !effect) return;
  const lock = effect ? callEffectLock(effect) : null;
  if (lock) { toast(lock.toast); return; }
  if (effect) loadPhotoEffectAssets(effect.draw);
  state.callEffectMine = effect ? effect.id : 'none';
  applyCallEffectFilters();
  renderCallEffects();
  startCallEffectLoop();
  sendWs({ type: 'call-effect', effect: state.callEffectMine });
}
function applyPartnerCallEffect(effectId) {
  const effect = callEffectById(effectId);
  if (effect) loadPhotoEffectAssets(effect.draw);
  state.callEffectPartner = effect ? effect.id : 'none';
  applyCallEffectFilters();
  startCallEffectLoop();
}
function clearCallEffects() {
  resetFaceTracker($('local-video'));
  resetFaceTracker($('remote-video'));
  state.callEffectMine = 'none';
  state.callEffectPartner = 'none';
  state.callEffectsOpen = false;
  stopCallEffectLoop();
  applyCallEffectFilters();
  renderCallEffects();
}
$('btn-call-effects').addEventListener('click', () => {
  if (!state.inCall) return;
  if (state.callEffectsOpen) {
    navBackOr(() => {
      state.callEffectsOpen = false;
      renderCallEffects();
    }, (cur, prev) => cur.layers.includes('call-effects')
      && !prev.layers.includes('call-effects'));
    return;
  }
  state.callEffectsOpen = true;
  loadMissions(); // progresso dos bichos em dia
  renderCallEffects();
  navPushSnapshot();
});
$('call-effects').addEventListener('click', (e) => {
  const btn = e.target.closest('[data-call-effect]');
  if (btn) setCallEffect(btn.dataset.callEffect);
});
// Seletor de winks da chamada: toca em 😉 Wink, escolhe e manda.
function renderCallWinks() {
  $('call-winks').innerHTML = WINKS.map((w) => {
    const locked = !canUseWink(w);
    return `<button type="button" class="btn small" data-call-wink="${w.id}" ${locked && !w.paid ? 'disabled' : ''} ` +
      `aria-label="Wink ${esc(w.label)}${locked ? ' (bloqueado)' : ''}">${w.icon} ${esc(w.label)}${locked ? ' 🔒' : ''}</button>`;
  }).join('');
}
$('btn-wink').addEventListener('click', () => {
  const bar = $('call-winks');
  const opening = bar.classList.contains('hidden');
  if (!opening) {
    navBackOr(() => bar.classList.add('hidden'),
      (cur, prev) => cur.layers.includes('call-winks')
        && !prev.layers.includes('call-winks'));
    return;
  }
  renderCallWinks();
  bar.classList.remove('hidden');
  navPushSnapshot();
});
$('call-winks').addEventListener('click', (e) => {
  const btn = e.target.closest('[data-call-wink]');
  if (!btn || btn.disabled) return;
  const wink = winkById(btn.dataset.callWink);
  if (wink && !canUseWink(wink)) { showWink(wink.id); toast(winkLockedNote(wink)); return; }
  $('call-winks').classList.add('hidden');
  navReplaceSnapshot();
  sendWs({ type: 'wink', wink: btn.dataset.callWink });
  showWink(btn.dataset.callWink); // quem manda também vê o efeito grande
});
// Efeito grande em tela cheia: entra gigante, faz o show e diminui
// sumindo, voltando ao normal (~2,6s). Visual nosso, sem asset de fora.
const WINK_SOUNDS = {
  mao: 'winkMao', beijo: 'winkBeijo', chamanego: 'winkChamanego',
  coracao: 'winkCoracao', chama: 'winkChama', confete: 'winkConfete',
  'cartao-vermelho': 'winkCartao',
  'beijo-biquinho': 'winkBeijo', 'beijo-coracao': 'winkBeijo',
  'beijo-muah': 'winkBeijo', 'coracao-beijando': 'winkBeijo',
  piscadinha: 'winkPiscadinha', cafezinho: 'winkCafezinho',
  'musica-pra-voce': 'winkMusica', 'meme-pra-voce': 'winkMeme',
  'bora-role': 'winkRole',
  'wink-carro-bora-ali': 'carRace',
  'wink-carro-vem-comigo': 'carRace',
  'wink-carro-fui': 'carRace',
  'wink-carro-partiu-aventura': 'carRace',
  'wink-carro-pega-a-visao': 'carRace',
  'wink-carro-na-pista': 'carRace',
  'wink-carro-chama-no-role': 'carRace',
  'wink-carro-noite-afora': 'carRace',
  'wink-carro-estrada-livre': 'carRace',
  'wink-carro-vento-na-cara': 'carRace',
  'wink-carro-por-do-sol': 'carRace',
  'wink-carro-ate-a-proxima': 'carRace',
};
const WINK_VIBRATE = {
  // Mão na tela vibra igual ao chamar atenção: três batidas fortes.
  mao: NUDGE_VIBRATE, beijo: [60], chamanego: [70, 60, 70, 60, 120],
  coracao: [50, 60, 50], chama: [80], confete: [40, 40, 40, 40, 90],
  'cartao-vermelho': [130, 60, 130],
  'beijo-biquinho': [40, 50, 40], 'beijo-coracao': [40, 50, 40],
  'beijo-muah': [55], 'coracao-beijando': [40, 50, 40],
  piscadinha: [45, 60, 45], cafezinho: [55, 70, 55],
  'musica-pra-voce': [45, 55, 45, 55, 90],
  'meme-pra-voce': [40, 45, 40, 45, 80], 'bora-role': [70, 60, 110],
  'wink-carro-bora-ali': [90, 45, 130, 45, 220, 60, 140],
  'wink-carro-vem-comigo': [90, 45, 130, 45, 220, 60, 140],
  'wink-carro-fui': [90, 45, 130, 45, 220, 60, 140],
  'wink-carro-partiu-aventura': [90, 45, 130, 45, 220, 60, 140],
  'wink-carro-pega-a-visao': [90, 45, 130, 45, 220, 60, 140],
  'wink-carro-na-pista': [90, 45, 130, 45, 220, 60, 140],
  'wink-carro-chama-no-role': [90, 45, 130, 45, 220, 60, 140],
  'wink-carro-noite-afora': [90, 45, 130, 45, 220, 60, 140],
  'wink-carro-estrada-livre': [90, 45, 130, 45, 220, 60, 140],
  'wink-carro-vento-na-cara': [90, 45, 130, 45, 220, 60, 140],
  'wink-carro-por-do-sol': [90, 45, 130, 45, 220, 60, 140],
  'wink-carro-ate-a-proxima': [90, 45, 130, 45, 220, 60, 140],
};
function winkOverlayHtml(wink) {
  if (wink.id === 'chamanego') {
    return `<div class="wink-stage wink-anim-chamanego">` +
      `${artImg('sticker-ououou.webp', '📣 OU, OU, OU!', 'wink-mascot')}` +
      `<div class="wink-shout">OU, OU, OU!</div></div>`;
  }
  if (wink.id === 'cartao-vermelho') {
    // Mão de juiz levantando o cartão vermelho: PARA AÍ!
    return `<div class="wink-stage wink-anim-cartao-vermelho">` +
      `<div class="wink-referee"><span class="wink-hand">✋</span>` +
      `<span class="wink-redcard"></span></div>` +
      `<div class="wink-stop">PARA AÍ! 🟥</div></div>`;
  }
  if (wink.paid && wink.kit === 'beijos-animados') {
    // Boca desenhada em SVG nosso (sem imagem pra copiar/salvar):
    // biquinho com movimento leve, corações voando e MUAH.
    const lips = `<svg class="wink-lips" viewBox="0 0 240 150" aria-hidden="true">` +
      `<path d="M120 38 C100 12 58 10 34 34 C14 54 18 86 44 104 C72 124 98 118 120 108 C142 118 168 124 196 104 C222 86 226 54 206 34 C182 10 140 12 120 38 Z" fill="#e91e63"/>` +
      `<path d="M34 62 C70 48 96 62 120 62 C144 62 170 48 206 62 C170 84 144 76 120 76 C96 76 70 84 34 62 Z" fill="#ad1457"/>` +
      `<ellipse cx="82" cy="42" rx="26" ry="10" fill="#f8bbd0" opacity=".75" transform="rotate(-14 82 42)"/>` +
      `<ellipse cx="160" cy="42" rx="22" ry="9" fill="#f8bbd0" opacity=".65" transform="rotate(14 160 42)"/></svg>`;
    const heartFace = `<svg class="wink-heart-face" viewBox="0 0 340 320" aria-hidden="true">` +
      `<defs><linearGradient id="wink-heart-grad" x1="0" y1="0" x2="1" y2="1">` +
      `<stop offset="0" stop-color="#ff8a65"/><stop offset="1" stop-color="#ff4081"/></linearGradient></defs>` +
      `<path d="M170 310 C60 230 10 160 10 95 C10 35 55 5 100 5 C135 5 160 25 170 50 C180 25 205 5 240 5 C285 5 330 35 330 95 C330 160 280 230 170 310 Z" fill="url(#wink-heart-grad)"/>` +
      `<path d="M78 108 Q104 88 130 108" fill="none" stroke="#4a1025" stroke-width="9" stroke-linecap="round"/>` +
      `<path d="M212 104 Q238 98 264 104" fill="none" stroke="#4a1025" stroke-width="9" stroke-linecap="round"/>` +
      `<text x="238" y="185" font-size="84" font-weight="900" fill="#4a1025" transform="rotate(90 238 150)">3</text></svg>`;
    const main = wink.id === 'coracao-beijando' ? heartFace : lips;
    const burst = wink.id === 'beijo-muah' ? '<div class="wink-muah">MUAH!</div>' : '';
    const side = wink.id === 'beijo-coracao' || wink.id === 'coracao-beijando'
      ? '<span class="wink-kiss-heart big">💗</span>' : '';
    return `<div class="wink-stage wink-anim-${wink.id} wink-kiss-stage">` +
      `<span class="wink-kiss-heart h1">💗</span><span class="wink-kiss-heart h2">💖</span>` +
      `<span class="wink-kiss-heart h3">💋</span>${side}${main}${burst}</div>`;
  }
  if (wink.paid && wink.kit === 'convites-animados') {
    // Convite em tela cheia, desenho/emoji nosso (nada pra copiar):
    // cartão grande com frase da amostra e partículas do tema.
    const decor = {
      piscadinha: ['🔥', '💗', '✨', '😉'],
      cafezinho: ['☕', '🤎', '✨', '💗'],
      'musica-pra-voce': ['🎵', '🎶', '💜', '✨'],
      'meme-pra-voce': ['😂', '⭐', '🎉', '🤣'],
      'bora-role': ['📍', '🔥', '🌙', '✨'],
    }[wink.id] || ['🔥', '✨'];
    const particles = decor.concat(decor).map((glyph, i) =>
      `<span class="wink-invite-particle p${i + 1}" aria-hidden="true">${glyph}</span>`).join('');
    return `<div class="wink-stage wink-invite-stage wink-anim-${wink.id}">` +
      `${particles}<div class="wink-invite-icon" aria-hidden="true">${wink.icon}</div>` +
      `<div class="wink-invite-phrase">${esc(wink.phrase || wink.label)}</div>` +
      `<div class="wink-invite-sub">${esc(wink.sub || '')}</div>` +
      `<div class="wink-invite-pill">🔥 ChamaAí · wink enviado</div></div>`;
  }
  if (wink.id === 'confete') {
    const cores = ['#ffd500', '#1a9e4b', '#ff5b8f', '#29b6f6', '#ab47bc', '#ff7043'];
    let pieces = '';
    for (let i = 0; i < 42; i++) {
      const left = (i * 37) % 100;
      const delay = ((i * 13) % 10) / 12;
      const size = 7 + ((i * 7) % 8);
      pieces += `<span class="confetti-piece" style="left:${left}%;` +
        `background:${cores[i % cores.length]};width:${size}px;height:${size * 1.6}px;` +
        `animation-delay:${delay}s"></span>`;
    }
    return `<div class="wink-stage wink-anim-confete">${pieces}` +
      `<div class="wink-big">🎉</div></div>`;
  }
  const extra = wink.id === 'mao' ? '<span class="wink-impact"></span><span class="wink-impact d2"></span>'
    : wink.id === 'beijo' ? '<span class="wink-mini m1">💗</span><span class="wink-mini m2">💗</span><span class="wink-mini m3">💋</span>'
    : wink.id === 'coracao' ? '<span class="wink-mini m1">💖</span><span class="wink-mini m2">💖</span><span class="wink-mini m3">💗</span>'
    : wink.id === 'chama' ? '<span class="wink-mini m1">🔥</span><span class="wink-mini m2">🔥</span><span class="wink-mini m3">🔥</span>'
    : '';
  return `<div class="wink-stage wink-anim-${wink.id}">${extra}` +
    `<div class="wink-big">${wink.icon}</div></div>`;
}
// Poder dos heróis em tela cheia (ideia do wilton, 2026-12-10):
// mandou a heroína de fogo, ela lança o fogo, a tela entra em chamas
// e depois apaga. Cada herói tem o seu efeito (~2,5s), tudo desenho
// nosso em CSS, sem imagem de fora. Um efeito por vez: nada empilha.
const HERO_EFFECTS = {
  megafone: { icon: '📣', sound: 'heroMegafone', vibrate: [170, 150, 170, 150, 300], particles: 'ring', count: 4 },
  fogo: { icon: '🔥', sound: 'heroFogo', vibrate: [210, 90, 210, 90, 340], particles: 'flame', count: 32 },
  gelo: { icon: '❄️', sound: 'heroGelo', vibrate: [45, 55, 45, 55, 45, 55, 150], particles: 'snow', glyphs: ['❄', '✦', '❅'], count: 34 },
  raio: { icon: '⚡', sound: 'heroRaio', vibrate: [200, 70, 420], particles: 'bolt', glyphs: ['⚡'], count: 14 },
  noite: { icon: '🌙', sound: 'heroNoite', vibrate: [70, 180, 90], particles: 'star', glyphs: ['✦', '★', '✧'], count: 44 },
  flores: { icon: '🌸', sound: 'heroFlores', vibrate: [35, 65, 35, 65, 35, 65, 90], particles: 'petal', count: 30 },
  pedra: { icon: '🪨', sound: 'heroPedra', vibrate: [300, 90, 190, 90, 260], particles: 'rock', count: 18, shake: true },
  vento: { icon: '🌬️', sound: 'heroVento', vibrate: [140, 80, 220, 80, 140], particles: 'leaf', glyphs: ['🍃', '🍂'], count: 18 },
};
let heroFxActive = false;
let winkFxActive = false;
let pendingFullscreenFx = null; // um só na fila: { kind: 'hero'|'wink', id }
function heroParticlesHtml(fx) {
  const petalColors = ['#ff8fb8', '#ffb7d1', '#ff6fa5', '#ffd1e3', '#f48fb1'];
  let html = '';
  for (let i = 0; i < fx.count; i++) {
    const left = (i * 37 + 11) % 100;
    const top = (i * 29 + 7) % 100;
    const delay = ((i * 13) % 12) / 10;
    const dur = 1.5 + ((i * 7) % 10) / 10;
    const size = 14 + ((i * 11) % 30);
    const drift = ((i * 53) % 161) - 80;
    const spin = ((i * 97) % 541) - 270;
    const glyph = fx.glyphs ? fx.glyphs[i % fx.glyphs.length] : '';
    const bg = fx.particles === 'petal' ? `background:${petalColors[i % petalColors.length]};` : '';
    html += `<span class="hero-particle hero-particle-${fx.particles}" aria-hidden="true" ` +
      `style="left:${left}%;top:${top}%;font-size:${size}px;width:${size}px;height:${size}px;${bg}` +
      `--drift:${drift}px;--spin:${spin}deg;animation-delay:${delay}s;animation-duration:${dur}s">${glyph}</span>`;
  }
  if (fx.particles === 'leaf') { // rajadas de vento varrendo a tela
    for (let i = 0; i < 10; i++) {
      const top = 6 + ((i * 17) % 86);
      const delay = ((i * 7) % 10) / 8;
      const width = 90 + ((i * 31) % 150);
      html += `<span class="hero-wind-streak" aria-hidden="true" ` +
        `style="top:${top}%;width:${width}px;animation-delay:${delay}s"></span>`;
    }
  }
  return html;
}
function showHeroEffect(stickerId) {
  const sticker = stickerById(stickerId);
  if (!sticker || sticker.kit !== 'herois') return false;
  const fx = HERO_EFFECTS[sticker.animation];
  if (!fx) return false;
  if (heroFxActive) return false; // anti-spam visual: um por vez
  if (winkFxActive) { // espera o wink acabar, sem empilhar
    pendingFullscreenFx = { kind: 'hero', id: sticker.id };
    return true;
  }
  const overlay = $('hero-fullscreen');
  if (!overlay) return false;
  const reduced = !!(window.matchMedia
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  heroFxActive = true;
  const extra = sticker.animation === 'megafone'
    ? '<div class="hero-fx-shout">OU, OU, OU!</div>'
    : sticker.animation === 'noite' ? '<div class="hero-fx-moon" aria-hidden="true">🌙</div>' : '';
  overlay.innerHTML = `<div class="hero-stage hero-fx-${sticker.animation}${reduced ? ' hero-reduced' : ''}">` +
    `<div class="hero-fx-bg" aria-hidden="true"></div>` +
    (reduced ? '' : heroParticlesHtml(fx)) +
    `${artImg(sticker.file, sticker.label, 'hero-fx-hero')}${extra}</div>`;
  overlay.classList.remove('hidden');
  overlay.classList.remove('play');
  void overlay.offsetWidth;
  overlay.classList.add('play');
  if (fx.shake && !reduced) { // pedra: a tela treme com o impacto
    document.body.classList.remove('wink-shake');
    void document.body.offsetWidth;
    document.body.classList.add('wink-shake');
    setTimeout(() => document.body.classList.remove('wink-shake'), 900);
  }
  (sounds[fx.sound] || sounds.wink)();
  vibratePattern(fx.vibrate || 60); // reduced-motion: só toque leve
  clearTimeout(showHeroEffect._t);
  showHeroEffect._t = setTimeout(() => {
    overlay.classList.add('hidden');
    overlay.classList.remove('play');
    overlay.innerHTML = '';
    heroFxActive = false;
    const pending = pendingFullscreenFx;
    pendingFullscreenFx = null;
    if (pending && pending.kind === 'wink') showWink(pending.id);
    else if (pending && pending.kind === 'hero') showHeroEffect(pending.id);
    else if (pending && pending.kind === 'car') showCarEffect(pending.id);
  }, reduced ? 1400 : 2600);
  return true;
}
// Carro passando na tela 🏎️💨 (wilton, 2026-12-12): o carro
// atravessa com neon, poeira levantando atrás e a frase de
// aventura dele. Um efeito de tela cheia por vez, igual herói.
function showCarEffect(stickerId, opts = {}) {
  const sticker = stickerById(stickerId);
  if (!sticker || sticker.kit !== 'carros') return false;
  if (heroFxActive) return false;
  if (winkFxActive) { pendingFullscreenFx = { kind: 'car', id: sticker.id }; return true; }
  const overlay = $('hero-fullscreen');
  if (!overlay) return false;
  const reduced = reducedMotion();
  heroFxActive = true;
  // Cena elaborada no padrão dos heróis (wilton, 2026-12-12): fundo
  // tingido pelo neon do carro, vento varrendo, faíscas brilhando,
  // poeira levantando atrás, pista com faixa correndo e a frase
  // gritada igual ao OU, OU, OU! do megafone.
  let fxHtml = '';
  if (!reduced) {
    for (let i = 0; i < 16; i++) { // rajadas de vento / linhas de velocidade
      fxHtml += `<span class="car-fx-wind" aria-hidden="true" style="top:${4 + ((i * 13) % 78)}%;` +
        `width:${110 + ((i * 47) % 220)}px;animation-delay:${((i * 7) % 12) / 10}s"></span>`;
    }
    for (let i = 0; i < 30; i++) { // faíscas do neon voando
      const size = 5 + ((i * 11) % 12);
      fxHtml += `<span class="car-fx-spark" aria-hidden="true" style="left:${(i * 37 + 5) % 98}%;` +
        `top:${12 + ((i * 29) % 72)}%;width:${size}px;height:${size}px;` +
        `animation-delay:${((i * 13) % 14) / 10}s;--drift:${((i * 53) % 201) - 140}px"></span>`;
    }
    for (let i = 0; i < 38; i++) { // poeira levantando atrás do carro
      const size = 18 + ((i * 17) % 64);
      fxHtml += `<span class="car-fx-dust" aria-hidden="true" style="left:${(i * 41) % 96}%;` +
        `bottom:${6 + ((i * 17) % 30)}%;width:${size}px;height:${size}px;` +
        `animation-delay:${((i * 11) % 12) / 10}s"></span>`;
    }
  }
  overlay.innerHTML = `<div class="hero-stage car-fx-stage${opts.premium ? ' car-fx-premium' : ''}${reduced ? ' hero-reduced' : ''}" ` +
    `style="--car-body:${sticker.carBody || '#e53935'};--car-neon:${sticker.carNeon || '#00e5ff'}">` +
    `<div class="car-fx-bg" aria-hidden="true"></div>` +
    `<div class="car-fx-sun" aria-hidden="true"></div>${fxHtml}` +
    `<div class="car-fx-road" aria-hidden="true"><span class="car-fx-road-dashes"></span></div>` +
    `<div class="car-fx-car">${carStickerSvg(sticker, 'car-fx-art')}</div>` +
    `<div class="car-fx-shout">${esc(sticker.phrase || sticker.label)}</div>` +
    (opts.premium ? '<div class="car-fx-premium-pill">👑 EDIÇÃO PREMIUM 🏎️</div>' : '') + '</div>';
  overlay.classList.remove('hidden');
  overlay.classList.remove('play');
  void overlay.offsetWidth;
  overlay.classList.add('play');
  if (!reduced) { // largada treme a tela, igual à pedra do herói
    document.body.classList.remove('wink-shake');
    void document.body.offsetWidth;
    document.body.classList.add('wink-shake');
    setTimeout(() => document.body.classList.remove('wink-shake'), 650);
  }
  (sounds.carRace || sounds.wink)();
  vibratePattern([90, 45, 130, 45, 220, 60, 140, 60, 90]);
  clearTimeout(showHeroEffect._t);
  showHeroEffect._t = setTimeout(() => {
    overlay.classList.add('hidden');
    overlay.classList.remove('play');
    overlay.innerHTML = '';
    heroFxActive = false;
    const pending = pendingFullscreenFx;
    pendingFullscreenFx = null;
    if (pending && pending.kind === 'wink') showWink(pending.id);
    else if (pending && pending.kind === 'hero') showHeroEffect(pending.id);
    else if (pending && pending.kind === 'car') showCarEffect(pending.id);
  }, reduced ? 1400 : 3000);
  return true;
}
function showWink(id) {
  const wink = winkById(id);
  if (!wink) return false;
  // Carros Premium: wink grandão = cena elaborada do carro em
  // tela cheia (vento, poeira, neon, ronco), edição premium.
  if (wink.kit === 'carros-premium' && wink.carSticker) {
    return showCarEffect(wink.carSticker, { premium: true });
  }
  if (heroFxActive) { // um efeito de tela cheia por vez
    pendingFullscreenFx = { kind: 'wink', id: wink.id };
    return true;
  }
  winkFxActive = true;
  const overlay = $('wink-fullscreen');
  overlay.innerHTML = winkOverlayHtml(wink);
  overlay.classList.remove('hidden');
  // Reinicia a animação mesmo se outro wink acabou de passar.
  overlay.classList.remove('play');
  void overlay.offsetWidth;
  overlay.classList.add('play');
  if ((wink.id === 'mao' || wink.id === 'cartao-vermelho') && !reducedMotion()) { // a batida/cartão treme a tela
    document.body.classList.remove('wink-shake');
    void document.body.offsetWidth;
    document.body.classList.add('wink-shake');
    setTimeout(() => document.body.classList.remove('wink-shake'), 700);
  }
  const sound = sounds[WINK_SOUNDS[wink.id]] || sounds.wink;
  sound();
  vibratePattern(WINK_VIBRATE[wink.id] || 60);
  clearTimeout(showWink._t);
  showWink._t = setTimeout(() => {
    overlay.classList.add('hidden');
    overlay.classList.remove('play');
    overlay.innerHTML = '';
    winkFxActive = false;
    const pending = pendingFullscreenFx;
    pendingFullscreenFx = null;
    if (pending && pending.kind === 'hero') showHeroEffect(pending.id);
    else if (pending && pending.kind === 'car') showCarEffect(pending.id);
    else if (pending && pending.kind === 'wink') showWink(pending.id);
  }, 2700);
  return true;
}
$('input-photo').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  if (!state.inCall) return toast('Entre numa chamada para compartilhar foto.');
  try {
    const dataUrl = await resizeImage(file, 1024);
    sendWs({ type: 'photo', dataUrl });
    addMediaMsg('Você', `<img loading="lazy" decoding="async" src="${dataUrl}" alt="foto compartilhada">`, true);
  } catch { toast('Não consegui ler essa foto.'); }
});
// Sem compartilhamento/player de música na chamada: o "ouvindo agora"
// é definido no perfil e aparece só na lista de contatos aceitos.
$('btn-report').addEventListener('click', async () => {
  if (!state.partner) return;
  const reason = prompt('Motivo da denúncia (a equipe do ChamaAí vai registrar):');
  if (reason === null) return;
  try {
    await api('/api/report', { method: 'POST', body: { userId: state.partner.id, reason, context: 'video' } });
    toast('Denúncia registrada. Obrigado por avisar. 🚩');
  } catch (ex) { toast(ex.message); }
});
$('btn-block').addEventListener('click', async () => {
  if (!state.partner) return;
  if (!confirm(`Bloquear ${state.partner.nickname}? A pessoa não poderá mais te chamar nem te adicionar.`)) return;
  try {
    await api('/api/block', { method: 'POST', body: { userId: state.partner.id } });
    toast('Pessoa bloqueada. ⛔');
    endCall();
    loadContacts();
  } catch (ex) { toast(ex.message); }
});

// ---------- Chat de texto + emoticons ----------
function addChatMsg(who, text, mine) {
  const div = document.createElement('div');
  div.className = 'msg ' + (mine ? 'me' : 'them');
  div.innerHTML = `<span class="who">${esc(who)}</span>${esc(text)}`;
  $('chat-box').appendChild(div);
  $('chat-box').scrollTop = $('chat-box').scrollHeight;
}
function addMediaMsg(who, html, mine) {
  const div = document.createElement('div');
  div.className = 'msg ' + (mine ? 'me' : 'them');
  div.innerHTML = `<span class="who">${esc(who)}</span>${html}`;
  $('chat-box').appendChild(div);
  $('chat-box').scrollTop = $('chat-box').scrollHeight;
}
function addSystemMsg(text) {
  const div = document.createElement('div');
  div.className = 'msg system';
  div.textContent = text;
  $('chat-box').appendChild(div);
  $('chat-box').scrollTop = $('chat-box').scrollHeight;
}
$('chat-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const text = $('chat-input').value.trim();
  if (!text) return;
  if (!state.inCall) return toast('Entre numa chamada para conversar por texto.');
  sendWs({ type: 'chat', text });
  addChatMsg('Você', text, true);
  $('chat-input').value = '';
});
$('emoticons').innerHTML = EMOTICONS.map((e) => `<button type="button">${e}</button>`).join('');
$('btn-emoticons').addEventListener('click', () => {
  const bar = $('emoticons');
  if (!bar.classList.contains('hidden')) {
    navBackOr(() => bar.classList.add('hidden'),
      (cur, prev) => cur.layers.includes('emoticons')
        && !prev.layers.includes('emoticons'));
    return;
  }
  bar.classList.remove('hidden');
  navPushSnapshot();
});
$('emoticons').addEventListener('click', (e) => {
  if (e.target.tagName === 'BUTTON') {
    $('chat-input').value += e.target.textContent;
    $('chat-input').focus();
  }
});


// ---------- Músicas do aparelho (player local) ----------
// As músicas baixadas no celular ficam SÓ no aparelho (IndexedDB):
// nenhum arquivo de áudio sobe para o servidor. Para o servidor vai
// apenas o título do "ouvindo agora", como já acontecia no perfil.
// Trocar de aba dentro do site NÃO para a música; entrar em
// videochamada PAUSA (não interferir no áudio da chamada).
const MUSIC_MAX_TRACKS = 500;
const MUSIC_MAX_BYTES = 25 * 1024 * 1024;        // 25 MB por música copiada
const MUSIC_MAX_TOTAL = 300 * 1024 * 1024;       // 300 MB copiados no total
const MUSIC_FOLDER_MAX_BYTES = 120 * 1024 * 1024; // pasta: referência, sem copiar
const MUSIC_MIN_BYTES = 100 * 1024;              // abaixo disso é toque/áudio curto
// Tetos da varredura de pasta (2026-12-20, erro de memória no
// Moto G17): pasta enorme (raiz/Download cheio) não pode travar
// o aparelho. Ao bater o teto, para, mantém o que já achou e
// pede uma pasta menor — sem apagar nada da lista.
const MUSIC_SCAN_MAX_ENTRIES = 3000;             // arquivos+pastas vistos por pasta
const MUSIC_SCAN_MAX_DIRS = 1000;                // subpastas visitadas por pasta
const MUSIC_SCAN_YIELD_EVERY = 50;               // cede a thread a cada N entradas
const MUSIC_LIST_PAGE = 40;                      // itens da lista por vez (rolagem leve)
const musicAudio = new Audio();
musicAudio.preload = 'metadata';

// MUSIC-PURE-START (funções puras, testáveis fora do navegador)
function cleanTrackTitle(fileName) {
  let t = String(fileName || 'Música').replace(/\.[a-z0-9]{2,5}$/i, '');
  t = t.replace(/[_]+/g, ' ').replace(/\s+/g, ' ').trim();
  t = t.replace(/^\d{1,3}\s*[-–.)]\s*/, ''); // número da faixa no começo
  return (t || 'Música').slice(0, 120);
}
function formatMusicTime(sec) {
  if (!Number.isFinite(sec) || sec < 0) return '0:00';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return m + ':' + String(s).padStart(2, '0');
}
// Próxima faixa ao terminar uma música. Retorna -1 para parar.
function nextTrackIndex(current, count, shuffle, repeat, random) {
  if (count <= 0) return -1;
  if (repeat === 'one') return current;
  if (shuffle) {
    if (count === 1) return repeat === 'all' ? 0 : -1;
    let n = current;
    while (n === current) n = Math.floor((random || Math.random)() * count);
    return n;
  }
  if (current + 1 < count) return current + 1;
  return repeat === 'all' ? 0 : -1;
}
// Vídeo (mp4/3gp/webm) fica FORA da varredura de pasta: pesa,
// não é música e ajudava a estourar a memória (2026-12-20). O
// seletor manual continua accept="audio/*", sem depender disto.
const MUSIC_AUDIO_EXTS = ['mp3','m4a','aac','ogg','oga','wav','flac','amr','wma','aif','aiff'];
function isMusicAudioName(name) {
  const ext = String(name || '').toLowerCase().split('.').pop();
  // .opus fica fora de propósito: é o áudio de WhatsApp, não música.
  return MUSIC_AUDIO_EXTS.includes(ext);
}
// Cede a thread pro aparelho respirar (pintar a tela, coletar
// lixo) no meio de uma varredura longa.
function musicYield() {
  return new Promise((resolve) => setTimeout(resolve, 0));
}
function musicTrackKey(folderId, path, name, size) {
  return folderId ? folderId + '|' + String(path || name || '')
    : 'manual|' + String(name || '') + '|' + String(size || 0);
}
function musicSkipDirName(name) {
  const n = String(name || '').toLowerCase();
  return n.startsWith('.') || ['whatsapp','telegram','android','thumbnails','cache'].includes(n);
}
// Paginação leve da lista (2026-12-20, lag ao rolar no Moto G17):
// montar até 500 itens de uma vez (degradê + sombra em cada um)
// travava a rolagem. Renderiza uma página por vez e vai
// acrescentando conforme a pessoa desce — sem esconder música:
// busca continua valendo pra lista inteira.
function musicListPage(total, limit, pageSize) {
  const page = Math.max(1, pageSize || MUSIC_LIST_PAGE);
  const render = Math.max(0, Math.min(total || 0, limit || page));
  return { render, hasMore: render < (total || 0), nextLimit: render + page };
}
// Menor limite (múltiplo da página) que inclui a posição pos
// da lista filtrada — pra faixa tocando nunca ficar de fora.
function musicLimitForPos(pos, pageSize) {
  const page = Math.max(1, pageSize || MUSIC_LIST_PAGE);
  return (Math.floor(Math.max(0, pos) / page) + 1) * page;
}
// MUSIC-PURE-END

// --- IndexedDB: guarda os arquivos no aparelho entre aberturas ---
// Uma conexão reaproveitada (2026-12-20): antes abria e fechava
// o banco a CADA faixa da varredura, pesando no aparelho fraco.
let musicDbPromise = null;
function musicDb() {
  if (musicDbPromise) return musicDbPromise;
  musicDbPromise = new Promise((resolve, reject) => {
    if (!window.indexedDB) return reject(new Error('sem IndexedDB'));
    const req = indexedDB.open('chamaai-music', 2);
    req.onupgradeneeded = () => {
      // v1 -> v2: músicas já guardadas ficam; entram pastas
      // autorizadas e a lista de removidas (mídia automática 🎵).
      if (!req.result.objectStoreNames.contains('tracks')) {
        req.result.createObjectStore('tracks', { keyPath: 'id' });
      }
      if (!req.result.objectStoreNames.contains('folders')) {
        req.result.createObjectStore('folders', { keyPath: 'id' });
      }
      if (!req.result.objectStoreNames.contains('hidden')) {
        req.result.createObjectStore('hidden', { keyPath: 'key' });
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      // Outra aba/versão pedindo o banco: solta e reabre na próxima.
      db.onversionchange = () => { db.close(); musicDbPromise = null; };
      db.onclose = () => { musicDbPromise = null; };
      resolve(db);
    };
    req.onerror = () => { musicDbPromise = null; reject(req.error); };
  });
  return musicDbPromise;
}
async function musicStore(mode, run, storeName) {
  const db = await musicDb();
  return new Promise((resolve, reject) => {
    let tx;
    try {
      tx = db.transaction(storeName || 'tracks', mode);
    } catch (err) {
      musicDbPromise = null; // conexão morta: próxima chamada reabre
      return reject(err);
    }
    const store = tx.objectStore(storeName || 'tracks');
    const req = run(store);
    tx.oncomplete = () => resolve(req && req.result);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}
const musicDbGet = (id) => musicStore('readonly', (st) => st.get(id));
const musicDbPut = (track) => musicStore('readwrite', (st) => st.put(track));
// Lote numa transação só (varredura): 50 faixas de uma vez em
// vez de 50 idas ao banco.
const musicDbPutMany = (tracks) => (!tracks.length ? Promise.resolve()
  : musicStore('readwrite', (st) => {
    let req;
    for (const t of tracks) req = st.put(t);
    return req;
  }));
const musicDbDelete = (id) => musicStore('readwrite', (st) => st.delete(id));
const musicDbDeleteMany = (ids) => (!ids.length ? Promise.resolve()
  : musicStore('readwrite', (st) => {
    let req;
    for (const id of ids) req = st.delete(id);
    return req;
  }));
// Lista as faixas SEM trazer os blobs copiados pra memória:
// cursor um a um, soltando o arquivo de cada registro (só fica
// hasBlob). O blob volta sob demanda ao tocar (resolveTrackBlob).
// Antes o getAll() carregava até 300 MB copiados de uma vez.
async function musicDbAllMeta() {
  const db = await musicDb();
  return new Promise((resolve, reject) => {
    const out = [];
    let tx;
    try {
      tx = db.transaction('tracks', 'readonly');
    } catch (err) {
      musicDbPromise = null;
      return reject(err);
    }
    const req = tx.objectStore('tracks').openCursor();
    req.onsuccess = () => {
      const cursor = req.result;
      if (!cursor) return;
      const t = cursor.value;
      if (t && (t.blob || t.handle)) {
        if (t.blob) { t.hasBlob = true; delete t.blob; }
        out.push(t);
      }
      cursor.continue();
    };
    req.onerror = () => reject(req.error);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
    tx.oncomplete = () => resolve(out);
  });
}
const musicFoldersAll = () => musicStore('readonly', (st) => st.getAll(), 'folders');
const musicFolderPut = (f) => musicStore('readwrite', (st) => st.put(f), 'folders');
const musicFolderDelete = (id) => musicStore('readwrite', (st) => st.delete(id), 'folders');
const musicHiddenAll = () => musicStore('readonly', (st) => st.getAll(), 'hidden');
const musicHiddenPut = (h) => musicStore('readwrite', (st) => st.put(h), 'hidden');
const musicHiddenDelete = (key) => musicStore('readwrite', (st) => st.delete(key), 'hidden');
const musicHiddenClear = () => musicStore('readwrite', (st) => st.clear(), 'hidden');

// Faixa da pasta guarda só a referência (handle): o arquivo continua
// onde está no celular, sem duplicar espaço. Na hora de tocar,
// pede o arquivo de volta (permissão já autorizada pela pessoa).
async function resolveTrackBlob(track) {
  if (!track) return null;
  if (track.blob) return track.blob;
  // Cópia manual guardada: busca só ESTE blob no banco, sem
  // segurar ele na lista (memória leve; próxima vez busca de novo).
  if (track.hasBlob) {
    const saved = await musicDbGet(track.id).catch(() => null);
    if (saved && saved.blob) return saved.blob;
  }
  if (!track.handle || !track.handle.getFile) return null;
  if (track.handle.queryPermission) {
    let perm = await track.handle.queryPermission({ mode: 'read' }).catch(() => 'denied');
    if (perm !== 'granted' && track.handle.requestPermission) {
      perm = await track.handle.requestPermission({ mode: 'read' }).catch(() => 'denied');
    }
    if (perm !== 'granted') throw new Error('sem permissão da pasta');
  }
  return track.handle.getFile();
}

async function loadMusicLibrary() {
  if (state.music.loaded) { renderMusicList(); return; }
  try {
    const [tracks, folders, hidden] = await Promise.all([
      musicDbAllMeta(), musicFoldersAll().catch(() => []), musicHiddenAll().catch(() => []),
    ]);
    state.music.folders = (folders || []).filter((f) => f && f.handle);
    state.music.hidden = hidden || [];
    const hiddenKeys = new Set(state.music.hidden.map((h) => h.key));
    state.music.tracks = (tracks || [])
      .filter((t) => t && (t.hasBlob || t.blob || t.handle))
      .filter((t) => !hiddenKeys.has(musicTrackKey(t.folderId, t.path, t.name, t.size)))
      .sort((a, b) => String(a.title || '').localeCompare(String(b.title || ''), 'pt-BR'));
    state.music.loaded = true;
    try {
      const prefs = JSON.parse(localStorage.getItem('chamaai_music_prefs') || '{}');
      state.music.shuffle = !!prefs.shuffle;
      if (['off', 'all', 'one'].includes(prefs.repeat)) state.music.repeat = prefs.repeat;
    } catch { /* sem preferência guardada */ }
  } catch {
    $('music-msg').textContent =
      'Este navegador não deixou guardar as músicas no aparelho. Você ainda pode adicionar e ouvir agora, mas ao fechar pode precisar escolher de novo.';
    state.music.loaded = true;
  }
  renderMusicList();
  renderMusicPlayer();
}
function saveMusicPrefs() {
  try {
    localStorage.setItem('chamaai_music_prefs',
      JSON.stringify({ shuffle: state.music.shuffle, repeat: state.music.repeat }));
  } catch { /* ok */ }
}

$('input-music').addEventListener('change', async (e) => {
  const files = [...(e.target.files || [])];
  e.target.value = ''; // permite escolher os mesmos arquivos de novo
  if (!files.length) return;
  await loadMusicLibrary();
  let added = 0;
  const skipped = [];
  let total = state.music.tracks.filter((t) => t.blob || t.hasBlob)
    .reduce((sum, t) => sum + (t.size || 0), 0);
  const nameSize = new Set(state.music.tracks.map((t) => t.name + '|' + t.size));
  for (const file of files) {
    if (state.music.tracks.length >= MUSIC_MAX_TRACKS) {
      skipped.push('limite de 500 músicas na lista');
      break;
    }
    if (file.size > MUSIC_MAX_BYTES) { skipped.push(`"${file.name}" passa de 25 MB`); continue; }
    if (total + file.size > MUSIC_MAX_TOTAL) { skipped.push('limite de 300 MB no total'); break; }
    if (nameSize.has(file.name + '|' + file.size)) {
      skipped.push(`"${file.name}" já está na lista`);
      continue;
    }
    const track = {
      id: 'm' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8),
      title: cleanTrackTitle(file.name),
      name: file.name,
      size: file.size,
      type: file.type || '',
      addedAt: Date.now() + added,
      source: 'manual',
      blob: file,
    };
    // Escolheu de novo na mão = quer de volta: sai das removidas.
    const hKey = musicTrackKey(null, null, file.name, file.size);
    state.music.hidden = state.music.hidden.filter((h) => h.key !== hKey);
    musicHiddenDelete(hKey).catch(() => {});
    try {
      await musicDbPut(track);
      // Guardada no banco: solta o arquivo da memória da lista
      // (volta sob demanda ao tocar). Se não guardou, fica o
      // blob pra ouvir agora, como antes.
      track.hasBlob = true;
      delete track.blob;
    } catch { /* ouve agora; pode não ficar guardada */ }
    nameSize.add(file.name + '|' + file.size);
    state.music.tracks.push(track);
    total += file.size;
    added += 1;
  }
  state.music.tracks.sort((a, b) => String(a.title || '').localeCompare(String(b.title || ''), 'pt-BR'));
  renderMusicList();
  $('music-msg').textContent = added
    ? `🎵 ${added} música(s) adicionada(s), guardada(s) só no seu aparelho.`
    : 'Nenhuma música adicionada.';
  if (skipped.length) toast('Não entrou: ' + skipped.slice(0, 2).join('; '));
});

function renderMusicAutoCard() {
  const count = $('music-auto-count');
  if (!count) return;
  const n = state.music.tracks.length;
  count.textContent = '✨ ' + n + (n === 1 ? ' música encontrada' : ' músicas encontradas');
  const foldersEl = $('music-auto-folders');
  if (foldersEl) {
    foldersEl.innerHTML = state.music.folders.map((f) =>
      `<span class="music-auto-folder">📁 ${esc(f.name || 'Pasta de músicas')}` +
      `<button type="button" data-music-folder-remove="${esc(f.id)}" aria-label="Desautorizar pasta ${esc(f.name || '')}">✕</button></span>`).join('');
  }
  const refresh = $('music-auto-refresh');
  if (refresh) refresh.classList.toggle('hidden', !state.music.folders.length);
  const restore = $('music-auto-restore');
  if (restore) {
    restore.classList.toggle('hidden', !state.music.hidden.length);
    restore.textContent = '↩️ Restaurar removidas (' + state.music.hidden.length + ')';
  }
  const pull = $('music-auto-btn');
  if (pull) {
    pull.disabled = state.music.scanning;
    pull.textContent = state.music.scanning ? '🔎 Procurando suas músicas…'
      : state.music.folders.length ? '📁 Puxar de outra pasta também' : '📁 Puxar minhas músicas';
  }
}
// Lista paginada leve (2026-12-20): só MUSIC_LIST_PAGE itens no
// DOM por vez; ao chegar perto do fim (sentinela observada) ou
// tocar em "Mostrar mais", ACRESCENTA a próxima página sem
// reconstruir o que já está na tela — rolar não trava e a
// posição não pula. Busca nova volta pra primeira página;
// remover/tocar preserva quantos já estavam abertos.
let musicListLimit = MUSIC_LIST_PAGE;
let musicListQuery = null;
let musicListObserver = null;
function musicShownTracks() {
  const q = String(state.music.query || '').trim().toLowerCase();
  return state.music.tracks
    .map((t, i) => ({ t, i }))
    .filter(({ t }) => !q || String(t.title || '').toLowerCase().includes(q));
}
function musicItemHtml(t, i) {
  const isCurrent = i === state.music.index;
  const playing = isCurrent && !musicAudio.paused && !musicAudio.ended;
  return `<li class="music-item${isCurrent ? ' playing' : ''}" data-music-item="${i}">
      <span class="music-cover" aria-hidden="true">${playing ? '🎵' : '🎧'}</span>
      <div class="music-info">
        <div class="music-title">${isCurrent ? '🎵 ' : ''}${esc(t.title)}</div>
        <div class="music-sub">${(t.size / 1048576).toFixed(1).replace('.', ',')} MB · ${t.folderId ? '📁 da pasta' : 'no aparelho'}</div>
      </div>
      <button type="button" class="btn small" data-music-play="${i}" aria-label="${playing ? 'Pausar' : 'Tocar'} ${esc(t.title)}">${playing ? '⏸️' : '▶️'}</button>
      <button type="button" class="btn small danger" data-music-remove="${esc(t.id)}" aria-label="Remover ${esc(t.title)} da lista">🗑️ Remover</button>
    </li>`;
}
function musicMoreHtml(rest) {
  return `<li class="music-more"><button type="button" class="btn" data-music-more>` +
    `⬇️ Mostrar mais músicas (${rest} restante${rest === 1 ? '' : 's'})</button></li>`;
}
function observeMusicMore(list) {
  if (musicListObserver) { musicListObserver.disconnect(); musicListObserver = null; }
  const sentinel = list.querySelector('[data-music-more]');
  if (!sentinel || typeof IntersectionObserver !== 'function') return;
  musicListObserver = new IntersectionObserver((entries) => {
    if (entries.some((e) => e.isIntersecting)) growMusicList();
  }, { rootMargin: '700px 0px' });
  musicListObserver.observe(sentinel.closest('li') || sentinel);
}
// Acrescenta a próxima página no fim, sem tocar nos itens já
// desenhados (nada de innerHTML na lista inteira ao rolar).
function growMusicList() {
  const list = $('music-list');
  if (!list) return;
  const shown = musicShownTracks();
  const page = musicListPage(shown.length, musicListLimit, MUSIC_LIST_PAGE);
  if (!page.hasMore) return;
  const from = page.render;
  musicListLimit = page.nextLimit;
  const next = musicListPage(shown.length, musicListLimit, MUSIC_LIST_PAGE);
  const moreLi = list.querySelector('.music-more');
  const html = shown.slice(from, next.render)
    .map(({ t, i }) => musicItemHtml(t, i)).join('') +
    (next.hasMore ? musicMoreHtml(shown.length - next.render) : '');
  if (moreLi) moreLi.outerHTML = html;
  else list.insertAdjacentHTML('beforeend', html);
  observeMusicMore(list);
}
function renderMusicList() {
  const list = $('music-list');
  if (!list) return;
  renderMusicAutoCard();
  const q = String(state.music.query || '').trim().toLowerCase();
  if (q !== musicListQuery) { musicListQuery = q; musicListLimit = MUSIC_LIST_PAGE; }
  if (!state.music.tracks.length) {
    list.innerHTML = '<li class="muted">Nenhuma música ainda. Toque em "📁 Puxar minhas músicas", autorize a pasta uma vez e ele encontra tudo sozinho. 🎵</li>';
    return;
  }
  const shown = musicShownTracks();
  if (!shown.length) {
    list.innerHTML = '<li class="muted">Nenhuma música com esse nome na sua lista. 🔎</li>';
    return;
  }
  // A faixa atual nunca fica fora da página desenhada.
  const currentPos = shown.findIndex(({ i }) => i === state.music.index);
  if (currentPos >= musicListLimit) {
    musicListLimit = musicLimitForPos(currentPos, MUSIC_LIST_PAGE);
  }
  const page = musicListPage(shown.length, musicListLimit, MUSIC_LIST_PAGE);
  list.innerHTML = shown.slice(0, page.render)
    .map(({ t, i }) => musicItemHtml(t, i)).join('') +
    (page.hasMore ? musicMoreHtml(shown.length - page.render) : '');
  observeMusicMore(list);
}
// Play/pause/troca de faixa: mexe SÓ nos itens envolvidos, sem
// reconstruir a lista (reconstruir até 500 itens a cada play
// era parte do lag e fazia a rolagem pular).
function updateMusicListPlaying() {
  const list = $('music-list');
  if (!list) return;
  const shown = musicShownTracks();
  const currentPos = shown.findIndex(({ i }) => i === state.music.index);
  if (currentPos >= musicListLimit) {
    // Faixa nova além da página aberta: abre até ela e desenha.
    renderMusicList();
    return;
  }
  list.querySelectorAll('[data-music-item]').forEach((li) => {
    const i = Number(li.dataset.musicItem);
    const track = state.music.tracks[i];
    if (!track) return;
    const isCurrent = i === state.music.index;
    const playing = isCurrent && !musicAudio.paused && !musicAudio.ended;
    if (li.classList.contains('playing') === isCurrent &&
        li.dataset.musicPlaying === String(playing)) return;
    li.classList.toggle('playing', isCurrent);
    li.dataset.musicPlaying = String(playing);
    const cover = li.querySelector('.music-cover');
    if (cover) cover.textContent = playing ? '🎵' : '🎧';
    const title = li.querySelector('.music-title');
    if (title) title.textContent = (isCurrent ? '🎵 ' : '') + track.title;
    const btn = li.querySelector('[data-music-play]');
    if (btn) {
      btn.textContent = playing ? '⏸️' : '▶️';
      btn.setAttribute('aria-label', (playing ? 'Pausar ' : 'Tocar ') + track.title);
    }
  });
}
$('music-list').addEventListener('click', async (e) => {
  if (e.target.closest('[data-music-more]')) { growMusicList(); return; }
  const playBtn = e.target.closest('[data-music-play]');
  const removeBtn = e.target.closest('[data-music-remove]');
  if (playBtn) {
    const i = Number(playBtn.dataset.musicPlay);
    if (i === state.music.index && musicAudio.src) toggleMusic();
    else playTrack(i);
    return;
  }
  if (removeBtn) {
    const id = removeBtn.dataset.musicRemove;
    const i = state.music.tracks.findIndex((t) => t.id === id);
    if (i < 0) return;
    const removed = state.music.tracks[i];
    if (i === state.music.index) stopMusic();
    state.music.tracks.splice(i, 1);
    if (state.music.index > i) state.music.index -= 1;
    // Removida não volta sozinha na próxima varredura — mas nunca
    // apaga do celular; "Restaurar removidas" traz de volta.
    const hKey = musicTrackKey(removed.folderId, removed.path, removed.name, removed.size);
    const entry = { key: hKey, title: removed.title, removedAt: Date.now() };
    state.music.hidden = state.music.hidden.filter((h) => h.key !== hKey).concat(entry);
    try { await musicHiddenPut(entry); } catch { /* vale nesta abertura */ }
    try { await musicDbDelete(id); } catch { /* já saiu da lista */ }
    renderMusicList();
    renderMusicPlayer();
    toast('Removida da lista do ChamaAí. No celular ela continua. 🎵');
  }
});

// ---------- Mídia automática por pasta 🎵 (2026-12-20) ----------
// Amostra aprovada pelo wilton: autorizar uma vez -> ele encontra
// -> você tira o que não quer. Usa File System Access (Chrome
// Android): a pessoa escolhe a pasta de músicas (Music/Download),
// o app varre ela e as subpastas e guarda só a REFERÊNCIA de
// cada música — nada copia, nada sobe pro servidor. Removida
// entra nas ocultas e não volta sozinha; restaurar limpa e
// varre de novo. Sem suporte à pasta, cai no seletor de arquivos.
function musicFolderSupported() {
  return typeof window.showDirectoryPicker === 'function';
}
async function scanMusicFolder(folder, opts) {
  const interactive = !!(opts && opts.interactive);
  const handle = folder.handle;
  if (handle.queryPermission) {
    let perm = await handle.queryPermission({ mode: 'read' }).catch(() => 'denied');
    if (perm !== 'granted' && interactive && handle.requestPermission) {
      perm = await handle.requestPermission({ mode: 'read' }).catch(() => 'denied');
    }
    if (perm !== 'granted') return { ok: false, reason: 'permission' };
  }
  const hiddenKeys = new Set(state.music.hidden.map((h) => h.key));
  // Sets pré-computados (2026-12-20): nada de some() dentro do
  // loop — com pasta cheia aquilo virava O(n²) e pesava demais.
  const existingKeys = new Set(state.music.tracks.map((t) =>
    musicTrackKey(t.folderId, t.path, t.name, t.size)));
  const nameSize = new Set(state.music.tracks.map((t) => t.name + '|' + t.size));
  const seen = new Set();
  let found = 0, added = 0, skippedHidden = 0, skippedSmall = 0;
  let entriesSeen = 0, dirsSeen = 0, truncated = false;
  // Faixas novas guardadas em lote (1 transação a cada 50).
  const pendingPuts = [];
  const flushPuts = async () => {
    if (!pendingPuts.length) return;
    const batch = pendingPuts.splice(0, pendingPuts.length);
    try { await musicDbPutMany(batch); } catch { /* ouve agora */ }
  };
  // Pilha (profundidade): acha música logo nas primeiras
  // subpastas, mesmo se a pasta-mãe for enorme.
  const queue = [{ dir: handle, path: '', depth: 0 }];
  let stopScan = false;
  while (queue.length && !stopScan) {
    const { dir, path, depth } = queue.pop();
    dirsSeen += 1;
    if (dirsSeen > MUSIC_SCAN_MAX_DIRS) { truncated = true; break; }
    let entries;
    try { entries = dir.values(); } catch { continue; }
    for await (const entry of entries) {
      if (!entry) continue;
      entriesSeen += 1;
      if (entriesSeen > MUSIC_SCAN_MAX_ENTRIES) {
        truncated = true; stopScan = true; break;
      }
      // Cede a thread e mostra progresso sem render pesado:
      // só o texto, nada de reconstruir lista/cartão aqui.
      if (entriesSeen % MUSIC_SCAN_YIELD_EVERY === 0) {
        const msg = $('music-msg');
        if (msg) {
          msg.textContent = '🔎 Procurando… ' + state.music.tracks.length +
            ' música(s) na lista.';
        }
        await musicYield();
      }
      const entryPath = path ? path + '/' + entry.name : entry.name;
      if (entry.kind === 'directory') {
        if (depth < 8 && !musicSkipDirName(entry.name)) {
          if (dirsSeen + queue.length >= MUSIC_SCAN_MAX_DIRS) {
            // Teto de pastas: não enfileira mais, mas termina
            // as já enfileiradas (não volta de mãos vazias).
            truncated = true;
          } else {
            queue.push({ dir: entry, path: entryPath, depth: depth + 1 });
          }
        }
        continue;
      }
      if (entry.kind !== 'file') continue;
      const key = musicTrackKey(folder.id, entryPath);
      if (!isMusicAudioName(entry.name)) {
        // Vídeo/outro arquivo não entra; mas se uma faixa antiga
        // (ex.: mp4 de antes) já está na lista, ela não some
        // sozinha só por causa desta regra nova.
        if (existingKeys.has(key)) { seen.add(key); found += 1; }
        continue;
      }
      seen.add(key);
      if (hiddenKeys.has(key)) { skippedHidden += 1; continue; }
      if (existingKeys.has(key)) { found += 1; continue; }
      if (state.music.tracks.length >= MUSIC_MAX_TRACKS) continue;
      let file;
      try { file = await entry.getFile(); } catch { continue; }
      if (file.size < MUSIC_MIN_BYTES) { skippedSmall += 1; continue; }
      if (file.size > MUSIC_FOLDER_MAX_BYTES) continue;
      if (nameSize.has(file.name + '|' + file.size)) {
        found += 1; continue; // mesma música já veio de outro caminho
      }
      const track = {
        id: 'f' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8),
        title: cleanTrackTitle(file.name),
        name: file.name, size: file.size, type: file.type || '',
        addedAt: Date.now() + added, source: 'folder',
        folderId: folder.id, path: entryPath, handle: entry,
      };
      existingKeys.add(key);
      nameSize.add(file.name + '|' + file.size);
      pendingPuts.push(track);
      state.music.tracks.push(track);
      found += 1; added += 1;
      if (pendingPuts.length >= MUSIC_SCAN_YIELD_EVERY) {
        await flushPuts();
        await musicYield();
      }
    }
  }
  await flushPuts();
  // Sumiu da pasta = sai da lista (removidas pela pessoa já
  // saíram). SÓ com varredura completa: se bateu o teto, o que
  // não foi visto NÃO sumiu — apagar aqui perderia a lista.
  if (!truncated) {
    const gone = state.music.tracks.filter((t) => t.folderId === folder.id &&
      !seen.has(musicTrackKey(t.folderId, t.path, t.name, t.size)));
    for (const t of gone) {
      const i = state.music.tracks.indexOf(t);
      if (i === state.music.index) stopMusic();
      if (i >= 0) state.music.tracks.splice(i, 1);
    }
    if (gone.length) {
      musicDbDeleteMany(gone.map((t) => t.id)).catch(() => {});
    }
  }
  folder.lastScanAt = Date.now();
  folder.count = found;
  musicFolderPut(folder).catch(() => {});
  state.music.tracks.sort((a, b) =>
    String(a.title || '').localeCompare(String(b.title || ''), 'pt-BR'));
  return { ok: true, found, added, skippedHidden, skippedSmall, truncated, entriesSeen };
}
async function refreshMusicFolders(interactive) {
  if (state.music.scanning || !state.music.folders.length) return;
  state.music.scanning = true; renderMusicAutoCard();
  let added = 0, denied = 0, truncatedFolder = null;
  try {
    for (const folder of state.music.folders) {
      const r = await scanMusicFolder(folder, { interactive }).catch(() => ({ ok: false }));
      if (r && r.ok) {
        added += r.added || 0;
        if (r.truncated) truncatedFolder = folder;
      } else denied += 1;
    }
  } finally {
    state.music.scanning = false;
    renderMusicList(); renderMusicPlayer();
  }
  if (truncatedFolder) {
    // Pasta grande demais: mantém o que achou e pede uma menor,
    // sem toast repetido a cada abertura (fica no music-msg).
    $('music-msg').textContent = '⚠️ A pasta "' + truncatedFolder.name +
      '" é muito grande pra varrer inteira sem travar o aparelho. ' +
      'Mantive as músicas já encontradas. Pra achar o resto, toque em ' +
      '"📁 Puxar de outra pasta também" e escolha uma pasta menor, ' +
      'só de músicas (ex.: Music ou uma subpasta do Download).';
  }
  if (added) toast('🎵 ' + added + ' música(s) nova(s) encontrada(s) na pasta!');
  else if (denied && interactive) {
    toast('O aparelho pediu a autorização da pasta de novo. Toque em 📁 Puxar minhas músicas.');
  }
}
async function pullMusicFolder() {
  await loadMusicLibrary();
  if (!musicFolderSupported()) {
    toast('Neste aparelho a pasta automática não abre — escolha os arquivos, pode marcar vários de uma vez. 🎵');
    $('input-music').click();
    return;
  }
  let handle;
  try {
    handle = await window.showDirectoryPicker({ mode: 'read' });
  } catch (err) {
    if (err && err.name === 'AbortError') return; // pessoa desistiu
    toast('Não consegui abrir a pasta aqui — escolha os arquivos, pode marcar vários. 🎵');
    $('input-music').click();
    return;
  }
  const same = state.music.folders.find((f) => f.name === handle.name);
  const folder = same || {
    id: 'pasta' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    name: handle.name || 'Pasta de músicas', handle, addedAt: Date.now(),
  };
  folder.handle = handle;
  if (!same) state.music.folders.push(folder);
  try { await musicFolderPut(folder); } catch { /* vale nesta abertura */ }
  state.music.scanning = true; renderMusicAutoCard();
  $('music-msg').textContent = '🔎 Procurando suas músicas na pasta "' + folder.name + '"…';
  let result = { ok: false };
  try {
    result = await scanMusicFolder(folder, { interactive: true });
  } finally {
    state.music.scanning = false;
    renderMusicList(); renderMusicPlayer();
  }
  if (result.ok && result.truncated) {
    $('music-msg').textContent = '⚠️ A pasta "' + folder.name +
      '" é muito grande pra varrer inteira sem travar o aparelho. ' +
      'Mantive as ' + result.found + ' música(s) já encontrada(s). ' +
      'Pra achar o resto, toque de novo e escolha uma pasta menor, ' +
      'só de músicas (ex.: Music ou uma subpasta do Download).';
    if (navigator.vibrate) navigator.vibrate(60);
  } else if (result.ok) {
    $('music-msg').textContent = '✨ ' + result.found + ' música(s) encontrada(s) na pasta "' +
      folder.name + '". Tira o que não quer no 🗑️ Remover — no celular ela continua.';
    if (navigator.vibrate) navigator.vibrate(60);
  } else {
    $('music-msg').textContent = 'A pasta não foi autorizada. Toque de novo e permita a leitura pra ele encontrar suas músicas.';
  }
}
$('music-auto-btn').addEventListener('click', pullMusicFolder);
$('music-auto-refresh').addEventListener('click', () => refreshMusicFolders(true));
$('music-auto-restore').addEventListener('click', async () => {
  await loadMusicLibrary();
  state.music.hidden = [];
  try { await musicHiddenClear(); } catch { /* ok */ }
  renderMusicList();
  toast('↩️ Removidas restauradas! Varrendo a pasta de novo…');
  await refreshMusicFolders(true);
});
$('music-auto-folders').addEventListener('click', async (e) => {
  const btn = e.target.closest('[data-music-folder-remove]');
  if (!btn) return;
  const id = btn.dataset.musicFolderRemove;
  const folder = state.music.folders.find((f) => f.id === id);
  state.music.folders = state.music.folders.filter((f) => f.id !== id);
  const mine = state.music.tracks.filter((t) => t.folderId === id);
  for (const t of mine) {
    const i = state.music.tracks.indexOf(t);
    if (i === state.music.index) stopMusic();
    if (i >= 0) state.music.tracks.splice(i, 1);
    musicDbDelete(t.id).catch(() => {});
  }
  try { await musicFolderDelete(id); } catch { /* já saiu */ }
  renderMusicList(); renderMusicPlayer();
  toast('Pasta "' + ((folder && folder.name) || '') + '" desautorizada. As músicas dela saíram da lista.');
});
$('music-search').addEventListener('input', (e) => {
  state.music.query = e.target.value;
  renderMusicList();
});


function renderMusicPlayer() {
  // Palco sempre visível ao abrir Músicas (wilton quer ver o design
  // ao clicar no botão), mesmo antes de adicionar a primeira música.
  $('music-player').classList.remove('hidden');
  // Arte do tema só se mexe tocando (vinil gira, ondas/equalizador dançam).
  $('music-player').classList.toggle('playing', !musicAudio.paused && !musicAudio.ended);
  applyMusicThemeVisual();
  const track = state.music.tracks[state.music.index];
  $('music-now-title').textContent = track
    ? (musicAudio.paused ? '⏸️ ' : '🎵 ') + track.title
    : (state.music.tracks.length
        ? 'Escolha uma música da lista ▶️' : 'Adicione suas músicas do aparelho 🎵');
  $('music-play').textContent = (!musicAudio.paused && !musicAudio.ended) ? '⏸️' : '▶️';
  const sh = $('music-shuffle');
  sh.setAttribute('aria-pressed', state.music.shuffle ? 'true' : 'false');
  const rp = $('music-repeat');
  rp.setAttribute('aria-pressed', state.music.repeat !== 'off' ? 'true' : 'false');
  rp.textContent = state.music.repeat === 'one' ? '🔂 Repetir uma'
    : state.music.repeat === 'all' ? '🔁 Repetir tudo' : '🔁 Repetir';
  updateMusicProgress();
}
function updateMusicProgress() {
  const dur = musicAudio.duration;
  $('music-time-now').textContent = formatMusicTime(musicAudio.currentTime);
  $('music-time-total').textContent = formatMusicTime(dur);
  if (Number.isFinite(dur) && dur > 0 && document.activeElement !== $('music-progress')) {
    $('music-progress').value = String(Math.round((musicAudio.currentTime / dur) * 1000));
  }
}

// "Ouvindo agora": só o TÍTULO vai para o servidor (como no perfil),
// e só se a pessoa deixou "Mostrar para meus contatos" ligado.
let nowPlayingTimer = null;
function setNowPlayingTitle(title) {
  if (!state.me || state.me.showNowPlaying === false) return;
  if (state.music.nowPlayingTitle === title && state.me.nowPlaying === title) return;
  state.music.nowPlayingTitle = title;
  state.me.nowPlaying = title;
  renderMe();
  clearTimeout(nowPlayingTimer);
  nowPlayingTimer = setTimeout(() => {
    api('/api/me', { method: 'PATCH', body: { nowPlaying: title } }).catch(() => {});
    sendWs({ type: 'presence', status: state.me.status, nowPlaying: title, showNowPlaying: true });
  }, 400);
}
function clearNowPlayingTitle() {
  // Só limpa se fomos nós que colocamos (não apaga o que a pessoa digitou).
  if (state.music.nowPlayingTitle && state.me &&
      state.me.nowPlaying === state.music.nowPlayingTitle) {
    setNowPlayingTitle('');
  }
  state.music.nowPlayingTitle = '';
}

async function playTrack(index) {
  const track = state.music.tracks[index];
  if (!track) return;
  stopPhotoMusic(); // uma música de cada vez
  const blob = await resolveTrackBlob(track).catch(() => null);
  if (!blob) {
    toast('Não consegui abrir essa música. Autoriza a pasta de novo em 📁 Puxar minhas músicas.');
    return;
  }
  state.music.index = index;
  if (state.music.objectUrl) URL.revokeObjectURL(state.music.objectUrl);
  state.music.objectUrl = URL.createObjectURL(blob);
  musicAudio.src = state.music.objectUrl;
  resumeListenHostAudio();
  musicAudio.play().then(() => {
    setNowPlayingTitle(track.title);
  }).catch(() => toast('Não consegui tocar essa música neste aparelho.'));
  if ('mediaSession' in navigator) {
    try {
      navigator.mediaSession.metadata = new MediaMetadata({ title: track.title, artist: 'ChamaAí 📣' });
    } catch { /* ok */ }
  }
  updateMusicListPlaying();
  renderMusicPlayer();
}
function toggleMusic() {
  const track = state.music.tracks[state.music.index];
  if (!track || !musicAudio.src) {
    if (state.music.tracks.length) playTrack(0);
    return;
  }
  if (musicAudio.paused || musicAudio.ended) {
    if (musicAudio.ended) musicAudio.currentTime = 0;
    resumeListenHostAudio();
    musicAudio.play().then(() => {
      setNowPlayingTitle(track.title);
    }).catch(() => {});
  } else {
    musicAudio.pause();
    clearNowPlayingTitle();
  }
  updateMusicListPlaying();
  renderMusicPlayer();
}
function stepMusic(dir) {
  const count = state.music.tracks.length;
  if (!count) return;
  const current = state.music.index;
  let next;
  if (dir > 0) {
    next = state.music.shuffle
      ? nextTrackIndex(current, count, true, 'all')
      : (current + 1) % count;
  } else if (musicAudio.currentTime > 3) {
    musicAudio.currentTime = 0; // voltar = recomeçar a atual, como nos players
    return;
  } else {
    next = (current - 1 + count) % count;
  }
  playTrack(next);
}
function stopMusic() {
  musicAudio.pause();
  musicAudio.removeAttribute('src');
  musicAudio.load();
  if (state.music.objectUrl) URL.revokeObjectURL(state.music.objectUrl);
  state.music.objectUrl = '';
  state.music.index = -1;
  clearNowPlayingTitle();
}
// Pausa ao entrar em videochamada (e ao sair da conta): a música do
// aparelho nunca interfere no áudio da conversa.
// Não volta sozinha depois — a pessoa toca em ▶️ quando quiser.
function pauseMusicForCall(message) {
  if (state.listen.sessionId) leaveListenTogether(false);
  stopPhotoMusic(); // música da foto nunca interfere na chamada
  stopPhotoMusicPreview();
  if (!musicAudio.paused && !musicAudio.ended) {
    musicAudio.pause();
    clearNowPlayingTitle();
    updateMusicListPlaying();
      renderMusicPlayer();
    if (message) toast(message);
  }
}

$('music-theme-picker').addEventListener('click', (ev) => {
  const btn = ev.target.closest('[data-music-theme]');
  if (!btn || !state.me) return;
  chooseMusicTheme(musicThemeById(btn.dataset.musicTheme));
});
// 🔔 Toque de chamada: ouvir prévia (pode sempre) e escolher (premium
// só liberado/comprado — servidor valida de novo no PATCH).
document.addEventListener('click', (ev) => {
  const preview = ev.target.closest('[data-ringtone-preview]');
  if (preview) {
    ev.stopPropagation();
    playRingtonePattern(preview.dataset.ringtonePreview);
    if (navigator.vibrate) navigator.vibrate(60);
    return;
  }
  const choose = ev.target.closest('[data-ringtone-choose]');
  if (choose && !choose.disabled && state.me) {
    chooseRingtone(ringtoneById(choose.dataset.ringtoneChoose));
  }
});
$('music-play').addEventListener('click', toggleMusic);
$('music-next').addEventListener('click', () => stepMusic(1));
$('music-prev').addEventListener('click', () => stepMusic(-1));
$('music-shuffle').addEventListener('click', () => {
  state.music.shuffle = !state.music.shuffle;
  saveMusicPrefs();
  renderMusicPlayer();
  toast(state.music.shuffle ? '🔀 Aleatório ligado.' : 'Aleatório desligado.');
});
$('music-repeat').addEventListener('click', () => {
  state.music.repeat = state.music.repeat === 'off' ? 'all'
    : state.music.repeat === 'all' ? 'one' : 'off';
  saveMusicPrefs();
  renderMusicPlayer();
});
$('music-progress').addEventListener('input', (e) => {
  const dur = musicAudio.duration;
  if (Number.isFinite(dur) && dur > 0) {
    musicAudio.currentTime = (Number(e.target.value) / 1000) * dur;
    updateMusicProgress();
  }
});
musicAudio.addEventListener('timeupdate', updateMusicProgress);
musicAudio.addEventListener('loadedmetadata', updateMusicProgress);
musicAudio.addEventListener('play', () => { updateMusicListPlaying(); renderMusicPlayer(); });
musicAudio.addEventListener('pause', () => { updateMusicListPlaying(); renderMusicPlayer(); });
musicAudio.addEventListener('ended', () => {
  const next = nextTrackIndex(state.music.index, state.music.tracks.length,
    state.music.shuffle, state.music.repeat);
  if (next >= 0) playTrack(next);
  else { clearNowPlayingTitle(); updateMusicListPlaying(); renderMusicPlayer(); }
});
musicAudio.addEventListener('error', () => {
  const current = state.music.index;
  if (current >= 0) toast('Essa música não tocou neste aparelho. Pulando…');
  const next = nextTrackIndex(current, state.music.tracks.length,
    state.music.shuffle, 'all');
  if (next >= 0 && next !== current) playTrack(next);
  else { stopMusic(); updateMusicListPlaying(); renderMusicPlayer(); }
});
if ('mediaSession' in navigator) {
  try {
    navigator.mediaSession.setActionHandler('play', toggleMusic);
    navigator.mediaSession.setActionHandler('pause', toggleMusic);
    navigator.mediaSession.setActionHandler('nexttrack', () => stepMusic(1));
    navigator.mediaSession.setActionHandler('previoustrack', () => stepMusic(-1));
  } catch { /* ok */ }
}


// ---------- Ouvir junto 🎧 (wilton, 2026-12-20) ----------
// Tocar no "ouvindo agora" pede pra entrar; quem está ouvindo
// aceita e o áudio do arquivo LOCAL vai direto entre os aparelhos
// por WebRTC (WebAudio -> MediaStreamDestination). Nada sobe pro
// servidor, nada fica guardado e não há baixar: o servidor só
// sinaliza e valida contato mútuo.
// DESDE O INÍCIO (wilton, 2026-12-20): o convidado NÃO entra no
// meio da música. No aparelho do anfitrião roda uma reprodução
// SEPARADA da mesma faixa, do 0:00, ligada só no fluxo WebRTC
// (não sai nos alto-falantes dele). A música do anfitrião segue
// exatamente onde estava — nada de voltar, pausar ou trocar a
// dele. Pausar/retomar o anfitrião pausa/retoma o convidado;
// buscar na faixa dele não mexe no convidado; se o anfitrião
// passar pra próxima, ela entra na fila do convidado e começa
// do início quando a atual dele terminar (sem cortar ninguém).
// Se a música do anfitrião acabar e não vier outra, o convidado
// ouve a dele até o fim e a sessão encerra sozinha.
function listenPeerName() {
  return state.listen.peer ? state.listen.peer.nickname : 'Contato';
}
function renderListenCard(statusText) {
  const L = state.listen;
  const card = $('listen-card');
  if (!card) return;
  if (!L.sessionId) { card.classList.add('hidden'); return; }
  card.classList.remove('hidden');
  $('listen-title').textContent = L.status === 'incoming'
    ? '🎧 Quer ouvir junto' : '🎧 Ouvindo junto';
  $('listen-peer').textContent = L.status === 'incoming'
    ? `${listenPeerName()} quer ouvir com você`
    : (L.role === 'host' ? `${listenPeerName()} está ouvindo desde o início`
      : `com ${listenPeerName()} · desde o início`);
  $('listen-song').textContent = '🎵 ' + (L.song || 'Música');
  $('listen-status').textContent = statusText || (
    L.status === 'incoming' ? 'Aceita aí?'
      : L.status === 'waiting' ? 'Esperando aceitar…'
        : L.status === 'connecting' ? 'Conectando…'
          : L.playing ? 'Desde o início ▶️' : 'Pausado ⏸️');
  $('listen-accept').classList.toggle('hidden', L.status !== 'incoming');
  $('listen-decline').classList.toggle('hidden', L.status !== 'incoming');
  $('listen-leave').classList.toggle('hidden', L.status === 'incoming');
  $('listen-leave').textContent = L.status === 'waiting' ? 'Cancelar' : 'Sair';
  updateListenProgressUi();
  if (state.openConversation) renderDmHead(state.openConversation);
}
function listenCurrentSeconds() {
  const L = state.listen;
  // A barrinha é a do CONVIDADO (desde o início), não a do anfitrião.
  if (L.role === 'host') return L.guestAudio ? (L.guestAudio.currentTime || 0) : 0;
  const extra = L.playing && L.stateAt ? (Date.now() - L.stateAt) / 1000 : 0;
  return Math.min(L.duration || Infinity, (L.currentTime || 0) + extra);
}
function updateListenProgressUi() {
  const L = state.listen;
  if (!L.sessionId || !$('listen-progress-bar')) return;
  const dur = L.role === 'host'
    ? (L.guestAudio && Number.isFinite(L.guestAudio.duration) ? L.guestAudio.duration : 0)
    : (L.duration || 0);
  const cur = listenCurrentSeconds();
  $('listen-progress-bar').style.width = dur > 0
    ? Math.max(0, Math.min(100, (cur / dur) * 100)) + '%' : '0%';
  $('listen-time-now').textContent = formatMusicTime(cur);
  $('listen-time-total').textContent = formatMusicTime(dur);
}
function requestListenTogether(userId) {
  if (!userId || !state.me || userId === state.me.id) return;
  const L = state.listen;
  if (L.sessionId && L.peer && L.peer.id === userId) {
    renderListenCard();
    return;
  }
  if (L.sessionId) return toast('Já tem um ouvir junto aberto. Sai dele primeiro. 🎧');
  if (state.inCall || state.searching || state.live.current) {
    return toast('Encerre a chamada/live antes de ouvir junto. 🎧');
  }
  // O toque é o gesto que libera o áudio remoto no navegador.
  const remote = ensureListenRemoteAudio();
  remote.play().catch(() => {}); // prepara o elemento pro fluxo que vem
  L.status = 'waiting';
  L.song = '';
  L.peer = (state.contacts || []).find((c) => c.id === userId)
    || (state.openConversation && state.openConversation.id === userId
      ? state.openConversation : { id: userId, nickname: 'Contato' });
  sendWs({ type: 'listen:request', toUserId: userId });
  renderListenCard('Pedindo pra entrar…');
}
function showListenWaiting(msg) {
  const L = state.listen;
  L.sessionId = msg.sessionId;
  L.role = 'guest';
  L.status = 'waiting';
  L.song = msg.song || L.song;
  if (msg.host) L.peer = msg.host;
  renderListenCard();
}
function showListenIncoming(msg) {
  const L = state.listen;
  L.sessionId = msg.sessionId;
  L.role = 'host';
  L.status = 'incoming';
  L.song = msg.song || state.me.nowPlaying || '';
  L.peer = msg.from || null;
  renderListenCard();
  showFlameAlert(`🎧 ${listenPeerName()} quer ouvir junto`, { kind: 'listen' });
  notifyIfBackground('ChamaAí 📣', `🎧 ${listenPeerName()} quer ouvir junto: ${L.song}`,
    { tag: 'chamaai-ouvir-junto', data: { kind: 'listen' } });
  if (navigator.vibrate) navigator.vibrate([70, 40, 70]);
}
function ensureListenRemoteAudio() {
  const L = state.listen;
  if (!L.remoteAudio) {
    L.remoteAudio = new Audio();
    L.remoteAudio.autoplay = true;
    L.remoteAudio.playsInline = true;
    L.remoteAudio.preload = 'auto';
  }
  return L.remoteAudio;
}
function resumeListenHostAudio() {
  const ctx = state.listen.hostCtx;
  if (ctx && ctx.state === 'suspended') ctx.resume().catch(() => {});
}
function ensureListenHostStream() {
  const L = state.listen;
  if (L.hostDest) { resumeListenHostAudio(); return L.hostDest.stream; }
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) throw new Error('sem WebAudio');
  L.hostCtx = new AC();
  L.hostSource = L.hostCtx.createMediaElementSource(musicAudio);
  L.hostGain = L.hostCtx.createGain();
  L.hostDest = L.hostCtx.createMediaStreamDestination();
  L.hostSource.connect(L.hostGain);
  L.hostGain.connect(L.hostCtx.destination); // eu continuo ouvindo, sem mexer
  // hostDest NÃO recebe a minha reprodução: quem alimenta o
  // convidado é a reprodução separada desde o início (abaixo).
  resumeListenHostAudio();
  return L.hostDest.stream;
}
// LISTEN-PURE-START (decisões do convidado, testáveis fora do navegador)
// Anfitrião trocou de faixa com o convidado ainda ouvindo a dele:
// a nova entra na fila em vez de cortar a música do convidado.
function listenGuestShouldQueue(guestStarted, guestEnded, guestTrackId, hostTrackId) {
  return !!(guestStarted && !guestEnded && guestTrackId && hostTrackId
    && guestTrackId !== hostTrackId);
}
// Faixa do convidado terminou: toca a que estava na fila; sem fila,
// se o anfitrião ainda está tocando (próxima/repeat), começa a atual
// dele do início; senão a sessão acabou (convidado ouviu inteira).
function listenGuestNextTrackId(queuedTrackId, hostTrackId, hostPlaying) {
  if (queuedTrackId) return queuedTrackId;
  return hostPlaying && hostTrackId ? hostTrackId : '';
}
// LISTEN-PURE-END

function currentHostTrack() {
  return state.music.tracks[state.music.index] || null;
}
function ensureListenGuestAudio() {
  const L = state.listen;
  ensureListenHostStream();
  if (!L.guestAudio) {
    L.guestAudio = new Audio();
    L.guestAudio.preload = 'auto';
    L.guestAudio.playsInline = true;
    // Ligado SÓ no destino WebRTC: nunca nos alto-falantes do
    // anfitrião, então ele não ouve duas músicas misturadas.
    L.guestSource = L.hostCtx.createMediaElementSource(L.guestAudio);
    L.guestSource.connect(L.hostDest);
    L.guestAudio.addEventListener('ended', () => { onListenGuestEnded(); });
    L.guestAudio.addEventListener('error', () => {
      if (L.role === 'host' && L.sessionId && L.guestTrackId) {
        toast('Não consegui tocar a música pro convidado neste aparelho. 🎧');
        leaveListenTogether(true);
      }
    });
  }
  return L.guestAudio;
}
// Carrega a faixa na reprodução do convidado, pronta no 0:00.
// Não toca ainda se a conexão não abriu (senão ele perde o começo)
// nem se o anfitrião está pausado (retoma junto com ele).
async function loadListenGuestTrack(track) {
  const L = state.listen;
  if (!track) return false;
  if (L.guestTrackId === track.id && L.guestAudio && L.guestAudio.src) return true;
  const seq = ++L.guestLoadSeq;
  const sessionId = L.sessionId;
  const blob = await resolveTrackBlob(track).catch(() => null);
  if (!blob) return false;
  if (seq !== L.guestLoadSeq || L.sessionId !== sessionId || L.role !== 'host') return false;
  const audio = ensureListenGuestAudio();
  const url = URL.createObjectURL(blob);
  const oldUrl = L.guestObjectUrl;
  L.guestObjectUrl = url;
  L.guestTrackId = track.id;
  L.guestSong = track.title || 'Música';
  L.song = L.guestSong;
  L.guestStarted = false;
  audio.src = url;
  audio.load();
  try { audio.currentTime = 0; } catch { /* ainda carregando: já nasce no 0 */ }
  if (oldUrl) URL.revokeObjectURL(oldUrl);
  if (L.status === 'active') startListenGuestPlayback();
  sendListenState();
  renderListenCard();
  return true;
}
function startListenGuestPlayback() {
  const L = state.listen;
  if (L.role !== 'host' || !L.sessionId || !L.guestAudio || !L.guestTrackId) return;
  if (L.status !== 'active') return; // espera conectar: começo inteiro
  // Anfitrião pausado de propósito (faixa carregada): convidado
  // espera junto e retoma com ele. Já se a música dele ACABOU ou
  // ele parou o player, o convidado ouve a dele até o fim.
  const hostPaused = musicAudio.paused && !musicAudio.ended
    && state.music.index >= 0 && !!currentHostTrack() && !!musicAudio.src;
  if (hostPaused) return;
  resumeListenHostAudio();
  if (!L.guestStarted) {
    try { L.guestAudio.currentTime = 0; } catch { /* nasce no 0 */ }
  }
  L.guestAudio.play().then(() => {
    L.guestStarted = true;
    sendListenState();
    renderListenCard();
  }).catch(() => {
    toast('Não consegui começar a música pro convidado. 🎧');
  });
}
async function onListenGuestEnded() {
  const L = state.listen;
  if (L.role !== 'host' || !L.sessionId) return;
  const queuedId = L.guestQueuedTrackId;
  L.guestQueuedTrackId = '';
  const hostTrack = currentHostTrack();
  const hostPlaying = !musicAudio.paused && !musicAudio.ended;
  const nextId = listenGuestNextTrackId(queuedId,
    hostTrack ? hostTrack.id : '', hostPlaying);
  const nextTrack = nextId
    ? state.music.tracks.find((t) => t.id === nextId) : null;
  if (nextTrack) {
    // Próxima do convidado também desde o início, sem mexer no anfitrião.
    L.guestTrackId = ''; // força recarregar mesmo se for a mesma (repeat)
    if (await loadListenGuestTrack(nextTrack)) {
      startListenGuestPlayback();
      return;
    }
  }
  toast(`🎧 ${listenPeerName()} ouviu a música inteira.`);
  leaveListenTogether(true, 'finished');
}
// Anfitrião mexeu no player dele: acompanhar sem interromper ninguém.
function syncListenGuestWithHost() {
  const L = state.listen;
  if (L.role !== 'host' || !L.sessionId) return;
  const track = currentHostTrack();
  if (track && track.id !== L.guestTrackId) {
    const guestBusy = L.guestAudio && !L.guestAudio.ended;
    if (listenGuestShouldQueue(L.guestStarted, !guestBusy, L.guestTrackId, track.id)) {
      L.guestQueuedTrackId = track.id; // fila: não corta o convidado
    } else if (!L.guestStarted || !guestBusy) {
      L.guestQueuedTrackId = '';
      loadListenGuestTrack(track).catch(() => {});
    }
  }
  if (!L.guestAudio) return;
  if (!musicAudio.paused && !musicAudio.ended) {
    clearTimeout(L.guestPauseTimer);
    if (L.status === 'active' && L.guestAudio.paused && !L.guestAudio.ended) {
      startListenGuestPlayback();
    }
  } else if (!musicAudio.ended && L.guestStarted && !L.guestAudio.paused) {
    // Pausa manual do anfitrião pausa o convidado junto. Espera um
    // instante pra distinguir de fim de faixa/troca automática
    // (nesses casos o convidado continua até terminar a dele).
    const indexAtPause = state.music.index;
    clearTimeout(L.guestPauseTimer);
    L.guestPauseTimer = setTimeout(() => {
      if (L.role === 'host' && L.sessionId && musicAudio.paused
          && !musicAudio.ended && state.music.index === indexAtPause
          && L.guestAudio && !L.guestAudio.paused) {
        L.guestAudio.pause();
        sendListenState();
        renderListenCard();
      }
    }, 600);
  }
}

function sendListenState() {
  const L = state.listen;
  if (L.role !== 'host' || L.status !== 'active' || !L.sessionId) return;
  // Estado é o da reprodução do CONVIDADO (desde o início).
  const song = L.guestSong || L.song;
  if (!song) return;
  L.song = song;
  const guest = L.guestAudio;
  L.playing = !!(guest && !guest.paused && !guest.ended);
  L.currentTime = guest ? (guest.currentTime || 0) : 0;
  L.duration = guest && Number.isFinite(guest.duration) ? guest.duration : 0;
  L.stateAt = Date.now();
  sendWs({ type: 'listen:state', sessionId: L.sessionId, song,
    playing: L.playing, currentTime: L.currentTime, duration: L.duration });
  renderListenCard();
}
function updateListenState(msg) {
  const L = state.listen;
  if (!L.sessionId || msg.sessionId !== L.sessionId || L.role !== 'guest') return;
  L.song = msg.song || L.song;
  L.playing = !!msg.playing;
  L.currentTime = Number(msg.currentTime) || 0;
  L.duration = Number(msg.duration) || 0;
  L.stateAt = Date.now();
  if (L.status === 'connecting') L.status = 'active';
  renderListenCard();
}
async function startListenTogether(msg) {
  const L = state.listen;
  L.sessionId = msg.sessionId;
  L.role = msg.role === 'host' ? 'host' : 'guest';
  L.peer = msg.peer || L.peer;
  L.song = msg.song || L.song;
  L.status = 'connecting';
  L.pendingIce = [];
  renderListenCard();
  if (L.role === 'guest') {
    // Minha música pausa pra não misturar com a do contato.
    if (!musicAudio.paused && !musicAudio.ended) {
      musicAudio.pause();
      clearNowPlayingTitle();
      updateMusicListPlaying();
      renderMusicPlayer();
    }
    ensureListenRemoteAudio();
  }
  const pc = new RTCPeerConnection({ iceServers: state.iceServers });
  L.pc = pc;
  pc.onicecandidate = (ev) => {
    if (ev.candidate && L.sessionId === msg.sessionId) {
      sendWs({ type: 'listen:signal', sessionId: msg.sessionId,
        data: { kind: 'ice', candidate: ev.candidate } });
    }
  };
  pc.onconnectionstatechange = () => {
    if (L.pc !== pc) return;
    if (pc.connectionState === 'connected') {
      L.status = 'active';
      renderListenCard();
      if (L.role === 'host') {
        startListenGuestPlayback(); // só agora: convidado pega o 0:00
        sendListenState();
      }
    } else if (['failed', 'closed'].includes(pc.connectionState)) {
      if (L.status === 'active' || L.status === 'connecting') {
        toast('A conexão do ouvir junto caiu. 🎧');
        leaveListenTogether(false);
      }
    }
  };
  if (L.role === 'host') {
    const stream = ensureListenHostStream();
    const track = currentHostTrack();
    if (!track || !(await loadListenGuestTrack(track))) {
      throw new Error('sem faixa pro convidado');
    }
    for (const track of stream.getAudioTracks()) {
      const sender = pc.addTrack(track, stream);
      try {
        const params = sender.getParameters();
        if (!params.encodings || !params.encodings.length) params.encodings = [{}];
        params.encodings[0].maxBitrate = 128000;
        params.encodings[0].priority = 'high';
        sender.setParameters(params).catch(() => {});
      } catch { /* segue no padrão */ }
    }
    const offer = await pc.createOffer({ offerToReceiveAudio: false });
    await pc.setLocalDescription(offer);
    sendWs({ type: 'listen:signal', sessionId: msg.sessionId,
      data: { kind: 'offer', sdp: pc.localDescription } });
    clearInterval(L.stateTimer);
    L.stateTimer = setInterval(sendListenState, 2000);
    sendListenState();
  } else {
    pc.ontrack = (ev) => {
      const audio = ensureListenRemoteAudio();
      audio.srcObject = ev.streams && ev.streams[0]
        ? ev.streams[0] : new MediaStream([ev.track]);
      audio.play().then(() => {
        L.status = 'active';
        renderListenCard();
      }).catch(() => toast('Toque em Ouvir junto de novo pra liberar o som. 🎧'));
    };
  }
  clearInterval(L.progressTimer);
  L.progressTimer = setInterval(updateListenProgressUi, 500);
  renderListenCard();
}
async function handleListenSignal(msg) {
  const L = state.listen;
  if (!L.sessionId || msg.sessionId !== L.sessionId || !L.pc || !msg.data) return;
  const pc = L.pc;
  if (msg.data.kind === 'offer' && L.role === 'guest') {
    await pc.setRemoteDescription(msg.data.sdp);
    for (const c of L.pendingIce.splice(0)) {
      try { await pc.addIceCandidate(c); } catch { /* ok */ }
    }
    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);
    sendWs({ type: 'listen:signal', sessionId: L.sessionId,
      data: { kind: 'answer', sdp: pc.localDescription } });
  } else if (msg.data.kind === 'answer' && L.role === 'host') {
    await pc.setRemoteDescription(msg.data.sdp);
    for (const c of L.pendingIce.splice(0)) {
      try { await pc.addIceCandidate(c); } catch { /* ok */ }
    }
  } else if (msg.data.kind === 'ice' && msg.data.candidate) {
    if (pc.remoteDescription) {
      try { await pc.addIceCandidate(msg.data.candidate); } catch { /* ok */ }
    } else {
      L.pendingIce.push(msg.data.candidate);
    }
  }
}
function teardownListenLocal() {
  const L = state.listen;
  clearInterval(L.stateTimer);
  clearInterval(L.progressTimer);
  L.stateTimer = null;
  L.progressTimer = null;
  if (L.pc) {
    const pc = L.pc;
    L.pc = null;
    pc.ontrack = null;
    pc.onicecandidate = null;
    pc.onconnectionstatechange = null;
    try { pc.close(); } catch { /* já fechada */ }
  }
  if (L.remoteAudio) {
    try { L.remoteAudio.pause(); } catch { /* ok */ }
    L.remoteAudio.srcObject = null;
    L.remoteAudio.removeAttribute('src');
  }
  clearTimeout(L.guestPauseTimer);
  L.guestPauseTimer = null;
  L.guestLoadSeq += 1; // invalida carregamento em andamento
  if (L.guestAudio) {
    try { L.guestAudio.pause(); } catch { /* ok */ }
    L.guestAudio.removeAttribute('src');
    try { L.guestAudio.load(); } catch { /* ok */ }
  }
  if (L.guestObjectUrl) URL.revokeObjectURL(L.guestObjectUrl);
  L.guestObjectUrl = '';
  L.guestTrackId = '';
  L.guestSong = '';
  L.guestStarted = false;
  L.guestQueuedTrackId = '';
  L.sessionId = '';
  L.role = '';
  L.peer = null;
  L.song = '';
  L.status = '';
  L.pendingIce = [];
  L.currentTime = 0;
  L.duration = 0;
  L.playing = false;
  L.stateAt = 0;
  const card = $('listen-card');
  if (card) card.classList.add('hidden');
  if (state.openConversation) renderDmHead(state.openConversation);
}
function leaveListenTogether(notify = true, reason = '') {
  const L = state.listen;
  if (L.sessionId && notify) {
    sendWs({ type: L.status === 'incoming' ? 'listen:decline' : 'listen:leave',
      sessionId: L.sessionId, reason });
  }
  teardownListenLocal();
}
function finishListenTogether(reason, silent = false) {
  const was = !!state.listen.sessionId;
  teardownListenLocal();
  if (!was || silent) return;
  const texts = {
    declined: 'A pessoa não pôde ouvir junto agora. 🎧',
    timeout: 'O pedido de ouvir junto expirou. 🎧',
    stopped: 'A música parou: ouvir junto encerrado. 🎧',
    offline: 'A pessoa saiu: ouvir junto encerrado. 🎧',
    busy: 'A pessoa entrou em chamada/live: ouvir junto encerrado. 🎧',
    call: 'Chamada começou: ouvir junto encerrado. 🎧',
    live: 'Live começou: ouvir junto encerrado. 🎧',
    blocked: 'Ouvir junto encerrado.',
    finished: 'Você ouviu a música inteira. 🎧',
    ended: 'Ouvir junto encerrado. 🎧',
  };
  toast(texts[reason] || texts.ended);
}
$('listen-accept').addEventListener('click', async () => {
  const L = state.listen;
  if (!L.sessionId || L.status !== 'incoming') return;
  try {
    ensureListenHostStream(); // gesto do aceite libera o WebAudio
    const track = currentHostTrack();
    if (track) loadListenGuestTrack(track).catch(() => {}); // já deixa no 0:00
  } catch {
    toast('Este aparelho não conseguiu compartilhar o som da música. 🎧');
    leaveListenTogether(true);
    return;
  }
  L.status = 'connecting';
  renderListenCard('Aceitando…');
  sendWs({ type: 'listen:accept', sessionId: L.sessionId });
});
$('listen-decline').addEventListener('click', () => leaveListenTogether(true));
$('listen-leave').addEventListener('click', () => leaveListenTogether(true));
musicAudio.addEventListener('play', () => {
  resumeListenHostAudio();
  syncListenGuestWithHost();
  sendListenState();
});
musicAudio.addEventListener('pause', () => { syncListenGuestWithHost(); sendListenState(); });
// Buscar na minha faixa não arrasta o convidado: ele segue a dele.
musicAudio.addEventListener('loadedmetadata', () => { syncListenGuestWithHost(); sendListenState(); });

// ---------- Atualização automática ----------
// O servidor injeta window.CHAMAAI_VERSION (hash do frontend) na página.
// Se /api/version mostrar outra versão, recarrega UMA vez para pegar a
// versão nova sozinho — a pessoa não baixa nada, só precisa de internet.
// Nunca recarrega no meio de chamada/busca nem com mensagem digitada:
// espera terminar e tenta de novo na próxima checagem.
const EMBEDDED_VERSION = window.CHAMAAI_VERSION || '';
let updateReloading = false;
async function checkForUpdate() {
  if (!EMBEDDED_VERSION || updateReloading) return;
  if (state.inCall || state.searching || state.incomingCallId || state.live.current) return;
  if (!musicAudio.paused && !musicAudio.ended) return; // não cortar a música
  if (!photoMusicAudio.paused && !photoMusicAudio.ended) return; // nem a da foto
  const dm = $('dm-input');
  if (dm && dm.value.trim()) return; // não apagar mensagem digitada
  try {
    const res = await fetch('/api/version', { cache: 'no-store' });
    if (!res.ok) return;
    const data = await res.json();
    if (!data.version || data.version === EMBEDDED_VERSION) return;
    // Proteção contra loop: no máximo 3 tentativas por versão.
    // (Antes era 1 só: se o reload viesse do cache velho, o app
    // ficava preso na versão antiga a sessão inteira.)
    try {
      const key = 'chamaai_updated_to_' + data.version;
      const tries = Number(sessionStorage.getItem(key) || 0);
      if (tries >= 3) return;
      sessionStorage.setItem(key, String(tries + 1));
    } catch { /* sem sessionStorage, segue e recarrega */ }
    updateReloading = true;
    toast('Atualizando o ChamaAí… 📣');
    setTimeout(() => {
      // URL com a versão nova fura cache de navegação/PWA;
      // login e dados (localStorage/IndexedDB) não são tocados.
      const u = new URL(window.location.href);
      u.searchParams.set('atualizado', data.version);
      window.location.replace(u.toString());
    }, 900);
  } catch { /* sem internet agora: tenta de novo depois */ }
}
setTimeout(checkForUpdate, 4000);

// ---------- Atualização automática do APK 📲 ----------
// O conteúdo do app já se atualiza sozinho (acima). Isto aqui é o APK
// instalado: o servidor diz qual é a versão mais nova (/api/apk-version);
// se a instalada for mais velha, aparece o aviso bonito (amostra aprovada
// pelo wilton) e a pessoa toca em "Baixar atualização" — baixa pelo link
// direto e o Android pede só a confirmação de instalar por cima, sem
// apagar conta nem login. "Agora não" adia 24h; "Já atualizei ✓" marca a
// versão como instalada e não avisa de novo.
let apkUpdateChecking = false;
let apkUpdateShownFor = '';
function compareVersionNames(a, b) {
  const pa = String(a || '0').split('.').map((n) => parseInt(n, 10) || 0);
  const pb = String(b || '0').split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) < (pb[i] || 0) ? -1 : 1;
  }
  return 0;
}
function isInstalledAndroidApp() {
  if (!/Android/i.test(navigator.userAgent || '')) return false;
  const standalone = (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches)
    || window.navigator.standalone === true
    || String(document.referrer || '').startsWith('android-app://');
  return !!standalone;
}
async function installedApkVersionName() {
  // Tenta ler a versão real do APK instalado (Chrome Android).
  try {
    if (navigator.getInstalledRelatedApps) {
      const apps = await navigator.getInstalledRelatedApps();
      const mine = (apps || []).find((a) => a && a.id === 'br.com.chamaai.app');
      if (mine && mine.version) {
        try { localStorage.setItem('chamaai_apk_versao_instalada', mine.version); } catch { /* ok */ }
        return mine.version;
      }
    }
  } catch { /* segue com a guardada */ }
  try {
    // Sem leitura do Android: vale a última marcada. Quem nunca marcou
    // está no primeiro APK lançado (1.0.0).
    return localStorage.getItem('chamaai_apk_versao_instalada') || '1.0.0';
  } catch { return '1.0.0'; }
}
function closeApkUpdateModal() {
  const el = document.getElementById('apk-update-modal');
  if (el) el.remove();
}
function showApkUpdateModal(apk, installedVersion) {
  closeApkUpdateModal();
  apkUpdateShownFor = apk.versionName;
  const modal = document.createElement('div');
  modal.id = 'apk-update-modal';
  modal.className = 'modal apk-update-modal';
  modal.setAttribute('role', 'dialog');
  modal.setAttribute('aria-modal', 'true');
  modal.setAttribute('aria-labelledby', 'apk-update-title');
  const notes = apk.notes ? '<p class="apk-update-notes"></p>' : '';
  modal.innerHTML =
    '<div class="apk-update-card">' +
      '<div class="apk-update-mascot"><img loading="lazy" decoding="async" src="/icon-512.png" alt="ChamaNego, mascote do ChamaAí"><span class="apk-update-flame" aria-hidden="true">🔥</span></div>' +
      '<h2 id="apk-update-title" class="apk-update-title">Nova versão do<br><span>ChamaAí!</span></h2>' +
      '<div class="apk-update-pill">📦 ' + installedVersion + ' <span aria-hidden="true">→</span> <strong>' + apk.versionName + '</strong></div>' +
      '<p class="apk-update-text">Atualização automática: <strong>baixe e confirme a instalação.</strong><br>Seu login e suas contas continuam iguais.</p>' +
      notes +
      '<div class="apk-update-steps">' +
        '<div class="apk-update-step step-1"><span class="apk-update-num">1</span><span class="apk-update-step-icon" aria-hidden="true">⬇️</span><small>Baixar</small></div>' +
        '<div class="apk-update-step step-2"><span class="apk-update-num">2</span><span class="apk-update-step-icon" aria-hidden="true">📦</span><small>Instalar</small></div>' +
        '<div class="apk-update-step step-3"><span class="apk-update-num">3</span><span class="apk-update-step-icon" aria-hidden="true">👤</span><small>Entrar com o mesmo login</small></div>' +
      '</div>' +
      '<button type="button" class="apk-update-download" id="apk-update-download">📲 Baixar atualização</button>' +
      '<div class="apk-update-actions">' +
        (apk.mandatory ? '' : '<button type="button" class="apk-update-later" id="apk-update-later">Agora não</button>') +
        '<button type="button" class="apk-update-done" id="apk-update-done">Já atualizei ✓</button>' +
      '</div>' +
    '</div>';
  if (apk.notes) modal.querySelector('.apk-update-notes').textContent = apk.notes;
  document.body.appendChild(modal);
  if (navigator.vibrate) { try { navigator.vibrate([60, 40, 60]); } catch { /* ok */ } }
  modal.querySelector('#apk-update-download').addEventListener('click', () => {
    try {
      localStorage.setItem('chamaai_apk_atualizacao_pendente', apk.versionName);
      localStorage.removeItem('chamaai_apk_atualizacao_adiada_ate');
    } catch { /* ok */ }
    const a = document.createElement('a');
    a.href = apk.url || '/chamaai.apk';
    a.download = 'chamaai.apk';
    document.body.appendChild(a);
    a.click();
    a.remove();
    toast('Baixando a atualização… 📲 Abre a notificação e toca em Instalar.');
    closeApkUpdateModal();
  });
  const later = modal.querySelector('#apk-update-later');
  if (later) later.addEventListener('click', () => {
    try { localStorage.setItem('chamaai_apk_atualizacao_adiada_ate', String(Date.now() + 24 * 60 * 60 * 1000)); } catch { /* ok */ }
    closeApkUpdateModal();
  });
  modal.querySelector('#apk-update-done').addEventListener('click', () => {
    try {
      localStorage.setItem('chamaai_apk_versao_instalada', apk.versionName);
      localStorage.removeItem('chamaai_apk_atualizacao_pendente');
      localStorage.removeItem('chamaai_apk_atualizacao_adiada_ate');
    } catch { /* ok */ }
    toast('Atualizado! 🔥 Versão ' + apk.versionName + ' do ChamaAí.');
    closeApkUpdateModal();
  });
}
async function checkApkUpdate() {
  if (apkUpdateChecking || updateReloading) return;
  if (!isInstalledAndroidApp()) return;
  if (state.inCall || state.searching || state.incomingCallId || state.live.current) return;
  if (document.getElementById('apk-update-modal')) return;
  apkUpdateChecking = true;
  try {
    const res = await fetch('/api/apk-version', { cache: 'no-store' });
    if (!res.ok) return;
    const data = await res.json();
    const apk = data && data.apk;
    if (!apk || !apk.versionName) return;
    const installed = await installedApkVersionName();
    if (compareVersionNames(installed, apk.versionName) >= 0) {
      try { localStorage.removeItem('chamaai_apk_atualizacao_pendente'); } catch { /* ok */ }
      return;
    }
    if (apkUpdateShownFor === apk.versionName && !apk.mandatory) {
      // Já avisou nesta sessão: só volta na próxima abertura (ou no fim do adiamento).
      let snoozedUntil = 0;
      try { snoozedUntil = Number(localStorage.getItem('chamaai_apk_atualizacao_adiada_ate') || 0); } catch { /* ok */ }
      if (Date.now() < snoozedUntil) return;
    }
    if (!apk.mandatory) {
      let snoozedUntil = 0;
      try { snoozedUntil = Number(localStorage.getItem('chamaai_apk_atualizacao_adiada_ate') || 0); } catch { /* ok */ }
      if (Date.now() < snoozedUntil) return;
    }
    showApkUpdateModal(apk, installed);
  } catch { /* sem internet agora: tenta de novo depois */ }
  finally { apkUpdateChecking = false; }
}
setTimeout(checkApkUpdate, 6000);
window.addEventListener('focus', () => checkApkUpdate());
document.addEventListener('visibilitychange', () => { if (!document.hidden) checkApkUpdate(); });
setInterval(checkApkUpdate, 6 * 60 * 60 * 1000);
window.addEventListener('pageshow', () => checkForUpdate());
window.addEventListener('focus', () => checkForUpdate());
setInterval(checkForUpdate, 2 * 60 * 1000);
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) {
    checkForUpdate();
    if (swRegistration && swRegistration.update) swRegistration.update().catch(() => {});
    if (state.token && state.me && !state.contacts.length) loadContacts();
  }
});
window.addEventListener('online', () => {
  checkForUpdate();
  if (state.token && state.me) loadContacts();
});

// ---------- Início ----------
// Já logado e 18+ confirmado: splash rapidinha e direto para o app.
// Sem login: a splash fica esperando tocar em Entrar ou Criar conta.
if (state.token && localStorage.getItem('chamaai_18') === '1') {
  $('splash-actions').classList.add('hidden');
  setTimeout(showAuthOrApp, 1200);
}
