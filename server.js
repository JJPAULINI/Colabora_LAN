const express = require('express');
const https = require('https');
const { Server } = require('socket.io');
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const os = require('os');
const selfsigned = require('selfsigned');
const { Bonjour } = require('bonjour-service');

const PORT = 3000;
let cachedPythonCmd = null; // { cmd, prefixArgs }

function getAllLocalIPs() {
  const interfaces = os.networkInterfaces();
  const ips = [];

  for (const name of Object.keys(interfaces)) {
    if (/vmware|virtualbox|vbox|wsl|hyper-v|vethernet/i.test(name)) continue;
    for (const iface of interfaces[name]) {
      if (iface.family === 'IPv4' && !iface.internal) {
        ips.push({ name, address: iface.address });
      }
    }
  }

  if (ips.length === 0) {
    for (const name of Object.keys(interfaces)) {
      for (const iface of interfaces[name]) {
        if (iface.family === 'IPv4' && !iface.internal) {
          ips.push({ name, address: iface.address });
        }
      }
    }
  }

  return ips;
}

async function generateDynamicCert(ipList) {
  const altNames = [
    { type: 2, value: 'localhost' },
    { type: 2, value: 'collab.local' },
    { type: 7, ip: '127.0.0.1' }
  ];

  ipList.forEach((item) => {
    altNames.push({ type: 7, ip: item.address });
  });

  const attrs = [{ name: 'commonName', value: 'collab.local' }];
  const options = {
    days: 30,
    keySize: 2048,
    algorithm: 'sha256',
    extensions: [{ name: 'subjectAltName', altNames }]
  };

  return await Promise.resolve(selfsigned.generate(attrs, options));
}

function getPythonCandidates() {
  const list = [];

  // 1. Priorizar entorno virtual local si existe junto al proyecto
  const localVenvs =
    process.platform === 'win32'
      ? [
          path.join(__dirname, '.venv', 'Scripts', 'python.exe'),
          path.join(__dirname, 'venv', 'Scripts', 'python.exe')
        ]
      : [
          path.join(__dirname, '.venv', 'bin', 'python'),
          path.join(__dirname, 'venv', 'bin', 'python')
        ];

  for (const venvPath of localVenvs) {
    if (fs.existsSync(venvPath)) {
      list.push({ cmd: venvPath, prefixArgs: [] });
    }
  }

  // 2. Candidatos estándar por sistema operativo (en Windows 'py' evita el stub de Microsoft Store)
  if (process.platform === 'win32') {
    list.push({ cmd: 'py', prefixArgs: ['-3'] });
    list.push({ cmd: 'py', prefixArgs: [] });
    list.push({ cmd: 'python', prefixArgs: [] });
    list.push({ cmd: 'python3', prefixArgs: [] });

    // Rutas típicas de instalación oficial en Windows si no está en PATH
    const localAppData = process.env.LOCALAPPDATA || '';
    if (localAppData) {
      const pyProgramsDir = path.join(localAppData, 'Programs', 'Python');
      if (fs.existsSync(pyProgramsDir)) {
        try {
          const dirs = fs.readdirSync(pyProgramsDir).sort().reverse();
          for (const d of dirs) {
            const exe = path.join(pyProgramsDir, d, 'python.exe');
            if (fs.existsSync(exe)) {
              list.push({ cmd: exe, prefixArgs: [] });
            }
          }
        } catch (_e) {}
      }
    }
  } else {
    list.push({ cmd: 'python3', prefixArgs: [] });
    list.push({ cmd: 'python', prefixArgs: [] });
  }

  return list;
}

function probePythonCandidate(candidate) {
  return new Promise((resolve) => {
    let out = '';
    const child = spawn(candidate.cmd, [
      ...candidate.prefixArgs,
      '-c',
      'import sys; print(sys.executable)'
    ]);

    child.stdout.on('data', (d) => {
      out += d.toString('utf8');
    });

    child.on('error', () => resolve(false));
    child.on('close', (code) => {
      resolve(code === 0 && out.trim().length > 0);
    });
  });
}

async function resolveWorkingPython() {
  if (cachedPythonCmd) return cachedPythonCmd;
  const candidates = getPythonCandidates();
  for (const cand of candidates) {
    const ok = await probePythonCandidate(cand);
    if (ok) {
      cachedPythonCmd = cand;
      return cand;
    }
  }
  return null;
}

