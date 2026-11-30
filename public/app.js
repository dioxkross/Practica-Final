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

    puntosGuardados.forEach((punto) => {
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

    if (puntosGuardados.length === 0) {
        lista.innerHTML = `<p style="text-align:center; color:#94a3b8; margin-top:20px;">No hay puntos registrados aún.</p>`;
        return;
    }

    puntosGuardados.slice().reverse().forEach((punto) => {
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

async function actualizarClima() {
    if (!tieneGPS() || !navigator.onLine) return;
    try {
        const lat = coordenadasActuales.lat.toFixed(3);
        const lng = coordenadasActuales.lng.toFixed(3);
        const res = await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lng}&current=temperature_2m`);
        const data = await res.json();
        // Antes la respuesta se descargaba y se tiraba; ahora se muestra en el encabezado
        if (data && data.current && typeof data.current.temperature_2m === "number") {
            temperaturaActual = Math.round(data.current.temperature_2m);
            actualizarEstadoRed();
        }
    } catch (err) { /* sin clima, no pasa nada */ }
}

// ==========================================
// 5. MODALES
// ==========================================
function abrirModalPunto() {
    if (!tieneGPS()) return mostrarToast("Esperando GPS...", "error");
    document.getElementById("modal-punto").classList.remove("hidden");
    document.getElementById("gps-punto").textContent = `${coordenadasActuales.lat.toFixed(6)}, ${coordenadasActuales.lng.toFixed(6)}`;
}

function cerrarModal() {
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
    const titulo = document.getElementById("titulo-punto").value.trim();
    if (!titulo) return mostrarToast("Falta el nombre", "error");
    if (!tieneGPS()) return mostrarToast("Esperando GPS...", "error");

    const nuevoPunto = {
        id: Date.now().toString(36) + Math.random().toString(36).slice(2, 8), // único entre dispositivos
        icono: "vista", // Icono por defecto
        nombre: titulo,
        descripcion: document.getElementById("desc-punto").value.trim(), // antes se perdía
        lat: coordenadasActuales.lat,
        lng: coordenadasActuales.lng,
        fecha: new Date().toISOString(),
        foto: fotoBase64,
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
            if (!locales.has(id)) deOtros++;
            locales.set(id, { ...sp, sincronizado: true });
        });
        puntosGuardados = Array.from(locales.values()).sort((a, b) => String(a.fecha).localeCompare(String(b.fecha)));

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
    actualizarEstadoRed();
    actualizarBateria();
    iniciarGPS(true); // el GPS arranca aunque el mapa falle
});
