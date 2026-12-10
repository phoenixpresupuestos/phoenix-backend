// ─────────────────────────────────────────────────────────────
// Phoenix Soleamiento — API de proyectos
// CRUD de proyectos de soleamiento (planta, ventanas, puertas,
// petos y orientacion), protegido con el mismo login (JWT) que el
// resto del backend. Cada proyecto pertenece a su usuario y solo
// lo ve y lo modifica ese usuario. El proyecto completo viaja en `datos`.
//
// Colocar en: src/routes/soleamiento.js
// Registrar en src/index.js:
//   app.use('/soleamiento', require('./routes/soleamiento'));
// ─────────────────────────────────────────────────────────────

const express = require('express');
const { body, validationResult } = require('express-validator');
const db = require('../db');
const { autenticar } = require('../middleware/auth');
const logger = require('../services/logger');

const router = express.Router();

// Todas las rutas requieren sesion con una cuenta Phoenix
router.use(autenticar);

// ─────────────────────────────────────────────────────────────
// PRUEBAS DE 10 DIAS (soleamiento-prueba.html)
// Tabla soleamiento_pruebas: una fila por cliente en prueba.
// Si un usuario tiene fila y la prueba esta cancelada o ha pasado
// la fecha fin, no puede abrir ni guardar proyectos (ni desde la
// version normal). Las cuentas sin fila no tienen limite.
// Administradores: emails en la variable SOLEAMIENTO_ADMINS
// (separados por comas); ven la pantalla de pruebas.
// ─────────────────────────────────────────────────────────────
const DIAS_PRUEBA = 10;
function esAdmin(req) {
  const lista = (process.env.SOLEAMIENTO_ADMINS || '').split(',').map(e => e.trim().toLowerCase()).filter(Boolean);
  return !!req.usuario.email && lista.includes(String(req.usuario.email).toLowerCase());
}
async function pruebaDe(uid) {
  const { rows } = await db.query(
    `SELECT usuario_id, inicio, fin, cancelada,
            GREATEST(0, CEIL(EXTRACT(EPOCH FROM (fin - now())) / 86400))::int AS dias_restantes,
            (NOT cancelada AND now() < fin) AS activa
       FROM soleamiento_pruebas WHERE usuario_id = $1`, [uid]);
  return rows[0] || null;
}

// ── GET /soleamiento/prueba/estado — situacion de la cuenta ──
router.get('/prueba/estado', async (req, res) => {
  try {
    const p = await pruebaDe(req.usuario.id);
    res.json({ admin: esAdmin(req), prueba: !!p, activa: p ? p.activa : true, cancelada: p ? p.cancelada : false,
               dias_restantes: p ? p.dias_restantes : null, fin: p ? p.fin : null });
  } catch (err) {
    logger.error('Error estado prueba soleamiento', { error: err.message });
    res.status(500).json({ error: 'No se pudo comprobar la prueba' });
  }
});

// ── POST /soleamiento/prueba/activar — empieza la prueba al entrar por la version de prueba ──
// No se activa para administradores ni para cuentas que ya tienen proyectos de Soleamiento
// (usuarios normales). Si ya tiene prueba, no cambia nada.
router.post('/prueba/activar', async (req, res) => {
  try {
    if (!esAdmin(req) && !(await pruebaDe(req.usuario.id))) {
      const { rows } = await db.query('SELECT 1 FROM soleamiento_proyectos WHERE usuario_id = $1 LIMIT 1', [req.usuario.id]);
      if (!rows.length) {
        await db.query(
          `INSERT INTO soleamiento_pruebas (usuario_id, inicio, fin)
           VALUES ($1, now(), now() + make_interval(days => $2))
           ON CONFLICT (usuario_id) DO NOTHING`, [req.usuario.id, DIAS_PRUEBA]);
        logger.info('Prueba de soleamiento activada', { id: req.usuario.id, email: req.usuario.email });
      }
    }
    const p = await pruebaDe(req.usuario.id);
    res.json({ admin: esAdmin(req), prueba: !!p, activa: p ? p.activa : true, cancelada: p ? p.cancelada : false,
               dias_restantes: p ? p.dias_restantes : null, fin: p ? p.fin : null });
  } catch (err) {
    logger.error('Error activando prueba soleamiento', { error: err.message });
    res.status(500).json({ error: 'No se pudo activar la prueba' });
  }
});

