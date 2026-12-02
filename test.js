// Pruebas sin dependencias externas:  npm test
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { limpiarPunto, codigoValido } = require("./validar");
const { crearAlmacen } = require("./almacen");

const base = { id: "abc123", nombre: " Mirador ", descripcion: "Cuidado", icono: "peligro", lat: 25.58, lng: -100.0, fecha: "2026-11-28T10:00:00Z", foto: null };

(async () => {
    // ----- validación -----
    assert.deepStrictEqual(Object.keys(limpiarPunto(base)).sort(), ["actualizado","descripcion","eliminado","fecha","foto","icono","id","lat","lng","nombre"]);
    assert.strictEqual(limpiarPunto(base).nombre, "Mirador");
    assert.strictEqual(limpiarPunto({ ...base, id: 1732790000000 }).id, "1732790000000");   // ids numéricos antiguos
    assert.strictEqual(limpiarPunto({ ...base, icono: "hack" }).icono, "vista");
    assert.strictEqual(limpiarPunto({ ...base, nombre: "" }), null);
    assert.strictEqual(limpiarPunto({ ...base, nombre: "x".repeat(101) }), null);
    assert.strictEqual(limpiarPunto({ ...base, lat: 999 }), null);
    assert.strictEqual(limpiarPunto({ ...base, lat: "abc" }), null);
    assert.strictEqual(limpiarPunto({ ...base, fecha: "no-es-fecha" }), null);
    assert.strictEqual(limpiarPunto({ ...base, id: "../../etc" }), null);
    assert.strictEqual(limpiarPunto({ ...base, foto: "<script>alert(1)</script>" }), null);
    assert.strictEqual(limpiarPunto({ ...base, foto: "data:image/jpeg;base64," + "A".repeat(500000) }), null);
    assert.ok(limpiarPunto({ ...base, foto: "data:image/jpeg;base64,/9j/4AAQ" }).foto);
    assert.strictEqual(limpiarPunto(null), null);
    assert.ok(codigoValido("ABCD2345EFGH"));
    assert.ok(!codigoValido("corto"));
    assert.ok(!codigoValido("tiene espacios aqui"));
    assert.ok(!codigoValido(12345678));

    // ----- almacén de archivo -----
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rs-"));
    const al = crearAlmacen({}, dir);
    assert.strictEqual(al.nombre, "archivo");
    await al.init();

    const p1 = limpiarPunto(base);
    const p2 = limpiarPunto({ ...base, id: "def456", nombre: "Río", fecha: "2026-11-28T09:00:00Z" });
    assert.strictEqual(await al.guardarPuntos("CODIGO0001", [p1, p2]), 2);
    assert.strictEqual(await al.guardarPuntos("CODIGO0001", [p1]), 0);             // idempotente
    assert.strictEqual(await al.guardarPuntos("OTROCODIGO", [p1]), 1);             // aislado por código
    const lista = await al.listarPuntos("CODIGO0001");
    assert.deepStrictEqual(lista.map(p => p.id), ["def456", "abc123"]);            // ordenado por fecha
    assert.strictEqual((await al.listarPuntos("NOEXISTE00")).length, 0);

    // ----- editar y borrar -----
    const editado = limpiarPunto({ ...base, nombre: "Mirador 2", actualizado: "2026-12-01T00:00:00Z" });
    assert.strictEqual(await al.guardarPuntos("CODIGO0001", [editado]), 1);
    assert.strictEqual(await al.guardarPuntos("CODIGO0001", [p1]), 0);              // una versión vieja no pisa la nueva
    const borrado = limpiarPunto({ ...base, actualizado: "2026-12-02T00:00:00Z", eliminado: true, foto: "data:image/png;base64,AAAA" });
    assert.strictEqual(borrado.foto, null);
    assert.strictEqual(await al.guardarPuntos("CODIGO0001", [borrado]), 1);
    const tras = (await al.listarPuntos("CODIGO0001")).find(p => p.id === "abc123");
    assert.strictEqual(tras.eliminado, true);

    // persiste en disco y se recarga
    const al2 = crearAlmacen({}, dir);
    await al2.init();
    assert.strictEqual((await al2.listarPuntos("CODIGO0001")).length, 2);

    // ----- escrituras simultáneas no corrompen el archivo -----
    await Promise.all(Array.from({ length: 30 }, (_, i) =>
        al2.guardarPuntos("CODIGO0001", [limpiarPunto({ ...base, id: "p" + i, fecha: new Date(2026, 10, 1, 0, i).toISOString() })])));
    const al3 = crearAlmacen({}, dir);
    await al3.init();
    assert.strictEqual((await al3.listarPuntos("CODIGO0001")).length, 32);

    // ----- selección de motor -----
    assert.ok(typeof crearAlmacen({}, dir).guardarPuntos === "function");

    fs.rmSync(dir, { recursive: true, force: true });
    console.log("✅ Todas las pruebas pasaron");
})().catch(e => { console.error("❌ Falló:", e); process.exit(1); });
