// ==========================================
// 0. UTILIDADES
// ==========================================
function leerStorage(clave, porDefecto) {
    try {
        const valor = localStorage.getItem(clave);
        return valor ? JSON.parse(valor) : porDefecto;
    } catch (err) { return porDefecto; }
}

function guardarStorage(clave, valor) {
    try {
        localStorage.setItem(clave, JSON.stringify(valor));
        return true;
    } catch (err) { return false; }
}

function esc(texto) {
    const d = document.createElement("div");
    d.textContent = texto ?? "";
    return d.innerHTML;
}

function distanciaKm(lat1, lng1, lat2, lng2) {
    const R = 6371;
    const dLat = (lat2 - lat1) * Math.PI / 180;
    const dLon = (lng2 - lng1) * Math.PI / 180;
    const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) * Math.sin(dLon / 2) ** 2;
    return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function tieneGPS() {
    return coordenadasActuales.lat !== null && coordenadasActuales.lng !== null;
}

// ==========================================
// 1. CONFIGURACIÓN
// ==========================================
const CLAVE_STORAGE = "bitacoraRutaSegura";
const CLAVE_CODIGO = "codigoSyncRutaSegura";
const API_BASE = ""; // mismo origen que la página. Si el servidor está en otro dominio: "https://mi-api.onrender.com"
let sincronizando = false;
const VISTA_INICIAL = [19.4326, -99.1332]; // Solo mientras llega el primer GPS

let map = null;
let currentMarker = null;
let puntosGuardados = leerStorage(CLAVE_STORAGE, []);
let coordenadasActuales = { lat: null, lng: null };
let capaPines = null;
let rastroMigas = [];
let polilineaRastro = null;
let watchId = null;
let fotoBase64 = null;
let temperaturaActual = null;
let erroresTiles = 0;

const ICONOS_MAPEO = {
    "arbol": "🌳", "agua": "💧", "peligro": "⚠️",
    "refugio": "🏠", "vista": "📸", "bandera": "🚩", "sos": "🆘"
};

// ==========================================
// 2. MAPA (Leaflet), GPS Y RASTRO
// ==========================================
function mostrarErrorMapa(mensaje) {
    const cont = document.getElementById("map");
    cont.innerHTML = `<div style="height:100%;display:flex;align-items:center;justify-content:center;
        text-align:center;padding:30px;color:#fca5a5;font-weight:600;line-height:1.5;">${mensaje}</div>`;
}

function initMap() {
    // Si el CDN de Leaflet no cargó (sin internet en la primera visita, bloqueo, etc.)
    // antes se rompía todo con "L is not defined". Ahora se avisa claramente.
    if (typeof L === "undefined") {
        mostrarErrorMapa("⚠️ No se pudo cargar la librería del mapa (Leaflet).<br>Revisa tu conexión a internet y recarga la página.");
        return false;
    }

    map = L.map("map", {
        zoomControl: false, attributionControl: true
    }).setView(VISTA_INICIAL, 13);

    const capaBase = L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
        maxZoom: 19,
        crossOrigin: true,
        attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
    }).addTo(map);

    // Diagnóstico: si los mosaicos fallan, el usuario lo sabe en vez de ver un mapa vacío
    capaBase.on("tileerror", () => {
        erroresTiles++;
        if (erroresTiles === 5) {
            mostrarToast(navigator.onLine
                ? "No se pueden cargar los mosaicos del mapa"
                : "Sin internet: solo se ven zonas ya visitadas", "error");
        }
    });
    capaBase.on("tileload", () => { erroresTiles = 0; });

    capaPines = L.layerGroup().addTo(map);

    const iconoUbicacion = L.divIcon({
        className: "custom-marker",
        html: '<div style="background-color:#3b82f6;width:20px;height:20px;border-radius:50%;border:4px solid white;box-shadow:0 0 10px rgba(59,130,246,0.8);"></div>',
        iconSize: [20, 20], iconAnchor: [10, 10]
    });
    currentMarker = L.marker(VISTA_INICIAL, { icon: iconoUbicacion, zIndexOffset: 1000 }).addTo(map);

    // Leaflet calcula su tamaño al crearse; si el contenedor cambia después
    // (barra del navegador, rotación, cambio de vista) hay que avisarle.
    if (typeof ResizeObserver !== "undefined") {
        new ResizeObserver(() => map.invalidateSize()).observe(document.getElementById("map"));
    }
    setTimeout(() => map.invalidateSize(), 300);

    renderizarPines();
    return true;
}

