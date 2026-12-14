const socket = io();

// Estado local del cliente
const state = {
  roomCode: null,
  myId: null,
  userName: '',
  isHost: false,
  docMode: 'edit',
  users: [],
  locks: [],
  files: [],
  activeFileId: null,
  activeSheetIndex: 0,
  currentPage: 1,
  selectedThumbIndex: 0,
  zoom: 1.0,
  hasUnsavedChanges: false,
  awaitingChordM: false,
  docxFontSize: 12,
  txtFontSize: 14,
  codeFontSize: 15,
  isPythonRunning: false,
  codeErrorInfo: null, // { line, col, message }
  lintTimer: null,
  activeDocxCursor: null,
  activeTxtCursor: null,
  activeCodeLine: null,
  selStart: { r: 0, c: 0 },
  selEnd: { r: 0, c: 0 },
  hoveredCell: null,
  editingCellPos: null,
  isSelectingCells: false,
  isEditingCellText: false
};

// Elementos DOM principales
const lobbyOverlay = document.getElementById('lobbyOverlay');
const appContainer = document.getElementById('appContainer');
const userNameInput = document.getElementById('userNameInput');
const roomCodeInput = document.getElementById('roomCodeInput');
const lobbyError = document.getElementById('lobbyError');

const sidebarWrapper = document.getElementById('sidebarWrapper');
const btnToggleSidebar = document.getElementById('btnToggleSidebar');
const sidebarToggleIcon = document.getElementById('sidebarToggleIcon');

const zoomContainer = document.getElementById('zoomContainer');
const centerViewport = document.getElementById('centerViewport');
const zoomLevelText = document.getElementById('zoomLevelText');

const vscodeEmptyPrompt = document.getElementById('vscodeEmptyPrompt');
const pagesWorkspace = document.getElementById('pagesWorkspace');
const codeWorkspace = document.getElementById('codeWorkspace');
const sheetWorkspace = document.getElementById('sheetWorkspace');
const codeTextarea = document.getElementById('codeTextarea');
const lineNumbers = document.getElementById('lineNumbers');
const codeLineHighlightOverlay = document.getElementById('codeLineHighlightOverlay');
const codeErrorBanner = document.getElementById('codeErrorBanner');
const codeErrorIcon = document.getElementById('codeErrorIcon');
const codeErrorText = document.getElementById('codeErrorText');
const btnJumpToErrorLine = document.getElementById('btnJumpToErrorLine');

const pythonConsolePanel = document.getElementById('pythonConsolePanel');
const pythonConsoleOutput = document.getElementById('pythonConsoleOutput');
const pyConsoleStatus = document.getElementById('pyConsoleStatus');
const pyStdinInput = document.getElementById('pyStdinInput');

const docxToolbar = document.getElementById('docxToolbar');
const xlsxToolbar = document.getElementById('xlsxToolbar');
const txtToolbar = document.getElementById('txtToolbar');
const codeToolbar = document.getElementById('codeToolbar');

const btnToggleDocMode = document.getElementById('btnToggleDocMode');
const guestReadOnlyBanner = document.getElementById('guestReadOnlyBanner');
const btnLeaveRoom = document.getElementById('btnLeaveRoom');
const btnCloseDocument = document.getElementById('btnCloseDocument');
const langModal = document.getElementById('langPickerModal');
const newFileDropdown = document.getElementById('newFileDropdown');

window.addEventListener('DOMContentLoaded', () => {
  userNameInput.focus();
});

window.addEventListener('mouseup', () => {
  state.isSelectingCells = false;
});

function isReadOnlyForMe() {
  return !state.isHost && state.docMode === 'readonly';
}

// --- REPLEGAR / DESPLEGAR MENÚ IZQUIERDO ---
btnToggleSidebar.addEventListener('click', () => {
  const isCollapsed = sidebarWrapper.classList.toggle('collapsed');
  sidebarToggleIcon.textContent = isCollapsed ? '▶' : '◀';
});

// --- 1. AVISO AL CERRAR PESTAÑA SIN GUARDAR ---
window.addEventListener('beforeunload', (e) => {
  if (state.roomCode && state.hasUnsavedChanges) {
    e.preventDefault();
    e.returnValue = '';
  }
});

// --- 2. ACCESO A SALA ---
function handleCreateRoom() {
  const name = userNameInput.value.trim();
  if (!name) {
    lobbyError.textContent = '⚠ Por favor escribe tu nombre antes de crear una sesión.';
    userNameInput.focus();
    return;
  }
  state.userName = name;
  socket.emit('create-room', { userName: name });
}

function handleJoinRoom() {
  const name = userNameInput.value.trim();
  const code = roomCodeInput.value.trim();
  if (!name) {
    lobbyError.textContent = '⚠ Por favor escribe tu nombre antes de unirte.';
    userNameInput.focus();
    return;
  }
  if (!/^\d{3}$/.test(code)) {
    lobbyError.textContent = '⚠ Ingresa un código válido de 3 dígitos (ej. 042).';
    roomCodeInput.focus();
    return;
  }
  state.userName = name;
  socket.emit('join-room', { userName: name, code });
}

document.getElementById('btnCreateRoom').addEventListener('click', handleCreateRoom);
document.getElementById('btnJoinRoom').addEventListener('click', handleJoinRoom);

userNameInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    if (roomCodeInput.value.trim().length === 3) handleJoinRoom();
    else handleCreateRoom();
  }
});

roomCodeInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') handleJoinRoom();
});

socket.on('room-error', (msg) => {
  lobbyError.textContent = '⚠ ' + msg;
});

socket.on('room-joined', ({ code, isHost, myId, docMode, files, activeFileId, users, locks }) => {
  state.roomCode = code;
  state.isHost = isHost;
  state.myId = myId;
  state.docMode = docMode || 'edit';
  state.files = files;
  state.activeFileId = activeFileId;
  state.users = users || [];
  state.locks = locks || [];
  state.currentPage = 1;
  state.selectedThumbIndex = 0;
  state.hasUnsavedChanges = false;
  state.isPythonRunning = false;
  state.codeErrorInfo = null;
  clearTimeout(state.lintTimer);

  document.getElementById('displaySessionCode').textContent = code;
  document.getElementById('displayUserName').textContent = state.userName;
  document.getElementById('selfRoleMascot').src = isHost ? 'potro_profesor.png' : 'potro_alumno.png';

  if (isHost) {
    btnCloseDocument.classList.remove('hidden');
    btnToggleDocMode.classList.remove('hidden');
    btnLeaveRoom.classList.add('hidden');
  } else {
    btnLeaveRoom.classList.remove('hidden');
    btnCloseDocument.classList.add('hidden');
    btnToggleDocMode.classList.add('hidden');
  }

  updateDocModeUI();
  lobbyError.textContent = '';
  lobbyOverlay.classList.add('hidden');
  appContainer.classList.remove('hidden');
  renderParticipants();
  renderAll();
  broadcastMyLocation();
});

// --- PRIORIDAD DEL CREADOR: MODO LECTURA O EDICIÓN ---
btnToggleDocMode.addEventListener('click', () => {
  if (!state.isHost || !state.roomCode) return;
  const nextMode = state.docMode === 'edit' ? 'readonly' : 'edit';
  socket.emit('set-doc-mode', { code: state.roomCode, mode: nextMode });
});

socket.on('doc-mode-updated', ({ docMode }) => {
  state.docMode = docMode;
  updateDocModeUI();
  renderAll();
});

function updateDocModeUI() {
  if (state.isHost) {
    if (state.docMode === 'readonly') {
      btnToggleDocMode.textContent = '🔒 Solo lectura (Invitados)';
      btnToggleDocMode.classList.add('readonly-active');
    } else {
      btnToggleDocMode.textContent = '🔓 Edición para todos';
      btnToggleDocMode.classList.remove('readonly-active');
    }
  }

  guestReadOnlyBanner.classList.toggle('hidden', !isReadOnlyForMe());

  const lockedForMe = isReadOnlyForMe();
  document.getElementById('btnAddPage').disabled = lockedForMe;
  document.getElementById('btnNewFileMenu').disabled = lockedForMe;
  document.getElementById('fileUploadInput').disabled = lockedForMe;

  [docxToolbar, xlsxToolbar, txtToolbar].forEach((bar) => {
    bar.querySelectorAll('button, input').forEach((ctrl) => {
      ctrl.disabled = lockedForMe;
    });
  });

  codeToolbar.querySelectorAll('button').forEach((btn) => {
    if (
      btn.id === 'btnRunPythonCenter' ||
      btn.id === 'btnStopPythonCenter' ||
      btn.id === 'btnOpenHtmlLocalhostCenter'
    ) {
      btn.disabled = false;
    } else {
      btn.disabled = lockedForMe;
    }
  });
}

// --- 3. REGRESO A LA SELECCIÓN PRINCIPAL ---
function returnToMainSelection(noticeMsg) {
  state.roomCode = null;
  state.isHost = false;
  state.docMode = 'edit';
  state.files = [];
  state.users = [];
  state.locks = [];
  state.activeFileId = null;
  state.activeSheetIndex = 0;
  state.currentPage = 1;
  state.selectedThumbIndex = 0;
  state.hasUnsavedChanges = false;
  state.isPythonRunning = false;
  state.codeErrorInfo = null;
  clearTimeout(state.lintTimer);
  roomCodeInput.value = '';

  langModal.classList.add('hidden');
  newFileDropdown.classList.add('hidden');
  docxToolbar.classList.add('hidden');
  xlsxToolbar.classList.add('hidden');
  txtToolbar.classList.add('hidden');
  codeToolbar.classList.add('hidden');
  btnLeaveRoom.classList.add('hidden');
  btnCloseDocument.classList.add('hidden');
  btnToggleDocMode.classList.add('hidden');

  appContainer.classList.add('hidden');
  lobbyOverlay.classList.remove('hidden');
  lobbyError.textContent = noticeMsg || '';
  userNameInput.focus();
}

btnLeaveRoom.addEventListener('click', () => {
  if (!confirm('¿Deseas salir de esta sesión y regresar a la pantalla principal?')) return;
  const codeToLeave = state.roomCode;
  if (codeToLeave && socket.connected) socket.emit('leave-room', { code: codeToLeave });
  returnToMainSelection('');
});

btnCloseDocument.addEventListener('click', () => {
  const avisoExtra = state.hasUnsavedChanges
    ? '\n\n⚠ Tienes cambios sin descargar. Si continúas se perderán.'
    : '';
  const ok = confirm(
    '¿Estás seguro de CERRAR EL DOCUMENTO?\nTodos los invitados saldrán al inicio y la sesión en RAM se eliminará.' +
      avisoExtra
  );
  if (!ok) return;

  const codeToClose = state.roomCode;
  state.hasUnsavedChanges = false;
  if (codeToClose && socket.connected) socket.emit('leave-room', { code: codeToClose });
  returnToMainSelection('');
});

socket.on('left-room', () => {
  if (state.roomCode) returnToMainSelection('');
});

socket.on('room-closed', (msg) => {
  if (state.roomCode) returnToMainSelection('ℹ ' + msg);
});

// --- 4. BLOQUEO DE LÍNEAS / PÁRRAFOS / CELDAS ENTRE USUARIOS ---
function acquireLock(fileId, targetKey, label) {
  if (!state.roomCode || !fileId || isReadOnlyForMe()) return;
  socket.emit('lock-acquire', {
    code: state.roomCode,
    fileId,
    targetKey,
    label
  });
}

function releaseLock() {
  if (!state.roomCode) return;
  socket.emit('lock-release', { code: state.roomCode });
}

function getRemoteLock(fileId, targetKey) {
  return state.locks.find(
    (l) => l.fileId === fileId && l.targetKey === targetKey && l.userId !== state.myId
  );
}

function getRemoteLocksForFile(fileId) {
  return state.locks.filter((l) => l.fileId === fileId && l.userId !== state.myId);
}

socket.on('locks-updated', (locks) => {
  state.locks = locks || [];
  const file = getActiveFile();
  if (!file) return;

  if (file.ext === 'docx') {
    applyDocxLockOverlays(file);
  } else if (file.ext === 'xlsx') {
    applyXlsxLockOverlays(file);
  } else if (file.ext === 'txt' || file.ext === 'py' || file.ext === 'html') {
    updateTextLocksBadge(file);
  }
});

function updateTextLocksBadge(file) {
  const remoteLocks = getRemoteLocksForFile(file.id);
  const badgeEl =
    file.ext === 'txt'
      ? document.getElementById('txtLocksBadge')
      : document.getElementById('codeLocksBadge');
  if (!badgeEl) return;

  if (remoteLocks.length === 0) {
    badgeEl.classList.add('hidden');
    badgeEl.textContent = '';
  } else {
    badgeEl.classList.remove('hidden');
    badgeEl.textContent =
      '🔒 En uso: ' + remoteLocks.map((l) => `${l.userName} (${l.label})`).join(' · ');
  }
}

// --- 5. UBICACIÓN EN VIVO DE CADA PARTICIPANTE (VENTANA + PÁGINA) ---
function broadcastMyLocation() {
  if (!state.roomCode) return;
  const file = getActiveFile();
  const fileName = file && file.ext ? `${file.name}.${file.ext}` : 'Selección inicial';
  socket.emit('location-change', {
    code: state.roomCode,
    fileId: file ? file.id : null,
    fileName,
    page: state.currentPage
  });
}

socket.on('users-updated', (users) => {
  state.users = users;
  renderParticipants();
});

