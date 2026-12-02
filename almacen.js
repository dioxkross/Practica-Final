// Capa de almacenamiento con dos motores intercambiables:
//  - Postgres (si existe la variable DATABASE_URL)  -> para producción (Render + Neon)
//  - Archivo JSON (si no existe)                    -> solo para desarrollar en tu PC
//
// Interfaz: init(), guardarPuntos(codigo, puntos) -> nuevos, listarPuntos(codigo) -> []

const fs = require("fs");
const path = require("path");

// ---------- Postgres ----------
function crearPostgres(urlConexion) {
    const { Pool } = require("pg");
    const local = /localhost|127\.0\.0\.1/.test(urlConexion);
    // Las URLs de Neon/Render traen ?sslmode=require, que pisaría la opción ssl de abajo.
    // Se quita y el SSL se configura explícitamente.
    let conexion = urlConexion;
    try { const u = new URL(urlConexion); u.searchParams.delete("sslmode"); conexion = u.toString(); } catch (e) {}
    const pool = new Pool({
        connectionString: conexion,
        ssl: local ? false : { rejectUnauthorized: false }, // Neon/Render exigen SSL
        max: 5
    });

    return {
        nombre: "postgres",
        async init() {
            await pool.query(`
                CREATE TABLE IF NOT EXISTS puntos (
                    codigo      TEXT NOT NULL,
                    id          TEXT NOT NULL,
                    nombre      TEXT NOT NULL,
                    descripcion TEXT NOT NULL DEFAULT '',
                    icono       TEXT NOT NULL DEFAULT 'vista',
                    lat         DOUBLE PRECISION NOT NULL,
                    lng         DOUBLE PRECISION NOT NULL,
                    fecha       TIMESTAMPTZ NOT NULL,
                    foto        TEXT,
                    creado      TIMESTAMPTZ NOT NULL DEFAULT now(),
                    PRIMARY KEY (codigo, id)
                )`);
            await pool.query("ALTER TABLE puntos ADD COLUMN IF NOT EXISTS actualizado TIMESTAMPTZ");
            await pool.query("ALTER TABLE puntos ADD COLUMN IF NOT EXISTS eliminado BOOLEAN NOT NULL DEFAULT false");
        },
        async guardarPuntos(codigo, puntos) {
            const client = await pool.connect();
            let nuevos = 0;
            try {
                await client.query("BEGIN");
                for (const p of puntos) {
                    const r = await client.query(
                        `INSERT INTO puntos (codigo,id,nombre,descripcion,icono,lat,lng,fecha,foto,actualizado,eliminado)
                         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
                         ON CONFLICT (codigo,id) DO UPDATE SET nombre=EXCLUDED.nombre, descripcion=EXCLUDED.descripcion,
                             icono=EXCLUDED.icono, foto=EXCLUDED.foto, actualizado=EXCLUDED.actualizado, eliminado=EXCLUDED.eliminado
                         WHERE COALESCE(puntos.actualizado, puntos.fecha) < EXCLUDED.actualizado`,
                        [codigo, p.id, p.nombre, p.descripcion, p.icono, p.lat, p.lng, p.fecha, p.foto, p.actualizado, p.eliminado]
                    );
                    nuevos += r.rowCount;
                }
                await client.query("COMMIT");
            } catch (e) {
                await client.query("ROLLBACK");
                throw e;
            } finally {
                client.release();
            }
            return nuevos;
        },
        async listarPuntos(codigo) {
            const r = await pool.query(
                `SELECT id,nombre,descripcion,icono,lat,lng,fecha,foto,
                        COALESCE(actualizado,fecha) AS actualizado, eliminado
                 FROM puntos WHERE codigo=$1 ORDER BY fecha ASC`, [codigo]);
            return r.rows.map(f => ({ ...f, fecha: new Date(f.fecha).toISOString(), actualizado: new Date(f.actualizado).toISOString() }));
        }
    };
}

// ---------- Archivo JSON (desarrollo local) ----------
function crearArchivo(carpeta) {
    const ruta = path.join(carpeta, "puntos.json");
    let datos = {};
    let cola = Promise.resolve(); // serializa escrituras para no corromper el archivo

    function persistir() {
        cola = cola.then(async () => {
            await fs.promises.mkdir(carpeta, { recursive: true });
            const tmp = ruta + ".tmp";
            await fs.promises.writeFile(tmp, JSON.stringify(datos));
            await fs.promises.rename(tmp, ruta); // escritura atómica
        });
        return cola;
    }

    return {
        nombre: "archivo",
        async init() {
            try { datos = JSON.parse(await fs.promises.readFile(ruta, "utf8")); }
            catch { datos = {}; }
        },
        async guardarPuntos(codigo, puntos) {
            const lista = datos[codigo] || (datos[codigo] = []);
            let nuevos = 0;
            for (const p of puntos) {
                const i = lista.findIndex(x => x.id === p.id);
                if (i < 0) { lista.push(p); nuevos++; }
                else if ((lista[i].actualizado || lista[i].fecha) < p.actualizado) { lista[i] = p; nuevos++; }
            }
            if (nuevos) await persistir();
            return nuevos;
        },
        async listarPuntos(codigo) {
            return (datos[codigo] || []).slice().sort((a, b) => a.fecha.localeCompare(b.fecha));
        }
    };
}

function crearAlmacen(env = process.env, carpetaDatos = path.join(__dirname, "data")) {
    return env.DATABASE_URL ? crearPostgres(env.DATABASE_URL) : crearArchivo(carpetaDatos);
}

module.exports = { crearAlmacen, crearArchivo };