function procesarPosicion(position) {
    const { latitude, longitude, accuracy } = position.coords;
    const primeraVez = !tieneGPS();
    coordenadasActuales = { lat: latitude, lng: longitude };
    ultimaPrecision = accuracy;
    registrarRuta(position);

    if (map) {
        if (currentMarker) currentMarker.setLatLng([latitude, longitude]);
        if (primeraVez) map.setView([latitude, longitude], 16);

        rastroMigas.push([latitude, longitude]);
        if (rastroMigas.length > 500) rastroMigas.shift();

        if (!polilineaRastro) {
            polilineaRastro = L.polyline(rastroMigas, { color: "#3b82f6", weight: 4, opacity: 0.6, dashArray: "5, 10" }).addTo(map);
        } else {
            polilineaRastro.setLatLngs(rastroMigas);
        }
    }

    document.getElementById("gps-precision").textContent = `🎯 GPS Listo: ±${Math.round(accuracy)}m`;
    document.getElementById("gps-panel").className = "gps-panel good";

    if (primeraVez) actualizarClima();
    // Ya NO se reconstruye toda la bitácora y los pines en cada lectura del GPS
    // (antes se hacía cada segundo, borrando y recreando fotos y marcadores).
}

function errorGPS(err) {
    const panel = document.getElementById("gps-panel");
    const texto = document.getElementById("gps-precision");
    console.warn("GPS:", err);
    if (err.code === 1) {
        texto.textContent = "🚫 Permiso de ubicación denegado";
        panel.className = "gps-panel bad";
    } else if (err.code === 2) {
        texto.textContent = "📡 Ubicación no disponible";
        panel.className = "gps-panel bad";
    } else if (!tieneGPS()) {
        texto.textContent = "🎯 Buscando señal...";
    }
}

function iniciarGPS(altaPrecision) {
    if (!navigator.geolocation) {
        errorGPS({ code: 2, message: "Geolocalización no soportada" });
        return;
    }
    // La geolocalización SOLO funciona en HTTPS o localhost (no en http:// ni file://)
    if (!window.isSecureContext) {
        document.getElementById("gps-precision").textContent = "🔒 El GPS requiere HTTPS";
        document.getElementById("gps-panel").className = "gps-panel bad";
        mostrarToast("Abre la app desde HTTPS o localhost para usar el GPS", "error");
        return;
    }
    if (watchId !== null) navigator.geolocation.clearWatch(watchId);
    const opciones = altaPrecision
        ? { enableHighAccuracy: true, maximumAge: 0, timeout: 20000 }
        : { enableHighAccuracy: false, maximumAge: 15000, timeout: 15000 };
    watchId = navigator.geolocation.watchPosition(procesarPosicion, errorGPS, opciones);
}

function centrarGPS() {
    if (!map) return mostrarToast("El mapa no está disponible", "error");
    if (tieneGPS()) map.setView([coordenadasActuales.lat, coordenadasActuales.lng], 18);
    else mostrarToast("Buscando GPS...", "error");
}

// ==========================================
// 3. PINES Y BITÁCORA
// ==========================================
function renderizarPines() {
    if (!map || !capaPines) return;
    capaPines.clearLayers();

    puntosGuardados.filter(p => !p.eliminado).forEach((punto) => {
        const emoji = ICONOS_MAPEO[punto.icono] || "📍";
        const elPin = L.divIcon({
            className: "pin-custom",
            html: `<div style="font-size:28px;filter:drop-shadow(0px 3px 3px rgba(0,0,0,0.5));">${emoji}</div>`,
            iconSize: [30, 30], iconAnchor: [15, 15]
        });
        const popup = `<strong>${esc(punto.nombre)}</strong>` +
            (punto.descripcion ? `<br>${esc(punto.descripcion)}` : "");
        L.marker([punto.lat, punto.lng], { icon: elPin }).bindPopup(popup).addTo(capaPines);
    });
}

