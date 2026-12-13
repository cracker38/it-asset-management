require('dotenv').config();
if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) throw new Error('Set JWT_SECRET to a random value of at least 32 characters');
const app=require('./app');
const port=Number(process.env.PORT)||4000;
app.listen(port,()=>console.log(`ITAM API listening on http://localhost:${port}`));