// ── Pantalla de pruebas (solo administradores) ──
function soloAdmin(req, res, next) {
  if (!esAdmin(req)) return res.status(403).json({ error: 'Solo para administradores' });
  next();
}
router.get('/prueba/lista', soloAdmin, async (req, res) => {
  try {
    const { rows } = await db.query(
      `SELECT p.usuario_id, u.nombre, u.email, p.inicio, p.fin, p.cancelada,
              GREATEST(0, CEIL(EXTRACT(EPOCH FROM (p.fin - now())) / 86400))::int AS dias_restantes,
              (NOT p.cancelada AND now() < p.fin) AS activa,
              (SELECT COUNT(*) FROM soleamiento_proyectos s WHERE s.usuario_id = p.usuario_id)::int AS proyectos
         FROM soleamiento_pruebas p JOIN usuarios u ON u.id = p.usuario_id
        ORDER BY p.inicio DESC`);
    res.json({ pruebas: rows });
  } catch (err) {
    logger.error('Error listando pruebas soleamiento', { error: err.message });
    res.status(500).json({ error: 'No se pudieron cargar las pruebas' });
  }
});
router.post('/prueba/:uid/cancelar', soloAdmin, async (req, res) => {
  try {
    const { rowCount } = await db.query('UPDATE soleamiento_pruebas SET cancelada = true WHERE usuario_id = $1', [req.params.uid]);
    if (!rowCount) return res.status(404).json({ error: 'Prueba no encontrada' });
    res.json({ ok: true });
  } catch (err) {
    logger.error('Error cancelando prueba soleamiento', { error: err.message });
    res.status(500).json({ error: 'No se pudo cancelar la prueba' });
  }
});
router.post('/prueba/:uid/ampliar', soloAdmin, async (req, res) => {
  try {
    const { rowCount } = await db.query(
      `UPDATE soleamiento_pruebas
          SET fin = GREATEST(fin, now()) + make_interval(days => $2), cancelada = false
        WHERE usuario_id = $1`, [req.params.uid, DIAS_PRUEBA]);
    if (!rowCount) return res.status(404).json({ error: 'Prueba no encontrada' });
    res.json({ ok: true });
  } catch (err) {
    logger.error('Error ampliando prueba soleamiento', { error: err.message });
    res.status(500).json({ error: 'No se pudo ampliar la prueba' });
  }
});

// A partir de aqui (proyectos): una prueba terminada o cancelada no puede abrir ni guardar
router.use(async (req, res, next) => {
  try {
    const p = await pruebaDe(req.usuario.id);
    if (p && !p.activa) return res.status(403).json({ error: 'La prueba ha terminado', code: 'PRUEBA_TERMINADA' });
    next();
  } catch (err) {
    logger.error('Error comprobando prueba soleamiento', { error: err.message });
    res.status(500).json({ error: 'Error al comprobar la prueba' });
  }
});

// ── GET /soleamiento — listar proyectos del usuario (con datos) ──
router.get('/', async (req, res) => {
  try {
    const { rows } = await db.query(
      `SELECT id, datos, creado_en, actualizado_en
         FROM soleamiento_proyectos
        WHERE usuario_id = $1
        ORDER BY creado_en ASC`,
      [req.usuario.id]
    );
    res.json({ proyectos: rows });
  } catch (err) {
    logger.error('Error listando soleamiento', { error: err.message });
    res.status(500).json({ error: 'No se pudieron cargar los proyectos' });
  }
});

// ── GET /soleamiento/:id — un proyecto ──
router.get('/:id', async (req, res) => {
  try {
    const { rows } = await db.query(
      `SELECT id, datos, creado_en, actualizado_en
         FROM soleamiento_proyectos
        WHERE id = $1 AND usuario_id = $2`,
      [req.params.id, req.usuario.id]
    );
    if (!rows.length) return res.status(404).json({ error: 'Proyecto no encontrado' });
    res.json(rows[0]);
  } catch (err) {
    logger.error('Error leyendo soleamiento', { error: err.message });
    res.status(500).json({ error: 'Error al leer el proyecto' });
  }
});

// ── POST /soleamiento — crear ──
router.post('/',
  [body('datos').isObject().withMessage('datos requerido')],
  async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ errores: errors.array() });
    try {
      const { rows } = await db.query(
        `INSERT INTO soleamiento_proyectos (usuario_id, datos)
         VALUES ($1, $2)
         RETURNING id, creado_en, actualizado_en`,
        [req.usuario.id, JSON.stringify(req.body.datos)]
      );
      res.status(201).json(rows[0]);
    } catch (err) {
      logger.error('Error creando soleamiento', { error: err.message });
      res.status(500).json({ error: 'No se pudo crear el proyecto' });
    }
  }
);

// ── PUT /soleamiento/:id — actualizar (solo los propios) ──
router.put('/:id',
  [body('datos').isObject().withMessage('datos requerido')],
  async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ errores: errors.array() });
    try {
      const { rows } = await db.query(
        `UPDATE soleamiento_proyectos
            SET datos = $1, actualizado_en = now()
          WHERE id = $2 AND usuario_id = $3
          RETURNING id, actualizado_en`,
        [JSON.stringify(req.body.datos), req.params.id, req.usuario.id]
      );
      if (!rows.length) return res.status(404).json({ error: 'Proyecto no encontrado' });
      res.json(rows[0]);
    } catch (err) {
      logger.error('Error actualizando soleamiento', { error: err.message });
      res.status(500).json({ error: 'No se pudo guardar el proyecto' });
    }
  }
);

// ── DELETE /soleamiento/:id — borrar (solo los propios) ──
router.delete('/:id', async (req, res) => {
  try {
    const { rowCount } = await db.query(
      `DELETE FROM soleamiento_proyectos WHERE id = $1 AND usuario_id = $2`,
      [req.params.id, req.usuario.id]
    );
    if (!rowCount) return res.status(404).json({ error: 'Proyecto no encontrado' });
    res.json({ ok: true });
  } catch (err) {
    logger.error('Error borrando soleamiento', { error: err.message });
    res.status(500).json({ error: 'No se pudo borrar el proyecto' });
  }
});

module.exports = router;
