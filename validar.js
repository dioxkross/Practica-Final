// Validación de todo lo que llega del cliente. Nunca se confía en el navegador.
const ICONOS = ["arbol", "agua", "peligro", "refugio", "vista", "bandera", "sos"];
const RE_CODIGO = /^[A-Za-z0-9_-]{8,64}$/;
const RE_ID = /^[A-Za-z0-9_-]{1,64}$/;
const MAX_FOTO = 400_000; // caracteres del base64 (~300 KB de imagen)

function codigoValido(codigo) {
    return typeof codigo === "string" && RE_CODIGO.test(codigo);
}

// Devuelve el punto limpio, o null si es inválido.
function limpiarPunto(p) {
    if (!p || typeof p !== "object") return null;

    const id = String(p.id ?? "");
    if (!RE_ID.test(id)) return null;

    const nombre = typeof p.nombre === "string" ? p.nombre.trim() : "";
    if (nombre.length < 1 || nombre.length > 100) return null;

    const descripcion = typeof p.descripcion === "string" ? p.descripcion.trim().slice(0, 500) : "";

    const lat = Number(p.lat), lng = Number(p.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
    if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;

    const fecha = new Date(p.fecha);
    if (Number.isNaN(fecha.getTime())) return null;

    let foto = null;
    if (p.foto) {
        if (typeof p.foto !== "string" || p.foto.length > MAX_FOTO) return null;
        if (!/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(p.foto)) return null;
        foto = p.foto;
    }

    const icono = ICONOS.includes(p.icono) ? p.icono : "vista";

    // Edición y borrado: gana la versión con "actualizado" más reciente; borrar = marcar eliminado
    const actualizado = p.actualizado ? new Date(p.actualizado) : fecha;
    if (Number.isNaN(actualizado.getTime())) return null;
    const eliminado = p.eliminado === true;
    if (eliminado) foto = null;

    return { id, nombre, descripcion, icono, lat, lng, fecha: fecha.toISOString(), foto, actualizado: actualizado.toISOString(), eliminado };
}

module.exports = { codigoValido, limpiarPunto, ICONOS };
