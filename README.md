Colabora_LAN


## 1. Requisitos previos (solo en la PC Anfitriona)

* **Node.js** (v18 o superior).
* **Python 3** *(opcional, necesario únicamente para analizar y ejecutar archivos `.py` en la consola integrada)*.
* **Navegador web moderno** (Chrome, Edge, Firefox o Safari).

> **Nota para participantes:** Los alumnos o invitados **no necesitan instalar ningún programa**. 
Solo requieren estar conectados a la misma red local (Wi-Fi o Ethernet) que la computadora anfitriona y abrir la dirección IP desde su navegador.

---

## 2. Instalación

1. **Descarga o clona el repositorio:**
   ```bash
   git clone [https://github.com/JuanGerardoRojas/Colabora_LAN.git](https://github.com/JuanGerardoRojas/Colabora_LAN.git)
   cd Colabora_LAN
   ```

2. **Instala las dependencias del servidor Node.js:**
   ```bash
   npm install
   ```

3. *(Opcional)* **Configura un entorno virtual de Python con librerías científicas:**
   Si deseas que los participantes puedan importar `numpy`, `pandas` o `matplotlib` sin modificar el Python global del sistema, crea `.venv` en la raíz del proyecto:
   ```bash
   python -m venv .venv
   .venv\Scripts\pip install numpy pandas matplotlib
   ```

---

## 3. Ejecución y uso en red local

1. **Inicia el servidor desde la carpeta del proyecto:**
   ```bash
   node server.js
   ```

2. **Verifica las direcciones en la terminal:**
   El servidor generará un certificado HTTPS dinámico en RAM y mostrará las rutas disponibles:
   * Local: `https://localhost:3000`
   * Nombre LAN: `https://collab.local:3000`
   * Red local (ejemplo): `https://192.168.0.25:3000`

3. **Acepta el certificado local en el navegador:**
   Al tratarse de un certificado autofirmado para red local, el navegador mostrará una advertencia la primera vez. Selecciona **Configuración avanzada > Continuar al sitio**.

4. **Crea o únete a una sala:**
   * El **anfitrión** selecciona **Crear Nuevo Documento** para generar un **código PIN de 3 dígitos**.
   * Los **participantes** ingresan a la IP del anfitrión, escriben su nombre y colocan el código de 3 dígitos.

---

## 4. Estructura del proyecto

```text
Colabora_LAN/
├── server.js          # Servidor HTTPS dinámico, Socket.IO, AST linter y ejecutor Python en RAM
├── package.json       # Dependencias del proyecto (express, socket.io, selfsigned, bonjour-service)
└── public/
    ├── index.html     # Interfaz principal y barras contextuales por tipo de archivo
    ├── styles.css     # Estilos institucionales UAEMéx, hojas APA y resaltado de errores
    └── app.js         # Lógica colaborativa, bloqueo por línea, fórmulas y consola Python
```