function renderizarBitacora() {
    const lista = document.getElementById("lista-bitacora");
    lista.innerHTML = "";

    const visibles = puntosGuardados.filter(p => !p.eliminado);
    if (visibles.length === 0) {
        lista.innerHTML = `<p style="text-align:center; color:#94a3b8; margin-top:20px;">No hay puntos registrados aún.</p>`;
        return;
    }

    visibles.slice().reverse().forEach((punto) => {
        const card = document.createElement("div");
        card.className = `card-bitacora ${punto.sincronizado ? "" : "pendiente"}`;

        let distanciaTexto = "Calculando...";
        if (tieneGPS()) {
            const km = distanciaKm(coordenadasActuales.lat, coordenadasActuales.lng, punto.lat, punto.lng);
            distanciaTexto = `a ${km.toFixed(2)} km`;
        }

        const fechaObj = new Date(punto.fecha);
        const fechaStr = fechaObj.toLocaleDateString("es-MX", { day: "2-digit", month: "2-digit" });
        const horaStr = fechaObj.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
        const emoji = ICONOS_MAPEO[punto.icono] || "📍";
        const badge = punto.sincronizado ? '<span class="badge">☁️ Sincronizado</span>' : '<span class="badge pendiente">⏳ Pendiente</span>';

        card.innerHTML = `
            ${punto.foto ? `<img src="${esc(punto.foto)}" alt="Evidencia">` : `<div style="height:100px;background:#1e293b;border-radius:10px;display:flex;align-items:center;justify-content:center;font-size:3rem;margin-bottom:10px;">${emoji}</div>`}
            <h3><span>${emoji} ${esc(punto.nombre)}</span> ${badge}</h3>
            ${punto.descripcion ? `<p>📝 ${esc(punto.descripcion)}</p>` : ""}
            <p>📅 ${fechaStr} | ⏰ ${horaStr}</p>
            <p style="color: var(--primary); font-weight: 600;">📍 ${distanciaTexto}</p>
            <div class="acciones-card"><button type="button" onclick="editarPunto('${punto.id}')">✏️ Editar</button><button type="button" class="borrar" onclick="borrarPunto('${punto.id}')">🗑️ Borrar</button></div>
        `;
        lista.appendChild(card);
    });

    const pendientes = puntosGuardados.filter(p => !p.sincronizado).length;
    document.getElementById("sync-status").textContent = pendientes
        ? `${pendientes} punto(s) pendiente(s) de sincronizar.`
        : "Todos los datos guardados localmente.";
}

// ==========================================
// 4. CLIMA Y RED
// ==========================================
function actualizarEstadoRed() {
    const el = document.getElementById("status-conexion");
    if (navigator.onLine) {
        el.textContent = "🟢 GPS Activo" + (temperaturaActual !== null ? ` · ${temperaturaActual}°C` : "");
        el.style.color = "#10b981";
    } else {
        el.textContent = "🔴 Modo Offline";
        el.style.color = "#ef4444";
    }
}
window.addEventListener("online", actualizarEstadoRed);
window.addEventListener("offline", actualizarEstadoRed);

// ==========================================
// 5. MODALES
// ==========================================
function abrirModalPunto() {
    if (!tieneGPS()) return mostrarToast("Esperando GPS...", "error");
    editandoId = null; iconoElegido = "vista"; prepararModal("📍 Nuevo Punto", true);
    document.getElementById("modal-punto").classList.remove("hidden");
    document.getElementById("gps-punto").textContent = `${coordenadasActuales.lat.toFixed(6)}, ${coordenadasActuales.lng.toFixed(6)}`;
}

function cerrarModal() {
    editandoId = null;
    document.getElementById("modal-punto").classList.add("hidden");
    fotoBase64 = null;
    document.getElementById("foto-img").style.display = "none";
    document.getElementById("foto-texto").style.display = "block";
    document.getElementById("titulo-punto").value = "";
    document.getElementById("desc-punto").value = "";
    document.getElementById("input-foto").value = ""; // permite volver a elegir la misma foto
}

document.getElementById("input-foto").addEventListener("change", (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
        const img = new Image();
        img.onload = () => {
            const canvas = document.createElement("canvas");
            const ctx = canvas.getContext("2d");
            const maxW = 400;
            const scale = Math.min(1, maxW / img.width); // nunca agrandar
            canvas.width = Math.round(img.width * scale);
            canvas.height = Math.round(img.height * scale);
            ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
            fotoBase64 = canvas.toDataURL("image/jpeg", 0.6);

            document.getElementById("foto-img").src = fotoBase64;
            document.getElementById("foto-img").style.display = "block";
            document.getElementById("foto-texto").style.display = "none";
        };
        img.onerror = () => mostrarToast("No se pudo leer la imagen", "error");
        img.src = ev.target.result;
    };
    reader.readAsDataURL(file);
});

function guardarPunto() {
    if (editandoId) return guardarEdicion();
    const titulo = document.getElementById("titulo-punto").value.trim();
    if (!titulo) return mostrarToast("Falta el nombre", "error");
    if (!tieneGPS()) return mostrarToast("Esperando GPS...", "error");

    const nuevoPunto = {
        id: Date.now().toString(36) + Math.random().toString(36).slice(2, 8), // único entre dispositivos
        icono: iconoElegido,
        nombre: titulo,
        descripcion: document.getElementById("desc-punto").value.trim(), // antes se perdía
        lat: coordenadasActuales.lat,
        lng: coordenadasActuales.lng,
        fecha: new Date().toISOString(),
        foto: fotoBase64,
        actualizado: new Date().toISOString(),
        eliminado: false,
        sincronizado: false
    };

    puntosGuardados.push(nuevoPunto);
    if (!guardarStorage(CLAVE_STORAGE, puntosGuardados)) {
        // Antes fallaba en silencio (almacenamiento lleno) y el punto se perdía al recargar
        puntosGuardados.pop();
        return mostrarToast("Almacenamiento lleno: no se pudo guardar", "error");
    }

    cerrarModal();
    renderizarPines();
    renderizarBitacora();
    mostrarToast("✅ Punto guardado");
}