function renderParticipants() {
  const listEl = document.getElementById('participantsList');
  const countEl = document.getElementById('participantsCount');
  const chipsContainer = document.getElementById('livePresenceChips');

  countEl.textContent = state.users.length;
  listEl.innerHTML = '';
  chipsContainer.innerHTML = '';

  state.users.forEach((u) => {
    const isMe = u.id === state.myId;
    const avatarSrc = u.isHost ? 'potro_profesor.png' : 'potro_alumno.png';
    const docLabel = u.fileName || 'Selección inicial';
    const pageNum = u.page || 1;
    const unitWord = docLabel.endsWith('.xlsx') ? 'Hoja' : 'Pág.';

    const card = document.createElement('div');
    card.className = 'participant-card';
    card.innerHTML = `
      <div class="participant-top-row">
        <div class="participant-left">
          <img src="${avatarSrc}" alt="Avatar" class="participant-avatar" />
          <span class="participant-name" title="${escapeHtml(u.name)}">${escapeHtml(u.name)}${isMe ? ' (Tú)' : ''}</span>
        </div>
        ${u.isHost ? '<span class="host-tag">Creador</span>' : ''}
      </div>
      <div class="participant-location-row">
        <span class="participant-doc-label" title="Ventana actual: ${escapeHtml(docLabel)}">🗂 ${escapeHtml(docLabel)}</span>
        <span class="participant-page-tag">${unitWord} ${pageNum}</span>
      </div>
    `;
    listEl.appendChild(card);

    const chip = document.createElement('div');
    chip.className = `presence-chip ${isMe ? 'is-self' : ''}`;
    chip.innerHTML = `
      <strong>${escapeHtml(u.name)}${isMe ? ' (Tú)' : ''}:</strong>
      <span class="presence-chip-doc">${escapeHtml(docLabel)}</span>
      <span class="presence-chip-page">${unitWord} ${pageNum}</span>
    `;
    chipsContainer.appendChild(chip);
  });
}

// --- 6. SINCRONIZACIÓN DE ARCHIVOS Y CONTENIDO SIN PERDER CURSOR ---
socket.on('files-updated', ({ files, activeFileId, targetFileId, jumpToLast, forceOpen }) => {
  state.files = files;

  if (forceOpen && activeFileId) {
    state.activeFileId = activeFileId;
    state.activeSheetIndex = 0;
    state.currentPage = 1;
    state.selectedThumbIndex = 0;
  } else if (!state.files.some((f) => f.id === state.activeFileId)) {
    state.activeFileId = state.files[0]?.id || null;
  }

  const activeFile = getActiveFile();
  const isTargetActive = !targetFileId || (activeFile && activeFile.id === targetFileId);

  if (isTargetActive) {
    renderAll(Boolean(jumpToLast));
  } else {
    renderFileTabs();
  }
  broadcastMyLocation();
});

socket.on('doc-synced', ({ fileId, pages, sheets }) => {
  const file = state.files.find((f) => f.id === fileId);
  if (!file) return;
  file.pages = pages;
  file.sheets = sheets;

  if (file.id === state.activeFileId) {
    renderWorkspaceOnly(file, true);
    renderPreviews(file);
  }
});

function getActiveFile() {
  return state.files.find((f) => f.id === state.activeFileId) || state.files[0];
}

// --- 7. RENDERIZADO DE LA INTERFAZ ---
function renderAll(jumpToLast = false) {
  const file = getActiveFile();
  if (!file) return;

  const displayName = file.ext ? `${file.name}.${file.ext}` : 'Selecciona un tipo de documento';
  document.getElementById('activeFileLabel').textContent = displayName;

  const isPython = file.ext === 'py';
  const isHtml = file.ext === 'html';
  const isCode = isPython || isHtml;

  document.getElementById('btnRunPython').classList.toggle('hidden', !isPython);
  document.getElementById('btnStopPython').classList.toggle('hidden', !isPython || !state.isPythonRunning);
  document.getElementById('btnOpenHtmlLocalhost').classList.toggle('hidden', !isHtml);

  docxToolbar.classList.toggle('hidden', file.ext !== 'docx');
  xlsxToolbar.classList.toggle('hidden', file.ext !== 'xlsx');
  txtToolbar.classList.toggle('hidden', file.ext !== 'txt');
  codeToolbar.classList.toggle('hidden', !isCode);

  if (isCode) {
    document.getElementById('codeToolbarBadge').textContent = file.ext.toUpperCase();
    document.getElementById('btnRunPythonCenter').classList.toggle('hidden', !isPython);
    document.getElementById('btnStopPythonCenter').classList.toggle('hidden', !isPython || !state.isPythonRunning);
    document.getElementById('btnOpenHtmlLocalhostCenter').classList.toggle('hidden', !isHtml);
    pythonConsolePanel.classList.toggle('hidden', !isPython);

    document.getElementById('codeHeaderHint').textContent = isHtml
      ? `UAEMéx LAN Sync · Vista directa en ${window.location.origin}/preview/${state.roomCode}/${file.name}.html`
      : 'UAEMéx LAN Sync · Ejecución directa en consola integrada';
  }

  if (jumpToLast) {
    if (file.ext === 'xlsx') {
      state.activeSheetIndex = file.sheets.length - 1;
      updatePageIndicator(file.sheets.length);
    } else {
      updatePageIndicator(file.pages.length);
    }
  } else {
    const maxCount = file.ext === 'xlsx' ? file.sheets.length : file.pages.length;
    if (state.currentPage > maxCount) {
      updatePageIndicator(Math.max(1, maxCount));
    }
  }

  updateDocModeUI();
  renderFileTabs();
  renderWorkspaceOnly(file, false);
  renderPreviews(file);

  if (jumpToLast && (file.ext === 'docx' || file.ext === 'txt')) {
    const lastUnit = pagesWorkspace.lastElementChild;
    if (lastUnit) lastUnit.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
}

function renderFileTabs() {
  const container = document.getElementById('fileTabsList');
  container.innerHTML = '';

  state.files.forEach((f) => {
    const div = document.createElement('div');
    div.className = `file-tab-item ${f.id === state.activeFileId ? 'active' : ''}`;
    div.innerHTML = `
      <span>${escapeHtml(f.name)}${f.ext ? '.' + f.ext : ''}</span>
      <span class="ext-pill">${f.ext || 'NUEVO'}</span>
    `;
    div.addEventListener('click', () => {
      releaseLock();
      state.activeFileId = f.id;
      state.activeSheetIndex = 0;
      state.selStart = { r: 0, c: 0 };
      state.selEnd = { r: 0, c: 0 };
      state.currentPage = 1;
      state.selectedThumbIndex = 0;
      state.codeErrorInfo = null;
      document.getElementById('currentPageNum').textContent = 1;
      renderAll();
      broadcastMyLocation();
    });
    container.appendChild(div);
  });
}

// =========================================================
// 8. RENDERIZADO DE HOJAS, CONTROL ENTER POR LÍNEA Y BLOQUEOS
// =========================================================
function getCaretBlockIndexInSheet(sheet) {
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0) return -1;
  const node = sel.anchorNode;
  if (!node || !sheet.contains(node)) return -1;

  const blocks = Array.from(sheet.children);
  for (let i = 0; i < blocks.length; i++) {
    if (blocks[i] === node || blocks[i].contains(node)) {
      return i;
    }
  }
  return 0;
}

function getCaretOffsetWithinElement(el) {
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0) return 0;
  const range = sel.getRangeAt(0);
  if (!el.contains(range.startContainer)) return 0;
  const preRange = range.cloneRange();
  preRange.selectNodeContents(el);
  preRange.setEnd(range.startContainer, range.startOffset);
  return preRange.toString().replace(/\u200B/g, '').length;
}

function setCaretOffsetWithinElement(el, targetOffset) {
  const sel = window.getSelection();
  if (!sel) return;
  const range = document.createRange();
  let remaining = Math.max(0, targetOffset);
  let placed = false;

  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, null);
  let node;
  while ((node = walker.nextNode())) {
    const len = node.textContent.length;
    if (remaining <= len) {
      range.setStart(node, remaining);
      range.collapse(true);
      placed = true;
      break;
    }
    remaining -= len;
  }

  if (!placed) {
    range.selectNodeContents(el);
    range.collapse(false);
  }
  sel.removeAllRanges();
  sel.addRange(range);
}

function isCaretAtStartOfElement(rootEl) {
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0 || !sel.isCollapsed) return false;
  const range = sel.getRangeAt(0);
  if (!rootEl.contains(range.startContainer)) return false;

  const preRange = range.cloneRange();
  preRange.selectNodeContents(rootEl);
  preRange.setEnd(range.startContainer, range.startOffset);
  const textBefore = preRange.toString().replace(/\u200B/g, '');
  if (textBefore.length > 0) return false;

  const frag = preRange.cloneContents();
  if (frag.querySelector('.apa-toc-box')) return false;
  return true;
}

function isCaretAtEndOfElement(rootEl) {
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0 || !sel.isCollapsed) return false;
  const range = sel.getRangeAt(0);
  if (!rootEl.contains(range.startContainer)) return false;

  const postRange = range.cloneRange();
  postRange.selectNodeContents(rootEl);
  postRange.setStart(range.endContainer, range.endOffset);
  return postRange.toString().replace(/\u200B/g, '').trim().length === 0;
}

function isSheetContentEmpty(sheet, isApa) {
  const rawText = sheet.textContent.replace(/\u200B/g, '').trim();
  if (rawText.length > 0) return false;
  if (isApa && sheet.querySelector('.apa-toc-box')) return false;
  return true;
}

function getCleanSheetHtml(sheet) {
  const clone = sheet.cloneNode(true);
  clone.querySelectorAll('[data-locked-by]').forEach((el) => {
    el.removeAttribute('data-locked-by');
    el.removeAttribute('contenteditable');
  });
  clone.querySelectorAll('[data-caret-target]').forEach((el) => {
    el.removeAttribute('data-caret-target');
  });
  return clone.innerHTML;
}

function insertLineBreakInDocx(file, pageIdx, sheet) {
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0) return;

  Array.from(sheet.childNodes).forEach((node) => {
    if (node.nodeType === 3) {
      const p = document.createElement('p');
      p.className = 'apa-p';
      if (node.textContent) {
        p.textContent = node.textContent;
      } else {
        p.innerHTML = '<br>';
      }
      sheet.replaceChild(p, node);
    }
  });

  if (sheet.children.length === 0) {
    const firstP = document.createElement('p');
    firstP.className = 'apa-p';
    firstP.innerHTML = '<br>';
    sheet.appendChild(firstP);
    placeCaretAtStart(firstP);
  }

  const range = sel.getRangeAt(0);
  if (!range.collapsed) {
    range.deleteContents();
  }

  let currentBlock = null;
  const anchor = range.startContainer;
  for (const child of Array.from(sheet.children)) {
    if (child === anchor || child.contains(anchor)) {
      currentBlock = child;
      break;
    }
  }

  if (!currentBlock) {
    currentBlock = sheet.lastElementChild;
  }

  if (currentBlock.classList.contains('apa-toc-box')) {
    const newLine = document.createElement('p');
    newLine.className = 'apa-p';
    newLine.innerHTML = '<br>';
    newLine.setAttribute('data-caret-target', '1');
    currentBlock.after(newLine);
  } else {
    const offsetInBlock = getCaretOffsetWithinElement(currentBlock);
    const blockText = currentBlock.textContent.replace(/\u200B/g, '');

    if (offsetInBlock === 0 && blockText.length > 0) {
      const spacerLine = document.createElement('p');
      spacerLine.className = 'apa-p';
      spacerLine.innerHTML = '<br>';
      currentBlock.before(spacerLine);
      currentBlock.setAttribute('data-caret-target', '1');
    } else {
      const afterRange = document.createRange();
      afterRange.setStart(range.startContainer, range.startOffset);
      afterRange.setEnd(currentBlock, currentBlock.childNodes.length);
      const trailingFrag = afterRange.extractContents();

      if (currentBlock.textContent.replace(/\u200B/g, '').trim() === '') {
        currentBlock.innerHTML = '<br>';
      }

      const newLine = document.createElement('p');
      newLine.className = 'apa-p';
      newLine.appendChild(trailingFrag);
      if (newLine.textContent.replace(/\u200B/g, '').trim() === '') {
        newLine.innerHTML = '<br>';
      }
      newLine.setAttribute('data-caret-target', '1');
      currentBlock.after(newLine);
    }
  }

  if (sheet.scrollHeight > sheet.clientHeight + 2) {
    handleRealPageOverflow(file, pageIdx, sheet, true);
    return;
  }

  const targetEl = sheet.querySelector('[data-caret-target="1"]');
  if (targetEl) {
    targetEl.removeAttribute('data-caret-target');
    placeCaretAtStart(targetEl);
  }

  file.pages[pageIdx] = getCleanSheetHtml(sheet);
  state.hasUnsavedChanges = true;
  emitDocUpdate(file);
  renderPreviews(file);

  const newBlockIdx = getCaretBlockIndexInSheet(sheet);
  if (newBlockIdx >= 0) {
    state.activeDocxCursor = { pageIdx, blockIdx: newBlockIdx };
    acquireLock(file.id, `docx:${pageIdx}:${newBlockIdx}`, `Hoja ${pageIdx + 1}, Línea ${newBlockIdx + 1}`);
  }
}

function patchDocxSheetInPlace(sheet, incomingHtml, myLockedBlockIdx, fileId, pageIdx) {
  const temp = document.createElement('div');
  temp.innerHTML = incomingHtml || '<p class="apa-p"><br></p>';

  const incomingBlocks = Array.from(temp.children);
  if (incomingBlocks.length === 0) {
    const p = document.createElement('p');
    p.className = 'apa-p';
    p.innerHTML = temp.innerHTML || '<br>';
    incomingBlocks.push(p);
  }

  const currentBlocks = Array.from(sheet.children);

  if (myLockedBlockIdx < 0 || myLockedBlockIdx >= currentBlocks.length) {
    sheet.innerHTML = temp.innerHTML;
    applyDocxLockOverlaysForSheet(sheet, fileId, pageIdx);
    return;
  }

  const activeBlockEl = currentBlocks[myLockedBlockIdx];

  const beforeCount = Math.min(myLockedBlockIdx, incomingBlocks.length);
  for (let i = 0; i < beforeCount; i++) {
    if (currentBlocks[i] && currentBlocks[i].outerHTML !== incomingBlocks[i].outerHTML) {
      const replacement = incomingBlocks[i].cloneNode(true);
      sheet.replaceChild(replacement, currentBlocks[i]);
    }
  }

  while (activeBlockEl.nextSibling) {
    sheet.removeChild(activeBlockEl.nextSibling);
  }

  for (let j = myLockedBlockIdx + 1; j < incomingBlocks.length; j++) {
    sheet.appendChild(incomingBlocks[j].cloneNode(true));
  }

  applyDocxLockOverlaysForSheet(sheet, fileId, pageIdx);
}

