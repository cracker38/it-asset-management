require('dotenv').config();
const express = require('express');
const path = require('node:path');
const cors = require('cors');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const crypto = require('node:crypto');
const db = require('./config/database');
const { authenticate, allow } = require('./middleware/auth');

if (process.env.ADMIN_EMAIL && process.env.ADMIN_PASSWORD) {
  const adminRole = db.prepare("SELECT id FROM roles WHERE name='Administrator'").get();
  const existing = db.prepare('SELECT id FROM users WHERE email=?').get(process.env.ADMIN_EMAIL);
  if (!existing) db.prepare('INSERT INTO users(name,email,password_hash,role_id) VALUES(?,?,?,?)').run('System Administrator', process.env.ADMIN_EMAIL, bcrypt.hashSync(process.env.ADMIN_PASSWORD, 12), adminRole.id);
}

const app = express();
app.use(helmet());
const allowedClientOrigins = new Set([
  'https://it-asset-management-jet.vercel.app',
  ...(process.env.CLIENT_ORIGIN || 'http://localhost:5173').split(',').map(origin => origin.trim()).filter(Boolean)
]);
app.use(cors({ origin: (origin, callback) => {
  if (!origin || allowedClientOrigins.has(origin)) return callback(null, true);
  return callback(new Error('Origin is not allowed by CORS'));
} }));
app.use(express.json({ limit: '1mb' }));
const authLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 30, standardHeaders: true, legacyHeaders: false });
const canManage = allow('Administrator', 'IT Manager', 'IT Technician');
const canAdmin = allow('Administrator', 'IT Manager');
const audit = db.prepare('INSERT INTO audit_logs(user_id,action,entity_type,entity_id,details) VALUES(?,?,?,?,?)');
const clean = (s) => String(s || '').trim();

app.get('/api/health', (req, res) => res.json({ status: 'ok' }));
app.post('/api/auth/register', authLimiter, (req, res) => {
  const name = clean(req.body.name);
  const email = clean(req.body.email).toLowerCase();
  const password = String(req.body.password || '');
  if (name.length < 2 || name.length > 100) return res.status(400).json({ error: 'Enter a name between 2 and 100 characters' });
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ error: 'Enter a valid email address' });
  if (password.length < 10) return res.status(400).json({ error: 'Password must be at least 10 characters' });
  try {
    const role = db.prepare("SELECT id FROM roles WHERE name='Employee'").get();
    const result = db.prepare('INSERT INTO users(name,email,password_hash,role_id) VALUES(?,?,?,?)').run(name, email, bcrypt.hashSync(password, 12), role.id);
    audit.run(result.lastInsertRowid, 'REGISTER', 'user', result.lastInsertRowid, 'Self-registration');
    const user = { id: result.lastInsertRowid, name, email, role: 'Employee', department: null };
    const token = jwt.sign({ id: user.id, role: user.role, email: user.email }, process.env.JWT_SECRET, { expiresIn: '8h' });
    res.status(201).json({ token, user });
  } catch (error) {
    if (error.code === 'SQLITE_CONSTRAINT_UNIQUE') return res.status(409).json({ error: 'An account already exists for this email address' });
    res.status(500).json({ error: 'Unable to create your account right now' });
  }
});
app.post('/api/auth/login', authLimiter, (req, res) => {
  const email = clean(req.body.email); const password = String(req.body.password || '');
  const user = db.prepare('SELECT u.*,r.name role,d.name department FROM users u JOIN roles r ON r.id=u.role_id LEFT JOIN departments d ON d.id=u.department_id WHERE u.email=? COLLATE NOCASE').get(email);
  if (!user || !user.active || !bcrypt.compareSync(password, user.password_hash)) return res.status(401).json({ error: 'Email or password is incorrect' });
  const token = jwt.sign({ id: user.id, role: user.role, email: user.email }, process.env.JWT_SECRET, { expiresIn: '8h' });
  audit.run(user.id, 'LOGIN', 'user', user.id, 'User signed in');
  res.json({ token, user: { id: user.id, name: user.name, email: user.email, role: user.role, department: user.department } });
});
app.get('/api/auth/me', authenticate, (req, res) => {
  const u = db.prepare('SELECT u.id,u.name,u.email,r.name role,d.name department FROM users u JOIN roles r ON r.id=u.role_id LEFT JOIN departments d ON d.id=u.department_id WHERE u.id=? AND u.active=1').get(req.user.id);
  if (!u) return res.status(401).json({ error: 'Account is inactive' }); res.json(u);
});
app.post('/api/auth/change-password', authenticate, (req, res) => {
  const old = String(req.body.currentPassword || ''); const next = String(req.body.newPassword || '');
  const u = db.prepare('SELECT password_hash FROM users WHERE id=?').get(req.user.id);
  if (!bcrypt.compareSync(old, u.password_hash)) return res.status(400).json({ error: 'Current password is incorrect' });
  if (next.length < 10) return res.status(400).json({ error: 'New password must be at least 10 characters' });
  db.prepare('UPDATE users SET password_hash=? WHERE id=?').run(bcrypt.hashSync(next, 12), req.user.id); res.json({ ok: true });
});

