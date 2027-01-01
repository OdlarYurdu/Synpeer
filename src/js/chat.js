// Synpeer — Çat: mesajlar, yazır…, oxundu, emoji, tez çat, bildirişlər
'use strict';

// =====================================================================
// Çat
// =====================================================================
const heartInTimes = [];
const MY_MSGS = []; // { id, li } — "oxundu" işarəsi üçün
let msgSeq = 0;
function sendChat(text) {
  text = text.trim().slice(0, 2000);
  if (!text) return false;
  if (!S.conn?.open || !S.admitted) { sys('Partnyor hələ qoşulmayıb.', 'warn'); return false; }
  const id = `${randomHex(3)}${(++msgSeq).toString(36)}`;
  send({ type: 'chat', text, id });
  const li = addMsg(S.name, text, true);
  MY_MSGS.push({ id, li });
  if (MY_MSGS.length > MAX_CHAT_ITEMS) MY_MSGS.shift();
  S.typingSent = 0;
  return true;
}
el.chatForm.onsubmit = (e) => {
  e.preventDefault();
  if (sendChat(el.chatInput.value)) el.chatInput.value = '';
};

function onChat(text, id) {
  hideTyping();
  addMsg(S.peerName, text, false);
  const open = el.room.classList.contains('chat-open');
  if (!open) {
    S.unread++;
    el.unread.textContent = S.unread > 9 ? '9+' : String(S.unread);
    el.unread.classList.remove('hidden');
    el.chatBtn.setAttribute('aria-label', `Çat, ${S.unread} oxunmamış mesaj`);
    showToast(S.peerName, text);
  }
  if (!open || document.hidden) Sound.play('msg');
  if (typeof id === 'string' && /^[a-z0-9]{1,16}$/.test(id)) { S.lastInId = id; flushRead(); }
}
// Mesaj ekranda göründüsə (çat açıq və ya film üstündə baloncuk) — "oxundu" göndər
function flushRead() {
  if (!S.lastInId || S.lastInId === S.readSent || document.hidden || !S.admitted) return;
  S.readSent = S.lastInId;
  send({ type: 'read', id: S.lastInId });
}
document.addEventListener('visibilitychange', flushRead);
function onRead(id) {
  const i = MY_MSGS.findIndex((m) => m.id === id);
  if (i < 0) return;
  for (const m of MY_MSGS.splice(0, i + 1)) {
    m.li.classList.add('read');
    const st = m.li.querySelector('.st');
    if (st) { st.textContent = '✓✓'; st.title = 'Oxundu'; }
  }
}

// "yazır…" göstəricisi
function onTypingInput(input) {
  if (!input.value.trim() || !S.admitted) return;
  const now = Date.now();
  if (now - (S.typingSent || 0) > 2000) { S.typingSent = now; send({ type: 'typing' }); }
}
el.chatInput.addEventListener('input', () => onTypingInput(el.chatInput));
el.quickInput.addEventListener('input', () => onTypingInput(el.quickInput));
let typingTimer = null;
function onTyping() {
  el.typingText.textContent = `${S.peerName} yazır…`;
  el.typing.classList.remove('hidden');
  S.peerTyping = true;
  renderChatPeer();
  if (!el.room.classList.contains('chat-open') && !document.getElementById('typingBubble')) {
    const t = document.createElement('div');
    t.className = 'toast typing-bubble';
    t.id = 'typingBubble';
    t.append(miniAvatar(S.peerName),
      Object.assign(document.createElement('span'), { className: 'dots', innerHTML: '<i></i><i></i><i></i>' }));
    el.toasts.append(t);
  }
  clearTimeout(typingTimer);
  typingTimer = setTimeout(hideTyping, 3500);
}
function hideTyping() {
  clearTimeout(typingTimer);
  el.typing.classList.add('hidden');
  document.getElementById('typingBubble')?.remove();
  S.peerTyping = false;
  renderChatPeer();
}

// Film üstündə tez mesaj (Enter)
function openQuickChat() {
  if (!S.admitted || el.room.classList.contains('chat-open')) return false;
  el.quickChat.classList.remove('hidden');
  el.quickInput.focus();
  wake();
  return true;
}
function closeQuickChat() {
  el.quickChat.classList.add('hidden');
  el.quickInput.value = '';
  if (document.activeElement === el.quickInput) el.quickInput.blur();
}
el.quickChat.onsubmit = (e) => {
  e.preventDefault();
  if (el.quickInput.value.trim() && sendChat(el.quickInput.value)) showToast('Sən', el.quickInput.value.trim(), true);
  closeQuickChat();
};
el.quickInput.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.stopPropagation(); closeQuickChat(); } });
el.quickInput.addEventListener('blur', () => setTimeout(() => { if (document.activeElement !== el.quickInput) closeQuickChat(); }, 120));

