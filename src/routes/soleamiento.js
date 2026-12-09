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