app.get('/api/dashboard', authenticate, (req, res) => {
  const count = (sql) => db.prepare(sql).get().n;
  const recent = db.prepare(`SELECT a.id,a.asset_tag,a.name,a.status,a.created_at,c.name category FROM assets a LEFT JOIN asset_categories c ON c.id=a.category_id ORDER BY a.created_at DESC LIMIT 5`).all();
  const activity = db.prepare(`SELECT l.*,u.name user_name FROM audit_logs l LEFT JOIN users u ON u.id=l.user_id ORDER BY l.created_at DESC LIMIT 8`).all();
  res.json({ totals: { assets: count('SELECT COUNT(*) n FROM assets'), assigned: count("SELECT COUNT(*) n FROM assets WHERE status='Assigned'"), available: count("SELECT COUNT(*) n FROM assets WHERE status='Available'"), maintenance: count("SELECT COUNT(*) n FROM assets WHERE status='Under Maintenance'"), damaged: count("SELECT COUNT(*) n FROM assets WHERE condition='Damaged'"), retired: count("SELECT COUNT(*) n FROM assets WHERE status='Retired'"), departments: count('SELECT COUNT(*) n FROM departments'), users: count('SELECT COUNT(*) n FROM users') }, status: db.prepare('SELECT status name,COUNT(*) value FROM assets GROUP BY status').all(), categories: db.prepare('SELECT c.name,COUNT(a.id) value FROM asset_categories c LEFT JOIN assets a ON a.category_id=c.id GROUP BY c.id ORDER BY value DESC').all(), recent, activity, warranties: db.prepare("SELECT id,asset_tag,name,warranty_expiration FROM assets WHERE warranty_expiration BETWEEN date('now') AND date('now','+60 day') ORDER BY warranty_expiration LIMIT 6").all() });
});

