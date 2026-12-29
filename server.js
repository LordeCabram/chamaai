'use strict';
/*
 * ChamaAí — servidor real
 * Vídeo chat com contas, contatos por e-mail, radar de proximidade e
 * chamada aleatória tipo roleta. Identidade 100% original.
 *
 * Stack: Node + Express (API/estático) + ws (presença/sinalização/chat)
 *        bcryptjs (senha) + jsonwebtoken (sessão)
 * Persistência: arquivo JSON com escrita atômica em data/db.json
 * (caminho de upgrade para banco de verdade está no README).
 */
const fs = require('fs');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { WebSocketServer } = require('ws');

// ---------- Config ----------
const PORT = Number(process.env.PORT || 3000);
const JWT_SECRET = process.env.JWT_SECRET || 'dev-secret-troque-em-producao';
const JWT_EXPIRES_IN = process.env.JWT_EXPIRES_IN || '7d';
if (!process.env.JWT_SECRET) {
  console.warn('[ChamaAí] AVISO: JWT_SECRET não definido; usando segredo de desenvolvimento. Defina em produção!');
}
const DATA_DIR = path.join(__dirname, 'data');
const DB_FILE = path.join(DATA_DIR, 'db.json');
const MAX_AVATAR_CHARS = 400 * 1024;      // foto de exibição (base64)
const MAX_COVER_CHARS = 1200 * 1024;      // foto de capa do perfil (base64, já comprimida)
const MAX_PHOTO_CHARS = 2.5 * 1024 * 1024; // foto compartilhada (base64)
const MAX_MESSAGE_CHARS = 2000;            // mensagem de texto normal
const MAX_POST_PHOTO_CHARS = 1400 * 1024;  // foto postada (base64, já redimensionada)
const MAX_PHOTOS_PER_USER = 60;            // galeria + status por pessoa
const MAX_PHOTO_MUSIC_CHARS = 700 * 1024;  // trecho de música da foto (base64, já comprimido)
const MAX_PHOTO_MUSIC_SECONDS = 15;        // trecho de até 15s junto da foto
const STATUS_TTL_MS = 24 * 60 * 60 * 1000; // status dura 24 horas
// Vídeo postado 🎬 (wilton, 2026-12-11): até 3 minutos, escolha dele.
// Além disso o teto técnico de TAMANHO (servidor grátis, armazenamento
// pequeno): 8 MB por vídeo, avisado na tela antes de gravar/escolher.
// O arquivo mora em data/videos/ (fora do db.json, pra não inchar o
// banco); no banco vai só o registro. Nunca é servido como estático:
// só sai em GET /api/videos/:id/stream, com login e visibilidade.
const MAX_VIDEO_BYTES = 8 * 1024 * 1024;
const MAX_VIDEO_SECONDS = 180; // 3 minutos (wilton, 2026-12-11)
const MAX_VIDEOS_PER_USER = 20;
const VIDEO_DIR = path.join(DATA_DIR, 'videos');
const VIDEO_MIMES = { 'video/webm': 'webm', 'video/mp4': 'mp4',
  'video/quicktime': 'mov', 'video/ogg': 'ogv', 'video/3gpp': '3gp' };
const STATUSES = ['online', 'ausente', 'ocupado'];
// Cores do apelido (estilo MSN Plus, identidade própria): lista fechada.
const NAME_COLORS = ['', 'verde', 'amarelo', 'azul', 'vermelho', 'roxo', 'rosa', 'laranja'];

// ---------- Banco em arquivo JSON (escrita atômica) ----------
let db = { users: [], friendships: [], blocks: [], reports: [], messages: [], groups: [], groupMessages: [], photos: [], flames: [], follows: [], followRewards: [], scoredFriendPairs: [], photoEffectGrants: {}, fullAccessGrants: {}, posts: [], feedLikes: [], feedComments: [], pollVotes: [], statusPhrases: [], videos: [], shopOrders: [], shopConfig: {}, bugAlerts: [], pushSubscriptions: [] };
function loadDb() {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    if (fs.existsSync(DB_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
      // Defensivo: banco antigo ou com registro malformado (null, tipo
      // errado) não pode derrubar rota nenhuma. Coleção que não é lista
      // vira lista vazia e registro que não é objeto é descartado.
      const listOf = (v) => (Array.isArray(v)
        ? v.filter((x) => x && typeof x === 'object')
        : []);
      db = {
        users: listOf(parsed.users),
        friendships: listOf(parsed.friendships),
        blocks: listOf(parsed.blocks),
        reports: listOf(parsed.reports),
        messages: listOf(parsed.messages),
        groups: listOf(parsed.groups),
        groupMessages: listOf(parsed.groupMessages),
        photos: listOf(parsed.photos),
        posts: listOf(parsed.posts),
        feedLikes: listOf(parsed.feedLikes),
        feedComments: listOf(parsed.feedComments),
        pollVotes: listOf(parsed.pollVotes),
        statusPhrases: listOf(parsed.statusPhrases),
        videos: listOf(parsed.videos),
        shopOrders: listOf(parsed.shopOrders),
        bugAlerts: listOf(parsed.bugAlerts),
        pushSubscriptions: listOf(parsed.pushSubscriptions),
        shopConfig: (parsed.shopConfig && typeof parsed.shopConfig === 'object'
          && !Array.isArray(parsed.shopConfig)) ? parsed.shopConfig : {},
        flames: listOf(parsed.flames),
        follows: listOf(parsed.follows),
        followRewards: Array.isArray(parsed.followRewards)
          ? parsed.followRewards.filter((x) => typeof x === 'string')
          : [],
        scoredFriendPairs: Array.isArray(parsed.scoredFriendPairs)
          ? parsed.scoredFriendPairs.filter((x) => typeof x === 'string')
          : [],
        // Liberações de efeitos amarradas ao id da conta (ver abaixo).
        photoEffectGrants: (parsed.photoEffectGrants && typeof parsed.photoEffectGrants === 'object'
          && !Array.isArray(parsed.photoEffectGrants))
          ? Object.fromEntries(Object.entries(parsed.photoEffectGrants)
            .filter(([k, v]) => typeof k === 'string' && typeof v === 'string'))
          : {},
        // Liberação total amarrada ao id da conta (ver abaixo).
        fullAccessGrants: (parsed.fullAccessGrants && typeof parsed.fullAccessGrants === 'object'
          && !Array.isArray(parsed.fullAccessGrants))
          ? Object.fromEntries(Object.entries(parsed.fullAccessGrants)
            .filter(([k, v]) => typeof k === 'string' && typeof v === 'string'))
          : {},
      };
    }
  } catch (err) {
    console.error('[ChamaAí] Erro ao ler o banco, começando vazio:', err.message);
  }
}
let saveTimer = null;
// Escrita imediata e síncrona (tmp + fsync + rename): usada no que
// NÃO pode se perder se o servidor gratuito dormir/restartar logo
// depois da resposta (ex.: chave Pix da Loja, wilton 2026-12-13 —
// com o debounce de 150ms o processo podia cair antes de gravar e
// a chave "sumia"). Retorna true só se gravou de verdade.
function saveDbNow() {
  if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const tmp = DB_FILE + '.tmp';
    const fd = fs.openSync(tmp, 'w');
    try {
      fs.writeSync(fd, JSON.stringify(db, null, 2));
      fs.fsyncSync(fd);
    } finally { fs.closeSync(fd); }
    fs.renameSync(tmp, DB_FILE);
    try {
      const dfd = fs.openSync(DATA_DIR, 'r');
      try { fs.fsyncSync(dfd); } finally { fs.closeSync(dfd); }
    } catch { /* alguns hosts não deixam fsync de pasta: ok */ }
    return true;
  } catch (err) {
    console.error('[ChamaAí] Erro ao salvar o banco:', err.message);
    return false;
  }
}
function saveDb() {
  // Debounce + escrita atômica (tmp + rename) para não corromper o arquivo.
  if (saveTimer) return;
  saveTimer = setTimeout(() => { saveTimer = null; saveDbNow(); }, 150);
}
loadDb();

// ---------- Utilidades ----------
const id = () => crypto.randomUUID();
const now = () => new Date().toISOString();
const userById = (uid) => db.users.find((u) => u && u.id === uid);
const userByEmail = (email) => db.users.find((u) => u && u.email === email);
const clean = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function isBlocked(a, b) {
  return db.blocks.some(
    (x) => x && ((x.blockerId === a && x.blockedId === b) || (x.blockerId === b && x.blockedId === a))
  );
}
function friendshipBetween(a, b) {
  return db.friendships.find(
    (f) => f && ((f.fromId === a && f.toId === b) || (f.fromId === b && f.toId === a))
  );
}
function areContacts(a, b) {
  const f = friendshipBetween(a, b);
  return !!f && f.status === 'accepted';
}
// ---------- Seguidores 👥 (ideia do wilton, 2026-12-10) ----------
// Seguir NÃO precisa ser contato: seguidor vê as fotos PÚBLICAS
// (galeria) da pessoa; status, ouvindo agora e signo continuam só
// para contato mútuo aceito. Cada seguidor novo dá pontos de
// seguidor para quem foi seguido (uma vez por par, anti-farm de
// seguir/deixar de seguir) e a contagem de seguidores destrava as
// molduras do cartão. Contador de seguidores é público; a
// pontuação total continua PRIVADA (só o dono vê a dele).
const FOLLOWER_POINTS_EACH = 10;
function followsList() { return Array.isArray(db.follows) ? db.follows : []; }
function isFollowing(followerId, followingId) {
  return followsList().some((x) => x && x.followerId === followerId && x.followingId === followingId);
}
// Sino da pessoa 🔔 (wilton, 2026-12-14): quem segue pode ligar o
// sino pra ser avisado de TUDO que a pessoa postar. Fica guardado no
// próprio registro de seguir (notifyPosts) — deixar de seguir apaga
// o registro e o sino junto. Só quem ligou o sino recebe aviso;
// seguir sozinho não avisa de postagem.
function followRecord(followerId, followingId) {
  return followsList().find((x) => x && x.followerId === followerId && x.followingId === followingId) || null;
}
function bellOn(followerId, followingId) {
  const rec = followRecord(followerId, followingId);
  return !!(rec && rec.notifyPosts);
}
function followersCountOf(userId) {
  return followsList().filter((x) => x && x.followingId === userId).length;
}
function followingCountOf(userId) {
  return followsList().filter((x) => x && x.followerId === userId).length;
}
function followerPointsOf(userId) { return followersCountOf(userId) * FOLLOWER_POINTS_EACH; }
// Mensagem normal (texto): só entre contatos mútuos aceitos, sem bloqueio.
// Fica guardada no banco; quem está offline vê quando entrar.
function canMessage(meId, other) {
  return !!other && other.id !== meId && !isBlocked(meId, other.id) && areContacts(meId, other.id);
}
function cleanMessageText(v) {
  if (typeof v !== 'string') return '';
  // Remove caracteres de controle (menos quebra de linha) e limita o tamanho.
  return v.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim().slice(0, MAX_MESSAGE_CHARS);
}
function publicMessage(m) {
  const sticker = m && m.type === 'sticker' ? stickerById(m.sticker) : null;
  const wink = m && m.type === 'wink' ? winkById(m.wink) : null;
  const premiumEmoji = m && m.type === 'premium-emoji' ? premiumEmojiById(m.premiumEmoji) : null;
  return {
    id: m.id, fromId: m.fromId, toId: m.toId,
    type: premiumEmoji ? 'premium-emoji' : (wink ? 'wink' : (sticker ? 'sticker' : 'text')),
    text: (sticker || wink || premiumEmoji) ? '' : (typeof m.text === 'string' ? m.text : ''),
    sticker: sticker ? sticker.id : null,
    wink: wink ? wink.id : null,
    premiumEmoji: premiumEmoji ? premiumEmoji.id : null,
    preview: premiumEmoji ? '👑 Emoji Premium' : (wink ? `${wink.icon} Wink` : (sticker ? 'Figurinha 📣' : (typeof m.text === 'string' ? m.text.slice(0, 80) : ''))),
    createdAt: m.createdAt, read: !!m.read,
  };
}
// ---------- Figurinhas da conversa ----------
// Figurinhas em pastas/kits por personagem (pedido do wilton, 2026-12-10):
// ChamaNego boas-vindas, Futebol e Urbana (periferia, frases do
// cotidiano, desenho original, aprovada pelo wilton em
// 2026-12-11) livres para todo mundo (Nv1, sem preço); Gato Nv2,
// Cachorro Nv3, Sapo Nv4 e Menina Nv3 desbloqueiam por nível/missão.
// Pastas por país (Japão, Tailândia, Vietnã, Filipinas, Coreia,
// China, Indonésia, Brasil, México, EUA, Mongólia, Chile e Israel
// feminina/masculina, wilton 2026-12-12) são PAGAS
// (correção do wilton, 2026-12-10): R$ 4,99 a pasta, estrutura de
// compra futura ownedStickerKits; sem compra, 403 honesto.
// Halloween é de missão (Nv4 Ouro), não paga.
// Natal e Ano Novo são SAZONAIS (wilton, 2026-12-10): liberados de
// acordo com os dias deles, grátis na época — Natal de
// 24 a 28 de dezembro (libera só dia 24, fecha dia 28); Ano Novo de
// 31 de dezembro a 2 de janeiro (fecha dia 2, dia 3 já bloqueado).
// Fora da época, 403 com a data de liberação.
// Heróis (wilton, 2026-12-10): pasta paga ANIMADA, sem os nomes na
// arte; o herói do megafone é amostra grátis para todos, os outros
// 7 são pagos (R$ 4,99 a pasta, ownedStickerKits).
// Dono e Ana sempre têm tudo liberado (regra do dono).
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
  // Carros 🏎️ (wilton, 2026-12-12): 12 carros INVENTADOS, sem
  // marca/logo de ninguém, cada um com sua frase de aventura.
  // Pasta paga de preço MÉDIO (R$ 7,99: acima da pasta comum de
  // R$ 4,99, abaixo dos packs de R$ 9,99). Arte desenhada em SVG
  // no cliente (neon embaixo, roda girando, poeira) — sem arquivo
  // pra copiar/salvar. wilton/Ana/VIPs: liberado sem pagar.
  { id: 'carro-bora-ali', label: '🏎️ Bora ali!', file: 'sticker-carro-bora-ali.svg', kit: 'carros', minLevel: 1, paid: true, price: 'R$ 7,99', animation: 'carro' },
  { id: 'carro-vem-comigo', label: '🏎️ Vem comigo!', file: 'sticker-carro-vem-comigo.svg', kit: 'carros', minLevel: 1, paid: true, price: 'R$ 7,99', animation: 'carro' },
  { id: 'carro-fui', label: '🏎️ Fui!', file: 'sticker-carro-fui.svg', kit: 'carros', minLevel: 1, paid: true, price: 'R$ 7,99', animation: 'carro' },
  { id: 'carro-partiu-aventura', label: '🏎️ Partiu aventura!', file: 'sticker-carro-partiu-aventura.svg', kit: 'carros', minLevel: 1, paid: true, price: 'R$ 7,99', animation: 'carro' },
  { id: 'carro-pega-a-visao', label: '🏎️ Pega a visão!', file: 'sticker-carro-pega-a-visao.svg', kit: 'carros', minLevel: 1, paid: true, price: 'R$ 7,99', animation: 'carro' },
  { id: 'carro-na-pista', label: '🏎️ Na pista!', file: 'sticker-carro-na-pista.svg', kit: 'carros', minLevel: 1, paid: true, price: 'R$ 7,99', animation: 'carro' },
  { id: 'carro-chama-no-role', label: '🏎️ Chama no rolê!', file: 'sticker-carro-chama-no-role.svg', kit: 'carros', minLevel: 1, paid: true, price: 'R$ 7,99', animation: 'carro' },
  { id: 'carro-noite-afora', label: '🏎️ Noite afora!', file: 'sticker-carro-noite-afora.svg', kit: 'carros', minLevel: 1, paid: true, price: 'R$ 7,99', animation: 'carro' },
  { id: 'carro-estrada-livre', label: '🏎️ Estrada livre!', file: 'sticker-carro-estrada-livre.svg', kit: 'carros', minLevel: 1, paid: true, price: 'R$ 7,99', animation: 'carro' },
  { id: 'carro-vento-na-cara', label: '🏎️ Vento na cara!', file: 'sticker-carro-vento-na-cara.svg', kit: 'carros', minLevel: 1, paid: true, price: 'R$ 7,99', animation: 'carro' },
  { id: 'carro-por-do-sol', label: '🏎️ Rumo ao pôr do sol!', file: 'sticker-carro-por-do-sol.svg', kit: 'carros', minLevel: 1, paid: true, price: 'R$ 7,99', animation: 'carro' },
  { id: 'carro-ate-a-proxima', label: '🏎️ Até a próxima!', file: 'sticker-carro-ate-a-proxima.svg', kit: 'carros', minLevel: 1, paid: true, price: 'R$ 7,99', animation: 'carro' },
  { id: 'israel-chorando', label: 'Snif… tô chorando…', file: 'sticker-israel-chorando.svg', kit: 'israel', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'israel-alegre', label: 'HAHAHA ai, amei!', file: 'sticker-israel-alegre.svg', kit: 'israel', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'israel-autoestima', label: 'Sou israelense, né?', file: 'sticker-israel-autoestima.svg', kit: 'israel', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'israel-beijo', label: 'Beijos de Israel!', file: 'sticker-israel-beijo.svg', kit: 'israel', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'israel-apaixonada', label: 'Tô apaixonada!', file: 'sticker-israel-apaixonada.svg', kit: 'israel', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'israel-brava', label: 'Tô brava, tá?!', file: 'sticker-israel-brava.svg', kit: 'israel', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'israel-vergonha', label: 'Ai, que vergonha…', file: 'sticker-israel-vergonha.svg', kit: 'israel', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'israel-coracao', label: 'Te amo, chama aí!', file: 'sticker-israel-coracao.svg', kit: 'israel', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'israel-menino-chorando', label: 'Snif… me desculpa…', file: 'sticker-israel-menino-chorando.svg', kit: 'israel-menino', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'israel-menino-alegre', label: 'Hahaha! Muito bom!', file: 'sticker-israel-menino-alegre.svg', kit: 'israel-menino', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'israel-menino-autoestima', label: 'Sou diferenciado', file: 'sticker-israel-menino-autoestima.svg', kit: 'israel-menino', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'israel-menino-beijo', label: 'Um beijo pra você!', file: 'sticker-israel-menino-beijo.svg', kit: 'israel-menino', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'israel-menino-apaixonado', label: 'Tô apaixonado por você', file: 'sticker-israel-menino-apaixonado.svg', kit: 'israel-menino', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'israel-menino-bravo', label: 'Não mexe comigo!', file: 'sticker-israel-menino-bravo.svg', kit: 'israel-menino', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'israel-menino-vergonha', label: 'Ai… fiquei sem jeito…', file: 'sticker-israel-menino-vergonha.svg', kit: 'israel-menino', minLevel: 1, paid: true, price: 'R$ 4,99' },
  { id: 'israel-menino-coracao', label: 'Meu coração é seu', file: 'sticker-israel-menino-coracao.svg', kit: 'israel-menino', minLevel: 1, paid: true, price: 'R$ 4,99' },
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
  // 🎌 Anime: 36 figurinhas aprovadas (leão, 2026-12-23).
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
const PAID_STICKER_KITS = ['japao', 'tailandia', 'vietna', 'filipinas', 'coreia', 'china', 'indonesia', 'brasil', 'mexico', 'eua', 'mongolia', 'chile', 'brasil-menino', 'japao-menino', 'tailandia-menino', 'vietna-menino', 'coreia-menino', 'china-menino', 'israel', 'israel-menino', 'herois', 'carros', 'anime'];
function ownedStickerKitsOf(u) {
  if (!u || !Array.isArray(u.ownedStickerKits)) return [];
  return u.ownedStickerKits.filter((id) => PAID_STICKER_KITS.includes(id));
}
// Signos ✨ NÃO são pasta (correção do wilton, 2026-12-10): cada signo
// é vendido pela UNIDADE, todos pelo mesmo valor (R$ 1,99 cada) —
// comprou um, se interessar por outro paga de novo. ownedSignos guarda
// os ids comprados; o signo da data de nascimento é PRESENTE (foto de
// perfil e figurinha). Conta antiga com a pasta 'signos' comprada
// (ownedStickerKits) mantém os 12, pra ninguém perder o que já tinha.
const SIGNO_PRICE = 'R$ 1,99';
const SIGNO_IDS = ['aries', 'touro', 'gemeos', 'cancer', 'leao', 'virgem',
  'libra', 'escorpiao', 'sagitario', 'capricornio', 'aquario', 'peixes'];
function ownedSignosOf(u) {
  if (!u) return [];
  if (Array.isArray(u.ownedStickerKits) && u.ownedStickerKits.includes('signos')) {
    return [...SIGNO_IDS]; // pasta antiga comprada vira os 12
  }
  if (!Array.isArray(u.ownedSignos)) return [];
  return [...new Set(u.ownedSignos.filter((id) => SIGNO_IDS.includes(id)))];
}
// Pastas sazonais: janela de datas (mês/dia, America/Sao_Paulo) em que
// a pasta fica liberada de graça para todo mundo. Estrutura genérica:
// para uma nova data comemorativa, é só acrescentar uma entrada aqui
// (start/end inclusivos; janela que vira o ano, como Ano Novo, funciona).
const SEASONAL_STICKER_KITS = {
  natal: {
    label: '🎄 Natal', start: { month: 12, day: 24 }, end: { month: 12, day: 28 },
    seasonLabel: '24 a 28 de dezembro', opensLabel: '24 de dezembro',
  },
  'ano-novo': {
    label: '🥂 Ano Novo', start: { month: 12, day: 31 }, end: { month: 1, day: 2 },
    seasonLabel: '31 de dezembro a 2 de janeiro', opensLabel: '31 de dezembro',
  },
};
function seasonalKitOf(sticker) {
  return (sticker && sticker.seasonal && SEASONAL_STICKER_KITS[sticker.kit]) || null;
}
function seasonalKitOpen(kitId, at = new Date(), endOverride = null) {
  const season = SEASONAL_STICKER_KITS[kitId];
  if (!season) return false;
  // Dia de hoje em America/Sao_Paulo (mesma virada das missões).
  const [, month, day] = todayKey(at).split('-').map(Number);
  const today = month * 100 + day;
  const start = season.start.month * 100 + season.start.day;
  const endDate = endOverride || season.end;
  const end = endDate.month * 100 + endDate.day;
  return start <= end ? (today >= start && today <= end) : (today >= start || today <= end);
}
// Papai Noel (leão, 2026-12-28): janela própria 24–27 dez pra
// geral; fora dela só VIP (fullAccess: leão, Ana, divulgadores e
// VIP pago ativo) — liberação antiga de foto (Jó) não cobre.
function seasonalEffectOpen(effect, at = new Date()) {
  return !!effect && seasonalKitOpen(effect.seasonal, at, effect.seasonalEnd || null);
}
function seasonalLockedError(sticker) {
  const season = seasonalKitOf(sticker);
  return season ? `🔒 Pasta ${season.label} libera dia ${season.opensLabel}!` : null;
}
// Item sazonal pago (Natal 🎄 e Ano Novo 🎆, wilton, 2026-12-12):
// varejo/pacote compra a qualquer dia e a posse fica na conta, mas
// USAR só na janela do evento (Natal: 24 a 28 de dezembro; Ano Novo:
// 31 de dezembro a 2 de janeiro). wilton, Ana e VIPs (liberação
// total) usam sempre, fora da época também.
function seasonalItemOpen(u, item) {
  if (!item || !item.seasonal) return true;
  return hasFullAccess(u) || seasonalKitOpen(item.seasonal);
}
function seasonalPackLabel(item) {
  return item && item.seasonal === 'ano-novo' ? 'Pacote Ano Novo' : 'Pacote Natal';
}
function seasonalItemLockedError(item) {
  const season = item && SEASONAL_STICKER_KITS[item.seasonal];
  return season
    ? `🔒 É de época: libera dia ${season.opensLabel} e fica até o fim da janela (${season.seasonLabel}). wilton, Ana e VIPs usam sempre! ${season.label}`
    : null;
}
function canUseSticker(user, sticker) {
  if (!user || !sticker) return false;
  if (hasFullAccess(user)) return true; // dono e Ana: tudo liberado, sempre
  // Sussu: figurinhas premium (pastas pagas, heróis, signos por
  // unidade) liberadas — só as pagas; nível/sazonal seguem normais.
  if (sticker.paid && hasAllPremiumStickers(user)) return true;
  if (sticker.sample) return true; // amostra grátis da pasta paga (Heróis)
  if (sticker.signo) { // unidade: comprou aquele, ou é o presente 🎂
    if (ownedSignosOf(user).includes(sticker.signo)) return true;
    const mine = zodiacOf(user);
    return !!mine && mine.id === sticker.signo;
  }
  if (sticker.seasonal) return seasonalKitOpen(sticker.kit);
  if (sticker.paid) return ownedStickerKitsOf(user).includes(sticker.kit);
  if (inviteUnlockedKits(user).includes(sticker.kit)) return true; // marco de convites 🎁
  ensureOwnerLevel(user);
  return levelForPoints(user.points || 0).level >= (sticker.minLevel || 1);
}

// ---------- Emojis Premium animados ----------
// Pedido do wilton (2026-12-10): emojis pagos ANIMADOS (pulsar, brilhar,
// balançar, chama tremulando — animação CSS própria por emoji no
// cliente, loop suave). Arte recortada da amostra aprovada por ele.
// Emojis comuns continuam grátis para todos; estes são Premium, com
// preço de exemplo e estrutura de compra futura (ownedPremiumEmojis
// guarda os ids que a conta já comprou). Sem cobrança real ainda:
// quem não comprou recebe 403 honesto. Dono e Ana: tudo liberado.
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
function premiumEmojiById(id) {
  return typeof id === 'string' ? (PREMIUM_EMOJIS.find((e) => e.id === id) || null) : null;
}
// Emojis premium que a conta já tem (compra futura grava aqui).
// Banco antigo sem o campo, ou com lixo, vira lista vazia.
function ownedPremiumEmojisOf(u) {
  if (!u || !Array.isArray(u.ownedPremiumEmojis)) return [];
  return u.ownedPremiumEmojis.filter((id) => !!premiumEmojiById(id));
}
function canUsePremiumEmoji(user, emoji) {
  if (!user || !emoji) return false;
  if (hasFullAccess(user)) return true; // dono e Ana: tudo liberado
  return ownedPremiumEmojisOf(user).includes(emoji.id);
}
// ---------- Winks animados (estilo MSN, visual nosso) ----------
// Pedido do wilton (2026-12-10): mandou, rola um efeito GRANDE na tela
// de quem recebe e depois diminui voltando ao normal (ex.: a mão que
// batia na tela). Desenho/animação próprios no cliente, custo zero.
// Beijos animados 💋 (wilton aprovou a amostra em 2026-12-12): pasta
// PAGA de desenho (regra dele: desenho vende em pasta, paga uma vez e
// ganha todos), movimento leve no cliente (biquinho, corações voando,
// MUAH, coração piscando). wilton/Ana/VIPs: liberado sem pagar.
// Quem recebe VÊ e pode tocar pra ver de novo, mas pra MANDAR tem
// que ter a pasta — servidor exige aqui e na chamada.
const WINK_KITS = [
  { id: 'beijos-animados', label: '💋 Beijos Animados', icon: '💋', price: 'R$ 4,99' },
  // Novos winks de convite (amostra aprovada pelo wilton em
  // 2026-12-12): Piscadinha, Cafézinho, Música, Meme e Rolê em
  // tela cheia. Pasta paga de desenho; wilton/Ana/VIPs liberado.
  { id: 'convites-animados', label: '🔥 Convites Animados', icon: '🔥', price: 'R$ 4,99' },
  // Carros Premium 🏎️👑 (wilton, 2026-12-12): o design elaborado
  // da amostra vira WINK grandão em tela cheia (não figurinha
  // basiquinha) — edição premium, preço acima das pastas comuns.
  // No pacote, comprar já ganha o fundo Carro Premium Neon.
  { id: 'carros-premium', label: '🏎️ Carros Premium', icon: '🏎️', price: 'R$ 9,99' },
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
  { id: 'piscadinha', label: 'Piscadinha', icon: '😉', minLevel: 1, paid: true, kit: 'convites-animados', price: 'R$ 4,99' },
  { id: 'cafezinho', label: 'Cafézinho', icon: '☕', minLevel: 1, paid: true, kit: 'convites-animados', price: 'R$ 4,99' },
  { id: 'musica-pra-voce', label: 'Música pra você', icon: '🎧', minLevel: 1, paid: true, kit: 'convites-animados', price: 'R$ 4,99' },
  { id: 'meme-pra-voce', label: 'Meme pra você', icon: '😂', minLevel: 1, paid: true, kit: 'convites-animados', price: 'R$ 4,99' },
  { id: 'bora-role', label: 'Bora sair?', icon: '📍', minLevel: 1, paid: true, kit: 'convites-animados', price: 'R$ 4,99' },
  { id: 'wink-carro-bora-ali', label: 'Carro Premium: Bora ali!', icon: '🏎️', minLevel: 1, paid: true, kit: 'carros-premium', price: 'R$ 9,99' },
  { id: 'wink-carro-vem-comigo', label: 'Carro Premium: Vem comigo!', icon: '🏎️', minLevel: 1, paid: true, kit: 'carros-premium', price: 'R$ 9,99' },
  { id: 'wink-carro-fui', label: 'Carro Premium: Fui!', icon: '🏎️', minLevel: 1, paid: true, kit: 'carros-premium', price: 'R$ 9,99' },
  { id: 'wink-carro-partiu-aventura', label: 'Carro Premium: Partiu aventura!', icon: '🏎️', minLevel: 1, paid: true, kit: 'carros-premium', price: 'R$ 9,99' },
  { id: 'wink-carro-pega-a-visao', label: 'Carro Premium: Pega a visão!', icon: '🏎️', minLevel: 1, paid: true, kit: 'carros-premium', price: 'R$ 9,99' },
  { id: 'wink-carro-na-pista', label: 'Carro Premium: Na pista!', icon: '🏎️', minLevel: 1, paid: true, kit: 'carros-premium', price: 'R$ 9,99' },
  { id: 'wink-carro-chama-no-role', label: 'Carro Premium: Chama no rolê!', icon: '🏎️', minLevel: 1, paid: true, kit: 'carros-premium', price: 'R$ 9,99' },
  { id: 'wink-carro-noite-afora', label: 'Carro Premium: Noite afora!', icon: '🏎️', minLevel: 1, paid: true, kit: 'carros-premium', price: 'R$ 9,99' },
  { id: 'wink-carro-estrada-livre', label: 'Carro Premium: Estrada livre!', icon: '🏎️', minLevel: 1, paid: true, kit: 'carros-premium', price: 'R$ 9,99' },
  { id: 'wink-carro-vento-na-cara', label: 'Carro Premium: Vento na cara!', icon: '🏎️', minLevel: 1, paid: true, kit: 'carros-premium', price: 'R$ 9,99' },
  { id: 'wink-carro-por-do-sol', label: 'Carro Premium: Rumo ao pôr do sol!', icon: '🏎️', minLevel: 1, paid: true, kit: 'carros-premium', price: 'R$ 9,99' },
  { id: 'wink-carro-ate-a-proxima', label: 'Carro Premium: Até a próxima!', icon: '🏎️', minLevel: 1, paid: true, kit: 'carros-premium', price: 'R$ 9,99' },
];
function winkKitById(id) {
  return typeof id === 'string' ? (WINK_KITS.find((k) => k.id === id) || null) : null;
}
function ownedWinksOf(u) {
  if (!u || !Array.isArray(u.ownedWinks)) return [];
  return u.ownedWinks.filter((id) => !!winkKitById(id) || !!winkById(id));
}
// Cliente antigo mandava o emoji como kind; traduz para o id novo.
const LEGACY_WINK_KINDS = { '❤️': 'coracao', '😘': 'beijo', '🥳': 'confete', '🔥': 'chama', '⭐': 'confete', '💃': 'confete' };
function winkById(id) {
  if (typeof id !== 'string') return null;
  const key = LEGACY_WINK_KINDS[id] || id;
  return WINKS.find((w) => w.id === key) || null;
}
function canUseWink(user, wink) {
  if (!user || !wink) return false;
  if (hasFullAccess(user)) return true; // dono, Ana e VIPs: tudo liberado
  if (wink.paid) {
    const owned = ownedWinksOf(user);
    return owned.includes(wink.kit) || owned.includes(wink.id);
  }
  ensureOwnerLevel(user);
  return levelForPoints(user.points || 0).level >= (wink.minLevel || 1);
}
// Anti-spam: intervalo mínimo entre winks da mesma pessoa (conversa e
// chamada dividem o mesmo relógio). O da conversa lê o histórico; o da
// chamada, que não grava, usa este mapa em memória.
const WINK_MIN_INTERVAL_MS = 3000;
const lastCallWinkAt = new Map(); // userId -> timestamp
// Chamar atenção também tem trava: vibração forte não pode virar spam.
const lastNudgeAt = new Map(); // userId -> timestamp

// Efeitos da VIDEOCHAMADA 🎥✨ (wilton, 2026-12-10): o cliente manda só
// o id escolhido e o desenho é local dos dois lados. Grátis e desenho
// pra todos; animal só com a missão própria do bicho completa
// (progresso vitalício, desbloqueio permanente); anjo/Halloween de
// rosto em PASTA paga (2026-12-11, preço maior, grudado no rosto).
// wilton/Ana/VIPs: tudo liberado. Servidor valida o id aqui.
const CALL_EFFECTS = [
  { id: 'coracoes', kind: 'free' }, { id: 'chamas', kind: 'free' },
  { id: 'confete', kind: 'free' }, { id: 'neve', kind: 'free' },
  { id: 'brilho', kind: 'free' }, { id: 'moldura-brasil', kind: 'free' },
  { id: 'raio', kind: 'free' }, { id: 'arco-iris', kind: 'free' },
  { id: 'desenho-anime', kind: 'drawing' }, { id: 'desenho-animado', kind: 'drawing' },
  { id: 'quadrinhos', kind: 'drawing' }, { id: 'aquarela', kind: 'drawing' },
  { id: 'lapis', kind: 'drawing' }, { id: 'pixel', kind: 'drawing' },
  { id: 'tinta', kind: 'drawing' }, { id: 'neon-desenho', kind: 'drawing' },
  { id: 'animal-cachorro', kind: 'animal', label: 'Cachorro', icon: '🐶', stat: 'calls', goal: 3, mission: 'Fazer 3 chamadas de vídeo' },
  { id: 'animal-gato', kind: 'animal', label: 'Gato', icon: '🐱', stat: 'chatPeople', goal: 5, mission: 'Conversar com 5 pessoas diferentes' },
  { id: 'animal-coelho', kind: 'animal', label: 'Coelho', icon: '🐰', stat: 'photos', goal: 5, mission: 'Postar 5 fotos' },
  { id: 'animal-urso', kind: 'animal', label: 'Urso', icon: '🐻', stat: 'friends', goal: 3, mission: 'Adicionar 3 amigos novos' },
  { id: 'animal-raposa', kind: 'animal', label: 'Raposa', icon: '🦊', stat: 'statuses', goal: 3, mission: 'Colocar status 3 vezes' },
  { id: 'animal-leao', kind: 'animal', label: 'Leão', icon: '🦁', stat: 'calls', goal: 10, mission: 'Fazer 10 chamadas de vídeo' },
  { id: 'animal-sapo', kind: 'animal', label: 'Sapo', icon: '🐸', stat: 'chatPeople', goal: 10, mission: 'Conversar com 10 pessoas diferentes' },
  { id: 'animal-panda', kind: 'animal', label: 'Panda', icon: '🐼', stat: 'loginDays', goal: 5, mission: 'Entrar no ChamaAí em 5 dias diferentes' },
  // Pastas pagas de rosto 👼🎃 (wilton, 2026-12-11): vende só a
  // pasta na Loja; comprada, os efeitos gravam em ownedPhotoEffects.
  { id: 'rosto-anjo', kind: 'face-folder', folder: 'anjo-angelical' },
  { id: 'rosto-anjo-dourado', kind: 'face-folder', folder: 'anjo-angelical' },
  { id: 'rosto-anjo-celeste', kind: 'face-folder', folder: 'anjo-angelical' },
  { id: 'rosto-caveira', kind: 'face-folder', folder: 'halloween-rosto' },
  // Dragão 🐉 (wilton, 2026-12-20): só videochamada e live.
  { id: 'premium-dragao', kind: 'premium', label: 'Dragão Premium', icon: '🐉' },
  // Pasta Máscaras 🎭 (leão, 2026-12-26): preta de 2026-12-23 +
  // 5 novas; pasta R$ 14,99 ou avulsa R$ 4,99, leão/Ana/VIPs
  // liberados, Jó fora. Valida igual aos anjos (owned/fullAccess).
  { id: 'premium-mascara', kind: 'face-folder', folder: 'mascaras' },
  { id: 'mascara-veneziana', kind: 'face-folder', folder: 'mascaras' },
  { id: 'mascara-caveira-mexicana', kind: 'face-folder', folder: 'mascaras' },
  { id: 'mascara-raposa', kind: 'face-folder', folder: 'mascaras' },
  { id: 'mascara-neon', kind: 'face-folder', folder: 'mascaras' },
  { id: 'mascara-leao-dourado', kind: 'face-folder', folder: 'mascaras' },
  // Juba de Leão 🦁 (leão, 2026-12-26): premium avulso, valida
  // fullAccess/comprado (Jó fora), live/videochamada.
  { id: 'premium-juba-leao', kind: 'premium', label: 'Juba de Leão', icon: '🦁' },
  // Tigre 🐯 (leão, 2026-12-28): premium avulso, valida
  // fullAccess/comprado (Jó fora), live/videochamada.
  { id: 'bicho-tigre', kind: 'premium', label: 'Tigre', icon: '🐯' },
  // Onça-pintada 🐆 (leão, 2026-12-28): premium avulso, valida
  // fullAccess/comprado (Jó fora), live/videochamada.
  { id: 'bicho-onca', kind: 'premium', label: 'Onça', icon: '🐆' },
  // Todos os efeitos da foto também na chamada/live (2026-12-20):
  // kind 'photo' valida pela MESMA regra da foto (canUsePhotoEffect).
  { id: 'megafone', kind: 'photo' }, { id: 'retro', kind: 'photo' },
  { id: 'bolhas', kind: 'photo' }, { id: 'pb', kind: 'photo' },
  { id: 'gelo', kind: 'photo' }, { id: 'estrelas-douradas', kind: 'photo' },
  { id: 'flores', kind: 'photo' }, { id: 'neon', kind: 'photo' },
  { id: 'nuvem-fofa', kind: 'photo' }, { id: 'brilho-rosa', kind: 'photo' },
  { id: 'borboleta', kind: 'photo' }, { id: 'ouro', kind: 'photo' },
  { id: 'confete-colorido', kind: 'photo' }, { id: 'galaxia', kind: 'photo' },
  { id: 'asas', kind: 'photo' }, { id: 'coroa-flores', kind: 'photo' },
  { id: 'diamante', kind: 'photo' },
  { id: 'premium-ouro-luxo', kind: 'premium' }, { id: 'premium-diamante-azul', kind: 'premium' },
  { id: 'premium-fogo-realista', kind: 'premium' }, { id: 'premium-galaxia', kind: 'premium' },
  // Galáxia Real 🌠 (leão, 2026-12-23): NOVO no Pacote Galáxia
  // Premium; valida como premium (pacote grava em ownedPhotoEffects).
  { id: 'premium-galaxia-real', kind: 'premium', label: 'Galáxia Real', icon: '🌠' },
  { id: 'premium-coroa-ouro', kind: 'premium' }, { id: 'premium-neon-cyber', kind: 'premium' },
  { id: 'premium-cristal-gelo', kind: 'premium' }, { id: 'premium-brasil-luxo', kind: 'premium' },
  { id: 'natal-arvore', kind: 'photo' }, { id: 'natal-gorro', kind: 'photo' },
  { id: 'natal-luzinhas', kind: 'photo' }, { id: 'ano-novo-fogos', kind: 'photo' },
  { id: 'ano-novo-confete-dourado', kind: 'photo' }, { id: 'ano-novo-champanhe', kind: 'photo' },
  { id: 'ano-novo-virada-dourada', kind: 'photo' },
];
const lastCallEffectAt = new Map(); // userId -> timestamp (anti-spam leve)
function callEffectById(id) {
  return typeof id === 'string' ? (CALL_EFFECTS.find((e) => e.id === id) || null) : null;
}
// Contadores vitalícios das missões de animal. Conta antiga ganha o
// progresso que dá pra recuperar do banco (fotos, status, amigos e
// pessoas com quem já conversou); chamadas/dias começam a contar agora.
function ensureAnimalStats(u) {
  if (!u.animalStats || typeof u.animalStats !== 'object' || Array.isArray(u.animalStats)) {
    const mine = (Array.isArray(db.photos) ? db.photos : []).filter((p) => p.ownerId === u.id);
    const people = new Set();
    for (const m of (Array.isArray(db.messages) ? db.messages : [])) {
      if (m.fromId === u.id && m.toId) people.add(m.toId);
      if (m.toId === u.id && m.fromId) people.add(m.fromId);
    }
    u.animalStats = {
      calls: 0,
      photos: mine.length,
      statuses: mine.filter((p) => p.isStatus).length,
      friends: (Array.isArray(db.friendships) ? db.friendships : [])
        .filter((f) => f.status === 'accepted' && (f.fromId === u.id || f.toId === u.id)).length,
      chatPeople: [...people],
      loginDays: [],
    };
  }
  const s = u.animalStats;
  for (const k of ['calls', 'photos', 'statuses', 'friends']) {
    if (typeof s[k] !== 'number' || !(s[k] >= 0)) s[k] = 0;
  }
  for (const k of ['chatPeople', 'loginDays']) {
    if (!Array.isArray(s[k])) s[k] = [];
    s[k] = [...new Set(s[k].filter((x) => typeof x === 'string'))];
  }
  if (!Array.isArray(u.unlockedAnimalEffects)) u.unlockedAnimalEffects = [];
  u.unlockedAnimalEffects = [...new Set(u.unlockedAnimalEffects
    .filter((id) => { const e = callEffectById(id); return !!e && e.kind === 'animal'; }))];
  return s;
}
function animalProgress(u, effect) {
  const s = ensureAnimalStats(u);
  const raw = Array.isArray(s[effect.stat]) ? s[effect.stat].length : (s[effect.stat] || 0);
  return Math.min(raw, effect.goal);
}
function animalEffectUnlocked(u, effect) {
  if (hasFullAccess(u)) return true; // dono e Ana: tudo liberado
  ensureAnimalStats(u);
  return u.unlockedAnimalEffects.includes(effect.id)
    || animalProgress(u, effect) >= effect.goal;
}
function animalEffectsPayload(u) {
  return CALL_EFFECTS.filter((e) => e.kind === 'animal').map((e) => ({
    id: e.id, label: e.label, icon: e.icon, mission: e.mission, goal: e.goal,
    progress: hasFullAccess(u) ? e.goal : animalProgress(u, e),
    unlocked: animalEffectUnlocked(u, e),
  }));
}
// Pacote Primavera 🌸🦋 (wilton, 2026-12-14): NÃO vende. Uma missão
// vitalícia libera o pacote inteiro de uma vez: borda + barra do nome
// + fundo + tema de mídia das imagens aprovadas (iguais, trava de
// qualidade) e os efeitos Flores, Fundo de flores e Borboletas.
// Meta proposta: postar 15 fotos.
// Progresso reaproveita o contador vitalício de fotos; wilton/Ana/VIPs
// já têm tudo liberado pela regra do dono.
const PRIMAVERA_MISSION = { id: 'primavera', label: 'Pacote Primavera', icon: '🌸', stat: 'photos', goal: 15, mission: 'Postar 15 fotos' };
const PRIMAVERA_EFFECT_IDS = ['flores', 'coroa-flores', 'borboleta'];
function primaveraProgress(u) {
  const stats = ensureAnimalStats(u);
  return Math.min(stats.photos || 0, PRIMAVERA_MISSION.goal);
}
function primaveraUnlocked(u) {
  return hasFullAccess(u) || primaveraProgress(u) >= PRIMAVERA_MISSION.goal;
}
function primaveraMissionPayload(u) {
  return { ...PRIMAVERA_MISSION, progress: hasFullAccess(u) ? PRIMAVERA_MISSION.goal : primaveraProgress(u), unlocked: primaveraUnlocked(u) };
}
function canUseCallEffect(u, effect) {
  if (!u || !effect) return false;
  if (effect.kind === 'face-folder' || effect.kind === 'premium') {
    // Pasta paga de rosto: wilton/Ana/VIPs liberados; os demais só
    // com a pasta comprada. Liberação antiga de efeitos não cobre.
    return hasFullAccess(u) || ownedPhotoEffectsOf(u).includes(effect.id);
  }
  if (effect.kind === 'photo') return canUsePhotoEffect(u, photoEffectById(effect.id));
  if (effect.kind !== 'animal') return true; // grátis e desenho pra todos
  return animalEffectUnlocked(u, effect);
}
// Registra progresso vitalício e, ao cruzar a meta de um bicho, grava
// o desbloqueio permanente e avisa (toast na hora ou guardado).
function recordAnimalStat(u, stat, key) {
  if (!u) return;
  const s = ensureAnimalStats(u);
  let changed = false;
  if (Array.isArray(s[stat])) {
    if (key && !s[stat].includes(key)) { s[stat].push(key); changed = true; }
  } else if (typeof s[stat] === 'number') {
    s[stat] += 1; changed = true;
  }
  if (!changed) return;
  const newly = [];
  for (const e of CALL_EFFECTS) {
    if (e.kind !== 'animal' || e.stat !== stat) continue;
    if (!u.unlockedAnimalEffects.includes(e.id) && animalProgress(u, e) >= e.goal) {
      u.unlockedAnimalEffects.push(e.id);
      newly.push(e);
    }
  }
  const primaveraNew = stat === PRIMAVERA_MISSION.stat && !hasFullAccess(u)
    && (s[stat] || 0) >= PRIMAVERA_MISSION.goal && !u.primaveraUnlockedNotified;
  if (primaveraNew) u.primaveraUnlockedNotified = true;
  saveDb();
  if (primaveraNew) {
    const notice = { primaveraUnlocked: true };
    if (online.has(u.id)) sendTo(u.id, { type: 'missions:update', ...notice, missions: missionsPayload(u) });
    else { if (!Array.isArray(u.pendingToasts)) u.pendingToasts = []; u.pendingToasts.push(notice); saveDb(); }
  }
  for (const e of newly) {
    const notice = { animalUnlocked: { id: e.id, label: e.label, icon: e.icon } };
    if (online.has(u.id)) {
      sendTo(u.id, { type: 'missions:update', ...notice, missions: missionsPayload(u) });
    } else {
      if (!Array.isArray(u.pendingToasts)) u.pendingToasts = [];
      u.pendingToasts.push(notice);
      saveDb();
    }
  }
}
function winkTooSoon(userId) {
  const nowMs = Date.now();
  const lastCall = lastCallWinkAt.get(userId) || 0;
  if (nowMs - lastCall < WINK_MIN_INTERVAL_MS) return true;
  if (Array.isArray(db.messages)) {
    for (let i = db.messages.length - 1; i >= 0; i--) {
      const m = db.messages[i];
      if (m && m.fromId === userId && m.type === 'wink') {
        const t = new Date(m.createdAt).getTime();
        if (!isNaN(t) && nowMs - t < WINK_MIN_INTERVAL_MS) return true;
        break; // só o wink mais recente importa
      }
    }
  }
  return false;
}
// Efeitos de foto (regra do wilton, 2026-12-10): os primeiros livres
// para todos (incl. confete); os demais desbloqueiam por nível
// (missões). O efeito vai gravado na imagem no cliente, mas o cliente
// manda o id junto e o servidor valida o nível aqui. Dono: tudo liberado.
const PHOTO_EFFECTS = [
  { id: 'moldura', label: 'Moldura verde e amarela', minLevel: 1 },
  { id: 'coracoes', label: 'Corações flutuando', minLevel: 1 },
  { id: 'chamas', label: 'Chamas de fogo', minLevel: 1 },
  { id: 'estrela', label: 'Brilho de estrela', minLevel: 1 },
  { id: 'megafone', label: 'Megafone OU OU OU', minLevel: 1 },
  { id: 'retro', label: 'Retrô anos 2000', minLevel: 1 },
  { id: 'confete', label: 'Confete de festa', minLevel: 1 },
  // 10 efeitos novos gratis por missao (wilton, 2026-12-10): nao sao
  // pagos; desbloqueiam por nivel/missao, espalhados do Nv1 ao Nv5.
  // Premium pago fica pra depois. Dono/Ana/Jo: tudo liberado.
  { id: 'arco-iris', label: 'Arco-íris', minLevel: 1 },
  { id: 'bolhas', label: 'Bolhas', minLevel: 1 },
  { id: 'pb', label: 'Preto e branco', minLevel: 2 },
  { id: 'gelo', label: 'Gelo e neve', minLevel: 2 },
  { id: 'estrelas-douradas', label: 'Estrelas douradas', minLevel: 2 },
  { id: 'flores', label: 'Flores', minLevel: 2, primavera: true },
  { id: 'neon', label: 'Neon', minLevel: 3 },
  { id: 'nuvem-fofa', label: 'Nuvem fofa', minLevel: 3 },
  { id: 'brilho-rosa', label: 'Brilho rosa', minLevel: 3 },
  { id: 'borboleta', label: 'Borboletas', minLevel: 4, primavera: true },
  { id: 'ouro', label: 'Ouro luxo', minLevel: 4 },
  { id: 'raio', label: 'Raio', minLevel: 4 },
  { id: 'confete-colorido', label: 'Confete colorido', minLevel: 4 },
  { id: 'anime', label: 'Anime', minLevel: 5 },
  { id: 'galaxia', label: 'Galáxia', minLevel: 5 },
  { id: 'asas', label: 'Asas', minLevel: 5 },
  { id: 'coroa-flores', label: 'Fundo de flores', minLevel: 5, primavera: true },
  { id: 'diamante', label: 'Diamante Lenda', minLevel: 6 },
  // 9 efeitos PREMIUM de camera (wilton, 2026-12-10; ninja
  // removido em 2026-12-11, "Midia, pode
  // mandar pra la"): pagos na Loja, preco por UNIDADE (comprou um,
  // outro paga de novo; ownedPhotoEffects guarda os comprados).
  // Nivel nao libera premium. Sem pagamento real ainda: a compra e
  // honesta "em breve" no cliente e ninguem e cobrado. Dono/Ana/Jo:
  // tudo liberado sem comprar.
  { id: 'premium-ouro-luxo', label: 'Ouro luxo Premium', premium: true, price: 'R$ 4,99' },
  { id: 'premium-diamante-azul', label: 'Diamante azul Premium', premium: true, price: 'R$ 4,99' },
  { id: 'premium-fogo-realista', label: 'Fogo realista Premium', premium: true, price: 'R$ 4,99' },
  // Galáxia+ refeito realista (leão, 2026-12-23): mesmo id,
  // regra do pacote Galáxia Premium (packOnly, sem varejo).
  { id: 'premium-galaxia', label: 'Galáxia Premium', premium: true, packOnly: true },
  // Galáxia Real 🌠 (leão, 2026-12-23): packOnly, sem varejo.
  { id: 'premium-galaxia-real', label: 'Galáxia Real', premium: true, packOnly: true },
  // Dragão: catálogo só pra Loja; uso só videochamada/live.
  { id: 'premium-dragao', label: 'Dragão Premium', premium: true, price: 'R$ 4,99', callLiveOnly: true },
  { id: 'premium-mascara', label: 'Máscara Premium', premium: true, price: 'R$ 4,99', faceFolder: 'mascaras', retail: true },
  { id: 'mascara-veneziana', label: 'Máscara Veneziana', premium: true, price: 'R$ 4,99', faceFolder: 'mascaras', retail: true },
  { id: 'mascara-caveira-mexicana', label: 'Máscara Caveira Mexicana', premium: true, price: 'R$ 4,99', faceFolder: 'mascaras', retail: true },
  { id: 'mascara-raposa', label: 'Máscara Raposa', premium: true, price: 'R$ 4,99', faceFolder: 'mascaras', retail: true },
  { id: 'mascara-neon', label: 'Máscara Neon', premium: true, price: 'R$ 4,99', faceFolder: 'mascaras', retail: true },
  { id: 'mascara-leao-dourado', label: 'Máscara Leão Dourado', premium: true, price: 'R$ 4,99', faceFolder: 'mascaras', retail: true },
  // Juba de Leão 🦁 (leão, 2026-12-26): fullAccessOnly — Jó fora.
  { id: 'premium-juba-leao', label: 'Juba de Leão', premium: true, price: 'R$ 4,99', fullAccessOnly: true },
  // Tigre (leão, 2026-12-28): fullAccessOnly — Jó fora.
  { id: 'bicho-tigre', label: 'Tigre', premium: true, price: 'R$ 4,99', fullAccessOnly: true },
  // Onça-pintada (leão, 2026-12-28): fullAccessOnly — Jó fora.
  { id: 'bicho-onca', label: 'Onça', premium: true, price: 'R$ 4,99', fullAccessOnly: true },
  { id: 'premium-coroa-ouro', label: 'Coroa de ouro Premium', premium: true, price: 'R$ 4,99' },
  { id: 'premium-neon-cyber', label: 'Neon cyber Premium', premium: true, price: 'R$ 4,99' },
  { id: 'premium-cristal-gelo', label: 'Cristal gelo Premium', premium: true, price: 'R$ 4,99' },
  { id: 'premium-brasil-luxo', label: 'Brasil luxo Premium', premium: true, price: 'R$ 4,99' },
  // Pastas pagas de ROSTO 👼🎃 (wilton, 2026-12-11): grudados no
  // rosto na videochamada, câmera e foto. Desenho vende em PASTA
  // (regra dele), preço maior: Anjo Angelical R$ 14,99 (3 efeitos)
  // e Halloween de Rosto R$ 4,99 (só a caveira — vampiro, bruxa,
  // lobo e gato preto removidos em 2026-12-11 a pedido do wilton).
  // price = referência de cada
  // um pra conta do desconto; NÃO vende solto (shopCatalog pula
  // faceFolder). wilton/Ana/VIPs: tudo liberado, sempre.
  { id: 'rosto-anjo', label: 'Anjo Angelical', premium: true, price: 'R$ 7,99', faceFolder: 'anjo-angelical' },
  { id: 'rosto-anjo-dourado', label: 'Anjo Dourado', premium: true, price: 'R$ 7,99', faceFolder: 'anjo-angelical' },
  { id: 'rosto-anjo-celeste', label: 'Anjo Celeste', premium: true, price: 'R$ 7,99', faceFolder: 'anjo-angelical' },
  { id: 'rosto-caveira', label: 'Caveira', premium: true, price: 'R$ 7,99', faceFolder: 'halloween-rosto' },
  // Efeitos SAZONAIS de camera/foto (wilton, 2026-12-10): mesmo pique
  // das figurinhas sazonais, gratis so nos dias do evento, sem misturar
  // as janelas: Natal 24 a 28 de dezembro; Ano Novo 31 de dezembro a
  // 2 de janeiro (janelas SEASONAL_STICKER_KITS, America/Sao_Paulo).
  // Fora da janela, 403 com a data. Dono/Ana/Jo: sempre aberto.
  { id: 'natal-neve', label: 'Natal Neve', minLevel: 1, seasonal: 'natal' },
  { id: 'natal-arvore', label: 'Natal Árvore', minLevel: 1, seasonal: 'natal' },
  { id: 'natal-gorro', label: 'Natal Papai Noel', minLevel: 1, seasonal: 'natal', vipOnlyOutsideSeason: true, seasonalEnd: { month: 12, day: 27 } },
  { id: 'natal-luzinhas', label: 'Natal Luzinhas', minLevel: 1, seasonal: 'natal' },
  { id: 'ano-novo-fogos', label: 'Ano Novo Fogos', minLevel: 1, seasonal: 'ano-novo' },
  { id: 'ano-novo-confete-dourado', label: 'Ano Novo Confete dourado', minLevel: 1, seasonal: 'ano-novo' },
  { id: 'ano-novo-champanhe', label: 'Ano Novo Champanhe', minLevel: 1, seasonal: 'ano-novo' },
  // Virada Dourada (leão, 2026-12-28): janela 31 dez–2 jan pra
  // geral; fora dela só VIP (fullAccess), Jó fora — mesma regra
  // do Papai Noel. Sem preço: sazonal nível 1 na janela.
  { id: 'ano-novo-virada-dourada', label: 'Ano Novo Virada Dourada', minLevel: 1, seasonal: 'ano-novo', vipOnlyOutsideSeason: true },
];
function photoEffectById(id) { return PHOTO_EFFECTS.find((e) => e.id === id) || null; }
// Liberação a pedido do dono (wilton, 2026-12-10): TODOS os
// efeitos de foto liberados para a esposa dele (apelido "Ana"), para o
// "Jó" e para a prima dele "Sussu" (vai ajudar na divulgação), sem
// mexer em nível/borda/fundos. Como apelido pode ser
// trocado ou duplicado no futuro, a liberação é amarrada ao ID da conta
// na primeira vez que ela entra com esse apelido (db.photoEffectGrants
// guarda apelido normalizado -> id, e o usuário ganha
// photoEffectsUnlocked). Só a conta mais antiga com o apelido reivindica:
// um xará criado depois não herda a liberação, e trocar de apelido
// depois não perde o que já foi liberado.
const PHOTO_EFFECTS_UNLOCKED_NICKNAMES = ['ana', 'jo', 'sussu'];
function normalizeNickname(v) {
  return (typeof v === 'string' ? v : '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '') // tira acentos: Jó -> jo
    .toLowerCase().replace(/[^a-z]/g, ''); // só letras: ignora enfeite/emoji
}
function ensurePhotoEffectsUnlocked(u) {
  if (!u || typeof u.id !== 'string') return false;
  // Puxão de tapete do dono (wilton, 2026-12-12): tirou VIP/bênçãos,
  // liberação parcial por apelido também não volta sozinha.
  if (u.ownerUnlocksRevoked === true) return false;
  if (u.photoEffectsUnlocked === true) return true;
  const key = normalizeNickname(u.nickname);
  if (!PHOTO_EFFECTS_UNLOCKED_NICKNAMES.includes(key)) return false;
  if (!db.photoEffectGrants || typeof db.photoEffectGrants !== 'object'
    || Array.isArray(db.photoEffectGrants)) db.photoEffectGrants = {};
  const claimedBy = db.photoEffectGrants[key];
  if (claimedBy && claimedBy !== u.id) return false; // já é de outra conta
  // Conta mais antiga com esse apelido é a dona da liberação.
  const olderSameNickname = db.users.some((other) => other && other.id !== u.id
    && normalizeNickname(other.nickname) === key
    && String(other.createdAt || '') < String(u.createdAt || ''));
  if (olderSameNickname) return false;
  db.photoEffectGrants[key] = u.id;
  u.photoEffectsUnlocked = true;
  saveDb();
  return true;
}
// Figurinhas PREMIUM liberadas pra "Sussu" (wilton, 2026-12-10): prima
// dele, vai ajudar na divulgação — todas as pastas pagas (países,
// menino, heróis) e os signos por unidade, junto com os efeitos de
// foto acima. SÓ isso: nível, bordas, fundos, emojis premium, temas
// de música, molduras/barras e pastas de nível/sazonais seguem as
// regras normais. Mesmo mecanismo de reivindicação por apelido dos
// efeitos de foto: amarrado ao ID da conta mais antiga com o apelido
// (db.premiumStickerGrants), sem diferenciar maiúsculas/acentos;
// xará criada depois não herda e trocar de apelido não perde.
const PREMIUM_STICKERS_UNLOCKED_NICKNAMES = ['sussu'];
function ensurePremiumStickersUnlocked(u) {
  if (!u || typeof u.id !== 'string') return false;
  if (u.ownerUnlocksRevoked === true) return false; // ver ensurePhotoEffectsUnlocked
  if (u.premiumStickersUnlocked === true) return true;
  const key = normalizeNickname(u.nickname);
  if (!PREMIUM_STICKERS_UNLOCKED_NICKNAMES.includes(key)) return false;
  if (!db.premiumStickerGrants || typeof db.premiumStickerGrants !== 'object'
    || Array.isArray(db.premiumStickerGrants)) db.premiumStickerGrants = {};
  const claimedBy = db.premiumStickerGrants[key];
  if (claimedBy && claimedBy !== u.id) return false; // já é de outra conta
  const olderSameNickname = db.users.some((other) => other && other.id !== u.id
    && normalizeNickname(other.nickname) === key
    && String(other.createdAt || '') < String(u.createdAt || ''));
  if (olderSameNickname) return false;
  db.premiumStickerGrants[key] = u.id;
  u.premiumStickersUnlocked = true;
  saveDb();
  return true;
}
function hasAllPremiumStickers(u) {
  return hasFullAccess(u) || ensurePremiumStickersUnlocked(u);
}
// Liberação TOTAL (regra do wilton, 2026-12-10): tudo que for liberado
// para ele (dono) também é liberado para a esposa dele, conta "Ana" —
// nível Lenda permanente, bordas, fundos premium, efeitos, figurinhas,
// winks e benefícios futuros desbloqueáveis. Mesmo mecanismo de
// reivindicação por apelido dos efeitos: amarrado ao ID da conta na
// primeira vez que ela entra como "Ana" (db.fullAccessGrants), só a
// conta mais antiga com o apelido reivindica, xará futura não herda e
// trocar de apelido depois não perde. Se a Ana já reivindicou os
// efeitos de foto, aquela reivindicação vale aqui também. O Jó NÃO
// entra nesta regra: continua só com os efeitos de foto liberados.
// wilton, 2026-12-10: "Biel"/"Guiel BTB" e "Matheus killyr"/
// "Matheus Kaili" (nomes corrigidos por ele, cobrindo as variações)
// também ganham liberação total nos itens (borda nível 6/Lenda,
// efeitos, figurinhas, fundos, emojis, temas, molduras e barras) —
// mas NÃO o painel Base, que continua só do dono (isOwnerAccount).
// A normalização tira espaços/enfeites, então os apelidos viram
// biel/guielbtb/matheuskillyr/matheuskaili.
// Correção pela foto do wilton (2026-12-10, aba Base): as contas
// reais são "BielBTB" e "Matheus Kyller" — bielbtb/matheuskyller
// entram na lista pra liberar tudo + carta VIP nessas contas.
// wilton, 2026-12-10: "A Susu tbm cara. Não esqueça dela" — a prima
// dele também ganha liberação total + carta VIP (antes era só
// efeitos de foto + figurinhas premium). Na foto da Base a conta é
// "Susu", então susu e sussu entram na lista.
// wilton, 2026-12-10 (noite): coroa apareceu nos outros divulgadores,
// menos no Matheus. Nome exato "Matheus Kyller" já normalizava pra
// matheuskyller e a conta antiga simulada reivindica normal — então
// cobre também grafias vizinhas (Mateus/Kyler/Killer) e apelido com
// sufixo depois do nome (ex.: "Matheus Kyller RJ"), só pras chaves
// longas de divulgador, sem abrir pra nome curto tipo "Ana Clara".
const FULL_ACCESS_NICKNAMES = ['ana', 'biel', 'guielbtb', 'bielbtb', 'matheuskillyr', 'matheuskaili', 'matheuskyller', 'mateuskyller', 'matheuskyler', 'mateuskyler', 'matheuskiller', 'mateuskiller', 'susu', 'sussu'];
function fullAccessKeyOf(u) {
  const key = normalizeNickname(u && u.nickname);
  if (FULL_ACCESS_NICKNAMES.includes(key)) return key;
  return FULL_ACCESS_NICKNAMES.find((k) => k.length >= 7 && key.startsWith(k)) || null;
}
function ensureFullAccess(u) {
  if (!u || typeof u.id !== 'string') return false;
  // VIP manual da Base do dono (wilton, 2026-12-11): ele dá/tirar
  // carta VIP de quem quiser, direto na aba dele, sem depender de
  // apelido na lista. Tirar grava ownerVipRevoked e vence até a
  // liberação por apelido (divulgador) — menos a Ana, esposa dele,
  // que continua sempre liberada pela regra do dono.
  if (u.ownerVipRevoked === true && fullAccessKeyOf(u) !== 'ana') return false;
  if (u.ownerVip === true) { u.fullAccessUnlocked = true; return true; }
  if (u.fullAccessUnlocked === true) return true;
  const key = fullAccessKeyOf(u);
  if (!key) return false;
  if (!db.fullAccessGrants || typeof db.fullAccessGrants !== 'object'
    || Array.isArray(db.fullAccessGrants)) db.fullAccessGrants = {};
  const photoClaim = (db.photoEffectGrants && typeof db.photoEffectGrants === 'object')
    ? db.photoEffectGrants[key] : null;
  const claimedBy = db.fullAccessGrants[key] || photoClaim;
  if (claimedBy && claimedBy !== u.id) {
    // Reivindicação órfã não trava o divulgador pra sempre: se a conta
    // que reivindicou sumiu do banco, ou trocou de apelido sem nunca
    // ter a liberação, a conta atual com o nome pode reivindicar.
    // Quem já tem a liberação e só trocou de apelido mantém a dele e
    // xará novo continua sem herdar.
    const holder = db.users.find((other) => other && other.id === claimedBy);
    if (holder && (holder.fullAccessUnlocked === true || fullAccessKeyOf(holder) === key)) return false;
  }
  const olderSameNickname = db.users.some((other) => other && other.id !== u.id
    && fullAccessKeyOf(other) === key
    && String(other.createdAt || '') < String(u.createdAt || ''));
  if (olderSameNickname && !claimedBy) return false;
  db.fullAccessGrants[key] = u.id;
  u.fullAccessUnlocked = true;
  u.photoEffectsUnlocked = true; // efeitos já eram dela; mantém coerente
  saveDb();
  return true;
}
// VIP pago mensal (leão, 2026-12-26): R$ 49,99 = 30 dias liberando
// tudo, renovável. Fica em vipPaidUntil (data), NUNCA no
// fullAccessUnlocked permanente: venceu sem renovar, volta ao
// nível/itens comprados sem apagar nada. Permanentes de graça sem
// prazo: dono, Ana e divulgadores (BielBTB, Matheus Kyller, Susu)
// e quem o dono der VIP na Base. Jó não vira VIP por aqui.
const VIP_MONTHLY_PRICE_CENTS = 4999;
const VIP_MONTHLY_DAYS = 30;
function vipPaidUntilOf(u) {
  const t = u && typeof u.vipPaidUntil === 'string' ? Date.parse(u.vipPaidUntil) : NaN;
  return Number.isFinite(t) ? t : null;
}
function vipPaidActive(u, at = Date.now()) {
  const until = vipPaidUntilOf(u);
  return until !== null && until > at;
}
function vipDaysLeft(u, at = Date.now()) {
  const until = vipPaidUntilOf(u);
  return until === null ? 0 : Math.max(0, Math.ceil((until - at) / 86400000));
}
function hasPermanentFullAccess(u) {
  return isOwnerAccount(u) || ensureFullAccess(u);
}
function hasFullAccess(u) {
  return hasPermanentFullAccess(u) || vipPaidActive(u);
}
// Aviso de vencimento sem spam: um aviso quando faltam <=3 dias e
// um quando vence, por ciclo (chave = vencimento). Renovou, o
// vencimento muda e o ciclo novo avisa de novo na hora certa.
function vipExpiryNotice(u) {
  if (!u || hasPermanentFullAccess(u)) return;
  const until = vipPaidUntilOf(u);
  if (until === null) return;
  const left = vipDaysLeft(u);
  const stage = left <= 0 ? 'vencido' : (left <= 3 ? 'perto' : null);
  if (!stage) return;
  const key = `${u.vipPaidUntil}:${stage}`;
  if (u.vipNoticeKey === key) return;
  u.vipNoticeKey = key;
  if (!Array.isArray(u.pendingToasts)) u.pendingToasts = [];
  u.pendingToasts.push(stage === 'vencido'
    ? { vipExpired: true }
    : { vipExpiring: { daysLeft: left, until: u.vipPaidUntil } });
  saveDb();
}
// Carta VIP 👑 (wilton, 2026-12-10): quem tem liberação total —
// dono, Ana e os divulgadores/influenciadores que ele mandar
// liberar (Biel, Matheus killyr e os próximos da lista) — ganha a
// coroazinha VIP visível na conta, pra diferenciar dos demais e
// todo mundo saber que são os influenciadores do aplicativo, com
// acesso de graça a tudo que já tem e ao que for lançado. Quem só
// tem liberação parcial (Jó: só efeitos de foto) NÃO é VIP. A
// Susu/Sussu entrou na liberação total a pedido do wilton
// (2026-12-10), então ela também é VIP. O selo é público (vip no
// perfil público); a lista de quem tem carta VIP fica na Base,
// só do dono.
function isVipAccount(u) {
  return hasFullAccess(u);
}
// Origem da carta VIP pra Base do dono: dono (ele), protegido (Ana,
// nunca tira), manual (ele deu na Base) ou divulgador (apelido da
// lista). Só o dono vê isso; perfil público continua só vip sim/não.
function vipSourceOf(u) {
  if (!u) return null;
  if (isOwnerAccount(u)) return 'dono';
  if (fullAccessKeyOf(u) === 'ana') return 'protegido';
  if (u.ownerVip === true && u.ownerVipRevoked !== true) return 'manual';
  if (hasPermanentFullAccess(u)) return 'divulgador';
  if (vipPaidActive(u)) return 'assinante';
  return null;
}
function vipRemovableOf(u) {
  // Só o VIP permanente sai na Base; o assinante pago fica até o
  // vencimento dele (pagou, é dele).
  return !!u && hasPermanentFullAccess(u) && !isOwnerAccount(u) && fullAccessKeyOf(u) !== 'ana';
}
// Aviso pra pessoa abençoada/VIP (wilton, 2026-12-11): online recebe
// na hora pelo mesmo canal dos avisos de missão; offline fica
// guardado e aparece quando entrar. Sem dado pessoal de ninguém.
function notifyOwnerGift(u, notice) {
  if (!u || !notice) return;
  // O aviso NUNCA derruba a bênção/VIP já concedido: se montar o
  // payload falhar (conta antiga/malformada), guarda o aviso pra
  // entregar quando a pessoa entrar, em vez de responder erro.
  try {
    if (online.has(u.id)) {
      sendTo(u.id, { type: 'missions:update', ...notice, missions: missionsPayload(u) });
      return;
    }
  } catch (err) {
    console.error('[ChamaAí] Aviso do dono guardado (falha ao enviar na hora):', err.message);
  }
  if (!Array.isArray(u.pendingToasts)) u.pendingToasts = [];
  u.pendingToasts.push(notice);
}
function hasAllPhotoEffects(u) {
  return hasFullAccess(u) || ensurePhotoEffectsUnlocked(u);
}
function ownedPhotoEffectsOf(u) {
  if (!u) return [];
  const owned = Array.isArray(u.ownedPhotoEffects)
    ? u.ownedPhotoEffects.filter((id) => {
      const e = photoEffectById(id);
      return !!e && e.premium;
    }) : [];
  // Quem já tinha o Pacote Galáxia Premium completo (tema + borda
  // + barra + capa) ganha o efeito Galáxia Real novo junto
  // (leão, 2026-12-23) — compra nova grava direto na aprovação.
  const hasGalaxyPack = Array.isArray(u.ownedMusicThemes) && u.ownedMusicThemes.includes('galaxia-premium')
    && Array.isArray(u.ownedBorders) && u.ownedBorders.includes('galaxia')
    && Array.isArray(u.ownedNameBars) && u.ownedNameBars.includes('galaxia')
    && Array.isArray(u.ownedCovers) && u.ownedCovers.includes('capa-galaxia-premium');
  if (hasGalaxyPack) owned.push('premium-galaxia', 'premium-galaxia-real');
  return [...new Set(owned)];
}
function canUsePhotoEffect(user, effect) {
  if (!user || !effect) return false;
  if (effect.callLiveOnly) return false; // dragão: só videochamada e live, nunca foto
  // Pasta paga de rosto (2026-12-11): só wilton/Ana/VIPs ou pasta
  // comprada — a liberação antiga de efeitos (Jó) não cobre o novo.
  if (effect.faceFolder || effect.fullAccessOnly || effect.packOnly) {
    // packOnly (Galáxia Real): só pacote completo ou liberação
    // total — liberação antiga de efeitos (Jó) não cobre.
    return hasFullAccess(user) || ownedPhotoEffectsOf(user).includes(effect.id);
  }
  if (effect.vipOnlyOutsideSeason) {
    return hasFullAccess(user) || seasonalEffectOpen(effect);
  }
  if (hasAllPhotoEffects(user)) return true; // dono, Ana e Jó: tudo liberado, sempre
  if (effect.primavera && primaveraUnlocked(user)) return true; // Pacote Primavera por missão 🌸
  // Sazonal: gratis so na janela do evento (Natal no dia dele, Ano
  // Novo no dia dele, sem misturar); nivel/premium nao antecipa.
  if (effect.seasonal) return seasonalKitOpen(effect.seasonal);
  // Premium e por unidade comprada: nivel/missao NAO libera.
  if (effect.premium) return ownedPhotoEffectsOf(user).includes(effect.id);
  ensureOwnerLevel(user);
  return levelForPoints(user.points || 0).level >= (effect.minLevel || 1);
}

// Planos de fundo personalizáveis (pedido do wilton, 2026-12-10): hoje
// é tudo azul; a pessoa escolhe o fundo do app. Parte grátis e parte
// PREMIUM (monetização): temas ORIGINAIS inspirados em estilos (Brasil,
// futebol, ninja, dragão, máfia...), desenhados com CSS/gradientes
// nossos no cliente. NUNCA imagem, nome ou logo de obra com direitos
// autorais. Premium ainda não tem cobrança real: aparece com cadeado e
// preço de exemplo; a estrutura de compra futura é ownedBackgrounds
// (ids que a conta já comprou). Dono: tudo liberado (regra do dono).
const BACKGROUNDS = [
  { id: 'azul-classico', label: 'Verde-azulado oficial', premium: false },
  { id: 'verde-amarelo', label: 'Verde e amarelo', premium: false },
  { id: 'rosa', label: 'Rosa', premium: false },
  { id: 'preto', label: 'Preto', premium: false },
  { id: 'branco-gelo', label: 'Branco gelo', premium: false },
  { id: 'roxo', label: 'Roxo', premium: false },
  { id: 'vermelho', label: 'Vermelho', premium: false },
  { id: 'laranja-por-do-sol', label: 'Laranja pôr do sol', premium: false },
  { id: 'brasil', label: 'Brasil', premium: true, price: 'R$ 4,99' },
  { id: 'futebol', label: 'Futebol', premium: true, price: 'R$ 4,99' },
  { id: 'ninja', label: 'Ninja', premium: true, price: 'R$ 4,99' },
  { id: 'dragao', label: 'Dragão', premium: true, price: 'R$ 4,99' },
  { id: 'mafia', label: 'Máfia', premium: true, price: 'R$ 4,99' },
  { id: 'neon', label: 'Neon', premium: true, price: 'R$ 4,99' },
  { id: 'praia', label: 'Praia', premium: true, price: 'R$ 4,99' },
  { id: 'floresta', label: 'Floresta', premium: true, price: 'R$ 4,99' },
  { id: 'galaxia', label: 'Galáxia', premium: true, price: 'R$ 4,99' },
  { id: 'fogo', label: 'Fogo', premium: true, price: 'R$ 4,99' },
  { id: 'gelo', label: 'Gelo', premium: true, price: 'R$ 4,99' },
  { id: 'anime-rosa', label: 'Anime rosa', premium: true, price: 'R$ 4,99' },
  { id: 'grafite', label: 'Grafite', premium: true, price: 'R$ 4,99' },
  { id: 'luxo', label: 'Luxo preto e dourado', premium: true, price: 'R$ 9,99' },
  { id: 'carnaval', label: 'Carnaval', premium: true, price: 'R$ 4,99' },
  { id: 'ouro-lenda', label: 'Ouro Lenda', premium: true, price: 'R$ 9,99' },
  // Carro Premium Neon 🏎️ (wilton, 2026-12-12): carrão detalhado
  // brilhando de plano de fundo; no Pacote Carros Premium ele já
  // vem junto (comprou o pacote, ganhou o fundo).
  { id: 'carro-premium', label: 'Carro Premium Neon', premium: true, price: 'R$ 9,99' },
  // Halloween 🎃 (wilton, 2026-12-12): pôster aprovado entra igual
  // (trava de qualidade); vem na Pasta Halloween (borda+fundo+caveira).
  { id: 'halloween', label: 'Halloween', premium: true, price: 'R$ 9,99' },
  // Natal 🎄 (wilton, 2026-12-12): pôster aprovado entra igual
  // (trava de qualidade), varejo ou Pacote Natal; uso sazonal
  // 24-28 dez, wilton/Ana/VIPs sempre.
  { id: 'natal', label: 'Natal', premium: true, price: 'R$ 9,99', seasonal: 'natal' },
  // Ano Novo 🎆 (wilton, 2026-12-12): pôster aprovado entra igual
  // (trava de qualidade), varejo ou Pacote Ano Novo; uso sazonal
  // 31 dez-2 jan, wilton/Ana/VIPs sempre.
  { id: 'ano-novo', label: 'Ano Novo', premium: true, price: 'R$ 9,99', seasonal: 'ano-novo' },
  // Primavera 🌸🦋 (wilton, 2026-12-14): jardim aprovado igual,
  // SÓ por missão (Pacote Primavera) — não vende.
  { id: 'primavera', label: 'Primavera', premium: true, missionOnly: true },
  // Pacote Anime 🎌 (leão, 2026-12-23): avulso ou no pacote.
  { id: 'anime-noite-sakura', label: 'Anime Noite Sakura', premium: true, price: 'R$ 4,99', pack: '🎌 Pacote Anime' },
  { id: 'anime-toquio-neon', label: 'Anime Tóquio Neon', premium: true, price: 'R$ 4,99', pack: '🎌 Pacote Anime' },
  { id: 'anime-onda', label: 'Anime Onda Grande', premium: true, price: 'R$ 4,99', pack: '🎌 Pacote Anime' },
  { id: 'anime-templo', label: 'Anime Templo Entardecer', premium: true, price: 'R$ 4,99', pack: '🎌 Pacote Anime' },
  // Signos do zodíaco (premium, pedido do wilton 2026-12-10)
  { id: 'signo-aries', label: 'Áries', premium: true, price: 'R$ 4,99' },
  { id: 'signo-touro', label: 'Touro', premium: true, price: 'R$ 4,99' },
  { id: 'signo-gemeos', label: 'Gêmeos', premium: true, price: 'R$ 4,99' },
  { id: 'signo-cancer', label: 'Câncer', premium: true, price: 'R$ 4,99' },
  { id: 'signo-leao', label: 'Leão', premium: true, price: 'R$ 4,99' },
  { id: 'signo-virgem', label: 'Virgem', premium: true, price: 'R$ 4,99' },
  { id: 'signo-libra', label: 'Libra', premium: true, price: 'R$ 4,99' },
  { id: 'signo-escorpiao', label: 'Escorpião', premium: true, price: 'R$ 4,99' },
  { id: 'signo-sagitario', label: 'Sagitário', premium: true, price: 'R$ 4,99' },
  { id: 'signo-capricornio', label: 'Capricórnio', premium: true, price: 'R$ 4,99' },
  { id: 'signo-aquario', label: 'Aquário', premium: true, price: 'R$ 4,99' },
  { id: 'signo-peixes', label: 'Peixes', premium: true, price: 'R$ 4,99' },
];
const DEFAULT_BACKGROUND = 'azul-classico';
function backgroundById(id) {
  return typeof id === 'string' ? (BACKGROUNDS.find((b) => b.id === id) || null) : null;
}
// Fundos premium que a conta já tem (compra futura grava aqui).
// Banco antigo sem o campo, ou com lixo, vira lista vazia.
function ownedBackgroundsOf(u) {
  if (!u || !Array.isArray(u.ownedBackgrounds)) return [];
  return u.ownedBackgrounds.filter((id) => {
    const bg = backgroundById(id);
    return !!bg && bg.premium;
  });
}
function canUseBackground(u, bg) {
  if (!u || !bg) return false;
  if (!bg.premium) return true; // grátis para todos
  if (hasFullAccess(u)) return true; // dono, Ana e VIPs: tudo liberado
  if (!seasonalItemOpen(u, bg)) return false; // sazonal fora da janela
  if (bg.missionOnly) return primaveraUnlocked(u);
  return ownedBackgroundsOf(u).includes(bg.id);
}
// Fundo em uso: o guardado, se válido e liberado; senão o clássico.
// Banco antigo sem o campo abre normal no azul de sempre.
function backgroundOf(u) {
  const bg = u ? backgroundById(u.background) : null;
  return (bg && canUseBackground(u, bg)) ? bg.id : DEFAULT_BACKGROUND;
}
// Fundinhos do app NA CAPA são TROCA por chamas 🔥 (wilton,
// 2026-12-10): não é só marco — a pessoa ganha fogos e TROCA pelo
// item básico (gasta do saldo trocável, a capa fica dela pra
// sempre). Tabela de preços por efeito/valor abaixo (10/25/50/100).
// A foto própria na capa é livre pra todos; o fundo do app (tela
// inteira) continua grátis/premium como já era. Dono/Ana: tudo
// liberado sem gastar.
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
// é TROCA por chamas 🔥 (como os fundinhos); capa REALISTA/premium
// libera por NÍVEL — chegou no nível, ganhou, escolhe (Nv2..Nv6). Arte
// original nossa em CSS/SVG no cliente (carro, paisagem, cidade,
// praia, montanha, galáxia, Brasil, fogo, ouro, dragão, ninja),
// nunca imagem/nome/logo de obra com direitos autorais. Foto própria
// continua livre; dono/Ana: todas liberadas.
const COVER_ART = [
  // 🎨 Desenho/anime — troca por chamas 🔥 (preço na tabela)
  { id: 'capa-anime-cidade', label: 'Anime cidade', category: 'desenho', flames: 25 },
  { id: 'capa-anime-sakura', label: 'Anime sakura', category: 'desenho', flames: 25 },
  { id: 'capa-desenho-carro', label: 'Carro desenho', category: 'desenho', flames: 50 },
  { id: 'capa-desenho-brasil', label: 'Brasil desenho', category: 'desenho', flames: 50 },
  { id: 'capa-desenho-fogo', label: 'Fogo desenho', category: 'desenho', flames: 50 },
  { id: 'capa-desenho-galaxia', label: 'Galáxia desenho', category: 'desenho', flames: 50 },
  { id: 'capa-desenho-dragao', label: 'Dragão desenho', category: 'desenho', flames: 100 },
  { id: 'capa-desenho-ninja', label: 'Ninja desenho', category: 'desenho', flames: 100 },
  // 📸 Realistas — prêmio por nível 🎯
  { id: 'capa-real-praia', label: 'Praia realista', category: 'realista', minLevel: 2 },
  { id: 'capa-real-paisagem', label: 'Paisagem realista', category: 'realista', minLevel: 2 },
  { id: 'capa-real-montanha', label: 'Montanha realista', category: 'realista', minLevel: 3 },
  { id: 'capa-real-cidade', label: 'Cidade realista', category: 'realista', minLevel: 3 },
  { id: 'capa-real-carro', label: 'Carro realista', category: 'realista', minLevel: 4 },
  { id: 'capa-real-brasil', label: 'Brasil realista', category: 'realista', minLevel: 4 },
  { id: 'capa-real-galaxia', label: 'Galáxia realista', category: 'realista', minLevel: 5 },
  { id: 'capa-real-fogo', label: 'Fogo realista', category: 'realista', minLevel: 5 },
  { id: 'capa-real-ouro', label: 'Ouro realista', category: 'realista', minLevel: 6 },
  { id: 'capa-real-dragao', label: 'Dragão realista', category: 'realista', minLevel: 6 },
  { id: 'capa-real-ninja', label: 'Ninja realista', category: 'realista', minLevel: 6 },
  { id: 'capa-galaxia-premium', label: '🌌 Galáxia Premium', category: 'premium', premium: true, price: 'R$ 9,99', packOnly: true },
  // Pacote Anime 🎌 (leão, 2026-12-23): avulsa ou no pacote.
  { id: 'capa-anime-toquio', label: 'Anime Rua de Tóquio', category: 'premium', premium: true, price: 'R$ 4,99', pack: '🎌 Pacote Anime' },
  { id: 'capa-anime-fuji', label: 'Anime Monte Fuji', category: 'premium', premium: true, price: 'R$ 4,99', pack: '🎌 Pacote Anime' },
  { id: 'capa-anime-templo', label: 'Anime Templo Sakura', category: 'premium', premium: true, price: 'R$ 4,99', pack: '🎌 Pacote Anime' },
  { id: 'capa-anime-onda', label: 'Anime Onda Grande', category: 'premium', premium: true, price: 'R$ 4,99', pack: '🎌 Pacote Anime' },
];
function coverArtById(id) {
  return typeof id === 'string' ? (COVER_ART.find((c) => c.id === id) || null) : null;
}
// Capa em uso pode ser fundinho do app OU arte de capa (desenho/realista).
function coverById(id) {
  return backgroundById(id) || coverArtById(id);
}
function coverBackgroundFlames(bg) {
  if (bg && typeof bg.flames === 'number') return bg.flames;
  return (bg && COVER_BACKGROUND_FLAMES[bg.id]) || 100;
}
// Saldo de chamas TROCÁVEIS 🔁 (wilton, 2026-12-10): ganhar chama
// credita; trocar por capa básica debita e o item fica da pessoa.
// O contador do perfil continua sendo o TOTAL recebido; o saldo de
// troca é separado e privado (só no próprio perfil).
function flamesSpentOf(u) {
  const n = u ? u.flamesSpent : 0;
  return (typeof n === 'number' && Number.isFinite(n) && n > 0) ? Math.floor(n) : 0;
}
function flameBalanceOf(u) {
  if (!u) return 0;
  return Math.max(0, flamesReceivedCount(u.id) + missionRewardFlamesOf(u) - flamesSpentOf(u));
}
// Capas básicas que a conta já trocou (ficam dela pra sempre).
// Banco antigo sem o campo, ou com lixo, vira lista vazia.
function ownedCoversOf(u) {
  if (!u || !Array.isArray(u.ownedCovers)) return [];
  return [...new Set(u.ownedCovers.filter((id) => {
    const bg = coverById(id);
    return !!bg && !bg.minLevel;
  }))];
}
// Quem já estava USANDO uma capa básica do tempo do marco não perde
// a capa na virada pra troca: ela entra como já trocada (sem debitar).
function ensureOwnedCoverInUse(u) {
  if (!u || hasFullAccess(u)) return;
  const bg = coverById(u.coverBackground);
  if (!bg || bg.minLevel || bg.premium) return; // premium só comprando 🎌
  if (!Array.isArray(u.ownedCovers)) u.ownedCovers = [];
  if (!u.ownedCovers.includes(bg.id)) u.ownedCovers.push(bg.id);
}
function canUseCoverBackground(u, bg) {
  if (!u || !bg) return false;
  if (hasFullAccess(u)) return true; // dono, Ana e VIPs: tudo liberado, sem gastar
  if (!seasonalItemOpen(u, bg)) return false; // capa sazonal fora da janela
  if (bg.missionOnly) return primaveraUnlocked(u); // fundo Primavera também capa, só missão 🌸
  // Realista: prêmio por nível — chegou no nível, ganhou, escolhe.
  if (bg.minLevel) {
    ensureOwnerLevel(u);
    return levelForPoints(u.points).level >= bg.minLevel;
  }
  // Basiquinha/desenho: só depois de TROCAR chamas por ela 🔁.
  ensureOwnedCoverInUse(u);
  return ownedCoversOf(u).includes(bg.id);
}

// Temas do player de música (wilton, 2026-12-10): adorou os 5 designs;
// o primeiro (vinil girando) é a BASE grátis pra todos, os outros 4 são
// VENDA premium. Desde 2026-12-13 os 5 são as imagens detalhadas
// aprovadas pelo wilton, iguais (trava de qualidade). Premium sem
// compra: 403; compra grava em ownedMusicThemes. wilton, Ana e
// VIPs (liberação total): todos liberados, trocam livre.
const MUSIC_THEMES = [
  { id: 'vinil', label: 'Vinil girando detalhado', premium: false },
  { id: 'ondas-neon', label: 'Ondas neon detalhado', premium: true, price: 'R$ 4,99' },
  { id: 'fita-cassete', label: 'Fita cassete retrô detalhada', premium: true, price: 'R$ 4,99' },
  { id: 'palco-show', label: 'Palco de show detalhado', premium: true, price: 'R$ 4,99' },
  { id: 'equalizador-fogo', label: 'Equalizador de fogo detalhado', premium: true, price: 'R$ 4,99' },
  { id: 'galaxia-premium', label: 'Galáxia edição premium', premium: true, price: 'R$ 7,99', packOnly: true },
  { id: 'dragao-missao', label: 'Dragão exclusivo', mission: true, stat: 'calls', goal: 15, missionText: 'Fazer 15 chamadas de vídeo' },
  { id: 'brasil-missao', label: 'Brasil exclusivo', mission: true, stat: 'friends', goal: 5, missionText: 'Adicionar 5 amigos novos' },
  { id: 'carro-neon-missao', label: 'Carro Neon exclusivo', mission: true, stat: 'photos', goal: 10, missionText: 'Postar 10 fotos' },
  // Primavera 🌸🦋 (wilton, 2026-12-14): tema de mídia do Pacote
  // Primavera, mesma missão das 15 fotos — não vende.
  { id: 'primavera-missao', label: 'Primavera exclusiva', mission: true, stat: 'photos', goal: 15, missionText: 'Postar 15 fotos', primavera: true },
];
const DEFAULT_MUSIC_THEME = 'vinil';
function musicThemeById(id) {
  return typeof id === 'string' ? (MUSIC_THEMES.find((t) => t.id === id) || null) : null;
}
// Temas premium que a conta já tem (compra futura grava aqui).
// Banco antigo sem o campo, ou com lixo, vira lista vazia.
function ownedMusicThemesOf(u) {
  if (!u || !Array.isArray(u.ownedMusicThemes)) return [];
  return [...new Set(u.ownedMusicThemes.filter((id) => {
    const theme = musicThemeById(id);
    return !!theme && (theme.premium || theme.mission);
  }))];
}
function musicThemeMissionProgress(u, theme) {
  const s = ensureAnimalStats(u);
  const raw = Array.isArray(s[theme.stat]) ? s[theme.stat].length : (s[theme.stat] || 0);
  return Math.min(raw, theme.goal);
}
function musicThemeMissionsPayload(u) {
  const icons = { 'dragao-missao': '🐉', 'brasil-missao': '🇧🇷', 'carro-neon-missao': '🏎️', 'primavera-missao': '🌸' };
  return MUSIC_THEMES.filter((t) => t.mission).map((t) => ({
    id: t.id, label: t.label, icon: icons[t.id] || '🎵', mission: t.missionText, goal: t.goal,
    progress: hasFullAccess(u) ? t.goal : musicThemeMissionProgress(u, t),
    unlocked: canUseMusicTheme(u, t),
  }));
}
function canUseMusicTheme(u, theme) {
  if (!u || !theme) return false;
  if (!theme.premium && !theme.mission) return true; // vinil: base grátis pra todos
  if (hasFullAccess(u)) return true; // wilton, Ana e VIPs: tudo liberado
  if (theme.primavera) return primaveraUnlocked(u);
  if (ownedMusicThemesOf(u).includes(theme.id)) return true;
  if (theme.mission) return musicThemeMissionProgress(u, theme) >= theme.goal;
  return false;
}
// Tema em uso: o guardado, se válido e liberado; senão o vinil de base.
function musicThemeOf(u) {
  const theme = u ? musicThemeById(u.musicTheme) : null;
  return (theme && canUseMusicTheme(u, theme)) ? theme.id : DEFAULT_MUSIC_THEME;
}

// Toques de chamada 🔔 (wilton, 2026-12-12): igual celular, vários
// sons pra escolher na aba Músicas — todos PRÓPRIOS, gerados via
// WebAudio no cliente (nenhum arquivo/música de famoso). Três são
// grátis pra todo mundo; os outros são premium por unidade na Loja.
// wilton/Ana/VIPs: todos liberados, sempre (regra do dono). Quem
// recebe a chamada ouve o toque que escolheu, repetindo até 30s.
const RINGTONES = [
  { id: 'chamaai', label: 'ChamaAí — ou, ou, ou!', premium: false },
  { id: 'chama-viva', label: 'Chama viva', premium: false },
  { id: 'vinil', label: 'Vinil girando', premium: false },
  { id: 'neon', label: 'Ondas neon', premium: true, price: 'R$ 2,99' },
  { id: 'cassete', label: 'Fita cassete retrô', premium: true, price: 'R$ 2,99' },
  { id: 'palco', label: 'Palco de show', premium: true, price: 'R$ 2,99' },
  { id: 'equalizador', label: 'Equalizador de fogo', premium: true, price: 'R$ 2,99' },
  { id: 'corrida', label: 'Corrida neon', premium: true, price: 'R$ 2,99' },
];
const DEFAULT_RINGTONE = 'chamaai';
function ringtoneById(id) {
  return typeof id === 'string' ? (RINGTONES.find((t) => t.id === id) || null) : null;
}
function ownedRingtonesOf(u) {
  if (!u || !Array.isArray(u.ownedRingtones)) return [];
  return [...new Set(u.ownedRingtones.filter((id) => {
    const tone = ringtoneById(id);
    return !!tone && tone.premium;
  }))];
}
function canUseRingtone(u, tone) {
  if (!u || !tone) return false;
  if (!tone.premium) return true; // os três de base: grátis pra todos
  if (hasFullAccess(u)) return true; // wilton, Ana e VIPs: liberado
  return ownedRingtonesOf(u).includes(tone.id);
}
// Toque em uso: o guardado, se válido e liberado; senão o ChamaAí
// de base (ex.: bênção tirada na Base volta pro toque grátis).
function ringtoneOf(u) {
  const tone = u ? ringtoneById(u.ringtone) : null;
  return (tone && canUseRingtone(u, tone)) ? tone.id : DEFAULT_RINGTONE;
}

// Molduras do cartão de perfil + barras de nome (wilton, 2026-12-10):
// a barra/cartão grande do perfil (foto, nome, frase, nível, botões)
// ganha moldura com efeito, e o apelido ganha barra personalizada
// atrás do nome. Correção do wilton: MOLDURA destrava POR
// SEGUIDORES (Fogo 10 ... Brasil 500; cada seguidor dá pontos de
// seguidor); BARRA DO NOME destrava por
// convites/divulgação. Loja premium é opção pras duas. Arte original
// em CSS no cliente, sem custo. Dono e Ana: tudo liberado.
const CARD_FRAMES = [
  { id: 'padrao', label: 'Padrão', premium: false, followers: 0 },
  { id: 'fogo', label: 'Fogo', premium: true, price: 'R$ 4,99', followers: 10 },
  { id: 'gelo', label: 'Gelo', premium: true, price: 'R$ 4,99', followers: 25 },
  { id: 'raio', label: 'Raio roxo', premium: true, price: 'R$ 4,99', followers: 50 },
  { id: 'ouro', label: 'Ouro luxo', premium: true, price: 'R$ 4,99', followers: 100 },
  { id: 'diamante', label: 'Diamante azul', premium: true, price: 'R$ 4,99', followers: 250 },
  { id: 'brasil', label: 'Verde e amarelo Brasil', premium: true, price: 'R$ 4,99', followers: 500 },
];
const NAME_BARS = [
  { id: 'padrao', label: 'Padrão', premium: false, invites: 0 },
  { id: 'fogo', label: 'Fogo', premium: true, price: 'R$ 4,99', invites: 3 },
  { id: 'gelo', label: 'Gelo', premium: true, price: 'R$ 4,99', invites: 5 },
  { id: 'raio', label: 'Raio roxo', premium: true, price: 'R$ 4,99', invites: 10 },
  { id: 'ouro', label: 'Ouro luxo', premium: true, price: 'R$ 4,99', invites: 15 },
  { id: 'diamante', label: 'Diamante azul', premium: true, price: 'R$ 4,99', invites: 20 },
  { id: 'brasil', label: 'Verde e amarelo Brasil', premium: true, price: 'R$ 4,99', invites: 30 },
  // Halloween 🎃 (wilton, 2026-12-12): barra da imagem aprovada
  // (igual, trava de qualidade), varejo na Loja ou dentro da Pasta
  // Halloween — NÃO destrava por convites (shopOnly). Dono/Ana/VIPs:
  // liberada (regra do dono).
  { id: 'halloween', label: '🎃 Halloween', premium: true, price: 'R$ 4,99', invites: 0, shopOnly: true },
  // Natal 🎄 (wilton, 2026-12-12): barra da imagem aprovada igual,
  // varejo ou Pacote Natal, sem convites; uso sazonal 24-28 dez,
  // wilton/Ana/VIPs sempre.
  { id: 'natal', label: '🎄 Natal', premium: true, price: 'R$ 4,99', invites: 0, shopOnly: true, seasonal: 'natal' },
  // Ano Novo 🎆 (wilton, 2026-12-12): barra da imagem aprovada igual,
  // varejo ou Pacote Ano Novo, sem convites; uso sazonal 31 dez-2 jan,
  // wilton/Ana/VIPs sempre.
  { id: 'ano-novo', label: '🎆 Ano Novo', premium: true, price: 'R$ 4,99', invites: 0, shopOnly: true, seasonal: 'ano-novo' },
  { id: 'galaxia', label: '🌌 Galáxia Premium', premium: true, price: 'R$ 4,99', invites: 0, shopOnly: true, packOnly: true },
  // Primavera 🌸🦋: imagem aprovada igual, SÓ por missão (não vende).
  { id: 'primavera', label: '🌸 Primavera', icon: '🌸', premium: true, invites: 0, shopOnly: true, missionOnly: true },
  // Pacote Anime 🎌 (leão, 2026-12-23): avulsa ou no pacote.
  { id: 'anime-sakura', label: '🌸 Anime Sakura', premium: true, price: 'R$ 4,99', invites: 0, shopOnly: true, pack: '🎌 Pacote Anime' },
  { id: 'anime-neon', label: '🏮 Anime Neon Tóquio', premium: true, price: 'R$ 4,99', invites: 0, shopOnly: true, pack: '🎌 Pacote Anime' },
  { id: 'anime-samurai', label: '⚔️ Anime Samurai', premium: true, price: 'R$ 4,99', invites: 0, shopOnly: true, pack: '🎌 Pacote Anime' },
  { id: 'anime-fuji', label: '🗻 Anime Monte Fuji', premium: true, price: 'R$ 4,99', invites: 0, shopOnly: true, pack: '🎌 Pacote Anime' },
];
const DEFAULT_CARD_FRAME = 'padrao';
const DEFAULT_NAME_BAR = 'padrao';
function cardFrameById(id) {
  return typeof id === 'string' ? (CARD_FRAMES.find((f) => f.id === id) || null) : null;
}
function nameBarById(id) {
  return typeof id === 'string' ? (NAME_BARS.find((f) => f.id === id) || null) : null;
}
function ownedCardFramesOf(u) {
  if (!u || !Array.isArray(u.ownedCardFrames)) return [];
  return [...new Set(u.ownedCardFrames.filter((id) => {
    const f = cardFrameById(id); return !!f && f.premium;
  }))];
}
function ownedNameBarsOf(u) {
  if (!u || !Array.isArray(u.ownedNameBars)) return [];
  return [...new Set(u.ownedNameBars.filter((id) => {
    const f = nameBarById(id); return !!f && f.premium;
  }))];
}
// Moldura libera POR SEGUIDORES, por compra futura ou dono/Ana.
function canUseCardFrame(u, frame) {
  if (!u || !frame) return false;
  if (!frame.premium) return true; // padrão grátis pra todos
  if (hasFullAccess(u)) return true;
  if (ownedCardFramesOf(u).includes(frame.id)) return true;
  return followersCountOf(u.id) >= (frame.followers || 0);
}
// Barra do nome libera por convites (divulgação), compra ou dono/Ana.
function canUseNameBar(u, bar) {
  if (!u || !bar) return false;
  if (!bar.premium) return true;
  if (hasFullAccess(u)) return true;
  if (!seasonalItemOpen(u, bar)) return false; // sazonal fora da janela
  if (ownedNameBarsOf(u).includes(bar.id)) return true;
  if (bar.missionOnly) return primaveraUnlocked(u);
  if (bar.shopOnly) return false; // só Loja/pacote (Halloween 🎃/Natal 🎄/Ano Novo 🎆)
  return invitedCountOf(u.id) >= (bar.invites || 0);
}
function cardFrameOf(u) {
  const f = u ? cardFrameById(u.cardFrame) : null;
  return (f && canUseCardFrame(u, f)) ? f.id : DEFAULT_CARD_FRAME;
}
function nameBarOf(u) {
  const f = u ? nameBarById(u.nameBar) : null;
  return (f && canUseNameBar(u, f)) ? f.id : DEFAULT_NAME_BAR;
}
function unlockedCardFrames(u) {
  return CARD_FRAMES.filter((f) => f.premium && canUseCardFrame(u, f)).map((f) => f.id);
}
function unlockedNameBars(u) {
  return NAME_BARS.filter((f) => f.premium && canUseNameBar(u, f)).map((f) => f.id);
}

// Bordas Premium 🏎️👑 (wilton, 2026-12-12): borda de foto paga,
// desenhada em CSS no cliente. A do carro de corrida frenético vem
// no Pacote Carros Premium (wink + fundo + borda) e também vende
// avulsa na Loja. Dono/Ana/VIPs: liberada (regra do dono). Uma
// borda em uso por vez: escolher a Premium desliga estado/influencer
// e escolher outra desliga a Premium.
const PREMIUM_BORDERS = [
  { id: 'carro-premium', label: '🏎️ Carro Premium Neon', icon: '🏎️', price: 'R$ 4,99' },
  // Halloween 🎃 (wilton, 2026-12-12): imagem aprovada igual, na
  // Pasta Halloween ou avulsa. Dono/Ana/VIPs: liberada.
  { id: 'halloween', label: '🎃 Halloween', icon: '🎃', price: 'R$ 4,99' },
  // Natal 🎄 (wilton, 2026-12-12): imagem aprovada igual, varejo ou
  // Pacote Natal; uso sazonal 24-28 dez, wilton/Ana/VIPs sempre.
  { id: 'natal', label: '🎄 Natal', icon: '🎄', price: 'R$ 4,99', seasonal: 'natal' },
  // Ano Novo 🎆 (wilton, 2026-12-12): imagem aprovada igual, varejo ou
  // Pacote Ano Novo; uso sazonal 31 dez-2 jan, wilton/Ana/VIPs sempre.
  { id: 'ano-novo', label: '🎆 Ano Novo', icon: '🎆', price: 'R$ 4,99', seasonal: 'ano-novo' },
  { id: 'galaxia', label: '🌌 Galáxia Premium', icon: '🌌', price: 'R$ 4,99', packOnly: true },
  // Primavera 🌸🦋: imagem aprovada igual, SÓ por missão (não vende).
  { id: 'primavera', label: '🌸 Primavera', icon: '🌸', missionOnly: true },
  // Pacote Anime 🎌 (leão, 2026-12-23): avulsa ou no pacote.
  { id: 'anime-sakura', label: '🎌 Anime Sakura', icon: '🌸', price: 'R$ 4,99', pack: '🎌 Pacote Anime' },
  { id: 'anime-neon-toquio', label: '🎌 Anime Neon Tóquio', icon: '🏮', price: 'R$ 4,99', pack: '🎌 Pacote Anime' },
  { id: 'anime-samurai', label: '🎌 Anime Samurai', icon: '⚔️', price: 'R$ 4,99', pack: '🎌 Pacote Anime' },
  { id: 'anime-fuji', label: '🎌 Anime Monte Fuji', icon: '🗻', price: 'R$ 4,99', pack: '🎌 Pacote Anime' },
];
function premiumBorderById(id) {
  return typeof id === 'string' ? (PREMIUM_BORDERS.find((b) => b.id === id) || null) : null;
}
function ownedBordersOf(u) {
  if (!u || !Array.isArray(u.ownedBorders)) return [];
  return [...new Set(u.ownedBorders.filter((id) => premiumBorderById(id)))];
}
function canUsePremiumBorder(u, border) {
  if (!u || !border) return false;
  if (hasFullAccess(u)) return true;
  if (!seasonalItemOpen(u, border)) return false; // sazonal fora da janela
  if (border.missionOnly) return primaveraUnlocked(u);
  return ownedBordersOf(u).includes(border.id);
}
function chosenPremiumBorderOf(u) {
  const b = u ? premiumBorderById(u.chosenPremiumBorder) : null;
  return (b && canUsePremiumBorder(u, b)) ? b.id : null;
}
function premiumBorderOf(u) {
  return chosenPremiumBorderOf(u);
}

// ---------- Loja 🛒: carrinho, desejos, pacotes e Pix manual ----------
// Novo design aprovado pelo wilton (2026-12-10): carrinho e lista de
// desejos por conta, ofertas/pacotes e compra MANUAL por Pix — a
// pessoa finaliza, gera o pedido, paga no Pix do dono (PicPay, conta
// normal, sem MEI/automático por decisão dele), envia o recibo aqui,
// o dono confere, aprova/recusa e só então os itens liberam na conta.
// A chave Pix NÃO fica no código nem aparece pra ninguém até o dono
// cadastrar (POST /api/owner/shop/pix, só ele) — e mesmo cadastrada,
// só quem fez o pedido vê a chave, no pedido dele.
const SHOP_KIT_LABELS = {
  japao: '🇯🇵 Japão', tailandia: '🇹🇭 Tailândia', vietna: '🇻🇳 Vietnã',
  filipinas: '🇵🇭 Filipinas', coreia: '🇰🇷 Coreia', china: '🇨🇳 China',
  indonesia: '🇮🇩 Indonésia', brasil: '🇧🇷 Brasil', mexico: '🇲🇽 México',
  eua: '🇺🇸 EUA', mongolia: '🇲🇳 Mongólia', chile: '🇨🇱 Chile',
  'brasil-menino': '🇧🇷 Brasil 🧢', 'japao-menino': '🇯🇵 Japão 🧢',
  'tailandia-menino': '🇹🇭 Tailândia 🧢', 'vietna-menino': '🇻🇳 Vietnã 🧢',
  'coreia-menino': '🇰🇷 Coreia 🧢', 'china-menino': '🇨🇳 China 🧢',
  israel: '🇮🇱 Israel', 'israel-menino': '🇮🇱 Israel 🧢',
  herois: '🦸 Heróis', carros: '🏎️ Carros Neon', anime: '🎌 Anime',
};
// Preço por pasta: comum R$ 4,99; carros é a pasta média (R$ 7,99).
const SHOP_KIT_PRICES = { carros: 'R$ 7,99' };
// Pacotes/ofertas: juntam itens que já existem na Loja por menos que
// a soma (desconto de verdade, calculado da soma — nada de -70% fake).
const SHOP_PACKS = [
  { id: 'brasil-frenetico', label: '🇧🇷 Pack Brasil Frenético', icon: '🇧🇷',
    priceCents: 999,
    items: ['figurinhas:brasil', 'figurinhas:brasil-menino', 'fundo:brasil'] },
  { id: 'herois-premium', label: '🦸 Pack Heróis Premium', icon: '🦸',
    priceCents: 999,
    items: ['figurinhas:herois', 'premium:megafone-ouro', 'efeito:premium-fogo-realista'] },
  { id: 'perfil-lenda', label: '👑 Pack Perfil Lenda', icon: '👑',
    priceCents: 1499,
    items: ['fundo:luxo', 'moldura:ouro', 'barra-nome:ouro'] },
  // Pacote Carros Premium 🏎️👑 (wilton, 2026-12-12): comprou o
  // pacote da edição do carro, ganhou o plano de fundo junto — e a
  // borda do carro também (aprovada no mesmo dia): winks grandões
  // em tela cheia + fundo Carro Premium Neon + borda frenética.
  { id: 'carros-premium', label: '🏎️ Pacote Carros Premium', icon: '🏎️',
    priceCents: 1499,
    items: ['wink:carros-premium', 'fundo:carro-premium', 'borda:carro-premium'] },
  // Pastas pagas de rosto 👼🎃 (wilton, 2026-12-11): os efeitos NÃO
  // vendem soltos (faceFolder fora do catálogo avulso); a pasta
  // libera todos de uma vez, preço maior que pasta comum.
  { id: 'anjo-angelical', label: '👼 Pasta Anjo Angelical', icon: '👼',
    priceCents: 1499,
    items: ['efeito:rosto-anjo', 'efeito:rosto-anjo-dourado', 'efeito:rosto-anjo-celeste'] },
  // Pasta Máscaras 🎭 (leão, 2026-12-26): 6 máscaras, cada uma
  // também avulsa R$ 4,99 (retail); pasta completa R$ 14,99.
  // Quem já tinha a Máscara Premium mantém ela; a pasta libera
  // todas. leão/Ana/VIPs liberados, Jó não entra.
  { id: 'mascaras', label: '🎭 Pasta Máscaras', icon: '🎭',
    priceCents: 1499,
    items: ['efeito:premium-mascara', 'efeito:mascara-veneziana',
      'efeito:mascara-caveira-mexicana', 'efeito:mascara-raposa',
      'efeito:mascara-neon', 'efeito:mascara-leao-dourado'] },
  // Pasta Halloween 🎃👑 (wilton, 2026-12-12): a pasta ganhou a
  // borda, o fundo e a barra do nome das imagens aprovadas (iguais,
  // trava de qualidade) junto do efeito caveira que já tinha. Cada
  // item também vende no varejo; o pacote sai mais barato que a soma.
  { id: 'halloween-rosto', label: '🎃 Pasta Halloween', icon: '🎃',
    priceCents: 1499,
    items: ['borda:halloween', 'fundo:halloween', 'barra-nome:halloween', 'efeito:rosto-caveira'] },
  // Pacote Natal 🎄👑 (wilton, 2026-12-12): borda + fundo + barra do
  // nome das imagens aprovadas (iguais, trava de qualidade). Cada
  // item também vende no varejo; uso sazonal 24-28 dez pra quem
  // comprou, wilton/Ana/VIPs sempre.
  { id: 'natal', label: '🎄 Pacote Natal', icon: '🎄',
    priceCents: 1499,
    items: ['borda:natal', 'fundo:natal', 'barra-nome:natal'] },
  // Pacote Ano Novo 🎆👑 (wilton, 2026-12-12): borda + fundo + barra
  // do nome das imagens aprovadas (iguais, trava de qualidade). Cada
  // item também vende no varejo; uso sazonal 31 dez-2 jan pra quem
  // comprou, wilton/Ana/VIPs sempre.
  { id: 'ano-novo', label: '🎆 Pacote Ano Novo', icon: '🎆',
    priceCents: 1499,
    items: ['borda:ano-novo', 'fundo:ano-novo', 'barra-nome:ano-novo'] },
  // Pacote Anime 🎌 (leão, 2026-12-23): 4 bordas + 4 capas +
  // 4 fundos + 4 barras + pasta com 36 figurinhas. Cada item
  // avulso R$ 4,99; pacote completo R$ 14,99 (regra dele: pacote
  // mais barato que a soma). O efeito Anime da live/chamada/foto
  // NÃO entra como item pago: continua como já era (grátis no
  // grupo desenho da live/chamada, nível 5 na foto) — ninguém
  // perde o que já usa.
  { id: 'anime', label: '🎌 Pacote Anime', icon: '🎌',
    priceCents: 1499,
    items: ['borda:anime-sakura', 'borda:anime-neon-toquio', 'borda:anime-samurai', 'borda:anime-fuji',
      'capa:capa-anime-toquio', 'capa:capa-anime-fuji', 'capa:capa-anime-templo', 'capa:capa-anime-onda',
      'fundo:anime-noite-sakura', 'fundo:anime-toquio-neon', 'fundo:anime-onda', 'fundo:anime-templo',
      'barra-nome:anime-sakura', 'barra-nome:anime-neon', 'barra-nome:anime-samurai', 'barra-nome:anime-fuji',
      'figurinhas:anime'] },
  // Galáxia Premium (wilton, 2026-12-13): SÓ pacote completo —
  // tema + borda + barra + capa NÃO vendem no varejo (packOnly).
  { id: 'galaxia-premium', label: '🌌 Pacote Galáxia Premium', icon: '🌌',
    priceCents: 1999, packOnly: true,
    items: ['tema-musica:galaxia-premium', 'borda:galaxia', 'barra-nome:galaxia', 'capa:capa-galaxia-premium', 'efeito:premium-galaxia', 'efeito:premium-galaxia-real'] },
];
function priceToCents(price) {
  const m = String(price || '').replace(/\./g, '').match(/(\d+),(\d{2})/);
  return m ? Number(m[1]) * 100 + Number(m[2]) : 0;
}
function formatBRL(cents) {
  const v = Math.max(0, Math.round(Number(cents) || 0));
  return `R$ ${Math.floor(v / 100)},${String(v % 100).padStart(2, '0')}`;
}
// Item que só vem dentro de pacote (packOnly, ex.: Galáxia Premium):
// fora do catálogo avulso, mas o pacote precisa montar rótulo,
// conferir posse e liberar o item na aprovação/ bênção.
function shopPackPartOf(key) {
  const [kind, id] = String(key || '').split(/:(.+)/);
  const defs = {
    'tema-musica': MUSIC_THEMES, 'barra-nome': NAME_BARS,
    borda: PREMIUM_BORDERS, capa: COVER_ART,
  };
  const prefixes = {
    'tema-musica': 'Tema de música', 'barra-nome': 'Barra de nome',
    borda: 'Borda', capa: 'Capa',
  };
  const def = (defs[kind] || []).find((x) => x.id === id);
  if (def && def.packOnly) {
    return { key, kind, id, label: `${prefixes[kind]} ${def.label}`, priceCents: 0, packOnly: true };
  }
  if (kind === 'efeito') {
    const e = photoEffectById(id);
    if (e && e.faceFolder) {
      return { key, kind, id, label: `Efeito ${e.label}`, priceCents: priceToCents(e.price), packOnly: true };
    }
    if (e && e.packOnly) {
      return { key, kind, id, label: `Efeito ${e.label}`, priceCents: 0, packOnly: true };
    }
  }
  return null;
}
// Catálogo vendável único: chave "tipo:id" igual à que o cliente já
// usava no botão Comprar. Preço/label sempre do servidor — o cliente
// nunca manda preço, total é somado aqui.
function shopCatalog() {
  const map = new Map();
  const add = (kind, itemId, label, priceCents, extra = {}) => {
    if (!itemId || !(priceCents > 0)) return;
    const key = `${kind}:${itemId}`;
    map.set(key, { key, kind, id: itemId, label, priceCents, price: formatBRL(priceCents), ...extra });
  };
  for (const kitId of PAID_STICKER_KITS) {
    add('figurinhas', kitId, `Pasta ${SHOP_KIT_LABELS[kitId] || kitId}`, priceToCents(SHOP_KIT_PRICES[kitId] || 'R$ 4,99'));
  }
  for (const signoId of SIGNO_IDS) {
    const s = STICKERS.find((x) => x.signo === signoId);
    add('signo', signoId, `Signo ${s ? s.label : signoId}`, priceToCents(SIGNO_PRICE));
  }
  for (const bg of BACKGROUNDS) if (bg.premium && !bg.missionOnly) add('fundo', bg.id, `Fundo ${bg.label}`, priceToCents(bg.price));
  for (const t of MUSIC_THEMES) if (t.premium && !t.packOnly) add('tema-musica', t.id, `Tema de música ${t.label}`, priceToCents(t.price));
  for (const t of RINGTONES) if (t.premium) add('toque', t.id, `Toque de chamada ${t.label}`, priceToCents(t.price));
  for (const f of CARD_FRAMES) if (f.premium) add('moldura', f.id, `Moldura ${f.label}`, priceToCents(f.price));
  for (const b of NAME_BARS) if (b.premium && !b.packOnly && !b.missionOnly) add('barra-nome', b.id, `Barra de nome ${b.label}`, priceToCents(b.price));
  for (const b of PREMIUM_BORDERS) if (!b.packOnly && !b.missionOnly) add('borda', b.id, `Borda ${b.label}`, priceToCents(b.price));
  for (const c of COVER_ART) if (c.premium && !c.packOnly) add('capa', c.id, `Capa ${c.label}`, priceToCents(c.price));
  for (const e of PREMIUM_EMOJIS) add('premium', e.id, `Emoji Premium ${e.label}`, priceToCents(e.price));
  for (const k of WINK_KITS) add('wink', k.id, `Pasta de winks ${k.label}`, priceToCents(k.price));
  // Efeito de pasta de rosto não vende solto: só dentro da pasta
  // — exceto pasta com varejo (Máscaras, retail): avulsa também.
  for (const e of PHOTO_EFFECTS) if (e.premium && (!e.faceFolder || e.retail) && !e.packOnly) add('efeito', e.id, `Efeito ${e.label}`, priceToCents(e.price));
  // VIP mensal 👑 (leão, 2026-12-26): preço/prazo do servidor —
  // cliente nunca manda preço nem inventa VIP.
  add('vip', 'mensal', '👑 VIP ChamaAí — 30 dias liberando tudo', VIP_MONTHLY_PRICE_CENTS,
    { icon: '👑', vipDays: VIP_MONTHLY_DAYS });
  for (const pack of SHOP_PACKS) {
    // Item de pasta de rosto não está no catálogo avulso: monta a
    // parte pela referência do efeito pra soma/desconto da pasta.
    const parts = pack.items.map((k) => map.get(k) || shopPackPartOf(k)).filter(Boolean);
    if (parts.length !== pack.items.length) continue;
    // Pacote exclusivo (packOnly): sem preço separado nem desconto
    // fake — os itens não vendem avulsos, vale o preço do pacote.
    const sumCents = pack.packOnly
      ? pack.priceCents
      : parts.reduce((s, p) => s + p.priceCents, 0);
    add('pacote', pack.id, pack.label, pack.priceCents, {
      icon: pack.icon, items: pack.items.slice(),
      itemLabels: parts.map((p) => p.label),
      sumCents, sumPrice: formatBRL(sumCents),
      discountPercent: sumCents > pack.priceCents
        ? Math.round((1 - pack.priceCents / sumCents) * 100) : 0,
    });
  }
  return map;
}
function shopItemOf(key) {
  return typeof key === 'string' ? (shopCatalog().get(key) || null) : null;
}
// Já tem / já liberado (comprado, presente, por seguidor/convite ou
// liberação total)? Então não vende de novo pra essa conta.
function shopItemOwned(u, item) {
  if (!u || !item) return false;
  // VIP mensal: permanente já tem (não vende); assinante ativo PODE
  // comprar de novo pra renovar/somar prazo.
  if (item.kind === 'vip') return hasPermanentFullAccess(u);
  if (hasFullAccess(u)) return true; // dono/Ana/VIPs: tudo liberado
  switch (item.kind) {
    case 'figurinhas': return hasAllPremiumStickers(u) || ownedStickerKitsOf(u).includes(item.id);
    case 'signo': {
      if (hasAllPremiumStickers(u) || ownedSignosOf(u).includes(item.id)) return true;
      const mine = zodiacOf(u);
      return !!mine && mine.id === item.id; // presente do aniversário 🎂
    }
    case 'fundo': {
      const bg = backgroundById(item.id);
      // Sazonal comprado fora da época continua dela: não revende.
      return bg && bg.seasonal
        ? ownedBackgroundsOf(u).includes(item.id)
        : canUseBackground(u, bg);
    }
    case 'tema-musica': return canUseMusicTheme(u, musicThemeById(item.id));
    case 'toque': return canUseRingtone(u, ringtoneById(item.id));
    case 'moldura': return canUseCardFrame(u, cardFrameById(item.id));
    case 'barra-nome': {
      const bar = nameBarById(item.id);
      return bar && bar.seasonal
        ? ownedNameBarsOf(u).includes(item.id)
        : canUseNameBar(u, bar);
    }
    case 'capa': return canUseCoverBackground(u, coverArtById(item.id));
    case 'borda': {
      const border = premiumBorderById(item.id);
      return border && border.seasonal
        ? ownedBordersOf(u).includes(item.id)
        : canUsePremiumBorder(u, border);
    }
    case 'premium': return canUsePremiumEmoji(u, premiumEmojiById(item.id));
    case 'wink': return ownedWinksOf(u).includes(item.id);
    case 'efeito': {
      const e = photoEffectById(item.id);
      // Dragão (chamada/live): já tem = comprado ou liberação total.
      return e && e.callLiveOnly
        ? hasFullAccess(u) || ownedPhotoEffectsOf(u).includes(e.id)
        : canUsePhotoEffect(u, e);
    }
    case 'pacote': return (item.items || []).every((k) => {
      const part = shopItemOf(k) || shopPackPartOf(k);
      return part ? shopItemOwned(u, part) : false;
    });
    default: return false;
  }
}
function grantShopItem(u, item) {
  if (!u || !item) return;
  const push = (field, value) => {
    if (!Array.isArray(u[field])) u[field] = [];
    if (!u[field].includes(value)) u[field].push(value);
  };
  switch (item.kind) {
    case 'figurinhas': push('ownedStickerKits', item.id); break;
    case 'signo': push('ownedSignos', item.id); break;
    case 'fundo': push('ownedBackgrounds', item.id); break;
    case 'tema-musica': push('ownedMusicThemes', item.id); break;
    case 'toque': push('ownedRingtones', item.id); break;
    case 'moldura': push('ownedCardFrames', item.id); break;
    case 'barra-nome': push('ownedNameBars', item.id); break;
    case 'borda': push('ownedBorders', item.id); break;
    case 'capa': push('ownedCovers', item.id); break;
    case 'premium': push('ownedPremiumEmojis', item.id); break;
    case 'wink': push('ownedWinks', item.id); break;
    case 'efeito': push('ownedPhotoEffects', item.id); break;
    case 'vip': {
      // Renovar soma: parte do vencimento atual se ainda ativo.
      const base = Math.max(Date.now(), vipPaidUntilOf(u) || 0);
      u.vipPaidUntil = new Date(base + VIP_MONTHLY_DAYS * 86400000).toISOString();
      break;
    }
    case 'pacote':
      for (const k of item.items || []) {
        const part = shopItemOf(k) || shopPackPartOf(k);
        if (part) grantShopItem(u, part);
      }
      break;
    default: break;
  }
}
// Abençoar da Base do dono 🙏 (wilton, 2026-12-11): o dono escolhe
// a pessoa e libera figurinhas/efeitos/fundos/itens de graça, sem a
// pessoa pagar — prevenção/moral pra quem ele quiser. Reusa o
// catálogo da Loja (mesmas chaves tipo:id, pacotes inclusos) e soma
// as capas de desenho (troca por chamas), que não vendem na Loja.
// Item abençoado grava no "comprado" da conta E na lista
// ownerBlessedItems (wilton, 2026-12-12): se o divulgador não
// divulgar, o dono tira VIP + bênçãos na Base e a conta volta ao
// normal — item COMPRADO de verdade (pedido aprovado) continua.
const BLESS_KIND_LABELS = {
  figurinhas: '🎁 Pastas de figurinhas', signo: '✨ Signos (unidade)',
  fundo: '🎨 Planos de fundo', capa: '🖼️ Capas de desenho',
  efeito: '✨ Efeitos de foto', premium: '💎 Emojis Premium', wink: '💋 Winks pagos',
  moldura: '🖼️ Molduras do cartão', 'barra-nome': '🏷️ Barras do nome',
  borda: '🖼️ Bordas Premium',
  'tema-musica': '🎵 Temas de música', toque: '🔔 Toques de chamada', pacote: '📦 Pacotes',
};
function blessCatalog() {
  const items = [...shopCatalog().values()]
    .filter((item) => item.kind !== 'vip') // VIP de graça é o Dar VIP da Base
    .map((item) => ({
      key: item.key, kind: item.kind, label: item.label,
    }));
  for (const c of COVER_ART) {
    if (c.minLevel || c.packOnly) continue; // nível/pacote completo, não bênção avulsa
    items.push({ key: `capa:${c.id}`, kind: 'capa', label: `Capa ${c.label}` });
  }
  return items;
}
function blessItemOf(key) {
  if (typeof key !== 'string') return null;
  if (key.startsWith('capa:')) {
    const c = coverArtById(key.slice(5));
    if (c && !c.minLevel && !c.packOnly) return { key, kind: 'capa', id: c.id, label: `Capa ${c.label}` };
    return null;
  }
  const item = shopItemOf(key);
  if (!item || item.kind === 'vip') return null;
  return { key: item.key, kind: item.kind, id: item.id, label: item.label };
}
function grantBlessItem(u, item) {
  if (!u || !item) return;
  if (item.kind === 'capa') {
    if (!Array.isArray(u.ownedCovers)) u.ownedCovers = [];
    if (!u.ownedCovers.includes(item.id)) u.ownedCovers.push(item.id);
    return;
  }
  grantShopItem(u, shopItemOf(item.key));
}
// Tirar VIP/bênçãos 🧹 (wilton, 2026-12-12): "dei a moral, o cara
// não tá divulgando nada — quero tirar todas as bênçãos e botar ele
// como perfil normal". Bênção nova fica registrada em
// ownerBlessedItems; bênção antiga (antes do registro) é o item da
// Loja que está na conta sem pedido aprovado — comprado de verdade
// NÃO sai. Capa só sai se foi bênção registrada (capa também se
// troca por chamas) e o signo do aniversário fica.
const BLESS_FIELD_BY_KIND = {
  figurinhas: 'ownedStickerKits', signo: 'ownedSignos',
  fundo: 'ownedBackgrounds', 'tema-musica': 'ownedMusicThemes', toque: 'ownedRingtones',
  moldura: 'ownedCardFrames', 'barra-nome': 'ownedNameBars',
  borda: 'ownedBorders',
  premium: 'ownedPremiumEmojis', wink: 'ownedWinks',
  efeito: 'ownedPhotoEffects', capa: 'ownedCovers',
};
function blessKeyParts(key) {
  const item = blessItemOf(key);
  if (item && item.kind === 'pacote') {
    const shop = shopItemOf(key);
    return shop && Array.isArray(shop.items) ? shop.items.slice() : [key];
  }
  return [key];
}
function blessKeyInOwned(u, key) {
  const idx = typeof key === 'string' ? key.indexOf(':') : -1;
  if (idx < 1) return false;
  const field = BLESS_FIELD_BY_KIND[key.slice(0, idx)];
  if (!field || !Array.isArray(u[field])) return false;
  if (key.slice(0, idx) === 'signo' && Array.isArray(u.ownedStickerKits)
    && u.ownedStickerKits.includes('signos')) return true; // legado: pasta signos
  return u[field].includes(key.slice(idx + 1));
}
function recordBlessItems(u, items) {
  if (!Array.isArray(u.ownerBlessedItems)) u.ownerBlessedItems = [];
  for (const item of items) {
    for (const key of blessKeyParts(item.key)) {
      // Já tinha (comprado/abençoado antes): não registra de novo,
      // pra remoção nunca apagar compra anterior à bênção.
      if (!blessKeyInOwned(u, key) && !u.ownerBlessedItems.includes(key)) {
        u.ownerBlessedItems.push(key);
      }
    }
  }
}
function revokeBlessKey(u, key) {
  for (const part of blessKeyParts(key)) {
    const idx = part.indexOf(':');
    const field = BLESS_FIELD_BY_KIND[part.slice(0, idx)];
    if (field && Array.isArray(u[field])) {
      u[field] = u[field].filter((id) => id !== part.slice(idx + 1));
    }
  }
}
function purchasedShopKeysOf(u) {
  const keys = new Set();
  for (const order of shopOrdersOf(u.id)) {
    if (!order || order.status !== 'aprovado') continue;
    for (const line of Array.isArray(order.items) ? order.items : []) {
      if (line && typeof line.key === 'string') {
        for (const part of blessKeyParts(line.key)) keys.add(part);
      }
    }
  }
  return keys;
}
function ownedShopKeysOf(u) {
  const keys = [];
  for (const [kind, field] of Object.entries(BLESS_FIELD_BY_KIND)) {
    if (kind === 'capa' || !Array.isArray(u[field])) continue;
    for (const id of u[field]) {
      if (typeof id === 'string' && id) keys.push(`${kind}:${id}`);
    }
  }
  return [...new Set(keys)];
}
// Chaves que o "tirar tudo" remove: bênçãos registradas + item da
// Loja na conta sem compra aprovada (bênção antiga), menos o signo
// presente do aniversário.
function removableGiftKeysOf(u) {
  const recorded = (Array.isArray(u.ownerBlessedItems) ? u.ownerBlessedItems : [])
    .filter((k) => typeof k === 'string');
  const purchased = purchasedShopKeysOf(u);
  const mine = zodiacOf(u);
  const legacy = ownedShopKeysOf(u).filter((k) => !purchased.has(k)
    && !(mine && k === `signo:${mine.id}`));
  return [...new Set([...recorded, ...legacy])];
}
function giftKeyLabel(key) {
  const item = blessItemOf(key);
  if (item) return item.label;
  if (key.startsWith('efeito:')) {
    const e = photoEffectById(key.slice(7));
    if (e) return `Efeito ${e.label}`;
  }
  return key;
}
function restorePointsBeforeVip(u) {
  if (typeof u.pointsBeforeVip === 'number') {
    u.points = u.pointsBeforeVip;
    delete u.pointsBeforeVip;
  }
}
// Volta ao perfil normal: sem VIP, sem liberação total/parcial e
// sem bênçãos. Dono/Ana nunca chegam aqui (rota barra antes).
function resetOwnerGifts(u) {
  // VIP pago não sai no puxão de tapete: pagou, fica até vencer.
  const wasVip = hasPermanentFullAccess(u);
  const hadPartial = u.photoEffectsUnlocked === true
    || u.premiumStickersUnlocked === true;
  const removedKeys = removableGiftKeysOf(u);
  for (const key of removedKeys) revokeBlessKey(u, key);
  u.ownerBlessedItems = [];
  u.ownerVip = false;
  u.ownerVipRevoked = true;
  u.ownerUnlocksRevoked = true;
  u.fullAccessUnlocked = false;
  u.photoEffectsUnlocked = false;
  u.premiumStickersUnlocked = false;
  u.chosenInfluencerBorder = null;
  // Borda Premium abençoada que saiu não fica em uso; comprada fica.
  if (u.chosenPremiumBorder && !ownedBordersOf(u).includes(u.chosenPremiumBorder)) {
    u.chosenPremiumBorder = null;
  }
  restorePointsBeforeVip(u);
  if (wasVip || hadPartial || removedKeys.length) {
    notifyOwnerGift(u, { ownerReset: true });
  }
  return { wasVip, removedKeys };
}
// Carrinho/desejos guardados NA CONTA (seguem a pessoa em qualquer
// aparelho), só chaves válidas do catálogo, sem repetir.
function shopListOf(u, field) {
  const catalog = shopCatalog();
  const raw = u && Array.isArray(u[field]) ? u[field] : [];
  return [...new Set(raw.filter((k) => typeof k === 'string' && catalog.has(k)))].slice(0, 60);
}
function shopItemPayload(u, item) {
  return {
    key: item.key, kind: item.kind, id: item.id, label: item.label,
    priceCents: item.priceCents, price: item.price,
    owned: shopItemOwned(u, item),
    ...(item.kind === 'pacote' ? {
      icon: item.icon, items: item.items, itemLabels: item.itemLabels,
      sumCents: item.sumCents, sumPrice: item.sumPrice,
      discountPercent: item.discountPercent,
    } : {}),
  };
}
function shopPixConfig() {
  const cfg = (db.shopConfig && typeof db.shopConfig === 'object' && !Array.isArray(db.shopConfig))
    ? db.shopConfig : {};
  const pixKey = typeof cfg.pixKey === 'string' ? cfg.pixKey.trim().slice(0, 140) : '';
  const pixName = typeof cfg.pixName === 'string' ? cfg.pixName.trim().slice(0, 80) : '';
  return {
    pixKey, pixName, configured: !!pixKey,
    // Máscara pra tela do dono confirmar que está salva sem a chave
    // inteira voltar pro aparelho (só os 3 últimos caracteres).
    pixMasked: pixKey ? '•••' + pixKey.slice(-3) : '',
    updatedAt: typeof cfg.updatedAt === 'string' ? cfg.updatedAt : null,
  };
}
const SHOP_ORDER_STATUSES = ['aguardando-pagamento', 'recibo-enviado', 'aprovado', 'recusado', 'cancelado'];
function shopOrdersOf(userId) {
  if (!Array.isArray(db.shopOrders)) db.shopOrders = [];
  return db.shopOrders.filter((o) => o && o.userId === userId);
}
// Pedido pro dono/comprador: a chave Pix só entra pra quem fez o
// pedido (e pro dono), nunca em lista pública nem no catálogo.
function shopOrderPayload(order, viewer) {
  const buyer = userById(order.userId);
  const pix = shopPixConfig();
  const canSeePix = !!viewer && (viewer.id === order.userId || isOwnerAccount(viewer));
  return {
    id: order.id,
    code: order.code,
    status: SHOP_ORDER_STATUSES.includes(order.status) ? order.status : 'aguardando-pagamento',
    items: Array.isArray(order.items) ? order.items : [],
    totalCents: order.totalCents || 0,
    total: formatBRL(order.totalCents || 0),
    createdAt: order.createdAt || null,
    updatedAt: order.updatedAt || null,
    receiptAt: order.receiptAt || null,
    receiptNote: typeof order.receiptNote === 'string' ? order.receiptNote : '',
    receiptImage: typeof order.receiptImage === 'string' ? order.receiptImage : '',
    decidedAt: order.decidedAt || null,
    decisionNote: typeof order.decisionNote === 'string' ? order.decisionNote : '',
    buyer: buyer ? {
      id: buyer.id,
      nickname: typeof buyer.nickname === 'string' ? buyer.nickname.slice(0, 80) : '',
      avatar: cleanAvatar(buyer),
    } : null,
    pixConfigured: pix.configured,
    ...(canSeePix && pix.configured ? { pixKey: pix.pixKey, pixName: pix.pixName } : {}),
  };
}
function shopPayload(u) {
  const catalog = shopCatalog();
  const cartKeys = shopListOf(u, 'shopCart')
    .filter((k) => !shopItemOwned(u, catalog.get(k)));
  const wishlistKeys = shopListOf(u, 'shopWishlist');
  const cart = cartKeys.map((k) => shopItemPayload(u, catalog.get(k)));
  const packs = SHOP_PACKS.map((p) => catalog.get(`pacote:${p.id}`)).filter(Boolean)
    .map((item) => shopItemPayload(u, item));
  const orders = shopOrdersOf(u.id).slice()
    .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')))
    .slice(0, 30).map((o) => shopOrderPayload(o, u));
  return {
    cart,
    cartTotalCents: cart.reduce((s, i) => s + i.priceCents, 0),
    cartTotal: formatBRL(cart.reduce((s, i) => s + i.priceCents, 0)),
    wishlist: wishlistKeys.map((k) => shopItemPayload(u, catalog.get(k))),
    packs,
    orders,
    pixConfigured: shopPixConfig().configured,
    isOwner: isOwnerAccount(u),
    vip: {
      key: 'vip:mensal',
      priceCents: VIP_MONTHLY_PRICE_CENTS,
      price: formatBRL(VIP_MONTHLY_PRICE_CENTS),
      days: VIP_MONTHLY_DAYS,
      permanent: hasPermanentFullAccess(u),
      active: vipPaidActive(u),
      until: vipPaidActive(u) ? u.vipPaidUntil : null,
      daysLeft: vipDaysLeft(u),
      pendingOrder: shopOrdersOf(u.id).some((o) => o
        && (o.status === 'aguardando-pagamento' || o.status === 'recibo-enviado')
        && (o.items || []).some((i) => i && i.key === 'vip:mensal')),
    },
  };
}

function unreadFrom(meId, otherId) {
  if (!Array.isArray(db.messages)) return 0;
  return db.messages.filter((m) => m && m.fromId === otherId && m.toId === meId && !m.read).length;
}
// ---------- Fotos postadas (galeria do perfil e/ou status de 24h) ----------
// Status é privado: só contato mútuo aceito vê (e o dono). Estranho não
// vê nada. Status vencido some das listagens; se a foto também está na
// galeria, ela continua lá, só perde o selo de status.
function photoStatusActive(p, at = Date.now()) {
  return !!p && !!p.isStatus && !!p.expiresAt && new Date(p.expiresAt).getTime() > at;
}
function photoVisible(p, at = Date.now()) {
  return !!p && (!!p.inGallery || photoStatusActive(p, at));
}
// Música na foto (ideia do wilton, 2026-12-10): a pessoa posta a foto
// com um trecho curto da música do aparelho dela; quem vê a foto ouve.
// O trecho vai guardado junto da foto (comprimido no aparelho, limite
// de tamanho aqui). Nas listagens vai só o selo (nome + duração); o
// áudio em si só sai em GET /api/photos/:id/music, com a mesma regra
// de visibilidade da foto — lista nenhuma carrega áudio pesado.
function photoMusicMeta(p) {
  const m = p && p.music;
  if (!m || typeof m !== 'object') return null;
  // Dados antigos de prévia online são ignorados sem quebrar a foto:
  // só trecho de música do aparelho aparece/toca (decisão 2026-12-10).
  if (typeof m.clip !== 'string' || !m.clip) return null;
  return {
    title: typeof m.title === 'string' && m.title ? m.title : 'Música',
    artist: typeof m.artist === 'string' ? m.artist : '',
    source: 'device',
    seconds: Number(m.seconds) || 0,
  };
}
function parsePhotoMusic(raw) {
  if (raw == null) return { music: null };
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    return { error: 'Música da foto inválida.' };
  }
  const clip = typeof raw.clip === 'string' ? raw.clip : '';
  if (!/^data:audio\/(wav|mpeg|mp4|ogg|webm|x-m4a|aac);base64,/.test(clip)) {
    return { error: 'Música da foto inválida.' };
  }
  if (clip.length > MAX_PHOTO_MUSIC_CHARS) {
    return { error: 'Trecho de música muito grande. Escolha um trecho mais curto.' };
  }
  const seconds = Number(raw.seconds);
  if (!Number.isFinite(seconds) || seconds <= 0 || seconds > MAX_PHOTO_MUSIC_SECONDS + 0.5) {
    return { error: `O trecho da música pode ter até ${MAX_PHOTO_MUSIC_SECONDS} segundos.` };
  }
  return {
    music: {
      source: 'device',
      title: clean(raw.title, 120) || 'Música',
      artist: clean(raw.artist, 120),
      clip,
      seconds: Math.round(seconds * 10) / 10,
    },
  };
}
function publicPhoto(p, meId = null, context = null) {
  const out = {
    id: p.id, ownerId: p.ownerId, image: p.image, caption: p.caption || '',
    inGallery: !!p.inGallery, isStatus: photoStatusActive(p),
    effect: typeof p.effect === 'string' ? p.effect : null,
    music: photoMusicMeta(p),
    createdAt: p.createdAt, expiresAt: p.expiresAt || null,
  };
  // Barrinha do status/postagem (wilton, 2026-12-11): curtir ❤️ e
  // comentar 💬. Foto na galeria E no status tem DUAS interações:
  // 'photo:' (pública, feed/perfil) e 'status:' (só contato). A
  // interação entregue segue o contexto de onde a foto é mostrada —
  // sem contexto, galeria primeiro (perfil/feed), senão o seguidor
  // sem contato mútuo caía na chave de status e curtir dava erro
  // "Status não encontrado" (wilton, 2026-12-11).
  if (meId && context === 'status' && out.isStatus) {
    Object.assign(out, interactionFor(meId, 'status:' + p.id, p.ownerId));
  } else if (meId && out.inGallery) {
    Object.assign(out, interactionFor(meId, 'photo:' + p.id, p.ownerId));
  } else if (meId && out.isStatus) {
    Object.assign(out, interactionFor(meId, 'status:' + p.id, p.ownerId));
  }
  return out;
}
function visiblePhotosOf(ownerId) {
  if (!Array.isArray(db.photos)) return [];
  return db.photos
    .filter((p) => p && p.ownerId === ownerId && photoVisible(p))
    .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
}
function canViewPhotos(meId, owner) {
  if (!owner) return false;
  if (owner.id === meId) return true;
  return !isBlocked(meId, owner.id) && areContacts(meId, owner.id);
}
// Fotos públicas (galeria): contato mútuo OU seguidor. Status 24h
// continua privado, só contato mútuo (e o dono).
function canViewPublicPhotos(meId, owner) {
  if (!owner) return false;
  if (owner.id === meId) return true;
  return !isBlocked(meId, owner.id)
    && (areContacts(meId, owner.id) || isFollowing(meId, owner.id));
}
function photosForViewer(meId, owner) {
  const all = visiblePhotosOf(owner.id);
  if (owner.id === meId || areContacts(meId, owner.id)) return all;
  return all.filter((ph) => ph.inGallery); // seguidor: só galeria pública
}
function notifyPhotosChanged(ownerId) {
  sendTo(ownerId, { type: 'photos:changed', userId: ownerId });
  const audience = new Set(contactIdsOf(ownerId));
  for (const x of followsList()) if (x && x.followingId === ownerId) audience.add(x.followerId);
  for (const cid of audience) {
    if (!isBlocked(ownerId, cid)) sendTo(cid, { type: 'photos:changed', userId: ownerId });
  }
}

// ---------- Página principal / feed público 🏠 (wilton, 2026-12-10) ----------
// Postagem pública pra todo mundo ver: foto da galeria (já postada),
// texto e enquete novos. Status de 24h continua SÓ pra contato mútuo
// (fileira no topo do Início). Bloqueado de qualquer lado não vê nem
// é visto. Vídeo postado 🎬 entra igual (gravar ou escolher).
function feedPosts() { return Array.isArray(db.posts) ? db.posts : []; }
function feedLikes() { return Array.isArray(db.feedLikes) ? db.feedLikes : []; }
function feedComments() { return Array.isArray(db.feedComments) ? db.feedComments : []; }
// Curtir/comentar vale pra postagem do feed E pro status (wilton,
// 2026-12-11), na mesma gaveta: itemKey 'photo:'/'post:'/'video:' (feed
// público), 'status:<fotoId>'/'vstatus:<videoId>' (status 24h) e 'phrase:<id>' (frase
// de status 24h). A visibilidade de cada um é conferida na rota.
function interactionFor(meId, itemKey, ownerId = null) {
  const likes = feedLikes().filter((x) => x && x.itemKey === itemKey);
  const comments = feedComments()
    .filter((x) => x && x.itemKey === itemKey)
    .sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt))
    .slice(-50)
    .map((c) => {
      const author = userById(c.userId);
      return {
        id: c.id, text: typeof c.text === 'string' ? c.text : '',
        createdAt: c.createdAt, mine: c.userId === meId,
        canDelete: c.userId === meId || ownerId === meId,
        author: author ? publicProfile(author, false, meId) : null,
      };
    })
    .filter((c) => c.author && !isBlocked(meId, c.author.id));
  return {
    likesCount: likes.length,
    likedByMe: likes.some((x) => x.userId === meId),
    comments, commentsCount: comments.length,
  };
}
// Frase de status ✍️ (wilton, 2026-12-11): postar frase como status
// de 24h, só contato mútuo vê (igual status de foto), com curtir e
// comentar na barrinha. Venceu, some (e a interação dela junto).
function statusPhrases() { return Array.isArray(db.statusPhrases) ? db.statusPhrases : []; }
function phraseActive(ph, at = Date.now()) {
  return !!ph && !!ph.expiresAt && new Date(ph.expiresAt).getTime() > at;
}
function pruneExpiredPhrases() {
  const expired = statusPhrases().filter((ph) => !phraseActive(ph));
  if (!expired.length) return;
  const keys = new Set(expired.map((ph) => 'phrase:' + ph.id));
  db.statusPhrases = statusPhrases().filter((ph) => phraseActive(ph));
  db.feedLikes = feedLikes().filter((x) => !keys.has(x.itemKey));
  db.feedComments = feedComments().filter((x) => !keys.has(x.itemKey));
}
function publicStatusPhrase(meId, ph) {
  return {
    id: ph.id, kind: 'phrase', ownerId: ph.ownerId,
    text: typeof ph.text === 'string' ? ph.text : '',
    isStatus: true, inGallery: false,
    createdAt: ph.createdAt, expiresAt: ph.expiresAt || null,
    ...interactionFor(meId, 'phrase:' + ph.id, ph.ownerId),
  };
}
function activePhrasesOf(ownerId) {
  return statusPhrases()
    .filter((ph) => ph && ph.ownerId === ownerId && phraseActive(ph))
    .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
}
// Vídeos postados 🎬: feed público e/ou status de 24h, curtir e
// comentar igual foto/frase. Até 3 minutos (wilton, 2026-12-11) e
// teto técnico de tamanho MAX_VIDEO_BYTES.
function videosList() { return Array.isArray(db.videos) ? db.videos : []; }
function videoStatusActive(v, at = Date.now()) {
  return !!v && !!v.isStatus && !!v.expiresAt && new Date(v.expiresAt).getTime() > at;
}
function videoVisible(v, at = Date.now()) {
  return !!v && (!!v.inFeed || videoStatusActive(v, at));
}
function videoFilePath(v) {
  // id é uuid nosso e ext vem da lista fechada: sem caminho do cliente.
  if (!v || !/^[0-9a-f-]{36}$/i.test(String(v.id || ''))) return null;
  const ext = VIDEO_MIMES[v.mime];
  return ext ? path.join(VIDEO_DIR, v.id + '.' + ext) : null;
}
function unlinkVideoFile(v) {
  const fp = videoFilePath(v);
  if (fp) { try { fs.unlinkSync(fp); } catch { /* já saiu */ } }
}
function pruneExpiredVideos() {
  const expired = videosList().filter((v) => !videoVisible(v));
  if (!expired.length) return;
  const keys = new Set();
  for (const v of expired) { keys.add('video:' + v.id); keys.add('vstatus:' + v.id); unlinkVideoFile(v); }
  db.videos = videosList().filter((v) => videoVisible(v));
  db.feedLikes = feedLikes().filter((x) => !keys.has(x.itemKey));
  db.feedComments = feedComments().filter((x) => !keys.has(x.itemKey));
}
function publicVideo(meId, v, context = null) {
  const out = {
    id: v.id, kind: 'video', ownerId: v.ownerId,
    caption: typeof v.caption === 'string' ? v.caption : '',
    mime: v.mime, sizeBytes: Number(v.sizeBytes) || 0,
    // Duração informada pelo aparelho (tela + limite de 3 min).
    durationSeconds: Number.isFinite(Number(v.durationSeconds)) && Number(v.durationSeconds) > 0
      ? Math.round(Number(v.durationSeconds)) : null,
    inFeed: !!v.inFeed, isStatus: videoStatusActive(v),
    createdAt: v.createdAt, expiresAt: v.expiresAt || null,
  };
  // Igual à foto: vídeo no feed E no status tem 'video:' (público) e
  // 'vstatus:' (só contato); a interação segue o contexto.
  if (meId && context === 'status' && out.isStatus) {
    Object.assign(out, interactionFor(meId, 'vstatus:' + v.id, v.ownerId));
  } else if (meId && out.inFeed) {
    Object.assign(out, interactionFor(meId, 'video:' + v.id, v.ownerId));
  } else if (meId && out.isStatus) {
    Object.assign(out, interactionFor(meId, 'vstatus:' + v.id, v.ownerId));
  }
  return out;
}
function activeStatusVideosOf(ownerId) {
  return videosList()
    .filter((v) => v && v.ownerId === ownerId && videoStatusActive(v))
    .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
}
// Assinatura do arquivo confere com o tipo declarado (não aceita
// qualquer binário disfarçado de vídeo).
function videoMagicOk(mime, buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 12) return false;
  if (mime === 'video/webm') return buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3;
  if (mime === 'video/ogg') return buf.toString('ascii', 0, 4) === 'OggS';
  // mp4/mov/3gp: caixa ftyp logo no começo.
  return buf.toString('ascii', 4, 8) === 'ftyp';
}
// Item de status pelo itemKey, só se quem pede é o dono ou contato
// mútuo aceito (sem bloqueio) e o status ainda está vigente.
function statusItemByKey(meId, itemKey) {
  const key = clean(itemKey, 120);
  let ownerId = null; let createdAt = null; let kind = null;
  let photo = null; let video = null;
  if (key.startsWith('status:')) {
    photo = (Array.isArray(db.photos) ? db.photos : [])
      .find((p) => p && p.id === key.slice(7));
    if (!photo || !photoStatusActive(photo)) return null;
    ownerId = photo.ownerId; createdAt = photo.createdAt; kind = 'status-photo';
  } else if (key.startsWith('vstatus:')) {
    video = videosList().find((v) => v && v.id === key.slice(8));
    if (!video || !videoStatusActive(video)) return null;
    ownerId = video.ownerId; createdAt = video.createdAt; kind = 'status-video';
  } else if (key.startsWith('phrase:')) {
    const ph = statusPhrases().find((x) => x && x.id === key.slice(7));
    if (!ph || !phraseActive(ph)) return null;
    ownerId = ph.ownerId; createdAt = ph.createdAt; kind = 'phrase';
  } else return null;
  const author = userById(ownerId);
  if (!author) return null;
  if (author.id !== meId && isBlocked(meId, author.id)) return null;
  // Status puro: só dono e contato mútuo. Mas foto/vídeo que TAMBÉM
  // está na galeria/feed público já é público: cliente antigo que
  // manda a chave de status pra curtir não pode levar erro (a chave
  // continua a de status, a interação não mistura com a do feed).
  const alsoPublic = (kind === 'status-photo' && !!photo.inGallery)
    || (kind === 'status-video' && !!video.inFeed);
  if (author.id !== meId && !alsoPublic && !areContacts(meId, author.id)) return null;
  return { key, kind, author, createdAt };
}
// Aviso pro dono da postagem/status (wilton, 2026-12-11): curtiu ou
// comentou, o dono fica sabendo — na hora se online, guardado se não.
function notifyPostActivity(owner, actor, kind, where, text = '') {
  if (!owner || !actor || owner.id === actor.id) return;
  const notice = { postActivity: {
    kind, where, nickname: actor.nickname,
    text: typeof text === 'string' ? text.slice(0, 120) : '',
  } };
  if (online.has(owner.id)) {
    sendTo(owner.id, { type: 'post:activity', ...notice });
    if (where === 'status') sendTo(owner.id, { type: 'photos:changed', userId: owner.id });
  } else {
    if (!Array.isArray(owner.pendingToasts)) owner.pendingToasts = [];
    owner.pendingToasts.push(notice);
    if (owner.pendingToasts.length > 50) owner.pendingToasts = owner.pendingToasts.slice(-50);
  }
}
// Aviso do sino 🔔: a pessoa postou, quem ligou o sino dela fica
// sabendo — na hora se online, guardado (pendingToasts) se não.
// PRIVACIDADE: postagem pública (foto da galeria, vídeo do feed,
// texto/enquete, live) avisa todo seguidor de sino; status de 24h
// (foto/vídeo/frase só de status) avisa SÓ quem também é contato
// mútuo aceito — seguidor sem contato nem fica sabendo que houve
// status. O aviso nunca leva o conteúdo (legenda/texto) junto: só
// quem postou e o tipo, pra não vazar na tela bloqueada.
function notifyBellFollowers(author, kind, isStatusOnly) {
  if (!author) return;
  for (const x of followsList()) {
    if (!x || x.followingId !== author.id || !x.notifyPosts) continue;
    const target = userById(x.followerId);
    if (!target || target.id === author.id) continue;
    if (isBlocked(author.id, target.id)) continue;
    if (isStatusOnly && !areContacts(author.id, target.id)) continue;
    const notice = { bellPost: { kind, userId: author.id, nickname: author.nickname } };
    if (online.has(target.id)) {
      sendTo(target.id, { type: 'bell:post', ...notice });
    } else {
      // App fechado 🔔: mesmo aviso do sininho, sem conteúdo junto.
      const bellKinds = { photo: 'postou uma foto', video: 'postou um vídeo',
        text: 'postou no feed', poll: 'criou uma enquete',
        phrase: 'colocou um status', live: 'entrou ao vivo' };
      pushIfOffline(target.id,
        kind === 'live'
          ? `🔴 ${author.nickname} entrou ao vivo no ChamaAí!`
          : `🔔 ${author.nickname} ${bellKinds[kind] || 'postou'} no ChamaAí.`,
        { kind: kind === 'live' ? 'live' : 'bell-post', userId: author.id },
        { tag: 'chamaai-sino-' + author.id, topic: 'sino' });
      if (!Array.isArray(target.pendingToasts)) target.pendingToasts = [];
      target.pendingToasts.push(notice);
      if (target.pendingToasts.length > 50) target.pendingToasts = target.pendingToasts.slice(-50);
    }
  }
}
// Curtir com estado desejado (wilton, 2026-12-11): o cliente manda
// { liked: true/false } e repetir o mesmo pedido não desfaz a
// curtida — assim dá pra tentar de novo sozinho quando o servidor
// grátis está acordando/reiniciando, sem virar erro na tela nem
// descurtir sem querer. Sem o campo (cliente antigo), alterna.
function setLike(me, itemKey, desired) {
  if (!Array.isArray(db.feedLikes)) db.feedLikes = [];
  const existing = feedLikes().find((x) => x.itemKey === itemKey && x.userId === me.id);
  const want = typeof desired === 'boolean' ? desired : !existing;
  if (want && !existing) {
    db.feedLikes.push({ id: id(), itemKey, userId: me.id, createdAt: now() });
  } else if (!want && existing) {
    db.feedLikes = feedLikes().filter((x) => x.id !== existing.id);
  }
  return { likedByMe: want, newlyLiked: want && !existing };
}
function addComment(me, itemKey, rawText) {
  const text = cleanMessageText(rawText).slice(0, 300);
  if (!text) return { error: 'Escreva o comentário. 💬', status: 400 };
  const existing = feedComments().filter((x) => x && x.itemKey === itemKey);
  if (existing.length >= 200) return { error: 'Muitos comentários nessa postagem.', status: 409 };
  const recentMine = feedComments().filter((x) => x && x.userId === me.id
    && Date.now() - new Date(x.createdAt).getTime() < 60 * 1000).length;
  if (recentMine >= 30) return { error: 'Calma aí! Muitos comentários de uma vez. 💬', status: 429 };
  const comment = { id: id(), itemKey, userId: me.id, text, createdAt: now() };
  if (!Array.isArray(db.feedComments)) db.feedComments = [];
  db.feedComments.push(comment);
  return { comment };
}
function pollVotes() { return Array.isArray(db.pollVotes) ? db.pollVotes : []; }
function broadcastFeedChanged() {
  for (const uid of online.keys()) sendTo(uid, { type: 'feed:changed' });
}
// Item do feed pelo itemKey ('photo:<id>' ou 'post:<id>'), só se quem
// pede pode ver (público, sem bloqueio). Senão null.
function feedItemByKey(meId, itemKey) {
  let key = clean(itemKey, 120);
  // Cliente antigo pode mandar a chave de status de foto/vídeo que
  // também é público: cai na chave pública certa, sem erro.
  if (key.startsWith('status:')) key = 'photo:' + key.slice(7);
  else if (key.startsWith('vstatus:')) key = 'video:' + key.slice(8);
  if (key.startsWith('photo:')) {
    const photo = (Array.isArray(db.photos) ? db.photos : [])
      .find((p) => p && p.id === key.slice(6));
    if (!photo || !photo.inGallery || !photoVisible(photo)) return null;
    const author = userById(photo.ownerId);
    if (!author || (author.id !== meId && isBlocked(meId, author.id))) return null;
    return { key, kind: 'photo', photo, author, createdAt: photo.createdAt };
  }
  if (key.startsWith('video:')) {
    const video = videosList().find((v) => v && v.id === key.slice(6));
    if (!video || !video.inFeed || !videoVisible(video)) return null;
    const author = userById(video.ownerId);
    if (!author || (author.id !== meId && isBlocked(meId, author.id))) return null;
    return { key, kind: 'video', video, author, createdAt: video.createdAt };
  }
  if (key.startsWith('post:')) {
    const post = feedPosts().find((p) => p && p.id === key.slice(5));
    if (!post) return null;
    const author = userById(post.ownerId);
    if (!author || (author.id !== meId && isBlocked(meId, author.id))) return null;
    return { key, kind: post.type === 'poll' ? 'poll' : 'text', post, author, createdAt: post.createdAt };
  }
  return null;
}
function publicFeedItem(meId, item) {
  const base = {
    id: item.key, kind: item.kind, createdAt: item.createdAt,
    author: publicProfile(item.author, false, meId),
    mine: item.author.id === meId,
    ...interactionFor(meId, item.key, item.author.id),
  };
  if (item.kind === 'photo') {
    return { ...base, photo: publicPhoto(item.photo, meId, 'gallery') };
  }
  if (item.kind === 'video') {
    return { ...base, video: publicVideo(meId, item.video, 'feed') };
  }
  if (item.kind === 'poll') {
    const votes = pollVotes().filter((x) => x && x.postId === item.post.id);
    const options = (Array.isArray(item.post.options) ? item.post.options : [])
      .map((label, i) => ({
        label: typeof label === 'string' ? label : '',
        votes: votes.filter((x) => x.optionIndex === i).length,
      }));
    const mine = votes.find((x) => x.userId === meId);
    return { ...base, text: item.post.text || '', options,
      totalVotes: votes.length,
      myVote: mine && Number.isInteger(mine.optionIndex) ? mine.optionIndex : null };
  }
  return { ...base, text: item.post.text || '' };
}

// ---------- Níveis, bordas e missões diárias ----------
// Missões diárias (wilton, 2026-12-14): TODO MUNDO recebe 6 missões
// por dia, uma de cada classificação de nível (Nv1 a Nv6), sorteadas
// em rodízio determinístico pela data (America/Sao_Paulo): ciclo de
// 8 dias sem repetir missão dentro do ciclo nem a lista de ontem,
// nem na virada do ciclo. Pontos do dia: 5+5+10+10+15+15 = 60 pra
// todos, com limite diário (repetir a ação não repontua, anti-farm).
// A classificação é a dificuldade/valor da missão, não uma trava:
// iniciante também recebe as 6 e junta pontos pra subir de nível.
// Cada uma das 48 missões tem recompensa VISÍVEL e ÚNICA (medalha
// própria + chamas, conforme o nível dela), entregue uma vez só na
// primeira conclusão; repetir a missão em outro dia dá os pontos
// do dia + metade do bônus em chamas, nunca o prêmio de novo.
const LEVELS = [
  { level: 1, name: 'Iniciante', points: 0 },
  { level: 2, name: 'Bronze', points: 50 },
  { level: 3, name: 'Prata', points: 150 },
  { level: 4, name: 'Ouro', points: 400 },
  { level: 5, name: 'Diamante', points: 1000 },
  { level: 6, name: 'Lenda', points: 2500 },
];
const MISSION_SLOTS = [
  { minLevel: 1, points: 5, rewardFlames: 2, missions: [
    { id: 'login', action: 'login', icon: '📅', title: 'Entrar no ChamaAí hoje', goal: 1, reward: { icon: '🚪', label: 'Medalha Primeira Entrada' } },
    { id: 'like-1', action: 'like', icon: '❤️', title: 'Curtir 1 postagem', goal: 1, reward: { icon: '❤️‍🔥', label: 'Coração Aceso' } },
    { id: 'vote-1', action: 'vote', icon: '📊', title: 'Votar em 1 enquete', goal: 1, reward: { icon: '🗳️', label: 'Voz da Enquete' } },
    { id: 'follow-1', action: 'follow', icon: '🔥', title: 'Seguir 1 pessoa nova', goal: 1, reward: { icon: '👣', label: 'Primeiro Passo Social' } },
    { id: 'bell-1', action: 'bell', icon: '🔔', title: 'Ligar o sino de 1 pessoa', goal: 1, reward: { icon: '🔔', label: 'Sino Despertado' } },
    { id: 'search-1', action: 'search', icon: '🔎', title: 'Buscar 1 pessoa pelo nome', goal: 1, reward: { icon: '🧭', label: 'Explorador de Pessoas' } },
    { id: 'wishlist-1', action: 'wishlist', icon: '💛', title: 'Guardar 1 item na lista de desejos', goal: 1, reward: { icon: '💛', label: 'Cofrinho de Desejos' } },
    { id: 'profile-phrase-1', action: 'profilePhrase', icon: '✍️', title: 'Atualizar sua frase do perfil', goal: 1, reward: { icon: '✒️', label: 'Assinatura Viva' } },
  ] },
  { minLevel: 2, points: 5, rewardFlames: 3, missions: [
    { id: 'comment-1', action: 'comment', icon: '💬', title: 'Comentar em 1 postagem', goal: 1, reward: { icon: '💬', label: 'Papo Aberto' } },
    { id: 'sticker-1', action: 'sticker', icon: '😀', title: 'Mandar 1 figurinha', goal: 1, reward: { icon: '😀', label: 'Figurinha Solta' } },
    { id: 'wink-1', action: 'wink', icon: '😉', title: 'Mandar 1 wink', goal: 1, reward: { icon: '😉', label: 'Piscada Certa' } },
    { id: 'flame-1', action: 'flame', icon: '🔥', title: 'Dar chama na música de 1 contato', goal: 1, reward: { icon: '🎧', label: 'Chama no Som' } },
    { id: 'status-like-1', action: 'statusLike', icon: '⏳', title: 'Curtir 1 status de contato', goal: 1, reward: { icon: '👀', label: 'Status Visto' } },
    { id: 'group-message-1', action: 'groupMessage', icon: '👥', title: 'Mandar 1 mensagem num grupo', goal: 1, reward: { icon: '🗨️', label: 'Voz do Grupo' } },
    { id: 'music-1', action: 'music', icon: '🎵', title: 'Ouvir 1 música do aparelho', goal: 1, reward: { icon: '🎵', label: 'Ouvido Ligado' } },
    { id: 'radar-1', action: 'radar', icon: '📡', title: 'Olhar quem está no radar', goal: 1, reward: { icon: '📡', label: 'Radar Ligado' } },
  ] },
  { minLevel: 3, points: 10, rewardFlames: 5, missions: [
    { id: 'photos', action: 'photo', icon: '📷', title: 'Postar 1 foto', goal: 1, reward: { icon: '📷', label: 'Clique Guardado' } },
    { id: 'status', action: 'status', icon: '⏳', title: 'Colocar 1 status', goal: 1, reward: { icon: '🌟', label: 'Status no Ar' } },
    { id: 'phrase-1', action: 'phrase', icon: '✍️', title: 'Postar 1 frase no status', goal: 1, reward: { icon: '📝', label: 'Frase do Dia' } },
    { id: 'text-post-1', action: 'textPost', icon: '📣', title: 'Publicar 1 texto no feed', goal: 1, reward: { icon: '📣', label: 'Voz no Feed' } },
    { id: 'poll-post-1', action: 'pollPost', icon: '📊', title: 'Criar 1 enquete', goal: 1, reward: { icon: '📊', label: 'Pergunta Boa' } },
    { id: 'video-post-1', action: 'videoPost', icon: '🎬', title: 'Postar 1 vídeo', goal: 1, reward: { icon: '🎬', label: 'Cena Postada' } },
    { id: 'live-watch-1', action: 'liveWatch', icon: '🔴', title: 'Assistir 1 live', goal: 1, reward: { icon: '🔴', label: 'Olho na Live' } },
    { id: 'cart-1', action: 'cart', icon: '🛒', title: 'Colocar 1 item no carrinho da Loja', goal: 1, reward: { icon: '🛒', label: 'Carrinho Esperto' } },
  ] },
  { minLevel: 4, points: 10, rewardFlames: 8, missions: [
    { id: 'chat', action: 'chatPeople', icon: '💬', title: 'Conversar com 2 pessoas diferentes', goal: 2, reward: { icon: '🤝', label: 'Conversa em Dobro' } },
    { id: 'friends', action: 'friends', icon: '👥', title: 'Adicionar 1 amigo novo', goal: 1, reward: { icon: '🌱', label: 'Amizade Nova' } },
    { id: 'contact-request-1', action: 'contactRequest', icon: '➕', title: 'Pedir 1 contato novo', goal: 1, reward: { icon: '🪪', label: 'Ponte de Contato' } },
    { id: 'live-comment-2', action: 'liveComment', icon: '🔴', title: 'Comentar 2 vezes numa live', goal: 2, reward: { icon: '🎙️', label: 'Voz da Live' } },
    { id: 'status-comment-1', action: 'statusComment', icon: '⏳', title: 'Comentar em 1 status de contato', goal: 1, reward: { icon: '💭', label: 'Recado no Status' } },
    { id: 'group-create-1', action: 'groupCreate', icon: '👥', title: 'Criar 1 grupo', goal: 1, reward: { icon: '🏠', label: 'Casa de Grupo' } },
    { id: 'profile-avatar-1', action: 'profileAvatar', icon: '🖼️', title: 'Trocar sua foto de perfil', goal: 1, reward: { icon: '🖼️', label: 'Rosto Novo' } },
    { id: 'profile-cover-1', action: 'profileCover', icon: '🌄', title: 'Trocar a capa do seu perfil', goal: 1, reward: { icon: '🌄', label: 'Capa Renovada' } },
  ] },
  { minLevel: 5, points: 15, rewardFlames: 12, missions: [
    { id: 'status-photo-1', action: 'statusPhoto', icon: '📷', title: 'Postar 1 foto no status', goal: 1, reward: { icon: '📸', label: 'Foto Relâmpago' } },
    { id: 'status-video-1', action: 'statusVideo', icon: '🎬', title: 'Postar 1 vídeo no status', goal: 1, reward: { icon: '🎞️', label: 'Vídeo Relâmpago' } },
    { id: 'photo-effect-1', action: 'photoEffect', icon: '✨', title: 'Postar 1 foto com efeito', goal: 1, reward: { icon: '✨', label: 'Toque de Efeito' } },
    { id: 'photo-caption-2', action: 'photoCaption', icon: '📷', title: 'Postar 2 fotos com legenda', goal: 2, reward: { icon: '🏷️', label: 'Legenda em Dobro' } },
    { id: 'live-start-1', action: 'liveStart', icon: '🔴', title: 'Entrar ao vivo 1 vez', goal: 1, reward: { icon: '🚨', label: 'Ao Vivo sem Medo' } },
    { id: 'group-people-2', action: 'groupPeople', icon: '👥', title: 'Conversar em 2 grupos diferentes', goal: 2, reward: { icon: '🗣️', label: 'Dois Palcos' } },
    { id: 'feed-post-2', action: 'feedPost', icon: '📣', title: 'Fazer 2 publicações no feed', goal: 2, reward: { icon: '📰', label: 'Feed Aquecido' } },
    { id: 'photo-music-1', action: 'photoMusic', icon: '🎵', title: 'Postar 1 foto com música', goal: 1, reward: { icon: '🎶', label: 'Foto com Trilha' } },
  ] },
  { minLevel: 6, points: 15, rewardFlames: 20, missions: [
    { id: 'messages-10', action: 'messages', icon: '💬', title: 'Mandar 10 mensagens', goal: 10, reward: { icon: '⌨️', label: 'Teclado Quente' } },
    { id: 'random-call-1', action: 'randomCall', icon: '🎲', title: 'Fazer 1 chamada na roleta', goal: 1, reward: { icon: '🎲', label: 'Roleta Encarada' } },
    { id: 'voice-call-1', action: 'voiceCall', icon: '📞', title: 'Fazer 1 ligação de voz', goal: 1, reward: { icon: '📞', label: 'Voz na Linha' } },
    { id: 'call', action: 'videoCall', icon: '🎥', title: 'Fazer 1 chamada de vídeo', goal: 1, reward: { icon: '🎥', label: 'Câmera Aberta' } },
    { id: 'call-chat-3', action: 'callChat', icon: '💬', title: 'Mandar 3 mensagens numa chamada', goal: 3, reward: { icon: '💌', label: 'Chat na Chamada' } },
    { id: 'call-nudge-1', action: 'callNudge', icon: '📣', title: 'Chamar atenção 1 vez na chamada', goal: 1, reward: { icon: '🔆', label: 'Sinal de Atenção' } },
    { id: 'call-photo-1', action: 'callPhoto', icon: '📷', title: 'Mandar 1 foto numa chamada', goal: 1, reward: { icon: '🤳', label: 'Foto na Chamada' } },
    { id: 'live-gift-1', action: 'liveGift', icon: '🎁', title: 'Mandar 1 presente numa live', goal: 1, reward: { icon: '🎁', label: 'Presente de Live' } },
  ] },
];
const MISSION_POOL = MISSION_SLOTS.flatMap((slot, slotIndex) =>
  slot.missions.map((m) => ({ ...m, points: slot.points, rewardFlames: slot.rewardFlames, minLevel: slot.minLevel, slot: slotIndex })));
const MISSIONS = MISSION_POOL; // catálogo completo (a lista do dia é dailyMissionsFor)
const DAILY_MISSION_COUNT = MISSION_SLOTS.length; // 6 pra todo mundo, 1 de cada nível
const MISSION_CYCLE_DAYS = MISSION_SLOTS[0].missions.length; // 8
const MAX_POINTS_PER_DAY = MISSION_SLOTS.reduce((sum, slot) => sum + slot.points, 0); // 60
const MISSION_ANCHOR_DATE = '2026-12-14';
function missionDateOrdinal(dateKey) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(typeof dateKey === 'string' ? dateKey : '');
  if (!m) return 0;
  return Math.floor(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) / 86400000);
}
// Embaralhamento determinístico (mesma ordem em qualquer servidor,
// sem guardar sorteio): semente = ciclo + faixa.
function missionSlotOrder(slotIndex, cycle) {
  const order = MISSION_SLOTS[slotIndex].missions.slice();
  let seed = crypto.createHash('sha256')
    .update(`chamaai-missoes:${cycle}:${slotIndex}`).digest().readUInt32LE(0) || 1;
  const rand = () => {
    seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5;
    return (seed >>> 0) / 4294967296;
  };
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  // Virada do ciclo: o 1º dia novo não repete o último dia anterior.
  // Trocar 1º/2º basta (são distintos) e não mexe no último dia.
  const prevOrder = (() => {
    const prev = MISSION_SLOTS[slotIndex].missions.slice();
    let s = crypto.createHash('sha256')
      .update(`chamaai-missoes:${cycle - 1}:${slotIndex}`).digest().readUInt32LE(0) || 1;
    const r = () => {
      s ^= s << 13; s ^= s >>> 17; s ^= s << 5;
      return (s >>> 0) / 4294967296;
    };
    for (let i = prev.length - 1; i > 0; i--) {
      const j = Math.floor(r() * (i + 1));
      [prev[i], prev[j]] = [prev[j], prev[i]];
    }
    return prev;
  })();
  if (order[0].id === prevOrder[prevOrder.length - 1].id) {
    [order[0], order[1]] = [order[1], order[0]];
  }
  return order;
}
function dailyMissionsFor(dateKey) {
  const offset = missionDateOrdinal(dateKey) - missionDateOrdinal(MISSION_ANCHOR_DATE);
  const cycle = Math.floor(offset / MISSION_CYCLE_DAYS);
  const dayInCycle = offset - cycle * MISSION_CYCLE_DAYS;
  // 6 pra todos: uma missão de cada classificação (Nv1..Nv6), sem
  // repetir dentro do ciclo de 8 dias nem a lista do dia anterior.
  return MISSION_SLOTS.map((slot, slotIndex) => {
    const picked = missionSlotOrder(slotIndex, cycle)[dayInCycle];
    return { ...picked, points: slot.points, rewardFlames: slot.rewardFlames, minLevel: slot.minLevel, slot: slotIndex };
  });
}
function maxPointsTodayFor(u) {
  return todaysMissions(u).reduce((sum, m) => sum + m.points, 0);
}
function missionById(missionId) {
  return MISSION_POOL.find((m) => m.id === missionId) || null;
}
// Recompensa única de cada missão 🏅: medalha própria + chamas,
// entregue uma vez só (primeira conclusão). Fica guardada na conta
// em u.missionRewards { missionId: quando }; repetir a missão em
// outro dia nunca entrega o prêmio de novo: pontos + metade do bônus.
function earnedMissionRewardsOf(u) {
  if (!u || !u.missionRewards || typeof u.missionRewards !== 'object' || Array.isArray(u.missionRewards)) return {};
  const out = {};
  for (const [missionId, at] of Object.entries(u.missionRewards)) {
    if (missionById(missionId)) out[missionId] = typeof at === 'string' ? at : '';
  }
  return out;
}
function missionRewardFlamesOf(u) {
  const n = u ? u.missionRewardFlames : 0;
  return (typeof n === 'number' && Number.isFinite(n) && n > 0) ? Math.floor(n) : 0;
}
function missionRewardPayload(u, m) {
  const earned = !!earnedMissionRewardsOf(u)[m.id];
  return {
    icon: m.reward.icon, label: m.reward.label, flames: m.rewardFlames,
    repeatFlames: Math.max(1, Math.floor(m.rewardFlames / 2)),
    earned, claimed: earned || hasFullAccess(u),
  };
}
function missionRewardsPayload(u) {
  const earned = earnedMissionRewardsOf(u);
  const full = hasFullAccess(u);
  const claimed = MISSION_POOL
    .filter((m) => full || earned[m.id])
    .map((m) => ({
      missionId: m.id, missionTitle: m.title, minLevel: m.minLevel,
      icon: m.reward.icon, label: m.reward.label, flames: m.rewardFlames,
      earned: !!earned[m.id],
    }));
  return { claimed, count: claimed.length, total: MISSION_POOL.length };
}
// Prêmio de entrada: conta nova nasce com 25 pontos de boas-vindas
// (metade do caminho para o Bronze), uma única vez, só no cadastro.
const WELCOME_POINTS = 25;
// Conta do dono: nível máximo (Lenda) permanente, borda liberada.
// Identificada só pelo hash SHA-256 do e-mail (minúsculas, sem espaços);
// o e-mail em texto puro não entra no código (repositório público).
const OWNER_EMAIL_SHA256 = 'aa7d6716b9b56ef9c57b0f2510642c2c47928d1b169b01cd5e9ed61dc3ed4065';
const OWNER_MIN_POINTS = LEVELS[LEVELS.length - 1].points; // 2500 = Lenda
function isOwnerAccount(u) {
  if (!u || typeof u.email !== 'string') return false;
  const hash = crypto.createHash('sha256').update(u.email.trim().toLowerCase()).digest('hex');
  return hash === OWNER_EMAIL_SHA256;
}
// Garante dono e Ana no nível máximo (Lenda) de forma persistente e
// idempotente. Missões continuam valendo normalmente (pontos só sobem).
function ensureOwnerLevel(u) {
  if (!u) return false;
  if (typeof u.points !== 'number' || u.points < 0) u.points = 0;
  // Só VIP permanente vira Lenda nos pontos; assinante pago libera
  // tudo sem inflar ponto (venceu, volta ao nível dele).
  if (hasPermanentFullAccess(u) && u.points < OWNER_MIN_POINTS) {
    u.points = OWNER_MIN_POINTS;
    saveDb();
    return true;
  }
  return false;
}
function levelForPoints(points) {
  const pts = (typeof points === 'number' && Number.isFinite(points) && points > 0) ? points : 0;
  let current = LEVELS[0];
  for (const l of LEVELS) if (pts >= l.points) current = l;
  const next = LEVELS.find((l) => l.level === current.level + 1) || null;
  return { ...current, next, pointsToNext: next ? next.points - pts : 0 };
}
// Borda escolhida: quem desbloqueou várias bordas (subiu de nível) pode
// escolher qual usar, em vez de ficar sempre com a do nível atual.
// chosenBorder = nível da borda (1-6) ou null/ausente = automática
// (segue o nível). Banco antigo sem o campo = automática. A conta do
// dono tem todas as bordas liberadas (regra do dono).
function unlockedBorderLevel(u) {
  ensureOwnerLevel(u);
  return hasFullAccess(u) ? LEVELS.length : levelForPoints(u.points).level;
}
function chosenBorderOf(u) {
  const c = u ? u.chosenBorder : null;
  if (Number.isInteger(c) && c >= 1 && c <= LEVELS.length && c <= unlockedBorderLevel(u)) return c;
  return null; // automática (ou valor antigo/inválido: ignora sem quebrar)
}
function borderLevelOf(u) {
  return chosenBorderOf(u) || levelForPoints(u ? u.points : 0).level;
}

// Bordas de influencer 👑✨ (wilton, 2026-12-11): linha única só
// pros influencers/VIPs, coroa em relevo bem brilhosa (verde/ouro da
// amostra aprovada), nível por nível conforme a DIVULGAÇÃO (pessoas
// que criaram conta pelo link de convite). Sem mole: a numeração é
// pra suar — 10, 25, 50, 100, 250 e 500 convidados. Não vende na
// Loja nem destrava por missão/pontos: só divulgando de verdade.
// Dono (wilton) e Ana: nível máximo sempre (regra do dono). VIP
// divulgador/manual sua igual: liberação total NÃO pula a numeração.
// Em uso: a escolhida (chosenInfluencerBorder 1-6), ou automática na
// maior desbloqueada quando a pessoa não escolheu outra borda
// (nível/estado). chosenInfluencerBorder = 0 é "não usar" (escolheu
// outra borda); null/ausente = automática. Perdeu o VIP, perde a
// borda de influencer na hora (volta pra de nível/estado).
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
// Maior nível de borda influencer desbloqueado (0 = nenhum).
function influencerBorderUnlockedLevel(u, invitedCount) {
  if (!u || !isVipAccount(u)) return 0; // só influencers/VIPs
  if (isOwnerAccount(u) || fullAccessKeyOf(u) === 'ana') return INFLUENCER_BORDERS.length;
  const count = typeof invitedCount === 'number' ? invitedCount : invitedCountOf(u.id);
  let lvl = 0;
  for (const b of INFLUENCER_BORDERS) if (count >= b.invites) lvl = b.level;
  return lvl;
}
function chosenInfluencerBorderOf(u, invitedCount) {
  const c = u ? u.chosenInfluencerBorder : null;
  if (c === 0) return 0; // escolheu outra borda: não usar influencer
  if (Number.isInteger(c) && c >= 1 && c <= INFLUENCER_BORDERS.length
      && c <= influencerBorderUnlockedLevel(u, invitedCount)) return c;
  return null; // automática (ou valor antigo/inválido: ignora)
}
// Borda influencer em uso na foto (0 = nenhuma).
function influencerBorderOf(u, invitedCount) {
  const unlocked = influencerBorderUnlockedLevel(u, invitedCount);
  if (!unlocked) return 0;
  if (chosenPremiumBorderOf(u)) return 0; // borda Premium em uso manda
  const chosen = chosenInfluencerBorderOf(u, invitedCount);
  if (chosen !== null) return chosen;
  // Automática não atropela escolha explícita de nível/estado.
  if (chosenBorderOf(u) || chosenStateBorderOf(u)) return 0;
  return unlocked;
}
// Bordas dos estados 🇧🇷 (wilton, 2026-12-10): colocou a cidade/estado
// no perfil, ganha de brinde a borda do estado — cores inspiradas na
// bandeira de cada estado, desenho nosso (anel em CSS + selo da sigla).
// 26 estados + DF. Detecção pelo texto da cidade: nome do estado,
// capital ou sigla (RJ, SP...). REGRA NOVA (wilton, 2026-12-10): a
// borda é ÚNICA, só a da região do cadastro — a primeira cidade/estado
// define o brinde e trava; mudar a cidade depois NÃO libera outra.
// Quem já acumulou mais de uma mantém só a primeira. Dono/Ana: todas
// liberadas, sempre.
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
function stateBorderByUf(uf) {
  return STATE_BORDERS.find((s) => s.uf === uf) || null;
}
function normalizePlaceText(v) {
  return (typeof v === 'string' ? v : '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}
// Apelidos comuns que a pessoa escreve na cidade.
const STATE_ALIASES = {
  RJ: ['rio'], SP: ['sampa'], MG: ['minas'], DF: ['brasilia df'],
  ES: ['espirito santo'], RN: ['rio grande do norte'],
};
function detectStateFromCity(city) {
  const raw = typeof city === 'string' ? city.trim() : '';
  if (!raw) return null;
  const text = ' ' + normalizePlaceText(raw) + ' ';
  // Nome do estado / capital / apelido: frase inteira, a mais longa
  // primeiro (Rio Grande do Norte antes de Rio; Mato Grosso do Sul
  // antes de Mato Grosso; Paraiba nao vira Para).
  const phrases = [];
  for (const s of STATE_BORDERS) {
    phrases.push([normalizePlaceText(s.name), s]);
    phrases.push([normalizePlaceText(s.capital), s]);
    for (const a of STATE_ALIASES[s.uf] || []) phrases.push([a, s]);
  }
  phrases.sort((a, b) => b[0].length - a[0].length);
  for (const [phrase, s] of phrases) {
    // "para" sem acento é preposição comum: só vira Pará se for a
    // cidade inteira ou vier acentuado (Pará).
    if (phrase === 'para' && text.trim() !== 'para' && !/pará/i.test(raw)) continue;
    if (phrase && text.includes(' ' + phrase + ' ')) return s;
  }
  // Sigla: só em maiúsculas no texto original (RJ, SP) ou depois de
  // separador no fim (Niterói - rj / Campinas/sp), pra palavra comum ("se",
  // "to", "ma") nao virar estado sem querer.
  const upper = raw.match(/(?<![A-Za-zÀ-ÿ])([A-Z]{2})(?![A-Za-zÀ-ÿ])/g) || [];
  const afterSep = [...raw.matchAll(/[-/,]\s*([A-Za-z]{2})\s*[.!)]?\s*$/g)].map((m) => m[1].toUpperCase());
  for (const token of [...upper, ...afterSep]) {
    const s = stateBorderByUf(token);
    if (s) return s;
  }
  return null;
}
function storedStateBordersOf(u) {
  if (!u || !Array.isArray(u.ownedStateBorders)) return [];
  return [...new Set(u.ownedStateBorders.filter((uf) => stateBorderByUf(uf)))];
}
function ownedStateBordersOf(u) {
  if (hasFullAccess(u)) return STATE_BORDERS.map((s) => s.uf);
  // Única: só a primeira (região do cadastro) vale, mesmo que uma
  // conta antiga tenha acumulado outras antes da regra.
  return storedStateBordersOf(u).slice(0, 1);
}
// A borda do cadastro (a única) da pessoa; dono/Ana não têm uma só.
function registrationStateBorderOf(u) {
  if (hasFullAccess(u)) return null;
  return ownedStateBordersOf(u)[0] || null;
}
// Presente automático ÚNICO: a primeira cidade com estado reconhecido
// libera a borda daquela região pra sempre, já coloca em uso e TRAVA —
// mudar a cidade depois não libera outra. Conta antiga com cidade já
// preenchida ganha na primeira leitura do perfil; quem já acumulou
// mais de uma mantém só a primeira (as outras saem da conta, e se a
// em uso era uma delas, volta pra primeira). Dono/Ana já têm todas:
// nada a presentear, acumular nem trocar sozinho.
function ensureStateBorderGift(u) {
  if (!u || hasFullAccess(u)) return null;
  const stored = storedStateBordersOf(u);
  if (stored.length) {
    const first = stored[0];
    let changed = false;
    if (!Array.isArray(u.ownedStateBorders)
        || u.ownedStateBorders.length !== 1 || u.ownedStateBorders[0] !== first) {
      u.ownedStateBorders = [first];
      changed = true;
    }
    if (u.chosenStateBorder && u.chosenStateBorder !== first
        && stored.includes(u.chosenStateBorder)) {
      u.chosenStateBorder = first;
      changed = true;
    }
    if (changed) saveDb();
    return null; // já tem a sua: cidade nova não presenteia outra
  }
  const detected = detectStateFromCity(u.city);
  if (!detected) return null;
  u.ownedStateBorders = [detected.uf];
  u.chosenStateBorder = detected.uf;
  saveDb();
  return detected;
}
function chosenStateBorderOf(u) {
  const uf = u && typeof u.chosenStateBorder === 'string' ? u.chosenStateBorder : null;
  if (!uf || !stateBorderByUf(uf)) return null;
  return ownedStateBordersOf(u).includes(uf) ? uf : null;
}
function stateBorderOf(u) {
  ensureStateBorderGift(u);
  return chosenStateBorderOf(u);
}
function todayKey(at = new Date()) {
  // Data do dia em America/Sao_Paulo (YYYY-MM-DD), para a virada das missões.
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(at);
  const get = (t) => parts.find((p) => p.type === t).value;
  return `${get('year')}-${get('month')}-${get('day')}`;
}
function freshDaily(date, userLevel = LEVELS.length) {
  return {
    date, photos: 0, status: 0, friends: 0, chatContacts: [], call: 0,
    missionIds: dailyMissionsFor(date, userLevel).map((m) => m.id),
    progress: {}, progressKeys: {},
    completed: {}, pointsToday: 0,
  };
}
function ensureDaily(u) {
  ensureOwnerLevel(u);
  if (!Array.isArray(u.pendingToasts)) u.pendingToasts = [];
  const today = todayKey();
  if (!u.missions || typeof u.missions !== 'object' || u.missions.date !== today) {
    u.missions = freshDaily(today, levelForPoints(u.points).level);
  }
  // Formato antigo/parcial das missões: completa o que faltar em vez de quebrar.
  const d = u.missions;
  for (const k of ['photos', 'status', 'friends', 'call', 'pointsToday']) {
    if (typeof d[k] !== 'number' || !(d[k] >= 0)) d[k] = 0;
  }
  if (!Array.isArray(d.chatContacts)) d.chatContacts = [];
  if (!d.completed || typeof d.completed !== 'object') d.completed = {};
  if (!d.progress || typeof d.progress !== 'object' || Array.isArray(d.progress)) d.progress = {};
  if (!d.progressKeys || typeof d.progressKeys !== 'object' || Array.isArray(d.progressKeys)) {
    d.progressKeys = {};
  }
  for (const [action, value] of Object.entries(d.progress)) {
    if (typeof value !== 'number' || !(value >= 0)) delete d.progress[action];
  }
  for (const [action, keys] of Object.entries(d.progressKeys)) {
    if (!Array.isArray(keys)) { delete d.progressKeys[action]; continue; }
    d.progressKeys[action] = [...new Set(keys.filter((k) => typeof k === 'string' && k))].slice(0, 200);
  }
  // Lista do dia guardada na conta: se o catálogo mudar num deploy no
  // meio do dia, a pessoa não troca de missão no meio do caminho.
  // São 6 pra todo mundo (uma de cada nível); lista antiga com menos
  // (formato por nível alcançado) completa as que faltam no mesmo dia,
  // preservando progresso e missões já concluídas.
  const expectedIds = dailyMissionsFor(d.date).map((m) => m.id);
  const validIds = Array.isArray(d.missionIds)
    && d.missionIds.length >= 1
    && d.missionIds.length <= DAILY_MISSION_COUNT
    && new Set(d.missionIds).size === d.missionIds.length
    && d.missionIds.every((missionId, i) => {
      const m = missionById(missionId);
      return m && m.slot === i;
    });
  if (validIds && d.missionIds.length < expectedIds.length) {
    d.missionIds = [...d.missionIds, ...expectedIds.slice(d.missionIds.length)];
  } else if (validIds && d.missionIds.length > expectedIds.length) {
    d.missionIds = d.missionIds.slice(0, expectedIds.length);
  }
  if (!validIds) {
    d.missionIds = expectedIds;
    // Migração do formato antigo (lista fixa) no mesmo dia: aproveita
    // o progresso já feito hoje em vez de zerar a pessoa.
    const migrated = {
      login: d.completed.login ? 1 : 0,
      photo: d.photos, status: d.status, friends: d.friends,
      chatPeople: d.chatContacts.length, videoCall: d.call,
    };
    for (const [action, value] of Object.entries(migrated)) {
      if (value > 0 && !(d.progress[action] > 0)) d.progress[action] = value;
    }
    if (d.chatContacts.length && !d.progressKeys.chatPeople) {
      d.progressKeys.chatPeople = d.chatContacts.filter((k) => !String(k).startsWith('group:'));
    }
  }
  return d;
}
function todaysMissions(u) {
  const d = ensureDaily(u);
  return d.missionIds.map(missionById).filter(Boolean);
}
function missionProgress(u, m) {
  const d = ensureDaily(u);
  if (d.completed[m.id]) return m.goal;
  return Math.min(d.progress[m.action] || 0, m.goal);
}
// Registra uma ação do dia e completa a missão de hoje se bater a
// meta. uniqueKey: a mesma pessoa/postagem/grupo não conta duas vezes
// (anti-farm). Ação fora da lista de hoje só guarda progresso do dia,
// sem pontuar — amanhã a lista é outra e o progresso zera.
function recordDailyAction(u, action, amount = 1, uniqueKey = null) {
  if (!u || !action) return false;
  const d = ensureDaily(u);
  if (uniqueKey !== null && uniqueKey !== undefined) {
    const key = String(uniqueKey).slice(0, 160);
    if (!key) return false;
    if (!Array.isArray(d.progressKeys[action])) d.progressKeys[action] = [];
    if (d.progressKeys[action].includes(key)) return false;
    d.progressKeys[action].push(key);
  }
  const inc = typeof amount === 'number' && amount > 0 ? amount : 1;
  d.progress[action] = (d.progress[action] || 0) + inc;
  let completedAny = false;
  // Mais de uma passada: completar pode subir o nível e liberar uma
  // missão nova cuja ação já foi feita hoje.
  for (let pass = 0; pass < MISSION_SLOTS.length; pass++) {
    let completedThisPass = false;
    for (const m of todaysMissions(u)) {
      if (m.action === action && d.progress[action] >= m.goal) {
        if (completeMission(u, m.id)) { completedAny = true; completedThisPass = true; }
      }
    }
    if (!completedThisPass) break;
  }
  saveDb();
  return completedAny;
}
function missionsPayload(u) {
  const d = ensureDaily(u);
  const lvl = levelForPoints(u.points);
  return {
    date: d.date,
    points: u.points,
    level: lvl.level,
    levelName: lvl.name,
    nextLevel: lvl.next ? { level: lvl.next.level, name: lvl.next.name, points: lvl.next.points } : null,
    pointsToNext: lvl.pointsToNext,
    border: borderLevelOf(u),
    chosenBorder: chosenBorderOf(u),
    stateBorder: stateBorderOf(u),
    chosenStateBorder: chosenStateBorderOf(u),
    ownedStateBorders: ownedStateBordersOf(u),
    registrationStateBorder: registrationStateBorderOf(u),
    stateBordersUnlocked: hasFullAccess(u),
    // Borda influencer 👑✨: em uso, escolhida e maior desbloqueada.
    influencerBorder: influencerBorderOf(u),
    chosenInfluencerBorder: chosenInfluencerBorderOf(u),
    influencerBorderUnlocked: influencerBorderUnlockedLevel(u),
    premiumBorder: premiumBorderOf(u),
    chosenPremiumBorder: chosenPremiumBorderOf(u),
    ownedBorders: ownedBordersOf(u),
    premiumBordersUnlocked: hasFullAccess(u),
    photoEffectsUnlocked: hasAllPhotoEffects(u),
    ownedPhotoEffects: ownedPhotoEffectsOf(u),
    background: backgroundOf(u),
    ownedBackgrounds: ownedBackgroundsOf(u),
    backgroundsUnlocked: hasFullAccess(u),
    ownedPremiumEmojis: ownedPremiumEmojisOf(u),
    premiumEmojisUnlocked: hasFullAccess(u),
    ownedWinks: ownedWinksOf(u),
    winksUnlocked: hasFullAccess(u),
    ownedStickerKits: ownedStickerKitsOf(u),
    ownedSignos: ownedSignosOf(u),
    // Cliente destrava pastas pagas/signos na lista e na Loja (Sussu).
    premiumStickersUnlocked: hasAllPremiumStickers(u),
    musicTheme: musicThemeOf(u),
    ownedMusicThemes: ownedMusicThemesOf(u),
    musicThemesUnlocked: hasFullAccess(u),
    musicThemeMissions: musicThemeMissionsPayload(u),
    ringtone: ringtoneOf(u),
    ownedRingtones: ownedRingtonesOf(u),
    ringtonesUnlocked: hasFullAccess(u),
    cardFrame: cardFrameOf(u),
    ownedCardFrames: ownedCardFramesOf(u),
    unlockedCardFrames: unlockedCardFrames(u),
    cardFramesUnlocked: hasFullAccess(u),
    followersCount: followersCountOf(u.id),
    followingCount: followingCountOf(u.id),
    followerPoints: followerPointsOf(u.id),
    followerPointsEach: FOLLOWER_POINTS_EACH,
    // Tabela de recompensas pública: tantos seguidores = tal moldura.
    cardFrameMilestones: CARD_FRAMES.filter((f) => f.premium)
      .map((f) => ({ id: f.id, label: f.label, followers: f.followers, price: f.price })),
    nameBar: nameBarOf(u),
    ownedNameBars: ownedNameBarsOf(u),
    unlockedNameBars: unlockedNameBars(u),
    nameBarsUnlocked: hasFullAccess(u),
    fullAccessUnlocked: hasFullAccess(u),
    vip: isVipAccount(u), // 👑 carta VIP (liberação total)
    vipPermanent: hasPermanentFullAccess(u),
    vipPaidUntil: vipPaidActive(u) ? u.vipPaidUntil : null,
    vipDaysLeft: vipDaysLeft(u),
    invite: invitePayload(u),
    animalEffects: animalEffectsPayload(u), // 🐾 progresso dos bichos
    primaveraMission: primaveraMissionPayload(u), // 🌸 pacote por missão, não vende
    pointsToday: d.pointsToday,
    maxPointsToday: maxPointsTodayFor(u),
    missionRewards: missionRewardsPayload(u), // 🏅 recompensas únicas já suas (x/48)
    missionCycleDays: MISSION_CYCLE_DAYS,
    missions: todaysMissions(u).map((m) => ({
      id: m.id, icon: m.icon, title: m.title, points: m.points, goal: m.goal,
      minLevel: m.minLevel, reward: missionRewardPayload(u, m),
      progress: missionProgress(u, m), done: !!d.completed[m.id],
    })),
  };
}
// Concede a missão uma única vez por dia. Avisa na hora via WebSocket se
// a pessoa estiver online; se estiver offline, guarda o aviso para o
// próximo GET /api/missions (toast ao completar / ao subir de nível).
function completeMission(u, missionId) {
  if (!u) return false;
  const d = ensureDaily(u);
  const mission = missionById(missionId);
  // Só missão da lista de HOJE pontua (6 pra todo mundo, uma de
  // cada classificação de nível; a classificação não trava ninguém).
  if (!mission || !d.missionIds.includes(missionId) || d.completed[missionId]) return false;
  if ((d.progress[mission.action] || 0) < mission.goal) return false;
  const before = levelForPoints(u.points).level;
  // Teto do dia: 60 pontos pra todo mundo, mesmo na troca de
  // formato/deploy no meio do dia.
  const awarded = Math.max(0, Math.min(mission.points, maxPointsTodayFor(u) - d.pointsToday));
  d.completed[missionId] = true;
  d.pointsToday += awarded;
  u.points += awarded;
  // Recompensa única 🏅: medalha + bônus inteiro só na primeira
  // conclusão desta missão na vida da conta. Repetida (outro dia):
  // pontos da missão + metade do bônus em chamas, sem repetir o
  // prêmio. Vale uma vez por dia, como a própria missão.
  if (!u.missionRewards || typeof u.missionRewards !== 'object' || Array.isArray(u.missionRewards)) u.missionRewards = {};
  const rewardAlreadyEarned = !!u.missionRewards[missionId];
  let rewardGranted = null;
  let rewardRepeatFlames = 0;
  if (!rewardAlreadyEarned) {
    u.missionRewards[missionId] = now();
    u.missionRewardFlames = missionRewardFlamesOf(u) + mission.rewardFlames;
    rewardGranted = { icon: mission.reward.icon, label: mission.reward.label, flames: mission.rewardFlames };
  } else {
    rewardRepeatFlames = Math.max(1, Math.floor(mission.rewardFlames / 2));
    u.missionRewardFlames = missionRewardFlamesOf(u) + rewardRepeatFlames;
  }
  const lvl = levelForPoints(u.points);
  const leveledUp = lvl.level > before ? { level: lvl.level, name: lvl.name } : null;
  const notice = {
    completedMission: { id: mission.id, icon: mission.icon, title: mission.title, points: awarded, rewardGranted, rewardAlreadyEarned, rewardRepeatFlames },
    leveledUp,
  };
  if (online.has(u.id)) {
    sendTo(u.id, { type: 'missions:update', ...notice, missions: missionsPayload(u) });
  } else {
    u.pendingToasts.push(notice);
  }
  // Grava na hora: pontos + prêmio único não podem se perder se o
  // servidor gratuito dormir/restartar logo depois (debounce).
  saveDbNow();
  if (leveledUp) broadcastPresence(u.id); // contatos veem a borda nova
  return true;
}
// Entrar no app hoje (login, cadastro, sessão restaurada ou buscar missões).
function touchLogin(u) {
  recordDailyAction(u, 'login', 1, ensureDaily(u).date);
  recordAnimalStat(u, 'loginDays', todayKey()); // 🐼 panda
}

// ---------- Convite / bonificação por divulgação 🎁 ----------
// Ideia do wilton (2026-12-10): quem ajuda a divulgar o ChamaAí ganha
// bonificação por encaminhamento. Cada conta tem código/link próprio
// (?convite=CODIGO); quem cria conta pelo link entra como indicado e,
// ao confirmar (conta criada e já entra), quem convidou ganha +30
// pontos e o indicado +15 extras além das boas-vindas. Anti-fraude:
// um convite por conta nova (só no cadastro), auto-convite não vale,
// código inválido não gera bônus e repetir não duplica (e-mail único).
// Marcos de divulgação liberam pastas de missão: 5 convidados = Gato,
// 10 = Cachorro, 20 = Menina. Dono e Ana: tudo liberado como sempre,
// e os pontos de convite deles também contam normalmente.
const INVITE_POINTS_INVITER = 30;
const INVITE_POINTS_INVITED = 15;
const INVITE_MILESTONES = [
  { count: 5, kit: 'gato', label: '🐱 Gato' },
  { count: 10, kit: 'cachorro', label: '🐶 Cachorro' },
  { count: 20, kit: 'menina', label: '💖 Menina' },
];
const INVITE_CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // sem 0/O/1/I/L
function cleanInviteCode(v) {
  return typeof v === 'string' ? v.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 16) : '';
}
function ensureInviteCode(u) {
  if (!u || typeof u.id !== 'string') return '';
  const current = cleanInviteCode(u.inviteCode);
  if (current && !db.users.some((x) => x && x.id !== u.id && cleanInviteCode(x.inviteCode) === current)) {
    if (u.inviteCode !== current) { u.inviteCode = current; saveDb(); }
    return current;
  }
  let code = '';
  do {
    code = Array.from(crypto.randomBytes(8),
      (b) => INVITE_CODE_ALPHABET[b % INVITE_CODE_ALPHABET.length]).join('');
  } while (db.users.some((x) => x && cleanInviteCode(x.inviteCode) === code));
  u.inviteCode = code;
  saveDb();
  return code;
}
function inviterByCode(code) {
  const cleanCode = cleanInviteCode(code);
  if (!cleanCode) return null;
  return db.users.find((u) => u && cleanInviteCode(u.inviteCode) === cleanCode) || null;
}
function invitedCountOf(uid) {
  if (!uid || !Array.isArray(db.users)) return 0;
  return db.users.filter((u) => u && u.invitedById === uid && u.inviteRewarded === true).length;
}
function inviteUnlockedKits(u) {
  if (!u) return [];
  const count = invitedCountOf(u.id);
  return INVITE_MILESTONES.filter((m) => count >= m.count).map((m) => m.kit);
}
function invitePayload(u) {
  const count = invitedCountOf(u && u.id);
  const next = INVITE_MILESTONES.find((m) => count < m.count) || null;
  return {
    code: ensureInviteCode(u),
    invitedCount: count,
    pointsPerInvite: INVITE_POINTS_INVITER,
    pointsForInvited: INVITE_POINTS_INVITED,
    unlockedKits: inviteUnlockedKits(u),
    unlockedCardFrames: unlockedCardFrames(u),
    unlockedNameBars: unlockedNameBars(u),
    // Tabela de recompensas (visível pra todos): barras por convites,
    // molduras por seguidores.
    cardFrameMilestones: CARD_FRAMES.filter((f) => f.premium)
      .map((f) => ({ id: f.id, label: f.label, followers: f.followers, price: f.price })),
    followersCount: followersCountOf(u.id),
    nameBarMilestones: NAME_BARS.filter((f) => f.premium && !f.shopOnly)
      .map((f) => ({ id: f.id, label: f.label, count: f.invites, unlocked: count >= f.invites })),
    milestones: INVITE_MILESTONES.map((m) => ({ ...m, unlocked: count >= m.count })),
    // Bordas de influencer 👑✨ (só VIP): tabela pública da numeração
    // pra suar (10/25/50/100/250/500 convidados), com o que já abriu.
    influencerBorders: INFLUENCER_BORDERS.map((b) => ({
      ...b, unlocked: influencerBorderUnlockedLevel(u, count) >= b.level,
    })),
    influencerBorderUnlocked: influencerBorderUnlockedLevel(u, count),
    influencerBorder: influencerBorderOf(u, count),
    nextMilestone: next ? { ...next, missing: next.count - count } : null,
  };
}
// Credita a bonificação dos dois lados uma única vez, no cadastro do
// indicado. Retorna o marco atingido (se este convite fechou um marco).
function rewardInvite(inviter, invited) {
  if (!inviter || !invited || inviter.id === invited.id || invited.inviteRewarded) return null;
  invited.invitedById = inviter.id;
  invited.inviteRewarded = true;
  if (typeof inviter.points !== 'number' || !(inviter.points >= 0)) inviter.points = 0;
  const beforeLevel = levelForPoints(inviter.points).level;
  inviter.points += INVITE_POINTS_INVITER;
  const count = invitedCountOf(inviter.id);
  const milestone = INVITE_MILESTONES.find((m) => m.count === count) || null;
  const frameMilestone = NAME_BARS.find((f) => f.premium && !f.shopOnly && f.invites === count) || null;
  // Borda influencer 👑✨: VIP que fecha a numeração ganha o nível na
  // hora (dono/Ana já têm o máximo, não precisam de aviso).
  const influencerBorder = (isVipAccount(inviter) && !isOwnerAccount(inviter)
      && fullAccessKeyOf(inviter) !== 'ana')
    ? INFLUENCER_BORDERS.find((b) => b.invites === count) || null : null;
  const lvl = levelForPoints(inviter.points);
  const notice = {
    inviteReward: {
      nickname: typeof invited.nickname === 'string' ? invited.nickname : '',
      points: INVITE_POINTS_INVITER,
      invitedCount: count,
      milestone: milestone ? { ...milestone } : null,
      frameMilestone: frameMilestone
        ? { id: frameMilestone.id, label: frameMilestone.label, count: frameMilestone.invites } : null,
      influencerBorder: influencerBorder ? { ...influencerBorder } : null,
    },
    leveledUp: lvl.level > beforeLevel ? { level: lvl.level, name: lvl.name } : null,
  };
  if (!Array.isArray(inviter.pendingToasts)) inviter.pendingToasts = [];
  if (online.has(inviter.id)) {
    sendTo(inviter.id, { type: 'missions:update', ...notice, missions: missionsPayload(inviter) });
  } else {
    inviter.pendingToasts.push(notice);
  }
  if (notice.leveledUp || influencerBorder) broadcastPresence(inviter.id);
  saveDb();
  return milestone;
}

// ---------- Chamas 🔥 (curtida da música) ----------
// A chama é a curtida: contato aceito aperta 🔥 na música que a pessoa
// está ouvindo. No perfil de quem recebeu fica a numeração de chamas e
// a lista de quem curtiu. Anti-spam: a mesma pessoa não conta duas
// vezes para a mesma música da mesma pessoa no mesmo dia.
function flamesReceivedCount(uid) {
  if (!Array.isArray(db.flames)) return 0;
  return db.flames.filter((x) => x && x.toId === uid).length;
}
function flameSongKey(song) {
  return (typeof song === 'string' ? song : '').trim().toLowerCase().replace(/\s+/g, ' ');
}
function publicFlame(x) {
  const from = userById(x.fromId);
  return {
    id: x.id,
    from: from ? publicProfile(from) : null,
    song: typeof x.song === 'string' ? x.song : '',
    kind: typeof x.kind === 'string' ? x.kind : '',
    giftId: typeof x.giftId === 'string' ? x.giftId : '',
    createdAt: x.createdAt,
  };
}


// ---------- Signo do zodíaco ✨ (presente, ideia do wilton) ----------
// A arte realista do signo da pessoa é PRESENTE como foto de perfil:
// informou dia/mês de nascimento (opcional, privado), ganha a foto do
// SEU signo. Nem tudo bonito é pago — fundos de signos seguem Premium
// e as figurinhas de signos são por unidade na Loja; a foto e a
// figurinha do próprio signo são presente
// signo é presente. Dono e Ana: todos liberados.
const ZODIAC = [
  { id: 'capricornio', name: 'Capricórnio', emoji: '♑', from: [12, 22], to: [1, 19] },
  { id: 'aquario', name: 'Aquário', emoji: '♒', from: [1, 20], to: [2, 18] },
  { id: 'peixes', name: 'Peixes', emoji: '♓', from: [2, 19], to: [3, 20] },
  { id: 'aries', name: 'Áries', emoji: '♈', from: [3, 21], to: [4, 19] },
  { id: 'touro', name: 'Touro', emoji: '♉', from: [4, 20], to: [5, 20] },
  { id: 'gemeos', name: 'Gêmeos', emoji: '♊', from: [5, 21], to: [6, 20] },
  { id: 'cancer', name: 'Câncer', emoji: '♋', from: [6, 21], to: [7, 22] },
  { id: 'leao', name: 'Leão', emoji: '♌', from: [7, 23], to: [8, 22] },
  { id: 'virgem', name: 'Virgem', emoji: '♍', from: [8, 23], to: [9, 22] },
  { id: 'libra', name: 'Libra', emoji: '♎', from: [9, 23], to: [10, 22] },
  { id: 'escorpiao', name: 'Escorpião', emoji: '♏', from: [10, 23], to: [11, 21] },
  { id: 'sagitario', name: 'Sagitário', emoji: '♐', from: [11, 22], to: [12, 21] },
];
const DAYS_IN_MONTH = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
// Aceita {birthDay, birthMonth} ou {birthDate: 'DD/MM'}; null/'' limpa.
// Retorna {day, month}, null (limpar) ou undefined (não veio no corpo).
// Lança Error com mensagem pt-BR se a data for inválida.
// "5/9" e "05/09" são a mesma data guardada (comparação sem revalidar).
function formatBirthKey(v) {
  const m = typeof v === 'string' ? v.trim().match(/^(\d{1,2})\/(\d{1,2})$/) : null;
  return m ? m[1].padStart(2, '0') + '/' + m[2].padStart(2, '0') : '';
}
function parseBirth(body) {
  if (!body || (body.birthDay === undefined && body.birthMonth === undefined && body.birthDate === undefined)) return undefined;
  if (body.birthDate === null || body.birthDate === '') return null;
  let day = body.birthDay, month = body.birthMonth;
  if (typeof body.birthDate === 'string' && body.birthDate.trim()) {
    const m = body.birthDate.trim().match(/^(\d{1,2})\/(\d{1,2})$/);
    if (!m) throw new Error('Data de nascimento inválida. Use dia/mês, ex.: 15/08.');
    day = Number(m[1]); month = Number(m[2]);
  }
  if ((day === null || day === '') && (month === null || month === '')) return null;
  day = Number(day); month = Number(month);
  if (!Number.isInteger(day) || !Number.isInteger(month) || month < 1 || month > 12
      || day < 1 || day > DAYS_IN_MONTH[month - 1]) {
    throw new Error('Data de nascimento inválida. Use dia/mês, ex.: 15/08.');
  }
  return { day, month };
}
function zodiacFor(day, month) {
  if (!day || !month) return null;
  const v = month * 100 + day;
  for (const z of ZODIAC) {
    const a = z.from[0] * 100 + z.from[1], b = z.to[0] * 100 + z.to[1];
    if (a <= b ? (v >= a && v <= b) : (v >= a || v <= b)) return z;
  }
  return null;
}
function zodiacOf(u) {
  const z = u ? zodiacFor(u.birthDay, u.birthMonth) : null;
  return z ? { id: z.id, name: z.name, emoji: z.emoji, file: `sticker-signo-${z.id}.webp` } : null;
}
// Foto de perfil do signo: só o PRÓPRIO signo é presente.
function canUseZodiacAvatar(u, signId) {
  if (!ZODIAC.some((z) => z.id === signId)) return false;
  if (hasFullAccess(u)) return true;
  const mine = zodiacOf(u);
  return !!mine && mine.id === signId;
}

// Perfil público: NUNCA inclui e-mail, coordenadas nem data de nascimento.
// "Ouvindo agora" só vai para contato mútuo aceito (includeNowPlaying),
// para aparecer na lista de contatos/perfil — nunca na videochamada,
// no radar ou para pedido pendente, senão o áudio interfere na conversa.
// Avatar guardado só vale se for foto base64 de verdade, emoji com
// conteúdo ou signo válido; qualquer outra coisa (foto cortada,
// 'emoji:' vazio, signo inventado) vira '' e o cliente mostra a
// inicial do apelido — nunca círculo vazio.
function cleanAvatar(u) {
  const a = u && typeof u.avatar === 'string' ? u.avatar.trim() : '';
  if (!a || a.length > MAX_AVATAR_CHARS) return '';
  if (/^data:image\/(png|jpe?g|webp|gif);base64,[A-Za-z0-9+/=\s]+$/.test(a) && a.length > 100) return a;
  if (a.startsWith('emoji:') && a.slice(6).trim()) return a.slice(0, 24);
  if (a.startsWith('signo:') && ZODIAC.some((z) => z.id === a.slice(6))) return a;
  return '';
}
// Capa do perfil (wilton, 2026-12-10): foto própria livre pra todos,
// capa básica de troca por chamas 🔁 ou o pôr-do-sol padrão.
// Foto só vale se for imagem base64 de verdade (JPG/PNG/WebP) dentro
// do teto.
function cleanCoverPhoto(u) {
  const c = u && typeof u.coverPhoto === 'string' ? u.coverPhoto.trim() : '';
  if (!c || c.length > MAX_COVER_CHARS) return '';
  return (/^data:image\/(png|jpe?g|webp);base64,[A-Za-z0-9+/=\s]+$/.test(c) && c.length > 100) ? c : '';
}
function coverBackgroundOf(u) {
  const bg = u ? coverById(u.coverBackground) : null;
  return (bg && canUseCoverBackground(u, bg)) ? bg.id : '';
}
function publicProfile(u, includeNowPlaying = false, viewerId = null, includeCoverPhoto = false) {
  if (!u) return null;
  ensureOwnerLevel(u);
  const invitedCount = invitedCountOf(u.id);
  return {
    id: typeof u.id === 'string' ? u.id : String(u.id ?? ''),
    nickname: typeof u.nickname === 'string' ? u.nickname.slice(0, 80) : '',
    nameColor: NAME_COLORS.includes(u.nameColor) ? u.nameColor : '',
    phrase: typeof u.phrase === 'string' ? u.phrase.slice(0, 200) : '',
    // Cidade 📍 (wilton, 2026-12-10): opcional, a pessoa escreve e
    // escolhe mostrar — igual à amostra (ex.: Rio de Janeiro, Vitória).
    // Só o texto que ela escreveu; nunca coordenada/localização real.
    city: u.showCity === false ? '' : (typeof u.city === 'string' ? u.city.slice(0, 60) : ''),
    // Foto antiga acima do teto nao entra: resposta gigante pode falhar
    // no celular/proxy e esvaziar a lista inteira por causa de um contato.
    avatar: cleanAvatar(u),
    // Capa do perfil: o fundo (leve) vai sempre; a foto (base64
    // grande) só quando pedida — perfil aberto e próprio perfil —,
    // nunca na lista de contatos/radar/chamada.
    coverBackground: coverBackgroundOf(u),
    coverPhoto: includeCoverPhoto ? cleanCoverPhoto(u) : '',
    status: online.has(u.id) ? (STATUSES.includes(u.status) ? u.status : 'online') : 'offline',
    online: online.has(u.id),
    // Pontuação é PRIVADA (regra do wilton): público/contatos NÃO
    // veem quantos pontos o outro tem — só nível/borda visuais.
    // Os pontos só aparecem no próprio perfil e nas missões.
    level: levelForPoints(u.points).level,
    levelName: levelForPoints(u.points).name,
    // Borda em uso (escolhida ou automática), separada do nível real:
    // o selo "Nv X" continua mostrando o nível de verdade.
    border: borderLevelOf(u),
    borderName: LEVELS[borderLevelOf(u) - 1].name,
    // Borda do estado em uso 🇧🇷 (brinde da cidade): só a sigla/nome,
    // nunca localização real. Cidade oculta nao esconde a borda que a
    // pessoa escolheu mostrar na foto.
    stateBorder: stateBorderOf(u),
    stateBorderName: stateBorderOf(u) ? stateBorderByUf(stateBorderOf(u)).name : '',
    // Carta VIP 👑: selo público de quem tem liberação total
    // (divulgador/influenciador; dono/Ana também mostram).
    vip: isVipAccount(u),
    // Borda influencer em uso 👑✨ (só VIP, por divulgação): nível e
    // nome pra coroa em relevo brilhosa na foto. 0 = nenhuma.
    influencerBorder: influencerBorderOf(u, invitedCount),
    influencerBorderName: influencerBorderOf(u, invitedCount)
      ? influencerBorderByLevel(influencerBorderOf(u, invitedCount)).name : '',
    // Borda Premium em uso 🏎️👑 (pacote Carros Premium): só o id/nome.
    premiumBorder: premiumBorderOf(u),
    premiumBorderName: premiumBorderOf(u)
      ? premiumBorderById(premiumBorderOf(u)).label : '',
    flames: flamesReceivedCount(u.id),
    invitedCount, // selo/contador de convidados 🎁
    // Moldura do cartão + barra do nome em uso: o contato vê o efeito.
    cardFrame: cardFrameOf(u),
    nameBar: nameBarOf(u),
    // Seguidores 👥: contador público + se quem está vendo já segue.
    followersCount: followersCountOf(u.id),
    followingCount: followingCountOf(u.id),
    isFollowing: viewerId ? isFollowing(viewerId, u.id) : false,
    // Sino 🔔: só o estado do sino de QUEM VÊ (nunca o dos outros).
    bellOn: viewerId ? bellOn(viewerId, u.id) : false,
    isContact: viewerId ? areContacts(viewerId, u.id) : false,
    // Relação de contato com quem está vendo (botão Adicionar na
    // chamada/perfil): accepted | pending-out | pending-in | null.
    // Nunca expõe e-mail.
    ...(() => {
      if (!viewerId || viewerId === u.id) return { contactStatus: null, contactFriendshipId: null };
      const f = friendshipBetween(viewerId, u.id);
      if (!f) return { contactStatus: null, contactFriendshipId: null };
      return {
        contactStatus: f.status === 'accepted' ? 'accepted'
          : (f.fromId === viewerId ? 'pending-out' : 'pending-in'),
        contactFriendshipId: f.id,
      };
    })(),
    nowPlaying: includeNowPlaying && u.showNowPlaying && typeof u.nowPlaying === 'string'
      ? u.nowPlaying.slice(0, 200) : '',
    // Signo ✨: só o signo derivado (emoji/nome/arte), NUNCA a data de
    // nascimento — e só para contato mútuo aceito (mesmo portão do
    // "ouvindo agora"): radar, pendente e chamada não recebem.
    zodiac: includeNowPlaying ? zodiacOf(u) : null,
  };
}
function ownProfile(u) {
  return {
    ...publicProfile(u),
    // Meus pontos: só eu vejo (perfil próprio/missões).
    points: (typeof u.points === 'number' && Number.isFinite(u.points)) ? u.points : 0,
    followerPoints: followerPointsOf(u.id),
    followerPointsEach: FOLLOWER_POINTS_EACH,
    email: u.email,
    // Tutorial de boas-vindas 🎓: só conta nova (contas antigas, sem a
    // marca, nunca veem). Some da conta quando a pessoa fecha o tutorial.
    tutorialPending: !!u.needsTutorial,
    status: STATUSES.includes(u.status) ? u.status : 'online',
    nowPlaying: u.nowPlaying || '',
    showNowPlaying: u.showNowPlaying !== false,
    city: u.city || '',
    showCity: u.showCity !== false,
    radarOptIn: !!u.radarOptIn,
    chosenBorder: chosenBorderOf(u),
    stateBorder: stateBorderOf(u),
    chosenStateBorder: chosenStateBorderOf(u),
    chosenInfluencerBorder: chosenInfluencerBorderOf(u),
    influencerBorderUnlocked: influencerBorderUnlockedLevel(u),
    chosenPremiumBorder: chosenPremiumBorderOf(u),
    ownedBorders: ownedBordersOf(u),
    premiumBordersUnlocked: hasFullAccess(u),
    ownedStateBorders: ownedStateBordersOf(u),
    registrationStateBorder: registrationStateBorderOf(u),
    detectedState: (() => { const d = detectStateFromCity(u.city); return d ? d.uf : null; })(),
    stateBordersUnlocked: hasFullAccess(u),
    // Cliente usa para destravar o seletor de efeitos (dono/Ana/Jó).
    photoEffectsUnlocked: hasAllPhotoEffects(u),
    ownedPhotoEffects: ownedPhotoEffectsOf(u),
    background: backgroundOf(u),
    ownedBackgrounds: ownedBackgroundsOf(u),
    backgroundsUnlocked: hasFullAccess(u),
    coverPhoto: cleanCoverPhoto(u),
    coverBackground: coverBackgroundOf(u),
    // Troca de chamas 🔁: saldo e capas trocadas são PRIVADOS —
    // só no próprio perfil, nunca no público/contatos.
    flameBalance: flameBalanceOf(u),
    flamesSpent: flamesSpentOf(u),
    ownedCovers: ownedCoversOf(u),
    ownedPremiumEmojis: ownedPremiumEmojisOf(u),
    premiumEmojisUnlocked: hasFullAccess(u),
    ownedWinks: ownedWinksOf(u),
    winksUnlocked: hasFullAccess(u),
    ownedStickerKits: ownedStickerKitsOf(u),
    ownedSignos: ownedSignosOf(u),
    // Cliente destrava pastas pagas/signos na lista e na Loja (Sussu).
    premiumStickersUnlocked: hasAllPremiumStickers(u),
    musicTheme: musicThemeOf(u),
    ownedMusicThemes: ownedMusicThemesOf(u),
    musicThemesUnlocked: hasFullAccess(u),
    musicThemeMissions: musicThemeMissionsPayload(u),
    ringtone: ringtoneOf(u),
    ownedRingtones: ownedRingtonesOf(u),
    ringtonesUnlocked: hasFullAccess(u),
    cardFrame: cardFrameOf(u),
    ownedCardFrames: ownedCardFramesOf(u),
    unlockedCardFrames: unlockedCardFrames(u),
    cardFramesUnlocked: hasFullAccess(u),
    nameBar: nameBarOf(u),
    ownedNameBars: ownedNameBarsOf(u),
    unlockedNameBars: unlockedNameBars(u),
    nameBarsUnlocked: hasFullAccess(u),
    // Cliente usa para não mostrar cadeado nenhum (dono e Ana).
    fullAccessUnlocked: hasFullAccess(u),
    vipPermanent: hasPermanentFullAccess(u),
    vipPaidUntil: vipPaidActive(u) ? u.vipPaidUntil : null,
    vipDaysLeft: vipDaysLeft(u),
    // Base do dono 👑 (wilton, 2026-12-10): SÓ a conta do dono,
    // nem a Ana. Cliente só mostra a aba 👑 Base com isto true; o
    // servidor nega o endpoint pra qualquer outra conta.
    isOwner: isOwnerAccount(u),
    animalEffects: animalEffectsPayload(u), // 🐾 só no próprio perfil
    primaveraMission: primaveraMissionPayload(u),
    invite: invitePayload(u),
    // Data de nascimento é PRIVADA: só no próprio perfil, nunca no público.
    birthDay: u.birthDay || null,
    birthMonth: u.birthMonth || null,
    zodiac: zodiacOf(u),
  };
}
// Arredonda para ~1 km: guardamos só o suficiente para faixas de distância.
const roundCoord = (v) => Math.round(v * 100) / 100;
function distanceKm(aLat, aLng, bLat, bLng) {
  const R = 6371;
  const dLat = ((bLat - aLat) * Math.PI) / 180;
  const dLng = ((bLng - aLng) * Math.PI) / 180;
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((aLat * Math.PI) / 180) * Math.cos((bLat * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s));
}
function distanceBand(km) {
  if (km < 1) return 'menos de 1 km';
  if (km < 5) return '1–5 km';
  if (km < 20) return '5–20 km';
  if (km < 50) return '20–50 km';
  return 'mais de 50 km';
}

// ---------- Presença / chamadas (memória) ----------
const online = new Map();       // userId -> ws
const waitingRandom = [];       // fila da roleta
const partnerOf = new Map();    // userId -> userId (em chamada/conectado)
const pendingCalls = new Map(); // callId -> { fromId, toId, mode, kind, expiresAt }
const listenSessions = new Map(); // sessionId -> ouvir junto 🎧 (só memória)
const listenByUser = new Map(); // userId -> sessionId (pendente ou ativa)
const lastListenRequestAt = new Map(); // "convidado->anfitrião" -> ms
const LISTEN_REQUEST_WAIT_MS = 45 * 1000;
// Chamada pra contato com app fechado 🔔 (2026-12-20): o push
// urgente acorda o aparelho e a chamada fica esperando a pessoa
// abrir o app por até 45s. Se não abrir, quem chamou é avisado
// (call:declined) em vez de ficar tocando pra sempre.
const PUSH_CALL_WAIT_MS = 45 * 1000;
const lastPushCallAt = new Map(); // "de->para" -> ms (anti-spam de push)
function expirePendingCall(callId) {
  const call = pendingCalls.get(callId);
  if (!call) return;
  pendingCalls.delete(callId);
  sendTo(call.fromId, { type: 'call:declined' });
}
// Parceiros recentes da chamada: depois de encerrar, ainda dá para
// adicionar a pessoa por um tempinho (botão na tela da chamada).
const recentCallPartners = new Map(); // userId -> Map(partnerId -> expiraEmMs)
const RECENT_CALL_PARTNER_MS = 15 * 60 * 1000;
const CALL_CONTACT_REQUEST_MIN_MS = 2 * 60 * 1000; // por par
const CALL_CONTACT_REQUEST_MAX_PER_HOUR = 20;
const lastCallContactRequestAt = new Map(); // "de->para" -> ms
const callContactRequestLog = new Map();    // userId -> [ms]
function rememberCallPartners(a, b) {
  const expires = Date.now() + RECENT_CALL_PARTNER_MS;
  for (const [uid, pid] of [[a, b], [b, a]]) {
    if (!recentCallPartners.has(uid)) recentCallPartners.set(uid, new Map());
    recentCallPartners.get(uid).set(pid, expires);
  }
}
function isCurrentOrRecentCallPartner(uid, otherId) {
  if (partnerOf.get(uid) === otherId) return true;
  const expires = recentCallPartners.get(uid)?.get(otherId) || 0;
  if (expires > Date.now()) return true;
  if (expires) recentCallPartners.get(uid).delete(otherId);
  return false;
}

function send(ws, obj) {
  if (ws && ws.readyState === ws.OPEN) ws.send(JSON.stringify(obj));
}
function sendTo(userId, obj) {
  send(online.get(userId), obj);
}

// ---------- Ouvir junto 🎧 (wilton, 2026-12-20) ----------
// O contato toca no "ouvindo agora", quem está ouvindo ACEITA e o
// áudio do arquivo local vai direto entre os aparelhos por WebRTC.
// O servidor só sinaliza (oferta/resposta/ICE) e valida contato
// mútuo/sem bloqueio: nenhum arquivo sobe, nada fica guardado e
// não há botão de baixar. Sessão vive só na memória.
function listenSessionOf(uid) {
  const sid = listenByUser.get(uid);
  return sid ? listenSessions.get(sid) || null : null;
}
function endListenSession(session, reason, exceptUserId) {
  if (!session || !listenSessions.has(session.id)) return;
  listenSessions.delete(session.id);
  if (session.timer) clearTimeout(session.timer);
  for (const uid of [session.hostId, session.guestId]) {
    if (listenByUser.get(uid) === session.id) listenByUser.delete(uid);
    if (uid !== exceptUserId) {
      sendTo(uid, { type: 'listen:ended', sessionId: session.id, reason: reason || 'ended' });
    }
  }
}
function endListenForUser(uid, reason, exceptUserId) {
  const session = listenSessionOf(uid);
  if (session) endListenSession(session, reason, exceptUserId);
}
function endListenBetween(a, b, reason) {
  const session = listenSessionOf(a);
  if (session && (session.hostId === b || session.guestId === b)) {
    endListenSession(session, reason);
  }
}
function listenBusy(uid) {
  return partnerOf.has(uid) || waitingRandom.includes(uid) || isInLive(uid);
}
function handleListenWs(me, ws, msg) {
  const fail = (message) => send(ws, { type: 'listen:error', message });
  const type = msg.type;

  if (type === 'listen:request') {
    const host = userById(clean(msg.toUserId, 60));
    if (!host || host.id === me.id) return fail('Usuário inválido.');
    if (isBlocked(me.id, host.id) || !areContacts(me.id, host.id)) {
      return fail('Ouvir junto é só pra contato aceito. 👥');
    }
    if (!online.has(host.id)) return fail('A pessoa está offline agora.');
    if (host.showNowPlaying === false || !clean(host.nowPlaying, 120)) {
      return fail('A pessoa não está ouvindo música agora. 🎵');
    }
    if (listenBusy(me.id)) return fail('Encerre a chamada/live antes de ouvir junto. 🎧');
    if (listenBusy(host.id)) return fail('A pessoa está em chamada/live agora.');
    const mine = listenSessionOf(me.id);
    const theirs = listenSessionOf(host.id);
    if (mine && mine.hostId === host.id && mine.guestId === me.id && mine.status === 'pending') {
      return send(ws, { type: 'listen:waiting', sessionId: mine.id, song: mine.song,
        host: publicProfile(host, true, me.id) });
    }
    if (mine || theirs) return fail('Já tem um ouvir junto aberto. Encerre ele primeiro. 🎧');
    const pairKey = `${me.id}->${host.id}`;
    if (Date.now() - (lastListenRequestAt.get(pairKey) || 0) < 10000) {
      return fail('Calma aí! Espera um pouquinho pra pedir de novo. 🎧');
    }
    lastListenRequestAt.set(pairKey, Date.now());
    const session = {
      id: id(), hostId: host.id, guestId: me.id,
      song: clean(host.nowPlaying, 120), status: 'pending',
      createdAt: Date.now(), timer: null,
    };
    session.timer = setTimeout(() => endListenSession(session, 'timeout'), LISTEN_REQUEST_WAIT_MS);
    if (session.timer.unref) session.timer.unref();
    listenSessions.set(session.id, session);
    listenByUser.set(me.id, session.id);
    listenByUser.set(host.id, session.id);
    sendTo(host.id, { type: 'listen:incoming', sessionId: session.id, song: session.song,
      from: publicProfile(me, false, host.id) });
    send(ws, { type: 'listen:waiting', sessionId: session.id, song: session.song,
      host: publicProfile(host, true, me.id) });
    return;
  }

  const session = listenSessions.get(clean(msg.sessionId, 60));
  if (!session || (session.hostId !== me.id && session.guestId !== me.id)) return;
  const peerId = session.hostId === me.id ? session.guestId : session.hostId;
  const peer = userById(peerId);
  if (!peer || isBlocked(me.id, peerId) || !areContacts(me.id, peerId)) {
    endListenSession(session, 'blocked');
    return;
  }

  if (type === 'listen:accept') {
    if (session.hostId !== me.id || session.status !== 'pending') return;
    if (!online.has(session.guestId)) return endListenSession(session, 'offline');
    if (me.showNowPlaying === false || !clean(me.nowPlaying, 120)) {
      return endListenSession(session, 'stopped');
    }
    if (listenBusy(me.id) || listenBusy(session.guestId)) {
      return endListenSession(session, 'busy');
    }
    session.status = 'active';
    session.song = clean(me.nowPlaying, 120);
    if (session.timer) clearTimeout(session.timer);
    session.timer = null;
    sendTo(session.hostId, { type: 'listen:accepted', sessionId: session.id,
      role: 'host', song: session.song, peer: publicProfile(peer, false, me.id) });
    sendTo(session.guestId, { type: 'listen:accepted', sessionId: session.id,
      role: 'guest', song: session.song, peer: publicProfile(me, true, session.guestId) });
    return;
  }
  if (type === 'listen:decline') {
    if (session.status === 'pending') endListenSession(session, 'declined', me.id);
    return;
  }
  if (type === 'listen:cancel' || type === 'listen:leave' || type === 'listen:end') {
    // 'finished': convidado ouviu a música inteira desde o início 🎧
    endListenSession(session, msg.reason === 'finished' ? 'finished' : 'ended', me.id);
    return;
  }
  if (session.status !== 'active') return;
  if (type === 'listen:signal') {
    const data = msg.data;
    if (!data || typeof data !== 'object'
        || !['offer', 'answer', 'ice'].includes(data.kind)) return;
    let size = 0;
    try { size = JSON.stringify(data).length; } catch { return; }
    if (size > 70000) return;
    sendTo(peerId, { type: 'listen:signal', sessionId: session.id, fromUserId: me.id, data });
    return;
  }
  if (type === 'listen:state') {
    if (session.hostId !== me.id) return;
    const song = clean(msg.song, 120);
    // Estado é o da reprodução do convidado (desde o início): a
    // música do anfitrião pode já ter acabado e a sessão segue
    // até o convidado terminar a dele. Sem título, mantém o atual.
    if (song) session.song = song;
    const num = (v, max) => (Number.isFinite(v) ? Math.max(0, Math.min(max, v)) : 0);
    sendTo(session.guestId, { type: 'listen:state', sessionId: session.id, song: session.song,
      playing: !!msg.playing, currentTime: num(msg.currentTime, 86400),
      duration: num(msg.duration, 86400), sentAt: Date.now() });
  }
}

// ---------- Notificação com app fechado 🔔📲 (wilton, 2026-12-20) ----------
// Web Push de verdade (RFC 8030/8291/8292) com o crypto nativo do
// Node, sem dependência nova e sem custo: o servidor manda direto
// pros serviços do Google/Mozilla/Apple. As chaves VAPID vivem SÓ
// nas variáveis do Railway (VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY e
// VAPID_SUBJECT) — nunca no código nem no GitHub. Sem as variáveis o
// push fica desligado e o app segue normal, nada quebra. Se a chave
// trocar ou se perder, TODAS as inscrições morrem (o aparelho teria
// que ativar de novo): guardar a cópia privada igual à chave do APK.
// Só avisa quem está OFFLINE (online já recebe na hora pelo
// WebSocket, sem duplicar): mensagem, grupo, chamada, pedido de
// contato e postagem/live do sininho. Sem spam de missão/chama.
// A inscrição guarda só endpoint + chaves do aparelho: sem IP, sem
// dado pessoal. Inscrição morta (404/410 do serviço) sai sozinha.
const VAPID_PUBLIC_KEY = clean(process.env.VAPID_PUBLIC_KEY, 200);
const VAPID_PRIVATE_KEY = clean(process.env.VAPID_PRIVATE_KEY, 200);
const VAPID_SUBJECT = clean(process.env.VAPID_SUBJECT, 200)
  || 'https://chamaai-production.up.railway.app/';
const MAX_PUSH_SUBS_PER_USER = 5; // aparelhos por conta
const PUSH_CALL_TTL_SECONDS = 45; // chamada: validade curta, urgente
function b64urlDecode(v) {
  return Buffer.from(typeof v === 'string' ? v : '', 'base64url');
}
function pushEnabled() {
  try {
    const pub = b64urlDecode(VAPID_PUBLIC_KEY);
    const priv = b64urlDecode(VAPID_PRIVATE_KEY);
    return pub.length === 65 && pub[0] === 4 && priv.length === 32;
  } catch { return false; }
}
function pushSubsList() {
  if (!Array.isArray(db.pushSubscriptions)) db.pushSubscriptions = [];
  return db.pushSubscriptions;
}
function pushSubsOf(userId) {
  return pushSubsList().filter((s) => s && s.userId === userId
    && typeof s.endpoint === 'string' && s.keys
    && typeof s.keys.p256dh === 'string' && typeof s.keys.auth === 'string');
}
// Só serviço de push conhecido recebe POST do servidor (nada de
// endpoint inventado virar pedido pra endereço interno/estranho).
const PUSH_HOSTS = ['fcm.googleapis.com', 'android.googleapis.com',
  'updates.push.services.mozilla.com', 'web.push.apple.com'];
function validPushEndpoint(endpoint) {
  let url;
  try { url = new URL(endpoint); } catch { return false; }
  // Teste local isolado (nunca ligar em produção): captura o push
  // num servidorzinho da própria máquina pra conferir a entrega.
  if (process.env.CHAMAAI_PUSH_TEST_ENDPOINT === '1'
      && url.protocol === 'http:' && url.hostname === '127.0.0.1') return true;
  if (url.protocol !== 'https:') return false;
  const host = url.hostname.toLowerCase();
  return PUSH_HOSTS.includes(host)
    || host.endsWith('.notify.windows.com')
    || host.endsWith('.push.apple.com')
    || host.endsWith('.push.services.mozilla.com');
}
function validPushSubscription(body) {
  const sub = body && body.subscription ? body.subscription : body;
  if (!sub || typeof sub !== 'object') return null;
  const endpoint = typeof sub.endpoint === 'string' ? sub.endpoint.slice(0, 1000) : '';
  const p256dh = sub.keys && typeof sub.keys.p256dh === 'string' ? sub.keys.p256dh : '';
  const auth = sub.keys && typeof sub.keys.auth === 'string' ? sub.keys.auth : '';
  if (!endpoint || !validPushEndpoint(endpoint)) return null;
  try {
    const pub = b64urlDecode(p256dh);
    const secret = b64urlDecode(auth);
    if (pub.length !== 65 || pub[0] !== 4 || secret.length < 16) return null;
    // A chave pública tem que ser ponto válido da curva P-256:
    // computeSecret com chave efêmera recusa ponto fora da curva.
    const probe = crypto.createECDH('prime256v1');
    probe.generateKeys();
    probe.computeSecret(pub);
  } catch { return null; }
  return { endpoint, keys: { p256dh, auth } };
}
// HKDF-SHA256 (RFC 5869) na mão: extract + expand.
function hkdfSha256(salt, ikm, info, length) {
  const prk = crypto.createHmac('sha256', salt).update(ikm).digest();
  const parts = [];
  let t = Buffer.alloc(0);
  let counter = 1;
  let total = 0;
  while (total < length) {
    t = crypto.createHmac('sha256', prk)
      .update(Buffer.concat([t, info, Buffer.from([counter])])).digest();
    counter += 1;
    parts.push(t);
    total += t.length;
  }
  return Buffer.concat(parts).subarray(0, length);
}
// Criptografia do payload (RFC 8291, aes128gcm): ECDH efêmero por
// mensagem + HKDF com o segredo de autenticação da inscrição. O
// serviço de push só entrega o envelope; quem lê é o aparelho.
// testOpts (salt/chave efêmera fixos) existe só pro teste local
// conferir o vetor oficial da RFC byte a byte.
function encryptPushPayload(sub, payloadText, testOpts) {
  const uaPublic = b64urlDecode(sub.keys.p256dh);
  const authSecret = b64urlDecode(sub.keys.auth);
  const ecdh = crypto.createECDH('prime256v1');
  if (testOpts && testOpts.ephemeralPrivate) {
    ecdh.setPrivateKey(testOpts.ephemeralPrivate);
  } else {
    ecdh.generateKeys();
  }
  const asPublic = ecdh.getPublicKey(null, 'uncompressed');
  const ecdhSecret = ecdh.computeSecret(uaPublic);
  const keyInfo = Buffer.concat([
    Buffer.from('WebPush: info\0', 'utf8'), uaPublic, asPublic]);
  const ikm = hkdfSha256(authSecret, ecdhSecret, keyInfo, 32);
  const salt = testOpts && testOpts.salt ? testOpts.salt : crypto.randomBytes(16);
  const cek = hkdfSha256(salt, ikm,
    Buffer.from('Content-Encoding: aes128gcm\0', 'utf8'), 16);
  const nonce = hkdfSha256(salt, ikm,
    Buffer.from('Content-Encoding: nonce\0', 'utf8'), 12);
  const plain = Buffer.concat([
    Buffer.from(payloadText, 'utf8'), Buffer.from([2])]); // delimitador
  const cipher = crypto.createCipheriv('aes-128-gcm', cek, nonce);
  const ciphertext = Buffer.concat([
    cipher.update(plain), cipher.final(), cipher.getAuthTag()]);
  const rs = Buffer.alloc(4);
  rs.writeUInt32BE(4096, 0);
  return Buffer.concat([
    salt, rs, Buffer.from([asPublic.length]), asPublic, ciphertext]);
}
// Assinatura VAPID (RFC 8292): JWT ES256 com a chave privada das
// variáveis. O "aud" é a origem do serviço de push da inscrição.
function vapidAuthorization(endpoint) {
  const aud = new URL(endpoint).origin;
  const header = Buffer.from(JSON.stringify({ typ: 'JWT', alg: 'ES256' }))
    .toString('base64url');
  const payload = Buffer.from(JSON.stringify({
    aud,
    exp: Math.floor(Date.now() / 1000) + 12 * 3600,
    sub: VAPID_SUBJECT,
  })).toString('base64url');
  const pub = b64urlDecode(VAPID_PUBLIC_KEY);
  const key = crypto.createPrivateKey({
    key: {
      kty: 'EC', crv: 'P-256',
      x: pub.subarray(1, 33).toString('base64url'),
      y: pub.subarray(33, 65).toString('base64url'),
      d: VAPID_PRIVATE_KEY,
    },
    format: 'jwk',
  });
  const signature = crypto.sign('sha256',
    Buffer.from(`${header}.${payload}`),
    { key, dsaEncoding: 'ieee-p1363' }).toString('base64url');
  return `vapid t=${header}.${payload}.${signature}, k=${VAPID_PUBLIC_KEY}`;
}
async function sendPushToSubscription(sub, payload, opts) {
  const body = encryptPushPayload(sub, JSON.stringify(payload));
  const headers = {
    Authorization: vapidAuthorization(sub.endpoint),
    'Content-Encoding': 'aes128gcm',
    'Content-Type': 'application/octet-stream',
    TTL: String(opts && opts.ttl ? opts.ttl : 86400),
    Urgency: opts && opts.urgency ? opts.urgency : 'normal',
  };
  if (opts && opts.topic) headers.Topic = String(opts.topic).slice(0, 32);
  const res = await fetch(sub.endpoint, {
    method: 'POST', headers, body,
    signal: AbortSignal.timeout(10000),
  });
  return res.status;
}
// Avisa todos os aparelhos da conta. Nunca quebra a rota original:
// falha de push é só log + limpeza de inscrição morta (404/410).
function sendPushToUser(userId, payload, opts) {
  if (!pushEnabled() || !userId) return Promise.resolve(0);
  const subs = pushSubsOf(userId);
  if (!subs.length) return Promise.resolve(0);
  return Promise.all(subs.map(async (sub) => {
    try {
      const status = await sendPushToSubscription(sub, payload, opts || {});
      if (status === 404 || status === 410) {
        db.pushSubscriptions = pushSubsList()
          .filter((s) => s && s.endpoint !== sub.endpoint);
        saveDb();
        return 0;
      }
      return status >= 200 && status < 300 ? 1 : 0;
    } catch (err) {
      console.error('[ChamaAí] Push não entregue:', err && err.message);
      return 0;
    }
  })).then((results) => results.reduce((a, b) => a + b, 0))
    .catch(() => 0);
}
// Atalho dos avisos v1: só pra quem está offline (sem duplicar o
// WebSocket de quem já está no app). Título sempre ChamaAí 📣.
function pushIfOffline(userId, body, data, opts) {
  if (!userId || online.has(userId)) return;
  sendPushToUser(userId, {
    title: 'ChamaAí 📣',
    body: String(body || 'Você tem novidade no ChamaAí.').slice(0, 240),
    tag: (opts && opts.tag) || 'chamaai',
    data: data || {},
  }, opts || {}).catch(() => {});
}

// ---------- Alerta de bugs só do dono 🐞 (wilton, 2026-12-14) ----------
// Aviso automático quando algo quebra (erro do servidor, erro na
// tela ou imagem que não carrega): fica na Base 👑 e, se o dono
// estiver online, chega na hora pelo WebSocket. SEM dado pessoal:
// nunca grava quem foi, e-mail, apelido, IP, aparelho, corpo do
// pedido nem texto digitado — só tipo, rota/tela genérica, status
// e mensagem limpa (e-mail/link/token removidos). Repetição do
// mesmo bug vira contagem, não pilha de avisos.
const BUG_KINDS = ['servidor', 'api', 'tela', 'imagem'];
function cleanBugText(v) {
  return clean(typeof v === 'string' ? v.split('\n')[0] : '', 180)
    .replace(/[^\s@]+@[^\s@]+\.[^\s@]+/g, '[e-mail]')
    .replace(/https?:\/\/\S+/gi, '[link]')
    .replace(/\b(Bearer\s+)?[A-Za-z0-9_-]{24,}(\.[A-Za-z0-9_-]{10,}){0,2}\b/g, '[código]')
    .replace(/\s+/g, ' ').trim() || 'Erro sem mensagem.';
}
function cleanBugWhere(v) {
  const raw = clean(typeof v === 'string' ? v.split('?')[0] : '', 120);
  if (/^\/api\/[A-Za-z0-9/_:-]+$/.test(raw)) {
    return raw.split('/').map((seg) => (/^[0-9a-f]{8}-[0-9a-f-]{20,}$/i.test(seg)
      || /^\d+$/.test(seg) || seg.length > 32 ? ':id' : seg)).join('/');
  }
  const screen = raw.replace(/[^a-z-]/gi, '').slice(0, 30).toLowerCase();
  return ['home','contacts','radar','video','live','conversation','photos','missions','music','shop','base','auth','app'].includes(screen) ? screen : 'app';
}
function publicBugAlert(a) {
  return { id: a.id, source: a.source, kind: a.kind, where: a.where,
    status: a.status || null, message: a.message, count: a.count || 1,
    firstAt: a.firstAt, lastAt: a.lastAt, resolved: !!a.resolved };
}
function bugAlertsList() {
  if (!Array.isArray(db.bugAlerts)) db.bugAlerts = [];
  return db.bugAlerts;
}

// Compacta a lista guardada: alertas antigos de imagem (um por
// arquivo, de antes do agrupamento) viram um só por tela, somando a
// contagem; resolvidos com mais de 7 dias saem da lista.
function compactBugAlerts() {
  const list = bugAlertsList();
  const byKey = new Map();
  const weekAgo = Date.now() - 7 * 24 * 3600 * 1000;
  const hourAgo = Date.now() - 3600 * 1000;
  for (const a of list) {
    if (!a || typeof a !== 'object') continue;
    // Imagem que falhou uma vez (servidor dormindo/caindo) e não
    // voltou a falhar por 1h está resolvida sozinha — ex.: alerta
    // das 12:05 da Bonto instável, com a figurinha já carregando
    // 200 no servidor novo (wilton, 2026-12-14). Se falhar de
    // novo, recordBugAlert reabre o aviso na hora.
    if (a.kind === 'imagem' && !a.resolved
      && Date.parse(a.lastAt || '') < hourAgo) a.resolved = true;
    if (a.resolved && Date.parse(a.lastAt || '') < weekAgo) continue;
    const key = a.kind === 'imagem'
      ? [a.source || 'cliente', a.kind, a.where || 'app'].join('|')
      : (a.fingerprint || a.id);
    const prev = byKey.get(key);
    if (!prev) { a.fingerprint = key; byKey.set(key, a); continue; }
    prev.count = (prev.count || 1) + (a.count || 1);
    if (String(a.lastAt || '') > String(prev.lastAt || '')) prev.lastAt = a.lastAt;
    if (String(a.firstAt || '') < String(prev.firstAt || '')) prev.firstAt = a.firstAt;
    prev.resolved = !!(prev.resolved && a.resolved);
  }
  db.bugAlerts = [...byKey.values()]
    .sort((a, b) => String(b.lastAt || '').localeCompare(String(a.lastAt || '')))
    .slice(0, 50);
  return db.bugAlerts;
}
function recordBugAlert(input) {
  try {
    const kind = BUG_KINDS.includes(input && input.kind) ? input.kind : 'tela';
    const alert = {
      source: input && input.source === 'cliente' ? 'cliente' : 'servidor',
      kind,
      where: cleanBugWhere(input && input.where),
      status: Number.isInteger(input && input.status) && input.status >= 400 && input.status <= 599
        ? input.status : null,
      message: cleanBugText(input && input.message),
    };
    const list = compactBugAlerts();
    // Imagem: cada arquivo que falha NÃO vira um alerta novo (servidor
    // dormindo/caindo derruba dezenas de figurinhas de uma vez e a
    // Base virava uma lista imensa — wilton, 2026-12-14). Agrupa por
    // tela: um alerta só, com contagem e o 1º arquivo como exemplo.
    const fp = alert.kind === 'imagem'
      ? [alert.source, alert.kind, alert.where].join('|')
      : [alert.source, alert.kind, alert.where, alert.status || '', alert.message].join('|');
    let found = list.find((a) => a && a.fingerprint === fp);
    if (found) {
      found.count = (found.count || 1) + 1;
      found.lastAt = now();
      found.resolved = false; // voltou a acontecer: reabre o aviso
    } else {
      found = { id: id(), fingerprint: fp, ...alert, count: 1,
        firstAt: now(), lastAt: now(), resolved: false };
      list.push(found);
    }
    list.sort((a, b) => String(b.lastAt || '').localeCompare(String(a.lastAt || '')));
    if (list.length > 100) db.bugAlerts = list.slice(0, 100);
    saveDb();
    const owner = db.users.find((u) => isOwnerAccount(u));
    if (owner) {
      sendTo(owner.id, { type: 'owner:bug-alert', alert: publicBugAlert(found),
        openCount: bugAlertsList().filter((a) => a && !a.resolved).length });
    }
    return found;
  } catch { return null; } // alerta nunca pode quebrar a rota original
}

function contactIdsOf(uid) {
  const ids = new Set();
  for (const f of db.friendships) {
    if (!f || f.status !== 'accepted') continue;
    if (f.fromId === uid) ids.add(f.toId);
    if (f.toId === uid) ids.add(f.fromId);
  }
  return [...ids];
}
function broadcastPresence(uid) {
  const u = userById(uid);
  if (!u) return;
  // broadcastPresence só envia para contatos aceitos: pode incluir a música.
  const payload = { type: 'presence:update', user: publicProfile(u, true) };
  for (const cid of contactIdsOf(uid)) sendTo(cid, payload);
}
function notifyContactsChanged(a, b) {
  sendTo(a, { type: 'contacts:changed' });
  if (b) sendTo(b, { type: 'contacts:changed' });
}

// ---------- Live ChamaAí 🔴 (wilton, 2026-12-11) ----------
// Entrar ao vivo pelo botão de fogo: lista de lives, assistir,
// comentários em tempo real, presentes de fogos 🔥 e encerrar.
// SEM GRAVAR: a sala, os comentários e os presentes da sessão vivem
// só na memória do servidor e somem quando a live encerra (nada de
// vídeo/comentário vai pro banco). O único registro permanente é a
// chama do presente creditada no perfil de quem fez a live, igual à
// chama da música. Dono/VIP ganham destaque no topo da lista.
const LIVE_GIFTS = [
  { id: 'fogo', icon: '🔥', label: 'Fogo', flames: 0, credit: 1 },
  { id: 'rosa', icon: '🌹', label: 'Rosa', flames: 5, credit: 5 },
  { id: 'presente', icon: '🎁', label: 'Presente', flames: 10, credit: 10 },
  { id: 'diamante', icon: '💎', label: 'Diamante', flames: 25, credit: 25 },
  { id: 'coroa', icon: '👑', label: 'Coroa', flames: 50, credit: 50 },
];
const LIVE_SOUND_IDS = new Set(['bateria','risada','aplauso','buzina','suspense','coracao','apito','campainha','explosao','moeda','trombeta','sirene']); // Sons da live 🔊
const MAX_LIVE_VIEWERS = 25; // mesh WebRTC: o aparelho de quem transmite segura as conexões
const LIVE_COMMENT_MAX = 200;
const lives = new Map();       // liveId -> sala (só memória, sem gravar)
const liveByHost = new Map();  // hostId -> liveId
const liveViewerOf = new Map(); // viewerId -> liveId
function liveGiftById(giftId) {
  return LIVE_GIFTS.find((g) => g.id === giftId) || null;
}
function publicLiveGift(g) {
  return { id: g.id, icon: g.icon, label: g.label, flames: g.flames, credit: g.credit };
}
function publicLive(live, viewerId = null) {
  const host = userById(live.hostId);
  return {
    id: live.id,
    title: live.title,
    hostId: live.hostId,
    host: host ? publicProfile(host, false, viewerId) : null,
    // Destaque dono/VIP 👑: topo da lista + selo na tela da live.
    featured: !!host && isVipAccount(host),
    ownerLive: !!host && isOwnerAccount(host),
    ready: !!live.ready,
    startedAt: live.startedAt,
    viewerCount: live.viewers.size,
    giftsTotal: live.giftsTotal,
    giftFlames: live.giftFlames,
    isMine: viewerId === live.hostId,
    isWatching: !!viewerId && liveViewerOf.get(viewerId) === live.id,
    effect: live.effect || 'none',
  };
}
function liveListPayload(me) {
  const list = [...lives.values()]
    .filter((l) => l.ready && userById(l.hostId))
    .sort((a, b) => {
      const fa = isVipAccount(userById(a.hostId)) ? 1 : 0;
      const fb = isVipAccount(userById(b.hostId)) ? 1 : 0;
      if (fb !== fa) return fb - fa; // dono/VIP em destaque primeiro
      if (b.viewers.size !== a.viewers.size) return b.viewers.size - a.viewers.size;
      return new Date(a.startedAt) - new Date(b.startedAt);
    })
    .map((l) => publicLive(l, me.id));
  return {
    lives: list,
    gifts: LIVE_GIFTS.map(publicLiveGift),
    myLiveId: liveByHost.get(me.id) || null,
    watchingLiveId: liveViewerOf.get(me.id) || null,
    flameBalance: flameBalanceOf(me),
    maxViewers: MAX_LIVE_VIEWERS,
  };
}
function broadcastLiveList() {
  for (const uid of online.keys()) sendTo(uid, { type: 'live:list-changed' });
}
function broadcastLive(live, obj, exceptId = null) {
  for (const uid of [live.hostId, ...live.viewers]) {
    if (uid !== exceptId) sendTo(uid, obj);
  }
}
function liveCountsPayload(live) {
  return {
    type: 'live:viewers', liveId: live.id, viewerCount: live.viewers.size,
    giftsTotal: live.giftsTotal, giftFlames: live.giftFlames,
  };
}
function endLive(live, reason = 'ended') {
  if (!live || !lives.has(live.id)) return false;
  const room = [live.hostId, ...live.viewers];
  lives.delete(live.id);
  if (liveByHost.get(live.hostId) === live.id) liveByHost.delete(live.hostId);
  for (const uid of live.viewers) {
    if (liveViewerOf.get(uid) === live.id) liveViewerOf.delete(uid);
  }
  live.viewers.clear();
  live.comments = []; // sem gravar: comentário some junto com a live
  for (const uid of room) sendTo(uid, { type: 'live:ended', liveId: live.id, reason });
  broadcastLiveList();
  return true;
}
function leaveLive(uid) {
  const liveId = liveViewerOf.get(uid);
  if (!liveId) return false;
  liveViewerOf.delete(uid);
  const live = lives.get(liveId);
  if (live && live.viewers.delete(uid)) {
    sendTo(live.hostId, { type: 'live:viewer-left', liveId: live.id, viewerId: uid, viewerCount: live.viewers.size });
    broadcastLive(live, liveCountsPayload(live));
    broadcastLiveList();
  }
  return true;
}
function kickFromLive(hostId, viewerId) {
  const liveId = liveByHost.get(hostId);
  const live = liveId ? lives.get(liveId) : null;
  if (!live || !live.viewers.has(viewerId)) return false;
  live.viewers.delete(viewerId);
  if (liveViewerOf.get(viewerId) === live.id) liveViewerOf.delete(viewerId);
  sendTo(viewerId, { type: 'live:kicked', liveId: live.id, reason: 'blocked' });
  broadcastLive(live, liveCountsPayload(live));
  broadcastLiveList();
  return true;
}
function isInLive(uid) {
  return liveByHost.has(uid) || liveViewerOf.has(uid);
}
function cleanupLiveOnDisconnect(uid) {
  const hostLiveId = liveByHost.get(uid);
  if (hostLiveId && lives.get(hostLiveId)) endLive(lives.get(hostLiveId), 'disconnected');
  leaveLive(uid);
}
// Presente de fogos 🔥: o 🔥 é grátis e credita 1 chama pra quem fez
// a live (uma vez por pessoa por dia, igual à chama da música, pra
// não farmar reiniciando a live). Presente maior transfere chamas do
// saldo trocável de quem manda pra quem recebe (conserva o total);
// dono/Ana/VIPs têm tudo liberado e não gastam saldo.
function creditLiveGift(sender, host, gift) {
  let credited = 0;
  if (gift.id === 'fogo') {
    const today = todayKey();
    const already = db.flames.some((x) => x && x.fromId === sender.id && x.toId === host.id
      && x.kind === 'live-gift' && x.giftId === 'fogo'
      && x.createdAt && todayKey(new Date(x.createdAt)) === today);
    if (!already) credited = 1;
  } else {
    credited = gift.credit;
  }
  for (let i = 0; i < credited; i++) {
    db.flames.push({
      id: id(), fromId: sender.id, toId: host.id, song: '',
      kind: 'live-gift', giftId: gift.id, createdAt: now(),
    });
  }
  if (credited) saveDb();
  return credited;
}

// ---------- Grupos de conversa 👥 (pedido do wilton, 2026-12-10) ----------
// Criar grupo com nome, foto/emoji opcional e contatos aceitos; quem
// criou é o dono/admin. Conversa de grupo com texto, emojis,
// figurinhas e winks (mesmo painel da conversa normal), tempo real
// para membros online e histórico guardado: quem está offline vê ao
// entrar. Só membro vê mensagens; estranho recebe 403 e bloqueado
// não entra. Chamada de vídeo em grupo fica para depois.
const MAX_GROUPS_PER_USER = 50;
const MAX_GROUP_MEMBERS = 100;
function groupById(gid) {
  return (Array.isArray(db.groups) ? db.groups : []).find((g) => g && g.id === gid) || null;
}
function groupMemberIds(g) {
  if (!g || !Array.isArray(g.memberIds)) return [];
  return [...new Set(g.memberIds.filter((x) => typeof x === 'string' && x))];
}
function isGroupMember(g, uid) { return groupMemberIds(g).includes(uid); }
function cleanGroupEmoji(v) { return clean(v, 16); }
function groupUnreadCount(g, meId) {
  const since = g && g.reads && typeof g.reads === 'object' ? g.reads[meId] : null;
  const sinceMs = since ? new Date(since).getTime() : 0;
  return (Array.isArray(db.groupMessages) ? db.groupMessages : [])
    .filter((m) => m && m.groupId === g.id && m.fromId !== meId
      && new Date(m.createdAt).getTime() > sinceMs).length;
}
function lastGroupMessage(g) {
  const list = (Array.isArray(db.groupMessages) ? db.groupMessages : [])
    .filter((m) => m && m.groupId === g.id);
  return list.length ? list[list.length - 1] : null;
}
function publicGroupMessage(m) {
  const sender = userById(m.fromId);
  return {
    ...publicMessage({ ...m, toId: null }),
    groupId: m.groupId,
    from: sender ? publicProfile(sender) : null,
  };
}
function publicGroup(g, meId) {
  const members = groupMemberIds(g).map((uid) => userById(uid)).filter(Boolean)
    .map((u) => ({ ...publicProfile(u), isAdmin: u.id === g.ownerId }));
  const last = lastGroupMessage(g);
  const lastSender = last ? userById(last.fromId) : null;
  return {
    id: g.id,
    name: typeof g.name === 'string' ? g.name.slice(0, 60) : 'Grupo',
    emoji: typeof g.emoji === 'string' ? g.emoji.slice(0, 16) : '',
    avatar: cleanAvatar({ avatar: typeof g.avatar === 'string' ? g.avatar : '' }),
    ownerId: g.ownerId,
    isAdmin: g.ownerId === meId,
    memberCount: members.length,
    onlineCount: members.filter((m) => m.online).length,
    members,
    unreadCount: groupUnreadCount(g, meId),
    lastMessage: last ? {
      preview: publicGroupMessage(last).preview,
      fromId: last.fromId,
      fromNickname: lastSender ? lastSender.nickname : '',
      createdAt: last.createdAt,
    } : null,
    createdAt: g.createdAt,
    updatedAt: g.updatedAt || g.createdAt,
  };
}
function notifyGroupChanged(g, extraIds = [], payload = {}) {
  const ids = new Set([...groupMemberIds(g), ...extraIds]);
  for (const uid of ids) sendTo(uid, { type: 'group:changed', groupId: g.id, ...payload });
}
// Só contato mútuo aceito entra, e bloqueado não entra. Devolve
// { ids } ou { status, error } — nada é adicionado pela metade.
function validateGroupMembers(me, rawIds, existingIds = []) {
  if (rawIds === undefined || rawIds === null) return { ids: [] };
  if (!Array.isArray(rawIds)) return { status: 400, error: 'Lista de membros inválida.' };
  const ids = [...new Set(rawIds.filter((x) => typeof x === 'string').map((x) => x.trim()))]
    .filter((x) => x && x !== me.id && !existingIds.includes(x));
  for (const uid of ids) {
    const other = userById(uid);
    if (!other) return { status: 400, error: 'Um dos membros não foi encontrado.' };
    if (isBlocked(me.id, other.id) || !areContacts(me.id, other.id)) {
      return { status: 403, error: 'Só dá para adicionar contatos aceitos ao grupo. Bloqueado não entra.' };
    }
  }
  return { ids };
}
function touchGroupRead(g, uid) {
  if (!g.reads || typeof g.reads !== 'object' || Array.isArray(g.reads)) g.reads = {};
  g.reads[uid] = now();
}
// Missões de conversa/mensagem do rodízio diário: pessoa e grupo
// contam uma vez por dia nas missões de variedade; mensagem,
// figurinha e wink contam por envio (a missão completa uma vez).
function recordChatMission(me, key, content = null) {
  const isGroup = !!(key && String(key).startsWith('group:'));
  if (key && !isGroup) {
    recordAnimalStat(me, 'chatPeople', String(key)); // 🐱 gato / 🐸 sapo
    recordDailyAction(me, 'chatPeople', 1, String(key));
  }
  if (isGroup) {
    recordDailyAction(me, 'groupPeople', 1, String(key));
    recordDailyAction(me, 'groupMessage');
  }
  const daily = ensureDaily(me);
  if (key && !daily.chatContacts.includes(key)) daily.chatContacts.push(key);
  recordDailyAction(me, 'messages');
  if (content && content.type === 'sticker') recordDailyAction(me, 'sticker');
  if (content && content.type === 'wink') recordDailyAction(me, 'wink');
}
// Conteúdo de uma mensagem (texto, figurinha, wink ou Emoji Premium),
// validado do mesmo jeito na conversa normal e no grupo.
function parseMessageContent(me, body) {
  const b = body || {};
  const wantsPremiumEmoji = !!(b.type === 'premium-emoji' || b.premiumEmoji);
  const wantsWink = !wantsPremiumEmoji && !!(b.type === 'wink' || b.wink);
  const wantsSticker = !wantsPremiumEmoji && !wantsWink && !!(b.type === 'sticker' || b.sticker);
  let text = '';
  let sticker = null;
  let wink = null;
  let premiumEmoji = null;
  if (wantsPremiumEmoji) {
    premiumEmoji = premiumEmojiById(clean(b.premiumEmoji, 40));
    if (!premiumEmoji) return { status: 400, error: 'Emoji Premium inválido.' };
    if (!canUsePremiumEmoji(me, premiumEmoji)) {
      return { status: 403, error: `🔒 ${premiumEmoji.label} é Emoji Premium (${premiumEmoji.price}). Em breve, compra pelo app!` };
    }
  } else if (wantsWink) {
    wink = winkById(clean(b.wink, 40));
    if (!wink) return { status: 400, error: 'Wink inválido.' };
    if (!canUseWink(me, wink)) {
      return { status: 403, error: wink.paid
        ? `🔒 ${wink.label} é da pasta paga ${(winkKitById(wink.kit) || {}).label || 'de winks'} (${wink.price} a pasta) e fica na 🛒 Loja. Ver pode, mandar só comprando! 🔥`
        : 'Esse wink ainda está bloqueado para o seu nível.' };
    }
    if (winkTooSoon(me.id)) {
      return { status: 429, error: 'Calma aí! Espera um pouquinho entre um wink e outro. 😉' };
    }
  } else if (wantsSticker) {
    sticker = stickerById(clean(b.sticker, 40));
    if (!sticker) return { status: 400, error: 'Figurinha inválida.' };
    if (!canUseSticker(me, sticker)) {
      return { status: 403, error: sticker.seasonal
        ? seasonalLockedError(sticker)
        : (sticker.signo
          ? `🔒 ${sticker.label} é vendido por unidade (${SIGNO_PRICE} cada signo) e fica na 🛒 Loja. Em breve, compra pelo app! O signo do seu aniversário é presente 🎂`
          : (sticker.paid
            ? `🔒 Essa pasta de figurinhas é Premium (${sticker.price} a pasta). Em breve, compra pelo app!`
            : 'Essa figurinha ainda está bloqueada para o seu nível.')) };
    }
  } else {
    text = cleanMessageText(b.text);
    if (!text) return { status: 400, error: 'Escreva uma mensagem.' };
  }
  return {
    type: premiumEmoji ? 'premium-emoji' : (wink ? 'wink' : (sticker ? 'sticker' : 'text')),
    text,
    sticker: sticker ? sticker.id : null,
    wink: wink ? wink.id : null,
    premiumEmoji: premiumEmoji ? premiumEmoji.id : null,
  };
}

// ---------- Express ----------
const app = express();
// Upload de vídeo 🎬 em binário (antes do JSON): corpo é o arquivo,
// destino/legenda vão na query. Limites: até 3 minutos (duração
// informada pelo aparelho) e teto técnico de tamanho (wilton).
app.post('/api/videos',
  express.raw({ type: () => true, limit: MAX_VIDEO_BYTES }), auth, (req, res) => {
    const me = req.user;
    const mime = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
    if (!VIDEO_MIMES[mime]) {
      return res.status(400).json({ error: 'Vídeo inválido. Grave pela câmera ou escolha um vídeo do aparelho. 🎬' });
    }
    const buf = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    if (!buf.length) return res.status(400).json({ error: 'Vídeo vazio. Grave ou escolha outro. 🎬' });
    if (buf.length > MAX_VIDEO_BYTES) {
      return res.status(413).json({ error: 'Vídeo maior que 8 MB, o limite técnico do servidor. Reduza a qualidade/tamanho e tente de novo (o tempo pode ir até 3 minutos). 🎬' });
    }
    if (!videoMagicOk(mime, buf)) {
      return res.status(400).json({ error: 'Esse arquivo não parece um vídeo de verdade. 🎬' });
    }
    const inFeed = req.query.feed === '1';
    const isStatus = req.query.status === '1';
    if (!inFeed && !isStatus) {
      return res.status(400).json({ error: 'Escolha feed público, status de 24h, ou os dois.' });
    }
    pruneExpiredVideos();
    const mine = videosList().filter((v) => v.ownerId === me.id && videoVisible(v));
    if (mine.length >= MAX_VIDEOS_PER_USER) {
      return res.status(409).json({ error: `Limite de ${MAX_VIDEOS_PER_USER} vídeos. Apague algum para postar outro.` });
    }
    const dur = Number(req.query.duration);
    if (Number.isFinite(dur) && dur > MAX_VIDEO_SECONDS + 0.5) {
      return res.status(400).json({ error: 'O vídeo pode ter até 3 minutos. 🎬 Grave ou escolha um vídeo de até 3 minutos.' });
    }
    const created = new Date();
    const video = {
      id: id(), ownerId: me.id, mime, sizeBytes: buf.length,
      caption: clean(req.query.caption, 200),
      durationSeconds: Number.isFinite(dur) && dur > 0 ? Math.round(dur) : null,
      inFeed, isStatus,
      createdAt: created.toISOString(),
      expiresAt: isStatus ? new Date(created.getTime() + STATUS_TTL_MS).toISOString() : null,
    };
    try {
      try{fs.mkdirSync(VIDEO_DIR, { recursive: true });}catch(e){}
      fs.writeFileSync(videoFilePath(video), buf);
    } catch (err) {
      console.error('[ChamaAí] Erro ao guardar vídeo:', err.message);
      return res.status(500).json({ error: 'Não consegui guardar o vídeo agora. Tente de novo. 🎬' });
    }
    if (!Array.isArray(db.videos)) db.videos = [];
    db.videos.push(video);
    recordDailyAction(me, 'videoPost');
    if (inFeed) recordDailyAction(me, 'feedPost');
    if (isStatus) {
      ensureDaily(me).status += 1;
      recordAnimalStat(me, 'statuses'); // 🦊 raposa
      recordDailyAction(me, 'status');
      recordDailyAction(me, 'statusVideo');
    }
    saveDb();
    notifyPhotosChanged(me.id);
    broadcastFeedChanged();
    notifyBellFollowers(me, 'video', !inFeed);
    return res.status(201).json({ ok: true, video: publicVideo(me.id, video) });
  }, (err, req, res, next) => {
    if (err && (err.type === 'entity.too.large' || err.status === 413)) {
      return res.status(413).json({ error: 'Vídeo maior que 8 MB, o limite técnico do servidor. Reduza a qualidade/tamanho e tente de novo (o tempo pode ir até 3 minutos). 🎬' });
    }
    return next(err);
  });

// ---------- Transferência segura de contas (Bonto -> Enzonic) ----------
// Backup completo (db + arquivos de vídeo) SÓ para o dono logado OU
// com token de migração efêmero: no código vai só o SHA-256 do token
// (o token em si nunca entra no repositório). Importação só aceita
// servidor VAZIO (0 contas): nunca sobrescreve nem apaga conta de
// ninguém. Depois da transferência, trocar/remover o hash abaixo.
const MIGRATION_TOKEN_SHA256 = 'c4cc29bba21a4dd047515273d2535dd758f9975e78a5aceca580ed71ede1f3d7';
let migrationFails = [];
function migrationAuthorized(req) {
  const nowMs = Date.now();
  migrationFails = migrationFails.filter((t) => nowMs - t < 10 * 60 * 1000);
  if (migrationFails.length >= 10) return false;
  const header = req.headers.authorization || '';
  if (header.startsWith('Bearer ')) {
    try {
      const payload = jwt.verify(header.slice(7), JWT_SECRET);
      const u = userById(payload.sub);
      if (u && isOwnerAccount(u)) return true;
    } catch { /* cai para o token de migração */ }
  }
  const token = typeof req.headers['x-migration-token'] === 'string'
    ? req.headers['x-migration-token'] : '';
  if (token) {
    const got = crypto.createHash('sha256').update(token).digest();
    const want = Buffer.from(MIGRATION_TOKEN_SHA256, 'hex');
    if (got.length === want.length && crypto.timingSafeEqual(got, want)) return true;
  }
  migrationFails.push(nowMs);
  return false;
}
app.post('/api/owner/migration/export', (req, res) => {
  if (!migrationAuthorized(req)) {
    return res.status(403).json({ error: 'Backup só do dono do ChamaAí. 👑' });
  }
  const videoFiles = {};
  try {
    for (const name of fs.readdirSync(VIDEO_DIR)) {
      if (!/^[A-Za-z0-9._-]+$/.test(name)) continue;
      const full = path.join(VIDEO_DIR, name);
      if (fs.statSync(full).isFile()) {
        videoFiles[name] = fs.readFileSync(full).toString('base64');
      }
    }
  } catch { /* sem pasta de vídeos: backup vai só com o banco */ }
  res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
  res.json({
    format: 'chamaai-backup-v1', exportedAt: now(),
    users: db.users.length, db, videoFiles,
  });
});
app.post('/api/owner/migration/import',
  express.json({ limit: '150mb' }), (req, res) => {
    if (!migrationAuthorized(req)) {
      return res.status(403).json({ error: 'Importação só do dono do ChamaAí. 👑' });
    }
    if (db.users.length > 0) {
      return res.status(409).json({
        error: 'Servidor já tem contas: importação recusada para não sobrescrever ninguém.',
        users: db.users.length,
      });
    }
    const body = req.body || {};
    const incoming = body.db;
    if (body.format !== 'chamaai-backup-v1' || !incoming
        || !Array.isArray(incoming.users) || incoming.users.length === 0
        || !incoming.users.every((u) => u && typeof u.id === 'string'
          && typeof u.email === 'string' && typeof u.passwordHash === 'string')) {
      return res.status(400).json({ error: 'Backup inválido.' });
    }
    try {
      try{fs.mkdirSync(VIDEO_DIR, { recursive: true });}catch(e){}
      const files = (body.videoFiles && typeof body.videoFiles === 'object')
        ? body.videoFiles : {};
      let videosWritten = 0;
      for (const [name, b64] of Object.entries(files)) {
        if (!/^[A-Za-z0-9._-]+$/.test(name) || typeof b64 !== 'string') continue;
        const dest = path.join(VIDEO_DIR, path.basename(name));
        if (!fs.existsSync(dest)) {
          try{fs.writeFileSync(dest, Buffer.from(b64, 'base64'));}catch(e){}
          videosWritten += 1;
        }
      }
      if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
      try{fs.mkdirSync(DATA_DIR, { recursive: true });}catch(e){}
      const tmp = DB_FILE + '.import.tmp';
      try { fs.writeFileSync(tmp, JSON.stringify(incoming)); fs.renameSync(tmp, DB_FILE); loadDb(); } catch(e) { db = incoming; }
      res.json({ ok: true, users: db.users.length, videosWritten });
    } catch (err) {
      console.error('[ChamaAí] Erro na importação do backup:', err.message);
      res.status(500).json({ error: 'Falha ao importar o backup.' });
    }
  });

app.use(express.json({ limit: '3mb' })); // foto postada + trecho de música da foto

// Captura erro 5xx de qualquer rota /api pro alerta do dono 🐞
// (sem corpo, sem quem foi). A rota do próprio alerta fica fora
// pra nunca virar loop.
app.use('/api', (req, res, next) => {
  const originalJson = res.json.bind(res);
  res.json = (body) => {
    if (res.statusCode >= 500 && req.path !== '/bug-alerts' && !req._bugAlertRecorded) {
      req._bugAlertRecorded = true;
      recordBugAlert({ source: 'servidor', kind: 'servidor',
        where: '/api' + req.path, status: res.statusCode,
        message: body && typeof body.error === 'string' ? body.error : 'Erro no servidor.' });
    }
    return originalJson(body);
  };
  next();
});
app.use('/api', (req, res, next) => {
  res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
  next();
});
// Pacote plano (sem subpasta public/): servir SOMENTE os arquivos do
// frontend da mesma pasta. Nunca usar express.static(__dirname), que
// exporia server.js, package.json e data/db.json.
// Cache inteligente ⚡: ver sendCached/cacheHeadersFor abaixo —
// versão nova continua chegando sozinha (URL ?v=hash muda).
function sendNoCache(res, file) {
  res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');
  res.setHeader('Surrogate-Control', 'no-store');
  res.setHeader('CDN-Cache-Control', 'no-store');
  res.sendFile(path.join(__dirname, file));
}
// Atualização automática: a versão do frontend é o hash dos 4 arquivos
// (inclui a imagem da tela de entrada, para ela atualizar sozinha também).
// Publicou algo novo -> o hash muda sozinho, sem ninguém precisar lembrar
// de trocar número de versão. O cliente compara com /api/version e
// recarrega uma vez para pegar a versão nova (só precisa de internet).
let frontendVersionCache = null;
function frontendVersion() {
  // Arquivos não mudam com o servidor no ar: calcula uma vez só
  // (antes relia e hasheava tudo a cada abertura/checagem).
  if (frontendVersionCache) return frontendVersionCache;
  const hash = crypto.createHash('sha256');
  for (const file of ['index.html', 'app.js', 'style.css', 'splash.webp', 'tutorial-passo-1.webp', 'tutorial-passo-2.webp', 'tutorial-passo-3.webp', 'tutorial-passo-4.webp', 'tutorial-passo-5.webp', 'tutorial-passo-6.webp', 'fundo-carro-premium.webp', 'carro-neon-arte.webp', 'fundo-halloween.webp', 'borda-halloween.webp', 'barra-halloween.webp', 'fundo-natal.webp', 'borda-natal.webp', 'barra-natal.webp', 'fundo-ano-novo.webp', 'borda-ano-novo.webp', 'barra-ano-novo.webp', 'borda-galaxia.webp', 'barra-galaxia.webp', 'capa-galaxia.webp', 'borda-primavera.webp', 'barra-primavera.webp', 'fundo-primavera.webp', 'musica-primavera-missao.webp', 'efeito-dragao-premium.webp', 'efeito-rosto-cachorro.webp', 'efeito-rosto-gato.webp', 'efeito-rosto-dragao.webp', 'efeito-rosto-sapo.webp', 'efeito-rosto-raposa.webp', 'efeito-rosto-urso.webp', 'efeito-rosto-panda.webp', 'efeito-rosto-leao.webp', 'efeito-rosto-coelho.webp', 'efeito-rosto-halloween.webp', 'efeito-rosto-mascara.webp', 'efeito-mascara-veneziana.webp', 'efeito-mascara-caveira-mexicana.webp', 'efeito-mascara-raposa.webp', 'efeito-mascara-neon.webp', 'efeito-mascara-leao-dourado.webp', 'efeito-juba-leao.webp', 'capa-loja-juba-leao.webp', 'capa-loja-perfil-lenda.webp', 'capa-loja-carros-premium.webp', 'capa-loja-anjo-angelical.webp', 'capa-loja-mascaras.webp', 'efeito-rosto-papai-noel.webp', 'efeito-virada-dourada.webp', 'capa-loja-virada-dourada.webp', 'efeito-bicho-tigre.webp', 'capa-loja-bicho-tigre.webp', 'efeito-bicho-onca.webp', 'capa-loja-bicho-onca.webp', 'efeito-bicho-tigre-foto.webp', 'efeito-bicho-onca-foto.webp', 'efeito-anjo-angelical.webp', 'efeito-anjo-dourado.webp', 'efeito-anjo-celeste.webp', 'som-bateria.mp3', 'som-risada.mp3', 'som-aplauso.mp3', 'som-buzina.mp3', 'som-suspense.mp3', 'som-apito.mp3', 'som-campainha.mp3', 'som-explosao.mp3', 'som-moeda.mp3', 'som-trombeta.mp3', 'som-sirene.mp3', 'efeito-galaxia-lua.webp', 'efeito-galaxia-saturno.webp', 'efeito-anime-sakura.webp', 'borda-anime-sakura.webp', 'borda-anime-neon-toquio.webp', 'borda-anime-samurai.webp', 'borda-anime-fuji.webp', 'capa-anime-toquio.webp', 'capa-anime-fuji.webp', 'capa-anime-templo.webp', 'capa-anime-onda.webp', 'fundo-anime-noite-sakura.webp', 'fundo-anime-toquio-neon.webp', 'fundo-anime-onda.webp', 'fundo-anime-templo.webp', 'barra-anime-sakura.webp', 'barra-anime-neon.webp', 'barra-anime-samurai.webp', 'barra-anime-fuji.webp', 'chama-real.webp', 'chama-curva.webp', 'efeito-flores-fundo.webp', 'efeito-flores-petalas.webp', 'efeito-flores-raras.webp', 'efeito-borboletas-reais.webp', 'final-video-chamaai.webp', 'musica-vinil-detalhado.webp', 'musica-pagina-design.webp', 'musica-ondas-neon-detalhado.webp', 'musica-fita-cassete-detalhado.webp', 'musica-palco-show-detalhado.webp', 'musica-equalizador-fogo-detalhado.webp', 'musica-galaxia-premium.webp', 'musica-dragao-missao.webp', 'musica-brasil-missao.webp', 'musica-carro-neon-missao.webp', 'sw.js', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png', 'icon-maskable-512.png', 'apple-touch-icon.png', ...STICKERS.map((s) => s.file), ...PREMIUM_EMOJIS.map((e) => e.file)]) {
    try { hash.update(fs.readFileSync(path.join(__dirname, file))); } catch { /* arquivo ausente */ }
  }
  frontendVersionCache = hash.digest('hex').slice(0, 12);
  return frontendVersionCache;
}
function noCacheHeaders(res) {
  res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');
  res.setHeader('Surrogate-Control', 'no-store');
  res.setHeader('CDN-Cache-Control', 'no-store');
}

// ---------- Abertura rápida ⚡ (cache inteligente, 2026-12-20) ----------
// Antes era no-store em tudo: toda abertura baixava 1,33 MB de novo
// num celular fraco. Agora:
// - arquivo com ?v=<hash da versão>: guardado no aparelho por 1 ano
//   (immutable) — a URL muda sozinha ao publicar, então a
//   atualização automática continua valendo, sem ficar preso.
// - imagem/arte sem versão: 1 dia + revalida atrás (SWR).
// - página, /api, sw.js, manifesto e APK: no-store (como antes).
// - app.js/style.css/página vão gzipados (1,33 MB -> ~320 KB).
const zlib = require('zlib');
const gzipCache = new Map();
function gzipBuffer(file, buf) {
  const hit = gzipCache.get(file);
  if (hit && hit.size === buf.length) return hit.gz;
  const gz = zlib.gzipSync(buf, { level: 9 });
  gzipCache.set(file, { size: buf.length, gz });
  return gz;
}
function sendGzipText(req, res, file, fullPath, contentType, readyBuf) {
  let buf = readyBuf;
  if (!buf) { try { buf = fs.readFileSync(fullPath); } catch { return res.status(404).end(); } }
  res.setHeader('Content-Type', contentType);
  res.setHeader('Vary', 'Accept-Encoding');
  if (/\bgzip\b/.test(req.headers['accept-encoding'] || '')) {
    const gz = gzipBuffer(file, buf);
    res.setHeader('Content-Encoding', 'gzip');
    res.setHeader('Content-Length', gz.length);
    return res.end(req.method === 'HEAD' ? undefined : gz);
  }
  res.setHeader('Content-Length', buf.length);
  return res.end(req.method === 'HEAD' ? undefined : buf);
}
function cacheHeadersFor(req, res, file) {
  const v = req.query && typeof req.query.v === 'string' ? req.query.v : '';
  if (v && v === frontendVersion()) {
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
  } else if (/\.(webp|png|jpg|jpeg|gif|svg)$/.test(file)) {
    res.setHeader('Cache-Control', 'public, max-age=86400, stale-while-revalidate=604800');
  } else {
    // js/css sem versão: guarda mas revalida (ETag) — nunca velho.
    res.setHeader('Cache-Control', 'no-cache');
  }
}

function sendCached(req, res, file) {
  cacheHeadersFor(req, res, file);
  if (file === 'app.js') return sendGzipText(req, res, file, path.join(__dirname, file), 'text/javascript; charset=utf-8');
  if (file === 'style.css') return sendGzipText(req, res, file, path.join(__dirname, file), 'text/css; charset=utf-8');
  res.sendFile(path.join(__dirname, file));
}
function sendIndex(req, res) {
  const version = frontendVersion();
  let html = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
  // ?v=<hash> fura qualquer cache antigo de app.js/style.css no aparelho.
  html = html.replace(/(app\.js|style\.css|splash\.webp)\?v=[^"']+/g, '$1?v=' + version);
  html = html.replace('<script src="app.js',
    '<script>window.CHAMAAI_VERSION = "' + version + '";</script>\n<script src="app.js');
  noCacheHeaders(res);
  sendGzipText(req, res, 'index.html:' + version, null, 'text/html; charset=utf-8', Buffer.from(html, 'utf8'));
}
app.get('/', sendIndex);
app.get('/index.html', sendIndex);
app.get('/style.css', (req, res) => sendCached(req, res, 'style.css'));
app.get('/app.js', (req, res) => sendCached(req, res, 'app.js'));
app.get('/splash.webp', (req, res) => sendCached(req, res, 'splash.webp'));
app.get('/tutorial-passo-1.webp', (req, res) => sendCached(req, res, 'tutorial-passo-1.webp')); // tutorial boas-vindas passo 1 🎓
app.get('/tutorial-passo-2.webp', (req, res) => sendCached(req, res, 'tutorial-passo-2.webp')); // tutorial boas-vindas passo 2 🎓
app.get('/tutorial-passo-3.webp', (req, res) => sendCached(req, res, 'tutorial-passo-3.webp')); // tutorial boas-vindas passo 3 🎓
app.get('/tutorial-passo-4.webp', (req, res) => sendCached(req, res, 'tutorial-passo-4.webp')); // tutorial boas-vindas passo 4 🎓
app.get('/tutorial-passo-5.webp', (req, res) => sendCached(req, res, 'tutorial-passo-5.webp')); // tutorial boas-vindas passo 5 🎓
app.get('/tutorial-passo-6.webp', (req, res) => sendCached(req, res, 'tutorial-passo-6.webp')); // tutorial boas-vindas passo 6 🎓
app.get('/fundo-carro-premium.webp', (req, res) => sendCached(req, res, 'fundo-carro-premium.webp')); // fundo 🏎️👑 do Pacote Carros Premium
app.get('/carro-neon-arte.webp', (req, res) => sendCached(req, res, 'carro-neon-arte.webp')); // arte do carrão (figurinha/wink) 🏎️👑
app.get('/fundo-halloween.webp', (req, res) => sendCached(req, res, 'fundo-halloween.webp')); // fundo 🎃👑 da Pasta Halloween
app.get('/borda-halloween.webp', (req, res) => sendCached(req, res, 'borda-halloween.webp')); // borda 🎃👑 da Pasta Halloween
app.get('/barra-halloween.webp', (req, res) => sendCached(req, res, 'barra-halloween.webp')); // barra do nome 🎃👑 da Pasta Halloween
app.get('/fundo-natal.webp', (req, res) => sendCached(req, res, 'fundo-natal.webp')); // fundo 🎄👑 do Pacote Natal
app.get('/borda-natal.webp', (req, res) => sendCached(req, res, 'borda-natal.webp')); // borda 🎄👑 do Pacote Natal
app.get('/barra-natal.webp', (req, res) => sendCached(req, res, 'barra-natal.webp')); // barra do nome 🎄👑 do Pacote Natal
app.get('/fundo-ano-novo.webp', (req, res) => sendCached(req, res, 'fundo-ano-novo.webp')); // fundo 🎆👑 do Pacote Ano Novo
app.get('/borda-ano-novo.webp', (req, res) => sendCached(req, res, 'borda-ano-novo.webp')); // borda 🎆👑 do Pacote Ano Novo
app.get('/barra-ano-novo.webp', (req, res) => sendCached(req, res, 'barra-ano-novo.webp')); // barra do nome 🎆👑 do Pacote Ano Novo
app.get('/borda-galaxia.webp', (req, res) => sendCached(req, res, 'borda-galaxia.webp')); // borda 🌌👑 do Pacote Galáxia Premium
app.get('/barra-galaxia.webp', (req, res) => sendCached(req, res, 'barra-galaxia.webp')); // barra do nome 🌌👑 do Pacote Galáxia Premium
app.get('/capa-galaxia.webp', (req, res) => sendCached(req, res, 'capa-galaxia.webp')); // capa 🌌👑 do Pacote Galáxia Premium
app.get('/borda-primavera.webp', (req, res) => sendCached(req, res, 'borda-primavera.webp')); // borda 🌸🦋 do Pacote Primavera (missão)
app.get('/barra-primavera.webp', (req, res) => sendCached(req, res, 'barra-primavera.webp')); // barra do nome 🌸🦋 do Pacote Primavera (missão)
app.get('/fundo-primavera.webp', (req, res) => sendCached(req, res, 'fundo-primavera.webp')); // fundo 🌸🦋 do Pacote Primavera (missão)
app.get('/musica-primavera-missao.webp', (req, res) => sendCached(req, res, 'musica-primavera-missao.webp')); // tema de mídia 🌸🦋 do Pacote Primavera (missão)
app.get('/efeito-dragao-premium.webp', (req, res) => sendCached(req, res, 'efeito-dragao-premium.webp')); // arte 🐉🔥 do efeito Dragão Premium
app.get('/efeito-rosto-cachorro.webp', (req, res) => sendCached(req, res, 'efeito-rosto-cachorro.webp')); // rosto de verdade cachorro (2026-12-22)
app.get('/efeito-rosto-gato.webp', (req, res) => sendCached(req, res, 'efeito-rosto-gato.webp')); // rosto de verdade gato (2026-12-22)
app.get('/efeito-rosto-dragao.webp', (req, res) => sendCached(req, res, 'efeito-rosto-dragao.webp')); // rosto de verdade dragao (2026-12-22)
app.get('/efeito-rosto-sapo.webp', (req, res) => sendCached(req, res, 'efeito-rosto-sapo.webp')); // rosto de verdade sapo (2026-12-22)
app.get('/efeito-rosto-raposa.webp', (req, res) => sendCached(req, res, 'efeito-rosto-raposa.webp')); // rosto de verdade raposa (2026-12-22)
app.get('/efeito-rosto-urso.webp', (req, res) => sendCached(req, res, 'efeito-rosto-urso.webp')); // rosto de verdade urso (2026-12-22)
app.get('/efeito-rosto-panda.webp', (req, res) => sendCached(req, res, 'efeito-rosto-panda.webp')); // rosto de verdade panda (2026-12-22)
app.get('/efeito-rosto-leao.webp', (req, res) => sendCached(req, res, 'efeito-rosto-leao.webp')); // rosto de verdade leao (2026-12-22)
app.get('/efeito-rosto-coelho.webp', (req, res) => sendCached(req, res, 'efeito-rosto-coelho.webp')); // rosto de verdade coelho (2026-12-22)
app.get('/efeito-rosto-halloween.webp', (req, res) => sendCached(req, res, 'efeito-rosto-halloween.webp')); // caveira aterrorizante Halloween (2026-12-22)
app.get('/efeito-rosto-mascara.webp', (req, res) => sendCached(req, res, 'efeito-rosto-mascara.webp')); // máscara preta/dourada + chapéu (2026-12-23)
app.get('/efeito-mascara-veneziana.webp', (req, res) => sendCached(req, res, 'efeito-mascara-veneziana.webp')); // Pasta Máscaras (2026-12-26)
app.get('/efeito-mascara-caveira-mexicana.webp', (req, res) => sendCached(req, res, 'efeito-mascara-caveira-mexicana.webp')); // Pasta Máscaras (2026-12-26)
app.get('/efeito-mascara-raposa.webp', (req, res) => sendCached(req, res, 'efeito-mascara-raposa.webp')); // Pasta Máscaras (2026-12-26)
app.get('/efeito-mascara-neon.webp', (req, res) => sendCached(req, res, 'efeito-mascara-neon.webp')); // Pasta Máscaras (2026-12-26)
app.get('/efeito-mascara-leao-dourado.webp', (req, res) => sendCached(req, res, 'efeito-mascara-leao-dourado.webp')); // Pasta Máscaras (2026-12-26)
app.get('/capa-loja-perfil-lenda.webp', (req, res) => sendCached(req, res, 'capa-loja-perfil-lenda.webp')); // capa real da Loja sem emoji (2026-12-26)
app.get('/capa-loja-carros-premium.webp', (req, res) => sendCached(req, res, 'capa-loja-carros-premium.webp')); // capa real da Loja sem emoji (2026-12-26)
app.get('/capa-loja-anjo-angelical.webp', (req, res) => sendCached(req, res, 'capa-loja-anjo-angelical.webp')); // capa real da Loja sem emoji (2026-12-26)
app.get('/capa-loja-mascaras.webp', (req, res) => sendCached(req, res, 'capa-loja-mascaras.webp')); // capa real da Loja sem emoji (2026-12-26)
app.get('/efeito-juba-leao.webp', (req, res) => sendCached(req, res, 'efeito-juba-leao.webp')); // Juba de Leão (2026-12-26)
app.get('/capa-loja-juba-leao.webp', (req, res) => sendCached(req, res, 'capa-loja-juba-leao.webp')); // capa real Juba de Leão (2026-12-26)
app.get('/efeito-rosto-papai-noel.webp', (req, res) => sendCached(req, res, 'efeito-rosto-papai-noel.webp')); // cara do Papai Noel 🎅 (2026-12-25)
app.get('/efeito-virada-dourada.webp', (req, res) => sendCached(req, res, 'efeito-virada-dourada.webp')); // coroa Virada Dourada 👑 (2026-12-28)
app.get('/capa-loja-virada-dourada.webp', (req, res) => sendCached(req, res, 'capa-loja-virada-dourada.webp')); // capa Loja Virada Dourada (2026-12-28)
app.get('/efeito-bicho-tigre.webp', (req, res) => sendCached(req, res, 'efeito-bicho-tigre.webp')); // Tigre (2026-12-28)
app.get('/capa-loja-bicho-tigre.webp', (req, res) => sendCached(req, res, 'capa-loja-bicho-tigre.webp')); // capa Loja Tigre (2026-12-28)
app.get('/efeito-bicho-onca.webp', (req, res) => sendCached(req, res, 'efeito-bicho-onca.webp')); // Onça-pintada (2026-12-28)
app.get('/capa-loja-bicho-onca.webp', (req, res) => sendCached(req, res, 'capa-loja-bicho-onca.webp')); // capa Loja Onça (2026-12-28)
app.get('/efeito-bicho-tigre-foto.webp', (req, res) => sendCached(req, res, 'efeito-bicho-tigre-foto.webp')); // Tigre foto completa (2026-12-28)
app.get('/efeito-bicho-onca-foto.webp', (req, res) => sendCached(req, res, 'efeito-bicho-onca-foto.webp')); // Onça foto completa (2026-12-28)
app.get('/efeito-anjo-angelical.webp', (req, res) => sendCached(req, res, 'efeito-anjo-angelical.webp')); // asas brancas + aureola dourada (2026-12-25)
app.get('/efeito-anjo-dourado.webp', (req, res) => sendCached(req, res, 'efeito-anjo-dourado.webp')); // asas de ouro + duas aureolas + brilho radiante (2026-12-25)
app.get('/efeito-anjo-celeste.webp', (req, res) => sendCached(req, res, 'efeito-anjo-celeste.webp')); // asas branco-azuladas + aureola azul (2026-12-25)
app.get('/som-bateria.mp3', (req, res) => sendCached(req, res, 'som-bateria.mp3')); // Sons da live reais (2026-12-26)
app.get('/som-risada.mp3', (req, res) => sendCached(req, res, 'som-risada.mp3')); // Sons da live reais (2026-12-26)
app.get('/som-aplauso.mp3', (req, res) => sendCached(req, res, 'som-aplauso.mp3')); // Sons da live reais (2026-12-26)
app.get('/som-buzina.mp3', (req, res) => sendCached(req, res, 'som-buzina.mp3')); // Sons da live reais (2026-12-26)
app.get('/som-suspense.mp3', (req, res) => sendCached(req, res, 'som-suspense.mp3')); // Sons da live reais (2026-12-26)
app.get('/som-apito.mp3', (req, res) => sendCached(req, res, 'som-apito.mp3')); // Sons da live reais (2026-12-26)
app.get('/som-campainha.mp3', (req, res) => sendCached(req, res, 'som-campainha.mp3')); // Sons da live reais (2026-12-26)
app.get('/som-explosao.mp3', (req, res) => sendCached(req, res, 'som-explosao.mp3')); // Sons da live reais (2026-12-26)
app.get('/som-moeda.mp3', (req, res) => sendCached(req, res, 'som-moeda.mp3')); // Sons da live reais (2026-12-26)
app.get('/som-trombeta.mp3', (req, res) => sendCached(req, res, 'som-trombeta.mp3')); // Sons da live reais (2026-12-26)
app.get('/som-sirene.mp3', (req, res) => sendCached(req, res, 'som-sirene.mp3')); // Sons da live reais (2026-12-26)
app.get('/efeito-galaxia-lua.webp', (req, res) => sendCached(req, res, 'efeito-galaxia-lua.webp')); // lua real da Galáxia Real 🌠 (2026-12-23)
app.get('/efeito-galaxia-saturno.webp', (req, res) => sendCached(req, res, 'efeito-galaxia-saturno.webp')); // Saturno real da Galáxia Real 🌠 (2026-12-23)
app.get('/efeito-anime-sakura.webp', (req, res) => sendCached(req, res, 'efeito-anime-sakura.webp')); // galho de sakura do Anime 🌸 (2026-12-23)
app.get('/borda-anime-sakura.webp', (req, res) => sendCached(req, res, 'borda-anime-sakura.webp')); // Pacote Anime 🎌 (leão, 2026-12-23)
app.get('/borda-anime-neon-toquio.webp', (req, res) => sendCached(req, res, 'borda-anime-neon-toquio.webp')); // Pacote Anime 🎌 (leão, 2026-12-23)
app.get('/borda-anime-samurai.webp', (req, res) => sendCached(req, res, 'borda-anime-samurai.webp')); // Pacote Anime 🎌 (leão, 2026-12-23)
app.get('/borda-anime-fuji.webp', (req, res) => sendCached(req, res, 'borda-anime-fuji.webp')); // Pacote Anime 🎌 (leão, 2026-12-23)
app.get('/capa-anime-toquio.webp', (req, res) => sendCached(req, res, 'capa-anime-toquio.webp')); // Pacote Anime 🎌 (leão, 2026-12-23)
app.get('/capa-anime-fuji.webp', (req, res) => sendCached(req, res, 'capa-anime-fuji.webp')); // Pacote Anime 🎌 (leão, 2026-12-23)
app.get('/capa-anime-templo.webp', (req, res) => sendCached(req, res, 'capa-anime-templo.webp')); // Pacote Anime 🎌 (leão, 2026-12-23)
app.get('/capa-anime-onda.webp', (req, res) => sendCached(req, res, 'capa-anime-onda.webp')); // Pacote Anime 🎌 (leão, 2026-12-23)
app.get('/fundo-anime-noite-sakura.webp', (req, res) => sendCached(req, res, 'fundo-anime-noite-sakura.webp')); // Pacote Anime 🎌 (leão, 2026-12-23)
app.get('/fundo-anime-toquio-neon.webp', (req, res) => sendCached(req, res, 'fundo-anime-toquio-neon.webp')); // Pacote Anime 🎌 (leão, 2026-12-23)
app.get('/fundo-anime-onda.webp', (req, res) => sendCached(req, res, 'fundo-anime-onda.webp')); // Pacote Anime 🎌 (leão, 2026-12-23)
app.get('/fundo-anime-templo.webp', (req, res) => sendCached(req, res, 'fundo-anime-templo.webp')); // Pacote Anime 🎌 (leão, 2026-12-23)
app.get('/barra-anime-sakura.webp', (req, res) => sendCached(req, res, 'barra-anime-sakura.webp')); // Pacote Anime 🎌 (leão, 2026-12-23)
app.get('/barra-anime-neon.webp', (req, res) => sendCached(req, res, 'barra-anime-neon.webp')); // Pacote Anime 🎌 (leão, 2026-12-23)
app.get('/barra-anime-samurai.webp', (req, res) => sendCached(req, res, 'barra-anime-samurai.webp')); // Pacote Anime 🎌 (leão, 2026-12-23)
app.get('/barra-anime-fuji.webp', (req, res) => sendCached(req, res, 'barra-anime-fuji.webp')); // Pacote Anime 🎌 (leão, 2026-12-23)
app.get('/chama-real.webp', (req, res) => sendCached(req, res, 'chama-real.webp')); // fogo real do dragao (2026-12-22)
app.get('/chama-curva.webp', (req, res) => sendCached(req, res, 'chama-curva.webp')); // chama curvada dos chifres (2026-12-22)
app.get('/efeito-flores-fundo.webp', (req, res) => sendCached(req, res, 'efeito-flores-fundo.webp')); // fundo 🌸 do efeito Fundo de flores (sem arco)
app.get('/efeito-flores-petalas.webp', (req, res) => sendCached(req, res, 'efeito-flores-petalas.webp')); // pétalas rosas reais 🌸 (efeito Flores)
app.get('/efeito-flores-raras.webp', (req, res) => sendCached(req, res, 'efeito-flores-raras.webp')); // chuva de pétalas raras 🌺 (Fundo de flores, na frente)
app.get('/efeito-borboletas-reais.webp', (req, res) => sendCached(req, res, 'efeito-borboletas-reais.webp')); // borboletas reais 🦋 (efeito Borboletas)
app.get('/final-video-chamaai.webp', (req, res) => sendCached(req, res, 'final-video-chamaai.webp')); // final de vídeo 🔥 (tela escura aprovada)
app.get('/musica-vinil-detalhado.webp', (req, res) => sendCached(req, res, 'musica-vinil-detalhado.webp')); // vinil detalhado aprovado 🎵 (base grátis)
app.get('/musica-pagina-design.webp', (req, res) => sendCached(req, res, 'musica-pagina-design.webp')); // fundo da página de música aprovada 🎵
app.get('/musica-ondas-neon-detalhado.webp', (req, res) => sendCached(req, res, 'musica-ondas-neon-detalhado.webp')); // ondas neon detalhado aprovado 🎵 (Premium)
app.get('/musica-fita-cassete-detalhado.webp', (req, res) => sendCached(req, res, 'musica-fita-cassete-detalhado.webp')); // fita cassete detalhada aprovada 🎵 (Premium)
app.get('/musica-palco-show-detalhado.webp', (req, res) => sendCached(req, res, 'musica-palco-show-detalhado.webp')); // palco de show detalhado aprovado 🎵 (Premium)
app.get('/musica-equalizador-fogo-detalhado.webp', (req, res) => sendCached(req, res, 'musica-equalizador-fogo-detalhado.webp')); // equalizador de fogo detalhado aprovado 🎵 (Premium)
app.get('/musica-galaxia-premium.webp', (req, res) => sendCached(req, res, 'musica-galaxia-premium.webp')); // galáxia edição premium aprovada 🌌👑
app.get('/musica-dragao-missao.webp', (req, res) => sendCached(req, res, 'musica-dragao-missao.webp')); // dragão exclusivo de missão 🐉🎯
app.get('/musica-brasil-missao.webp', (req, res) => sendCached(req, res, 'musica-brasil-missao.webp')); // brasil exclusivo de missão 🇧🇷🎯
app.get('/musica-carro-neon-missao.webp', (req, res) => sendCached(req, res, 'musica-carro-neon-missao.webp')); // carro neon exclusivo de missão 🏎️🎯
app.get('/sw.js', (req, res) => sendNoCache(res, 'sw.js')); // service worker (notificações + instalável)
app.get('/manifest.webmanifest', (req, res) => { // PWA instalável 📲
  res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
  res.type('application/manifest+json').sendFile(path.join(__dirname, 'manifest.webmanifest'));
});
// APK Android (TWA) — link DIRETO de download, sem precisar entrar no site:
// https://chamaai-production.up.railway.app/chamaai.apk
// Regra do wilton: trocou de servidor, troca o APK na hora (o APK aponta
// para o domínio do servidor atual; servidor novo = APK novo + assetlinks).
app.get('/chamaai.apk', (req, res) => {
  res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
  res.download(path.join(__dirname, 'chamaai.apk'), 'chamaai.apk');
});
app.get('/baixar', (req, res) => res.redirect(302, '/chamaai.apk'));
// Verificação do APK (TWA): sem isso o Android mostra a barra do navegador.
app.get('/.well-known/assetlinks.json', (req, res) => {
  res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
  res.json([{
    relation: ['delegate_permission/common.handle_all_urls'],
    target: {
      namespace: 'android_app',
      package_name: 'br.com.chamaai.app',
      sha256_cert_fingerprints: ['75:05:3F:2D:76:60:B0:52:62:98:2C:0D:C6:99:EF:75:7E:2A:0F:B5:44:D2:1A:DC:49:A4:DE:68:4A:4C:3A:47'],
    },
  }]);
});
for (const icon of ['icon-192.png', 'icon-512.png', 'icon-maskable-512.png', 'apple-touch-icon.png']) {
  app.get('/' + icon, (req, res) => sendCached(req, res, icon));
}
for (const sticker of STICKERS) {
  app.get('/' + sticker.file, (req, res) => sendCached(req, res, sticker.file));
}
for (const emoji of PREMIUM_EMOJIS) {
  app.get('/' + emoji.file, (req, res) => sendCached(req, res, emoji.file));
}
// Atualização automática do APK 📲: o app instalado compara a versão dele
// com esta e, se houver APK mais novo, avisa a pessoa e baixa pelo link
// direto (a pessoa só confirma a instalação no Android).
// REGRA: gerou APK novo -> sobe versionCode E versionName aqui, na MESMA
// publicação do chamaai.apk, sempre com a mesma chave de assinatura
// (senão o Android não instala por cima e a pessoa perde a atualização).
const APK_VERSION = {
  versionCode: 2,
  versionName: '1.0.1',
  url: '/chamaai.apk',
  notes: 'Atualização automática do aplicativo: a partir de agora o ChamaAí avisa sozinho quando tiver versão nova.',
  mandatory: false,
};
app.get('/api/apk-version', (req, res) => {
  noCacheHeaders(res);
  res.json({ ok: true, app: 'ChamaAí', apk: APK_VERSION });
});
app.get('/api/version', (req, res) => {
  noCacheHeaders(res);
  res.json({ ok: true, app: 'ChamaAí', version: frontendVersion(), apk: APK_VERSION });
});

function auth(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : '';
  try {
    const payload = jwt.verify(token, JWT_SECRET);
    req.user = userById(payload.sub);
    if (!req.user) return res.status(401).json({ error: 'Sessão inválida.' });
    next();
  } catch {
    return res.status(401).json({ error: 'Sessão expirada. Entre de novo.' });
  }
}
function issueToken(u) {
  return jwt.sign({ sub: u.id }, JWT_SECRET, { expiresIn: JWT_EXPIRES_IN });
}

app.get('/api/health', (req, res) => {
  res.json({ ok: true, app: 'ChamaAí', users: db.users.length, online: online.size, time: now() });
});

// ICE servers para o WebRTC (STUN público + TURN opcional via ambiente)
app.get('/api/config', (req, res) => {
  const iceServers = [{ urls: 'stun:stun.l.google.com:19302' }];
  if (process.env.TURN_URL) {
    iceServers.push({
      urls: process.env.TURN_URL,
      username: process.env.TURN_USERNAME || '',
      credential: process.env.TURN_CREDENTIAL || '',
    });
  }
  res.json({ iceServers });
});

app.post('/api/register', async (req, res) => {
  const email = clean(req.body.email, 120).toLowerCase();
  const password = typeof req.body.password === 'string' ? req.body.password : '';
  const nickname = clean(req.body.nickname, 40);
  if (!EMAIL_RE.test(email)) return res.status(400).json({ error: 'E-mail inválido.' });
  if (password.length < 6) return res.status(400).json({ error: 'A senha precisa de pelo menos 6 caracteres.' });
  if (!nickname) return res.status(400).json({ error: 'Escolha um apelido.' });
  // Convite 🎁: código do link (?convite=CODIGO). Auto-convite (código
  // da própria conta/e-mail) não vale; código inválido não bloqueia o
  // cadastro, só não gera bonificação. Um convite por conta nova.
  const inviter = inviterByCode(req.body.inviteCode || req.body.convite);
  if (inviter && inviter.email === email) {
    return res.status(400).json({ error: 'Auto-convite não vale. Compartilhe seu link com outra pessoa! 🎁' });
  }
  if (userByEmail(email)) return res.status(409).json({ error: 'Já existe conta com esse e-mail.' });
  let birth;
  try { birth = parseBirth(req.body); } catch (e) { return res.status(400).json({ error: e.message }); }
  const user = {
    id: id(), email, passwordHash: await bcrypt.hash(password, 10),
    nickname, nameColor: '', phrase: '', city: '', showCity: true, avatar: '', status: 'online',
    nowPlaying: '', showNowPlaying: true,
    radarOptIn: false, lat: null, lng: null, createdAt: now(),
    points: WELCOME_POINTS + (inviter ? INVITE_POINTS_INVITED : 0),
    welcomeBonus: true, needsTutorial: true, missions: null, missionRewards: {}, missionRewardFlames: 0, chosenBorder: null,
    ownedStateBorders: [], chosenStateBorder: null, chosenInfluencerBorder: null,
    ownedBorders: [], chosenPremiumBorder: null,
    background: DEFAULT_BACKGROUND, ownedBackgrounds: [], ownedPremiumEmojis: [], ownedWinks: [], ownedStickerKits: [], ownedSignos: [], ownedPhotoEffects: [],
    coverPhoto: '', coverBackground: '', ownedCovers: [], flamesSpent: 0,
    musicTheme: DEFAULT_MUSIC_THEME, ownedMusicThemes: [],
    ringtone: DEFAULT_RINGTONE, ownedRingtones: [],
    cardFrame: DEFAULT_CARD_FRAME, ownedCardFrames: [],
    nameBar: DEFAULT_NAME_BAR, ownedNameBars: [], shopCart: [], shopWishlist: [],
    birthDay: birth ? birth.day : null, birthMonth: birth ? birth.month : null,
    inviteCode: '', invitedById: null, inviteRewarded: false,
    animalStats: { calls: 0, photos: 0, statuses: 0, friends: 0, chatPeople: [], loginDays: [] },
    unlockedAnimalEffects: [],
    pendingToasts: [{ welcomeBonus: { points: WELCOME_POINTS } }],
  };
  if (inviter) {
    user.pendingToasts.push({ inviteBonus: {
      points: INVITE_POINTS_INVITED,
      inviterNickname: typeof inviter.nickname === 'string' ? inviter.nickname : '',
    } });
  }
  db.users.push(user);
  ensureInviteCode(user); // código próprio pra divulgar também
  touchLogin(user); // criar conta já é entrar hoje (confirma o convite)
  if (inviter) rewardInvite(inviter, user);
  saveDb();
  res.status(201).json({ token: issueToken(user), user: ownProfile(user) });
});

app.post('/api/login', async (req, res) => {
  const email = clean(req.body.email, 120).toLowerCase();
  const password = typeof req.body.password === 'string' ? req.body.password : '';
  const user = userByEmail(email);
  if (!user || !(await bcrypt.compare(password, user.passwordHash))) {
    return res.status(401).json({ error: 'E-mail ou senha incorretos.' });
  }
  touchLogin(user);
  res.json({ token: issueToken(user), user: ownProfile(user) });
});

app.get('/api/me', auth, (req, res) => {
  touchLogin(req.user); // sessão restaurada também é entrar hoje
  res.json({ user: ownProfile(req.user) });
});

// Tutorial de boas-vindas 🎓 (wilton, 2026-12-20): aparece sozinho só
// pra quem acabou de criar a conta; fechar (pular, ver depois, voltar
// ou terminar os 6 passos) marca aqui pra não aparecer de novo em
// nenhum aparelho. Rever depois é pelo perfil, sem mexer nesta marca.
app.post('/api/tutorial/seen', auth, (req, res) => {
  if (req.user.needsTutorial) {
    req.user.needsTutorial = false;
    saveDb();
  }
  res.json({ ok: true, tutorialPending: false });
});

// Notificação com app fechado 🔔📲: chave pública pro aparelho se
// inscrever, inscrição/desinscrição por conta e teste. A privada
// nunca sai do servidor. Sem variáveis VAPID, enabled=false e o
// cliente nem oferece a tela (app segue normal).
app.get('/api/push/config', auth, (req, res) => {
  res.json({
    ok: true,
    enabled: pushEnabled(),
    publicKey: pushEnabled() ? VAPID_PUBLIC_KEY : '',
    devices: pushSubsOf(req.user.id).length,
  });
});
app.post('/api/push/subscribe', auth, (req, res) => {
  if (!pushEnabled()) {
    return res.status(503).json({ error: 'Notificação com app fechado ainda não está ligada no servidor. 🔔' });
  }
  const sub = validPushSubscription(req.body || {});
  if (!sub) return res.status(400).json({ error: 'Inscrição de notificação inválida neste aparelho. 🔔' });
  const list = pushSubsList();
  const existing = list.find((s) => s && s.endpoint === sub.endpoint);
  if (existing) {
    // Mesmo aparelho: atualiza chaves e passa pra conta logada agora
    // (trocar de conta no mesmo celular não avisa a conta antiga).
    existing.userId = req.user.id;
    existing.keys = sub.keys;
    existing.updatedAt = now();
  } else {
    list.push({ id: id(), userId: req.user.id, ...sub,
      createdAt: now(), updatedAt: now() });
  }
  // Teto de aparelhos por conta: os mais antigos saem primeiro.
  const mine = pushSubsOf(req.user.id)
    .sort((a, b) => String(a.updatedAt || a.createdAt || '')
      .localeCompare(String(b.updatedAt || b.createdAt || '')));
  if (mine.length > MAX_PUSH_SUBS_PER_USER) {
    const drop = new Set(mine.slice(0, mine.length - MAX_PUSH_SUBS_PER_USER)
      .map((s) => s.endpoint));
    db.pushSubscriptions = list.filter((s) => s && !drop.has(s.endpoint));
  }
  saveDb();
  res.json({ ok: true, devices: pushSubsOf(req.user.id).length });
});
app.post('/api/push/unsubscribe', auth, (req, res) => {
  const endpoint = clean(req.body && req.body.endpoint, 1000);
  if (endpoint) {
    db.pushSubscriptions = pushSubsList().filter(
      (s) => s && !(s.userId === req.user.id && s.endpoint === endpoint));
  } else {
    // Sem endpoint: desliga todos os aparelhos da conta.
    db.pushSubscriptions = pushSubsList().filter(
      (s) => s && s.userId !== req.user.id);
  }
  saveDb();
  res.json({ ok: true, devices: pushSubsOf(req.user.id).length });
});
const pushTestLog = new Map(); // userId -> [ms] (memória, anti-spam)
app.post('/api/push/test', auth, async (req, res) => {
  if (!pushEnabled()) {
    return res.status(503).json({ error: 'Notificação com app fechado ainda não está ligada no servidor. 🔔' });
  }
  const t = Date.now();
  const log = (pushTestLog.get(req.user.id) || []).filter((x) => t - x < 60000);
  if (log.length >= 3) {
    return res.status(429).json({ error: 'Calma aí! Espera um pouquinho pra testar de novo. 🔔' });
  }
  log.push(t); pushTestLog.set(req.user.id, log);
  const devices = pushSubsOf(req.user.id).length;
  if (!devices) {
    return res.status(409).json({ error: 'Nenhum aparelho inscrito ainda. Ative as notificações primeiro. 🔔' });
  }
  const sent = await sendPushToUser(req.user.id, {
    title: 'ChamaAí 📣',
    body: '🔔 Teste deu certo: o ChamaAí te avisa mesmo com o aplicativo fechado!',
    tag: 'chamaai-teste',
    data: { kind: 'test' },
  }, { urgency: 'high', ttl: 3600 });
  res.json({ ok: true, devices, sent });
});


// Base do dono 👑 (pedido do wilton, 2026-12-10): aba diferenciada
// no canto, só a conta do dono — nem a Ana (liberação total dela é
// de itens, não de base). Mostra quantas contas/perfis já entraram,
// quem está online, por quem cada conta foi encaminhada (convite 🎁)
// ou se entrou direto, e o ranking de quem divulga mais (convidados
// pelo link). SEM e-mail, senha/hash, data de nascimento, pontos
// (privados) nem localização — só apelido/foto/nível/online/data e
// o apelido de quem encaminhou. Outra conta = 403, sem login = 401.
// Perfis em ordem de criação (mais antigo primeiro); ranking por
// convidados (mais primeiro).

// Alerta de bugs 🐞: aparelho logado avisa erro de tela/imagem/API
// (só tipo/tela/mensagem limpa — servidor descarta qualquer outro
// campo e NÃO grava quem avisou). Limite por conta em memória só
// pra não inundar; o dono lê/resolve na Base 👑.
const bugReportLog = new Map(); // userId -> [ms] (memória, não grava)
app.post('/api/bug-alerts', auth, (req, res) => {
  const t = Date.now();
  const log = (bugReportLog.get(req.user.id) || []).filter((x) => t - x < 60000);
  if (log.length >= 10) return res.json({ ok: true, throttled: true });
  log.push(t); bugReportLog.set(req.user.id, log);
  const b = req.body || {};
  recordBugAlert({ source: 'cliente', kind: b.kind, where: b.where,
    status: b.status, message: b.message });
  res.json({ ok: true });
});
app.get('/api/owner/bug-alerts', auth, (req, res) => {
  if (!isOwnerAccount(req.user)) {
    return res.status(403).json({ error: 'Alertas de bugs só do dono do ChamaAí. 👑' });
  }
  const alerts = compactBugAlerts().slice(0, 50).map(publicBugAlert);
  res.json({ alerts, openCount: alerts.filter((a) => !a.resolved).length });
});
app.post('/api/owner/bug-alerts/resolve', auth, (req, res) => {
  if (!isOwnerAccount(req.user)) {
    return res.status(403).json({ error: 'Alertas de bugs só do dono do ChamaAí. 👑' });
  }
  const targetId = clean(req.body && req.body.id, 60);
  for (const a of bugAlertsList()) {
    if (!targetId || a.id === targetId) a.resolved = true;
  }
  saveDb();
  const alerts = compactBugAlerts().slice(0, 50).map(publicBugAlert);
  res.json({ ok: true, alerts, openCount: alerts.filter((a) => !a.resolved).length });
});

app.get('/api/owner/profiles', auth, (req, res) => {
  if (!isOwnerAccount(req.user)) {
    return res.status(403).json({ error: 'Base só do dono do ChamaAí. 👑' });
  }
  const users = db.users
    .filter((u) => u && typeof u.id === 'string')
    .slice()
    .sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || '')));
  const byId = new Map(users.map((u) => [u.id, u]));
  // Encaminhamento válido = convite confirmado no cadastro
  // (invitedById + inviteRewarded, como no contador de convidados),
  // de outra conta que ainda existe. O resto entrou direto.
  const inviterOf = (u) => {
    if (!u || u.inviteRewarded !== true || !u.invitedById || u.invitedById === u.id) return null;
    return byId.get(u.invitedById) || null;
  };
  const invitedCount = new Map();
  const lastInvitedAt = new Map();
  for (const u of users) {
    const inviter = inviterOf(u);
    if (!inviter) continue;
    invitedCount.set(inviter.id, (invitedCount.get(inviter.id) || 0) + 1);
    const created = typeof u.createdAt === 'string' && !Number.isNaN(Date.parse(u.createdAt))
      ? u.createdAt : null;
    if (created && (!lastInvitedAt.has(inviter.id) || created > lastInvitedAt.get(inviter.id))) {
      lastInvitedAt.set(inviter.id, created);
    }
  }
  const profiles = users.map((u) => {
    ensureOwnerLevel(u);
    // Relação com o dono pro botão ➕ Adicionar na Base (wilton,
    // 2026-12-10): accepted | pending-out | pending-in | null,
    // igual à busca/perfil. Sem e-mail; pedido vai pelo caminho
    // sem e-mail existente (POST /api/contacts/request-user).
    const rel = u.id === req.user.id ? null : friendshipBetween(req.user.id, u.id);
    const lvl = levelForPoints(u.points);
    const created = typeof u.createdAt === 'string' && !Number.isNaN(Date.parse(u.createdAt))
      ? u.createdAt : null;
    const inviter = inviterOf(u);
    return {
      id: u.id,
      nickname: typeof u.nickname === 'string' ? u.nickname.slice(0, 80) : '',
      avatar: cleanAvatar(u),
      level: lvl.level,
      levelName: lvl.name,
      border: borderLevelOf(u),
      stateBorder: stateBorderOf(u),
      // Borda influencer 👑✨ em uso/desbloqueada, pra ele ver o
      // nível de divulgação de cada VIP na Base.
      influencerBorder: influencerBorderOf(u, invitedCount.get(u.id) || 0),
      influencerBorderUnlocked: influencerBorderUnlockedLevel(u, invitedCount.get(u.id) || 0),
      online: online.has(u.id),
      status: online.has(u.id) ? (STATUSES.includes(u.status) ? u.status : 'online') : 'offline',
      createdAt: created,
      followersCount: followersCountOf(u.id),
      invitedCount: invitedCount.get(u.id) || 0,
      // Carta VIP 👑: liberação total (divulgador/influenciador).
      vip: isVipAccount(u),
      // Dar/tirar VIP e abençoar (wilton, 2026-12-11): origem da
      // carta e se dá pra tirar (dono/Ana nunca), só pra Base dele.
      vipSource: vipSourceOf(u),
      vipRemovable: vipRemovableOf(u),
      // Assinante pago: vencimento pra Base (sem dado pessoal).
      vipPaidUntil: vipPaidActive(u) ? u.vipPaidUntil : null,
      vipDaysLeft: vipDaysLeft(u),
      // Bênçãos que o "tirar tudo" remove (wilton, 2026-12-12).
      blessedCount: Array.isArray(u.ownerBlessedItems) ? u.ownerBlessedItems.length : 0,
      giftRemovableCount: removableGiftKeysOf(u).length,
      // Por quem foi encaminhada 🎁 — só apelido/foto, sem dado pessoal.
      invitedBy: inviter ? {
        id: inviter.id,
        nickname: typeof inviter.nickname === 'string' ? inviter.nickname.slice(0, 80) : '',
        avatar: cleanAvatar(inviter),
        vip: isVipAccount(inviter),
      } : null,
      source: inviter ? 'convite' : 'direto',
      isSelf: u.id === req.user.id,
      isContact: !!(rel && rel.status === 'accepted'),
      contactStatus: !rel ? null
        : (rel.status === 'accepted' ? 'accepted'
          : (rel.fromId === req.user.id ? 'pending-out' : 'pending-in')),
      contactFriendshipId: rel ? rel.id : null,
    };
  });
  // Ranking de divulgadores 📣: quem trouxe mais gente pelo convite.
  // Empate: quem fechou o último convite antes vem primeiro.
  const ranking = profiles
    .filter((p) => p.invitedCount > 0)
    .slice()
    .sort((a, b) => (b.invitedCount - a.invitedCount)
      || String(lastInvitedAt.get(a.id) || '').localeCompare(String(lastInvitedAt.get(b.id) || ''))
      || a.nickname.localeCompare(b.nickname))
    .map((p, i) => ({
      rank: i + 1,
      id: p.id,
      nickname: p.nickname,
      avatar: p.avatar,
      level: p.level,
      levelName: p.levelName,
      online: p.online,
      followersCount: p.followersCount,
      invitedCount: p.invitedCount,
      vip: !!p.vip,
      influencerBorder: p.influencerBorder || 0,
      lastInvitedAt: lastInvitedAt.get(p.id) || null,
      isSelf: p.isSelf,
      isContact: p.isContact,
      contactStatus: p.contactStatus,
      contactFriendshipId: p.contactFriendshipId,
    }));
  const referredCount = profiles.filter((p) => p.source === 'convite').length;
  // Carta VIP 👑: lista de quem tem liberação total (divulgadores/
  // influenciadores, mais dono/Ana), pra o dono saber quem são as
  // pessoas da carta VIP. Mesma ordem de criação, sem dado pessoal.
  const vips = profiles.filter((p) => p.vip).map((p) => ({
    id: p.id,
    nickname: p.nickname,
    avatar: p.avatar,
    level: p.level,
    levelName: p.levelName,
    border: p.border,
    stateBorder: p.stateBorder,
    influencerBorder: p.influencerBorder || 0,
    influencerBorderUnlocked: p.influencerBorderUnlocked || 0,
    online: p.online,
    status: p.status,
    createdAt: p.createdAt,
    followersCount: p.followersCount,
    invitedCount: p.invitedCount,
    vip: true,
    vipSource: p.vipSource,
    vipRemovable: p.vipRemovable,
    vipPaidUntil: p.vipPaidUntil || null,
    vipDaysLeft: p.vipDaysLeft || 0,
    isSelf: p.isSelf,
    isContact: p.isContact,
    contactStatus: p.contactStatus,
    contactFriendshipId: p.contactFriendshipId,
  }));
  res.json({
    total: profiles.length,
    onlineCount: profiles.filter((p) => p.online).length,
    referredCount,
    directCount: profiles.length - referredCount,
    vipCount: vips.length,
    vips,
    profiles,
    ranking,
    // Catálogo pra abençoar 🙏: chaves/labels dos itens liberáveis.
    blessCatalog: blessCatalog(),
    blessKindLabels: BLESS_KIND_LABELS,
  });
});

// Dar/tirar carta VIP 👑 da Base (wilton, 2026-12-11): prevenção —
// ele mesmo libera quem quiser, sem depender de apelido na lista nem
// de pedir pra ninguém. Dar = liberação total + coroazinha, igual
// divulgador; tirar = volta ao normal (item comprado/abençoado fica).
// Dono e Ana nunca tiram (regra dele). Só o dono chama: outra conta
// 403, sem login 401. A pessoa recebe aviso (na hora ou ao entrar).
app.post('/api/owner/vip', auth, (req, res) => {
  if (!isOwnerAccount(req.user)) {
    return res.status(403).json({ error: 'Dar/tirar VIP só o dono do ChamaAí. 👑' });
  }
  const target = userById(clean(req.body && req.body.userId, 60));
  if (!target) return res.status(404).json({ error: 'Pessoa não encontrada na base.' });
  const grant = req.body && req.body.grant;
  if (grant !== true && grant !== false) {
    return res.status(400).json({ error: 'Informe se é pra dar ou tirar o VIP.' });
  }
  if (grant) {
    const already = hasPermanentFullAccess(target);
    if (!already && typeof target.pointsBeforeVip !== 'number') {
      target.pointsBeforeVip = typeof target.points === 'number' ? target.points : 0;
    }
    target.ownerVip = true;
    target.ownerVipRevoked = false;
    target.ownerUnlocksRevoked = false;
    target.fullAccessUnlocked = true;
    target.photoEffectsUnlocked = true;
    ensureOwnerLevel(target); // VIP é nível Lenda, igual divulgador
    if (!already) notifyOwnerGift(target, { vipGranted: true });
    saveDb();
    return res.json({ ok: true, already, vip: true, vipSource: vipSourceOf(target),
      vipRemovable: vipRemovableOf(target) });
  }
  if (isOwnerAccount(target) || fullAccessKeyOf(target) === 'ana') {
    return res.status(400).json({ error: 'O VIP do dono e da Ana não tira. 👑' });
  }
  const was = hasPermanentFullAccess(target);
  target.ownerVip = false;
  target.ownerVipRevoked = true;
  target.fullAccessUnlocked = false;
  restorePointsBeforeVip(target);
  // Assinante pago continua VIP até vencer, mesmo tirando o permanente.
  if (was && !isVipAccount(target)) notifyOwnerGift(target, { vipRemoved: true });
  saveDb();
  return res.json({ ok: true, already: !was, vip: isVipAccount(target),
    vipSource: vipSourceOf(target), vipRemovable: vipRemovableOf(target) });
});

// Abençoar 🙏 da Base (wilton, 2026-12-11): escolher a pessoa e
// liberar figurinhas/efeitos/fundos/itens de graça, sem pagar.
// Chaves validadas no catálogo do servidor (cliente não inventa
// item), no máximo 20 por bênção. A pessoa recebe aviso com o que
// ganhou. Só o dono: outra conta 403, sem login 401.
app.post('/api/owner/bless', auth, (req, res) => {
  if (!isOwnerAccount(req.user)) {
    return res.status(403).json({ error: 'Abençoar só o dono do ChamaAí. 👑' });
  }
  const target = userById(clean(req.body && req.body.userId, 60));
  if (!target) return res.status(404).json({ error: 'Pessoa não encontrada na base.' });
  const raw = req.body && Array.isArray(req.body.items) ? req.body.items
    : (req.body && typeof req.body.items === 'string' ? [req.body.items] : []);
  const keys = [...new Set(raw.filter((k) => typeof k === 'string'))].slice(0, 20);
  if (!keys.length) return res.status(400).json({ error: 'Escolha pelo menos um item pra abençoar. 🙏' });
  const items = keys.map(blessItemOf);
  if (items.some((i) => !i)) {
    return res.status(400).json({ error: 'Item inválido na bênção. Confira a lista e tenta de novo.' });
  }
  try {
  recordBlessItems(target, items); // registra ANTES, pra poder tirar depois
  for (const item of items) grantBlessItem(target, item);
  // Abençoado sai do carrinho/desejos (já é dela, não compra de novo).
  const blessed = new Set(keys);
  for (const item of items) {
    const shop = shopItemOf(item.key);
    if (shop && shop.kind === 'pacote') for (const k of shop.items || []) blessed.add(k);
  }
  target.shopCart = shopListOf(target, 'shopCart').filter((k) => !blessed.has(k));
  target.shopWishlist = shopListOf(target, 'shopWishlist').filter((k) => !blessed.has(k));
  notifyOwnerGift(target, { ownerBlessing: { items: items.map((i) => i.label) } });
  saveDb();
  res.json({ ok: true, granted: items.map((i) => ({ key: i.key, label: i.label })) });
  } catch (err) {
    console.error('[ChamaAí] Erro ao abençoar:', err.message);
    if (!res.headersSent) {
      res.status(500).json({ error: 'Deu um erro aqui no servidor ao abençoar. Tenta de novo em instantes. 🙏' });
    }
  }
});

// Tirar VIP e bênçãos 🧹 da Base (wilton, 2026-12-12): puxão de
// tapete em quem ganhou moral e não divulgou — sai a carta VIP, a
// liberação total/parcial e todas as bênçãos; volta ao perfil
// normal. Item comprado (pedido aprovado), capa trocada por chamas
// e signo do aniversário ficam. Dono e Ana nunca tiram. Só o dono
// chama: outra conta 403, sem login 401. Idempotente: repetir não
// tira nada a mais. A pessoa recebe aviso (na hora ou ao entrar).
app.post('/api/owner/reset', auth, (req, res) => {
  if (!isOwnerAccount(req.user)) {
    return res.status(403).json({ error: 'Tirar VIP e bênçãos só o dono do ChamaAí. 👑' });
  }
  const target = userById(clean(req.body && req.body.userId, 60));
  if (!target) return res.status(404).json({ error: 'Pessoa não encontrada na base.' });
  if (isOwnerAccount(target) || fullAccessKeyOf(target) === 'ana') {
    return res.status(400).json({ error: 'O VIP e as bênçãos do dono e da Ana não tira. 👑' });
  }
  try {
    const { wasVip, removedKeys } = resetOwnerGifts(target);
    saveDb();
    return res.json({
      ok: true, wasVip, vip: false,
      removedCount: removedKeys.length,
      removed: removedKeys.map((key) => ({ key, label: giftKeyLabel(key) })),
    });
  } catch (err) {
    console.error('[ChamaAí] Erro ao tirar VIP/bênçãos:', err.message);
    if (!res.headersSent) {
      res.status(500).json({ error: 'Deu um erro aqui no servidor ao tirar. Tenta de novo em instantes. 🧹' });
    }
  }
});

// Missões de hoje, nível e pontos. Entrega (e limpa) os avisos guardados
// de missão completada / subida de nível enquanto a pessoa estava offline.
app.get('/api/missions', auth, (req, res) => {
  touchLogin(req.user);
  vipExpiryNotice(req.user);
  const pendingToasts = Array.isArray(req.user.pendingToasts) ? req.user.pendingToasts : [];
  req.user.pendingToasts = [];
  if (pendingToasts.length) saveDb();
  res.json({ ...missionsPayload(req.user), pendingToasts });
});

app.patch('/api/me', auth, (req, res) => {
  const u = req.user;
  const b = req.body || {};
  // Borda escolhida: null = automática (segue o nível); 1-6 = borda
  // daquele nível, só se já desbloqueada (dono: todas liberadas).
  let pendingBorder;
  if (b.chosenBorder !== undefined) {
    if (b.chosenBorder === null) {
      pendingBorder = null;
    } else if (Number.isInteger(b.chosenBorder) && b.chosenBorder >= 1 && b.chosenBorder <= LEVELS.length) {
      if (b.chosenBorder > unlockedBorderLevel(u)) {
        return res.status(403).json({
          error: `A borda ${LEVELS[b.chosenBorder - 1].name} ainda não foi desbloqueada. Suba para o nível ${b.chosenBorder} nas missões para liberar. 🎯`,
        });
      }
      pendingBorder = b.chosenBorder;
    } else {
      return res.status(400).json({ error: 'Borda inválida.' });
    }
  }
  // Borda do estado 🇧🇷: só a ÚNICA já ganha de brinde (região do
  // cadastro) ou dono/Ana (todas). null = volta pra borda de nível/
  // automática.
  // Escolher borda de nível sem falar da de estado também volta pra
  // ela (uma borda em uso por vez na foto).
  let pendingStateBorder;
  if (b.chosenStateBorder !== undefined) {
    if (b.chosenStateBorder === null) {
      pendingStateBorder = null;
    } else {
      const st = typeof b.chosenStateBorder === 'string'
        ? stateBorderByUf(b.chosenStateBorder.toUpperCase()) : null;
      if (!st) return res.status(400).json({ error: 'Borda de estado inválida.' });
      if (!ownedStateBordersOf(u).includes(st.uf)) {
        const mineUf = registrationStateBorderOf(u);
        const mine = mineUf ? stateBorderByUf(mineUf) : null;
        return res.status(403).json({
          error: mine
            ? `Sua borda de estado é única: a do ${mine.name} ${mine.symbol}, da região do seu cadastro. Mudar a cidade não libera outra. 🔒`
            : `A borda do ${st.name} é brinde único da região do cadastro: coloque sua cidade/estado no perfil (ex.: ${st.capital}) que ela libera na hora — e fica travada nela! 📍`,
        });
      }
      pendingStateBorder = st.uf;
    }
  } else if (pendingBorder !== undefined) {
    pendingStateBorder = null;
  }
  // Borda influencer 👑✨: null = automática (maior desbloqueada),
  // 0 = não usar, 1-6 = nível escolhido. Só VIP/influencer e só até
  // onde a divulgação chegou (10/25/50/100/250/500 convidados) —
  // sem mole, nem liberação total pula a numeração (dono/Ana: máximo).
  // Uma borda em uso por vez: escolher influencer limpa a do estado;
  // escolher nível/estado desliga a influencer (0), pra automática
  // não atropelar a escolha da pessoa.
  let pendingInfluencerBorder;
  let pendingPremiumBorder;
  if (b.chosenInfluencerBorder !== undefined) {
    if (b.chosenInfluencerBorder === null || b.chosenInfluencerBorder === 0) {
      pendingInfluencerBorder = b.chosenInfluencerBorder;
    } else if (Number.isInteger(b.chosenInfluencerBorder)
        && b.chosenInfluencerBorder >= 1
        && b.chosenInfluencerBorder <= INFLUENCER_BORDERS.length) {
      const want = influencerBorderByLevel(b.chosenInfluencerBorder);
      if (!isVipAccount(u)) {
        return res.status(403).json({
          error: `A borda ${want.name} 👑 é só pros influencers/VIPs do ChamaAí. Divulgue o app e peça sua carta VIP ao dono! 📣`,
        });
      }
      const count = invitedCountOf(u.id);
      if (b.chosenInfluencerBorder > influencerBorderUnlockedLevel(u, count)) {
        return res.status(403).json({
          error: `A borda ${want.name} 👑 destrava com ${want.invites} convidados pelo seu link 🎁 (você tem ${count}, faltam ${want.invites - count}). Sem mole: divulga que ela vem! 📣`,
        });
      }
      pendingInfluencerBorder = b.chosenInfluencerBorder;
      if (pendingStateBorder === undefined) pendingStateBorder = null;
      pendingPremiumBorder = null; // uma borda em uso por vez
    } else {
      return res.status(400).json({ error: 'Borda influencer inválida.' });
    }
  } else if (pendingBorder !== undefined || pendingStateBorder !== undefined) {
    pendingInfluencerBorder = 0;
  }
  // Borda Premium 🏎️👑: id do catálogo pago (pacote Carros Premium
  // ou avulsa na Loja); dono/Ana/VIPs liberada. null = não usar.
  // Escolher a Premium desliga estado e influencer; escolher outra
  // borda (nível/estado/influencer) desliga a Premium.
  if (b.chosenPremiumBorder !== undefined) {
    if (b.chosenPremiumBorder === null) {
      pendingPremiumBorder = null;
    } else {
      const pb = premiumBorderById(b.chosenPremiumBorder);
      if (!pb) return res.status(400).json({ error: 'Borda Premium inválida.' });
      if (!canUsePremiumBorder(u, pb)) {
        return res.status(403).json({
          error: pb.seasonal && ownedBordersOf(u).includes(pb.id)
            ? `A borda ${pb.label} já é sua! ${seasonalItemLockedError(pb)}`
            : pb.seasonal
            ? `A borda ${pb.label} é Premium (${pb.price}), vem no ${seasonalPackLabel(pb)} da 🛒 Loja (borda + fundo + barra do nome) e o uso é sazonal, de ${SEASONAL_STICKER_KITS[pb.seasonal].seasonLabel}. 🔒`
            : pb.missionOnly
            ? `A borda ${pb.label} é do Pacote Primavera 🌸🦋, só por missão: ${PRIMAVERA_MISSION.mission} (${primaveraProgress(u)}/${PRIMAVERA_MISSION.goal}). Não vende. 🔒`
            : pb.id === 'halloween'
            ? `A borda ${pb.label} é Premium (${pb.price}) e vem na Pasta Halloween da 🛒 Loja, junto com o fundo e a caveira. 🔒`
            : `A borda ${pb.label} é Premium (${pb.price}) e vem no Pacote Carros Premium da 🛒 Loja, junto com os winks e o fundo. 🔒`,
        });
      }
      pendingPremiumBorder = pb.id;
      if (pendingStateBorder === undefined) pendingStateBorder = null;
      pendingInfluencerBorder = 0;
    }
  } else if (pendingPremiumBorder === undefined
      && (pendingBorder !== undefined || pendingStateBorder !== undefined
        || pendingInfluencerBorder !== undefined)) {
    pendingPremiumBorder = null;
  }
  // Plano de fundo: id do catálogo; premium só com liberação
  // (dono sempre; compra futura grava em ownedBackgrounds).
  let pendingBackground;
  if (b.background !== undefined) {
    const bg = backgroundById(b.background);
    if (!bg) {
      return res.status(400).json({ error: 'Plano de fundo inválido.' });
    }
    if (!canUseBackground(u, bg)) {
      return res.status(403).json({
        error: bg.seasonal && ownedBackgroundsOf(u).includes(bg.id)
          ? `O fundo ${bg.label} já é seu! ${seasonalItemLockedError(bg)}`
          : bg.missionOnly
          ? `O fundo ${bg.label} é do Pacote Primavera 🌸🦋, só por missão: ${PRIMAVERA_MISSION.mission} (${primaveraProgress(u)}/${PRIMAVERA_MISSION.goal}). Não vende. 🔒`
          : bg.seasonal
          ? `O fundo ${bg.label} é Premium (${bg.price}), vem no ${seasonalPackLabel(bg)} da 🛒 Loja e o uso é sazonal, de ${SEASONAL_STICKER_KITS[bg.seasonal].seasonLabel}. 🔒`
          : `O fundo ${bg.label} é Premium (${bg.price}) e fica na 🛒 Loja. 🔒`,
      });
    }
    pendingBackground = bg.id;
  }
  // Tema do player de música: vinil é base grátis; os outros 4 são
  // premium (dono/Ana sempre; compra futura grava em ownedMusicThemes).
  let pendingMusicTheme;
  if (b.musicTheme !== undefined) {
    const theme = musicThemeById(b.musicTheme);
    if (!theme) {
      return res.status(400).json({ error: 'Tema de música inválido.' });
    }
    if (!canUseMusicTheme(u, theme)) {
      return res.status(403).json({
        error: theme.mission
          ? `O tema ${theme.label} é exclusivo de missão${theme.primavera ? ' Primavera 🌸' : ''}: ${theme.missionText} (${theme.primavera ? primaveraProgress(u) : musicThemeMissionProgress(u, theme)}/${theme.goal}). Não vende. 🎯`
          : `O tema ${theme.label} é Premium (${theme.price}) e fica na Loja. 🔒`,
      });
    }
    pendingMusicTheme = theme.id;
  }
  // Toque de chamada 🔔: três grátis; premium só com compra/liberação
  // (wilton/Ana/VIPs sempre). Servidor valida, cliente nunca decide.
  let pendingRingtone;
  if (b.ringtone !== undefined) {
    const tone = ringtoneById(b.ringtone);
    if (!tone) {
      return res.status(400).json({ error: 'Toque de chamada inválido.' });
    }
    if (!canUseRingtone(u, tone)) {
      return res.status(403).json({
        error: `O toque ${tone.label} é Premium (${tone.price}) e fica na Loja. 🔒 Ouça a prévia na aba Músicas!`,
      });
    }
    pendingRingtone = tone.id;
  }
  // Moldura do cartão: padrão grátis; as de efeito destravam por
  // PONTOS, compra futura (ownedCardFrames) ou dono/Ana.
  let pendingCardFrame;
  if (b.cardFrame !== undefined) {
    const frame = cardFrameById(b.cardFrame);
    if (!frame) {
      return res.status(400).json({ error: 'Moldura do cartão inválida.' });
    }
    if (!canUseCardFrame(u, frame)) {
      return res.status(403).json({
        error: `A moldura ${frame.label} destrava com ${frame.followers} seguidores 👥 (você tem ${followersCountOf(u.id)}) ou na Loja por ${frame.price}. 🔒`,
      });
    }
    pendingCardFrame = frame.id;
  }
  // Barra do nome: mesma lógica da moldura.
  let pendingNameBar;
  if (b.nameBar !== undefined) {
    const bar = nameBarById(b.nameBar);
    if (!bar) {
      return res.status(400).json({ error: 'Barra do nome inválida.' });
    }
    if (!canUseNameBar(u, bar)) {
      return res.status(403).json({
        error: bar.seasonal && ownedNameBarsOf(u).includes(bar.id)
          ? `A barra ${bar.label} já é sua! ${seasonalItemLockedError(bar)}`
          : bar.seasonal
          ? `A barra ${bar.label} é da 🛒 Loja por ${bar.price} ou vem no ${seasonalPackLabel(bar)}, e o uso é sazonal, de ${SEASONAL_STICKER_KITS[bar.seasonal].seasonLabel}. 🔒`
          : bar.missionOnly
          ? `A barra ${bar.label} é do Pacote Primavera 🌸🦋, só por missão: ${PRIMAVERA_MISSION.mission} (${primaveraProgress(u)}/${PRIMAVERA_MISSION.goal}). Não vende. 🔒`
          : bar.shopOnly
          ? `A barra ${bar.label} é da 🛒 Loja por ${bar.price} ou vem no ${bar.pack || '🎃 Pasta Halloween'}. 🔒`
          : `A barra ${bar.label} destrava com ${bar.invites} convidados pelo seu link 🎁 (você tem ${invitedCountOf(u.id)}) ou na Loja por ${bar.price}. 🔒`,
      });
    }
    pendingNameBar = bar.id;
  }
  // Capa do perfil: foto própria (livre pra todos) OU capa básica
  // já trocada por chamas 🔁 / realista liberada por nível OU padrão
  // (os dois vazios). Escolher um limpa o outro. Trocar é no
  // POST /api/covers/exchange; aqui só usa o que já é dela.
  let pendingCover;
  if (b.coverPhoto !== undefined || b.coverBackground !== undefined) {
    if (b.coverPhoto && b.coverBackground) {
      return res.status(400).json({ error: 'Escolha foto própria ou fundo do app para a capa, um de cada vez. 🖼️' });
    }
    if (b.coverPhoto) {
      if (typeof b.coverPhoto !== 'string' || b.coverPhoto.length > MAX_COVER_CHARS) {
        return res.status(400).json({ error: 'Foto de capa muito grande (máx. ~900 KB). Escolha uma foto menor. 🖼️' });
      }
      if (!cleanCoverPhoto({ coverPhoto: b.coverPhoto })) {
        return res.status(400).json({ error: 'Foto de capa inválida. Envie uma imagem JPG, PNG ou WebP. 🖼️' });
      }
      pendingCover = { coverPhoto: b.coverPhoto.trim(), coverBackground: '' };
    } else if (b.coverBackground) {
      const bg = coverById(b.coverBackground);
      if (!bg) {
        return res.status(400).json({ error: 'Fundo de capa inválido.' });
      }
      if (!canUseCoverBackground(u, bg)) {
        // Realista é prêmio por nível; basiquinha/desenho é TROCA
        // por chamas. A mensagem mostra o caminho certo.
        const price = coverBackgroundFlames(bg);
        const balance = flameBalanceOf(u);
        if (bg.seasonal && ownedCoversOf(u).includes(bg.id)) {
          return res.status(403).json({
            error: `A capa ${bg.label} já é sua! ${seasonalItemLockedError(bg)}`,
          });
        }
        if (bg.missionOnly) {
          return res.status(403).json({
            error: `A capa ${bg.label} é do Pacote Primavera 🌸🦋, só por missão: ${PRIMAVERA_MISSION.mission} (${primaveraProgress(u)}/${PRIMAVERA_MISSION.goal}). Não vende nem troca por chamas. 🔒`,
          });
        }
        return res.status(403).json({
          error: bg.premium
            ? `A capa ${bg.label} é da 🛒 Loja por ${bg.price}${bg.pack ? ` ou vem no ${bg.pack} completo` : ''}. 🔒`
            : bg.minLevel
            ? `A capa ${bg.label} é prêmio do nível ${bg.minLevel} (${LEVELS[bg.minLevel - 1].name}) 🎯 (você está no nível ${levelForPoints(u.points).level}). Faça missões pra subir e liberar — não precisa comprar!`
            : balance >= price
              ? `A capa ${bg.label} é troca: ${price} chamas 🔥 (seu saldo trocável é ${balance}). Toque nela e confirme a troca — ela fica sua pra sempre! 🔁`
              : `A capa ${bg.label} é troca: ${price} chamas 🔥 (seu saldo trocável é ${balance}, faltam ${price - balance}). Ganhe chamas na sua música pra trocar! 🔁`,
          ...(bg.minLevel ? {} : { price, flameBalance: balance, missing: Math.max(0, price - balance) }),
        });
      }
      pendingCover = { coverPhoto: '', coverBackground: bg.id };
    } else {
      // Remover foto / voltar ao padrão (pôr-do-sol desenhado).
      pendingCover = { coverPhoto: '', coverBackground: '' };
    }
  }
  // Perfil (correção 2026-12-10, cidade do wilton): valida TUDO antes
  // de mexer na conta — erro num campo não pode salvar metade nem
  // bloquear campo certo (ex.: cidade "Rio de Janeiro"). Valor antigo
  // fora da lista se cura sozinho (status 'offline'/'' -> 'online',
  // cor desconhecida -> padrão) e foto/nascimento SEM mudança não são
  // revalidados: o que já estava guardado não derruba o salvamento.
  let pendingNickname, pendingNameColor, pendingPhrase, pendingCity,
    pendingShowCity, pendingStatus, pendingNowPlaying, pendingShowNowPlaying,
    pendingRadarOptIn, pendingAvatar;
  if (b.nickname !== undefined) {
    const v = clean(b.nickname, 40);
    if (!v && clean(u.nickname, 40)) return res.status(400).json({ error: 'Apelido não pode ficar vazio.' });
    if (v) pendingNickname = v;
  }
  if (b.nameColor !== undefined) {
    pendingNameColor = NAME_COLORS.includes(b.nameColor) ? b.nameColor : '';
  }
  if (b.phrase !== undefined) pendingPhrase = clean(b.phrase, 120);
  if (b.city !== undefined) pendingCity = clean(b.city, 60);
  if (b.showCity !== undefined) pendingShowCity = !!b.showCity;
  if (b.status !== undefined) {
    pendingStatus = STATUSES.includes(b.status) ? b.status : 'online';
  }
  // Data de nascimento (opcional, privada): define o signo-presente.
  // Igual à já guardada = sem mudança, não revalida (banco antigo).
  let pendingBirth;
  const storedBirth = u.birthDay
    ? String(u.birthDay).padStart(2, '0') + '/' + String(u.birthMonth).padStart(2, '0') : null;
  const sameBirth = (typeof b.birthDate === 'string' && storedBirth
      && formatBirthKey(b.birthDate) === storedBirth)
    || (b.birthDay !== undefined && Number(b.birthDay) === Number(u.birthDay)
      && Number(b.birthMonth) === Number(u.birthMonth));
  if (!sameBirth) {
    try { pendingBirth = parseBirth(b); } catch (e) { return res.status(400).json({ error: e.message }); }
  }
  if (b.avatar !== undefined && b.avatar !== u.avatar) {
    if (typeof b.avatar !== 'string' || b.avatar.length > MAX_AVATAR_CHARS) {
      return res.status(400).json({ error: 'Foto de exibição muito grande (máx. ~300 KB).' });
    }
    if (b.avatar.startsWith('signo:')) {
      // Presente: só a foto do PRÓPRIO signo (dono/Ana: todas).
      const signId = b.avatar.slice(6);
      const effective = pendingBirth !== undefined
        ? { ...u, birthDay: pendingBirth ? pendingBirth.day : null, birthMonth: pendingBirth ? pendingBirth.month : null }
        : u;
      if (!ZODIAC.some((z) => z.id === signId)) {
        return res.status(400).json({ error: 'Foto de exibição inválida.' });
      }
      if (!canUseZodiacAvatar(effective, signId)) {
        const mine = zodiacOf(effective);
        return res.status(403).json({ error: mine
          ? `Seu presente é a foto de ${mine.name} ${mine.emoji}. As outras artes de signos ficam na Loja. ✨`
          : 'Informe seu dia/mês de nascimento no Perfil para ganhar a foto do seu signo. ✨' });
      }
    } else if (b.avatar && !cleanAvatar({ avatar: b.avatar })) {
      return res.status(400).json({ error: 'Foto de exibição inválida.' });
    }
    pendingAvatar = b.avatar;
  }
  if (b.nowPlaying !== undefined) pendingNowPlaying = clean(b.nowPlaying, 120);
  if (b.showNowPlaying !== undefined) pendingShowNowPlaying = !!b.showNowPlaying;
  if (b.radarOptIn !== undefined) pendingRadarOptIn = !!b.radarOptIn;
  // Missões do dia ligadas ao perfil: só conta mudança de verdade.
  const missionOldPhrase = u.phrase || '';
  const missionOldAvatar = u.avatar || '';
  const missionOldCover = `${u.coverPhoto || ''}|${u.coverBackground || ''}`;
  const missionOldNowPlaying = u.nowPlaying || '';
  // Tudo válido: agora sim aplica de uma vez.
  if (pendingNickname !== undefined) u.nickname = pendingNickname;
  if (pendingNameColor !== undefined) u.nameColor = pendingNameColor;
  if (pendingPhrase !== undefined) u.phrase = pendingPhrase;
  if (pendingCity !== undefined) u.city = pendingCity;
  if (pendingShowCity !== undefined) u.showCity = pendingShowCity;
  if (pendingStatus !== undefined) u.status = pendingStatus;
  if (pendingAvatar !== undefined) u.avatar = pendingAvatar;
  if (pendingBirth !== undefined) {
    u.birthDay = pendingBirth ? pendingBirth.day : null;
    u.birthMonth = pendingBirth ? pendingBirth.month : null;
    // Mudou a data e a foto era de outro signo: presente não acumula.
    if (typeof u.avatar === 'string' && u.avatar.startsWith('signo:')
        && !canUseZodiacAvatar(u, u.avatar.slice(6))) u.avatar = '';
  }
  if (pendingNowPlaying !== undefined) u.nowPlaying = pendingNowPlaying;
  if (pendingShowNowPlaying !== undefined) u.showNowPlaying = pendingShowNowPlaying;
  if (pendingRadarOptIn !== undefined) {
    u.radarOptIn = pendingRadarOptIn;
    if (!u.radarOptIn) {
      // Disponível desligado (wilton, 2026-12-12): some do radar,
      // apaga a localização e NÃO recebe chamada de quem não é
      // contato — nem a que já estava tocando. Contato mútuo
      // continua podendo ligar normal.
      u.lat = null; u.lng = null;
      for (const [callId, call] of pendingCalls) {
        if (call.toId === u.id && !areContacts(call.fromId, u.id)) {
          pendingCalls.delete(callId);
          sendTo(call.fromId, { type: 'call:declined' });
          sendTo(u.id, { type: 'call:cancelled' });
        }
      }
    }
  }
  if (pendingBorder !== undefined) u.chosenBorder = pendingBorder;
  if (pendingStateBorder !== undefined) u.chosenStateBorder = pendingStateBorder;
  if (pendingInfluencerBorder !== undefined) u.chosenInfluencerBorder = pendingInfluencerBorder;
  if (pendingPremiumBorder !== undefined) u.chosenPremiumBorder = pendingPremiumBorder;
  if (pendingBackground !== undefined) u.background = pendingBackground;
  if (pendingCover !== undefined) {
    u.coverPhoto = pendingCover.coverPhoto;
    u.coverBackground = pendingCover.coverBackground;
  }
  if (pendingMusicTheme !== undefined) u.musicTheme = pendingMusicTheme;
  if (pendingRingtone !== undefined) u.ringtone = pendingRingtone;
  if (pendingCardFrame !== undefined) u.cardFrame = pendingCardFrame;
  if (pendingNameBar !== undefined) u.nameBar = pendingNameBar;
  // Brinde da cidade 📍: a PRIMEIRA cidade com estado reconhecido
  // libera a borda daquela região pra sempre, entra em uso na hora e
  // trava — trocar a cidade depois não presenteia outra.
  const stateGift = ensureStateBorderGift(u);
  if (pendingPhrase !== undefined && pendingPhrase && pendingPhrase !== missionOldPhrase) {
    recordDailyAction(u, 'profilePhrase');
  }
  if (pendingAvatar !== undefined && pendingAvatar && pendingAvatar !== missionOldAvatar) {
    recordDailyAction(u, 'profileAvatar');
  }
  if (pendingCover !== undefined
      && `${u.coverPhoto || ''}|${u.coverBackground || ''}` !== missionOldCover
      && (u.coverPhoto || u.coverBackground)) {
    recordDailyAction(u, 'profileCover');
  }
  if (pendingNowPlaying !== undefined && pendingNowPlaying
      && pendingNowPlaying !== missionOldNowPlaying) {
    recordDailyAction(u, 'music', 1, pendingNowPlaying.toLowerCase());
  }
  saveDb();
  broadcastPresence(u.id); // contatos veem a borda nova na hora
  res.json({
    user: ownProfile(u),
    ...(stateGift ? { stateBorderGift: { uf: stateGift.uf, name: stateGift.name, symbol: stateGift.symbol } } : {}),
  });
});

// Localização aproximada para o radar (arredondada no servidor)
app.post('/api/location', auth, (req, res) => {
  const { lat, lng } = req.body || {};
  if (typeof lat !== 'number' || typeof lng !== 'number' ||
      lat < -90 || lat > 90 || lng < -180 || lng > 180) {
    return res.status(400).json({ error: 'Localização inválida.' });
  }
  if (!req.user.radarOptIn) {
    return res.status(403).json({ error: 'Radar desligado: ligue o Disponível no radar pra aparecer. 📡' });
  }
  req.user.lat = roundCoord(lat);
  req.user.lng = roundCoord(lng);
  saveDb();
  res.json({ ok: true });
});

app.get('/api/radar', auth, (req, res) => {
  const me = req.user;
  if (me.radarOptIn) recordDailyAction(me, 'radar');
  if (!me.radarOptIn) return res.json({ people: [], radarOff: true });
  if (me.lat === null || me.lng === null) return res.json({ people: [], needsLocation: true });
  const people = [];
  for (const u of db.users) {
    if (u.id === me.id || !u.radarOptIn || !online.has(u.id)) continue;
    if (u.lat === null || u.lng === null) continue;
    if (isBlocked(me.id, u.id)) continue;
    const km = distanceKm(me.lat, me.lng, u.lat, u.lng);
    people.push({ ...publicProfile(u, false, me.id), distanceBand: distanceBand(km), _km: km });
  }
  people.sort((a, b) => a._km - b._km);
  for (const p of people) delete p._km; // nunca expor distância/coordenada exata
  res.json({ people: people.slice(0, 50) });
});

// Procurar pessoas por nome/apelido (pedido do wilton, 2026-12-10):
// além de adicionar por e-mail, dá pra achar a pessoa pelo apelido
// (busca parcial, sem diferenciar maiúsculas/acentos). Resultado é
// perfil público básico: foto, nível, cidade se a pessoa mostrar,
// botões ➕/🔥 no cliente — NUNCA e-mail, pontos, ouvindo agora ou
// signo. Bloqueado (qualquer lado) não aparece; limite de 20.
const PEOPLE_SEARCH_LIMIT = 20;
function normalizeSearchText(v) {
  return (typeof v === 'string' ? v : '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/\s+/g, ' ').trim();
}
app.get('/api/people/search', auth, (req, res) => {
  const me = req.user;
  const q = normalizeSearchText(clean(req.query.q, 60));
  if (q.length < 2) {
    return res.json({ people: [], query: q, minLength: 2,
      message: 'Digite pelo menos 2 letras do nome ou apelido. 🔎' });
  }
  const matches = [];
  for (const u of db.users) {
    if (!u || u.id === me.id) continue;
    if (isBlocked(me.id, u.id)) continue; // bloqueado não aparece
    const nick = normalizeSearchText(u.nickname);
    if (!nick || !nick.includes(q)) continue;
    // Relevância: igual > começa com > contém; online e mais
    // seguidores desempatam. Nunca ordena/expõe e-mail.
    const rank = nick === q ? 0 : nick.startsWith(q) ? 1 : 2;
    matches.push({ u, rank, onlineNow: online.has(u.id) ? 0 : 1,
      followers: followersCountOf(u.id), nick });
  }
  matches.sort((a, b) => a.rank - b.rank
    || a.onlineNow - b.onlineNow
    || b.followers - a.followers
    || a.nick.localeCompare(b.nick, 'pt-BR'));
  recordDailyAction(me, 'search', 1, q);
  const people = matches.slice(0, PEOPLE_SEARCH_LIMIT)
    .map(({ u }) => {
      const { nowPlaying, zodiac, ...profile } = publicProfile(u, false, me.id);
      return profile; // busca nem carrega música/signo (só contato)
    });
  res.json({ people, query: q, limit: PEOPLE_SEARCH_LIMIT,
    total: matches.length, truncated: matches.length > people.length });
});

// ---------- Contatos ----------
app.get('/api/contacts', auth, (req, res) => {
  const me = req.user;
  const contacts = [];
  const incoming = [];
  const outgoing = [];
  const friendships = Array.isArray(db.friendships) ? db.friendships : [];
  for (const f of friendships) {
    // Um registro antigo/malformado não pode esvaziar a lista inteira:
    // pula o que estiver quebrado e entrega o resto dos contatos.
    try {
      if (!f || (f.fromId !== me.id && f.toId !== me.id)) continue;
      const otherId = f.fromId === me.id ? f.toId : f.fromId;
      const other = userById(otherId);
      if (!other) continue;
      let profile;
      try {
        profile = publicProfile(other, f.status === 'accepted', me.id);
      } catch {
        profile = { id: other.id, nickname: 'Contato', avatar: '', status: 'offline',
          online: false, level: 1, levelName: 'Iniciante',
          border: 1, borderName: 'Iniciante', flames: 0, nowPlaying: '' };
      }
      const entry = { friendshipId: f.id, ...profile,
        email: typeof other.email === 'string' ? other.email : '' };
      if (f.status === 'accepted') {
        entry.unreadCount = unreadFrom(me.id, other.id);
        const fotos = visiblePhotosOf(other.id);
        entry.photoCount = fotos.length;
        entry.statusCount = fotos.filter((p) => photoStatusActive(p)).length;
        entry.hasStatus = entry.statusCount > 0;
      }
      if (f.status === 'accepted') contacts.push(entry);
      else if (f.toId === me.id) incoming.push(entry);
      else outgoing.push(entry);
    } catch (err) {
      console.error('[ChamaAí] Contato ignorado por registro inválido:', err.message);
    }
  }
  res.json({ contacts, incoming, outgoing });
});

app.post('/api/contacts/request', auth, (req, res) => {
  const me = req.user;
  const email = clean(req.body.email, 120).toLowerCase();
  if (!EMAIL_RE.test(email)) return res.status(400).json({ error: 'E-mail inválido.' });
  const other = userByEmail(email);
  if (!other) return res.status(404).json({ error: 'Nenhuma conta com esse e-mail no ChamaAí.' });
  if (other.id === me.id) return res.status(400).json({ error: 'Você não pode adicionar você mesmo.' });
  if (isBlocked(me.id, other.id)) return res.status(403).json({ error: 'Não foi possível adicionar.' });
  const existing = friendshipBetween(me.id, other.id);
  if (existing) {
    if (existing.status === 'accepted') return res.status(409).json({ error: 'Vocês já são contatos.' });
    return res.status(409).json({ error: 'Já existe um pedido pendente entre vocês.' });
  }
  const f = { id: id(), fromId: me.id, toId: other.id, status: 'pending', createdAt: now() };
  db.friendships.push(f);
  recordDailyAction(me, 'contactRequest', 1, other.id);
  saveDb();
  notifyContactsChanged(me.id, other.id);
  pushIfOffline(other.id, `👥 ${me.nickname} quer te adicionar como contato!`,
    { kind: 'request', userId: me.id },
    { tag: 'chamaai-pedido-' + me.id, topic: 'pedido' });
  res.status(201).json({ ok: true, friendshipId: f.id });
});

// Adicionar contato a partir da videochamada (pedido do wilton,
// 2026-12-10): na chamada aleatória/direta, embaixo da foto/nome da
// outra pessoa aparece ➕ Adicionar — sem precisar saber o e-mail.
// Só vale para parceiro atual ou recente da chamada (anti-spam:
// estranho sem chamada não adiciona ninguém por aqui), bloqueado
// não entra e o e-mail nunca é exposto.
// Pedido de contato sem e-mail (chamada ou perfil): mesmo caminho,
// mesmo anti-spam. O e-mail da outra pessoa nunca é exposto.
function createContactRequest(me, other, via, res) {
  const existing = friendshipBetween(me.id, other.id);
  if (existing) {
    const status = existing.status === 'accepted' ? 'accepted'
      : (existing.fromId === me.id ? 'pending-out' : 'pending-in');
    return res.json({ ok: true, already: true, status, friendshipId: existing.id });
  }
  // Anti-spam: intervalo mínimo por par (recusou, não reenvia na hora)
  // e teto de pedidos novos por hora.
  const nowMs = Date.now();
  const pairKey = `${me.id}->${other.id}`;
  if (nowMs - (lastCallContactRequestAt.get(pairKey) || 0) < CALL_CONTACT_REQUEST_MIN_MS) {
    return res.status(429).json({ error: 'Calma aí! Espera um pouquinho para pedir de novo. 📣' });
  }
  const recent = (callContactRequestLog.get(me.id) || []).filter((t) => nowMs - t < 60 * 60 * 1000);
  if (recent.length >= CALL_CONTACT_REQUEST_MAX_PER_HOUR) {
    return res.status(429).json({ error: 'Muitos pedidos de contato agora. Tente mais tarde. 📣' });
  }
  recent.push(nowMs);
  callContactRequestLog.set(me.id, recent);
  lastCallContactRequestAt.set(pairKey, nowMs);
  const f = { id: id(), fromId: me.id, toId: other.id, status: 'pending', createdAt: now(), via };
  db.friendships.push(f);
  recordDailyAction(me, 'contactRequest', 1, other.id);
  saveDb();
  notifyContactsChanged(me.id, other.id);
  pushIfOffline(other.id, `👥 ${me.nickname} quer te adicionar como contato!`,
    { kind: 'request', userId: me.id },
    { tag: 'chamaai-pedido-' + me.id, topic: 'pedido' });
  return res.status(201).json({ ok: true, already: false, status: 'pending-out', friendshipId: f.id });
}
app.post('/api/contacts/request-from-call', auth, (req, res) => {
  const me = req.user;
  const other = userById(clean(req.body.userId, 60));
  if (!other) return res.status(404).json({ error: 'Usuário não encontrado.' });
  if (other.id === me.id) return res.status(400).json({ error: 'Você não pode adicionar você mesmo.' });
  if (isBlocked(me.id, other.id)) return res.status(403).json({ error: 'Não foi possível adicionar.' });
  if (!isCurrentOrRecentCallPartner(me.id, other.id)) {
    return res.status(403).json({ error: 'Só dá para adicionar quem está ou esteve com você numa chamada agora há pouco. 📣' });
  }
  return createContactRequest(me, other, 'call', res);
});
// Adicionar contato pelo perfil (design aprovado pelo wilton,
// 2026-12-10): no perfil público básico, o botão ➕ Adicionar manda
// o pedido ali mesmo, sem e-mail. Bloqueado não entra; anti-spam
// igual ao da chamada.
app.post('/api/contacts/request-user', auth, (req, res) => {
  const me = req.user;
  const other = userById(clean(req.body.userId, 60));
  if (!other) return res.status(404).json({ error: 'Usuário não encontrado.' });
  if (other.id === me.id) return res.status(400).json({ error: 'Você não pode adicionar você mesmo.' });
  if (isBlocked(me.id, other.id)) return res.status(403).json({ error: 'Não foi possível adicionar.' });
  return createContactRequest(me, other, 'profile', res);
});

app.post('/api/contacts/:friendshipId/respond', auth, (req, res) => {
  const me = req.user;
  const f = db.friendships.find((x) => x.id === req.params.friendshipId);
  if (!f || f.toId !== me.id || f.status !== 'pending') {
    return res.status(404).json({ error: 'Pedido não encontrado.' });
  }
  if (req.body.accept) {
    f.status = 'accepted';
    // Missão de amigos: conta para os dois lados, mas o mesmo par nunca
    // pontua de novo (remover e readicionar não farma ponto).
    const pairKey = [me.id, f.fromId].sort().join(':');
    if (!db.scoredFriendPairs.includes(pairKey)) {
      db.scoredFriendPairs.push(pairKey);
      for (const uid of [me.id, f.fromId]) {
        const u = userById(uid);
        if (!u) continue;
        ensureDaily(u).friends += 1;
        recordAnimalStat(u, 'friends'); // 🐻 urso
        recordDailyAction(u, 'friends', 1, pairKey);
      }
    }
  } else {
    db.friendships = db.friendships.filter((x) => x.id !== f.id);
  }
  saveDb();
  notifyContactsChanged(me.id, f.fromId);
  res.json({ ok: true });
});

app.delete('/api/contacts/:friendshipId', auth, (req, res) => {
  const me = req.user;
  const f = db.friendships.find((x) => x.id === req.params.friendshipId);
  if (!f || (f.fromId !== me.id && f.toId !== me.id)) {
    return res.status(404).json({ error: 'Contato não encontrado.' });
  }
  db.friendships = db.friendships.filter((x) => x.id !== f.id);
  saveDb();
  notifyContactsChanged(me.id, f.fromId === me.id ? f.toId : f.fromId);
  res.json({ ok: true });
});

// ---------- Mensagens normais (texto, mesmo offline) ----------
// Contagem de não lidas (total e por contato). Antes de /:userId!
app.get('/api/messages/unread', auth, (req, res) => {
  const me = req.user;
  const byContact = {};
  let total = 0;
  for (const m of db.messages) {
    if (m.toId === me.id && !m.read) {
      byContact[m.fromId] = (byContact[m.fromId] || 0) + 1;
      total += 1;
    }
  }
  // Não lidas de grupo entram no total (sininho) e vêm separadas também.
  const byGroup = {};
  let groupTotal = 0;
  for (const g of (Array.isArray(db.groups) ? db.groups : [])) {
    if (!g || !isGroupMember(g, me.id)) continue;
    const n = groupUnreadCount(g, me.id);
    if (n) { byGroup[g.id] = n; groupTotal += n; }
  }
  res.json({ total: total + groupTotal, byContact, byGroup, groupTotal });
});

// Enviar mensagem: guarda no banco e, se a pessoa estiver online,
// entrega na hora via WebSocket. Offline, ela vê quando entrar.
app.post('/api/messages', auth, (req, res) => {
  const me = req.user;
  const other = userById(clean(req.body && req.body.toUserId, 60));
  if (!other || other.id === me.id) return res.status(400).json({ error: 'Usuário inválido.' });
  if (!canMessage(me.id, other)) {
    return res.status(403).json({ error: 'Só dá para mandar mensagem para contatos aceitos.' });
  }
  const content = parseMessageContent(me, req.body);
  if (content.error) return res.status(content.status).json({ error: content.error });
  const message = {
    id: id(), fromId: me.id, toId: other.id,
    type: content.type, text: content.text,
    sticker: content.sticker, wink: content.wink,
    premiumEmoji: content.premiumEmoji,
    createdAt: now(), read: false,
  };
  db.messages.push(message);
  recordChatMission(me, other.id, content);
  saveDb();
  sendTo(other.id, { type: 'message:new', message: publicMessage(message), from: publicProfile(me, true) });
  pushIfOffline(other.id,
    `💬 ${me.nickname}: ${publicMessage(message).preview || 'mensagem nova'}`,
    { kind: 'message', userId: me.id },
    { tag: 'chamaai-msg-' + me.id, topic: 'mensagem', urgency: 'high' });
  res.status(201).json({ message: publicMessage(message) });
});

// Histórico da conversa com um contato (em ordem, últimas 300).
app.get('/api/messages/:userId', auth, (req, res) => {
  const me = req.user;
  const other = userById(clean(req.params.userId, 60));
  if (!other || other.id === me.id) return res.status(400).json({ error: 'Usuário inválido.' });
  if (!canMessage(me.id, other)) {
    return res.status(403).json({ error: 'Só dá para ver conversa com contatos aceitos.' });
  }
  const messages = db.messages
    .filter((m) => (m.fromId === me.id && m.toId === other.id) ||
                   (m.fromId === other.id && m.toId === me.id))
    .slice(-300)
    .map(publicMessage);
  res.json({ contact: publicProfile(other, true), messages });
});

// Marcar como lidas as mensagens recebidas desse contato.
app.post('/api/messages/:userId/read', auth, (req, res) => {
  const me = req.user;
  const other = userById(clean(req.params.userId, 60));
  if (!other || other.id === me.id) return res.status(400).json({ error: 'Usuário inválido.' });
  if (!canMessage(me.id, other)) {
    return res.status(403).json({ error: 'Só dá para marcar leitura de contatos aceitos.' });
  }
  let marked = 0;
  for (const m of db.messages) {
    if (m.fromId === other.id && m.toId === me.id && !m.read) {
      m.read = true;
      marked += 1;
    }
  }
  if (marked) {
    saveDb();
    sendTo(other.id, { type: 'message:read', byUserId: me.id });
  }
  res.json({ ok: true, marked, unread: 0 });
});

// ---------- Grupos de conversa 👥 ----------
// Lista dos meus grupos (última mensagem, não lidas, membros online).
app.get('/api/groups', auth, (req, res) => {
  const me = req.user;
  const groups = (Array.isArray(db.groups) ? db.groups : [])
    .filter((g) => g && isGroupMember(g, me.id))
    .map((g) => publicGroup(g, me.id))
    .sort((a, b) => new Date(b.lastMessage ? b.lastMessage.createdAt : b.updatedAt)
      - new Date(a.lastMessage ? a.lastMessage.createdAt : a.updatedAt));
  res.json({ groups });
});

// Criar grupo: nome, foto/emoji opcional, contatos aceitos. Quem
// criou é o dono/admin.
app.post('/api/groups', auth, (req, res) => {
  const me = req.user;
  const b = req.body || {};
  const name = clean(b.name, 60);
  if (!name) return res.status(400).json({ error: 'Dê um nome pro grupo. 👥' });
  const mine = (Array.isArray(db.groups) ? db.groups : [])
    .filter((g) => g && isGroupMember(g, me.id)).length;
  if (mine >= MAX_GROUPS_PER_USER) {
    return res.status(409).json({ error: `Limite de ${MAX_GROUPS_PER_USER} grupos por pessoa.` });
  }
  const checked = validateGroupMembers(me, b.memberIds);
  if (checked.error) return res.status(checked.status).json({ error: checked.error });
  if (checked.ids.length + 1 > MAX_GROUP_MEMBERS) {
    return res.status(400).json({ error: `Grupo pode ter até ${MAX_GROUP_MEMBERS} pessoas.` });
  }
  let avatar = '';
  if (b.avatar !== undefined && b.avatar !== null && b.avatar !== '') {
    avatar = cleanAvatar({ avatar: typeof b.avatar === 'string' ? b.avatar.trim() : '' });
    if (!avatar) return res.status(400).json({ error: 'Foto do grupo inválida.' });
  }
  if (!Array.isArray(db.groups)) db.groups = [];
  const group = {
    id: id(), name, emoji: cleanGroupEmoji(b.emoji), avatar,
    ownerId: me.id, memberIds: [me.id, ...checked.ids],
    reads: {}, createdAt: now(), updatedAt: now(),
  };
  for (const uid of group.memberIds) touchGroupRead(group, uid);
  db.groups.push(group);
  recordDailyAction(me, 'groupCreate', 1, group.id);
  saveDb();
  notifyGroupChanged(group, [], { created: true });
  res.status(201).json({ group: publicGroup(group, me.id) });
});

// Abrir o grupo: dados + histórico (últimas 300). Só membro.
app.get('/api/groups/:groupId', auth, (req, res) => {
  const me = req.user;
  const group = groupById(clean(req.params.groupId, 60));
  if (!group) return res.status(404).json({ error: 'Grupo não encontrado.' });
  if (!isGroupMember(group, me.id)) {
    return res.status(403).json({ error: 'Só membros veem as mensagens do grupo.' });
  }
  const messages = (Array.isArray(db.groupMessages) ? db.groupMessages : [])
    .filter((m) => m && m.groupId === group.id)
    .slice(-300)
    .map(publicGroupMessage);
  res.json({ group: publicGroup(group, me.id), messages });
});

// Mandar mensagem no grupo: guarda no banco e entrega na hora pra
// membros online; quem está offline vê ao entrar.
app.post('/api/groups/:groupId/messages', auth, (req, res) => {
  const me = req.user;
  const group = groupById(clean(req.params.groupId, 60));
  if (!group) return res.status(404).json({ error: 'Grupo não encontrado.' });
  if (!isGroupMember(group, me.id)) {
    return res.status(403).json({ error: 'Só membros mandam mensagem no grupo.' });
  }
  const content = parseMessageContent(me, req.body);
  if (content.error) return res.status(content.status).json({ error: content.error });
  if (!Array.isArray(db.groupMessages)) db.groupMessages = [];
  const message = {
    id: id(), groupId: group.id, fromId: me.id,
    type: content.type, text: content.text,
    sticker: content.sticker, wink: content.wink,
    premiumEmoji: content.premiumEmoji, createdAt: now(),
  };
  db.groupMessages.push(message);
  group.updatedAt = message.createdAt;
  touchGroupRead(group, me.id);
  recordChatMission(me, 'group:' + group.id, content);
  saveDb();
  const pub = publicGroupMessage(message);
  for (const uid of groupMemberIds(group)) {
    if (uid === me.id) continue;
    sendTo(uid, {
      type: 'group:message', group: publicGroup(group, uid),
      message: pub, from: publicProfile(me),
    });
    if (!isBlocked(me.id, uid)) {
      pushIfOffline(uid,
        `👥 ${group.name} — ${me.nickname}: ${pub.preview || 'mensagem nova'}`,
        { kind: 'group', groupId: group.id },
        { tag: 'chamaai-grupo-' + group.id, topic: 'grupo', urgency: 'high' });
    }
  }
  res.status(201).json({ message: pub, group: publicGroup(group, me.id) });
});

// Marcar o grupo como lido (não lidas são por membro).
app.post('/api/groups/:groupId/read', auth, (req, res) => {
  const me = req.user;
  const group = groupById(clean(req.params.groupId, 60));
  if (!group) return res.status(404).json({ error: 'Grupo não encontrado.' });
  if (!isGroupMember(group, me.id)) {
    return res.status(403).json({ error: 'Só membros veem o grupo.' });
  }
  touchGroupRead(group, me.id);
  saveDb();
  res.json({ ok: true, unread: 0 });
});

// Admin renomeia / troca emoji ou foto do grupo.
app.patch('/api/groups/:groupId', auth, (req, res) => {
  const me = req.user;
  const group = groupById(clean(req.params.groupId, 60));
  if (!group) return res.status(404).json({ error: 'Grupo não encontrado.' });
  if (group.ownerId !== me.id) {
    return res.status(403).json({ error: 'Só o admin do grupo pode mudar isso.' });
  }
  const b = req.body || {};
  if (b.name !== undefined) {
    const name = clean(b.name, 60);
    if (!name) return res.status(400).json({ error: 'Dê um nome pro grupo. 👥' });
    group.name = name;
  }
  if (b.emoji !== undefined) group.emoji = cleanGroupEmoji(b.emoji);
  if (b.avatar !== undefined) {
    if (b.avatar === null || b.avatar === '') group.avatar = '';
    else {
      const avatar = cleanAvatar({ avatar: typeof b.avatar === 'string' ? b.avatar.trim() : '' });
      if (!avatar) return res.status(400).json({ error: 'Foto do grupo inválida.' });
      group.avatar = avatar;
    }
  }
  group.updatedAt = now();
  saveDb();
  notifyGroupChanged(group);
  res.json({ group: publicGroup(group, me.id) });
});

// Admin adiciona membros (só contatos aceitos dele; bloqueado não entra).
app.post('/api/groups/:groupId/members', auth, (req, res) => {
  const me = req.user;
  const group = groupById(clean(req.params.groupId, 60));
  if (!group) return res.status(404).json({ error: 'Grupo não encontrado.' });
  if (group.ownerId !== me.id) {
    return res.status(403).json({ error: 'Só o admin do grupo pode adicionar membros.' });
  }
  const raw = req.body && (req.body.memberIds !== undefined
    ? req.body.memberIds : [req.body.userId]);
  const checked = validateGroupMembers(me, raw, groupMemberIds(group));
  if (checked.error) return res.status(checked.status).json({ error: checked.error });
  if (!checked.ids.length) return res.status(400).json({ error: 'Escolha quem vai entrar no grupo.' });
  if (groupMemberIds(group).length + checked.ids.length > MAX_GROUP_MEMBERS) {
    return res.status(400).json({ error: `Grupo pode ter até ${MAX_GROUP_MEMBERS} pessoas.` });
  }
  group.memberIds = [...groupMemberIds(group), ...checked.ids];
  // Quem entra vê o histórico, mas ele não conta como não lido.
  for (const uid of checked.ids) touchGroupRead(group, uid);
  group.updatedAt = now();
  saveDb();
  notifyGroupChanged(group);
  res.status(201).json({ group: publicGroup(group, me.id) });
});

// Sair do grupo / admin remover membro. Se o admin sair, o grupo
// passa pro membro mais antigo; se não sobrar ninguém, o grupo some.
function removeGroupMember(req, res, group, targetId) {
  const me = req.user;
  if (!isGroupMember(group, targetId)) {
    return res.status(404).json({ error: 'Essa pessoa não está no grupo.' });
  }
  if (targetId !== me.id && group.ownerId !== me.id) {
    return res.status(403).json({ error: 'Só o admin do grupo pode remover membros.' });
  }
  const beforeIds = groupMemberIds(group);
  group.memberIds = beforeIds.filter((uid) => uid !== targetId);
  if (group.reads && typeof group.reads === 'object') delete group.reads[targetId];
  let deleted = false;
  if (!group.memberIds.length) {
    db.groups = db.groups.filter((g) => g.id !== group.id);
    db.groupMessages = (Array.isArray(db.groupMessages) ? db.groupMessages : [])
      .filter((m) => m.groupId !== group.id);
    deleted = true;
  } else if (group.ownerId === targetId) {
    group.ownerId = group.memberIds[0]; // admin novo: membro mais antigo
  }
  group.updatedAt = now();
  saveDb();
  notifyGroupChanged(group, beforeIds, { removedUserId: targetId, deleted });
  return res.json({ ok: true, deleted, group: deleted ? null : publicGroup(group, me.id) });
}
app.post('/api/groups/:groupId/leave', auth, (req, res) => {
  const group = groupById(clean(req.params.groupId, 60));
  if (!group) return res.status(404).json({ error: 'Grupo não encontrado.' });
  return removeGroupMember(req, res, group, req.user.id);
});
app.delete('/api/groups/:groupId/members/:userId', auth, (req, res) => {
  const group = groupById(clean(req.params.groupId, 60));
  if (!group) return res.status(404).json({ error: 'Grupo não encontrado.' });
  return removeGroupMember(req, res, group, clean(req.params.userId, 60));
});

// Admin apaga o grupo (e as mensagens dele).
app.delete('/api/groups/:groupId', auth, (req, res) => {
  const me = req.user;
  const group = groupById(clean(req.params.groupId, 60));
  if (!group) return res.status(404).json({ error: 'Grupo não encontrado.' });
  if (group.ownerId !== me.id) {
    return res.status(403).json({ error: 'Só o admin do grupo pode apagar o grupo.' });
  }
  const beforeIds = groupMemberIds(group);
  db.groups = db.groups.filter((g) => g.id !== group.id);
  db.groupMessages = (Array.isArray(db.groupMessages) ? db.groupMessages : [])
    .filter((m) => m.groupId !== group.id);
  saveDb();
  notifyGroupChanged(group, beforeIds, { deleted: true });
  res.json({ ok: true });
});

// ---------- Fotos: postar, listar, apagar ----------
app.post('/api/photos', auth, (req, res) => {
  const me = req.user;
  const b = req.body || {};
  const image = typeof b.image === 'string' ? b.image : '';
  if (!/^data:image\/(jpeg|png|webp);base64,/.test(image)) {
    return res.status(400).json({ error: 'Foto inválida.' });
  }
  if (image.length > MAX_POST_PHOTO_CHARS) {
    return res.status(400).json({ error: 'Foto muito grande. Tente outra foto.' });
  }
  const inGallery = !!b.gallery;
  const isStatus = !!b.status;
  if (!inGallery && !isStatus) {
    return res.status(400).json({ error: 'Escolha galeria, status de 24h, ou os dois.' });
  }
  // Efeito de foto: id opcional (cliente antigo não manda). Se mandar um
  // efeito conhecido acima do nível da pessoa, recusa; desconhecido ignora.
  const effect = typeof b.effect === 'string' ? photoEffectById(b.effect) : null;
  if (effect && !canUsePhotoEffect(me, effect)) {
    return res.status(403).json({
      error: effect.seasonal
        ? (effect.vipOnlyOutsideSeason
          ? `🔒 O efeito ${effect.label} é de época: grátis de ${effect.seasonalEnd ? '24 a 27 de dezembro' : SEASONAL_STICKER_KITS[effect.seasonal].seasonLabel}. Fora da época, só VIP 👑 usa!`
          : `🔒 O efeito ${effect.label} é de época: libera dia ${SEASONAL_STICKER_KITS[effect.seasonal].opensLabel} (grátis de ${SEASONAL_STICKER_KITS[effect.seasonal].seasonLabel})!`)
        : (effect.faceFolder
          ? `O efeito ${effect.label} é de pasta paga de rosto na Loja (pasta completa). Carrinho, Pix e recibo pro dono aprovar. 🛒`
          : (effect.premium
            ? `O efeito ${effect.label} é Premium (${effect.price} na Loja, por unidade). Na Loja: carrinho, Pix e recibo pro dono aprovar. 🛒`
            : `O efeito ${effect.label} desbloqueia no nível ${effect.minLevel} (${LEVELS[effect.minLevel - 1].name}). Faça missões pra subir! 🎯`)),
    });
  }
  const parsedMusic = parsePhotoMusic(b.music);
  if (parsedMusic.error) return res.status(400).json({ error: parsedMusic.error });
  // Idempotência (wilton, 2026-12-13: postar foto dava erro): se a
  // resposta se perder (servidor grátis lento/reiniciando) e o
  // aparelho repetir com o mesmo clientId, devolve a foto já
  // postada em vez de duplicar ou contar missão de novo.
  const clientId = clean(b.clientId, 80);
  if (clientId) {
    const existing = db.photos.find((x) => x && x.ownerId === me.id && x.clientId === clientId);
    if (existing) return res.status(200).json({ photo: publicPhoto(existing), deduped: true });
  }
  const mine = db.photos.filter((p) => p.ownerId === me.id && photoVisible(p));
  if (mine.length >= MAX_PHOTOS_PER_USER) {
    return res.status(409).json({ error: `Limite de ${MAX_PHOTOS_PER_USER} fotos. Apague alguma para postar outra.` });
  }
  const created = new Date();
  const photo = {
    id: id(), ownerId: me.id, clientId: clientId || null, image,
    caption: clean(b.caption, 200),
    effect: effect ? effect.id : null,
    music: parsedMusic.music,
    inGallery, isStatus,
    createdAt: created.toISOString(),
    expiresAt: isStatus ? new Date(created.getTime() + STATUS_TTL_MS).toISOString() : null,
  };
  db.photos.push(photo);
  ensureDaily(me).photos += 1;
  recordAnimalStat(me, 'photos'); // 🐰 coelho
  if (isStatus) recordAnimalStat(me, 'statuses'); // 🦊 raposa
  recordDailyAction(me, 'photo');
  if (inGallery) recordDailyAction(me, 'feedPost');
  if (effect) recordDailyAction(me, 'photoEffect');
  if (photo.caption) recordDailyAction(me, 'photoCaption');
  if (parsedMusic.music) recordDailyAction(me, 'photoMusic');
  if (isStatus) {
    ensureDaily(me).status += 1;
    recordDailyAction(me, 'status');
    recordDailyAction(me, 'statusPhoto');
  }
  // Grava JÁ (sem debounce): publicação frequente reinicia o
  // servidor grátis e a foto recém-postada não pode sumir.
  if (!saveDbNow()) {
    return res.status(500).json({ error: 'Não consegui salvar a foto agora. Toque em Publicar de novo — não duplica.' });
  }
  notifyPhotosChanged(me.id);
  broadcastFeedChanged();
  notifyBellFollowers(me, 'photo', !inGallery);
  res.status(201).json({ photo: publicPhoto(photo) });
});

// Minhas fotos (galeria + status vigente).
app.get('/api/photos/me', auth, (req, res) => {
  pruneExpiredPhrases();
  pruneExpiredVideos();
  const mine = visiblePhotosOf(req.user.id);
  const photos = mine.map((p) => publicPhoto(p, req.user.id));
  // Só `photos` (com inGallery/isStatus em cada uma): repetir as
  // mesmas fotos em gallery/status triplicava o base64 da resposta
  // e a recarga pós-postagem estourava no celular/servidor grátis.
  res.json({
    photos,
    statusPhrases: activePhrasesOf(req.user.id).map((ph) => publicStatusPhrase(req.user.id, ph)),
    statusVideos: activeStatusVideosOf(req.user.id).map((v) => publicVideo(req.user.id, v, 'status')),
  });
});

// Fotos: contato mútuo vê galeria + status; seguidor (sem ser
// contato) vê só as fotos PÚBLICAS da galeria; estranho, nada.
app.get('/api/photos/user/:userId', auth, (req, res) => {
  const me = req.user;
  const owner = userById(clean(req.params.userId, 60));
  if (!owner) return res.status(404).json({ error: 'Usuário não encontrado.' });
  if (!canViewPublicPhotos(me.id, owner)) {
    return res.status(403).json({ error: 'Siga a pessoa para ver as fotos públicas dela. 👥' });
  }
  const contact = owner.id === me.id || areContacts(me.id, owner.id);
  pruneExpiredPhrases();
  pruneExpiredVideos();
  const visible = photosForViewer(me.id, owner);
  const photos = visible.map((p) => publicPhoto(p, me.id));
  res.json({
    user: publicProfile(owner, contact, me.id),
    photos,
    gallery: photos.filter((p) => p.inGallery),
    status: contact ? visible.filter((p) => photoStatusActive(p))
      .map((p) => publicPhoto(p, me.id, 'status')) : [],
    statusPhrases: contact
      ? activePhrasesOf(owner.id).map((ph) => publicStatusPhrase(me.id, ph)) : [],
    statusVideos: contact
      ? activeStatusVideosOf(owner.id).map((v) => publicVideo(me.id, v, 'status')) : [],
  });
});

// Áudio do trecho de música de uma foto. Mesma visibilidade da foto:
// dono e contato mútuo ouvem galeria + status; seguidor só foto da
// galeria pública; estranho/bloqueado, nada. Foto sem música: 404.
app.get('/api/photos/:photoId/music', auth, (req, res) => {
  const me = req.user;
  const photo = (Array.isArray(db.photos) ? db.photos : [])
    .find((p) => p && p.id === clean(req.params.photoId, 60));
  if (!photo || !photoVisible(photo) || !photoMusicMeta(photo)) {
    return res.status(404).json({ error: 'Essa foto não tem música.' });
  }
  const owner = userById(photo.ownerId);
  if (!owner) return res.status(404).json({ error: 'Essa foto não tem música.' });
  const canHear = owner.id === me.id
    || (!isBlocked(me.id, owner.id)
      && (areContacts(me.id, owner.id) || (photo.inGallery && isFollowing(me.id, owner.id))));
  if (!canHear) {
    return res.status(403).json({ error: 'Siga a pessoa para ouvir a música das fotos públicas dela. 👥' });
  }
  const meta = photoMusicMeta(photo);
  res.json({
    music: { title: meta.title, artist: meta.artist, source: 'device',
      seconds: meta.seconds, clip: photo.music.clip },
  });
});

// Perfil de um contato (ideia do wilton, 2026-12-10): clicar no nome/
// foto abre o perfil — foto grande, frase, nível, status, ouvindo agora
// com 🔥, signo (só o signo, nunca a data) e fotos galeria/status.
// Privacidade em camadas (seguidores, wilton 2026-12-10):
// - contato mútuo (e o dono): perfil completo, galeria + status,
//   ouvindo agora e signo;
// - seguidor sem ser contato: perfil + fotos PÚBLICAS da galeria;
// - estranho: só o básico público (foto, nome, frase, nível,
//   moldura/barra, contador de seguidores) e o botão Seguir —
//   sem fotos, status, música, signo, e-mail ou pontos (privados);
// - bloqueado: 403.
app.get('/api/profile/:userId', auth, (req, res) => {
  const me = req.user;
  const owner = userById(clean(req.params.userId, 60));
  if (!owner) return res.status(404).json({ error: 'Usuário não encontrado.' });
  if (owner.id !== me.id && isBlocked(me.id, owner.id)) {
    return res.status(403).json({ error: 'Perfil indisponível.' });
  }
  const contact = owner.id === me.id || areContacts(me.id, owner.id);
  const follower = isFollowing(me.id, owner.id);
  pruneExpiredPhrases();
  pruneExpiredVideos();
  const visible = (contact || follower) ? photosForViewer(me.id, owner) : [];
  const photos = visible.map((p) => publicPhoto(p, me.id));
  const status = contact ? visible.filter((p) => photoStatusActive(p))
    .map((p) => publicPhoto(p, me.id, 'status')) : [];
  // Design aprovado (wilton, 2026-12-10): seguidor/estranho vê o
  // perfil público básico com cadeados 🔒; contato aceito vê tudo.
  // O cadeado é genérico: não revela se a pessoa tem status, música
  // ou signo — só diz que é coisa de contato.
  const access = owner.id === me.id ? 'self' : contact ? 'contact' : follower ? 'follower' : 'public';
  res.json({
    // Pontos são privados: só o dono vê os dele no perfil próprio.
    user: owner.id === me.id
      ? { ...publicProfile(owner, contact, me.id, true),
          points: (typeof owner.points === 'number' && Number.isFinite(owner.points)) ? owner.points : 0,
          followerPoints: followerPointsOf(owner.id) }
      : publicProfile(owner, contact, me.id, true),
    access,
    isSelf: owner.id === me.id,
    locked: { status: !contact, music: !contact, zodiac: !contact },
    isContact: contact && owner.id !== me.id,
    isFollowing: follower,
    bellOn: bellOn(me.id, owner.id),
    photos,
    gallery: photos.filter((p) => p.inGallery),
    status,
    statusPhrases: contact
      ? activePhrasesOf(owner.id).map((ph) => publicStatusPhrase(me.id, ph)) : [],
    statusVideos: contact
      ? activeStatusVideosOf(owner.id).map((v) => publicVideo(me.id, v, 'status')) : [],
    photoCount: photos.length,
    statusCount: status.length,
    hasStatus: status.length > 0,
  });
});

// ---------- Seguir / deixar de seguir 👥 ----------
// Seguir sem ser contato: vê fotos públicas e o contador sobe.
// Cada seguidor novo dá pontos de seguidor para quem foi seguido
// (uma vez por par — seguir/deixar/seguir não farma) e pode
// destravar moldura do cartão (tabela pública). Bloqueio impede.
app.post('/api/follow/:userId', auth, (req, res) => {
  const me = req.user;
  const other = userById(clean(req.params.userId, 60));
  if (!other) return res.status(404).json({ error: 'Usuário não encontrado.' });
  if (other.id === me.id) return res.status(400).json({ error: 'Você não pode seguir você mesmo. 📣' });
  if (isBlocked(me.id, other.id)) return res.status(403).json({ error: 'Não dá para seguir essa pessoa.' });
  const wantBell = !!(req.body && req.body.notifyPosts);
  if (isFollowing(me.id, other.id)) {
    const rec = followRecord(me.id, other.id);
    if (wantBell && rec && !rec.notifyPosts) {
      rec.notifyPosts = true;
      recordDailyAction(me, 'bell', 1, other.id);
      saveDb();
    }
    return res.json({ ok: true, already: true, following: true,
      bellOn: bellOn(me.id, other.id),
      followersCount: followersCountOf(other.id), followingCount: followingCountOf(me.id) });
  }
  if (!Array.isArray(db.follows)) db.follows = [];
  if (!Array.isArray(db.followRewards)) db.followRewards = [];
  db.follows.push({ followerId: me.id, followingId: other.id, createdAt: now(),
    notifyPosts: wantBell });
  recordDailyAction(me, 'follow', 1, other.id);
  if (wantBell) recordDailyAction(me, 'bell', 1, other.id);
  const pairKey = `${me.id}->${other.id}`;
  let pointsAwarded = 0;
  let frameMilestone = null;
  if (!db.followRewards.includes(pairKey)) {
    db.followRewards.push(pairKey);
    pointsAwarded = FOLLOWER_POINTS_EACH;
    const before = followersCountOf(other.id) - 1;
    const after = followersCountOf(other.id);
    const frame = CARD_FRAMES.find((f) => f.premium && before < f.followers && after >= f.followers);
    if (frame) frameMilestone = { id: frame.id, label: frame.label, followers: frame.followers };
    if (typeof other.points !== 'number' || !(other.points >= 0)) other.points = 0;
    const beforeLevel = levelForPoints(other.points).level;
    other.points += pointsAwarded;
    const lvl = levelForPoints(other.points);
    const notice = {
      followerReward: { nickname: me.nickname, points: pointsAwarded,
        followersCount: after, frameMilestone },
      leveledUp: lvl.level > beforeLevel ? { level: lvl.level, name: lvl.name } : null,
    };
    if (!Array.isArray(other.pendingToasts)) other.pendingToasts = [];
    if (online.has(other.id)) {
      sendTo(other.id, { type: 'missions:update', ...notice, missions: missionsPayload(other) });
    } else {
      other.pendingToasts.push(notice);
    }
    if (notice.leveledUp) broadcastPresence(other.id);
  }
  saveDb();
  sendTo(other.id, { type: 'follow:new', from: publicProfile(me, false, other.id),
    followersCount: followersCountOf(other.id), pointsAwarded, frameMilestone });
  broadcastPresence(other.id);
  res.status(201).json({ ok: true, already: false, following: true,
    bellOn: bellOn(me.id, other.id),
    followersCount: followersCountOf(other.id), followingCount: followingCountOf(me.id) });
});
app.delete('/api/follow/:userId', auth, (req, res) => {
  const me = req.user;
  const other = userById(clean(req.params.userId, 60));
  if (!other) return res.status(404).json({ error: 'Usuário não encontrado.' });
  db.follows = followsList().filter(
    (x) => !(x && x.followerId === me.id && x.followingId === other.id));
  saveDb();
  broadcastPresence(other.id);
  res.json({ ok: true, following: false, bellOn: false,
    followersCount: followersCountOf(other.id), followingCount: followingCountOf(me.id) });
});
// Sino da pessoa 🔔 (wilton, 2026-12-14): ligar/desligar o aviso de
// postagens de quem eu sigo. Apertar o sino sem seguir já segue e
// liga o sino de uma vez (igual rede social); desligar o sino não
// deixa de seguir. Estado desejado no corpo { on: true/false } —
// repetir o mesmo pedido não alterna sem querer.
app.post('/api/follow/:userId/bell', auth, (req, res) => {
  const me = req.user;
  const other = userById(clean(req.params.userId, 60));
  if (!other) return res.status(404).json({ error: 'Usuário não encontrado.' });
  if (other.id === me.id) return res.status(400).json({ error: 'Você não precisa de sino pra você mesmo. 📣' });
  if (isBlocked(me.id, other.id)) return res.status(403).json({ error: 'Não dá para ligar o sino dessa pessoa.' });
  const on = !!(req.body && req.body.on);
  let rec = followRecord(me.id, other.id);
  const bellWasOn = !!(rec && rec.notifyPosts);
  if (on && !rec) {
    // Sino sem seguir: segue primeiro (mesma regra/pontos do Seguir).
    if (!Array.isArray(db.follows)) db.follows = [];
    if (!Array.isArray(db.followRewards)) db.followRewards = [];
    rec = { followerId: me.id, followingId: other.id, createdAt: now(), notifyPosts: true };
    db.follows.push(rec);
    recordDailyAction(me, 'follow', 1, other.id);
    recordDailyAction(me, 'bell', 1, other.id);
    const pairKey = `${me.id}->${other.id}`;
    if (!db.followRewards.includes(pairKey)) {
      db.followRewards.push(pairKey);
      if (typeof other.points !== 'number' || !(other.points >= 0)) other.points = 0;
      other.points += FOLLOWER_POINTS_EACH;
    }
    sendTo(other.id, { type: 'follow:new', from: publicProfile(me, false, other.id),
      followersCount: followersCountOf(other.id),
      pointsAwarded: FOLLOWER_POINTS_EACH, frameMilestone: null });
    broadcastPresence(other.id);
  } else if (rec) {
    rec.notifyPosts = on;
    if (on && !bellWasOn) recordDailyAction(me, 'bell', 1, other.id);
  }
  saveDb();
  res.json({ ok: true, following: isFollowing(me.id, other.id),
    bellOn: bellOn(me.id, other.id),
    followersCount: followersCountOf(other.id), followingCount: followingCountOf(me.id) });
});
// Meus seguidores e quem eu sigo (nome/foto/moldura, sem pontos).
app.get('/api/followers/me', auth, (req, res) => {
  const me = req.user;
  const followers = followsList()
    .filter((x) => x && x.followingId === me.id)
    .map((x) => userById(x.followerId)).filter(Boolean)
    .map((u) => publicProfile(u, areContacts(me.id, u.id), me.id));
  const following = followsList()
    .filter((x) => x && x.followerId === me.id)
    .map((x) => userById(x.followingId)).filter(Boolean)
    .map((u) => publicProfile(u, areContacts(me.id, u.id), me.id));
  res.json({ followers, following,
    followersCount: followers.length, followingCount: following.length,
    followerPoints: followerPointsOf(me.id), followerPointsEach: FOLLOWER_POINTS_EACH });
});


// ---------- Feed público 🏠: Início, texto/enquete, curtir/comentar ----------
app.get('/api/feed', auth, (req, res) => {
  const me = req.user;
  // Status no topo: SÓ eu + contatos mútuos aceitos (como já era).
  const statusOwners = [me, ...contactIdsOf(me.id).map(userById).filter(Boolean)]
    .filter((u) => u.id === me.id || !isBlocked(me.id, u.id));
  pruneExpiredPhrases();
  pruneExpiredVideos();
  const status = statusOwners.map((owner) => {
    const photos = visiblePhotosOf(owner.id)
      .filter((p) => photoStatusActive(p)).map((p) => publicPhoto(p, me.id, 'status'));
    const phrases = activePhrasesOf(owner.id).map((ph) => publicStatusPhrase(me.id, ph));
    const videos = activeStatusVideosOf(owner.id).map((v) => publicVideo(me.id, v, 'status'));
    if (!photos.length && !phrases.length && !videos.length) return null;
    const latestAt = [...photos, ...phrases, ...videos]
      .map((x) => x.createdAt).sort().slice(-1)[0];
    return {
      user: publicProfile(owner, true, me.id), photos, phrases, videos, latestAt,
      mine: owner.id === me.id,
      likesCount: [...photos, ...phrases, ...videos].reduce((n, x) => n + (x.likesCount || 0), 0),
      commentsCount: [...photos, ...phrases, ...videos].reduce((n, x) => n + (x.commentsCount || 0), 0),
    };
  }).filter(Boolean)
    .sort((a, b) => new Date(b.latestAt) - new Date(a.latestAt));
  // Feed público: fotos da galeria de todo mundo + texto/enquete.
  const photoItems = (Array.isArray(db.photos) ? db.photos : [])
    .filter((p) => p && p.inGallery && photoVisible(p))
    .map((p) => feedItemByKey(me.id, 'photo:' + p.id)).filter(Boolean);
  const postItems = feedPosts()
    .map((p) => feedItemByKey(me.id, 'post:' + p.id)).filter(Boolean);
  const videoItems = videosList().filter((v) => v && v.inFeed && videoVisible(v))
    .map((v) => feedItemByKey(me.id, 'video:' + v.id)).filter(Boolean);
  const items = [...photoItems, ...postItems, ...videoItems]
    .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
    .slice(0, 60)
    .map((item) => publicFeedItem(me.id, item));
  res.json({ ok: true, status, items, videoSoon: false,
    videoLimits: { maxSeconds: MAX_VIDEO_SECONDS, maxBytes: MAX_VIDEO_BYTES } });
});
// Frase de status ✍️: 24h, só contato mútuo vê, curtir/comentar.
app.post('/api/status/phrase', auth, (req, res) => {
  const me = req.user;
  const text = cleanMessageText(req.body && req.body.text).slice(0, 280);
  if (!text) return res.status(400).json({ error: 'Escreva a frase do status. ✍️' });
  pruneExpiredPhrases();
  if (activePhrasesOf(me.id).length >= 20) {
    return res.status(409).json({ error: 'Muitas frases de status ativas. Espera vencer alguma.' });
  }
  const created = new Date();
  const phrase = {
    id: id(), ownerId: me.id, text,
    createdAt: created.toISOString(),
    expiresAt: new Date(created.getTime() + STATUS_TTL_MS).toISOString(),
  };
  if (!Array.isArray(db.statusPhrases)) db.statusPhrases = [];
  db.statusPhrases.push(phrase);
  ensureDaily(me).status += 1;
  recordAnimalStat(me, 'statuses'); // 🦊 raposa
  recordDailyAction(me, 'status');
  recordDailyAction(me, 'phrase');
  saveDb();
  notifyPhotosChanged(me.id);
  broadcastFeedChanged();
  notifyBellFollowers(me, 'phrase', true);
  res.status(201).json({ ok: true, phrase: publicStatusPhrase(me.id, phrase) });
});
app.delete('/api/status/phrase/:phraseId', auth, (req, res) => {
  const me = req.user;
  const phrase = statusPhrases().find((x) => x && x.id === clean(req.params.phraseId, 60));
  if (!phrase || phrase.ownerId !== me.id) {
    return res.status(404).json({ error: 'Frase de status não encontrada.' });
  }
  const key = 'phrase:' + phrase.id;
  db.statusPhrases = statusPhrases().filter((x) => x.id !== phrase.id);
  db.feedLikes = feedLikes().filter((x) => x.itemKey !== key);
  db.feedComments = feedComments().filter((x) => x.itemKey !== key);
  saveDb();
  notifyPhotosChanged(me.id);
  broadcastFeedChanged();
  res.json({ ok: true });
});
// Barrinha do status: curtir ❤️ / comentar 💬 (só dono e contato).
app.post('/api/status/:itemKey/like', auth, (req, res) => {
  const me = req.user;
  const item = statusItemByKey(me.id, req.params.itemKey);
  if (!item) return res.status(404).json({ error: 'Status não encontrado.' });
  const { likedByMe, newlyLiked } = setLike(me, item.key, req.body && req.body.liked);
  if (newlyLiked) {
    recordDailyAction(me, 'statusLike', 1, item.key);
    notifyPostActivity(item.author, me, 'like', 'status');
  }
  saveDb();
  broadcastFeedChanged();
  res.json({ ok: true, likedByMe,
    ...interactionFor(me.id, item.key, item.author.id) });
});
app.post('/api/status/:itemKey/comments', auth, (req, res) => {
  const me = req.user;
  const item = statusItemByKey(me.id, req.params.itemKey);
  if (!item) return res.status(404).json({ error: 'Status não encontrado.' });
  const out = addComment(me, item.key, req.body && req.body.text);
  if (out.error) return res.status(out.status).json({ error: out.error });
  recordDailyAction(me, 'statusComment', 1, item.key);
  notifyPostActivity(item.author, me, 'comment', 'status', out.comment.text);
  saveDb();
  broadcastFeedChanged();
  res.status(201).json({ ok: true,
    ...interactionFor(me.id, item.key, item.author.id) });
});
// Assistir o vídeo 🎬: binário com login. Feed público: todo mundo
// (sem bloqueio). Só status: dono + contato mútuo. Fora disso, 404
// (não vaza que existe). Cliente busca com o token e toca via blob.
app.get('/api/videos/:videoId/stream', auth, (req, res) => {
  const me = req.user;
  pruneExpiredVideos();
  const video = videosList().find((v) => v && v.id === clean(req.params.videoId, 60));
  if (!video || !videoVisible(video)) return res.status(404).json({ error: 'Vídeo não encontrado.' });
  const owner = userById(video.ownerId);
  if (!owner) return res.status(404).json({ error: 'Vídeo não encontrado.' });
  const canWatch = owner.id === me.id || (!isBlocked(me.id, owner.id)
    && (video.inFeed || areContacts(me.id, owner.id)));
  if (!canWatch) return res.status(404).json({ error: 'Vídeo não encontrado.' });
  const fp = videoFilePath(video);
  if (!fp || !fs.existsSync(fp)) return res.status(404).json({ error: 'Vídeo não encontrado.' });
  res.setHeader('Cache-Control', 'private, no-store');
  res.type(video.mime);
  return res.sendFile(fp);
});
// Apagar meu vídeo (feed e/ou status) e a interação dele.
app.delete('/api/videos/:videoId', auth, (req, res) => {
  const me = req.user;
  const video = videosList().find((v) => v && v.id === clean(req.params.videoId, 60));
  if (!video || video.ownerId !== me.id) {
    return res.status(404).json({ error: 'Vídeo não encontrado.' });
  }
  db.videos = videosList().filter((v) => v.id !== video.id);
  const keys = new Set(['video:' + video.id, 'vstatus:' + video.id]);
  db.feedLikes = feedLikes().filter((x) => !keys.has(x.itemKey));
  db.feedComments = feedComments().filter((x) => !keys.has(x.itemKey));
  unlinkVideoFile(video);
  saveDb();
  notifyPhotosChanged(me.id);
  broadcastFeedChanged();
  res.json({ ok: true });
});
app.post('/api/feed/posts', auth, (req, res) => {
  const me = req.user;
  const b = req.body || {};
  const type = b.type === 'poll' ? 'poll' : 'text';
  const text = cleanMessageText(b.text).slice(0, 500);
  if (!text) {
    return res.status(400).json({ error: type === 'poll'
      ? 'Escreva a pergunta da enquete. 📊' : 'Escreva alguma coisa pra publicar. 📣' });
  }
  let options = null;
  if (type === 'poll') {
    const raw = Array.isArray(b.options) ? b.options : [];
    options = [...new Set(raw.map((o) => clean(o, 80)).filter(Boolean))].slice(0, 4);
    if (options.length < 2) {
      return res.status(400).json({ error: 'A enquete precisa de pelo menos 2 opções. 📊' });
    }
  }
  const mine = feedPosts().filter((p) => p && p.ownerId === me.id);
  if (mine.length >= 200) {
    return res.status(409).json({ error: 'Limite de postagens atingido. Apague alguma pra publicar outra.' });
  }
  const post = { id: id(), ownerId: me.id, type, text, options, createdAt: now() };
  if (!Array.isArray(db.posts)) db.posts = [];
  db.posts.push(post);
  recordDailyAction(me, type === 'poll' ? 'pollPost' : 'textPost');
  recordDailyAction(me, 'feedPost');
  saveDb();
  broadcastFeedChanged();
  notifyBellFollowers(me, type === 'poll' ? 'poll' : 'text', false);
  const item = feedItemByKey(me.id, 'post:' + post.id);
  res.status(201).json({ ok: true, item: publicFeedItem(me.id, item) });
});
app.delete('/api/feed/posts/:postId', auth, (req, res) => {
  const me = req.user;
  const post = feedPosts().find((p) => p && p.id === clean(req.params.postId, 60));
  if (!post || post.ownerId !== me.id) {
    return res.status(404).json({ error: 'Postagem não encontrada.' });
  }
  const key = 'post:' + post.id;
  db.posts = feedPosts().filter((p) => p.id !== post.id);
  db.feedLikes = feedLikes().filter((x) => x.itemKey !== key);
  db.feedComments = feedComments().filter((x) => x.itemKey !== key);
  db.pollVotes = pollVotes().filter((x) => x.postId !== post.id);
  saveDb();
  broadcastFeedChanged();
  res.json({ ok: true });
});
app.post('/api/feed/posts/:postId/vote', auth, (req, res) => {
  const me = req.user;
  const item = feedItemByKey(me.id, 'post:' + clean(req.params.postId, 60));
  if (!item || item.kind !== 'poll') {
    return res.status(404).json({ error: 'Enquete não encontrada.' });
  }
  const optionIndex = Number(req.body && req.body.optionIndex);
  const total = Array.isArray(item.post.options) ? item.post.options.length : 0;
  if (!Number.isInteger(optionIndex) || optionIndex < 0 || optionIndex >= total) {
    return res.status(400).json({ error: 'Opção inválida.' });
  }
  if (!Array.isArray(db.pollVotes)) db.pollVotes = [];
  db.pollVotes = pollVotes().filter((x) => !(x.postId === item.post.id && x.userId === me.id));
  db.pollVotes.push({ id: id(), postId: item.post.id, userId: me.id, optionIndex, createdAt: now() });
  recordDailyAction(me, 'vote', 1, item.post.id);
  saveDb();
  broadcastFeedChanged();
  res.json({ ok: true, item: publicFeedItem(me.id, item) });
});
app.post('/api/feed/:itemKey/like', auth, (req, res) => {
  const me = req.user;
  const item = feedItemByKey(me.id, req.params.itemKey);
  if (!item) return res.status(404).json({ error: 'Postagem não encontrada.' });
  const { likedByMe, newlyLiked } = setLike(me, item.key, req.body && req.body.liked);
  if (newlyLiked) {
    recordDailyAction(me, 'like', 1, item.key);
    notifyPostActivity(item.author, me, 'like', 'post');
  }
  saveDb();
  broadcastFeedChanged();
  res.json({ ok: true, likedByMe,
    ...interactionFor(me.id, item.key, item.author.id) });
});
app.post('/api/feed/:itemKey/comments', auth, (req, res) => {
  const me = req.user;
  const item = feedItemByKey(me.id, req.params.itemKey);
  if (!item) return res.status(404).json({ error: 'Postagem não encontrada.' });
  const out = addComment(me, item.key, req.body && req.body.text);
  if (out.error) return res.status(out.status).json({ error: out.error });
  recordDailyAction(me, 'comment');
  notifyPostActivity(item.author, me, 'comment', 'post', out.comment.text);
  saveDb();
  broadcastFeedChanged();
  res.status(201).json({ ok: true, item: publicFeedItem(me.id, item) });
});
app.delete('/api/feed/comments/:commentId', auth, (req, res) => {
  const me = req.user;
  const comment = feedComments().find((x) => x && x.id === clean(req.params.commentId, 60));
  const item = comment
    ? (feedItemByKey(me.id, comment.itemKey) || statusItemByKey(me.id, comment.itemKey))
    : null;
  const isItemOwner = !!item && item.author.id === me.id;
  if (!comment || (comment.userId !== me.id && !isItemOwner)) {
    return res.status(404).json({ error: 'Comentário não encontrado.' });
  }
  db.feedComments = feedComments().filter((x) => x.id !== comment.id);
  saveDb();
  broadcastFeedChanged();
  res.json({ ok: true });
});

// Apagar uma foto minha.
app.delete('/api/photos/:photoId', auth, (req, res) => {
  const me = req.user;
  const photo = db.photos.find((p) => p.id === req.params.photoId);
  if (!photo || photo.ownerId !== me.id) {
    return res.status(404).json({ error: 'Foto não encontrada.' });
  }
  db.photos = db.photos.filter((p) => p.id !== photo.id);
  const keys = new Set(['photo:' + photo.id, 'status:' + photo.id]);
  db.feedLikes = feedLikes().filter((x) => !keys.has(x.itemKey));
  db.feedComments = feedComments().filter((x) => !keys.has(x.itemKey));
  saveDb();
  notifyPhotosChanged(me.id);
  broadcastFeedChanged();
  res.json({ ok: true });
});

// ---------- Chamas 🔥: curtir a música do contato ----------
// Dar chama: só contato mútuo aceito, sem bloqueio, nunca em si mesmo.
// A música curtida é a que o servidor sabe que a pessoa está ouvindo
// agora (e mostrando para contatos) — não dá para inventar título.
app.post('/api/flames', auth, (req, res) => {
  const me = req.user;
  const other = userById(clean(req.body && req.body.toUserId, 60));
  if (!other) return res.status(400).json({ error: 'Usuário inválido.' });
  if (other.id === me.id) return res.status(400).json({ error: 'Você não pode dar chama na sua própria música.' });
  if (isBlocked(me.id, other.id) || !areContacts(me.id, other.id)) {
    return res.status(403).json({ error: 'Só contatos aceitos podem dar chama na música.' });
  }
  const song = other.showNowPlaying ? clean(other.nowPlaying, 120) : '';
  if (!song) {
    return res.status(409).json({ error: 'Essa pessoa não está mostrando música agora.' });
  }
  const today = todayKey();
  const already = db.flames.some((x) => x && x.fromId === me.id && x.toId === other.id &&
    flameSongKey(x.song) === flameSongKey(song) &&
    x.createdAt && todayKey(new Date(x.createdAt)) === today);
  if (already) {
    return res.json({ ok: true, already: true, song, total: flamesReceivedCount(other.id) });
  }
  const flame = { id: id(), fromId: me.id, toId: other.id, song, createdAt: now() };
  db.flames.push(flame);
  recordDailyAction(me, 'flame', 1, `${other.id}:${flameSongKey(song)}`);
  saveDb();
  const total = flamesReceivedCount(other.id);
  // Aviso em tempo real para quem recebeu a chama.
  sendTo(other.id, { type: 'flame:new', flame: publicFlame(flame), from: publicProfile(me), total });
  // Contatos veem a numeração nova no perfil (presença carrega flames).
  broadcastPresence(other.id);
  res.status(201).json({ ok: true, already: false, song, total, flame: publicFlame(flame) });
});

// Minhas chamas: numeração total + quem curtiu minhas músicas
// (nome/foto/música/hora), visível só para o dono do perfil.
app.get('/api/flames/me', auth, (req, res) => {
  const mine = db.flames
    .filter((x) => x && x.toId === req.user.id)
    .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  res.json({
    total: mine.length,
    // Saldo trocável 🔁 (privado): total recebido menos o já trocado.
    flameBalance: flameBalanceOf(req.user),
    flamesSpent: flamesSpentOf(req.user),
    ownedCovers: ownedCoversOf(req.user),
    flames: mine.slice(0, 100).map(publicFlame),
  });
});

// ---------- Troca de chamas por capa básica 🔁 ----------
// Ideia do wilton (2026-12-10): capa básica não é só marco, é
// TROCA — ganhou fogos, troca pelo item (debita do saldo, a capa
// fica dela pra sempre). Realista continua por nível (não troca).
// Dono/Ana: tudo liberado sem gastar. Sem saldo: 403 com quanto falta.
app.post('/api/covers/exchange', auth, (req, res) => {
  const me = req.user;
  const bg = coverById(clean(req.body && req.body.coverId, 60));
  if (!bg) return res.status(400).json({ error: 'Capa inválida. 🖼️' });
  if (bg.missionOnly) return res.status(403).json({ error: `Capa ${bg.label} é do Pacote Primavera 🌸🦋, só por missão: ${PRIMAVERA_MISSION.mission} (${primaveraProgress(me)}/${PRIMAVERA_MISSION.goal}). Não troca por chamas. 🔒` });
  if (bg.premium) return res.status(403).json({ error: 'Capa premium é da Loja 🌌' });
  if (bg.minLevel) {
    return res.status(400).json({
      error: `A capa ${bg.label} é realista: libera por nível 🎯 (nível ${bg.minLevel} · ${LEVELS[bg.minLevel - 1].name}), não é troca de chamas.`,
    });
  }
  const price = coverBackgroundFlames(bg);
  ensureOwnedCoverInUse(me);
  const already = hasFullAccess(me) || ownedCoversOf(me).includes(bg.id);
  if (already) {
    return res.json({
      ok: true, already: true, coverId: bg.id, price,
      flameBalance: flameBalanceOf(me), flames: flamesReceivedCount(me.id),
      ownedCovers: ownedCoversOf(me), user: ownProfile(me),
    });
  }
  const balance = flameBalanceOf(me);
  if (balance < price) {
    return res.status(403).json({
      error: `Faltam ${price - balance} chamas 🔥 pra trocar pela capa ${bg.label} (troca: ${price}, seu saldo trocável: ${balance}). Ganhe chamas na sua música! 🔁`,
      price, flameBalance: balance, missing: price - balance,
    });
  }
  me.flamesSpent = flamesSpentOf(me) + price;
  if (!Array.isArray(me.ownedCovers)) me.ownedCovers = [];
  me.ownedCovers.push(bg.id);
  saveDb();
  res.status(201).json({
    ok: true, already: false, coverId: bg.id, price,
    flameBalance: flameBalanceOf(me), flames: flamesReceivedCount(me.id),
    ownedCovers: ownedCoversOf(me), user: ownProfile(me),
  });
});

// ---------- Bloquear / denunciar ----------
app.post('/api/block', auth, (req, res) => {
  const me = req.user;
  const other = userById(clean(req.body.userId, 60));
  if (!other || other.id === me.id) return res.status(400).json({ error: 'Usuário inválido.' });
  if (!db.blocks.some((x) => x.blockerId === me.id && x.blockedId === other.id)) {
    db.blocks.push({ blockerId: me.id, blockedId: other.id, createdAt: now() });
  }
  // Bloquear desfaz a amizade e encerra qualquer chamada entre os dois.
  db.friendships = db.friendships.filter(
    (f) => !((f.fromId === me.id && f.toId === other.id) || (f.fromId === other.id && f.toId === me.id))
  );
  db.follows = followsList().filter(
    (x) => !(x && ((x.followerId === me.id && x.followingId === other.id)
      || (x.followerId === other.id && x.followingId === me.id)))
  );
  saveDb();
  endPair(me.id, 'blocked');
  endListenBetween(me.id, other.id, 'blocked');
  kickFromLive(me.id, other.id); // bloqueado sai da minha live na hora
  kickFromLive(other.id, me.id);
  notifyContactsChanged(me.id, other.id);
  res.json({ ok: true });
});

app.post('/api/report', auth, (req, res) => {
  const me = req.user;
  const other = userById(clean(req.body.userId, 60));
  if (!other || other.id === me.id) return res.status(400).json({ error: 'Usuário inválido.' });
  db.reports.push({
    id: id(), reporterId: me.id, reportedId: other.id,
    reason: clean(req.body.reason, 300) || 'sem motivo informado',
    context: clean(req.body.context, 60), createdAt: now(),
  });
  saveDb();
  res.status(201).json({ ok: true });
});


// ---------- Loja 🛒: carrinho/desejos/pedido Pix manual ----------
// Compra manual (wilton, 2026-12-10): finalizar gera pedido, pessoa
// paga o Pix na conta normal do dono, envia o recibo, dono aprova e
// os itens liberam. Sem sistema automático, sem cartão, sem MEI.
app.get('/api/shop', auth, (req, res) => {
  res.json(shopPayload(req.user));
});
app.post('/api/shop/cart', auth, (req, res) => {
  const item = shopItemOf(clean(req.body && req.body.key, 80));
  if (!item) return res.status(400).json({ error: 'Item da Loja inválido.' });
  const action = clean(req.body && req.body.action, 20) || 'add';
  let cart = shopListOf(req.user, 'shopCart');
  if (action === 'remove') {
    cart = cart.filter((k) => k !== item.key);
  } else if (action === 'add') {
    if (shopItemOwned(req.user, item)) {
      return res.status(400).json({ error: 'Você já tem esse item liberado. ✅' });
    }
    // Pacote e item dele junto no carrinho = pagar duas vezes: o
    // pacote substitui os itens soltos dele, e item já dentro de um
    // pacote do carrinho não entra de novo.
    if (item.kind === 'pacote') {
      cart = cart.filter((k) => !(item.items || []).includes(k));
    } else if (cart.some((k) => {
      const inCart = shopItemOf(k);
      return inCart && inCart.kind === 'pacote' && (inCart.items || []).includes(item.key);
    })) {
      return res.status(400).json({ error: 'Esse item já está dentro de um pacote no seu carrinho. 🎁' });
    }
    if (!cart.includes(item.key)) {
      cart.push(item.key);
      recordDailyAction(req.user, 'cart', 1, item.key);
    }
  } else {
    return res.status(400).json({ error: 'Ação do carrinho inválida.' });
  }
  req.user.shopCart = cart.slice(0, 60);
  saveDb();
  res.json(shopPayload(req.user));
});
app.post('/api/shop/wishlist', auth, (req, res) => {
  const item = shopItemOf(clean(req.body && req.body.key, 80));
  if (!item) return res.status(400).json({ error: 'Item da Loja inválido.' });
  const action = clean(req.body && req.body.action, 20) || 'toggle';
  let wishlist = shopListOf(req.user, 'shopWishlist');
  if (action === 'remove' || (action === 'toggle' && wishlist.includes(item.key))) {
    wishlist = wishlist.filter((k) => k !== item.key);
  } else if (action === 'add' || action === 'toggle') {
    if (!wishlist.includes(item.key)) {
      wishlist.push(item.key);
      recordDailyAction(req.user, 'wishlist', 1, item.key);
    }
  } else {
    return res.status(400).json({ error: 'Ação da lista de desejos inválida.' });
  }
  req.user.shopWishlist = wishlist.slice(0, 60);
  saveDb();
  res.json(shopPayload(req.user));
});
app.post('/api/shop/checkout', auth, (req, res) => {
  const catalog = shopCatalog();
  const keys = shopListOf(req.user, 'shopCart')
    .filter((k) => !shopItemOwned(req.user, catalog.get(k)));
  if (!keys.length) {
    return res.status(400).json({ error: 'Seu carrinho está vazio. Coloque um item pra finalizar. 🛒' });
  }
  const items = keys.map((k) => {
    const item = catalog.get(k);
    return { key: item.key, label: item.label, priceCents: item.priceCents, price: item.price };
  });
  const order = {
    id: id(),
    code: 'CH-' + crypto.randomBytes(3).toString('hex').toUpperCase(),
    userId: req.user.id,
    items,
    totalCents: items.reduce((s, i) => s + i.priceCents, 0),
    status: 'aguardando-pagamento',
    receiptImage: '', receiptNote: '', receiptAt: null,
    decisionNote: '', decidedAt: null,
    createdAt: now(), updatedAt: now(),
  };
  if (!Array.isArray(db.shopOrders)) db.shopOrders = [];
  db.shopOrders.push(order);
  req.user.shopCart = [];
  saveDb();
  res.status(201).json({ order: shopOrderPayload(order, req.user), shop: shopPayload(req.user) });
});
app.post('/api/shop/orders/:orderId/receipt', auth, (req, res) => {
  if (!Array.isArray(db.shopOrders)) db.shopOrders = [];
  const order = db.shopOrders.find((o) => o && o.id === req.params.orderId);
  if (!order || order.userId !== req.user.id) {
    return res.status(404).json({ error: 'Pedido não encontrado.' });
  }
  if (order.status === 'aprovado') return res.status(400).json({ error: 'Esse pedido já foi aprovado. ✅' });
  if (order.status === 'cancelado') return res.status(400).json({ error: 'Esse pedido foi cancelado.' });
  const image = typeof (req.body && req.body.image) === 'string' ? req.body.image : '';
  const note = clean(req.body && req.body.note, 300);
  if (image) {
    if (!/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(image)
        || image.length > 900 * 1024) {
      return res.status(400).json({ error: 'Foto do recibo inválida ou grande demais. Tente outra foto.' });
    }
    order.receiptImage = image;
  }
  if (!order.receiptImage && !note) {
    return res.status(400).json({ error: 'Envie a foto do recibo ou escreva os dados do Pix.' });
  }
  if (note) order.receiptNote = note;
  order.receiptAt = now();
  order.status = 'recibo-enviado';
  order.updatedAt = now();
  saveDb();
  res.json({ order: shopOrderPayload(order, req.user), shop: shopPayload(req.user) });
});
app.post('/api/shop/orders/:orderId/cancel', auth, (req, res) => {
  if (!Array.isArray(db.shopOrders)) db.shopOrders = [];
  const order = db.shopOrders.find((o) => o && o.id === req.params.orderId);
  if (!order || order.userId !== req.user.id) {
    return res.status(404).json({ error: 'Pedido não encontrado.' });
  }
  if (order.status === 'aprovado') return res.status(400).json({ error: 'Pedido aprovado não cancela.' });
  order.status = 'cancelado';
  order.updatedAt = now();
  saveDb();
  res.json({ order: shopOrderPayload(order, req.user), shop: shopPayload(req.user) });
});
// Dono: pedidos pra conferir recibo e aprovar/recusar + cadastrar a
// chave Pix dele (só ele; a chave nunca vai no código).
app.get('/api/owner/shop/orders', auth, (req, res) => {
  if (!isOwnerAccount(req.user)) {
    return res.status(403).json({ error: 'Pedidos da Loja só do dono do ChamaAí. 👑' });
  }
  if (!Array.isArray(db.shopOrders)) db.shopOrders = [];
  const orders = db.shopOrders.slice()
    .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')))
    .slice(0, 100).map((o) => shopOrderPayload(o, req.user));
  const pix = shopPixConfig();
  res.json({
    orders,
    pendingCount: orders.filter((o) => o.status === 'recibo-enviado').length,
    pixConfigured: pix.configured,
    pixName: pix.pixName,
    pixMasked: pix.pixMasked,
    pixUpdatedAt: pix.updatedAt,
  });
});
app.post('/api/owner/shop/pix', auth, (req, res) => {
  if (!isOwnerAccount(req.user)) {
    return res.status(403).json({ error: 'Chave Pix só o dono cadastra. 👑' });
  }
  const current = shopPixConfig();
  // Campo da chave vazio com chave já salva = manter a que está lá
  // (o formulário volta vazio de propósito; só troca digitando outra).
  const pixKey = clean(req.body && req.body.pixKey, 140) || current.pixKey;
  const pixName = clean(req.body && req.body.pixName, 80);
  if (!pixKey) return res.status(400).json({ error: 'Informe a chave Pix.' });
  db.shopConfig = { pixKey, pixName, updatedAt: now() };
  // Grava NA HORA e só confirma se gravou: nada de "salvo" fantasma
  // que some no restart do servidor gratuito.
  if (!saveDbNow()) {
    return res.status(500).json({ error: 'Não consegui gravar a chave Pix agora. Tente salvar de novo.' });
  }
  const saved = shopPixConfig();
  res.json({
    ok: true, pixConfigured: true, pixName: saved.pixName,
    pixMasked: saved.pixMasked, pixUpdatedAt: saved.updatedAt,
  });
});
app.post('/api/owner/shop/orders/:orderId/decide', auth, (req, res) => {
  if (!isOwnerAccount(req.user)) {
    return res.status(403).json({ error: 'Aprovar pedido só o dono do ChamaAí. 👑' });
  }
  if (!Array.isArray(db.shopOrders)) db.shopOrders = [];
  const order = db.shopOrders.find((o) => o && o.id === req.params.orderId);
  if (!order) return res.status(404).json({ error: 'Pedido não encontrado.' });
  const decision = clean(req.body && req.body.decision, 20);
  if (decision !== 'approve' && decision !== 'reject') {
    return res.status(400).json({ error: 'Decisão inválida.' });
  }
  if (order.status === 'aprovado') {
    return res.json({ order: shopOrderPayload(order, req.user), already: true });
  }
  if (order.status === 'cancelado') return res.status(400).json({ error: 'Esse pedido foi cancelado.' });
  if (decision === 'approve' && order.status !== 'recibo-enviado') {
    return res.status(400).json({ error: 'A pessoa ainda não enviou o recibo desse pedido.' });
  }
  const buyer = userById(order.userId);
  if (!buyer) return res.status(404).json({ error: 'Conta do comprador não encontrada.' });
  order.decisionNote = clean(req.body && req.body.note, 300);
  order.decidedAt = now();
  order.updatedAt = now();
  if (decision === 'approve') {
    for (const line of order.items || []) grantShopItem(buyer, shopItemOf(line.key));
    // Comprou: sai do carrinho e da lista de desejos da conta.
    const bought = new Set((order.items || []).map((i) => i.key));
    // Item comprado dentro de pacote também sai solto das listas.
    for (const line of order.items || []) {
      const item = shopItemOf(line.key);
      if (item && item.kind === 'pacote') for (const k of item.items || []) bought.add(k);
    }
    buyer.shopCart = shopListOf(buyer, 'shopCart').filter((k) => !bought.has(k));
    buyer.shopWishlist = shopListOf(buyer, 'shopWishlist').filter((k) => !bought.has(k));
    order.status = 'aprovado';
    if (!Array.isArray(buyer.pendingToasts)) buyer.pendingToasts = [];
    buyer.pendingToasts.push({ shopApproved: { code: order.code } });
    if ((order.items || []).some((i) => i && i.key === 'vip:mensal')) {
      buyer.pendingToasts.push({ vipApproved: { until: buyer.vipPaidUntil || null } });
    }
  } else {
    order.status = 'recusado';
    if (!Array.isArray(buyer.pendingToasts)) buyer.pendingToasts = [];
    buyer.pendingToasts.push({ shopRejected: { code: order.code } });
  }
  saveDb();
  res.json({ order: shopOrderPayload(order, req.user) });
});


// ---------- Live ChamaAí 🔴: lista, entrar ao vivo, encerrar ----------
// A sala em si é memória (ver helpers da Live); aqui só lista/cria/
// marca pronta/encerra. Assistir, comentar, presente e sinalização
// WebRTC vão pelo WebSocket (live:*), validados no servidor.
app.get('/api/lives', auth, (req, res) => {
  res.json(liveListPayload(req.user));
});
app.post('/api/lives', auth, (req, res) => {
  const me = req.user;
  if (partnerOf.has(me.id) || waitingRandom.includes(me.id)) {
    return res.status(409).json({ error: 'Encerre a chamada antes de entrar ao vivo. 🔴' });
  }
  if (liveViewerOf.has(me.id)) {
    return res.status(409).json({ error: 'Você está assistindo uma live. Saia dela pra entrar ao vivo. 🔴' });
  }
  endListenForUser(me.id, 'live');
  const existingId = liveByHost.get(me.id);
  if (existingId && lives.get(existingId)) {
    return res.status(409).json({
      error: 'Você já está ao vivo. Encerre a live atual pra começar outra. 🔴',
      live: publicLive(lives.get(existingId), me.id),
    });
  }
  const live = {
    id: id(),
    hostId: me.id,
    title: clean(req.body && req.body.title, 60) || 'Live no ChamaAí 📣',
    ready: false, // vira true quando a câmera abriu (POST .../ready)
    startedAt: now(),
    viewers: new Set(),
    comments: [],
    giftsTotal: 0,
    giftFlames: 0,
    lastCommentAt: new Map(),
    lastGiftAt: new Map(),
    lastSoundAt: 0,
    effect: 'none', // efeito do anfitrião (dragão), desenhado local em cada tela
  };
  lives.set(live.id, live);
  liveByHost.set(me.id, live.id);
  res.status(201).json({ live: publicLive(live, me.id), gifts: LIVE_GIFTS.map(publicLiveGift) });
});
app.post('/api/lives/:liveId/ready', auth, (req, res) => {
  const live = lives.get(clean(req.params.liveId, 60));
  if (!live) return res.status(404).json({ error: 'Essa live já terminou. 🔴' });
  if (live.hostId !== req.user.id) return res.status(403).json({ error: 'Só quem fez a live pode abrir a câmera dela. 🔴' });
  const firstReady = !live.ready;
  live.ready = true;
  broadcastLiveList();
  if (firstReady) {
    recordDailyAction(req.user, 'liveStart', 1, live.id);
    notifyBellFollowers(req.user, 'live', false);
  }
  res.json({ live: publicLive(live, req.user.id) });
});
app.delete('/api/lives/:liveId', auth, (req, res) => {
  const live = lives.get(clean(req.params.liveId, 60));
  if (!live) return res.status(404).json({ error: 'Essa live já terminou. 🔴' });
  if (live.hostId !== req.user.id) return res.status(403).json({ error: 'Só quem fez a live pode encerrar. 🔴' });
  endLive(live, 'ended');
  res.json({ ok: true });
});

// Rota /api desconhecida responde JSON (nunca HTML do Express):
// o cliente distingue 404 de verdade de servidor reiniciando.
app.use('/api', (req, res) => {
  res.status(404).json({ error: 'Rota não encontrada no ChamaAí.' });
});

// Erro inesperado responde JSON em pt-BR (nunca a página HTML de erro
// do Express, que no celular vira só "Algo deu errado" sem explicação).
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  console.error('[ChamaAí] Erro na rota', req.method, req.path, '-', err && err.stack || err);
  if (res.headersSent) return;
  if (err && (err.type === 'entity.too.large' || err.status === 413)) {
    return res.status(413).json({ error: 'Arquivo muito grande para o servidor. Tente uma foto menor. 📷' });
  }
  if (err && err.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'Não consegui ler o que foi enviado. Tente de novo.' });
  }
  res.status(500).json({ error: 'Algo deu errado aqui no servidor. Tente de novo em instantes.' });
});

// ---------- WebSocket: presença, sinalização, chat ----------
const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 12 * 1024 * 1024 });

function removeFromRandomQueue(uid) {
  const i = waitingRandom.indexOf(uid);
  if (i >= 0) waitingRandom.splice(i, 1);
}
function endPair(uid, reason) {
  const partnerId = partnerOf.get(uid);
  if (!partnerId) return;
  rememberCallPartners(uid, partnerId); // janela p/ adicionar depois
  partnerOf.delete(uid);
  partnerOf.delete(partnerId);
  sendTo(partnerId, { type: 'call:ended', reason: reason || 'ended' });
  sendTo(uid, { type: 'call:ended', reason: reason || 'ended' });
}
function pairUp(a, b, mode, kind) {
  endListenForUser(a, 'call');
  endListenForUser(b, 'call');
  // kind: 'voice' = ligar normal (só voz, sem câmera) | 'video'.
  const callKind = kind === 'voice' ? 'voice' : 'video';
  partnerOf.set(a, b);
  partnerOf.set(b, a);
  rememberCallPartners(a, b);
  // Chamada direta aceita ou roleta que conectou: missões de chamada
  // do rodízio para os dois (roleta/voz/vídeo são missões distintas).
  for (const uid of [a, b]) {
    const u = userById(uid);
    if (!u) continue;
    ensureDaily(u).call += 1;
    recordDailyAction(u, callKind === 'voice' ? 'voiceCall' : 'videoCall');
    if (mode === 'random') recordDailyAction(u, 'randomCall');
    recordAnimalStat(u, 'calls'); // 🐶 cachorro / 🦁 leão
  }
  // Perfil do parceiro já com a relação (contato/pedido/seguindo)
  // para o cartão da chamada mostrar Adicionar/Seguir certos.
  sendTo(a, { type: 'call:matched', mode, kind: callKind, initiator: true, partner: publicProfile(userById(b), false, a) });
  sendTo(b, { type: 'call:matched', mode, kind: callKind, initiator: false, partner: publicProfile(userById(a), false, b) });
}
function tryRandomMatch(uid) {
  removeFromRandomQueue(uid);
  for (let i = 0; i < waitingRandom.length; i++) {
    const candidate = waitingRandom[i];
    if (candidate === uid || !online.has(candidate) || partnerOf.has(candidate) || isInLive(candidate)) continue;
    if (isBlocked(uid, candidate)) continue;
    waitingRandom.splice(i, 1);
    pairUp(candidate, uid, 'random');
    return true;
  }
  waitingRandom.push(uid);
  sendTo(uid, { type: 'random:waiting' });
  return false;
}


// Live pelo WebSocket: assistir, sinalização WebRTC host<->espectador,
// comentários e presentes. Tudo validado aqui: só quem está na sala
// comenta/presenteia, sinal só entre quem transmite e quem assiste.
function handleLiveWs(me, ws, msg) {
  const fail = (message) => send(ws, { type: 'live:error', message });
  const type = msg.type;
  if (type === 'live:leave') {
    leaveLive(me.id);
    send(ws, { type: 'live:left' });
    return;
  }
  if (type === 'live:end') {
    const liveId = liveByHost.get(me.id);
    if (liveId && lives.get(liveId)) endLive(lives.get(liveId), 'ended');
    return;
  }
  const live = lives.get(clean(msg.liveId, 60));
  if (type === 'live:join') {
    if (!live || !live.ready) return fail('Essa live já terminou. 🔴');
    if (live.hostId === me.id) return fail('Essa live é sua! Você já está ao vivo. 🔴');
    if (isBlocked(me.id, live.hostId)) return fail('Não foi possível assistir essa live.');
    if (partnerOf.has(me.id) || waitingRandom.includes(me.id)) {
      return fail('Encerre a chamada antes de assistir uma live. 🔴');
    }
    endListenForUser(me.id, 'live');
    if (liveViewerOf.get(me.id) && liveViewerOf.get(me.id) !== live.id) leaveLive(me.id);
    if (!live.viewers.has(me.id)) {
      if (live.viewers.size >= MAX_LIVE_VIEWERS) {
        return fail(`Essa live lotou (${MAX_LIVE_VIEWERS} assistindo). Tente de novo em instantes. 🔴`);
      }
      live.viewers.add(me.id);
      liveViewerOf.set(me.id, live.id);
      recordDailyAction(me, 'liveWatch', 1, live.id);
      sendTo(live.hostId, {
        type: 'live:viewer-joined', liveId: live.id,
        viewer: publicProfile(me, false, live.hostId), viewerCount: live.viewers.size,
      });
    }
    send(ws, { type: 'live:joined', live: publicLive(live, me.id), comments: live.comments.slice(-50) });
    broadcastLive(live, liveCountsPayload(live));
    broadcastLiveList();
    return;
  }
  if (!live) return fail('Essa live já terminou. 🔴');
  const isHost = live.hostId === me.id;
  const isViewer = live.viewers.has(me.id);
  if (type === 'live:signal') {
    const toUserId = clean(msg.toUserId, 60);
    const data = msg.data;
    const allowed = (isHost && live.viewers.has(toUserId)) || (isViewer && toUserId === live.hostId);
    if (!allowed || !data || typeof data !== 'object'
        || !['offer', 'answer', 'ice'].includes(data.kind)) return;
    let size = 0;
    try { size = JSON.stringify(data).length; } catch { return; }
    if (size > 70000) return;
    sendTo(toUserId, { type: 'live:signal', liveId: live.id, fromUserId: me.id, data });
    return;
  }
  if (!isHost && !isViewer) return fail('Você não está nessa live. 🔴');
  if (type === 'live:effect') {
    // Só o anfitrião escolhe; qualquer efeito do catálogo, com a
    // mesma validação da videochamada (nível/missão/premium/época).
    if (!isHost) return;
    const effectId = clean(msg.effect, 40);
    if (effectId !== 'none' && !callEffectById(effectId)) return;
    if (effectId !== 'none' && !canUseCallEffect(me, callEffectById(effectId))) {
      return fail('🔒 Esse efeito ainda está bloqueado pra você (nível, missão, época ou Loja). ✨');
    }
    live.effect = effectId;
    broadcastLive(live, { type: 'live:effect', liveId: live.id, effect: effectId });
    return;
  }
  if (type === 'live:sound') {
    // Sons da live 🔊 (leão, 2026-12-26): só o anfitrião dispara,
    // só o id viaja e cada aparelho sintetiza local. Anti-spam leve.
    if (!isHost) return;
    const soundId = clean(msg.soundId, 30);
    if (!LIVE_SOUND_IDS.has(soundId)) return;
    if (Date.now() - (live.lastSoundAt || 0) < 400) return;
    live.lastSoundAt = Date.now();
    broadcastLive(live, { type: 'live:sound', liveId: live.id, soundId }, me.id);
    return;
  }
  if (type === 'live:comment') {
    const text = clean(msg.text, LIVE_COMMENT_MAX);
    if (!text) return;
    if (Date.now() - (live.lastCommentAt.get(me.id) || 0) < 700) {
      return fail('Calma aí! Espera um pouquinho entre um comentário e outro. 💬');
    }
    live.lastCommentAt.set(me.id, Date.now());
    const comment = { id: id(), from: publicProfile(me), text, createdAt: now() };
    live.comments.push(comment);
    if (live.comments.length > 50) live.comments = live.comments.slice(-50);
    recordDailyAction(me, 'liveComment');
    broadcastLive(live, { type: 'live:comment', liveId: live.id, comment });
    return;
  }
  if (type === 'live:gift') {
    if (isHost) return fail('Presente é pra quem está assistindo mandar pra você. 🎁');
    const gift = liveGiftById(clean(msg.giftId, 30));
    if (!gift) return fail('Presente inválido. 🎁');
    if (Date.now() - (live.lastGiftAt.get(me.id) || 0) < 900) {
      return fail('Calma aí! Espera um pouquinho entre um presente e outro. 🎁');
    }
    const host = userById(live.hostId);
    if (!host) return fail('Essa live já terminou. 🔴');
    if (gift.flames > 0 && !hasFullAccess(me)) {
      const balance = flameBalanceOf(me);
      if (balance < gift.flames) {
        return fail(`Faltam ${gift.flames - balance} chamas 🔥 pra mandar ${gift.icon} ${gift.label} (custa ${gift.flames}, seu saldo trocável: ${balance}). O 🔥 Fogo é grátis!`);
      }
      me.flamesSpent = flamesSpentOf(me) + gift.flames;
      saveDb();
    }
    live.lastGiftAt.set(me.id, Date.now());
    const credited = creditLiveGift(me, host, gift);
    recordDailyAction(me, 'liveGift');
    live.giftsTotal += 1;
    live.giftFlames += credited;
    broadcastLive(live, {
      type: 'live:gift', liveId: live.id, gift: publicLiveGift(gift),
      from: publicProfile(me), credited,
      giftsTotal: live.giftsTotal, giftFlames: live.giftFlames,
      viewerCount: live.viewers.size,
    });
    send(ws, { type: 'live:gift-ack', liveId: live.id, flameBalance: flameBalanceOf(me) });
    if (credited) broadcastPresence(host.id); // contatos veem a numeração nova
    return;
  }
}

wss.on('connection', (ws, req) => {
  let me = null;
  try {
    const url = new URL(req.url, 'http://localhost');
    const payload = jwt.verify(url.searchParams.get('token') || '', JWT_SECRET);
    me = userById(payload.sub);
  } catch { /* cai no fechamento abaixo */ }
  if (!me) { ws.close(4001, 'unauthorized'); return; }

  const previous = online.get(me.id);
  if (previous && previous !== ws) previous.close(4002, 'replaced');
  online.set(me.id, ws);
  ws.userId = me.id;
  touchLogin(me);
  send(ws, { type: 'hello', user: ownProfile(me) });
  broadcastPresence(me.id);
  // Chamada que chamou com o app fechado 🔔: tocou no push, abriu o
  // app e conectou — a tela de chamada recebida aparece agora.
  for (const [callId, call] of pendingCalls) {
    if (call.toId !== me.id) continue;
    if (call.expiresAt && call.expiresAt < Date.now()) {
      expirePendingCall(callId);
    } else if (online.has(call.fromId)) {
      const caller = userById(call.fromId);
      if (caller) {
        send(ws, { type: 'call:incoming', callId,
          from: publicProfile(caller, false, me.id),
          mode: call.mode, kind: call.kind || 'video' });
      }
    }
  }

  ws.on('message', (raw) => {
    let msg;
    try { msg = JSON.parse(raw.toString()); } catch { return; }
    const type = msg.type;

    // Presença / status / "o que estou ouvindo"
    if (type === 'presence') {
      if (STATUSES.includes(msg.status)) me.status = msg.status;
      if (typeof msg.nowPlaying === 'string') {
        const nextSong = msg.nowPlaying.slice(0, 120);
        if (nextSong && nextSong !== me.nowPlaying) {
          recordDailyAction(me, 'music', 1, nextSong.toLowerCase());
        }
        me.nowPlaying = nextSong;
      }
      if (typeof msg.showNowPlaying === 'boolean') me.showNowPlaying = msg.showNowPlaying;
      const listenMine = listenSessionOf(me.id);
      // Esconder o "ouvindo agora" encerra na hora (privacidade).
      // Já o título sumir porque a música do anfitrião acabou ou
      // ele pausou NÃO encerra: o convidado está ouvindo desde o
      // início e tem direito de terminar a música dele 🎧.
      if (listenMine && listenMine.hostId === me.id
          && me.showNowPlaying === false) {
        endListenSession(listenMine, 'stopped');
      }
      saveDb();
      broadcastPresence(me.id);
      return;
    }

    // Ouvir junto 🎧: pedido/aceite/sinalização entre contatos.
    if (typeof type === 'string' && type.startsWith('listen:')) {
      handleListenWs(me, ws, msg);
      return;
    }

    // Live 🔴: assistir/comentar/presente/sinalização
    if (typeof type === 'string' && type.startsWith('live:')) {
      handleLiveWs(me, ws, msg);
      return;
    }

    // Roleta aleatória
    if (type === 'random:join') {
      if (isInLive(me.id)) return send(ws, { type: 'error', message: 'Saia da live antes de entrar na roleta. 🔴' });
      endPair(me.id, 'next');
      tryRandomMatch(me.id);
      return;
    }
    if (type === 'random:next') {
      if (isInLive(me.id)) return send(ws, { type: 'error', message: 'Saia da live antes de entrar na roleta. 🔴' });
      endPair(me.id, 'next');
      tryRandomMatch(me.id);
      return;
    }
    if (type === 'random:leave') {
      removeFromRandomQueue(me.id);
      endPair(me.id, 'ended');
      return;
    }

    // Chamada direta (contato ou radar)
    if (type === 'call:invite') {
      const other = userById(clean(msg.toUserId, 60));
      if (!other || other.id === me.id) return send(ws, { type: 'error', message: 'Usuário inválido.' });
      if (isBlocked(me.id, other.id)) return send(ws, { type: 'error', message: 'Não foi possível chamar.' });
      // App fechado 🔔: contato com notificação ativada recebe push
      // urgente e a chamada espera ele abrir. Estranho do radar
      // offline não recebe push (radar é presença, não plantão).
      const otherOffline = !online.has(other.id);
      const canPushCall = otherOffline && areContacts(me.id, other.id)
        && pushEnabled() && pushSubsOf(other.id).length > 0;
      if (otherOffline && !canPushCall) {
        return send(ws, { type: 'error', message: 'A pessoa está offline.' });
      }
      // Disponível no radar 📡 (wilton, 2026-12-12): quem NÃO é
      // contato só chama quem ligou o interruptor — desligado, a
      // pessoa some do radar e não recebe chamada de estranho no
      // trabalho. Chamada do radar exige os dois disponíveis.
      const callMode = clean(msg.mode, 20) || 'direct';
      if (callMode === 'radar' && !me.radarOptIn) {
        return send(ws, { type: 'error', message: 'Ligue o Disponível no radar pra chamar pelo radar. 📡' });
      }
      if (!areContacts(me.id, other.id) && !other.radarOptIn) {
        return send(ws, { type: 'error', message: 'A pessoa não está disponível no radar agora. 📡 Adicione como contato pra poder ligar.' });
      }
      if (isInLive(me.id)) return send(ws, { type: 'error', message: 'Saia da live antes de chamar alguém. 🔴' });
      if (isInLive(other.id)) return send(ws, { type: 'error', message: 'A pessoa está ao vivo agora. 🔴 Assista a live dela!' });
      if (partnerOf.has(other.id)) return send(ws, { type: 'error', message: 'A pessoa está em outra chamada.' });
      // Anti-spam do push de chamada: uma chamada esperando por par
      // e no máximo um push a cada 30s pro mesmo contato.
      if (canPushCall) {
        for (const call of pendingCalls.values()) {
          if (call.fromId === me.id && call.toId === other.id) {
            return send(ws, { type: 'error', message: 'Você já está chamando essa pessoa. 📣' });
          }
        }
        const pairKey = `${me.id}->${other.id}`;
        if (Date.now() - (lastPushCallAt.get(pairKey) || 0) < 30000) {
          return send(ws, { type: 'error', message: 'Calma aí! Espera um pouquinho pra chamar de novo. 📣' });
        }
        lastPushCallAt.set(pairKey, Date.now());
      }
      const callId = id();
      // Lista fechada: só 'voice' (ligar normal) ou 'video'.
      const kind = msg.kind === 'voice' ? 'voice' : 'video';
      pendingCalls.set(callId, { fromId: me.id, toId: other.id, mode: callMode, kind,
        expiresAt: canPushCall ? Date.now() + PUSH_CALL_WAIT_MS : null });
      if (canPushCall) {
        const timer = setTimeout(() => expirePendingCall(callId), PUSH_CALL_WAIT_MS);
        if (timer.unref) timer.unref();
        sendPushToUser(other.id, {
          title: 'ChamaAí 📣',
          body: kind === 'voice'
            ? `📞 ${me.nickname} está te ligando (só voz)! Toca pra atender.`
            : `📹 ${me.nickname} está te chamando por vídeo! Toca pra atender.`,
          tag: 'chamaai-chamada',
          data: { kind: 'call', userId: me.id },
        }, { urgency: 'high', ttl: PUSH_CALL_TTL_SECONDS, topic: 'chamada' })
          .catch(() => {});
      } else {
        sendTo(other.id, { type: 'call:incoming', callId, from: publicProfile(me, false, other.id), mode: callMode, kind });
      }
      send(ws, { type: 'call:ringing', callId });
      return;
    }
    if (type === 'call:accept' || type === 'call:decline') {
      const call = pendingCalls.get(msg.callId);
      if (!call || call.toId !== me.id) return;
      pendingCalls.delete(msg.callId);
      if (type === 'call:decline') {
        sendTo(call.fromId, { type: 'call:declined' });
      } else {
        endPair(call.fromId, 'ended');
        endPair(me.id, 'ended');
        pairUp(call.fromId, me.id, call.mode, call.kind);
      }
      return;
    }
    if (type === 'call:cancel') {
      for (const [callId, call] of pendingCalls) {
        if (call.fromId === me.id) {
          pendingCalls.delete(callId);
          sendTo(call.toId, { type: 'call:cancelled' });
        }
      }
      return;
    }
    if (type === 'call:end') {
      removeFromRandomQueue(me.id);
      endPair(me.id, 'ended');
      return;
    }

    // Sinalização WebRTC e mídia da conversa: só para o parceiro atual.
    const partnerId = partnerOf.get(me.id);
    if (!partnerId) return;
    if (type === 'signal') {
      sendTo(partnerId, { type: 'signal', data: msg.data });
    } else if (type === 'call-effect') {
      // Efeito da videochamada: só o id viaja; desenho é local dos
      // dois lados. Animal valida a missão; pasta de rosto valida
      // a compra/liberação total aqui no servidor.
      const effectId = clean(msg.effect, 40);
      if (effectId === 'none') {
        sendTo(partnerId, { type: 'call-effect', effect: 'none', from: publicProfile(me) });
      } else {
        const effect = callEffectById(effectId);
        if (!effect) return send(ws, { type: 'error', message: 'Efeito inválido.' });
        if (!canUseCallEffect(me, effect)) {
          return send(ws, { type: 'error', message: effect.kind === 'animal'
            ? `🔒 ${effect.icon} ${effect.label} desbloqueia na missão: ${effect.mission} (${animalProgress(me, effect)}/${effect.goal}).`
            : '🔒 Esse efeito ainda está bloqueado pra você (nível, missão, época ou Loja). ✨' });
        }
        if (Date.now() - (lastCallEffectAt.get(me.id) || 0) < 200) return; // troca rápida demais: ignora
        lastCallEffectAt.set(me.id, Date.now());
        sendTo(partnerId, { type: 'call-effect', effect: effect.id, from: publicProfile(me) });
      }
    } else if (type === 'chat') {
      const text = clean(msg.text, 1000);
      if (text) {
        recordDailyAction(me, 'callChat');
        sendTo(partnerId, { type: 'chat', text, from: publicProfile(me) });
      }
    } else if (type === 'nudge') {
      if (Date.now() - (lastNudgeAt.get(me.id) || 0) < WINK_MIN_INTERVAL_MS) {
        return send(ws, { type: 'error', message: 'Calma aí! Espera um pouquinho entre um chamar atenção e outro. 📣' });
      }
      lastNudgeAt.set(me.id, Date.now());
      recordDailyAction(me, 'callNudge');
      sendTo(partnerId, { type: 'nudge', from: publicProfile(me) });
    } else if (type === 'wink') {
      const wink = winkById(clean(msg.wink, 40) || clean(msg.kind, 30));
      if (!wink) return send(ws, { type: 'error', message: 'Wink inválido.' });
      if (!canUseWink(me, wink)) {
        return send(ws, { type: 'error', message: wink.paid
          ? `🔒 ${wink.label} é da pasta paga ${(winkKitById(wink.kit) || {}).label || 'de winks'} (${wink.price} a pasta) e fica na 🛒 Loja. Ver pode, mandar só comprando! 🔥`
          : 'Esse wink ainda está bloqueado para o seu nível.' });
      }
      if (winkTooSoon(me.id)) {
        return send(ws, { type: 'error', message: 'Calma aí! Espera um pouquinho entre um wink e outro. 😉' });
      }
      lastCallWinkAt.set(me.id, Date.now());
      recordDailyAction(me, 'wink');
      sendTo(partnerId, { type: 'wink', wink: wink.id, kind: wink.id, from: publicProfile(me) });
    } else if (type === 'photo') {
      if (typeof msg.dataUrl === 'string' && msg.dataUrl.startsWith('data:image/') &&
          msg.dataUrl.length <= MAX_PHOTO_CHARS) {
        recordDailyAction(me, 'callPhoto');
        sendTo(partnerId, { type: 'photo', dataUrl: msg.dataUrl, from: publicProfile(me) });
      } else {
        send(ws, { type: 'error', message: 'Foto muito grande (máx. ~1,8 MB).' });
      }
    } else if (type === 'music') {
      // Música NÃO toca nem aparece na videochamada (interferiria na
      // conversa). O "ouvindo agora" fica no perfil/lista de contatos.
      send(ws, { type: 'error', message: 'Na chamada a música não toca, para não interferir na conversa. O que você está ouvindo aparece no seu perfil para seus contatos. 🎵' });
    }
  });

  ws.on('close', () => {
    const wasCurrent = online.get(me.id) === ws;
    if (wasCurrent) online.delete(me.id);
    if (wasCurrent) cleanupLiveOnDisconnect(me.id); // caiu: live encerra / espectador sai
    if (wasCurrent) endListenForUser(me.id, 'offline', me.id);
    removeFromRandomQueue(me.id);
    endPair(me.id, 'disconnected');
    // Só a conexão atual encerra a chamada esperando: reconectar
    // (abrir pelo push, trocar de aba) não pode apagar o convite.
    if (wasCurrent) {
      for (const [callId, call] of pendingCalls) {
        if (call.fromId === me.id || call.toId === me.id) pendingCalls.delete(callId);
      }
    }
    broadcastPresence(me.id);
  });
});

// Heartbeat para derrubar conexões mortas
setInterval(() => {
  for (const ws of wss.clients) {
    if (ws.isAlive === false) { ws.terminate(); continue; }
    ws.isAlive = false;
    ws.ping();
  }
}, 30000);
wss.on('connection', (ws) => { ws.isAlive = true; ws.on('pong', () => { ws.isAlive = true; }); });

server.listen(PORT, () => {
  console.log(`[ChamaAí] Servidor no ar em http://localhost:${PORT}`);
});
