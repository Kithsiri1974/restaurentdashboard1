const express = require('express');

module.exports = function (pool) {
  const router = express.Router();

  // Root GET - Supports filtering by table_no, req_no, item_size, or search query
  router.get('/', async (req, res) => {
    try {
      const { table_no, req_no, item_size, search } = req.query;

      let query = "SELECT * FROM ord_req WHERE (status IS NULL OR (status != 'COMPLETED' AND status != 'BillFinal'))";
      const params = [];
      let paramIndex = 1;

      if (table_no && String(table_no).trim() !== '') {
        query += ` AND table_no = $${paramIndex++}`;
        params.push(String(table_no).trim());
      }

      if (req_no && String(req_no).trim() !== '') {
        query += ` AND req_no = $${paramIndex++}`;
        params.push(String(req_no).trim());
      }

      if (item_size !== undefined && String(item_size).trim() !== '') {
        query += ` AND COALESCE(item_size, '') = $${paramIndex++}`;
        params.push(String(item_size).trim());
      }

      if (search && String(search).trim() !== '') {
        const term = `%${String(search).trim()}%`;
        query += ` AND (
          req_no ILIKE $${paramIndex}
          OR it_code ILIKE $${paramIndex}
          OR COALESCE(item_size, '') ILIKE $${paramIndex}
          OR COALESCE(it_desc, '') ILIKE $${paramIndex}
        )`;
        params.push(term);
        paramIndex++;
      }

      query += ' ORDER BY req_date DESC, req_no DESC, it_code ASC, item_size ASC';

      const { rows } = await pool.query(query, params);
      res.json(rows);
    } catch (err) {
      console.error('Error fetching ord_req:', err);
      res.status(500).json({ error: 'Failed to fetch order requests' });
    }
  });

  // Helper handler for PUT updates using req_no + it_code + item_size
  const handleUpdate = async (req, res) => {
    const {
      orig_req_no,
      orig_it_code,
      orig_item_size,
      req_no,
      table_no,
      it_code,
      it_desc,
      item_size,
      req_qty,
      qty,
      it_unit,
      teleno,
      req_ok,
      status,
      remarks,
      user_name,
      steward_name
    } = req.body;

    const matchReqNo = String(req.params.req_no || orig_req_no || req_no || '').trim();
    const matchItCode = String(req.params.it_code || orig_it_code || it_code || '').trim();
    const matchItemSize = String(req.params.item_size ?? orig_item_size ?? item_size ?? '').trim();

    const newItCode = String(it_code || matchItCode || '').trim();
    const newItemSize = String(item_size ?? matchItemSize ?? '').trim();

    if (!matchReqNo) {
      return res.status(400).json({ error: 'Order request number (req_no) is required' });
    }

    const client = await pool.connect();
    try {
      await client.query('BEGIN');

      const finalQty = !isNaN(parseFloat(qty ?? req_qty)) ? parseFloat(qty ?? req_qty) : 1;

      const isOk = typeof req_ok === 'boolean'
        ? req_ok
        : (req_ok === 'true' || req_ok === 1 || req_ok === '1');

      const existingRowQuery = await client.query(
        `SELECT status, req_ok, time_ok FROM ord_req
         WHERE req_no = $1
           AND ($2::text = '' OR it_code = $2::text)
           AND COALESCE(item_size, '') = $3::text
         LIMIT 1`,
        [matchReqNo, matchItCode, matchItemSize]
      );

      const existingRow = existingRowQuery.rows[0] || {};
      const currentDbStatus = existingRow.status;
      const currentReqOk = existingRow.req_ok;

      let derivedStatus = (status !== undefined && status !== null && status !== '')
        ? status
        : (currentDbStatus || 'PENDING');

      const justApproved = isOk && !currentReqOk;
      const isUnrouted = !currentDbStatus || currentDbStatus === 'PENDING' || currentDbStatus === '';

      if (newItCode && justApproved && isUnrouted) {
        const stockResult = await client.query(
          `SELECT item_type FROM stock_mast
           WHERE it_code = $1
             AND ($2::text = '' OR COALESCE(item_size, '') = $2::text)`,
          [newItCode, newItemSize]
        );

        if (stockResult.rows.length > 0) {
          const itemType = stockResult.rows[0].item_type;
          console.log(`[DEBUG] Item Code: ${newItCode}, Size: "${newItemSize}", Found item_type in stock_mast: "${itemType}"`);

          if (itemType) {
            const lowerType = itemType.trim().toLowerCase();

            if (lowerType === 'kic' || lowerType === 'kitchen') {
              derivedStatus = 'Kitchen';
              const kotNo = 'K' + Date.now().toString().slice(-9);
              await client.query(
                `INSERT INTO "kot" (kot_no, kot_date, kot_date1, table_no, it_code, item_size, qty, it_desc, creatbill, user_name, steward_name, repprinted, req_no)
                 VALUES ($1, NOW(), CURRENT_DATE, $2, $3, $4, $5, $6, false, $7, $8, false, $9)
                 ON CONFLICT (kot_no) DO NOTHING`,
                [kotNo, table_no || null, newItCode, newItemSize, finalQty, it_desc || null, user_name || null, steward_name || null, matchReqNo]
              );
            } else if (['bar', 'bot', 'boc', 'bev', 'beverage', 'alc', 'juice', 'drink'].includes(lowerType)) {
              derivedStatus = 'Bar';
              const botNo = 'B' + Date.now().toString().slice(-9);
              await client.query(
                `INSERT INTO "bot" (bot_no, bot_date, bot_date1, table_no, it_code, item_size, qty, it_desc)
                 VALUES ($1, NOW(), CURRENT_DATE, $2, $3, $4, $5, $6)
                 ON CONFLICT (bot_no) DO NOTHING`,
                [botNo, table_no || null, newItCode, newItemSize, finalQty, it_desc || null]
              );
            } else if (lowerType === 'tak' || lowerType === 'take') {
              derivedStatus = 'Take';
              const takNo = 'T' + Date.now().toString().slice(-9);
              await client.query(
                `INSERT INTO "tak" (tak_no, tak_date, tak_date1, table_no, it_code, item_size, qty, it_desc, creatbill, user_name, steward_name, repprinted, req_no)
                 VALUES ($1, NOW(), CURRENT_DATE, $2, $3, $4, $5, $6, false, $7, $8, false, $9)
                 ON CONFLICT (tak_no) DO NOTHING`,
                [takNo, table_no || null, newItCode, newItemSize, finalQty, it_desc || null, user_name || null, steward_name || null, matchReqNo]
              );
            }
          }
        } else {
          console.log(`[DEBUG] Item Code: ${newItCode}, Size: "${newItemSize}" NOT found in stock_mast!`);
        }
      }

      let finalTimeOk = null;
      if (existingRowQuery.rows.length > 0) {
        const currentTimeOk = existingRow.time_ok;
        if (isOk) {
          finalTimeOk = !currentReqOk || !currentTimeOk ? new Date() : currentTimeOk;
        } else {
          finalTimeOk = null;
        }
      }

      const query = `
        UPDATE ord_req
        SET
          table_no = $1,
          it_code = COALESCE($2, it_code),
          it_desc = $3,
          item_size = $4,
          qty = $5,
          it_unit = $6,
          teleno = $7,
          status = $8,
          req_ok = $9,
          time_ok = $10,
          remarks = $11
        WHERE req_no = $12
          AND ($13::text = '' OR it_code = $13::text)
          AND COALESCE(item_size, '') = $14::text
      `;

      const values = [
        table_no || null,
        newItCode || null,
        it_desc || null,
        newItemSize || null,
        finalQty,
        it_unit || null,
        teleno || null,
        derivedStatus,
        isOk,
        finalTimeOk,
        remarks || null,
        matchReqNo,
        matchItCode,
        matchItemSize
      ];

      const result = await client.query(query, values);

      if (result.rowCount === 0) {
        await client.query('ROLLBACK');
        return res.status(404).json({ error: 'Order request not found or no rows altered' });
      }

      await client.query('COMMIT');
      res.json({ success: true, message: 'Order request updated successfully' });
    } catch (err) {
      await client.query('ROLLBACK');
      console.error('FULL DATABASE ERROR UPDATING ORD_REQ:', err);
      res.status(500).json({ error: 'Failed to update order request', details: err.message });
    } finally {
      client.release();
    }
  };

  router.put('/', handleUpdate);
  router.put('/:req_no', handleUpdate);
  router.put('/:req_no/:it_code', handleUpdate);
  router.put('/:req_no/:it_code/:item_size', handleUpdate);

  // Finalize Bill route
  router.post('/final-bill', async (req, res) => {
    const { req_no, table_no } = req.body;
    if (!req_no && !table_no) {
      return res.status(400).json({ error: 'Request number or table number is required' });
    }
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      let targetReqNos = [];
      if (table_no) {
        const reqQuery = await client.query(
          `SELECT DISTINCT req_no FROM ord_req WHERE table_no = $1 AND (status IS NULL OR (status != 'COMPLETED' AND status != 'BillFinal'))`,
          [table_no]
        );
        targetReqNos = reqQuery.rows.map(r => r.req_no);
        if (targetReqNos.length === 0) {
          await client.query('ROLLBACK');
          return res.status(404).json({ error: 'No active order requests found for this table' });
        }
      } else {
        targetReqNos = [req_no];
      }

      const salNo = 'S' + Date.now().toString().slice(-9);
      for (const rNo of targetReqNos) {
        await client.query(`
          INSERT INTO "sale" (sal_no, sal_date, sal_date1, table_no, it_code, item_size, qty, it_desc, teleno, req_no)
          SELECT $1, NOW(), CURRENT_DATE, table_no, it_code, item_size, qty, it_desc, teleno, req_no
          FROM ord_req
          WHERE req_no = $2
        `, [salNo, rNo]);

        await client.query(`
          UPDATE ord_req
          SET status = 'BillFinal'
          WHERE req_no = $1
        `, [rNo]);
      }

      await client.query('COMMIT');
      res.json({ success: true, req_no: targetReqNos[0], message: 'Bill finalized successfully for all requests.' });
    } catch (err) {
      await client.query('ROLLBACK');
      console.error('Error finalizing bill:', err);
      res.status(500).json({ error: 'Failed to finalize bill', details: err.message });
    } finally {
      client.release();
    }
  });

  // Attach DELETE routes using req_no + it_code + item_size
  const handleDelete = async (req, res) => {
    const reqNo = String(req.params.req_no || req.body?.req_no || '').trim();
    const itCode = String(req.params.it_code || req.body?.it_code || '').trim();
    const itemSize = String(req.params.item_size ?? req.body?.item_size ?? '').trim();

    if (!reqNo) {
      return res.status(400).json({ error: 'Order request number (req_no) is required' });
    }

    try {
      const query = `
        DELETE FROM ord_req
        WHERE req_no = $1
          AND ($2::text = '' OR it_code = $2::text)
          AND COALESCE(item_size, '') = $3::text
      `;
      const result = await pool.query(query, [reqNo, itCode, itemSize]);
      if (result.rowCount === 0) {
        return res.status(404).json({ error: 'Order request not found' });
      }
      res.json({ success: true, message: 'Order request deleted successfully' });
    } catch (err) {
      console.error('Error deleting ord_req:', err);
      res.status(500).json({ error: 'Failed to delete order request' });
    }
  };

  router.delete('/', handleDelete);
  router.delete('/:req_no', handleDelete);
  router.delete('/:req_no/:it_code', handleDelete);
  router.delete('/:req_no/:it_code/:item_size', handleDelete);

  return router;
};