app.get('/api/assets', authenticate, (req, res) => {
  let where = 'WHERE 1=1'; const args = [];
  if (req.user.role === 'Employee') { where += ' AND a.assigned_user_id=?'; args.push(req.user.id); }
  const q = clean(req.query.q); if (q) { where += ' AND (a.asset_tag LIKE ? OR a.name LIKE ? OR a.serial_number LIKE ?)'; args.push(`%${q}%`,`%${q}%`,`%${q}%`); }
  for (const [key,col] of [['status','a.status'],['category','c.name'],['department','d.name']]) if (req.query[key]) { where += ` AND ${col}=?`; args.push(req.query[key]); }
  const page = Math.max(1, parseInt(req.query.page,10)||1); const limit = Math.min(100,Math.max(1,parseInt(req.query.limit,10)||10));
  const rows = db.prepare(`SELECT a.*,c.name category,d.name department,u.name assigned_user FROM assets a LEFT JOIN asset_categories c ON c.id=a.category_id LEFT JOIN departments d ON d.id=a.department_id LEFT JOIN users u ON u.id=a.assigned_user_id ${where} ORDER BY a.created_at DESC LIMIT ? OFFSET ?`).all(...args,limit,(page-1)*limit);
  const total = db.prepare(`SELECT COUNT(*) n FROM assets a LEFT JOIN asset_categories c ON c.id=a.category_id LEFT JOIN departments d ON d.id=a.department_id ${where}`).get(...args).n;
  res.json({ rows, total, page, pages: Math.ceil(total/limit) });
});
app.get('/api/assets/:id', authenticate, (req,res) => {
  const asset = db.prepare(`SELECT a.*,c.name category,d.name department,u.name assigned_user FROM assets a LEFT JOIN asset_categories c ON c.id=a.category_id LEFT JOIN departments d ON d.id=a.department_id LEFT JOIN users u ON u.id=a.assigned_user_id WHERE a.id=? OR a.qr_token=?`).get(req.params.id,req.params.id);
  if (!asset) return res.status(404).json({error:'Asset not found'});
  if(req.user.role==='Employee' && asset.assigned_user_id!==req.user.id) return res.status(403).json({error:'Access denied'});
  res.json({ ...asset, assignments: db.prepare('SELECT aa.*,u.name user_name,d.name department FROM asset_assignments aa LEFT JOIN users u ON u.id=aa.user_id LEFT JOIN departments d ON d.id=aa.department_id WHERE asset_id=? ORDER BY assigned_at DESC').all(asset.id), maintenance: db.prepare('SELECT * FROM maintenance_requests WHERE asset_id=? ORDER BY created_at DESC').all(asset.id) });
});
app.post('/api/assets', authenticate, canManage, (req,res) => {
  const b=req.body; if(!clean(b.name)||!clean(b.asset_tag)) return res.status(400).json({error:'Asset name and tag are required'});
  try { const token=crypto.randomUUID(); const info=db.prepare('INSERT INTO assets(asset_tag,name,category_id,brand,model,serial_number,description,purchase_date,purchase_price,supplier,warranty_expiration,condition,status,department_id,location,qr_token) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run(clean(b.asset_tag),clean(b.name),b.category_id||null,clean(b.brand),clean(b.model),clean(b.serial_number)||null,clean(b.description),b.purchase_date||null,Number(b.purchase_price)||0,clean(b.supplier),b.warranty_expiration||null,b.condition||'Good',b.status||'Available',b.department_id||null,clean(b.location),token); audit.run(req.user.id,'CREATE','asset',info.lastInsertRowid,b.name); res.status(201).json(db.prepare('SELECT * FROM assets WHERE id=?').get(info.lastInsertRowid)); }
  catch(e){res.status(400).json({error:e.message.includes('UNIQUE')?'Asset tag or serial number already exists':'Unable to create asset'});}
});
app.put('/api/assets/:id', authenticate, canManage, (req,res) => {
 const b=req.body; const old=db.prepare('SELECT id FROM assets WHERE id=?').get(req.params.id); if(!old)return res.status(404).json({error:'Asset not found'});
 try { db.prepare(`UPDATE assets SET asset_tag=?,name=?,category_id=?,brand=?,model=?,serial_number=?,description=?,purchase_date=?,purchase_price=?,supplier=?,warranty_expiration=?,condition=?,status=?,department_id=?,location=?,updated_at=CURRENT_TIMESTAMP WHERE id=?`).run(clean(b.asset_tag),clean(b.name),b.category_id||null,clean(b.brand),clean(b.model),clean(b.serial_number)||null,clean(b.description),b.purchase_date||null,Number(b.purchase_price)||0,clean(b.supplier),b.warranty_expiration||null,b.condition, b.status,b.department_id||null,clean(b.location),req.params.id); audit.run(req.user.id,'UPDATE','asset',req.params.id,b.name); res.json({ok:true}); } catch(e){res.status(400).json({error:'Unable to update asset; check unique tag and serial number'});}
});
app.delete('/api/assets/:id', authenticate, allow('Administrator'), (req,res) => { try { db.prepare('DELETE FROM assets WHERE id=?').run(req.params.id); audit.run(req.user.id,'DELETE','asset',req.params.id,'Asset deleted');res.json({ok:true}); } catch(e){res.status(409).json({error:'Asset has history and cannot be deleted. Retire it instead.'});} });

app.get('/api/categories',authenticate,(req,res)=>res.json(db.prepare('SELECT c.*,COUNT(a.id) asset_count FROM asset_categories c LEFT JOIN assets a ON a.category_id=c.id GROUP BY c.id ORDER BY c.name').all()));
app.post('/api/categories',authenticate,canAdmin,(req,res)=>{try{const i=db.prepare('INSERT INTO asset_categories(name,description) VALUES(?,?)').run(clean(req.body.name),clean(req.body.description));res.status(201).json({id:i.lastInsertRowid});}catch(e){res.status(400).json({error:'Category name is required and must be unique'});}});
app.get('/api/departments',authenticate,(req,res)=>res.json(db.prepare('SELECT d.*,COUNT(DISTINCT a.id) asset_count,COUNT(DISTINCT u.id) user_count FROM departments d LEFT JOIN assets a ON a.department_id=d.id LEFT JOIN users u ON u.department_id=d.id GROUP BY d.id ORDER BY d.name').all()));
app.post('/api/departments',authenticate,canAdmin,(req,res)=>{try{const i=db.prepare('INSERT INTO departments(name,description) VALUES(?,?)').run(clean(req.body.name),clean(req.body.description));audit.run(req.user.id,'CREATE','department',i.lastInsertRowid,req.body.name);res.status(201).json({id:i.lastInsertRowid});}catch(e){res.status(400).json({error:'Department name is required and must be unique'});}});
app.put('/api/departments/:id',authenticate,canAdmin,(req,res)=>{try{db.prepare('UPDATE departments SET name=?,description=? WHERE id=?').run(clean(req.body.name),clean(req.body.description),req.params.id);res.json({ok:true});}catch(e){res.status(400).json({error:'Unable to update department'});}});
app.get('/api/users',authenticate,allow('Administrator','IT Manager','IT Technician'),(req,res)=>res.json(db.prepare('SELECT u.id,u.name,u.email,u.active,r.name role,d.name department,u.created_at FROM users u JOIN roles r ON r.id=u.role_id LEFT JOIN departments d ON d.id=u.department_id ORDER BY u.name').all()));
app.post('/api/users',authenticate,allow('Administrator'),(req,res)=>{const b=req.body;if(!clean(b.name)||!clean(b.email)||String(b.password||'').length<10)return res.status(400).json({error:'Name, email, and a password of at least 10 characters are required'});try{const role=db.prepare('SELECT id FROM roles WHERE name=?').get(b.role||'Employee');if(!role)return res.status(400).json({error:'Invalid role'});const i=db.prepare('INSERT INTO users(name,email,password_hash,role_id,department_id) VALUES(?,?,?,?,?)').run(clean(b.name),clean(b.email),bcrypt.hashSync(b.password,12),role.id,b.department_id||null);audit.run(req.user.id,'CREATE','user',i.lastInsertRowid,b.email);res.status(201).json({id:i.lastInsertRowid});}catch(e){res.status(400).json({error:'Email is already registered or invalid'});}});
app.patch('/api/users/:id/active',authenticate,allow('Administrator'),(req,res)=>{if(Number(req.params.id)===req.user.id)return res.status(400).json({error:'You cannot deactivate your own account'});db.prepare('UPDATE users SET active=? WHERE id=?').run(req.body.active?1:0,req.params.id);audit.run(req.user.id,'UPDATE','user',req.params.id,'Account status changed');res.json({ok:true});});

app.post('/api/assignments',authenticate,canManage,(req,res)=>{const {asset_id,user_id,department_id,expected_return,notes}=req.body;const asset=db.prepare('SELECT * FROM assets WHERE id=?').get(asset_id);if(!asset)return res.status(404).json({error:'Asset not found'});if(!['Available','Assigned'].includes(asset.status)||asset.status==='Assigned')return res.status(409).json({error:'Asset is not available for assignment'});if(!user_id&&!department_id)return res.status(400).json({error:'Choose a user or department'});const tx=db.transaction(()=>{const i=db.prepare('INSERT INTO asset_assignments(asset_id,user_id,department_id,assigned_by,expected_return,notes) VALUES(?,?,?,?,?,?)').run(asset_id,user_id||null,department_id||null,req.user.id,expected_return||null,clean(notes));db.prepare("UPDATE assets SET status='Assigned',assigned_user_id=?,department_id=COALESCE(?,department_id),updated_at=CURRENT_TIMESTAMP WHERE id=?").run(user_id||null,department_id||null,asset_id);audit.run(req.user.id,'ASSIGN','asset',asset_id,'Asset assigned');return i.lastInsertRowid;});res.status(201).json({id:tx()});});
app.post('/api/assignments/:id/return',authenticate,canManage,(req,res)=>{const row=db.prepare('SELECT * FROM asset_assignments WHERE id=? AND returned_at IS NULL').get(req.params.id);if(!row)return res.status(404).json({error:'Active assignment not found'});const tx=db.transaction(()=>{db.prepare("UPDATE asset_assignments SET returned_at=CURRENT_TIMESTAMP WHERE id=?").run(row.id);db.prepare("UPDATE assets SET status='Available',assigned_user_id=NULL,updated_at=CURRENT_TIMESTAMP WHERE id=?").run(row.asset_id);audit.run(req.user.id,'RETURN','asset',row.asset_id,'Asset returned');});tx();res.json({ok:true});});
app.get('/api/assignments',authenticate,canManage,(req,res)=>res.json(db.prepare('SELECT aa.*,a.asset_tag,a.name asset_name,u.name user_name,d.name department FROM asset_assignments aa JOIN assets a ON a.id=aa.asset_id LEFT JOIN users u ON u.id=aa.user_id LEFT JOIN departments d ON d.id=aa.department_id ORDER BY aa.assigned_at DESC LIMIT 300').all()));

app.get('/api/maintenance',authenticate,(req,res)=>{const condition=req.user.role==='Employee'?'WHERE mr.requested_by=? OR a.assigned_user_id=?':'';const args=condition?[req.user.id,req.user.id]:[];res.json(db.prepare(`SELECT mr.*,a.asset_tag,a.name asset_name,u.name requester,t.name technician FROM maintenance_requests mr JOIN assets a ON a.id=mr.asset_id LEFT JOIN users u ON u.id=mr.requested_by LEFT JOIN users t ON t.id=mr.technician_id ${condition} ORDER BY mr.created_at DESC`).all(...args));});
app.post('/api/maintenance',authenticate,(req,res)=>{const b=req.body;if(!b.asset_id||!clean(b.title))return res.status(400).json({error:'Asset and request title are required'});const asset=db.prepare('SELECT id,assigned_user_id FROM assets WHERE id=?').get(b.asset_id);if(!asset)return res.status(404).json({error:'Asset not found'});if(req.user.role==='Employee'&&asset.assigned_user_id!==req.user.id)return res.status(403).json({error:'You can only request service for your assigned assets'});const i=db.prepare('INSERT INTO maintenance_requests(asset_id,requested_by,title,description,type,priority) VALUES(?,?,?,?,?,?)').run(b.asset_id,req.user.id,clean(b.title),clean(b.description),b.type||'Corrective',b.priority||'Medium');audit.run(req.user.id,'CREATE','maintenance',i.lastInsertRowid,b.title);res.status(201).json({id:i.lastInsertRowid});});
app.patch('/api/maintenance/:id',authenticate,canManage,(req,res)=>{const b=req.body;const row=db.prepare('SELECT * FROM maintenance_requests WHERE id=?').get(req.params.id);if(!row)return res.status(404).json({error:'Request not found'});if(!['Pending','Approved','In Progress','Completed','Rejected'].includes(b.status||row.status))return res.status(400).json({error:'Invalid status'});const tx=db.transaction(()=>{db.prepare('UPDATE maintenance_requests SET status=?,technician_id=COALESCE(?,technician_id),scheduled_date=COALESCE(?,scheduled_date),updated_at=CURRENT_TIMESTAMP WHERE id=?').run(b.status||row.status,b.technician_id||null,b.scheduled_date||null,row.id);if(b.status==='In Progress')db.prepare("UPDATE assets SET status='Under Maintenance' WHERE id=?").run(row.asset_id);if(b.status==='Completed'){db.prepare('INSERT INTO maintenance_records(request_id,performed_by,work_performed,cost) VALUES(?,?,?,?)').run(row.id,req.user.id,clean(b.work_performed)||row.title,Number(b.cost)||0);db.prepare("UPDATE assets SET status=CASE WHEN assigned_user_id IS NULL THEN 'Available' ELSE 'Assigned' END,updated_at=CURRENT_TIMESTAMP WHERE id=?").run(row.asset_id);}audit.run(req.user.id,'UPDATE','maintenance',row.id,'Status '+(b.status||row.status));});tx();res.json({ok:true});});

app.get('/api/qr/:id',authenticate,async(req,res)=>{const asset=db.prepare('SELECT id,asset_tag,name,qr_token FROM assets WHERE id=?').get(req.params.id);if(!asset)return res.status(404).json({error:'Asset not found'});const QRCode=require('qrcode');const data=`${process.env.CLIENT_ORIGIN||'http://localhost:5173'}/assets/${asset.qr_token}`;res.json({dataUrl:await QRCode.toDataURL(data),url:data});});
app.get('/api/audit',authenticate,allow('Administrator'),(req,res)=>res.json(db.prepare('SELECT l.*,u.name user_name FROM audit_logs l LEFT JOIN users u ON u.id=l.user_id ORDER BY l.created_at DESC LIMIT 500').all()));
app.get('/api/reports/assets.csv',authenticate,canAdmin,(req,res)=>{const rows=db.prepare('SELECT a.asset_tag,a.name,c.name category,a.brand,a.model,a.serial_number,a.condition,a.status,d.name department,a.location,a.warranty_expiration FROM assets a LEFT JOIN asset_categories c ON c.id=a.category_id LEFT JOIN departments d ON d.id=a.department_id ORDER BY a.asset_tag').all();const cols=Object.keys(rows[0]||{asset_tag:'',name:''});const csv=[cols.join(','),...rows.map(r=>cols.map(c=>'"'+String(r[c]??'').replaceAll('"','""')+'"').join(','))].join('\n');res.setHeader('Content-Type','text/csv');res.setHeader('Content-Disposition','attachment; filename="itam-assets.csv"');res.send(csv);});
app.get('/api/reports/assets.pdf',authenticate,canAdmin,(req,res)=>{const PDFDocument=require('pdfkit');const rows=db.prepare('SELECT a.asset_tag,a.name,c.name category,a.condition,a.status,d.name department,a.location FROM assets a LEFT JOIN asset_categories c ON c.id=a.category_id LEFT JOIN departments d ON d.id=a.department_id ORDER BY a.asset_tag').all();res.setHeader('Content-Type','application/pdf');res.setHeader('Content-Disposition','attachment; filename="itam-inventory.pdf"');const doc=new PDFDocument({margin:42,size:'A4'});doc.pipe(res);doc.fontSize(18).fillColor('#17243b').text('IT Asset Inventory');doc.moveDown(.3).fontSize(9).fillColor('#718096').text(`Generated ${new Date().toLocaleDateString()} · ${rows.length} assets`);doc.moveDown();const cols=[['Tag',90],['Asset',160],['Category',78],['Condition',65],['Status',85],['Department',90]];let y=doc.y;doc.fontSize(8).fillColor('#596ad1');let x=42;for(const[c,w]of cols){doc.text(c,x,y,{width:w});x+=w;}y+=16;doc.moveTo(42,y).lineTo(553,y).strokeColor('#dfe4ec').stroke();y+=7;doc.fillColor('#39465d');for(const r of rows){if(y>755){doc.addPage();y=42;}x=42;const vals=[r.asset_tag,r.name,r.category||'—',r.condition,r.status,r.department||'—'];for(let i=0;i<cols.length;i++){doc.fontSize(7.5).text(String(vals[i]??''),x,y,{width:cols[i][1]-7,ellipsis:true});x+=cols[i][1];}y+=22;doc.moveTo(42,y-5).lineTo(553,y-5).strokeColor('#eef1f5').stroke();}doc.end();});
if (process.env.NODE_ENV === 'production') { app.use(express.static(path.join(__dirname, '../dist'))); app.get('*', (req, res, next) => req.path.startsWith('/api/') ? next() : res.sendFile(path.join(__dirname, '../dist/index.html'))); }
app.use((err,req,res,next)=>{console.error(err);res.status(500).json({error:'An unexpected server error occurred'});});
module.exports=app;