// ----- Código de sincronización: identifica "tu grupo de dispositivos" -----
function generarCodigo() {
    // Sin caracteres ambiguos (0/O, 1/I/l) para poder dictarlo o teclearlo en otro aparato
    const alfabeto = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
    const bytes = crypto.getRandomValues(new Uint8Array(12));
    return Array.from(bytes, b => alfabeto[b % alfabeto.length]).join("");
}

function obtenerCodigo() {
    let codigo = null;
    try { codigo = localStorage.getItem(CLAVE_CODIGO); } catch (e) {}
    if (!codigo) {
        codigo = generarCodigo();
        try { localStorage.setItem(CLAVE_CODIGO, codigo); } catch (e) {}
    }
    return codigo;
}

function mostrarCodigo() {
    document.getElementById("codigo-sync").textContent = obtenerCodigo();
}

async function copiarCodigo() {
    try {
        await navigator.clipboard.writeText(obtenerCodigo());
        mostrarToast("Código copiado");
    } catch (e) {
        mostrarToast("Cópialo a mano: " + obtenerCodigo(), "error");
    }
}

function cambiarCodigo() {
    const entrada = prompt("Escribe el código de tu otro dispositivo.\nTus puntos se unirán a los de ese código:");
    if (entrada === null) return;
    const nuevo = entrada.trim().toUpperCase();
    if (!/^[A-Z0-9_-]{8,64}$/.test(nuevo)) return mostrarToast("Código inválido (mínimo 8 letras o números)", "error");
    try { localStorage.setItem(CLAVE_CODIGO, nuevo); } catch (e) {}
    // Los puntos de este aparato deben subirse también al nuevo código
    puntosGuardados = puntosGuardados.map(p => ({ ...p, sincronizado: false }));
    guardarStorage(CLAVE_STORAGE, puntosGuardados);
    mostrarCodigo();
    renderizarBitacora();
    sincronizarDatos();
}

// ----- Sincronización real con el servidor -----
async function fetchConTimeout(url, opciones, ms) {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), ms);
    try { return await fetch(url, { ...opciones, signal: ctrl.signal }); }
    finally { clearTimeout(t); }
}

async function sincronizarDatos() {
    if (!navigator.onLine) return mostrarToast("Sin conexión", "error");
    if (sincronizando) return;
    sincronizando = true;
    const boton = document.getElementById("btn-sync");
    boton.disabled = true;
    mostrarToast("Sincronizando... el servidor puede tardar hasta 1 min en despertar");

    try {
        const pendientes = puntosGuardados.filter(p => !p.sincronizado);
        const resp = await fetchConTimeout(`${API_BASE}/api/sync`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ codigo: obtenerCodigo(), puntos: pendientes })
        }, 90000);

        const data = await resp.json().catch(() => ({}));
        if (!resp.ok || !data.ok) throw new Error(data.error || `Error ${resp.status}`);

        // Mezclar: lo que está en el servidor manda y queda marcado como sincronizado;
        // lo local que el servidor rechazó o aún no tiene sigue como pendiente.
        const locales = new Map(puntosGuardados.map(p => [String(p.id), p]));
        let deOtros = 0;
        data.puntos.forEach(sp => {
            const id = String(sp.id);
            const local = locales.get(id);
            if (!local && !sp.eliminado) deOtros++;
            // Si el usuario editó/borró mientras sincronizaba, su cambio (más nuevo) se conserva como pendiente
            if (local && !local.sincronizado && (local.actualizado || local.fecha) > sp.actualizado) return;
            locales.set(id, { ...sp, sincronizado: true });
        });
        puntosGuardados = Array.from(locales.values())
            .filter(p => !(p.eliminado && p.sincronizado))
            .sort((a, b) => String(a.fecha).localeCompare(String(b.fecha)));

        if (!guardarStorage(CLAVE_STORAGE, puntosGuardados)) {
            mostrarToast("Sincronizado, pero no hay espacio para guardar todo en este aparato", "error");
        } else {
            let msg = "✅ Sincronizado";
            if (deOtros) msg += ` · ${deOtros} punto(s) de otros dispositivos`;
            if (data.rechazados) msg += ` · ${data.rechazados} rechazado(s)`;
            mostrarToast(msg);
        }
        renderizarPines();
        renderizarBitacora();
    } catch (err) {
        console.warn("Sync:", err);
        mostrarToast(err.name === "AbortError" ? "El servidor tardó demasiado, intenta de nuevo" : "No se pudo sincronizar: " + err.message, "error");
    } finally {
        sincronizando = false;
        boton.disabled = false;
    }
}

