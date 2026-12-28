const jwt=require('jsonwebtoken');
const db=require('../database/db');
const secret=process.env.JWT_SECRET||'development-secret-change-before-deploy';

function auth(req,res,next){
 try{
  const raw=(req.headers.authorization||'').replace(/^Bearer\s+/i,'');
  const payload=jwt.verify(raw,secret);
  const user=db.prepare('SELECT id,username,email,role,blocked,credits,reserved_credits,last_seen_at FROM users WHERE id=?').get(payload.id);
  if(!user||user.blocked)return res.status(401).json({error:'Account unavailable'});
  const last=user.last_seen_at?Date.parse(user.last_seen_at.replace(' ','T')+'Z'):0;
  if(Date.now()-last>5*60*1000){
   const now=Date.now();
   db.transaction(()=>{db.prepare('UPDATE users SET last_seen_at=CURRENT_TIMESTAMP WHERE id=?').run(user.id);db.prepare('INSERT INTO user_activity(user_id,ts) VALUES(?,?)').run(user.id,now)})();
  }
  req.user=user;next();
 }catch{return res.status(401).json({error:'Authentication required'})}
}
function admin(req,res,next){if(req.user?.role!=='admin')return res.status(403).json({error:'Admin access required'});next()}
module.exports={auth,admin,secret};
