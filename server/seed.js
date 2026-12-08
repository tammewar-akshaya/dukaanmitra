import 'dotenv/config';
import bcrypt from 'bcrypt';
import { getSupabase } from './db.js';

const DEMO_EMAIL = 'raju@kirana.in';
const DEMO_PASSWORD = 'demo1234';

const DEMO_ITEMS = [
  { name: 'Sona Masoori Rice', qty: 4, unit: 'kg', reorder_level: 15 },       // low
  { name: 'Toor Dal', qty: 2, unit: 'kg', reorder_level: 10 },                // low
  { name: 'Sunflower Oil 1L', qty: 18, unit: 'pcs', reorder_level: 10 },
  { name: 'Aashirvaad Atta 5kg', qty: 3, unit: 'pcs', reorder_level: 6 },     // low
  { name: 'Tata Salt 1kg', qty: 25, unit: 'pcs', reorder_level: 10 },
  { name: 'Sugar', qty: 12, unit: 'kg', reorder_level: 8 },
  { name: 'Red Label Tea 250g', qty: 2, unit: 'pcs', reorder_level: 5 },      // low
  { name: 'Parle-G Biscuit Pack', qty: 30, unit: 'pcs', reorder_level: 12 },
  { name: 'Colgate Toothpaste 100g', qty: 9, unit: 'pcs', reorder_level: 5 },
  { name: 'Surf Excel 500g', qty: 4, unit: 'pcs', reorder_level: 8 },         // low
];

const DEMO_SUPPLIERS = [
  { name: 'Sri Lakshmi Wholesale Traders', email: 'delivered+lakshmi@resend.dev' },
  { name: 'Balaji Grains & Oils', email: 'delivered+balaji@resend.dev' },
];

async function seed() {
  const supabase = getSupabase();

  // Upsert demo user by email
  let { data: existingUser, error: findErr } = await supabase
    .from('users')
    .select('id, email')
    .eq('email', DEMO_EMAIL)
    .maybeSingle();

  if (findErr) throw findErr;

  let userId = existingUser?.id;
  if (!userId) {
    const passwordHash = await bcrypt.hash(DEMO_PASSWORD, 10);
    const { data: created, error: createErr } = await supabase
      .from('users')
      .insert({
        name: 'Raju Kirana Store',
        email: DEMO_EMAIL,
        password_hash: passwordHash,
      })
      .select('id')
      .single();

    if (createErr) throw createErr;
    userId = created.id;
    console.log(`Created demo user: ${DEMO_EMAIL} / ${DEMO_PASSWORD}`);
  } else {
    console.log(`Demo user already exists: ${DEMO_EMAIL}`);
  }

  // Insert 10 inventory items (avoid duplicates by checking existing names for user)
  const { data: existingItems, error: invErr } = await supabase
    .from('inventory')
    .select('name')
    .eq('user_id', userId);
  if (invErr) throw invErr;

  const existingNames = new Set((existingItems || []).map((i) => i.name.toLowerCase()));
  const itemsToInsert = DEMO_ITEMS
    .filter((item) => !existingNames.has(item.name.toLowerCase()))
    .map((item) => ({ ...item, user_id: userId }));

  if (itemsToInsert.length > 0) {
    const { error: insInvErr } = await supabase.from('inventory').insert(itemsToInsert);
    if (insInvErr) throw insInvErr;
    console.log(`Inserted ${itemsToInsert.length} demo inventory items.`);
  } else {
    console.log('Demo inventory items already present.');
  }

  // Insert 2 suppliers
  const { data: existingSuppliers, error: supErr } = await supabase
    .from('suppliers')
    .select('name')
    .eq('user_id', userId);
  if (supErr) throw supErr;

  const existingSupNames = new Set((existingSuppliers || []).map((s) => s.name.toLowerCase()));
  const supsToInsert = DEMO_SUPPLIERS
    .filter((s) => !existingSupNames.has(s.name.toLowerCase()))
    .map((s) => ({ ...s, user_id: userId }));

  if (supsToInsert.length > 0) {
    const { error: insSupErr } = await supabase.from('suppliers').insert(supsToInsert);
    if (insSupErr) throw insSupErr;
    console.log(`Inserted ${supsToInsert.length} demo suppliers.`);
  } else {
    console.log('Demo suppliers already present.');
  }

  console.log('Seed completed successfully.');
}

seed().catch((err) => {
  console.error('Seed failed:', err);
  process.exit(1);
});
