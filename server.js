const express = require("express");
const path = require("path");
const { crearAlmacen } = require("./almacen");
const { codigoValido, limpiarPunto } = require("./validar");

const PORT = process.env.PORT || 3000;
const MAX_PUNTOS_POR_SYNC = 200;

const app = express();
app.set("trust proxy", 1); // Render pone un proxy delante: así req.ip es la IP real
app.disable("x-powered-by");
app.use(express.json({ limit: "10mb" }));
app.use((req, res, next) => { res.set("X-Content-Type-Options", "nosniff"); next(); });

// ---------- Límite de peticiones simple (por IP, en memoria) ----------
const ventana = new Map();
function limitar(maxPorMinuto) {
    return (req, res, next) => {
        const ahora = Date.now();
        const reg = ventana.get(req.ip) || { inicio: ahora, n: 0 };
        if (ahora - reg.inicio > 60_000) { reg.inicio = ahora; reg.n = 0; }
        reg.n++;
        ventana.set(req.ip, reg);
        if (reg.n > maxPorMinuto) return res.status(429).json({ ok: false, error: "Demasiadas peticiones, espera un minuto." });
        next();
    };
}
setInterval(() => {
    const limite = Date.now() - 120_000;
    for (const [ip, r] of ventana) if (r.inicio < limite) ventana.delete(ip);
}, 60_000).unref();

const almacen = crearAlmacen();

// ---------- API ----------
app.get("/api/salud", (req, res) => res.json({ ok: true, almacenamiento: almacen.nombre }));

// Una sola llamada hace subir + bajar: guarda los puntos nuevos del cliente
// y devuelve TODOS los puntos de ese código (incluidos los de otros dispositivos).
app.post("/api/sync", limitar(60), async (req, res, next) => {
    try {
        const { codigo, puntos } = req.body || {};
        if (!codigoValido(codigo)) {
            return res.status(400).json({ ok: false, error: "Código de sincronización inválido (8 a 64 letras, números, - o _)." });
        }
        const recibidos = Array.isArray(puntos) ? puntos : [];
        if (recibidos.length > MAX_PUNTOS_POR_SYNC) {
            return res.status(413).json({ ok: false, error: `Máximo ${MAX_PUNTOS_POR_SYNC} puntos por sincronización.` });
        }

        const validos = [];
        let rechazados = 0;
        for (const p of recibidos) {
            const limpio = limpiarPunto(p);
            if (limpio) validos.push(limpio); else rechazados++;
        }

        const nuevos = await almacen.guardarPuntos(codigo, validos);
        const todos = await almacen.listarPuntos(codigo);
        res.json({ ok: true, nuevos, rechazados, puntos: todos });
    } catch (err) { next(err); }
});

app.use("/api", (req, res) => res.status(404).json({ ok: false, error: "Ruta no encontrada" }));

// ---------- Frontend (carpeta public) ----------
app.use(express.static(path.join(__dirname, "public")));

// ---------- Errores ----------
app.use((err, req, res, next) => {
    if (err.type === "entity.too.large") return res.status(413).json({ ok: false, error: "Datos demasiado grandes." });
    if (err.type === "entity.parse.failed") return res.status(400).json({ ok: false, error: "JSON inválido." });
    console.error(err);
    res.status(500).json({ ok: false, error: "Error interno del servidor." });
});

almacen.init()
    .then(() => app.listen(PORT, () => console.log(`Ruta Segura en http://localhost:${PORT} (almacenamiento: ${almacen.nombre})`)))
    .catch(err => { console.error("No se pudo iniciar el almacenamiento:", err); process.exit(1); });