function createEmptyCell() {
  return {
    v: '',
    bold: false,
    underline: false,
    size: 11,
    borders: { t: false, b: false, l: false, r: false }
  };
}

function createEmptyGrid(rows, cols) {
  return Array.from({ length: rows }, () =>
    Array.from({ length: cols }, () => createEmptyCell())
  );
}

function formatFileDisplayName(file) {
  if (!file) return 'Selección inicial';
  return file.ext ? `${file.name}.${file.ext}` : 'Selección de tipo';
}

function getMimeTypeByExt(ext) {
  switch ((ext || '').toLowerCase()) {
    case 'html':
      return 'text/html; charset=utf-8';
    case 'css':
      return 'text/css; charset=utf-8';
    case 'js':
      return 'application/javascript; charset=utf-8';
    case 'json':
      return 'application/json; charset=utf-8';
    default:
      return 'text/plain; charset=utf-8';
  }
}

// Bootstrap en RAM: soporta paqueterías externas (site-packages/venv) e import de otros .py de la sala
const PY_RAM_RUNNER_BOOTSTRAP = `
import sys, os, json, site, traceback, importlib.abc, importlib.util

try:
    _user_site = site.getusersitepackages()
    if _user_site and os.path.isdir(_user_site) and _user_site not in sys.path:
        sys.path.append(_user_site)
except Exception:
    pass

os.environ.setdefault("MPLBACKEND", "Agg")

_raw_header = sys.stdin.readline()
_payload = json.loads(_raw_header) if _raw_header else {"mainCode": "", "roomModules": {}}
_main_code = _payload.get("mainCode", "")
_room_modules = _payload.get("roomModules", {})

class _CollabRAMFinder(importlib.abc.MetaPathFinder):
    def find_spec(self, fullname, path, target=None):
        if path is None and fullname in _room_modules:
            return importlib.util.spec_from_loader(
                fullname,
                _CollabRAMLoader(fullname, _room_modules[fullname]),
                origin=f"<{fullname}.py>"
            )
        return None

class _CollabRAMLoader(importlib.abc.Loader):
    def __init__(self, fullname, source):
        self.fullname = fullname
        self.source = source
    def create_module(self, spec):
        return None
    def exec_module(self, module):
        module.__file__ = f"<{self.fullname}.py>"
        _mod_code = compile(self.source, module.__file__, "exec")
        exec(_mod_code, module.__dict__)

sys.meta_path.insert(0, _CollabRAMFinder())

_ns = {"__name__": "__main__", "__file__": "<CollabLAN>"}
try:
    _compiled = compile(_main_code, "<CollabLAN>", "exec")
    exec(_compiled, _ns)
except SystemExit:
    raise
except Exception:
    traceback.print_exc()
    sys.exit(1)
`.trim();

// Analizador sintáctico AST en RAM (no ejecuta el código, solo detecta errores de sintaxis/indentación)
const PY_AST_LINTER_BOOTSTRAP = `
import sys, ast, json
src = sys.stdin.read()
try:
    ast.parse(src, filename="<CollabLAN>")
    print(json.dumps({"ok": True}))
except SyntaxError as e:
    print(json.dumps({
        "ok": False,
        "type": e.__class__.__name__,
        "line": e.lineno or 1,
        "col": e.offset or 1,
        "endLine": getattr(e, "end_lineno", None) or e.lineno or 1,
        "endCol": getattr(e, "end_offset", None) or ((e.offset or 1) + 1),
        "msg": e.msg or "Error de sintaxis",
        "text": (e.text or "").rstrip("\\r\\n")
    }))
`.trim();

