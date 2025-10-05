const express = require('express');
const PDFDocument = require('pdfkit');
const { db } = require('../db');

const router = express.Router();

// Utilitaire pour formater une date en ISO (YYYY-MM-DD)
function formatDateISO(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

// Redirige vers la date de consolidation par défaut (demain)
router.get('/', (req, res) => {
  const tomorrow = new Date();
  tomorrow.setDate(tomorrow.getDate() + 1);
  const iso = formatDateISO(tomorrow);
  res.redirect(`/labo/consolidation/${iso}`);
});

// Page de consolidation
router.get('/consolidation/:date', (req, res) => {
  const deliveryDate = req.params.date;
  // Récupérer les boutiques
  const boutiques = db.prepare('SELECT * FROM boutiques ORDER BY name').all();
  // Récupérer les produits
  const products = db
    .prepare(
      `SELECT p.id, p.name, p.category_id, c.name AS category_name
       FROM products p
       JOIN categories c ON p.category_id = c.id
       ORDER BY c.name, p.name`
    )
    .all();
  // Regrouper par catégorie pour l'affichage
  const categoriesMap = {};
  products.forEach((p) => {
    if (!categoriesMap[p.category_id]) {
      categoriesMap[p.category_id] = {
        name: p.category_name,
        products: []
      };
    }
    categoriesMap[p.category_id].products.push(p);
  });
  // Récupérer commandes pour cette date par boutique
  const orderData = {};
  boutiques.forEach((b) => {
    orderData[b.id] = {};
  });
  const rows = db
    .prepare(
      `SELECT o.boutique_id, oi.product_id, SUM(oi.quantity) as qty
       FROM orders o
       JOIN order_items oi ON o.id = oi.order_id
       WHERE o.delivery_date = ?
       GROUP BY o.boutique_id, oi.product_id`
    )
    .all(deliveryDate);
  rows.forEach((row) => {
    orderData[row.boutique_id][row.product_id] = row.qty;
  });
  // Calculer le total par produit
  const totals = {};
  products.forEach((p) => {
    let sum = 0;
    boutiques.forEach((b) => {
      const qty = orderData[b.id][p.id] || 0;
      sum += qty;
    });
    totals[p.id] = sum;
  });
  // Récupérer les final quantities enregistrées
  const planRows = db
    .prepare(
      'SELECT product_id, final_quantity FROM production_plans WHERE delivery_date = ?'
    )
    .all(deliveryDate);
  const finalQuantities = {};
  planRows.forEach((row) => {
    finalQuantities[row.product_id] = row.final_quantity;
  });
  // Vérifier si les commandes sont verrouillées
  const lockedOrders = db
    .prepare('SELECT COUNT(*) AS count FROM orders WHERE delivery_date = ? AND locked = 1')
    .get(deliveryDate);
  const locked = lockedOrders.count > 0;
  res.render('labo/consolidation', {
    deliveryDate,
    boutiques,
    categoriesMap,
    orderData,
    totals,
    finalQuantities,
    locked
  });
});

// Enregistrer les ajustements et verrouiller
router.post('/consolidation/:date/lock', (req, res) => {
  const deliveryDate = req.params.date;
  // Récupérer final quantities du formulaire
  const finalQuantities = {};
  for (const key in req.body) {
    if (key.startsWith('finalQty_')) {
      const productId = parseInt(key.replace('finalQty_', ''), 10);
      let qty = parseInt(req.body[key], 10);
      if (isNaN(qty) || qty < 0) qty = 0;
      finalQuantities[productId] = qty;
    }
  }
  // Supprimer les plans existants pour cette date
  db.prepare('DELETE FROM production_plans WHERE delivery_date = ?').run(deliveryDate);
  // Insérer les nouveaux plans
  const insertPlan = db.prepare(
    'INSERT INTO production_plans (delivery_date, product_id, final_quantity) VALUES (?, ?, ?)'
  );
  const insertMany = db.transaction((entries) => {
    entries.forEach(({ productId, qty }) => {
      insertPlan.run(deliveryDate, productId, qty);
    });
  });
  insertMany(
    Object.keys(finalQuantities).map((pid) => ({ productId: parseInt(pid), qty: finalQuantities[pid] }))
  );
  // Verrouiller les commandes pour cette date
  db.prepare('UPDATE orders SET locked = 1, status = ? WHERE delivery_date = ?').run('locked', deliveryDate);
  // Rediriger vers l'affichage après verrouillage
  res.redirect(`/labo/consolidation/${deliveryDate}`);
});

// Générer le PDF du plan de production
router.get('/production/:date.pdf', (req, res) => {
  const deliveryDate = req.params.date;
  // Définir les en-têtes
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="plan-production-${deliveryDate}.pdf"`
  );
  // Créer le document
  const doc = new PDFDocument({ margin: 50 });
  doc.pipe(res);
  doc.fontSize(18).text(`Plan de production - ${deliveryDate}`, { align: 'center' });
  doc.moveDown();
  // Récupérer liste de produits et quantités finales
  const products = db
    .prepare(
      `SELECT p.id, p.name, c.name AS category_name
       FROM products p
       JOIN categories c ON p.category_id = c.id
       ORDER BY c.name, p.name`
    )
    .all();
  // Récupérer final quantities
  const planRows = db
    .prepare(
      'SELECT product_id, final_quantity FROM production_plans WHERE delivery_date = ?'
    )
    .all(deliveryDate);
  const finalQuantities = {};
  planRows.forEach((row) => {
    finalQuantities[row.product_id] = row.final_quantity;
  });
  // Si pas de plan, utiliser les quantités totales des commandes
  let fallback = false;
  if (Object.keys(finalQuantities).length === 0) {
    fallback = true;
    const totalRows = db
      .prepare(
        `SELECT oi.product_id, SUM(oi.quantity) AS qty
         FROM orders o JOIN order_items oi ON o.id = oi.order_id
         WHERE o.delivery_date = ?
         GROUP BY oi.product_id`
      )
      .all(deliveryDate);
    totalRows.forEach((row) => {
      finalQuantities[row.product_id] = row.qty;
    });
  }
  // Dessiner un tableau simple
  let currentCategory = '';
  products.forEach((p) => {
    const qty = finalQuantities[p.id] || 0;
    if (p.category_name !== currentCategory) {
      currentCategory = p.category_name;
      doc.fontSize(14).fillColor('#5D4037').text(currentCategory, { underline: true });
    }
    doc.fontSize(12).fillColor('black').text(`${p.name} : ${qty}`, { indent: 20 });
  });
  if (fallback) {
    doc.moveDown();
    doc.fontSize(10).fillColor('red').text(
      '*Aucune quantité finale définie. Les quantités proviennent des commandes consolidées.',
      { italics: true }
    );
  }
  doc.end();
});

// Générer le PDF du plan de livraison
router.get('/delivery/:date.pdf', (req, res) => {
  const deliveryDate = req.params.date;
  // Définir les en-têtes
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="plan-livraison-${deliveryDate}.pdf"`
  );
  const doc = new PDFDocument({ margin: 50 });
  doc.pipe(res);
  doc.fontSize(18).text(`Plan de livraison - ${deliveryDate}`, { align: 'center' });
  doc.moveDown();
  // Récupérer boutiques et commandes
  const boutiques = db.prepare('SELECT * FROM boutiques ORDER BY name').all();
  boutiques.forEach((b) => {
    doc.fontSize(14).fillColor('#5D4037').text(b.name);
    // Récupérer quantités par produit
    const rows = db
      .prepare(
        `SELECT p.name AS product_name, SUM(oi.quantity) AS qty
         FROM orders o
         JOIN order_items oi ON o.id = oi.order_id
         JOIN products p ON oi.product_id = p.id
         WHERE o.boutique_id = ? AND o.delivery_date = ?
         GROUP BY p.name
         ORDER BY p.name`
      )
      .all(b.id, deliveryDate);
    rows.forEach((row) => {
      doc.fontSize(12).fillColor('black').text(`${row.product_name} : ${row.qty}`, { indent: 20 });
    });
    doc.moveDown();
  });
  doc.end();
});

module.exports = router;