function applyDocxLockOverlays(file) {
  if (!file || file.ext !== 'docx') return;
  Array.from(pagesWorkspace.children).forEach((unit, pageIdx) => {
    const sheet = unit.querySelector('.document-sheet');
    if (sheet) applyDocxLockOverlaysForSheet(sheet, file.id, pageIdx);
  });
}

function applyDocxLockOverlaysForSheet(sheet, fileId, pageIdx) {
  const readOnly = isReadOnlyForMe();
  sheet.contentEditable = readOnly ? 'false' : 'true';

  Array.from(sheet.children).forEach((block, blockIdx) => {
    if (block.classList.contains('apa-toc-box')) return;
    const remoteLock = getRemoteLock(fileId, `docx:${pageIdx}:${blockIdx}`);
    if (remoteLock) {
      block.setAttribute('data-locked-by', `🔒 ${remoteLock.userName}`);
      block.contentEditable = 'false';
    } else {
      block.removeAttribute('data-locked-by');
      if (!readOnly) block.removeAttribute('contenteditable');
    }
  });
}

function patchTextareaPreservingCaret(textarea, incomingText, lockedLineIdx) {
  const currentText = textarea.value;
  if (currentText === incomingText) return;

  const selStart = textarea.selectionStart;
  const selEnd = textarea.selectionEnd;

  const localLines = currentText.split('\n');
  const remoteLines = incomingText.split('\n');

  if (
    document.activeElement === textarea &&
    lockedLineIdx !== null &&
    lockedLineIdx >= 0 &&
    lockedLineIdx < localLines.length
  ) {
    const beforeCursorInLine =
      selStart - localLines.slice(0, lockedLineIdx).join('\n').length - (lockedLineIdx > 0 ? 1 : 0);
    const mergedLines = [...remoteLines];
    while (mergedLines.length <= lockedLineIdx) mergedLines.push('');
    mergedLines[lockedLineIdx] = localLines[lockedLineIdx];

    const newText = mergedLines.join('\n');
    const newLineStartOffset =
      mergedLines.slice(0, lockedLineIdx).join('\n').length + (lockedLineIdx > 0 ? 1 : 0);
    const newCaret = Math.max(
      0,
      Math.min(newText.length, newLineStartOffset + Math.max(0, beforeCursorInLine))
    );

    textarea.value = newText;
    textarea.selectionStart = newCaret;
    textarea.selectionEnd = selStart === selEnd ? newCaret : newCaret + (selEnd - selStart);
  } else {
    textarea.value = incomingText;
  }
}

function renderWorkspaceOnly(file, fromRemote) {
  vscodeEmptyPrompt.classList.add('hidden');
  pagesWorkspace.classList.add('hidden');
  codeWorkspace.classList.add('hidden');
  sheetWorkspace.classList.add('hidden');

  if (!file.ext) {
    vscodeEmptyPrompt.classList.remove('hidden');
    return;
  }

  const readOnly = isReadOnlyForMe();

  if (file.ext === 'docx' || file.ext === 'txt') {
    pagesWorkspace.classList.remove('hidden');
    const isApa = file.ext === 'docx';

    if (!fromRemote || pagesWorkspace.children.length !== file.pages.length) {
      pagesWorkspace.innerHTML = '';
      const totalPages = file.pages.length;

      file.pages.forEach((content, idx) => {
        const unit = document.createElement('div');
        unit.className = 'page-unit';

        const sepLabel = document.createElement('div');
        sepLabel.className = 'page-separator-label';
        sepLabel.textContent = isApa
          ? `Hoja ${idx + 1} de ${totalPages} · Formato APA 7.ª Ed.`
          : `Página ${idx + 1} de ${totalPages}`;

        const sheet = document.createElement('div');
        sheet.className = `document-sheet ${isApa ? 'apa-mode' : 'txt-mode'}`;
        sheet.contentEditable = readOnly ? 'false' : 'true';
        sheet.dataset.pageIndex = idx;

        if (isApa) {
          sheet.innerHTML = content || '<p class="apa-p"><br></p>';
          applyDocxLockOverlaysForSheet(sheet, file.id, idx);
        } else {
          sheet.style.fontSize = `${state.txtFontSize}px`;
          sheet.textContent = content || '';
        }

        const trackLocalLineLock = () => {
          if (isReadOnlyForMe()) return;
          if (isApa) {
            const bIdx = getCaretBlockIndexInSheet(sheet);
            if (bIdx >= 0) {
              state.activeDocxCursor = { pageIdx: idx, blockIdx: bIdx };
              acquireLock(file.id, `docx:${idx}:${bIdx}`, `Hoja ${idx + 1}, Línea ${bIdx + 1}`);
            }
          } else {
            const sel = window.getSelection();
            if (sel && sel.rangeCount > 0 && sheet.contains(sel.anchorNode)) {
              const r = sel.getRangeAt(0).cloneRange();
              r.selectNodeContents(sheet);
              r.setEnd(sel.anchorNode, sel.anchorOffset);
              const lineIdx = r.toString().split('\n').length - 1;
              state.activeTxtCursor = { pageIdx: idx, lineIdx };
              acquireLock(file.id, `txt:${idx}:${lineIdx}`, `Pág. ${idx + 1}, Línea ${lineIdx + 1}`);
            }
          }
        };

        sheet.addEventListener('mouseup', trackLocalLineLock);
        sheet.addEventListener('keyup', trackLocalLineLock);

        sheet.addEventListener('keydown', (e) => {
          if (isReadOnlyForMe()) {
            e.preventDefault();
            return;
          }

          if (e.key === 'Backspace' && idx > 0) {
            if (isCaretAtStartOfElement(sheet) && isSheetContentEmpty(sheet, isApa)) {
              e.preventDefault();
              deletePageAndMoveUp(file, idx);
              return;
            }
          }

          if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && isApa) {
            e.preventDefault();
            insertManualPageBreak(file, idx, sheet);
            return;
          }

          if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey && isApa) {
            e.preventDefault();
            insertLineBreakInDocx(file, idx, sheet);
            return;
          }
        });

        sheet.addEventListener('input', () => {
          if (isReadOnlyForMe()) return;
          trackLocalLineLock();

          if (sheet.scrollHeight > sheet.clientHeight + 2) {
            handleRealPageOverflow(file, idx, sheet, isApa);
            return;
          }

          file.pages[idx] = isApa ? getCleanSheetHtml(sheet) : sheet.textContent;
          state.hasUnsavedChanges = true;
          emitDocUpdate(file);
          renderPreviews(file);
        });

        sheet.addEventListener('focus', () => {
          state.selectedThumbIndex = idx;
          updatePageIndicator(idx + 1);
          renderPreviews(file);
          trackLocalLineLock();
        });

        sheet.addEventListener('blur', () => {
          state.activeDocxCursor = null;
          state.activeTxtCursor = null;
          releaseLock();
        });

        unit.appendChild(sepLabel);
        unit.appendChild(sheet);
        pagesWorkspace.appendChild(unit);
      });
    } else {
      Array.from(pagesWorkspace.children).forEach((unit, idx) => {
        const sheet = unit.querySelector('.document-sheet');
        if (!sheet) return;

        if (isApa) {
          const isMyActiveSheet =
            document.activeElement === sheet &&
            state.activeDocxCursor &&
            state.activeDocxCursor.pageIdx === idx;
          const myBlockIdx = isMyActiveSheet ? state.activeDocxCursor.blockIdx : -1;
          patchDocxSheetInPlace(sheet, file.pages[idx], myBlockIdx, file.id, idx);
        } else {
          if (document.activeElement !== sheet) {
            sheet.textContent = file.pages[idx] || '';
          } else {
            const localLines = sheet.textContent.split('\n');
            const remoteLines = (file.pages[idx] || '').split('\n');
            const myLine =
              state.activeTxtCursor?.pageIdx === idx ? state.activeTxtCursor.lineIdx : -1;
            if (myLine >= 0 && myLine < localLines.length) {
              const merged = [...remoteLines];
              while (merged.length <= myLine) merged.push('');
              merged[myLine] = localLines[myLine];
              const joined = merged.join('\n');
              if (sheet.textContent !== joined) {
                sheet.textContent = joined;
                placeCaretAtEnd(sheet);
              }
            }
          }
        }
      });
    }
  } else if (file.ext === 'py' || file.ext === 'html') {
    codeWorkspace.classList.remove('hidden');
    document.getElementById('codeLangBadge').textContent = file.ext.toUpperCase();
    codeTextarea.style.fontSize = `${state.codeFontSize}px`;
    lineNumbers.style.fontSize = `${state.codeFontSize}px`;
    codeLineHighlightOverlay.style.fontSize = `${state.codeFontSize}px`;
    codeTextarea.readOnly = readOnly;

    if (!fromRemote) {
      setCodeLineError(null);
      codeTextarea.value = file.pages[0] || '';
      updateLineNumbers();
      scheduleCodeLint();
    } else {
      patchTextareaPreservingCaret(codeTextarea, file.pages[0] || '', state.activeCodeLine);
      updateLineNumbers();
      scheduleCodeLint();
    }
    updateTextLocksBadge(file);
  } else if (file.ext === 'xlsx') {
    sheetWorkspace.classList.remove('hidden');
    renderXlsxTable(file, fromRemote);
  }
}

function deletePageAndMoveUp(file, pageIdx) {
  if (pageIdx <= 0 || file.pages.length <= 1 || isReadOnlyForMe()) return;

  file.pages.splice(pageIdx, 1);
  const prevIdx = pageIdx - 1;
  state.selectedThumbIndex = prevIdx;
  state.hasUnsavedChanges = true;
  updatePageIndicator(prevIdx + 1);
  emitDocUpdate(file);
  renderAll();

  requestAnimationFrame(() => {
    const prevUnit = pagesWorkspace.children[prevIdx];
    if (!prevUnit) return;
    prevUnit.scrollIntoView({ behavior: 'smooth', block: 'end' });
    const prevSheet = prevUnit.querySelector('.document-sheet');
    if (prevSheet) {
      prevSheet.focus();
      placeCaretAtEnd(prevSheet);
    }
  });
}

function insertManualPageBreak(file, pageIdx, sheet) {
  if (isReadOnlyForMe()) return;
  const sel = window.getSelection();
  let afterHtml = '<p class="apa-p"><br></p>';

  if (sel && sel.rangeCount > 0 && sheet.contains(sel.anchorNode)) {
    const range = sel.getRangeAt(0);
    const afterRange = document.createRange();
    afterRange.setStart(range.endContainer, range.endOffset);
    afterRange.setEnd(sheet, sheet.childNodes.length);

    const extractedFrag = afterRange.extractContents();
    const tempDiv = document.createElement('div');
    tempDiv.appendChild(extractedFrag);
    const cleaned = tempDiv.innerHTML.trim();
    if (cleaned) {
      afterHtml = cleaned;
    }
  }

  file.pages[pageIdx] = getCleanSheetHtml(sheet).trim() || '<p class="apa-p"><br></p>';
  file.pages.splice(pageIdx + 1, 0, afterHtml);

  const nextIdx = pageIdx + 1;
  state.selectedThumbIndex = nextIdx;
  state.hasUnsavedChanges = true;
  updatePageIndicator(nextIdx + 1);
  emitDocUpdate(file);
  renderAll();

  requestAnimationFrame(() => {
    const nextUnit = pagesWorkspace.children[nextIdx];
    if (!nextUnit) return;
    nextUnit.scrollIntoView({ behavior: 'smooth', block: 'start' });
    const nextSheet = nextUnit.querySelector('.document-sheet');
    if (nextSheet) {
      nextSheet.focus();
      placeCaretAtStart(nextSheet);
    }
  });
}