function cambiarVista(id) {
    document.querySelectorAll(".vista").forEach(v => v.classList.remove("active"));
    document.getElementById(id).classList.add("active");
    if (id === "vista-mapa" && map) setTimeout(() => map.invalidateSize(), 150);
    if (id === "vista-bitacora") renderizarBitacora(); // distancias actualizadas al abrir
}

// ==========================================
// UTILIDADES FINALES
// ==========================================
let toastTimeout;
function mostrarToast(mensaje, tipo = "success") {
    const toast = document.getElementById("toast");
    toast.textContent = mensaje;
    toast.className = "toast " + tipo;
    void toast.offsetWidth;
    toast.classList.add("show");
    clearTimeout(toastTimeout);
    toastTimeout = setTimeout(() => toast.classList.remove("show"), 3000);
}

async function actualizarBateria() {
    try {
        if ("getBattery" in navigator) {
            const battery = await navigator.getBattery();
            const update = () => document.getElementById("bateria-status").textContent = `🔋 ${Math.round(battery.level * 100)}%`;
            update();
            battery.addEventListener("levelchange", update);
        }
    } catch (err) { /* no soportado */ }
}

window.addEventListener("load", () => {
    try { initMap(); } catch (err) {
        console.error("Error al iniciar el mapa:", err);
        mostrarErrorMapa("⚠️ Error al iniciar el mapa. Recarga la página.");
    }
    mostrarCodigo();
    renderizarBitacora();
    iniciarExtras();
    actualizarEstadoRed();
    actualizarBateria();
    iniciarGPS(true); // el GPS arranca aunque el mapa falle
});

// ==========================================
// 6. EDITAR / BORRAR PUNTOS E ICONOS
// ==========================================
let editandoId = null;
let iconoElegido = "vista";
let ultimaPrecision = null;

function prepararModal(titulo, nuevo) {
    document.getElementById("modal-titulo").textContent = titulo;
    document.querySelector("#modal-punto .gps-info").style.display = nuevo ? "" : "none";
    const cont = document.getElementById("selector-icono");
    cont.innerHTML = Object.entries(ICONOS_MAPEO).map(([k, e]) =>
        `<button type="button" class="${k === iconoElegido ? "sel" : ""}" data-i="${k}" aria-label="${k}">${e}</button>`).join("");
    cont.onclick = (ev) => {
        const b = ev.target.closest("button"); if (!b) return;
        iconoElegido = b.dataset.i;
        cont.querySelectorAll("button").forEach(x => x.classList.toggle("sel", x === b));
    };
}

function editarPunto(id) {
    const p = puntosGuardados.find(x => String(x.id) === String(id));
    if (!p) return;
    editandoId = p.id; iconoElegido = p.icono || "vista"; fotoBase64 = null;
    prepararModal("✏️ Editar punto", false);
    document.getElementById("titulo-punto").value = p.nombre;
    document.getElementById("desc-punto").value = p.descripcion || "";
    const img = document.getElementById("foto-img");
    img.style.display = p.foto ? "block" : "none";
    if (p.foto) img.src = p.foto;
    document.getElementById("foto-texto").style.display = p.foto ? "none" : "block";
    document.getElementById("modal-punto").classList.remove("hidden");
}

function guardarEdicion() {
    const p = puntosGuardados.find(x => x.id === editandoId);
    const titulo = document.getElementById("titulo-punto").value.trim();
    if (!p || !titulo) return mostrarToast("Falta el nombre", "error");
    Object.assign(p, {
        nombre: titulo, descripcion: document.getElementById("desc-punto").value.trim(), icono: iconoElegido,
        foto: fotoBase64 || p.foto, actualizado: new Date().toISOString(), sincronizado: false
    });
    guardarStorage(CLAVE_STORAGE, puntosGuardados);
    cerrarModal(); renderizarPines(); renderizarBitacora();
    mostrarToast("✅ Punto actualizado");
}

function borrarPunto(id) {
    const p = puntosGuardados.find(x => String(x.id) === String(id));
    if (!p || !confirm(`¿Borrar "${p.nombre}"?`)) return;
    Object.assign(p, { eliminado: true, foto: null, actualizado: new Date().toISOString(), sincronizado: false });
    guardarStorage(CLAVE_STORAGE, puntosGuardados);
    renderizarPines(); renderizarBitacora();
    mostrarToast("Punto borrado. Se quitará de tus otros dispositivos al sincronizar.");
}

