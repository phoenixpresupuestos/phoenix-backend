// ─────────────────────────────────────────────────────────────
// Phoenix Compraventa — API de operaciones
// CRUD de operaciones de compraventa, protegido con el mismo login
// (JWT) que el resto del backend. Cada operación pertenece a su
// usuario. El contenido completo de la operación viaja en `datos`.
//
// Colocar en: src/routes/compraventa.js
// Registrar en src/index.js:
//   app.use('/compraventa', require('./routes/compraventa'));
// ─────────────────────────────────────────────────────────────

const express = require('express');
const { body, validationResult } = require('express-validator');
const db = require('../db');
const { autenticar } = require('../middleware/auth');
const logger = require('../services/logger');

const router = express.Router();

// Acceso privado: solo la cuenta indicada en la variable de entorno VERIF_EMAIL
// (la misma que protege el Diario de obra). Si la variable no existe, nadie entra.
function soloPropietario(req, res, next) {
  const permitido = String(process.env.VERIF_EMAIL || '').trim().toLowerCase();
  const email = String(req.usuario && req.usuario.email || '').trim().toLowerCase();
  if (!permitido || email !== permitido) {
    logger.warn('Acceso denegado a compraventa', { usuario: req.usuario && req.usuario.id, ip: req.ip });
    return res.status(403).json({ error: 'Acceso no autorizado' });
  }
  next();
}

// Todas las rutas requieren sesión y ser el propietario
router.use(autenticar, soloPropietario);

// ── GET /compraventa — listar operaciones del usuario (con datos) ──
router.get('/', async (req, res) => {
  try {
    const { rows } = await db.query(
      `SELECT id, datos, creado_en, actualizado_en
         FROM compraventa_operaciones
        WHERE usuario_id = $1
        ORDER BY creado_en ASC`,
      [req.usuario.id]
    );
    res.json({ operaciones: rows });
  } catch (err) {
    logger.error('Error listando compraventa', { error: err.message });
    res.status(500).json({ error: 'No se pudieron cargar las operaciones' });
  }
});

// ── GET /compraventa/:id — una operación ──
router.get('/:id', async (req, res) => {
  try {
    const { rows } = await db.query(
      `SELECT id, datos, creado_en, actualizado_en
         FROM compraventa_operaciones
        WHERE id = $1 AND usuario_id = $2`,
      [req.params.id, req.usuario.id]
    );
    if (!rows.length) return res.status(404).json({ error: 'Operación no encontrada' });
    res.json(rows[0]);
  } catch (err) {
    logger.error('Error leyendo compraventa', { error: err.message });
    res.status(500).json({ error: 'Error al leer la operación' });
  }
});

// ── POST /compraventa — crear ──
router.post('/',
  [body('datos').isObject().withMessage('datos requerido')],
  async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ errores: errors.array() });
    try {
      const { rows } = await db.query(
        `INSERT INTO compraventa_operaciones (usuario_id, datos)
         VALUES ($1, $2)
         RETURNING id, creado_en, actualizado_en`,
        [req.usuario.id, JSON.stringify(req.body.datos)]
      );
      res.status(201).json(rows[0]);
    } catch (err) {
      logger.error('Error creando compraventa', { error: err.message });
      res.status(500).json({ error: 'No se pudo crear la operación' });
    }
  }
);

// ── PUT /compraventa/:id — actualizar (solo la propia) ──
router.put('/:id',
  [body('datos').isObject().withMessage('datos requerido')],
  async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ errores: errors.array() });
    try {
      const { rows } = await db.query(
        `UPDATE compraventa_operaciones
            SET datos = $1, actualizado_en = now()
          WHERE id = $2 AND usuario_id = $3
          RETURNING id, actualizado_en`,
        [JSON.stringify(req.body.datos), req.params.id, req.usuario.id]
      );
      if (!rows.length) return res.status(404).json({ error: 'Operación no encontrada' });
      res.json(rows[0]);
    } catch (err) {
      logger.error('Error actualizando compraventa', { error: err.message });
      res.status(500).json({ error: 'No se pudo guardar la operación' });
    }
  }
);

// ── DELETE /compraventa/:id — borrar (solo la propia) ──
router.delete('/:id', async (req, res) => {
  try {
    const { rowCount } = await db.query(
      `DELETE FROM compraventa_operaciones WHERE id = $1 AND usuario_id = $2`,
      [req.params.id, req.usuario.id]
    );
    if (!rowCount) return res.status(404).json({ error: 'Operación no encontrada' });
    res.json({ ok: true });
  } catch (err) {
    logger.error('Error borrando compraventa', { error: err.message });
    res.status(500).json({ error: 'No se pudo borrar la operación' });
  }
});

module.exports = router;