function handleRealPageOverflow(file, pageIdx, sheet, isApa) {
  const caretWasAtBottom = isCaretAtEndOfElement(sheet);
  const hasExplicitEnterTarget = Boolean(sheet.querySelector('[data-caret-target="1"]'));
  const savedBlockIdx = getCaretBlockIndexInSheet(sheet);
  const savedBlockEl = savedBlockIdx >= 0 ? sheet.children[savedBlockIdx] : null;
  const savedOffsetInBlock = savedBlockEl ? getCaretOffsetWithinElement(savedBlockEl) : 0;

  let overflowContent = '';
  let enterTargetMovedToNextPage = false;

  if (isApa) {
    Array.from(sheet.childNodes).forEach((node) => {
      if (node.nodeType === 3 && node.textContent.trim()) {
        const p = document.createElement('p');
        p.className = 'apa-p';
        p.textContent = node.textContent;
        sheet.replaceChild(p, node);
      }
    });

    const poppedNodes = [];
    while (sheet.scrollHeight > sheet.clientHeight + 2 && sheet.lastElementChild) {
      if (sheet.children.length === 1) {
        const single = sheet.firstElementChild;
        const words = single.textContent.split(/\s+/);
        const excess = [];
        while (sheet.scrollHeight > sheet.clientHeight + 2 && words.length > 1) {
          excess.unshift(words.pop());
          single.textContent = words.join(' ');
        }
        if (excess.length > 0) {
          const contP = document.createElement('p');
          contP.className = 'apa-p';
          contP.textContent = excess.join(' ');
          poppedNodes.unshift(contP);
        }
        break;
      } else {
        const lastEl = sheet.lastElementChild;
        if (lastEl.getAttribute('data-caret-target') === '1') {
          enterTargetMovedToNextPage = true;
        }
        sheet.removeChild(lastEl);
        poppedNodes.unshift(lastEl);
      }
    }

    if (
      poppedNodes.length > 0 &&
      poppedNodes[0].textContent.trim().length > 0 &&
      sheet.children.length > 0 &&
      poppedNodes[0].getAttribute('data-caret-target') !== '1'
    ) {
      const candidate = poppedNodes[0];
      const tag = candidate.tagName.toLowerCase();
      if (tag === 'p' || tag === 'div') {
        const words = candidate.textContent.split(/\s+/);
        const fitWords = [];
        const testP = document.createElement('p');
        testP.className = candidate.className || 'apa-p';
        sheet.appendChild(testP);

        while (words.length > 0) {
          fitWords.push(words.shift());
          testP.textContent = fitWords.join(' ');
          if (sheet.scrollHeight > sheet.clientHeight + 2) {
            words.unshift(fitWords.pop());
            testP.textContent = fitWords.join(' ');
            break;
          }
        }

        if (fitWords.length === 0) {
          sheet.removeChild(testP);
        } else if (words.length > 0) {
          candidate.textContent = words.join(' ');
        } else {
          poppedNodes.shift();
        }
      }
    }

    const serializeWithMarker = (containerChildren) =>
      Array.from(containerChildren)
        .map((n) => {
          const c = n.cloneNode(true);
          c.removeAttribute('data-locked-by');
          c.removeAttribute('contenteditable');
          return c.outerHTML;
        })
        .join('');

    const currentHtml = serializeWithMarker(sheet.children) || '<p class="apa-p"><br></p>';
    file.pages[pageIdx] = currentHtml;
    overflowContent = serializeWithMarker(poppedNodes) || '<p class="apa-p"><br></p>';
  } else {
    const words = sheet.textContent.split(/(\s+)/);
    const excess = [];
    while (sheet.scrollHeight > sheet.clientHeight + 2 && words.length > 1) {
      excess.unshift(words.pop());
      sheet.textContent = words.join('');
    }
    file.pages[pageIdx] = sheet.textContent;
    overflowContent = excess.join('').replace(/^\n+/, '') || '';
  }

  const targetPageIdx = pageIdx + 1;
  if (targetPageIdx >= file.pages.length) {
    file.pages.push(overflowContent);
  } else {
    const existingNext = file.pages[targetPageIdx];
    const isNextEmpty =
      !existingNext || existingNext === '<p class="apa-p"><br></p>' || existingNext.trim() === '';
    file.pages[targetPageIdx] = isNextEmpty ? overflowContent : overflowContent + existingNext;
  }

  const shouldJumpToNextPage = hasExplicitEnterTarget
    ? enterTargetMovedToNextPage
    : caretWasAtBottom;

  state.hasUnsavedChanges = true;
  if (shouldJumpToNextPage) {
    updatePageIndicator(targetPageIdx + 1);
  } else {
    updatePageIndicator(pageIdx + 1);
  }

  const cleanPage0 = file.pages[pageIdx].replace(/\sdata-caret-target="1"/g, '');
  const cleanPage1 = file.pages[targetPageIdx].replace(/\sdata-caret-target="1"/g, '');
  const rawPage0WithMarker = file.pages[pageIdx];
  const rawPage1WithMarker = file.pages[targetPageIdx];

  file.pages[pageIdx] = cleanPage0;
  file.pages[targetPageIdx] = cleanPage1;
  emitDocUpdate(file);

  file.pages[pageIdx] = rawPage0WithMarker;
  file.pages[targetPageIdx] = rawPage1WithMarker;
  renderAll();

  file.pages[pageIdx] = cleanPage0;
  file.pages[targetPageIdx] = cleanPage1;

  requestAnimationFrame(() => {
    const markedEl = pagesWorkspace.querySelector('[data-caret-target="1"]');
    if (markedEl) {
      const parentSheet = markedEl.closest('.document-sheet');
      const parentUnit = markedEl.closest('.page-unit');
      markedEl.removeAttribute('data-caret-target');
      if (parentSheet) {
        parentSheet.focus();
        placeCaretAtStart(markedEl);
      }
      if (shouldJumpToNextPage && parentUnit) {
        parentUnit.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
      return;
    }

    if (shouldJumpToNextPage) {
      const targetUnit = pagesWorkspace.children[targetPageIdx];
      if (!targetUnit) return;
      targetUnit.scrollIntoView({ behavior: 'smooth', block: 'start' });
      const nextSheet = targetUnit.querySelector('.document-sheet');
      if (nextSheet) {
        nextSheet.focus();
        placeCaretAtEnd(nextSheet);
      }
    } else {
      const currentUnit = pagesWorkspace.children[pageIdx];
      const currSheet = currentUnit?.querySelector('.document-sheet');
      if (currSheet) {
        currSheet.focus();
        if (isApa && savedBlockIdx >= 0 && currSheet.children[savedBlockIdx]) {
          setCaretOffsetWithinElement(currSheet.children[savedBlockIdx], savedOffsetInBlock);
        } else {
          placeCaretAtEnd(currSheet);
        }
      }
    }
  });
}

function placeCaretAtEnd(el) {
  const range = document.createRange();
  range.selectNodeContents(el);
  range.collapse(false);
  const sel = window.getSelection();
  sel.removeAllRanges();
  sel.addRange(range);
}

function placeCaretAtStart(el) {
  const range = document.createRange();
  range.selectNodeContents(el);
  range.collapse(true);
  const sel = window.getSelection();
  sel.removeAllRanges();
  sel.addRange(range);
}

// --- MINIATURAS DE PÁGINAS A LA IZQUIERDA (CON BORRADO POR SUPR) ---
function deletePageFromSidebar(file, idx) {
  if (isReadOnlyForMe()) return;

  if (file.ext === 'xlsx') {
    if (file.sheets.length <= 1) {
      alert('El libro debe conservar al menos 1 hoja.');
      return;
    }
    socket.emit('page-delete', { code: state.roomCode, fileId: file.id, pageIndex: idx });
    return;
  }

  if (file.pages.length <= 1) {
    file.pages[0] = file.ext === 'docx' ? '<p class="apa-p"><br></p>' : '';
    state.hasUnsavedChanges = true;
    emitDocUpdate(file);
    renderAll();
    return;
  }

  const nextFocusIdx = Math.min(idx, file.pages.length - 2);
  state.selectedThumbIndex = nextFocusIdx;
  updatePageIndicator(nextFocusIdx + 1);
  socket.emit('page-delete', { code: state.roomCode, fileId: file.id, pageIndex: idx });

  requestAnimationFrame(() => {
    const cards = document.querySelectorAll('#previewScrollArea .thumb-card');
    if (cards[nextFocusIdx]) cards[nextFocusIdx].focus();
  });
}

function renderPreviews(file) {
  const container = document.getElementById('previewScrollArea');
  container.innerHTML = '';

  if (file.ext === 'xlsx') {
    file.sheets.forEach((sh, idx) => {
      const card = document.createElement('div');
      card.className = `thumb-card ${idx === state.activeSheetIndex ? 'active' : ''}`;
      card.tabIndex = 0;
      card.innerHTML = `
        <div class="thumb-card-text"><strong>${escapeHtml(sh.name)}</strong>\n${
        sh.orientation === 'landscape' ? 'Horizontal' : 'Vertical'
      } · ${sh.rows.length}×${sh.rows[0].length}</div>
        ${
          file.sheets.length > 1 && !isReadOnlyForMe()
            ? '<button type="button" class="thumb-delete-btn" title="Eliminar hoja (Supr)">✕</button>'
            : ''
        }
        <span class="thumb-number">${idx + 1}</span>
      `;

      const delBtn = card.querySelector('.thumb-delete-btn');
      if (delBtn) {
        delBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          deletePageFromSidebar(file, idx);
        });
      }

      card.addEventListener('keydown', (e) => {
        if (e.key === 'Delete') {
          e.preventDefault();
          deletePageFromSidebar(file, idx);
        }
      });

      card.addEventListener('click', () => {
        state.activeSheetIndex = idx;
        state.selectedThumbIndex = idx;
        state.selStart = { r: 0, c: 0 };
        state.selEnd = { r: 0, c: 0 };
        updatePageIndicator(idx + 1);
        renderAll();
        card.focus();
      });
      container.appendChild(card);
    });
  } else {
    file.pages.forEach((content, idx) => {
      const card = document.createElement('div');
      card.className = `thumb-card ${idx + 1 === state.currentPage ? 'active' : ''}`;
      card.tabIndex = 0;
      const plainPreview = file.ext === 'docx' ? stripHtmlTags(content) : content;

      card.innerHTML = `
        <div class="thumb-card-text">${escapeHtml(plainPreview.slice(0, 260) || '(Hoja vacía)')}</div>
        ${
          !isReadOnlyForMe()
            ? '<button type="button" class="thumb-delete-btn" title="Eliminar hoja (Supr)">✕</button>'
            : ''
        }
        <span class="thumb-number">${idx + 1}</span>
      `;

      const delBtn = card.querySelector('.thumb-delete-btn');
      if (delBtn) {
        delBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          deletePageFromSidebar(file, idx);
        });
      }

      card.addEventListener('keydown', (e) => {
        if (e.key === 'Delete') {
          e.preventDefault();
          deletePageFromSidebar(file, idx);
        }
      });

      card.addEventListener('click', () => {
        state.selectedThumbIndex = idx;
        updatePageIndicator(idx + 1);
        renderPreviews(file);
        const cards = container.querySelectorAll('.thumb-card');
        if (cards[idx]) cards[idx].focus();
        const targetUnit = pagesWorkspace.children[idx];
        if (targetUnit) targetUnit.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
      container.appendChild(card);
    });
  }
}

function updatePageIndicator(num) {
  const changed = state.currentPage !== num;
  state.currentPage = num;
  document.getElementById('currentPageNum').textContent = num;
  if (changed && state.roomCode) {
    broadcastMyLocation();
  }
}

centerViewport.addEventListener('scroll', () => {
  const file = getActiveFile();
  if (!file || (file.ext !== 'txt' && file.ext !== 'docx')) return;

  const units = Array.from(pagesWorkspace.children);
  const viewportCenter =
    centerViewport.getBoundingClientRect().top + centerViewport.clientHeight / 3;

  units.forEach((unit, idx) => {
    const rect = unit.getBoundingClientRect();
    if (rect.top <= viewportCenter && rect.bottom >= viewportCenter) {
      if (state.currentPage !== idx + 1) {
        updatePageIndicator(idx + 1);
        renderPreviews(file);
      }
    }
  });
});

// =========================================================
// 9. HERRAMIENTAS APA PARA .DOCX, .TXT Y CÓDIGO
// =========================================================
function syncFocusedDocxSheet() {
  if (isReadOnlyForMe()) return;
  const file = getActiveFile();
  if (!file || file.ext !== 'docx') return;
  const units = Array.from(pagesWorkspace.children);
  units.forEach((unit, idx) => {
    const sheet = unit.querySelector('.document-sheet');
    if (sheet) file.pages[idx] = getCleanSheetHtml(sheet);
  });
  state.hasUnsavedChanges = true;
  emitDocUpdate(file);
  renderPreviews(file);
}

document.getElementById('btnDocxBold').addEventListener('click', () => {
  if (isReadOnlyForMe()) return;
  document.execCommand('bold', false, null);
  syncFocusedDocxSheet();
});

function applyDocxFontSize(newPt) {
  if (isReadOnlyForMe()) return;
  state.docxFontSize = Math.min(32, Math.max(9, newPt));
  document.getElementById('docxFontSizeLabel').textContent = `${state.docxFontSize} pt`;

  const sel = window.getSelection();
  if (sel && sel.rangeCount > 0 && !sel.isCollapsed) {
    const range = sel.getRangeAt(0);
    const span = document.createElement('span');
    span.style.fontSize = `${state.docxFontSize}pt`;
    span.appendChild(range.extractContents());
    range.insertNode(span);
    syncFocusedDocxSheet();
  }
}

document
  .getElementById('btnDocxFontUp')
  .addEventListener('click', () => applyDocxFontSize(state.docxFontSize + 2));
document
  .getElementById('btnDocxFontDown')
  .addEventListener('click', () => applyDocxFontSize(state.docxFontSize - 2));

document.querySelectorAll('[data-apa-style]').forEach((btn) => {
  btn.addEventListener('click', () => {
    if (isReadOnlyForMe()) return;
    const tag = btn.dataset.apaStyle;
    document.execCommand('formatBlock', false, tag.toUpperCase());

    const sel = window.getSelection();
    if (sel && sel.anchorNode) {
      const el = sel.anchorNode.nodeType === 3 ? sel.anchorNode.parentElement : sel.anchorNode;
      const block = el.closest('p, h1, h2, h3, div.document-sheet');
      if (block && !block.classList.contains('document-sheet')) {
        block.className = `apa-${tag}`;
      }
    }
    syncFocusedDocxSheet();
  });
});

document.getElementById('btnInsertTOC').addEventListener('click', () => {
  if (isReadOnlyForMe()) return;
  const file = getActiveFile();
  if (!file || file.ext !== 'docx') return;

  const headings = [];
  file.pages.forEach((htmlStr, pageIdx) => {
    const temp = document.createElement('div');
    temp.innerHTML = htmlStr;
    temp.querySelectorAll('h1, h2, h3, .apa-h1, .apa-h2, .apa-h3').forEach((h) => {
      const text = h.textContent.trim();
      if (!text) return;
      const tag = h.tagName.toLowerCase();
      const level =
        tag === 'h1' || h.classList.contains('apa-h1')
          ? 1
          : tag === 'h2' || h.classList.contains('apa-h2')
          ? 2
          : 3;
      headings.push({ text, level, page: pageIdx + 1 });
    });
  });

  if (headings.length === 0) {
    alert(
      'Primero agrega al menos un subtítulo (H1, H2 o H3) en el documento para generar la Tabla de Contenido.'
    );
    return;
  }

  let tocHtml = `<div class="apa-toc-box" contenteditable="false"><div class="apa-toc-title">Tabla de Contenido</div>`;
  headings.forEach((item) => {
    tocHtml += `<div class="apa-toc-row lvl-${item.level}"><span>${escapeHtml(
      item.text
    )}</span><span>${item.page}</span></div>`;
  });
  tocHtml += `</div><p class="apa-p"><br></p>`;

  const page1Container = document.createElement('div');
  page1Container.innerHTML = file.pages[0] || '';
  const existingToc = page1Container.querySelector('.apa-toc-box');
  if (existingToc) {
    existingToc.outerHTML = tocHtml;
    file.pages[0] = page1Container.innerHTML;
  } else {
    file.pages[0] = tocHtml + file.pages[0];
  }

  state.hasUnsavedChanges = true;
  emitDocUpdate(file);
  renderAll();
});