// ==========================================
// 7. BOTÓN SOS
// ==========================================
function mensajeSOS() {
    const c = coordenadasActuales;
    const lugar = tieneGPS()
        ? `https://maps.google.com/?q=${c.lat.toFixed(6)},${c.lng.toFixed(6)} (±${Math.round(ultimaPrecision || 0)} m)`
        : "ubicación desconocida (sin señal GPS)";
    const bat = document.getElementById("bateria-status").textContent.replace("🔋", "").trim();
    return `🆘 Necesito ayuda. Estoy aquí: ${lugar}. Batería: ${bat}. ${new Date().toLocaleString("es-MX")} · enviado desde Ruta Segura`;
}

function abrirSOS() {
    document.getElementById("sos-mensaje").value = mensajeSOS();
    document.getElementById("sos-contacto").value = leerStorage("contactoSOS", "");
    document.getElementById("modal-sos").classList.remove("hidden");
}

async function enviarSOS(via) {
    const texto = document.getElementById("sos-mensaje").value;
    const num = document.getElementById("sos-contacto").value.replace(/\D/g, "");
    guardarStorage("contactoSOS", num);
    const t = encodeURIComponent(texto);
    if (via === "wa") window.open(`https://wa.me/${num}?text=${t}`, "_blank");
    else if (via === "sms") location.href = `sms:${num}${/iPhone|iPad/.test(navigator.userAgent) ? "&" : "?"}body=${t}`;
    else if (via === "share") {
        try { await navigator.share({ text: texto }); }
        catch (e) { try { await navigator.clipboard.writeText(texto); mostrarToast("Mensaje copiado"); } catch (e2) {} }
    } else if (via === "marcar") {
        if (!tieneGPS()) return mostrarToast("Esperando GPS...", "error");
        puntosGuardados.push({
            id: Date.now().toString(36) + Math.random().toString(36).slice(2, 8), icono: "sos", nombre: "SOS",
            descripcion: "Punto de emergencia", lat: coordenadasActuales.lat, lng: coordenadasActuales.lng,
            fecha: new Date().toISOString(), actualizado: new Date().toISOString(), eliminado: false, foto: null, sincronizado: false
        });
        guardarStorage(CLAVE_STORAGE, puntosGuardados);
        renderizarPines(); renderizarBitacora();
        mostrarToast("🆘 Punto SOS guardado. Sincroniza para que otros lo vean.");
    }
}

// ==========================================
// 8. GRABAR RUTAS (con exportación GPX)
// ==========================================
const CLAVE_RUTA = "rutaActivaRS", CLAVE_RUTAS = "rutasGuardadasRS";
let ruta = leerStorage(CLAVE_RUTA, null);
let polilineaGrab = null, relojRuta = null, wake = null;

async function pedirWake() { try { if ("wakeLock" in navigator) wake = await navigator.wakeLock.request("screen"); } catch (e) {} }
document.addEventListener("visibilitychange", () => { if (ruta && document.visibilityState === "visible") pedirWake(); });

function fmtTiempo(ms) {
    const s = Math.floor(ms / 1000), h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60);
    return [h, m, s % 60].map(n => String(n).padStart(2, "0")).join(":");
}

function actualizarHUD() {
    const hud = document.getElementById("hud-ruta"), btn = document.getElementById("btn-grabar");
    hud.classList.toggle("hidden", !ruta);
    btn.textContent = ruta ? "⏹️ Detener" : "⏺️ Grabar ruta";
    if (!ruta) return;
    hud.textContent = `⏺ ${(ruta.dist / 1000).toFixed(2)} km · ${fmtTiempo(Date.now() - ruta.inicio)} · ↑${Math.round(ruta.subida)} m`;
}

function dibujarRuta() {
    if (!map || !ruta) return;
    const ll = ruta.pts.map(p => [p[0], p[1]]);
    if (!polilineaGrab) polilineaGrab = L.polyline(ll, { color: "#ff4d7e", weight: 5 }).addTo(map);
    else polilineaGrab.setLatLngs(ll);
}

function alternarGrabacion() {
    if (ruta) return terminarRuta();
    if (!tieneGPS()) return mostrarToast("Esperando GPS...", "error");
    ruta = { inicio: Date.now(), pts: [], dist: 0, subida: 0 };
    guardarStorage(CLAVE_RUTA, ruta);
    pedirWake(); iniciarRelojRuta(); actualizarHUD();
    registrarRuta({ coords: { latitude: coordenadasActuales.lat, longitude: coordenadasActuales.lng, altitude: null, accuracy: 0 } });
    mostrarToast("⏺️ Grabando ruta");
}

function iniciarRelojRuta() { clearInterval(relojRuta); relojRuta = setInterval(actualizarHUD, 1000); }

