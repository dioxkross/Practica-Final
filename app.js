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

// ==========================================
// 1. CONFIGURACIÓN
// ==========================================
let map;
let currentMarker = null;
let puntosGuardados = leerStorage("bitacoraRutaSegura", []);
let coordenadasActuales = { lat: null, lng: null };
let capaPines = null;
let lineaRuta = null;
let rastroMigas = [];
let polilineaRastro = null;
let watchId = null;
let fotoBase64 = null;

const ICONOS_MAPEO = {
    "arbol": "🌳", "agua": "💧", "peligro": "⚠️",
    "refugio": "🏠", "vista": "📸", "bandera": "🚩", "sos": "🆘"
};

// ==========================================
// 2. MAPA (Leaflet), GPS Y RASTRO
// ==========================================
function initMap() {
    map = L.map("map", {
        dragging: true, zoomControl: false, scrollWheelZoom: true,
        doubleClickZoom: true, touchZoom: true
    }).setView([19.4326, -99.1332], 13);

    // 🔥 OpenStreetMap (El CSS le aplica el filtro oscuro)
    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
        maxZoom: 19, crossOrigin: true,
        attribution: "© OpenStreetMap contributors",
        errorTileUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='
    }).addTo(map);

    setTimeout(() => { map.invalidateSize(); }, 500);
    capaPines = L.layerGroup().addTo(map);

    const iconoUbicacion = L.divIcon({
        className: 'custom-marker',
        html: '<div style="background-color: #3b82f6; width: 20px; height: 20px; border-radius: 50%; border: 4px solid white; box-shadow: 0 0 10px rgba(59, 130, 246, 0.8);"></div>',
        iconSize: [20, 20], iconAnchor: [10, 10]
    });

    currentMarker = L.marker([19.4326, -99.1332], { icon: iconoUbicacion }).addTo(map);
    iniciarGPS(true);
}

function procesarPosicion(position) {
    const { latitude, longitude } = position.coords;
    const primeraVez = !coordenadasActuales.lat;
    coordenadasActuales = { lat: latitude, lng: longitude };

    if (currentMarker) currentMarker.setLatLng([latitude, longitude]);
    if (primeraVez) map.setView([latitude, longitude], 16);

    // Rastro punteado
    rastroMigas.push([latitude, longitude]);
    if (rastroMigas.length > 500) rastroMigas.shift();

    if (!polilineaRastro) {
        polilineaRastro = L.polyline(rastroMigas, { color: '#3b82f6', weight: 4, opacity: 0.6, dashArray: '5, 10' }).addTo(map);
    } else {
        polilineaRastro.setLatLngs(rastroMigas);
    }

    document.getElementById("gps-precision").textContent = `🎯 GPS Listo: ±${Math.round(position.coords.accuracy)}m`;
    document.getElementById("gps-panel").className = "gps-panel good";

    if (primeraVez) actualizarClima();
    renderizarBitacora();
}

function iniciarGPS(altaPrecision) {
    if (!navigator.geolocation) return;
    if (watchId !== null) navigator.geolocation.clearWatch(watchId);
    const opciones = altaPrecision
        ? { enableHighAccuracy: true, maximumAge: 0, timeout: 10000 }
        : { enableHighAccuracy: false, maximumAge: 15000, timeout: 15000 };
    watchId = navigator.geolocation.watchPosition(procesarPosicion, (e)=>console.warn(e), opciones);
}

function centrarGPS() {
    if (coordenadasActuales.lat) map.setView([coordenadasActuales.lat, coordenadasActuales.lng], 18);
    else mostrarToast("Buscando GPS...", "error");
}

// ==========================================
// 3. BITÁCORA
// ==========================================
function renderizarBitacora() {
    const lista = document.getElementById("lista-bitacora");
    lista.innerHTML = "";
    if (capaPines) capaPines.clearLayers();

    if (puntosGuardados.length === 0) {
        lista.innerHTML = `<p style="text-align:center; color:#94a3b8; margin-top:20px;">No hay puntos registrados aún.</p>`;
        return;
    }

    puntosGuardados.slice().reverse().forEach((punto) => {
        const card = document.createElement("div");
        card.className = `card-bitacora ${punto.sincronizado ? '' : 'pendiente'}`;

        let distanciaTexto = "Calculando...";
        if (coordenadasActuales.lat) {
            const km = distanciaKm(coordenadasActuales.lat, coordenadasActuales.lng, punto.lat, punto.lng);
            distanciaTexto = `a ${km.toFixed(2)} km`;
        }

        const fechaObj = new Date(punto.fecha);
        const fechaStr = fechaObj.toLocaleDateString('es-MX', { day: '2-digit', month: '2-digit' });
        const horaStr = fechaObj.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
        const emoji = ICONOS_MAPEO[punto.icono] || "📍";
        const badge = punto.sincronizado ? '<span class="badge">☁️ Sincronizado</span>' : '<span class="badge pendiente">⏳ Pendiente</span>';
        
        card.innerHTML = `
            ${punto.foto ? `<img src="${punto.foto}">` : `<div style="height: 100px; background: #1e293b; border-radius: 10px; display:flex; align-items:center; justify-content:center; font-size: 3rem; margin-bottom:10px;">${emoji}</div>`}
            <h3>${emoji} ${esc(punto.nombre)} ${badge}</h3>
            <p>📅 ${fechaStr} | ⏰ ${horaStr}</p>
            <p style="color: var(--primary); font-weight: 600;">📍 ${distanciaTexto}</p>
        `;

        lista.appendChild(card);

        // Pin en el mapa
        const elPin = L.divIcon({
            className: 'pin-custom',
            html: `<div style="font-size: 28px; filter: drop-shadow(0px 3px 3px rgba(0,0,0,0.5));">${emoji}</div>`,
            iconSize: [30, 30], iconAnchor: [15, 15]
        });
        L.marker([punto.lat, punto.lng], { icon: elPin }).addTo(capaPines);
    });
}