document.getElementById('btnDocxPageBreak').addEventListener('click', () => {
  const file = getActiveFile();
  if (!file || file.ext !== 'docx') return;
  const pageIdx = Math.max(0, state.currentPage - 1);
  const unit = pagesWorkspace.children[pageIdx];
  const sheet = unit?.querySelector('.document-sheet');
  if (sheet) {
    insertManualPageBreak(file, pageIdx, sheet);
  }
});

document.getElementById('btnDocxNewPage').addEventListener('click', () => {
  if (isReadOnlyForMe()) return;
  const file = getActiveFile();
  if (file) socket.emit('page-add', { code: state.roomCode, fileId: file.id });
});

// Controles barra .txt
document.getElementById('btnTxtFontUp').addEventListener('click', () => {
  state.txtFontSize = Math.min(28, state.txtFontSize + 2);
  document.getElementById('txtFontSizeLabel').textContent = `${state.txtFontSize} px`;
  renderAll();
});
document.getElementById('btnTxtFontDown').addEventListener('click', () => {
  state.txtFontSize = Math.max(10, state.txtFontSize - 2);
  document.getElementById('txtFontSizeLabel').textContent = `${state.txtFontSize} px`;
  renderAll();
});
document.getElementById('btnTxtNewPage').addEventListener('click', () => {
  if (isReadOnlyForMe()) return;
  const file = getActiveFile();
  if (file) socket.emit('page-add', { code: state.roomCode, fileId: file.id });
});

// Controles barra .py / .html
document.getElementById('btnCodeFontUp').addEventListener('click', () => {
  state.codeFontSize = Math.min(28, state.codeFontSize + 2);
  document.getElementById('codeFontSizeLabel').textContent = `${state.codeFontSize} px`;
  renderAll();
});
document.getElementById('btnCodeFontDown').addEventListener('click', () => {
  state.codeFontSize = Math.max(11, state.codeFontSize - 2);
  document.getElementById('codeFontSizeLabel').textContent = `${state.codeFontSize} px`;
  renderAll();
});
document.getElementById('btnCodeIndent').addEventListener('click', () => {
  if (isReadOnlyForMe()) return;
  const start = codeTextarea.selectionStart;
  const end = codeTextarea.selectionEnd;
  codeTextarea.value =
    codeTextarea.value.substring(0, start) + '    ' + codeTextarea.value.substring(end);
  codeTextarea.selectionStart = codeTextarea.selectionEnd = start + 4;
  codeTextarea.dispatchEvent(new Event('input'));
  codeTextarea.focus();
});

// --- DIAGNÓSTICO DE ERRORES POR LÍNEA Y EJECUCIÓN NATIVA DE PYTHON ---
function translatePythonErrorToSpanish(rawMsg, lineText = '') {
  const msg = String(rawMsg || '');
  if (msg.includes("expected ':'")) {
    return "Falta dos puntos ':' al final de la estructura (if, for, while, def, class, else).";
  }
  if (msg.includes('unexpected indent')) {
    return 'Error de indentación: hay espacios o tabulaciones de más al inicio de la línea.';
  }
  if (msg.includes('expected an indented block')) {
    return 'Se esperaba un bloque indentado (4 espacios) debajo de la línea anterior.';
  }
  if (msg.includes('unindent does not match')) {
    return 'La indentación no coincide con ningún nivel anterior.';
  }
  if (msg.includes('was never closed')) {
    return 'Paréntesis "(", corchete "[" o llave "{" abierto sin cerrar.';
  }
  if (msg.includes('unterminated string literal')) {
    return 'Cadena de texto sin cerrar (falta comilla \' o ").';
  }
  if (msg.includes('invalid syntax')) {
    if (lineText.trim().endsWith(';')) {
      return 'Sintaxis inválida cerca de ";" (en Python no se usa ";" al final de bloques).';
    }
    return 'Error de sintaxis: revisa operadores, paréntesis, comas o dos puntos ":".';
  }
  return msg;
}

function setCodeLineError(errorInfo) {
  state.codeErrorInfo = errorInfo;
  updateLineNumbers();

  if (!errorInfo) {
    codeErrorBanner.className = 'code-error-banner ok';
    codeErrorIcon.textContent = '✅';
    codeErrorText.textContent = 'Sin errores de sintaxis detectados.';
    btnJumpToErrorLine.classList.add('hidden');
    return;
  }

  codeErrorBanner.className = 'code-error-banner error';
  codeErrorIcon.textContent = '❌';
  const colPart = errorInfo.col ? `, Columna ${errorInfo.col}` : '';
  codeErrorText.textContent = `Línea ${errorInfo.line}${colPart}: ${errorInfo.message}`;
  btnJumpToErrorLine.classList.remove('hidden');
}

function jumpToCodeLine(lineNum) {
  const lines = codeTextarea.value.split('\n');
  const targetIdx = Math.max(0, Math.min(lines.length - 1, lineNum - 1));
  const charOffset =
    lines.slice(0, targetIdx).join('\n').length + (targetIdx > 0 ? 1 : 0);

  codeTextarea.focus();
  codeTextarea.selectionStart = charOffset;
  codeTextarea.selectionEnd = charOffset + lines[targetIdx].length;

  const lineHeightPx = state.codeFontSize * 1.5;
  codeTextarea.scrollTop = Math.max(0, targetIdx * lineHeightPx - 80);
  lineNumbers.scrollTop = codeTextarea.scrollTop;
  codeLineHighlightOverlay.scrollTop = codeTextarea.scrollTop;
}

btnJumpToErrorLine.addEventListener('click', () => {
  if (state.codeErrorInfo?.line) {
    jumpToCodeLine(state.codeErrorInfo.line);
  }
});

lineNumbers.addEventListener('click', (e) => {
  const row = e.target.closest('.ln-row.ln-error');
  if (row && row.dataset.line) {
    jumpToCodeLine(parseInt(row.dataset.line, 10));
  }
});

function scheduleCodeLint() {
  clearTimeout(state.lintTimer);
  state.lintTimer = setTimeout(() => {
    const file = getActiveFile();
    if (!file) return;

    if (file.ext === 'py' && state.roomCode) {
      socket.emit('py-lint', {
        code: state.roomCode,
        fileId: file.id,
        pyCode: codeTextarea.value
      });
    } else if (file.ext === 'html') {
      const parser = new DOMParser();
      const doc = parser.parseFromString(codeTextarea.value, 'text/html');
      const scripts = Array.from(doc.querySelectorAll('script'));
      for (const sc of scripts) {
        if (!sc.src && sc.textContent.trim()) {
          try {
            new Function(sc.textContent);
          } catch (err) {
            const scriptStartLine =
              codeTextarea.value.slice(0, codeTextarea.value.indexOf(sc.textContent)).split('\n')
                .length;
            setCodeLineError({
              line: scriptStartLine,
              col: null,
              message: `Error de sintaxis JS dentro de <script>: ${err.message}`
            });
            return;
          }
        }
      }
      setCodeLineError(null);
    }
  }, 400);
}

socket.on('py-lint-result', (res) => {
  const file = getActiveFile();
  if (!file || file.id !== res.fileId || file.ext !== 'py') return;

  if (res.ok) {
    setCodeLineError(null);
  } else {
    setCodeLineError({
      line: res.line,
      col: res.col,
      message: translatePythonErrorToSpanish(res.msg, res.text)
    });
  }
});

function appendPyConsole(text, cssClass = '') {
  if (pythonConsoleOutput.dataset.placeholder === '1') {
    pythonConsoleOutput.textContent = '';
    delete pythonConsoleOutput.dataset.placeholder;
  }
  const span = document.createElement('span');
  if (cssClass) span.className = cssClass;
  span.textContent = text;
  pythonConsoleOutput.appendChild(span);
  pythonConsoleOutput.scrollTop = pythonConsoleOutput.scrollHeight;
}

function setPythonRunningState(running, statusText = 'Listo', pillMode = '') {
  state.isPythonRunning = running;
  pyConsoleStatus.textContent = statusText;
  pyConsoleStatus.className = `py-status-pill ${pillMode}`.trim();

  const file = getActiveFile();
  const isPy = file && file.ext === 'py';
  document.getElementById('btnStopPython').classList.toggle('hidden', !isPy || !running);
  document.getElementById('btnStopPythonCenter').classList.toggle('hidden', !isPy || !running);
}

function executeCurrentPython() {
  const file = getActiveFile();
  if (!file || file.ext !== 'py' || !state.roomCode) return;

  setCodeLineError(null);
  pythonConsolePanel.classList.remove('hidden');
  pythonConsoleOutput.innerHTML = '';
  delete pythonConsoleOutput.dataset.placeholder;
  setPythonRunningState(true, 'Iniciando...', 'running');

  socket.emit('py-run', {
    code: state.roomCode,
    pyCode: codeTextarea.value
  });
}

function stopCurrentPython() {
  socket.emit('py-stop');
}

function submitPythonStdin() {
  const val = pyStdinInput.value;
  pyStdinInput.value = '';
  appendPyConsole(val + '\n', 'py-out-stdin');
  socket.emit('py-stdin', { input: val });
}

document.getElementById('btnRunPython').addEventListener('click', executeCurrentPython);
document.getElementById('btnRunPythonCenter').addEventListener('click', executeCurrentPython);
document.getElementById('btnStopPython').addEventListener('click', stopCurrentPython);
document.getElementById('btnStopPythonCenter').addEventListener('click', stopCurrentPython);

document.getElementById('btnClearPyConsole').addEventListener('click', () => {
  pythonConsoleOutput.textContent = '';
});

document.getElementById('btnSendPyStdin').addEventListener('click', submitPythonStdin);
pyStdinInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    submitPythonStdin();
  }
});

socket.on('py-output', ({ stream, text }) => {
  const cls =
    stream === 'stderr' ? 'py-out-stderr' : stream === 'system' ? 'py-out-system' : '';
  appendPyConsole(text, cls);

  if (stream === 'stderr') {
    const match = text.match(/File "<CollabLAN>", line (\d+)/);
    if (match) {
      const errLine = parseInt(match[1], 10);
      const lines = text.trim().split('\n');
      const lastErrLine = lines[lines.length - 1] || 'Error en tiempo de ejecución';
      setCodeLineError({
        line: errLine,
        col: null,
        message: `Error al ejecutar: ${lastErrLine}`
      });
    }
  }
});

socket.on('py-status', ({ status, text }) => {
  if (status === 'running') {
    setPythonRunningState(true, text || 'Ejecutando...', 'running');
    pyStdinInput.focus();
  } else if (status === 'finished') {
    setPythonRunningState(false, text || 'Finalizado', 'finished');
  } else if (status === 'error') {
    setPythonRunningState(false, text || 'Error', 'error');
  } else {
    setPythonRunningState(false, text || 'Detenido', '');
  }
});

document.getElementById('btnOpenHtmlLocalhostCenter').addEventListener('click', () => {
  document.getElementById('btnOpenHtmlLocalhost').click();
});

// =========================================================
// 10. EDITOR DE CÓDIGO (PY / HTML) CON BLOQUEO POR LÍNEA
// =========================================================
function getTextareaCurrentLineIndex(ta) {
  return ta.value.slice(0, ta.selectionStart).split('\n').length - 1;
}

function trackCodeLineLock() {
  const file = getActiveFile();
  if (!file || (file.ext !== 'py' && file.ext !== 'html') || isReadOnlyForMe()) return;
  const lineIdx = getTextareaCurrentLineIndex(codeTextarea);
  state.activeCodeLine = lineIdx;
  acquireLock(file.id, `code:${lineIdx}`, `Línea ${lineIdx + 1}`);
}

codeTextarea.addEventListener('click', trackCodeLineLock);
codeTextarea.addEventListener('keyup', trackCodeLineLock);

codeTextarea.addEventListener('scroll', () => {
  lineNumbers.scrollTop = codeTextarea.scrollTop;
  codeLineHighlightOverlay.scrollTop = codeTextarea.scrollTop;
});

codeTextarea.addEventListener('blur', () => {
  state.activeCodeLine = null;
  releaseLock();
});

codeTextarea.addEventListener('input', () => {
  if (isReadOnlyForMe()) return;
  const file = getActiveFile();
  if (!file) return;

  const lineIdx = getTextareaCurrentLineIndex(codeTextarea);
  const remoteLock = getRemoteLock(file.id, `code:${lineIdx}`);
  if (remoteLock) {
    codeTextarea.value = file.pages[0] || '';
    updateLineNumbers();
    return;
  }

  trackCodeLineLock();
  file.pages[0] = codeTextarea.value;
  state.hasUnsavedChanges = true;
  updateLineNumbers();
  scheduleCodeLint();
  emitDocUpdate(file);
  renderPreviews(file);
});

codeTextarea.addEventListener('keydown', (e) => {
  if (isReadOnlyForMe()) {
    e.preventDefault();
    return;
  }
  const file = getActiveFile();
  if (file) {
    const lineIdx = getTextareaCurrentLineIndex(codeTextarea);
    if (getRemoteLock(file.id, `code:${lineIdx}`)) {
      e.preventDefault();
      return;
    }
  }

  if (e.key === 'Tab') {
    e.preventDefault();
    const start = codeTextarea.selectionStart;
    const end = codeTextarea.selectionEnd;
    codeTextarea.value =
      codeTextarea.value.substring(0, start) + '    ' + codeTextarea.value.substring(end);
    codeTextarea.selectionStart = codeTextarea.selectionEnd = start + 4;
    codeTextarea.dispatchEvent(new Event('input'));
  }
});

function updateLineNumbers() {
  const totalLines = codeTextarea.value.split('\n').length;
  const errLine = state.codeErrorInfo ? state.codeErrorInfo.line : -1;

  lineNumbers.style.fontSize = `${state.codeFontSize}px`;
  codeLineHighlightOverlay.style.fontSize = `${state.codeFontSize}px`;

  let lnHtml = '';
  let hlHtml = '';
  for (let i = 1; i <= totalLines; i++) {
    const isErr = i === errLine;
    lnHtml += `<div class="ln-row ${isErr ? 'ln-error' : ''}" data-line="${i}">${i}</div>`;
    hlHtml += `<div class="hl-line-row ${isErr ? 'has-error' : ''}"></div>`;
  }
  lineNumbers.innerHTML = lnHtml;
  codeLineHighlightOverlay.innerHTML = hlHtml;

  lineNumbers.scrollTop = codeTextarea.scrollTop;
  codeLineHighlightOverlay.scrollTop = codeTextarea.scrollTop;
}