// Emoji seçici
const EMOJIS = ['😂', '🤣', '😊', '😍', '🥰', '😘', '😎', '🤔', '😮', '😱', '😢', '😭', '😡', '🥺', '😴', '🤤',
  '👍', '👎', '👏', '🙏', '🤝', '💪', '👀', '🙈', '❤️', '💕', '💔', '🔥', '✨', '🎉', '🍿', '🎬',
  '🍕', '🍫', '🥤', '☕', '🌙', '⭐', '💤', '👻', '🤯', '🥳', '😅', '🙃', '😏', '🤗', '🫶', '💯'];
el.emojiPop.replaceChildren(...EMOJIS.map((e) => {
  const b = Object.assign(document.createElement('button'), { type: 'button', textContent: e });
  b.setAttribute('aria-label', e);
  b.onclick = () => {
    const i = el.chatInput;
    const [a, z] = [i.selectionStart ?? i.value.length, i.selectionEnd ?? i.value.length];
    i.value = (i.value.slice(0, a) + e + i.value.slice(z)).slice(0, 2000);
    i.focus();
    i.setSelectionRange(a + e.length, a + e.length);
  };
  return b;
}));

function addMsg(who, text, me) {
  const li = document.createElement('li');
  if (me) li.className = 'me';
  const w = Object.assign(document.createElement('span'), {
    className: 'who',
    textContent: `${who} · ${new Date().toLocaleTimeString('az-AZ', { hour: '2-digit', minute: '2-digit', hour12: false })}`,
  });
  li.append(w, document.createTextNode(text)); // textContent → HTML injection yoxdur
  if (me) li.append(Object.assign(document.createElement('span'), { className: 'st', textContent: '✓', title: 'Göndərildi' }));
  appendMsg(li);
  return li;
}
// log: jurnala mətnin əvəzinə yazılan (mətndə səhifə adı kimi şəxsi məlumat varsa)
function sys(text, kind, log = text) {
  diag('çat-sys:', log);
  appendMsg(Object.assign(document.createElement('li'), { className: `sys ${kind || ''}`, textContent: text }));
}
function appendMsg(li) {
  const m = el.messages;
  const atBottom = m.scrollHeight - m.scrollTop - m.clientHeight < 40;
  m.append(li);
  while (m.childElementCount > MAX_CHAT_ITEMS) m.firstElementChild.remove();
  if (atBottom) m.scrollTop = m.scrollHeight;
}

function showToast(who, text, mine = false) {
  const t = document.createElement('div');
  t.className = `toast${mine ? ' mine' : ''}`;
  const body = document.createElement('div');
  body.append(Object.assign(document.createElement('b'), { textContent: who }), document.createTextNode(text.slice(0, 220)));
  t.append(miniAvatar(who), body);
  t.onclick = () => toggleChat(true);
  const typing = document.getElementById('typingBubble');
  el.toasts.insertBefore(t, typing);
  while (el.toasts.childElementCount > 4) el.toasts.firstElementChild.remove();
  setTimeout(() => { t.classList.add('out'); setTimeout(() => t.remove(), 450); }, mine ? 3500 : 7000);
}

function toggleChat(force) {
  const open = force ?? !el.room.classList.contains('chat-open');
  el.room.classList.toggle('chat-open', open);
  el.chatBtn.setAttribute('aria-pressed', String(open));
  if (!open && !el.emojiPop.classList.contains('hidden')) setPops(null, false); // bağlı çatın arxasında açıq qalmasın
  if (open) {
    S.unread = 0;
    el.unread.classList.add('hidden');
    el.chatBtn.setAttribute('aria-label', 'Çat');
    el.toasts.replaceChildren();
    closeQuickChat();
    flushRead();
    el.messages.scrollTop = el.messages.scrollHeight;
    setTimeout(() => el.chatInput.focus(), 50);
  } else if (document.activeElement === el.chatInput) {
    el.chatInput.blur();
  }
  wake();
}
