const { hashPassword } = require('../utils/auth');
const { db, init } = require('../db');

// Exécuter initialisation des tables
init();

// Supprimer les données existantes
db.exec(`
  DELETE FROM users;
  DELETE FROM order_items;
  DELETE FROM orders;
  DELETE FROM products;
  DELETE FROM categories;
  DELETE FROM boutiques;
  DELETE FROM production_plans;
  DELETE FROM sales_history;
`);

// Insérer boutiques
const boutiques = ['Saint‑Germain‑en‑Laye', 'Suresnes', 'Rueil‑Malmaison', 'Neuilly'];
boutiques.forEach((name) => {
  db.prepare('INSERT INTO boutiques (name) VALUES (?)').run(name);
});

// Insérer catégories
const categories = [
  'Viennoiserie',
  'Pâtisserie',
  'Gâteau de voyage',
  'Traiteur',
  'Boulangerie/Économat',
  'Macaron',
  'Petit four sec',
  'Cakes',
  'Caisses'
];
categories.forEach((name) => {
  db.prepare('INSERT INTO categories (name) VALUES (?)').run(name);
});

// Obtenir id catégories
const catRows = db.prepare('SELECT * FROM categories').all();
const catMap = {};
catRows.forEach((c) => {
  catMap[c.name] = c.id;
});

// Insérer produits (exemple simplifié — modifiez selon vos besoins)
const products = [
  { name: 'Croissant cru 70g', category: 'Viennoiserie', is_crude: 1 },
  { name: 'Pain au chocolat cru', category: 'Viennoiserie', is_crude: 1 },
  { name: 'Brioche', category: 'Viennoiserie', is_crude: 0 },
  { name: 'Éclair chocolat', category: 'Pâtisserie', is_crude: 0 },
  { name: 'Paris‑Brest', category: 'Pâtisserie', is_crude: 0 },
  { name: 'Tartelette citron', category: 'Pâtisserie', is_crude: 0 },
  { name: 'Financier amande', category: 'Petit four sec', is_crude: 0 },
  { name: 'Macaron framboise', category: 'Macaron', is_crude: 0 },
  { name: 'Cake marbré', category: 'Cakes', is_crude: 0 },
  { name: 'Quiche lorraine', category: 'Traiteur', is_crude: 0 }
];
products.forEach((p) => {
  db.prepare('INSERT INTO products (name, category_id, is_crude) VALUES (?, ?, ?)').run(
    p.name,
    catMap[p.category],
    p.is_crude ? 1 : 0
  );
});

// Insérer utilisateurs
function createUser(email, password, role, boutiqueName) {
  const hash = hashPassword(password);
  let boutiqueId = null;
  if (role === 'boutique') {
    const row = db.prepare('SELECT id FROM boutiques WHERE name = ?').get(boutiqueName);
    boutiqueId = row ? row.id : null;
  }
  db.prepare('INSERT INTO users (email, password, role, boutique_id) VALUES (?, ?, ?, ?)').run(
    email,
    hash,
    role,
    boutiqueId
  );
}

createUser('admin@example.com', 'admin123', 'admin');
createUser('labo@example.com', 'labo123', 'labo');
createUser('stgermain@example.com', 'boutique123', 'boutique', 'Saint‑Germain‑en‑Laye');
createUser('suresnes@example.com', 'boutique123', 'boutique', 'Suresnes');
createUser('rueil@example.com', 'boutique123', 'boutique', 'Rueil‑Malmaison');
createUser('neuilly@example.com', 'boutique123', 'boutique', 'Neuilly');

console.log('Base de données initialisée avec succès.');