// =========================================================
// 11. HOJA DE CÁLCULO (.XLSX): FILAS, COLUMNAS, ESCRITURA DIRECTA SIN DOBLE CLIC
// =========================================================
function createEmptyCellObj() {
  return {
    v: '',
    bold: false,
    underline: false,
    size: 11,
    borders: { t: false, b: false, l: false, r: false }
  };
}

function normalizeCell(cell) {
  if (cell && typeof cell === 'object' && 'v' in cell) {
    return {
      v: String(cell.v ?? ''),
      bold: Boolean(cell.bold),
      underline: Boolean(cell.underline),
      size: Number(cell.size) || 11,
      borders: {
        t: Boolean(cell.borders?.t),
        b: Boolean(cell.borders?.b),
        l: Boolean(cell.borders?.l),
        r: Boolean(cell.borders?.r)
      }
    };
  }
  return {
    v: String(cell ?? ''),
    bold: false,
    underline: false,
    size: 11,
    borders: { t: false, b: false, l: false, r: false }
  };
}

function getNormalizedSelection() {
  return {
    rMin: Math.min(state.selStart.r, state.selEnd.r),
    rMax: Math.max(state.selStart.r, state.selEnd.r),
    cMin: Math.min(state.selStart.c, state.selEnd.c),
    cMax: Math.max(state.selStart.c, state.selEnd.c)
  };
}

function colIndexToLetter(idx) {
  let temp = idx;
  let letters = '';
  while (temp >= 0) {
    letters = String.fromCharCode((temp % 26) + 65) + letters;
    temp = Math.floor(temp / 26) - 1;
  }
  return letters;
}

function letterToColIndex(letters) {
  const clean = letters.toUpperCase();
  let sum = 0;
  for (let i = 0; i < clean.length; i++) {
    sum = sum * 26 + (clean.charCodeAt(i) - 64);
  }
  return sum - 1;
}

function evaluateCellDisplay(rawVal, rows, visited = new Set()) {
  const str = String(rawVal ?? '').trim();
  if (!str.startsWith('=')) return String(rawVal ?? '');

  const expr = str.slice(1).trim();
  try {
    const result = evalFormulaExpression(expr, rows, visited);
    return typeof result === 'number' && !Number.isInteger(result)
      ? Number(result.toFixed(4))
      : result;
  } catch (_e) {
    return '#ERROR';
  }
}

function getCellNumericValue(r, c, rows, visited) {
  const key = `${r},${c}`;
  if (visited.has(key)) return 0;
  if (!rows[r] || !rows[r][c]) return 0;

  const nextVisited = new Set(visited);
  nextVisited.add(key);

  const cellObj = normalizeCell(rows[r][c]);
  const evaluated = evaluateCellDisplay(cellObj.v, rows, nextVisited);
  const num = parseFloat(evaluated);
  return isNaN(num) ? 0 : num;
}

function expandRangeValues(startRef, endRef, rows, visited) {
  const m1 = startRef.replace(/\$/g, '').match(/^([A-Z]+)(\d+)$/i);
  const m2 = endRef.replace(/\$/g, '').match(/^([A-Z]+)(\d+)$/i);
  if (!m1 || !m2) return [];

  const c1 = letterToColIndex(m1[1]);
  const r1 = parseInt(m1[2], 10) - 1;
  const c2 = letterToColIndex(m2[1]);
  const r2 = parseInt(m2[2], 10) - 1;

  const vals = [];
  for (let r = Math.min(r1, r2); r <= Math.max(r1, r2); r++) {
    for (let c = Math.min(c1, c2); c <= Math.max(c1, c2); c++) {
      const cellObj = rows[r]?.[c] ? normalizeCell(rows[r][c]) : null;
      if (cellObj && cellObj.v !== '') {
        vals.push(getCellNumericValue(r, c, rows, visited));
      }
    }
  }
  return vals;
}

function evalFormulaExpression(expr, rows, visited) {
  const ifMatch = expr.match(/^(?:SI|IF)\s*\((.+)\)$/i);
  if (ifMatch) {
    const sep = ifMatch[1].includes(';') ? ';' : ',';
    const parts = ifMatch[1].split(sep).map((s) => s.trim());
    if (parts.length === 3) {
      const condMatch = parts[0].match(/^(.+?)(>=|<=|<>|!=|=|>|<)(.+)$/);
      if (condMatch) {
        const left = evalFormulaExpression(condMatch[1], rows, visited);
        const op = condMatch[2];
        const right = evalFormulaExpression(condMatch[3], rows, visited);
        let ok = false;
        if (op === '>') ok = left > right;
        else if (op === '<') ok = left < right;
        else if (op === '>=') ok = left >= right;
        else if (op === '<=') ok = left <= right;
        else if (op === '=' || op === '==') ok = left == right;
        else if (op === '<>' || op === '!=') ok = left != right;

        const chosen = ok ? parts[1] : parts[2];
        if (/^".*"$/.test(chosen)) return chosen.slice(1, -1);
        return evalFormulaExpression(chosen, rows, visited);
      }
    }
  }

  let processed = expr.replace(
    /\b(SUMA|SUM|PROMEDIO|AVERAGE|MAX|MIN|CONTAR|COUNT)\s*\(([^()]+)\)/gi,
    (_full, fnName, argsStr) => {
      const fn = fnName.toUpperCase();
      const tokens = argsStr.split(/[;,]/).map((t) => t.trim());
      let nums = [];

      tokens.forEach((tok) => {
        if (tok.includes(':')) {
          const [a, b] = tok.split(':');
          nums = nums.concat(expandRangeValues(a.trim(), b.trim(), rows, visited));
        } else if (/^\$?[A-Z]+\$?\d+$/i.test(tok)) {
          const m = tok.replace(/\$/g, '').match(/^([A-Z]+)(\d+)$/i);
          nums.push(
            getCellNumericValue(parseInt(m[2], 10) - 1, letterToColIndex(m[1]), rows, visited)
          );
        } else if (!isNaN(parseFloat(tok))) {
          nums.push(parseFloat(tok));
        }
      });

      if (nums.length === 0) return '0';
      if (fn === 'SUMA' || fn === 'SUM') return String(nums.reduce((a, b) => a + b, 0));
      if (fn === 'PROMEDIO' || fn === 'AVERAGE')
        return String(nums.reduce((a, b) => a + b, 0) / nums.length);
      if (fn === 'MAX') return String(Math.max(...nums));
      if (fn === 'MIN') return String(Math.min(...nums));
      if (fn === 'CONTAR' || fn === 'COUNT') return String(nums.length);
      return '0';
    }
  );

  processed = processed.replace(/\$?([A-Z]+)\$?(\d+)/gi, (_m, colStr, rowStr) => {
    const r = parseInt(rowStr, 10) - 1;
    const c = letterToColIndex(colStr);
    return String(getCellNumericValue(r, c, rows, visited));
  });

  if (/^[0-9+\-*/().\s]+$/.test(processed)) {
    return Function(`"use strict"; return (${processed});`)();
  }
  return processed;
}

function getCaretOffsetInCell(el) {
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0) return 0;
  const range = sel.getRangeAt(0);
  const preRange = range.cloneRange();
  preRange.selectNodeContents(el);
  preRange.setEnd(range.endContainer, range.endOffset);
  return preRange.toString().replace(/\u200B/g, '').length;
}

function insertNewlineInCell(td) {
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0) return;
  const range = sel.getRangeAt(0);
  range.deleteContents();

  const nlNode = document.createTextNode('\n');
  range.insertNode(nlNode);

  const afterRange = document.createRange();
  afterRange.setStartAfter(nlNode);
  afterRange.collapse(true);
  if (!nlNode.nextSibling) {
    const zwsp = document.createTextNode('\u200B');
    afterRange.insertNode(zwsp);
    afterRange.setStartAfter(zwsp);
    afterRange.collapse(true);
  }

  sel.removeAllRanges();
  sel.addRange(afterRange);
}

function moveXlsxCellFocus(file, nextR, nextC, extendSelection = false) {
  const sheet = file.sheets[state.activeSheetIndex];
  const maxR = sheet.rows.length - 1;
  const maxC = sheet.rows[0].length - 1;
  const clampedR = Math.max(0, Math.min(maxR, nextR));
  const clampedC = Math.max(0, Math.min(maxC, nextC));

  if (extendSelection) {
    state.selEnd = { r: clampedR, c: clampedC };
  } else {
    state.selStart = { r: clampedR, c: clampedC };
    state.selEnd = { r: clampedR, c: clampedC };
  }
  state.isEditingCellText = false;

  renderXlsxTable(file, false);

  requestAnimationFrame(() => {
    const targetTd = document.querySelector(
      `#xlsxTable td[data-r="${clampedR}"][data-c="${clampedC}"]`
    );
    if (targetTd && !getRemoteLock(file.id, `cell:${state.activeSheetIndex}:${clampedR}:${clampedC}`)) {
      targetTd.focus();
      placeCaretAtEnd(targetTd);
    }
  });
}

document.addEventListener('keydown', (e) => {
  const file = getActiveFile();
  if (!file || file.ext !== 'xlsx' || isReadOnlyForMe()) return;
  if (!langModal.classList.contains('hidden')) return;

  const activeTag = document.activeElement?.tagName;
  if (activeTag === 'INPUT' || activeTag === 'TEXTAREA') return;

  if (!state.editingCellPos && state.hoveredCell) {
    if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const { r, c } = state.hoveredCell;
      if (getRemoteLock(file.id, `cell:${state.activeSheetIndex}:${r}:${c}`)) return;

      const td = document.querySelector(`#xlsxTable td[data-r="${r}"][data-c="${c}"]`);
      if (td) {
        e.preventDefault();
        state.selStart = { r, c };
        state.selEnd = { r, c };
        state.isEditingCellText = true;
        td.focus();
        td.textContent = e.key;
        placeCaretAtEnd(td);
        const sheet = file.sheets[state.activeSheetIndex];
        sheet.rows[r][c].v = e.key;
        document.getElementById('xlsxFormulaInput').value = e.key;
        state.hasUnsavedChanges = true;
        emitDocUpdate(file);
      }
    }
  }
});

function applyXlsxLockOverlays(file) {
  if (!file || file.ext !== 'xlsx') return;
  const readOnly = isReadOnlyForMe();
  const sIdx = state.activeSheetIndex;
  document.querySelectorAll('#xlsxTable td[data-r][data-c]').forEach((td) => {
    const r = td.dataset.r;
    const c = td.dataset.c;
    const remoteLock = getRemoteLock(file.id, `cell:${sIdx}:${r}:${c}`);
    if (remoteLock) {
      td.classList.add('cell-remote-locked');
      td.setAttribute('data-locked-by', `🔒 ${remoteLock.userName}`);
      td.contentEditable = 'false';
    } else {
      td.classList.remove('cell-remote-locked');
      td.removeAttribute('data-locked-by');
      td.contentEditable = readOnly ? 'false' : 'true';
    }
  });
}

