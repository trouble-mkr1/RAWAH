const express = require('express');
const pool = require('../db');
const { requirePermission, requireCsrf } = require('../middleware/auth');
const { validId } = require('../customer-validation');
const {
    productFields,
    productDetailsFields,
    materialName,
    materialFields
} = require('../product_catalog_validation');

const router = express.Router();

router.use(requirePermission('production_cost'));

// Product and material setup. Stock and delivery use the same product IDs.
router.get('/', async (req, res, next) => {
    try {
        const products = await pool.query(
            `SELECT id, name, bottle_ml, legacy_grape
             FROM products
             ORDER BY legacy_grape DESC, lower(name), bottle_ml, id`
        );

        const materials = await pool.query(
            `SELECT id, product_id, name, is_extra, is_active
             FROM product_materials
             ORDER BY is_extra, lower(name), id`
        );

        const byProduct = new Map();
        for (const material of materials.rows) {
            const list = byProduct.get(material.product_id) || [];
            list.push(material);
            byProduct.set(material.product_id, list);
        }

        res.json({
            products: products.rows.map(product => ({
                ...product,
                materials: byProduct.get(product.id) || []
            }))
        });
    } catch (error) {
        next(error);
    }
});

router.post('/', requireCsrf, async (req, res, next) => {
    const fields = productFields(req.body);
    if (!fields) {
        return res.status(400).json({
            error: 'Enter a product name, bottle size and 1-30 unique materials. Water, gas, electricity and extra are reserved'
        });
    }

    let client;
    try {
        client = await pool.connect();
        await client.query('BEGIN');

        const result = await client.query(
            `INSERT INTO products (name, bottle_ml, created_by)
             VALUES ($1, $2, $3) RETURNING id`,
            [fields.name, fields.bottleMl, req.user.id]
        );
        const id = result.rows[0].id;

        await client.query(
            `INSERT INTO product_materials
                (product_id, name, is_extra, created_by)
             SELECT $1, item, FALSE, $3
             FROM unnest($2::text[]) AS names(item)`,
            [id, fields.materials, req.user.id]
        );

        await client.query(
            `INSERT INTO product_materials
                (product_id, name, is_extra, created_by)
             VALUES ($1, 'Extra', TRUE, $2)`,
            [id, req.user.id]
        );

        await client.query('COMMIT');
        res.status(201).json({ id });
    } catch (error) {
        if (client) {
            await client.query('ROLLBACK').catch(() => {});
        }

        if (error.code === '23505') {
            return res.status(409).json({
                error: 'A product with this name and bottle size already exists, ' +
                    'or the material names are duplicated.'
            });
        }

        next(error);
    } finally {
        if (client) {
            client.release();
        }
    }
});

// Only catalogue metadata changes. Stock and historical delivery snapshots
// stay linked to the same product ID and are never rewritten.
router.patch('/:productId', requireCsrf, async (req, res, next) => {
    const { productId } = req.params;
    const fields = productDetailsFields(req.body);

    if (!validId(productId) || !fields) {
        return res.status(400).json({ error: 'Enter a valid name and bottle size.' });
    }

    try {
        const result = await pool.query(
            `UPDATE products SET name = $2, bottle_ml = $3
             WHERE id = $1 RETURNING id`,
            [productId, fields.name, fields.bottleMl]
        );
        if (!result.rowCount) {
            return res.status(404).json({ error: 'Product not found.' });
        }
        res.json({ id: result.rows[0].id });
    } catch (error) {
        if (error.code === '23505') {
            return res.status(409).json({
                error: 'A product with this name and bottle size already exists.'
            });
        }
        next(error);
    }
});

router.post('/:productId/materials', requireCsrf, async (req, res, next) => {
    const productId = req.params.productId;
    const name = materialName(req.body?.name);

    if (!validId(productId) || !name) {
        return res.status(400).json({ error: 'Enter a material name other than water, gas, electricity or extra.' });
    }

    try {
        const result = await pool.query(
            `INSERT INTO product_materials (product_id, name, created_by)
             SELECT id, $2, $3 FROM products WHERE id = $1
             RETURNING id`,
            [productId, name, req.user.id]
        );

        if (!result.rowCount) {
            return res.status(404).json({ error: 'Product not found.' });
        }

        res.status(201).json({ id: result.rows[0].id });
    } catch (error) {
        if (error.code === '23505') {
            return res.status(409).json({
                error: 'Material already exists. Edit or reactivate it instead.'
            });
        }

        next(error);
    }
});

router.patch(
    '/:productId/materials/:materialId',
    requireCsrf,
    async (req, res, next) => {
        const { productId, materialId } = req.params;
        const fields = materialFields(req.body);

        if (!validId(productId) || !validId(materialId) || !fields) {
            return res.status(400).json({
                error: 'Enter a valid material name and active status. Shared utilities are reserved'
            });
        }

        try {
            const result = await pool.query(
                `UPDATE product_materials
                 SET name = $3, is_active = $4
                 WHERE product_id = $1 AND id = $2 AND NOT is_extra
                 RETURNING id`,
                [productId, materialId, fields.name, fields.isActive]
            );

            if (!result.rowCount) {
                return res.status(404).json({
                    error: 'Material not found or cannot be edited.'
                });
            }

            res.json({ id: result.rows[0].id });
        } catch (error) {
            if (error.code === '23505') {
                return res.status(409).json({
                    error: 'Another material already uses that name.'
                });
            }

            next(error);
        }
    }
);

module.exports = router;