async function startServer() {
  const detectedIPs = getAllLocalIPs();
  const pems = await generateDynamicCert(detectedIPs);
  const initialPy = await resolveWorkingPython();

  const app = express();
  const server = https.createServer({ key: pems.private, cert: pems.cert }, app);
  const io = new Server(server, { maxHttpBufferSize: 10e6 });

  app.use(express.static(path.join(__dirname, 'public')));

  const rooms = new Map();
  const runningProcesses = new Map(); // socket.id -> { child, timer }

  function killUserPython(socketId) {
    const proc = runningProcesses.get(socketId);
    if (!proc) return false;
    clearTimeout(proc.timer);
    try {
      proc.child.kill('SIGKILL');
    } catch (_err) {}
    runningProcesses.delete(socketId);
    return true;
  }

  // Ruta directa en el mismo servidor (puerto 3000) para abrir proyectos HTML desde RAM
  app.get(['/preview/:code', '/preview/:code/:filename'], (req, res) => {
    const cleanCode = String(req.params.code || '').trim().padStart(3, '0');
    const room = rooms.get(cleanCode);

    if (!room) {
      return res
        .status(404)
        .send('<h2>Sesión no encontrada o cerrada en memoria RAM.</h2>');
    }

    const requestedName = req.params.filename ? decodeURIComponent(req.params.filename) : null;
    let targetFile = null;

    if (requestedName) {
      targetFile = room.files.find(
        (f) => f.ext && `${f.name}.${f.ext}`.toLowerCase() === requestedName.toLowerCase()
      );
      if (!targetFile) {
        targetFile = room.files.find(
          (f) => f.name.toLowerCase() === requestedName.toLowerCase()
        );
      }
    } else {
      targetFile = room.files.find((f) => f.ext === 'html');
    }

    if (!targetFile) {
      return res
        .status(404)
        .send(`<h2>Archivo "${requestedName || 'index.html'}" no encontrado en la sala ${cleanCode}.</h2>`);
    }

    let content = (targetFile.pages || []).join('\n');
    if (targetFile.ext === 'html') {
      const baseTag = `<base href="/preview/${cleanCode}/">`;
      if (/<head[^>]*>/i.test(content)) {
        content = content.replace(/<head[^>]*>/i, (match) => `${match}\n  ${baseTag}`);
      } else {
        content = `${baseTag}\n${content}`;
      }
    }

    res.setHeader('Content-Type', getMimeTypeByExt(targetFile.ext));
    res.send(content);
  });

  function generatePin3Digits() {
    let pin;
    let attempts = 0;
    do {
      pin = String(Math.floor(Math.random() * 1000)).padStart(3, '0');
      attempts++;
    } while (rooms.has(pin) && attempts < 1000);
    return pin;
  }

  function releaseUserLocks(room, socketId) {
    let changed = false;
    for (const [key, lock] of room.locks.entries()) {
      if (lock.userId === socketId) {
        room.locks.delete(key);
        changed = true;
      }
    }
    return changed;
  }

  io.on('connection', (socket) => {
    let currentRoom = null;

    socket.on('create-room', ({ userName }) => {
      const code = generatePin3Digits();
      const initialFile = {
        id: 'file_' + Date.now(),
        name: 'sin_titulo',
        ext: null,
        pages: ['<p class="apa-p"><br></p>'],
        sheets: [{ name: 'Hoja 1', orientation: 'portrait', rows: createEmptyGrid(18, 10) }]
      };

      const room = {
        code,
        hostId: socket.id,
        docMode: 'edit',
        users: new Map(),
        locks: new Map(),
        files: [initialFile],
        activeFileId: initialFile.id
      };

      room.users.set(socket.id, {
        id: socket.id,
        name: userName,
        fileId: initialFile.id,
        fileName: formatFileDisplayName(initialFile),
        page: 1,
        isHost: true
      });

      rooms.set(code, room);
      currentRoom = code;
      socket.join(code);

      socket.emit('room-joined', {
        code,
        isHost: true,
        myId: socket.id,
        docMode: room.docMode,
        files: room.files,
        activeFileId: room.activeFileId,
        users: Array.from(room.users.values()),
        locks: Array.from(room.locks.values())
      });
    });

    socket.on('join-room', ({ userName, code }) => {
      const cleanCode = String(code || '').trim().padStart(3, '0');
      const room = rooms.get(cleanCode);

      if (!room) {
        socket.emit('room-error', 'Código de sesión inválido o el documento ya fue cerrado.');
        return;
      }

      const activeFile = room.files.find((f) => f.id === room.activeFileId) || room.files[0];

      room.users.set(socket.id, {
        id: socket.id,
        name: userName,
        fileId: activeFile ? activeFile.id : null,
        fileName: formatFileDisplayName(activeFile),
        page: 1,
        isHost: false
      });

      currentRoom = cleanCode;
      socket.join(cleanCode);

      const usersList = Array.from(room.users.values());

      socket.emit('room-joined', {
        code: cleanCode,
        isHost: false,
        myId: socket.id,
        docMode: room.docMode,
        files: room.files,
        activeFileId: room.activeFileId,
        users: usersList,
        locks: Array.from(room.locks.values())
      });

      io.to(cleanCode).emit('users-updated', usersList);
    });

    // --- ANÁLISIS SINTÁCTICO EN TIEMPO REAL (AST EN RAM) ---
    socket.on('py-lint', async ({ code, fileId, pyCode }) => {
      const room = rooms.get(code);
      if (!room) return;

      const pyInfo = await resolveWorkingPython();
      if (!pyInfo) return;

      const lintChild = spawn(
        pyInfo.cmd,
        [...pyInfo.prefixArgs, '-c', PY_AST_LINTER_BOOTSTRAP],
        {
          env: {
            ...process.env,
            PYTHONIOENCODING: 'utf-8'
          }
        }
      );

      let stdoutData = '';
      lintChild.stdout.on('data', (chunk) => {
        stdoutData += chunk.toString('utf8');
      });

      lintChild.on('error', () => {});
      lintChild.on('close', () => {
        try {
          const parsed = JSON.parse(stdoutData.trim());
          socket.emit('py-lint-result', { fileId, ...parsed });
        } catch (_e) {}
      });

      try {
        lintChild.stdin.write(String(pyCode || ''));
        lintChild.stdin.end();
      } catch (_e) {}
    });

    // --- EJECUCIÓN NATIVA DE PYTHON EN RAM CON SOPORTE DE IMPORT ---
    socket.on('py-run', async ({ code, pyCode }) => {
      const room = rooms.get(code);
      if (!room) return;

      killUserPython(socket.id);

      const pyInfo = await resolveWorkingPython();
      if (!pyInfo) {
        socket.emit('py-output', {
          stream: 'stderr',
          text:
            '❌ No se encontró Python instalado en la computadora anfitriona.\n' +
            '   Instala Python 3 o verifica que "py" / "python" funcione en tu terminal.\n'
        });
        socket.emit('py-status', { status: 'error', text: 'Python no disponible en servidor' });
        return;
      }

      // Recopilar otros archivos .py de la sala para permitir `import archivo_sala`
      const roomModules = {};
      room.files.forEach((f) => {
        if (f.ext === 'py' && f.name) {
          const modName = f.name.replace(/[^a-zA-Z0-9_]/g, '_');
          roomModules[modName] = String((f.pages && f.pages[0]) || '');
        }
      });

      const child = spawn(
        pyInfo.cmd,
        [...pyInfo.prefixArgs, '-u', '-c', PY_RAM_RUNNER_BOOTSTRAP],
        {
          cwd: __dirname,
          env: {
            ...process.env,
            PYTHONIOENCODING: 'utf-8',
            PYTHONUNBUFFERED: '1'
          }
        }
      );

      child.on('spawn', () => {
        const timer = setTimeout(() => {
          if (killUserPython(socket.id)) {
            socket.emit('py-output', {
              stream: 'system',
              text: '\n⏱ Tiempo máximo de ejecución alcanzado (30s). Proceso detenido automáticamente.\n'
            });
            socket.emit('py-status', { status: 'stopped', text: 'Detenido por límite de tiempo' });
          }
        }, 30000);

        runningProcesses.set(socket.id, { child, timer });
        const labelCmd = [pyInfo.cmd, ...pyInfo.prefixArgs].join(' ');
        socket.emit('py-status', { status: 'running', text: `Ejecutando (${labelCmd})...` });

        // Enviar código principal + módulos de la sala en la línea 1 de stdin (sin cerrar stdin para input())
        try {
          const headerPayload = JSON.stringify({
            mainCode: String(pyCode || ''),
            roomModules
          });
          child.stdin.write(headerPayload + '\n');
        } catch (_err) {}
      });

      child.stdout.on('data', (chunk) => {
        socket.emit('py-output', { stream: 'stdout', text: chunk.toString('utf8') });
      });

      child.stderr.on('data', (chunk) => {
        socket.emit('py-output', { stream: 'stderr', text: chunk.toString('utf8') });
      });

      child.on('error', (err) => {
        cachedPythonCmd = null;
        runningProcesses.delete(socket.id);
        socket.emit('py-output', {
          stream: 'stderr',
          text: `❌ Error al iniciar el intérprete (${err.message}).\n`
        });
        socket.emit('py-status', { status: 'error', text: 'Error al iniciar Python' });
      });

      child.on('close', (exitCode, signal) => {
        const proc = runningProcesses.get(socket.id);
        if (proc && proc.child === child) {
          clearTimeout(proc.timer);
          runningProcesses.delete(socket.id);
        }
        if (signal === 'SIGKILL') return;
        const ok = exitCode === 0;
        socket.emit('py-status', {
          status: ok ? 'finished' : 'error',
          text: ok
            ? 'Finalizado correctamente (código 0)'
            : `Finalizado con error (código ${exitCode ?? 'N/A'})`
        });
      });
    });

    socket.on('py-stdin', ({ input }) => {
      const proc = runningProcesses.get(socket.id);
      if (proc && proc.child && proc.child.stdin && proc.child.stdin.writable) {
        proc.child.stdin.write(String(input ?? '') + '\n');
      }
    });

    socket.on('py-stop', () => {
      if (killUserPython(socket.id)) {
        socket.emit('py-output', {
          stream: 'system',
          text: '\n⏹ Ejecución detenida manualmente por el usuario.\n'
        });
        socket.emit('py-status', { status: 'stopped', text: 'Detenido' });
      }
    });

    // Prioridad del creador: alternar entre edición colaborativa o solo lectura para invitados
    socket.on('set-doc-mode', ({ code, mode }) => {
      const room = rooms.get(code);
      if (!room || socket.id !== room.hostId) return;
      room.docMode = mode === 'readonly' ? 'readonly' : 'edit';

      if (room.docMode === 'readonly') {
        for (const [key, lock] of room.locks.entries()) {
          if (lock.userId !== room.hostId) {
            room.locks.delete(key);
          }
        }
        io.to(code).emit('locks-updated', Array.from(room.locks.values()));
      }

      io.to(code).emit('doc-mode-updated', { docMode: room.docMode });
    });

    // Bloqueo de línea/párrafo/celda activa por usuario
    socket.on('lock-acquire', ({ code, fileId, targetKey, label }) => {
      const room = rooms.get(code);
      if (!room) return;
      const user = room.users.get(socket.id);
      if (!user) return;
      if (room.docMode === 'readonly' && socket.id !== room.hostId) return;

      const fullKey = `${fileId}::${targetKey}`;
      const existing = room.locks.get(fullKey);
      if (existing && existing.userId !== socket.id) {
        return;
      }

      releaseUserLocks(room, socket.id);
      room.locks.set(fullKey, {
        userId: socket.id,
        userName: user.name,
        fileId,
        targetKey,
        label: label || ''
      });

      io.to(code).emit('locks-updated', Array.from(room.locks.values()));
    });

    socket.on('lock-release', ({ code }) => {
      const room = rooms.get(code);
      if (!room) return;
      if (releaseUserLocks(room, socket.id)) {
        io.to(code).emit('locks-updated', Array.from(room.locks.values()));
      }
    });

    socket.on('location-change', ({ code, fileId, fileName, page }) => {
      const room = rooms.get(code);
      if (!room) return;
      const user = room.users.get(socket.id);
      if (!user) return;

      if (fileId !== undefined) user.fileId = fileId;
      if (fileName !== undefined) user.fileName = fileName;
      if (page !== undefined) user.page = page;

      io.to(code).emit('users-updated', Array.from(room.users.values()));
    });

    socket.on('file-set-type', ({ code, fileId, ext, name }) => {
      const room = rooms.get(code);
      if (!room) return;
      if (room.docMode === 'readonly' && socket.id !== room.hostId) return;

      const file = room.files.find((f) => f.id === fileId);
      if (!file) return;

      const wasFirstUninitialized = room.files.length === 1 && file.ext === null;
      file.ext = ext;
      if (name) file.name = name;
      if (ext === 'docx') {
        file.pages = ['<p class="apa-p"><br></p>'];
      } else if (ext !== 'xlsx') {
        file.pages = [''];
      }

      room.activeFileId = file.id;
      const updatedName = formatFileDisplayName(file);
      room.users.forEach((u) => {
        if (wasFirstUninitialized || u.fileId === file.id) {
          u.fileId = file.id;
          u.fileName = updatedName;
          u.page = 1;
        }
      });

      socket.emit('files-updated', {
        files: room.files,
        activeFileId: file.id,
        forceOpen: true
      });
      socket.to(code).emit('files-updated', {
        files: room.files,
        activeFileId: wasFirstUninitialized ? file.id : undefined,
        forceOpen: wasFirstUninitialized
      });
      io.to(code).emit('users-updated', Array.from(room.users.values()));
    });

    socket.on('file-create', ({ code, name, ext }) => {
      const room = rooms.get(code);
      if (!room) return;
      if (room.docMode === 'readonly' && socket.id !== room.hostId) return;

      const defaultPages = ext === 'docx' ? ['<p class="apa-p"><br></p>'] : [''];
      const isFirstDocument = room.files.length === 1 && room.files[0].ext === null;
      let targetFile;

      if (isFirstDocument) {
        room.files[0].name = name;
        room.files[0].ext = ext;
        room.files[0].pages = defaultPages;
        room.activeFileId = room.files[0].id;
        targetFile = room.files[0];

        const disp = formatFileDisplayName(targetFile);
        room.users.forEach((u) => {
          u.fileId = targetFile.id;
          u.fileName = disp;
          u.page = 1;
        });
      } else {
        targetFile = {
          id: 'file_' + Date.now() + '_' + Math.floor(Math.random() * 100),
          name,
          ext,
          pages: defaultPages,
          sheets: [{ name: 'Hoja 1', orientation: 'portrait', rows: createEmptyGrid(18, 10) }]
        };
        room.files.push(targetFile);

        const sender = room.users.get(socket.id);
        if (sender) {
          sender.fileId = targetFile.id;
          sender.fileName = formatFileDisplayName(targetFile);
          sender.page = 1;
        }
      }

      socket.emit('files-updated', {
        files: room.files,
        activeFileId: targetFile.id,
        forceOpen: true
      });
      socket.to(code).emit('files-updated', {
        files: room.files,
        activeFileId: isFirstDocument ? targetFile.id : undefined,
        forceOpen: isFirstDocument
      });
      io.to(code).emit('users-updated', Array.from(room.users.values()));
    });

    socket.on('file-load', ({ code, fileData }) => {
      const room = rooms.get(code);
      if (!room) return;
      if (room.docMode === 'readonly' && socket.id !== room.hostId) return;

      const loadedFile = {
        id: 'file_' + Date.now(),
        name: fileData.name,
        ext: fileData.ext,
        pages: fileData.pages || [''],
        sheets: fileData.sheets || [{ name: 'Hoja 1', orientation: 'portrait', rows: createEmptyGrid(18, 10) }]
      };

      const isFirstDocument = room.files.length === 1 && room.files[0].ext === null;
      if (isFirstDocument) {
        room.files[0] = loadedFile;
        room.activeFileId = loadedFile.id;
        const disp = formatFileDisplayName(loadedFile);
        room.users.forEach((u) => {
          u.fileId = loadedFile.id;
          u.fileName = disp;
          u.page = 1;
        });
      } else {
        room.files.push(loadedFile);
        const sender = room.users.get(socket.id);
        if (sender) {
          sender.fileId = loadedFile.id;
          sender.fileName = formatFileDisplayName(loadedFile);
          sender.page = 1;
        }
      }

      socket.emit('files-updated', {
        files: room.files,
        activeFileId: loadedFile.id,
        forceOpen: true
      });
      socket.to(code).emit('files-updated', {
        files: room.files,
        activeFileId: isFirstDocument ? loadedFile.id : undefined,
        forceOpen: isFirstDocument
      });
      io.to(code).emit('users-updated', Array.from(room.users.values()));
    });

    socket.on('doc-update', ({ code, fileId, pages, sheets }) => {
      const room = rooms.get(code);
      if (!room) return;
      if (room.docMode === 'readonly' && socket.id !== room.hostId) return;

      const file = room.files.find((f) => f.id === fileId);
      if (!file) return;

      if (pages !== undefined) file.pages = pages;
      if (sheets !== undefined) file.sheets = sheets;

      socket.to(code).emit('doc-synced', { fileId, pages: file.pages, sheets: file.sheets });
    });

    socket.on('page-add', ({ code, fileId }) => {
      const room = rooms.get(code);
      if (!room) return;
      if (room.docMode === 'readonly' && socket.id !== room.hostId) return;

      const file = room.files.find((f) => f.id === fileId);
      if (!file) return;

      if (file.ext === 'xlsx') {
        const nextNum = file.sheets.length + 1;
        file.sheets.push({
          name: `Hoja ${nextNum}`,
          orientation: 'portrait',
          rows: createEmptyGrid(18, 10)
        });
      } else if (file.ext === 'docx') {
        file.pages.push('<p class="apa-p"><br></p>');
      } else {
        file.pages.push('');
      }

      socket.emit('files-updated', {
        files: room.files,
        targetFileId: file.id,
        jumpToLast: true,
        forceOpen: false
      });
      socket.to(code).emit('files-updated', {
        files: room.files,
        targetFileId: file.id,
        jumpToLast: false,
        forceOpen: false
      });
    });

    socket.on('page-delete', ({ code, fileId, pageIndex }) => {
      const room = rooms.get(code);
      if (!room) return;
      if (room.docMode === 'readonly' && socket.id !== room.hostId) return;

      const file = room.files.find((f) => f.id === fileId);
      if (!file) return;

      if (file.ext === 'xlsx') {
        if (file.sheets.length > 1 && pageIndex >= 0 && pageIndex < file.sheets.length) {
          file.sheets.splice(pageIndex, 1);
        }
      } else if (file.pages.length > 1 && pageIndex >= 0 && pageIndex < file.pages.length) {
        file.pages.splice(pageIndex, 1);
      }

      const maxPages = file.ext === 'xlsx' ? file.sheets.length : file.pages.length;
      room.users.forEach((u) => {
        if (u.fileId === file.id && u.page > maxPages) {
          u.page = maxPages;
        }
      });

      io.to(code).emit('files-updated', {
        files: room.files,
        targetFileId: file.id,
        forceOpen: false
      });
      io.to(code).emit('users-updated', Array.from(room.users.values()));
    });

    socket.on('leave-room', ({ code }) => {
      killUserPython(socket.id);
      const room = rooms.get(code);
      if (!room) {
        socket.emit('left-room');
        return;
      }

      if (socket.id === room.hostId) {
        io.to(code).emit(
          'room-closed',
          'El creador cerró el documento. Todos los participantes han salido y los datos en RAM fueron eliminados.'
        );
        io.in(code).socketsLeave(code);
        rooms.delete(code);
      } else {
        releaseUserLocks(room, socket.id);
        room.users.delete(socket.id);
        socket.leave(code);
        socket.emit('left-room');
        io.to(code).emit('users-updated', Array.from(room.users.values()));
        io.to(code).emit('locks-updated', Array.from(room.locks.values()));
      }
      currentRoom = null;
    });

    socket.on('disconnect', () => {
      killUserPython(socket.id);
      if (!currentRoom) return;
      const room = rooms.get(currentRoom);
      if (!room) return;

      if (socket.id === room.hostId) {
        io.to(currentRoom).emit(
          'room-closed',
          'El creador cerró la sesión. Todos los archivos en RAM fueron eliminados.'
        );
        io.in(currentRoom).socketsLeave(currentRoom);
        rooms.delete(currentRoom);
      } else {
        releaseUserLocks(room, socket.id);
        room.users.delete(socket.id);
        io.to(currentRoom).emit('users-updated', Array.from(room.users.values()));
        io.to(currentRoom).emit('locks-updated', Array.from(room.locks.values()));
      }
    });
  });

  server.listen(PORT, '0.0.0.0', () => {
    try {
      const bonjour = new Bonjour();
      bonjour.publish({ name: 'CollabLAN', type: 'https', port: PORT, host: 'collab.local' });
    } catch (_err) {}

    console.log('==========================================================');
    console.log(` CollabLAN UAEMéx (HTTPS Dinámico en RAM) listo en ${os.hostname()}`);
    console.log(
      ` Python LAN: ${
        initialPy
          ? `${[initialPy.cmd, ...initialPy.prefixArgs].join(' ')} (Detectado)`
          : 'No detectado en PATH (se reintentará al ejecutar)'
      }`
    );
    console.log(` Local:      https://localhost:${PORT}`);
    console.log(` Nombre LAN: https://collab.local:${PORT}`);
    detectedIPs.forEach((iface) => {
      console.log(` Red (${iface.name}): https://${iface.address}:${PORT}`);
    });
    console.log('==========================================================');
  });
}

startServer();