function renderXlsxTable(file, fromRemote = false) {
  const table = document.getElementById('xlsxTable');
  const sheet = file.sheets[state.activeSheetIndex] || file.sheets[0];

  sheet.rows = sheet.rows.map((row) => row.map((c) => normalizeCell(c)));

  const isLandscape = sheet.orientation === 'landscape';
  sheetWorkspace.classList.toggle('landscape', isLandscape);
  document.getElementById('xlsxOrientationText').textContent = isLandscape
    ? 'Horizontal'
    : 'Vertical';
  document.getElementById('sheetActiveTitle').textContent = `${sheet.name} (${sheet.rows.length} filas × ${sheet.rows[0].length} cols)`;

  const { rMin, rMax, cMin, cMax } = getNormalizedSelection();
  const activeCoord =
    rMin === rMax && cMin === cMax
      ? `${colIndexToLetter(cMin)}${rMin + 1}`
      : `${colIndexToLetter(cMin)}${rMin + 1}:${colIndexToLetter(cMax)}${rMax + 1}`;
  document.getElementById('xlsxActiveCellBadge').textContent = activeCoord;

  const activeCell = sheet.rows[state.selStart.r]?.[state.selStart.c] || createEmptyCellObj();
  if (document.activeElement !== document.getElementById('xlsxFormulaInput')) {
    document.getElementById('xlsxFormulaInput').value = activeCell.v;
  }
  document.getElementById('xlsxFontSizeLabel').textContent = `${activeCell.size} pt`;

  if (
    fromRemote &&
    table.querySelectorAll('tbody tr').length === sheet.rows.length &&
    table.querySelectorAll('thead th').length === sheet.rows[0].length + 1
  ) {
    const bodyRows = table.querySelectorAll('tbody tr');
    sheet.rows.forEach((row, rIdx) => {
      const tds = bodyRows[rIdx]?.querySelectorAll('td');
      if (!tds) return;
      row.forEach((cellObj, cIdx) => {
        const td = tds[cIdx];
        if (!td) return;
        const isMyEditingCell =
          state.editingCellPos &&
          state.editingCellPos.r === rIdx &&
          state.editingCellPos.c === cIdx &&
          document.activeElement === td;

        td.style.fontWeight = cellObj.bold ? 'bold' : 'normal';
        td.style.textDecoration = cellObj.underline ? 'underline' : 'none';
        td.style.fontSize = `${cellObj.size}pt`;
        td.style.borderTop = cellObj.borders.t ? '2px solid #1b4d30' : '';
        td.style.borderBottom = cellObj.borders.b ? '2px solid #1b4d30' : '';
        td.style.borderLeft = cellObj.borders.l ? '2px solid #1b4d30' : '';
        td.style.borderRight = cellObj.borders.r ? '2px solid #1b4d30' : '';

        if (!isMyEditingCell) {
          td.textContent = evaluateCellDisplay(cellObj.v, sheet.rows);
        }
      });
    });
    applyXlsxLockOverlays(file);
    return;
  }

  const readOnly = isReadOnlyForMe();
  table.innerHTML = '';

  const thead = document.createElement('thead');
  const headRow = document.createElement('tr');

  const cornerTh = document.createElement('th');
  cornerTh.textContent = '⊞';
  cornerTh.title = 'Seleccionar toda la hoja';
  cornerTh.addEventListener('click', () => {
    state.selStart = { r: 0, c: 0 };
    state.selEnd = { r: sheet.rows.length - 1, c: sheet.rows[0].length - 1 };
    updateSelectionHighlight(sheet);
  });
  headRow.appendChild(cornerTh);

  sheet.rows[0].forEach((_, c) => {
    const th = document.createElement('th');
    th.textContent = colIndexToLetter(c);
    th.title = `Seleccionar columna ${colIndexToLetter(c)}`;
    if (c >= cMin && c <= cMax) th.classList.add('header-highlight');
    th.addEventListener('click', () => {
      state.selStart = { r: 0, c };
      state.selEnd = { r: sheet.rows.length - 1, c };
      state.isEditingCellText = false;
      updateSelectionHighlight(sheet);
    });
    headRow.appendChild(th);
  });

  thead.appendChild(headRow);
  table.appendChild(thead);

  const tbody = document.createElement('tbody');
  sheet.rows.forEach((row, rIdx) => {
    const tr = document.createElement('tr');

    const rowHeader = document.createElement('th');
    rowHeader.textContent = rIdx + 1;
    rowHeader.title = `Seleccionar fila ${rIdx + 1}`;
    if (rIdx >= rMin && rIdx <= rMax) rowHeader.classList.add('header-highlight');
    rowHeader.addEventListener('click', () => {
      state.selStart = { r: rIdx, c: 0 };
      state.selEnd = { r: rIdx, c: sheet.rows[0].length - 1 };
      state.isEditingCellText = false;
      updateSelectionHighlight(sheet);
    });
    tr.appendChild(rowHeader);

    row.forEach((cellObj, cIdx) => {
      const td = document.createElement('td');
      const remoteLock = getRemoteLock(file.id, `cell:${state.activeSheetIndex}:${rIdx}:${cIdx}`);

      td.contentEditable = readOnly || remoteLock ? 'false' : 'true';
      td.dataset.r = rIdx;
      td.dataset.c = cIdx;

      if (remoteLock) {
        td.classList.add('cell-remote-locked');
        td.setAttribute('data-locked-by', `🔒 ${remoteLock.userName}`);
      }

      const isSelected = rIdx >= rMin && rIdx <= rMax && cIdx >= cMin && cIdx <= cMax;
      const isPrimary = rIdx === state.selStart.r && cIdx === state.selStart.c;
      if (isSelected) td.classList.add('cell-selected');
      if (isPrimary) td.classList.add('cell-active');

      td.style.fontWeight = cellObj.bold ? 'bold' : 'normal';
      td.style.textDecoration = cellObj.underline ? 'underline' : 'none';
      td.style.fontSize = `${cellObj.size}pt`;
      if (cellObj.borders.t) td.style.borderTop = '2px solid #1b4d30';
      if (cellObj.borders.b) td.style.borderBottom = '2px solid #1b4d30';
      if (cellObj.borders.l) td.style.borderLeft = '2px solid #1b4d30';
      if (cellObj.borders.r) td.style.borderRight = '2px solid #1b4d30';

      td.textContent = evaluateCellDisplay(cellObj.v, sheet.rows);

      td.addEventListener('mousedown', (e) => {
        if (e.shiftKey) {
          state.selEnd = { r: rIdx, c: cIdx };
        } else {
          state.selStart = { r: rIdx, c: cIdx };
          state.selEnd = { r: rIdx, c: cIdx };
          state.isSelectingCells = true;
        }
        state.isEditingCellText = false;
        updateSelectionHighlight(sheet);
      });

      td.addEventListener('dblclick', () => {
        state.isEditingCellText = true;
      });

      td.addEventListener('mouseenter', () => {
        state.hoveredCell = { r: rIdx, c: cIdx };
        if (state.isSelectingCells) {
          state.selEnd = { r: rIdx, c: cIdx };
          updateSelectionHighlight(sheet);
        }
      });

      td.addEventListener('mouseleave', () => {
        if (state.hoveredCell && state.hoveredCell.r === rIdx && state.hoveredCell.c === cIdx) {
          state.hoveredCell = null;
        }
      });

      td.addEventListener('focus', () => {
        if (isReadOnlyForMe()) return;
        state.editingCellPos = { r: rIdx, c: cIdx };
        td.textContent = cellObj.v;
        acquireLock(
          file.id,
          `cell:${state.activeSheetIndex}:${rIdx}:${cIdx}`,
          `Celda ${colIndexToLetter(cIdx)}${rIdx + 1}`
        );
      });

      td.addEventListener('input', () => {
        if (isReadOnlyForMe()) return;
        state.isEditingCellText = true;
        const cleanVal = td.textContent.replace(/\u200B/g, '');
        cellObj.v = cleanVal;
        document.getElementById('xlsxFormulaInput').value = cleanVal;
        state.hasUnsavedChanges = true;
        emitDocUpdate(file);
      });

      td.addEventListener('blur', () => {
        state.editingCellPos = null;
        releaseLock();
        if (td.dataset.skipBlur === '1') return;
        const cleanVal = td.textContent.replace(/\u200B/g, '');
        if (cellObj.v !== cleanVal) {
          cellObj.v = cleanVal;
          state.hasUnsavedChanges = true;
          emitDocUpdate(file);
        }
        renderXlsxTable(file, false);
      });

      td.addEventListener('keydown', (e) => {
        if (isReadOnlyForMe()) {
          e.preventDefault();
          return;
        }

        if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
          e.preventDefault();
          state.isEditingCellText = true;
          insertNewlineInCell(td);
          const cleanVal = td.textContent.replace(/\u200B/g, '');
          cellObj.v = cleanVal;
          document.getElementById('xlsxFormulaInput').value = cleanVal;
          state.hasUnsavedChanges = true;
          emitDocUpdate(file);
          return;
        }

        if (e.key === 'Enter') {
          e.preventDefault();
          td.dataset.skipBlur = '1';
          cellObj.v = td.textContent.replace(/\u200B/g, '');
          state.hasUnsavedChanges = true;

          if (rIdx + 1 >= sheet.rows.length && sheet.rows.length < 150) {
            const colsCount = sheet.rows[0].length;
            sheet.rows.push(Array.from({ length: colsCount }, () => createEmptyCellObj()));
          }

          emitDocUpdate(file);
          moveXlsxCellFocus(file, rIdx + 1, cIdx, false);
          return;
        }

        if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)) {
          const textLen = td.textContent.replace(/\u200B/g, '').length;
          const caretPos = getCaretOffsetInCell(td);

          let shouldNavigate = false;
          let targetR = rIdx;
          let targetC = cIdx;

          if (e.key === 'ArrowUp') {
            shouldNavigate = true;
            targetR = rIdx - 1;
          } else if (e.key === 'ArrowDown') {
            shouldNavigate = true;
            targetR = rIdx + 1;
          } else if (e.key === 'ArrowLeft') {
            if (!state.isEditingCellText || caretPos === 0) {
              shouldNavigate = true;
              targetC = cIdx - 1;
            }
          } else if (e.key === 'ArrowRight') {
            if (!state.isEditingCellText || caretPos >= textLen) {
              shouldNavigate = true;
              targetC = cIdx + 1;
            }
          }

          if (shouldNavigate) {
            e.preventDefault();
            td.dataset.skipBlur = '1';
            const cleanVal = td.textContent.replace(/\u200B/g, '');
            if (cellObj.v !== cleanVal) {
              cellObj.v = cleanVal;
              state.hasUnsavedChanges = true;
              emitDocUpdate(file);
            }
            moveXlsxCellFocus(file, targetR, targetC, e.shiftKey);
          }
        }
      });

      tr.appendChild(td);
    });
    tbody.appendChild(tr);
  });
  table.appendChild(tbody);
}

function updateSelectionHighlight(sheet) {
  const { rMin, rMax, cMin, cMax } = getNormalizedSelection();
  const activeCoord =
    rMin === rMax && cMin === cMax
      ? `${colIndexToLetter(cMin)}${rMin + 1}`
      : `${colIndexToLetter(cMin)}${rMin + 1}:${colIndexToLetter(cMax)}${rMax + 1}`;
  document.getElementById('xlsxActiveCellBadge').textContent = activeCoord;

  const activeCell = sheet.rows[state.selStart.r]?.[state.selStart.c];
  if (activeCell) {
    document.getElementById('xlsxFormulaInput').value = activeCell.v;
    document.getElementById('xlsxFontSizeLabel').textContent = `${activeCell.size} pt`;
  }

  const table = document.getElementById('xlsxTable');
  const colHeaders = table.querySelectorAll('thead th');
  colHeaders.forEach((th, idx) => {
    if (idx === 0) return;
    const c = idx - 1;
    th.classList.toggle('header-highlight', c >= cMin && c <= cMax);
  });

  const bodyRows = table.querySelectorAll('tbody tr');
  bodyRows.forEach((tr, rIdx) => {
    const rowTh = tr.querySelector('th');
    if (rowTh) rowTh.classList.toggle('header-highlight', rIdx >= rMin && rIdx <= rMax);
    const cells = tr.querySelectorAll('td');
    cells.forEach((td, cIdx) => {
      td.classList.toggle(
        'cell-selected',
        rIdx >= rMin && rIdx <= rMax && cIdx >= cMin && cIdx <= cMax
      );
      td.classList.toggle('cell-active', rIdx === state.selStart.r && cIdx === state.selStart.c);
    });
  });
}

document.getElementById('btnXlsxAddRow').addEventListener('click', () => {
  if (isReadOnlyForMe()) return;
  const file = getActiveFile();
  if (!file || file.ext !== 'xlsx') return;
  const sheet = file.sheets[state.activeSheetIndex];
  const { rMax } = getNormalizedSelection();
  const colsCount = sheet.rows[0].length;
  const newRow = Array.from({ length: colsCount }, () => createEmptyCellObj());
  sheet.rows.splice(rMax + 1, 0, newRow);
  state.hasUnsavedChanges = true;
  emitDocUpdate(file);
  renderXlsxTable(file, false);
  renderPreviews(file);
});

document.getElementById('btnXlsxDelRow').addEventListener('click', () => {
  if (isReadOnlyForMe()) return;
  const file = getActiveFile();
  if (!file || file.ext !== 'xlsx') return;
  const sheet = file.sheets[state.activeSheetIndex];
  const { rMin, rMax } = getNormalizedSelection();
  const count = rMax - rMin + 1;
  if (sheet.rows.length - count < 1) {
    alert('La hoja debe conservar al menos 1 fila.');
    return;
  }
  sheet.rows.splice(rMin, count);
  state.selStart.r = Math.min(rMin, sheet.rows.length - 1);
  state.selEnd.r = state.selStart.r;
  state.hasUnsavedChanges = true;
  emitDocUpdate(file);
  renderXlsxTable(file, false);
  renderPreviews(file);
});

document.getElementById('btnXlsxAddCol').addEventListener('click', () => {
  if (isReadOnlyForMe()) return;
  const file = getActiveFile();
  if (!file || file.ext !== 'xlsx') return;
  const sheet = file.sheets[state.activeSheetIndex];
  const { cMax } = getNormalizedSelection();
  sheet.rows.forEach((row) => {
    row.splice(cMax + 1, 0, createEmptyCellObj());
  });
  state.hasUnsavedChanges = true;
  emitDocUpdate(file);
  renderXlsxTable(file, false);
  renderPreviews(file);

  requestAnimationFrame(() => {
    const wrapper = document.getElementById('sheetTableWrapper');
    if (wrapper) wrapper.scrollLeft = wrapper.scrollWidth;
  });
});

document.getElementById('btnXlsxDelCol').addEventListener('click', () => {
  if (isReadOnlyForMe()) return;
  const file = getActiveFile();
  if (!file || file.ext !== 'xlsx') return;
  const sheet = file.sheets[state.activeSheetIndex];
  const { cMin, cMax } = getNormalizedSelection();
  const count = cMax - cMin + 1;
  if (sheet.rows[0].length - count < 1) {
    alert('La hoja debe conservar al menos 1 columna.');
    return;
  }
  sheet.rows.forEach((row) => {
    row.splice(cMin, count);
  });
  state.selStart.c = Math.min(cMin, sheet.rows[0].length - 1);
  state.selEnd.c = state.selStart.c;
  state.hasUnsavedChanges = true;
  emitDocUpdate(file);
  renderXlsxTable(file, false);
  renderPreviews(file);
});

function mutateSelectedCells(mutatorFn) {
  if (isReadOnlyForMe()) return;
  const file = getActiveFile();
  if (!file || file.ext !== 'xlsx') return;
  const sheet = file.sheets[state.activeSheetIndex];
  const bounds = getNormalizedSelection();

  for (let r = bounds.rMin; r <= bounds.rMax; r++) {
    for (let c = bounds.cMin; c <= bounds.cMax; c++) {
      mutatorFn(sheet.rows[r][c], r, c, bounds);
    }
  }

  state.hasUnsavedChanges = true;
  emitDocUpdate(file);
  renderXlsxTable(file, false);
}

document.getElementById('btnXlsxBold').addEventListener('click', () => {
  const file = getActiveFile();
  const sheet = file.sheets[state.activeSheetIndex];
  const nextState = !sheet.rows[state.selStart.r][state.selStart.c].bold;
  mutateSelectedCells((cell) => (cell.bold = nextState));
});

document.getElementById('btnXlsxUnderline').addEventListener('click', () => {
  const file = getActiveFile();
  const sheet = file.sheets[state.activeSheetIndex];
  const nextState = !sheet.rows[state.selStart.r][state.selStart.c].underline;
  mutateSelectedCells((cell) => (cell.underline = nextState));
});

document.getElementById('btnXlsxFontUp').addEventListener('click', () => {
  mutateSelectedCells((cell) => (cell.size = Math.min(28, (cell.size || 11) + 2)));
});

document.getElementById('btnXlsxFontDown').addEventListener('click', () => {
  mutateSelectedCells((cell) => (cell.size = Math.max(8, (cell.size || 11) - 2)));
});