function registrarRuta(pos) {
    if (!ruta) return;
    const { latitude: la, longitude: ln, altitude: al, accuracy: ac } = pos.coords;
    if (ac > 40) return; // lectura muy imprecisa
    const u = ruta.pts[ruta.pts.length - 1];
    if (u) {
        const d = distanciaKm(u[0], u[1], la, ln) * 1000;
        if (d < 8) return; // filtra el "temblor" del GPS parado
        ruta.dist += d;
        if (al != null && u[2] != null && al - u[2] >= 3) ruta.subida += al - u[2];
    }
    ruta.pts.push([la, ln, al == null ? null : Math.round(al), Date.now()]);
    guardarStorage(CLAVE_RUTA, ruta);
    dibujarRuta(); actualizarHUD();
}

function terminarRuta() {
    if (!confirm("¿Detener y guardar la ruta?")) return;
    clearInterval(relojRuta); if (wake) { wake.release().catch(() => {}); wake = null; }
    const r = ruta; ruta = null;
    try { localStorage.removeItem(CLAVE_RUTA); } catch (e) {}
    if (polilineaGrab) { map.removeLayer(polilineaGrab); polilineaGrab = null; }
    actualizarHUD();
    if (r.pts.length < 2) return mostrarToast("Ruta muy corta: no se guardó", "error");
    r.fin = Date.now();
    r.nombre = "Ruta " + new Date(r.inicio).toLocaleString("es-MX", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
    const todas = leerStorage(CLAVE_RUTAS, []); todas.push(r);
    if (!guardarStorage(CLAVE_RUTAS, todas)) mostrarToast("Sin espacio para guardar; solo se exportó el GPX", "error");
    descargarGPX(r);
    mostrarToast(`✅ ${(r.dist / 1000).toFixed(2)} km en ${fmtTiempo(r.fin - r.inicio)} · GPX descargado`);
}

function descargarGPX(r) {
    const pts = r.pts.map(p => `<trkpt lat="${p[0]}" lon="${p[1]}">${p[2] != null ? `<ele>${p[2]}</ele>` : ""}<time>${new Date(p[3]).toISOString()}</time></trkpt>`).join("");
    const gpx = `<?xml version="1.0" encoding="UTF-8"?><gpx version="1.1" creator="Ruta Segura" xmlns="http://www.topografix.com/GPX/1/1"><trk><name>${esc(r.nombre)}</name><trkseg>${pts}</trkseg></trk></gpx>`;
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([gpx], { type: "application/gpx+xml" }));
    a.download = r.nombre.replace(/[^\w-]+/g, "_") + ".gpx";
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

// ==========================================
// 9. CLIMA DETALLADO
// ==========================================
const CLAVE_CLIMA = "climaRutaSegura";
let climaActual = leerStorage(CLAVE_CLIMA, null);
const WMO = { 0: "☀️ Despejado", 1: "🌤️ Casi despejado", 2: "⛅ Parcialmente nublado", 3: "☁️ Nublado", 45: "🌫️ Niebla", 48: "🌫️ Niebla con escarcha",
    51: "🌦️ Llovizna", 53: "🌦️ Llovizna", 55: "🌦️ Llovizna fuerte", 61: "🌧️ Lluvia ligera", 63: "🌧️ Lluvia", 65: "🌧️ Lluvia fuerte",
    71: "🌨️ Nieve ligera", 73: "🌨️ Nieve", 75: "🌨️ Nieve fuerte", 80: "🌦️ Chubascos", 81: "🌧️ Chubascos", 82: "⛈️ Chubascos fuertes",
    95: "⛈️ Tormenta eléctrica", 96: "⛈️ Tormenta con granizo", 99: "⛈️ Tormenta con granizo" };

async function actualizarClima() {
    if (!tieneGPS() || !navigator.onLine) return;
    try {
        const lat = coordenadasActuales.lat.toFixed(3), lng = coordenadasActuales.lng.toFixed(3);
        const res = await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lng}` +
            "&current=temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,wind_speed_10m,wind_gusts_10m" +
            "&daily=sunrise,sunset,uv_index_max,precipitation_probability_max&timezone=auto&forecast_days=1");
        const d = await res.json();
        if (!d.current || typeof d.current.temperature_2m !== "number") return;
        climaActual = {
            t: Math.round(d.current.temperature_2m), sens: Math.round(d.current.apparent_temperature), hum: d.current.relative_humidity_2m,
            cod: d.current.weather_code, viento: Math.round(d.current.wind_speed_10m), rafagas: Math.round(d.current.wind_gusts_10m),
            lluvia: d.daily.precipitation_probability_max[0], uv: d.daily.uv_index_max[0],
            amanecer: d.daily.sunrise[0], atardecer: d.daily.sunset[0], hora: Date.now()
        };
        guardarStorage(CLAVE_CLIMA, climaActual);
        temperaturaActual = climaActual.t;
        actualizarEstadoRed(); aplicarTema();
    } catch (err) { /* sin clima, no pasa nada */ }
}

function avisosClima(c) {
    const a = [];
    if (c.cod >= 95) a.push("⛈️ Tormenta eléctrica: evita crestas y árboles aislados; busca refugio.");
    if (c.rafagas >= 50) a.push("💨 Ráfagas fuertes: precaución en zonas expuestas.");
    if (c.sens >= 35) a.push("🥵 Calor intenso: lleva agua extra y descansa a la sombra.");
    if (c.sens <= 2) a.push("🥶 Frío: abrígate, riesgo de hipotermia si te mojas.");
    if (c.lluvia >= 60) a.push("🌧️ Alta probabilidad de lluvia hoy: el terreno puede resbalar.");
    if (c.uv >= 8) a.push("🧴 Índice UV muy alto: protector solar y gorra.");
    return a;
}

function abrirClima() {
    const c = climaActual, cont = document.getElementById("clima-detalle");
    if (!c) cont.innerHTML = "<p>Aún no hay datos del clima. Se descargan al tener GPS e internet.</p>";
    else {
        const hm = d => new Date(d).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
        const luz = new Date(c.atardecer) - Date.now();
        const luzTxt = luz > 0 ? `${Math.floor(luz / 3600000)} h ${Math.floor(luz % 3600000 / 60000)} min de luz` : "ya anocheció";
        cont.innerHTML = `<p><strong>${esc(WMO[c.cod] || "—")}</strong> · ${c.t}°C (sensación ${c.sens}°C)</p>
            <p>💨 Viento ${c.viento} km/h · ráfagas ${c.rafagas} km/h</p>
            <p>💧 Humedad ${c.hum}% · lluvia hoy hasta ${c.lluvia}% · UV ${c.uv}</p>
            <p>🌅 ${hm(c.amanecer)} · 🌇 ${hm(c.atardecer)} — te quedan ${luzTxt}</p>
            ${avisosClima(c).map(x => `<p style="color:var(--amber)">${esc(x)}</p>`).join("")}
            <p style="font-size:.75rem">Actualizado ${hm(c.hora)}${navigator.onLine ? "" : " (sin conexión)"} · avisos orientativos, no sustituyen el pronóstico oficial.</p>`;
    }
    document.getElementById("modal-clima").classList.remove("hidden");
}

// ==========================================
// 10. TEMA SEGÚN LA HORA (amanecer, día, atardecer, noche)
// ==========================================
let modoTema = leerStorage("modoTemaRS", "auto");
const COLOR_TEMA = { dia: "#eef4ff", alba: "#2a1426", ocaso: "#2a1426", noche: "#070b1a" };

function faseDelDia() {
    const ahora = new Date(), min = 60000;
    let sol = null, luna = null;
    if (climaActual) { sol = new Date(climaActual.amanecer); luna = new Date(climaActual.atardecer); }
    if (!sol || isNaN(sol) || sol.toDateString() !== ahora.toDateString()) {
        sol = new Date(ahora); sol.setHours(7, 0, 0, 0); luna = new Date(ahora); luna.setHours(18, 30, 0, 0); // sin datos del clima
    }
    if (ahora >= sol - 30 * min && ahora < +sol + 60 * min) return "alba";
    if (ahora >= +sol + 60 * min && ahora < luna - 60 * min) return "dia";
    if (ahora >= luna - 60 * min && ahora < +luna + 30 * min) return "ocaso";
    return "noche";
}

function aplicarTema() {
    const fase = modoTema === "auto" ? faseDelDia() : modoTema;
    document.documentElement.dataset.tema = fase;
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.content = COLOR_TEMA[fase];
    document.getElementById("btn-tema").textContent = { auto: "🌓", dia: "☀️", noche: "🌙" }[modoTema];
}

function cambiarModoTema() {
    modoTema = { auto: "dia", dia: "noche", noche: "auto" }[modoTema];
    guardarStorage("modoTemaRS", modoTema);
    aplicarTema();
    mostrarToast({ auto: "Tema automático según la hora", dia: "Tema de día", noche: "Tema de noche" }[modoTema]);
}

function iniciarExtras() {
    if (climaActual) temperaturaActual = climaActual.t;
    aplicarTema(); setInterval(aplicarTema, 60000);
    setInterval(actualizarClima, 15 * 60000);
    if (ruta) { dibujarRuta(); iniciarRelojRuta(); pedirWake(); }
    actualizarHUD();
}