// ==========================================
// 4. CLIMA Y RED
// ==========================================
function actualizarEstadoRed() {
    const el = document.getElementById("status-conexion");
    if (navigator.onLine) {
        el.textContent = '🟢 GPS Activo';
        el.style.color = '#10b981';
    } else {
        el.textContent = '🔴 Modo Offline';
        el.style.color = '#ef4444';
    }
}
window.addEventListener("online", actualizarEstadoRed);
window.addEventListener("offline", actualizarEstadoRed);

async function actualizarClima() {
    if (!coordenadasActuales.lat || !navigator.onLine) return;
    try {
        const lat = coordenadasActuales.lat.toFixed(3);
        const lng = coordenadasActuales.lng.toFixed(3);
        const res = await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lng}&current=temperature_2m`);
        const data = await res.json();
        // Aquí puedes mostrar el clima en el header si lo deseas
    } catch (err) {}
}

// ==========================================
// 5. MODALES
// ==========================================
function abrirModalPunto() {
    if (!coordenadasActuales.lat) return mostrarToast("Esperando GPS...", "error");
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
}

document.getElementById("input-foto").addEventListener("change", (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
        const img = new Image();
        img.onload = () => {
            const canvas = document.createElement('canvas');
            const ctx = canvas.getContext('2d');
            const maxW = 400; 
            const scale = maxW / img.width;
            canvas.width = maxW; canvas.height = img.height * scale;
            ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
            fotoBase64 = canvas.toDataURL('image/jpeg', 0.6); 
            
            document.getElementById('foto-img').src = fotoBase64;
            document.getElementById('foto-img').style.display = 'block';
            document.getElementById('foto-texto').style.display = 'none';
        };
        img.src = ev.target.result;
    };
    reader.readAsDataURL(file);
});

function guardarPunto() {
    const titulo = document.getElementById("titulo-punto").value.trim();
    if (!titulo) return mostrarToast("Falta el nombre", "error");

    const nuevoPunto = {
        id: Date.now(),
        icono: "vista", // Icono por defecto
        nombre: titulo,
        lat: coordenadasActuales.lat,
        lng: coordenadasActuales.lng,
        fecha: new Date().toISOString(),
        foto: fotoBase64,
        sincronizado: false
    };

    puntosGuardados.push(nuevoPunto);
    guardarStorage("bitacoraRutaSegura", puntosGuardados);
    
    cerrarModal();
    renderizarBitacora();
}

function sincronizarDatos() {
    if (!navigator.onLine) return mostrarToast("Sin conexión", "error");
    mostrarToast("Sincronizando...");
    setTimeout(() => {
        puntosGuardados = puntosGuardados.map(p => ({ ...p, sincronizado: true }));
        guardarStorage("bitacoraRutaSegura", puntosGuardados);
        renderizarBitacora();
        mostrarToast("✅ Sincronizado");
    }, 1500);
}

function cambiarVista(id) {
    document.querySelectorAll('.vista').forEach(v => v.classList.remove('active'));
    document.getElementById(id).classList.add('active');
    if (id === 'vista-mapa' && map) setTimeout(() => map.invalidateSize(), 150);
}

// ==========================================
// UTILIDADES FINALES
// ==========================================
let toastTimeout;
function mostrarToast(mensaje, tipo = 'success') {
    const toast = document.getElementById('toast');
    toast.textContent = mensaje;
    toast.className = 'toast ' + tipo;
    void toast.offsetWidth;
    toast.classList.add('show');
    clearTimeout(toastTimeout);
    toastTimeout = setTimeout(() => toast.classList.remove('show'), 3000);
}

// Actualizar batería
async function actualizarBateria() {
    if ('getBattery' in navigator) {
        const battery = await navigator.getBattery();
        const update = () => document.getElementById('bateria-status').textContent = `🔋 ${Math.round(battery.level * 100)}%`;
        update();
        battery.addEventListener('levelchange', update);
    }
}

window.addEventListener("load", () => {
    initMap();
    renderizarBitacora();
    actualizarEstadoRed();
    actualizarBateria();
});