document.querySelectorAll('[data-border]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const mode = btn.dataset.border;
    mutateSelectedCells((cell, _r, c, bounds) => {
      if (mode === 'all') {
        cell.borders = { t: true, b: true, l: true, r: true };
      } else if (mode === 'sides') {
        if (c === bounds.cMin) cell.borders.l = true;
        if (c === bounds.cMax) cell.borders.r = true;
      } else if (mode === 'top') {
        cell.borders.t = true;
      } else if (mode === 'bottom') {
        cell.borders.b = true;
      } else if (mode === 'none') {
        cell.borders = { t: false, b: false, l: false, r: false };
      }
    });
  });
});

document.getElementById('btnXlsxOrientation').addEventListener('click', () => {
  if (isReadOnlyForMe()) return;
  const file = getActiveFile();
  if (!file || file.ext !== 'xlsx') return;
  const sheet = file.sheets[state.activeSheetIndex];
  sheet.orientation = sheet.orientation === 'landscape' ? 'portrait' : 'landscape';
  state.hasUnsavedChanges = true;
  emitDocUpdate(file);
  renderXlsxTable(file, false);
  renderPreviews(file);
});

document.getElementById('xlsxFormulaInput').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    if (isReadOnlyForMe()) return;
    const file = getActiveFile();
    if (!file || file.ext !== 'xlsx') return;
    const sheet = file.sheets[state.activeSheetIndex];
    sheet.rows[state.selStart.r][state.selStart.c].v = e.target.value;
    state.hasUnsavedChanges = true;
    emitDocUpdate(file);
    moveXlsxCellFocus(file, state.selStart.r + 1, state.selStart.c, false);
  }
});

document.getElementById('btnQuickSum').addEventListener('click', () => {
  if (isReadOnlyForMe()) return;
  const file = getActiveFile();
  if (!file || file.ext !== 'xlsx') return;
  const sheet = file.sheets[state.activeSheetIndex];
  const { rMin, rMax, cMin, cMax } = getNormalizedSelection();

  const rangeStr = `${colIndexToLetter(cMin)}${rMin + 1}:${colIndexToLetter(cMax)}${rMax + 1}`;
  const targetRow = Math.min(sheet.rows.length - 1, rMax + 1);
  sheet.rows[targetRow][cMin].v = `=SUMA(${rangeStr})`;
  state.selStart = { r: targetRow, c: cMin };
  state.selEnd = { r: targetRow, c: cMin };
  state.hasUnsavedChanges = true;
  emitDocUpdate(file);
  renderXlsxTable(file, false);
});

function emitDocUpdate(file) {
  if (isReadOnlyForMe()) return;
  socket.emit('doc-update', {
    code: state.roomCode,
    fileId: file.id,
    pages: file.pages,
    sheets: file.sheets
  });
}

// --- 12. SELECTOR DE TIPO DE DOCUMENTO Y ARCHIVO INICIAL ---
document.getElementById('btnCenterChooseType').addEventListener('click', () => {
  if (!isReadOnlyForMe()) langModal.classList.remove('hidden');
});
document
  .getElementById('btnCloseLangModal')
  .addEventListener('click', () => langModal.classList.add('hidden'));
document.getElementById('btnCenterSelectFile').addEventListener('click', () => {
  if (!isReadOnlyForMe()) document.getElementById('fileUploadInput').click();
});

document.addEventListener('keydown', (e) => {
  if (!state.roomCode || isReadOnlyForMe()) return;

  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
    e.preventDefault();
    state.awaitingChordM = true;
    setTimeout(() => (state.awaitingChordM = false), 1500);
    return;
  }

  if (state.awaitingChordM && e.key.toLowerCase() === 'm') {
    e.preventDefault();
    state.awaitingChordM = false;
    langModal.classList.remove('hidden');
  }
});

document.querySelectorAll('[data-pick]').forEach((btn) => {
  btn.addEventListener('click', () => {
    if (isReadOnlyForMe()) return;
    const ext = btn.dataset.pick;
    const rawName = document.getElementById('newFileNameInput').value.trim() || 'archivo';
    const file = getActiveFile();
    langModal.classList.add('hidden');
    socket.emit('file-set-type', { code: state.roomCode, fileId: file.id, ext, name: rawName });
  });
});

// --- 13. BARRA SUPERIOR: CREAR NUEVO, CARGAR, DESCARGAR Y ABRIR HTML EN LOCALHOST ---
const btnNewFileMenu = document.getElementById('btnNewFileMenu');

btnNewFileMenu.addEventListener('click', () => {
  if (!isReadOnlyForMe()) newFileDropdown.classList.toggle('hidden');
});
document.addEventListener('click', (e) => {
  if (!btnNewFileMenu.contains(e.target) && !newFileDropdown.contains(e.target)) {
    newFileDropdown.classList.add('hidden');
  }
});

newFileDropdown.querySelectorAll('[data-ext]').forEach((item) => {
  item.addEventListener('click', () => {
    if (isReadOnlyForMe()) return;
    const ext = item.dataset.ext;
    newFileDropdown.classList.add('hidden');
    const name = prompt(`Nombre del nuevo archivo (.${ext}):`, `archivo_${state.files.length + 1}`);
    if (!name) return;
    socket.emit('file-create', {
      code: state.roomCode,
      name: name.replace(/\.[^/.]+$/, ''),
      ext
    });
  });
});

document.getElementById('btnAddPage').addEventListener('click', () => {
  if (isReadOnlyForMe()) return;
  const file = getActiveFile();
  if (!file || !file.ext) return;
  socket.emit('page-add', { code: state.roomCode, fileId: file.id });
});

document.getElementById('fileUploadInput').addEventListener('change', async (e) => {
  if (isReadOnlyForMe()) return;
  const uploaded = e.target.files[0];
  if (!uploaded) return;

  const parts = uploaded.name.split('.');
  const ext = parts.pop().toLowerCase();
  const baseName = parts.join('.');

  if (ext === 'xlsx' && window.XLSX) {
    const buffer = await uploaded.arrayBuffer();
    const wb = XLSX.read(buffer);
    const sheets = wb.SheetNames.map((sName) => {
      const rawRows = XLSX.utils.sheet_to_json(wb.Sheets[sName], { header: 1 });
      while (rawRows.length < 18) rawRows.push(Array(10).fill(''));
      const rows = rawRows.map((r) => {
        const padded = [...r, ...Array(Math.max(0, 10 - r.length)).fill('')];
        return padded.map((val) => normalizeCell(val));
      });
      return { name: sName, orientation: 'portrait', rows };
    });
    socket.emit('file-load', {
      code: state.roomCode,
      fileData: { name: baseName, ext: 'xlsx', sheets }
    });
  } else if (ext === 'docx' && window.mammoth) {
    const buffer = await uploaded.arrayBuffer();
    const result = await mammoth.convertToHtml({ arrayBuffer: buffer });
    socket.emit('file-load', {
      code: state.roomCode,
      fileData: { name: baseName, ext: 'docx', pages: [result.value || '<p class="apa-p"><br></p>'] }
    });
  } else {
    const text = await uploaded.text();
    const validExt = ['txt', 'py', 'html', 'css', 'js'].includes(ext) ? ext : 'txt';
    socket.emit('file-load', {
      code: state.roomCode,
      fileData: { name: baseName, ext: validExt, pages: [text] }
    });
  }
  e.target.value = '';
});

document.getElementById('btnDownloadFile').addEventListener('click', async () => {
  const file = getActiveFile();
  if (!file || !file.ext) return;

  if (file.ext === 'docx' && window.docx) {
    await exportRealDocxAPA(file);
  } else if (file.ext === 'xlsx' && window.XLSX) {
    const wb = XLSX.utils.book_new();
    file.sheets.forEach((sh) => {
      const aoa = sh.rows.map((r) =>
        r.map((c) => {
          const cellObj = normalizeCell(c);
          return evaluateCellDisplay(cellObj.v, sh.rows);
        })
      );
      const ws = XLSX.utils.aoa_to_sheet(aoa);
      ws['!pageSetup'] = { orientation: sh.orientation || 'portrait' };
      XLSX.utils.book_append_sheet(wb, ws, sh.name);
    });
    XLSX.writeFile(wb, `${file.name}.xlsx`);
  } else {
    const blob = new Blob([file.pages.join('\n\n')], { type: 'text/plain;charset=utf-8' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = `${file.name}.${file.ext}`;
    link.click();
  }
  state.hasUnsavedChanges = false;
});

async function exportRealDocxAPA(file) {
  const { Document, Packer, Paragraph, TextRun, AlignmentType, PageBreak, Header, PageNumber } =
    window.docx;
  const docChildren = [];

  file.pages.forEach((pageHtml, pageIdx) => {
    const container = document.createElement('div');
    container.innerHTML = pageHtml;

    Array.from(container.children).forEach((el) => {
      if (el.classList.contains('apa-toc-box')) {
        docChildren.push(
          new Paragraph({
            alignment: AlignmentType.CENTER,
            spacing: { line: 480, after: 120 },
            children: [
              new TextRun({
                text: 'Tabla de Contenido',
                bold: true,
                font: 'Times New Roman',
                size: 24
              })
            ]
          })
        );
        el.querySelectorAll('.apa-toc-row').forEach((row) => {
          const spans = row.querySelectorAll('span');
          const titleTxt = spans[0]?.textContent || '';
          const pageTxt = spans[1]?.textContent || '';
          const leftIndent = row.classList.contains('lvl-3')
            ? 720
            : row.classList.contains('lvl-2')
            ? 360
            : 0;
          docChildren.push(
            new Paragraph({
              indent: { left: leftIndent },
              spacing: { line: 360 },
              children: [
                new TextRun({
                  text: `${titleTxt} ................ Pág. ${pageTxt}`,
                  italics: row.classList.contains('lvl-3'),
                  font: 'Times New Roman',
                  size: 24
                })
              ]
            })
          );
        });
        return;
      }

      const tag = el.tagName.toLowerCase();
      const isH1 = tag === 'h1' || el.classList.contains('apa-h1');
      const isH2 = tag === 'h2' || el.classList.contains('apa-h2');
      const isH3 = tag === 'h3' || el.classList.contains('apa-h3');

      const runs = extractTextRuns(el, TextRun, isH1 || isH2 || isH3, isH3);
      if (runs.length === 0) return;

      docChildren.push(
        new Paragraph({
          alignment: isH1 ? AlignmentType.CENTER : AlignmentType.LEFT,
          indent: isH1 || isH2 || isH3 ? undefined : { firstLine: 720 },
          spacing: { line: 480, before: isH1 || isH2 || isH3 ? 240 : 0 },
          children: runs
        })
      );
    });

    if (pageIdx < file.pages.length - 1) {
      docChildren.push(new Paragraph({ children: [new PageBreak()] }));
    }
  });

  if (docChildren.length === 0) {
    docChildren.push(
      new Paragraph({ children: [new TextRun({ text: '', font: 'Times New Roman', size: 24 })] })
    );
  }

  const doc = new Document({
    sections: [
      {
        properties: {
          page: {
            margin: { top: 1440, right: 1440, bottom: 1440, left: 1440 }
          }
        },
        headers: {
          default: new Header({
            children: [
              new Paragraph({
                alignment: AlignmentType.RIGHT,
                children: [
                  new TextRun({ children: [PageNumber.CURRENT], font: 'Times New Roman', size: 24 })
                ]
              })
            ]
          })
        },
        children: docChildren
      }
    ]
  });

  const blob = await Packer.toBlob(doc);
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = `${file.name}.docx`;
  link.click();
}

function extractTextRuns(node, TextRun, forceBold = false, forceItalic = false, currentSizePt = 12) {
  const runs = [];
  node.childNodes.forEach((child) => {
    if (child.nodeType === 3) {
      const txt = child.textContent;
      if (txt) {
        runs.push(
          new TextRun({
            text: txt,
            bold: forceBold,
            italics: forceItalic,
            font: 'Times New Roman',
            size: Math.round(currentSizePt * 2)
          })
        );
      }
    } else if (child.nodeType === 1) {
      const tag = child.tagName.toLowerCase();
      const nextBold =
        forceBold || tag === 'b' || tag === 'strong' || child.style.fontWeight === 'bold';
      const nextItalic =
        forceItalic || tag === 'i' || tag === 'em' || child.style.fontStyle === 'italic';
      let nextSize = currentSizePt;
      if (child.style.fontSize && child.style.fontSize.endsWith('pt')) {
        nextSize = parseFloat(child.style.fontSize) || currentSizePt;
      }
      runs.push(...extractTextRuns(child, TextRun, nextBold, nextItalic, nextSize));
    }
  });
  return runs;
}

// Abrir proyecto HTML directamente en localhost:3000 (mismo servidor)
document.getElementById('btnOpenHtmlLocalhost').addEventListener('click', () => {
  const file = getActiveFile();
  if (!file || file.ext !== 'html' || !state.roomCode) return;
  const previewUrl = `${window.location.origin}/preview/${state.roomCode}/${encodeURIComponent(
    file.name
  )}.html`;
  window.open(previewUrl, '_blank');
});

// --- 14. ZOOM CON LUPAS Y CTRL + RUEDA DEL MOUSE ---
function setZoom(newZoom) {
  state.zoom = Math.min(2.0, Math.max(0.5, Number(newZoom.toFixed(2))));
  zoomContainer.style.transform = `scale(${state.zoom})`;
  zoomLevelText.textContent = `${Math.round(state.zoom * 100)}%`;
}

document.getElementById('btnZoomIn').addEventListener('click', () => setZoom(state.zoom + 0.1));
document.getElementById('btnZoomOut').addEventListener('click', () => setZoom(state.zoom - 0.1));

centerViewport.addEventListener(
  'wheel',
  (e) => {
    if (e.ctrlKey) {
      e.preventDefault();
      const delta = e.deltaY < 0 ? 0.08 : -0.08;
      setZoom(state.zoom + delta);
    }
  },
  { passive: false }
);

function escapeHtml(str) {
  return String(str).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function stripHtmlTags(html) {
  const tmp = document.createElement('div');
  tmp.innerHTML = html || '';
  return tmp.textContent || tmp.innerText || '';
}